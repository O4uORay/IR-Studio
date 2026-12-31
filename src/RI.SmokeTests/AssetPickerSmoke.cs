using System.Buffers.Binary;
using System.Diagnostics;
using System.Reflection;
using System.Text;
using RI.Infrastructure.Scanning;
using System.Security.AccessControl;
using System.Security.Principal;
using System.Text.Json;
using RI.DesktopHost;
using RI.Infrastructure.Data;
using SkiaSharp;

internal static class AssetPickerSmoke
{
    private static readonly JsonSerializerOptions Json=new(JsonSerializerDefaults.Web);
    private static JsonElement Data(object value)=>JsonSerializer.SerializeToElement(value,Json);
    private static void Check(bool ok,string what)
    {
        if(!ok)throw new InvalidOperationException("Asset picker: "+what);
        Console.WriteLine("PASS "+what);
    }
    private static string Id(JsonElement item)=>item.GetProperty("id").GetString()!;
    private static JsonElement Entry(JsonElement page,string name)=>page.GetProperty("entries").EnumerateArray()
        .Single(item=>item.GetProperty("name").GetString()==name);
    private static void MustReject(Action action,string what)
    {
        try { action(); }
        catch(Exception e) when (e is IOException or UnauthorizedAccessException or ArgumentException)
        { Console.WriteLine("PASS "+what);return; }
        throw new InvalidOperationException("Unexpected picker grant: "+what);
    }
    private static async Task Cancelled(Task task)
    {
        try { await task.WaitAsync(TimeSpan.FromSeconds(4)); }
        catch(OperationCanceledException) {return;}
        throw new InvalidOperationException("Cancelled picker request completed.");
    }
    internal static int Run()=>Verify().GetAwaiter().GetResult();

    // A real one-channel PCM file with a sparse zero-filled payload and ID3v2.3
    // after data. The album art must be found without buffering the long recording.
    private static void TaggedPcm(string path,byte[] cover)
    {
        static void Frame(MemoryStream tags,string key,byte[] bytes)
        {
            tags.Write(Encoding.ASCII.GetBytes(key));
            Span<byte> length=stackalloc byte[4];
            BinaryPrimitives.WriteInt32BigEndian(length,bytes.Length);
            tags.Write(length);
            tags.WriteByte(0); tags.WriteByte(0);
            tags.Write(bytes);
        }
        using var tags=new MemoryStream();
        Frame(tags,"TIT2",[0,.."Silent Coast"u8]);
        Frame(tags,"TPE1",[0,.."IR Test"u8]);
        Frame(tags,"APIC",[0,.."image/png"u8,0,3,0,..cover]);
        int n=checked((int)tags.Length),chunk=10+n;
        const int length=16_000_000;
        using var file=File.Create(path);
        using var w=new BinaryWriter(file);
        w.Write("RIFF"u8);w.Write(length+36+8+chunk+(chunk&1));w.Write("WAVEfmt "u8);
        w.Write(16);w.Write(0x00010001);w.Write(8000);w.Write(16000);w.Write(0x00100002);
        w.Write("data"u8);w.Write(length);
        file.Seek(length,SeekOrigin.Current);
        w.Write("id3 "u8);w.Write(chunk);w.Write("ID3"u8);w.Write((byte)3);w.Write((short)0);
        for(int shift=21;shift>=0;shift-=7)w.Write((byte)((n>>shift)&127));
        tags.WriteTo(file);
        if((chunk&1)!=0)w.Write((byte)0);
    }

    private static async Task CreateAudio(string root,string folder)
    {
        using var bitmap=new SKBitmap(600,360);
        bitmap.Erase(new SKColor(234,122,67));
        using var art=bitmap.Encode(SKEncodedImageFormat.Png,100);
        TaggedPcm(Path.Combine(folder,"tagged.wav"),art.ToArray());
        var ffmpeg=Environment.GetEnvironmentVariable("IR_ADD_ASSETS_TEST_FFMPEG");
        if(string.IsNullOrWhiteSpace(ffmpeg))
        {
            Console.WriteLine("PICKER_COMPRESSED_AUDIO=NOT_RUN (IR_ADD_ASSETS_TEST_FFMPEG unset)");
            return;
        }
        if(!Path.IsPathFullyQualified(ffmpeg) || ffmpeg.StartsWith(@"\\") ||
           !string.Equals(Path.GetFileName(ffmpeg),"ffmpeg.exe",StringComparison.OrdinalIgnoreCase) || !File.Exists(ffmpeg))
            throw new InvalidOperationException("Expected the absolute path to a local FFmpeg test executable.");
        var cover=Path.Combine(root,"art.png");
        File.WriteAllBytes(cover,art.ToArray());
        foreach(var (ext,codec) in new[]{("mp3","libmp3lame"),("flac","flac"),("m4a","aac")})
        {
            var output=Path.Combine(folder,"tagged."+ext);
            var start=new ProcessStartInfo(ffmpeg){WorkingDirectory=root,CreateNoWindow=true,
                UseShellExecute=false,RedirectStandardError=true};
            foreach(var arg in new[]{"-nostdin","-n","-v","error","-threads","1","-f","lavfi","-i",
                "anullsrc=r=44100:cl=stereo:d=1","-i",cover,"-map","0:a:0","-map","1:v:0",
                "-c:a",codec,"-c:v","copy","-disposition:v:0","attached_pic","-metadata","title=Silent Coast",
                "-metadata","artist=IR Test","-metadata:s:v","comment=Cover (front)",output})
                start.ArgumentList.Add(arg);
            using var gen=Process.Start(start)??throw new InvalidOperationException("Could not create silent fixtures.");
            var errors=gen.StandardError.ReadToEndAsync();
            try {await gen.WaitForExitAsync().WaitAsync(TimeSpan.FromSeconds(20));}
            catch(TimeoutException)
            {
                if(!gen.HasExited)gen.Kill();
                await gen.WaitForExitAsync();
                throw;
            }
            if(gen.ExitCode!=0)throw new IOException(await errors);
        }
    }

    private static async Task VerifyAudio(DesktopBridge bridge,string session,string folder,JsonElement page)
    {
        var files=Directory.GetFiles(folder,"tagged.*");
        var expected=string.IsNullOrWhiteSpace(Environment.GetEnvironmentVariable("IR_ADD_ASSETS_TEST_FFMPEG"))?1:4;
        Check(files.Length==expected,"expected every requested silent fixture");
        foreach(var path in files)
        {
            var item=Entry(page,Path.GetFileName(path));
            var id=Id(item);
            var uri=item.GetProperty("url").GetString()!;
            var task=bridge.PickerImage(uri,default);
            var metadata=Data(await bridge.PickerStats(Data(new {session,requestId=Guid.NewGuid(),ids=new[]{id}})))
                .GetProperty("items")[0];
            var bytes=await task??throw new InvalidDataException("Missing embedded art: "+path);
            var ext=Path.GetExtension(path);
            var seconds=metadata.GetProperty("durationSec").GetDouble();
            Check(metadata.GetProperty("title").GetString()=="Silent Coast" &&
                metadata.GetProperty("artist").GetString()=="IR Test" && metadata.GetProperty("hasArtwork").GetBoolean() &&
                (ext==".wav"?seconds==1000:seconds is >=.90 and <=1.20),"tags and duration "+ext);
            using var image=SKBitmap.Decode(bytes);
            Check(image!=null&&image.Width==240&&image.Height==144&&image.GetPixel(120,72).Red>210,
                "bounded real embedded cover "+ext);
            // No reader is allowed to re-open the source while cached results are requested.
            using var held=File.Open(path,FileMode.Open,FileAccess.Read,FileShare.None);
            var review=bridge.PickerReviewAudio(session,id);
            Check(review.Tags.Title=="Silent Coast" &&
                review.CoverUrl==uri && ReferenceEquals(bytes,await bridge.PickerImage(uri,default)),
                "cached audio and thumbnail reused "+ext);
        }
    }

    private static async Task VerifyOrder(DesktopBridge bridge,string session,string dirId,string folder)
    {
        var comparer=StringComparer.OrdinalIgnoreCase;
        var all=new DirectoryInfo(folder).GetFileSystemInfos().Where(f=>f is DirectoryInfo || ImageScanner.Supports(f.FullName)).ToArray();
        foreach(var sort in new[]{"name","modified","type","size"})
        foreach(var descending in new[]{false,true})
        {
            var order=all.OrderBy(f=>f is DirectoryInfo?0:1);
            var sorted=sort switch
            {
                "modified"=>order.ThenBy(f=>(descending?-1:1)*new DateTimeOffset(f.LastWriteTimeUtc).ToUnixTimeMilliseconds()),
                "size"=>order.ThenBy(f=>f is FileInfo fi?(descending?-1:1)*fi.Length:0L),
                "type"=>descending?order.ThenByDescending(f=>f is FileInfo?f.Extension:"",comparer)
                    :order.ThenBy(f=>f is FileInfo?f.Extension:"",comparer),
                _=>descending?order.ThenByDescending(f=>f.Name,comparer):order.ThenBy(f=>f.Name,comparer)
            };
            var expected=sorted.ThenBy(f=>f.Name,comparer).ToArray();
            var actual=new List<JsonElement>();
            for(var offset=0;offset<all.Length;offset+=36)
            {
                var page=Data(await bridge.ReadPicker(Data(new {session,dirId,requestId=Guid.NewGuid(),sort,descending,offset})));
                actual.AddRange(page.GetProperty("entries").EnumerateArray());
            }
            Check(actual.Count==expected.Length && expected.Length>36 && expected.Select(f=>f.Name)
                .SequenceEqual(actual.Select(f=>f.GetProperty("name").GetString()!)),"whole directory order "+sort+" descending="+descending);
            for(int i=0;i<actual.Count;i++)
            {
                var row=actual[i];
                var f=expected[i];
                if(row.GetProperty("modifiedMs").GetInt64()!=new DateTimeOffset(f.LastWriteTimeUtc).ToUnixTimeMilliseconds() ||
                   (f is FileInfo file ? row.GetProperty("bytes").GetInt64()!=file.Length ||
                     row.GetProperty("extension").GetString()!=file.Extension :
                     row.GetProperty("bytes").ValueKind!=JsonValueKind.Null || row.GetProperty("extension").ValueKind!=JsonValueKind.Null))
                    throw new InvalidDataException("Returned sort field does not match "+f.Name);
            }
        }
    }

    private static async Task<int> Verify()
    {
        using var run=TestRunDirectory.Create("asset-picker");
        run.UseAsDatabaseDirectory();
        DatabaseFactory.Initialize();
        var root=Directory.CreateDirectory(Path.Combine(run.Root,"QA-素材盘")).FullName;
        File.WriteAllText(Path.Combine(run.Root,".ir-studio-isolated-test"),"asset-picker");
        Environment.SetEnvironmentVariable("IR_CARD_ISOLATED","1");
        Environment.SetEnvironmentVariable("IR_ADD_ASSETS_TEST_ROOT",root);
        App.ConfigureCardTest();
        Check(App.TestRunUsesIsolatedData,"isolated profile marked before picker startup");
        var gallery=Directory.CreateDirectory(Path.Combine(root,"旅行")).FullName;
        var nested=Directory.CreateDirectory(Path.Combine(gallery,"海边")).FullName;
        var deepOnly=Directory.CreateDirectory(Path.Combine(root,"仅子目录")).FullName;
        var sub=Directory.CreateDirectory(Path.Combine(deepOnly,"子级")).FullName;
        var deleted=Directory.CreateDirectory(Path.Combine(root,"暂存")).FullName;
        var denied=Directory.CreateDirectory(Path.Combine(root,"受限"));
        var hidden=Directory.CreateDirectory(Path.Combine(root,"隐藏"));
        hidden.Attributes|=FileAttributes.Hidden;
        var system=Directory.CreateDirectory(Path.Combine(root,"系统"));
        system.Attributes|=FileAttributes.System;
        var library=new LibraryRepository();
        var disabled=Directory.CreateDirectory(Path.Combine(root,"禁用")).FullName;
        library.AddFolder(disabled);
        var bridge=new DesktopBridge(null!);
        library.SetFolderEnabled(library.GetFolders().Single(f=>f.Path==disabled).Id,false);
        var png=Convert.FromBase64String("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=");
        using (var bitmap=new SKBitmap(24,24))
        {
            bitmap.Erase(SKColors.Transparent);
            bitmap.SetPixel(12,12,SKColors.Orange);
            foreach(var (name,format) in new[]{("photo-00.png",SKEncodedImageFormat.Png),
                ("photo-01.webp",SKEncodedImageFormat.Webp),("photo-02.jpg",SKEncodedImageFormat.Jpeg)})
            {
                using var data=bitmap.Encode(format,100);
                File.WriteAllBytes(Path.Combine(gallery,name),data.ToArray());
            }
        }
        for(var i=3;i<40;i++)File.WriteAllBytes(Path.Combine(gallery,$"photo-{i:D2}.png"),png);
        using(var sound=new BinaryWriter(File.Create(Path.Combine(nested,"sound.wav"))))
        {
            const int length=16000;
            sound.Write("RIFF"u8);sound.Write(length+36);sound.Write("WAVEfmt "u8);sound.Write(16);
            sound.Write(0x00010001);sound.Write(8000);sound.Write(16000);sound.Write(0x00100002);
            sound.Write("data"u8);sound.Write(length);sound.Write(new byte[length]);
        }
        await CreateAudio(run.Root,nested);
        // A truncated payload must not inherit the one-second duration declared in its header.
        var truncated=Path.Combine(run.Root,"truncated.wav");
        File.WriteAllBytes(truncated,File.ReadAllBytes(Path.Combine(nested,"sound.wav"))[..60]);
        Check(AudioMetadataReader.Read(truncated).DurationSec==null,"truncated WAV has no fabricated duration");
        var direct=Path.Combine(gallery,"photo-00.png");
        var nestedFile=Path.Combine(nested,"photo-00.png");
        File.WriteAllBytes(nestedFile,png);
        File.WriteAllBytes(Path.Combine(sub,"deep.png"),png);
        File.WriteAllText(Path.Combine(gallery,"unrelated.txt"),"skip");
        foreach(var mediaFile in Directory.GetFiles(gallery,"photo-*"))
        {
            var n=int.Parse(Path.GetFileNameWithoutExtension(mediaFile).AsSpan(6));
            File.SetLastWriteTimeUtc(mediaFile,new DateTime(2020,1,1,0,0,0,DateTimeKind.Utc).AddDays(n*17%9));
        }
        var session=Guid.NewGuid().ToString("D");
        var request=0;
        async Task<JsonElement> Page(string dirId,int offset=0,string filter="all",string query="",string sort="name")
            => Data(await bridge.ReadPicker(Data(new {session,requestId=++request,dirId,offset,filter,query,sort})));
        async Task<JsonElement> Available(string dirId)
            => Data(await bridge.PickerAvailability(Data(new {session,requestId=++request,dirId})));
        string[] Resolve(params string[] ids)=>bridge.ResolvePickerSources(Data(new {session,ids}));
        try
        {
            var opened=Data(await bridge.StartPicker(Data(new {session})));
            var roots=opened.GetProperty("roots");
            var drive=opened.GetProperty("initialId").GetString()!;
            var recent=Id(roots.EnumerateArray().Single(item=>item.GetProperty("role").GetString()=="recent"));
            Check(roots.GetArrayLength()==2&&roots.EnumerateArray().Any(item=>Id(item)==drive&&item.GetProperty("path").GetString()==root),
                "only the named QA root and virtual recent view");
            MustReject(()=>Resolve(drive),"disk root denied for commit");
            MustReject(()=>Resolve(recent),"recent denied for commit");
            MustReject(()=>Resolve(gallery),"raw path is not an entry ID");
            Check((await Available(drive)).GetProperty("reason").GetString()=="root" &&
                (await Available(recent)).GetProperty("reason").GetString()=="recent","no recursive probes of special roots");
            var home=await Page(drive);
            Check(home.GetProperty("entries").GetArrayLength()==4&&home.GetProperty("reason").GetString()=="root",
                "filtered hidden, system and disabled folders");
            var travel=Id(Entry(home,"旅行"));
            var inside=Id(Entry(home,"仅子目录"));
            var page=await Page(travel);
            var next=await Page(travel,36);
            Check(page.GetProperty("entries").GetArrayLength()==36&&page.GetProperty("hasMore").GetBoolean()&&
                next.GetProperty("entries").GetArrayLength()==5&&!next.GetProperty("hasMore").GetBoolean()&&
                page.GetProperty("entries").EnumerateArray().Concat(next.GetProperty("entries").EnumerateArray()).Select(Id).Distinct().Count()==41,
                "single-level streaming page boundaries");
            await VerifyOrder(bridge,session,travel,gallery);
            var oldOrder=await Page(travel,sort:"modified");
            var times=oldOrder.GetProperty("entries").EnumerateArray().Skip(1).Select(i=>i.GetProperty("modifiedMs").GetInt64());
            Check(times.SequenceEqual(times.OrderDescending()),"legacy modified order remains descending");
            var media=Entry(page,"photo-00.png");
            var url=media.GetProperty("url").GetString()!;
            var beach=Id(Entry(page,"海边"));
            var filtered=await Page(travel,filter:"video");
            var search=await Page(travel,query:"PHOTO-00",sort:"modified");
            Check(filtered.GetProperty("hasMedia").GetBoolean()&&filtered.GetProperty("hasFolders").GetBoolean()&&
                filtered.GetProperty("entries").GetArrayLength()==1&&Id(Entry(filtered,"海边"))==beach&&
                search.GetProperty("entries").GetArrayLength()==1&&Id(Entry(search,"photo-00.png"))==Id(media),
                "unfiltered directory status and stable IDs across search, filter and sort");
            var stats=Data(await bridge.PickerStats(Data(new {session,requestId=++request,ids=new[]{travel}}))).GetProperty("items")[0];
            Check(stats.GetProperty("count").GetInt32()==40&&stats.GetProperty("hasChildren").GetBoolean()&&
                stats.GetProperty("covers").GetArrayLength() is >0 and <=4,"direct count, nested status and bounded covers");
            Check(!(await Page(inside)).GetProperty("hasMedia").GetBoolean()&&
                (await Available(inside)).GetProperty("hasMedia").GetBoolean(),"recursive availability sees deeper media only");
            var child=await Page(beach);
            await VerifyAudio(bridge,session,nested,child);
            var nestedMedia=Entry(child,"photo-00.png");
            var soundId=Id(Entry(child,"sound.wav"));
            var soundStats=Data(await bridge.PickerStats(Data(new {session,requestId=++request,ids=new[]{soundId}})));
            Check(!soundStats.GetProperty("items")[0].GetProperty("hasArtwork").GetBoolean()&&
                bridge.PickerReviewAudio(session,soundId).CoverUrl==null&&
                await bridge.PickerImage(Entry(child,"sound.wav").GetProperty("url").GetString()!,default)==null,
                "no artwork means no substitute shell thumbnail");
            var seconds=soundStats.GetProperty("items")[0].GetProperty("durationSec");
            Check(seconds.ValueKind==JsonValueKind.Number && seconds.GetDouble()==1,
                "standard 16-byte PCM fmt followed by 16000 data bytes gives exactly one second");
            var cachedSeconds=Entry(await Page(beach),"sound.wav").GetProperty("durationSec");
            Check(cachedSeconds.ValueKind==JsonValueKind.Number && cachedSeconds.GetDouble()==1,
                "on-demand audio duration cached for the session");
            Check(Id(nestedMedia)!=Id(media)&&nestedMedia.GetProperty("ancestorIds")[0].GetString()==beach&&
                child.GetProperty("ancestors")[0].GetProperty("id").GetString()==drive,"nested breadcrumbs and same-name distinction");
            Check(Entry(await Page(recent),"海边").GetProperty("id").GetString()==beach,"session recents reuse IDs");
            var reversed=Data(await bridge.ReadPicker(Data(new {session,requestId=++request,dirId=recent,sort="name",descending=true})));
            var names=reversed.GetProperty("entries").EnumerateArray().Select(e=>e.GetProperty("name").GetString()!).ToArray();
            Check(names.Length>1 && names.SequenceEqual(names.OrderDescending(StringComparer.OrdinalIgnoreCase)),"recent directory order follows the header");
            MustReject(()=>bridge.ResolvePickerSources(Data(new {session,current=true,ids=new[]{beach}})),"old directory denied as current");
            var sources=Resolve(travel,Id(media),Id(media));
            Check(sources.SequenceEqual([gallery,direct])&&bridge.ResolvePickerEntryId(session,nestedFile)==Id(nestedMedia),
                "mixed sources deduplicate explicit IDs and preserve expanded IDs");
            Check(!bridge.IsPickerCandidate(session,Path.Combine(sub,"deep.png"))&&
                !bridge.IsPickerCandidate(session,Path.Combine(gallery,"unrelated.txt"))&&
                !bridge.IsPickerCandidate(session,@"\\invalid-host\no-share\sample.jpg"),"unselected, unsupported and network paths denied");
            var jpg=Entry(page,"photo-02.jpg").GetProperty("url").GetString()!;
            Check(!url.Contains("path=")&&await bridge.PickerImage(jpg,default) is [0xff,0xd8,..]&&
                await bridge.PickerImage(url+"?path=ignored",default)==null,"bounded JPEG and no query overrides");
            foreach(var name in new[]{"photo-00.png","photo-01.webp"})
            {
                var bytes=await bridge.PickerImage(Entry(page,name).GetProperty("url").GetString()!,default);
                using var image=SKBitmap.Decode(bytes??throw new InvalidDataException(name));
                Check(image!=null&&image.GetPixel(0,0).Alpha==0&&image.GetPixel(12,12).Alpha>0,
                    "transparent picker preview: "+name);
            }

            var empty=Id(Entry(home,"暂存"));
            Check((await Page(empty)).GetProperty("reason").GetString()=="empty","empty ordinary directory");
            Directory.Delete(deleted);
            Check((await Page(empty)).GetProperty("reason").GetString()=="changed","removed folder is stale");
            MustReject(()=>Resolve(empty),"removed source refused");

            // Deny only listing this new empty fixture, not its parent, its ACL or deletion.
            var acl=denied.GetAccessControl(AccessControlSections.Access);
            using var identity=WindowsIdentity.GetCurrent();
            var deny=new FileSystemAccessRule(identity.User!,FileSystemRights.ListDirectory,AccessControlType.Deny);
            acl.AddAccessRule(deny);
            denied.SetAccessControl(acl);
            try
            {
                var restricted=Id(Entry(home,"受限"));
                Check((await Page(restricted)).GetProperty("reason").GetString()=="denied","Windows ACL denies enumeration");
                MustReject(()=>Resolve(restricted),"denied folder cannot be committed");
            }
            finally { acl.RemoveAccessRuleSpecific(deny);denied.SetAccessControl(acl); }

            // Occupy both statistic slots to make cancellation deterministic, without sleeps.
            var state=(AssetPickerSession)typeof(DesktopBridge).GetField("_picker",BindingFlags.NonPublic|BindingFlags.Instance)!.GetValue(bridge)!;
            await state.StatsSlots.WaitAsync();
            await state.StatsSlots.WaitAsync();
            try
            {
                var queued=Data(new {session,requestId="queued",ids=new[]{travel}});
                var blocked=bridge.PickerStats(queued);
                Check(bridge.CancelPicker(queued),"explicit cancellation");
                await Cancelled(blocked);
                var replaced=bridge.PickerStats(queued);
                await Page(travel);
                await Cancelled(replaced);
            }
            finally {state.StatsSlots.Release(2);}
            var imageSlots=(SemaphoreSlim)typeof(DesktopBridge).GetField("_pickerImages",BindingFlags.NonPublic|BindingFlags.Instance)!.GetValue(bridge)!;
            for(var i=0;i<3;i++)await imageSlots.WaitAsync();
            try
            {
                var picture=Entry(child,"tagged.wav").GetProperty("url").GetString()!;
                var oldPage=bridge.PickerPageToken(picture);
                var queuedCover=bridge.PickerImage(picture,default);
                await Page(beach);
                await Cancelled(queuedCover);
                Check(oldPage.IsCancellationRequested && oldPage!=bridge.PickerPageToken(picture),
                    "directory switch cancels outstanding cover requests");
            }
            finally {imageSlots.Release(3);}
            var registered=library.AddFolder(gallery);
            library.SetFolderEnabled(registered.Id,false);
            bridge.RefreshPickerAccess(session);
            Check(!bridge.IsPickerCandidate(session,nestedFile),"newly disabled ancestor invalidates pending media");
            MustReject(()=>Resolve(travel),"disabled after browsing");
            library.SetFolderEnabled(registered.Id,true);
            bridge.RefreshPickerAccess(session);
            File.AppendAllText(direct,"changed");
            MustReject(()=>Resolve(Id(media)),"replaced file rejected before confirm");
            var pending=typeof(DesktopBridge).GetField("_selection",BindingFlags.NonPublic|BindingFlags.Instance)!;
            async Task Prepare(string entryId)
            {
                await bridge.PreviewMixed(Data(new {session,id=Guid.NewGuid(),ids=new[]{entryId},recursive=true}));
                Check(pending.GetValue(bridge)!=null,"mixed preview retained before retirement");
            }
            await Prepare(beach);
            var old=session;
            session=Guid.NewGuid().ToString("D");
            var reopened=Data(await bridge.StartPicker(Data(new {session})));
            Check(pending.GetValue(bridge)==null,"new session releases the old mixed preview");
            Check(!bridge.EndPicker(Data(new {session=old}))&&await bridge.PickerImage(url,default)==null,"new session retires old capabilities");
            MustReject(()=>Resolve(beach),"old ID rejected in fresh session");
            var reopenedHome=await Page(reopened.GetProperty("initialId").GetString()!);
            var freshTravel=Id(Entry(reopenedHome,"旅行"));
            await Prepare(freshTravel);
            typeof(DesktopBridge).GetField("_pickerTouched",BindingFlags.NonPublic|BindingFlags.Instance)!
                .SetValue(bridge,Environment.TickCount64-11*60*1000L);
            MustReject(()=>Resolve(freshTravel),"idle expiry enforced before the timer callback");
            Check(pending.GetValue(bridge)==null && !bridge.EndPicker(Data(new {session})),
                "expired session releases its pending preview");
            session=Guid.NewGuid().ToString("D");
            var final=Data(await bridge.StartPicker(Data(new {session})));
            var lastHome=await Page(final.GetProperty("initialId").GetString()!);
            await Prepare(Id(Entry(lastHome,"旅行")));
            Check(bridge.EndPicker(Data(new {session}))&&!bridge.EndPicker(Data(new {session}))&&
                pending.GetValue(bridge)==null,"explicit release clears the mixed preview only once");
            MustReject(()=>Resolve(travel),"ended session cannot be reused");
            Console.WriteLine("ASSET_PICKER=PASS");
            return 0;
        }
        finally {bridge.DisposePicker();}
    }
}
