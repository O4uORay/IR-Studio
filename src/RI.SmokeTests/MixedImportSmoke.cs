using System.Text.Json;
using RI.DesktopHost;
using RI.Infrastructure.Data;

internal static class MixedImportSmoke
{
    private static readonly JsonSerializerOptions Options=new(JsonSerializerDefaults.Web);
    private static JsonElement Data(object? item)=>JsonSerializer.SerializeToElement(item,Options);
    private static void Check(bool value,string what)
    {
        if(!value)throw new InvalidOperationException("Mixed import: "+what);
        Console.WriteLine("PASS "+what);
    }
    public static int Run()=>Verify().GetAwaiter().GetResult();
    private static async Task<int> Verify(){
        using var run=TestRunDirectory.Create("mixed-import");
        run.UseAsDatabaseDirectory();
        DatabaseFactory.Initialize();
        var top=Directory.CreateDirectory(Path.Combine(run.Root,"QA-素材盘")).FullName;
        File.WriteAllText(Path.Combine(run.Root,".ir-studio-isolated-test"),"mixed-import");
        Environment.SetEnvironmentVariable("IR_CARD_ISOLATED","1");
        Environment.SetEnvironmentVariable("IR_ADD_ASSETS_TEST_ROOT",top);
        App.ConfigureCardTest();
        Check(App.TestRunUsesIsolatedData,"isolated profile only");
        var bridge=new DesktopBridge(null!);
        var session=Guid.NewGuid().ToString("D");
        try{
            foreach(var file in new[]{"旅行/封面.jpg","旅行/旁白.mp3","旅行/海边/浪.mp4","旅行/海边/封面.jpg","外部/封面.jpg"}){
                var path=Path.Combine(top,file);
                Directory.CreateDirectory(Path.GetDirectoryName(path)!);
                File.WriteAllBytes(path,[1,2,3]);
            }
            var root=Data(await bridge.StartPicker(Data(new{session}))).GetProperty("initialId").GetString()!;
            async Task<string> Child(string dirId,string name){
                var page=Data(await bridge.ReadPicker(Data(new{session,requestId=Guid.NewGuid(),dirId})));
                return page.GetProperty("entries").EnumerateArray().Single(x=>x.GetProperty("name").GetString()==name).GetProperty("id").GetString()!;
            }
            var trip=await Child(root,"旅行");
            var wave=await Child(await Child(trip,"海边"),"浪.mp4");
            var other=await Child(await Child(root,"外部"),"封面.jpg");
            async Task<JsonElement> Plan(bool recursive,params string[] ids)=>
                Data(await bridge.PreviewMixed(Data(new{id=Guid.NewGuid(),session,recursive,ids})));
            static int N(JsonElement v)=>v.GetProperty("eligible").GetArrayLength();
            var a=await Plan(true,trip,wave,other);
            var b=await Plan(true,other,wave,trip,wave);
            Check(N(a)==5 && N(b)==5 && JsonElement.DeepEquals(a.GetProperty("keys"),b.GetProperty("keys")),
                "both orders retain five unique paths and stable identities");
            Check(a.GetProperty("page").EnumerateArray().Count(x=>x.GetProperty("sameName").GetBoolean())==3,"same names are distinct");
            Check(a.GetProperty("page").EnumerateArray().Single(x=>x.GetProperty("kind").GetString()=="video").GetProperty("source").GetString()=="both",
                "folder plus explicit source");
            async Task Reject(string method,object payload,string label){
                try{await bridge.InvokeAsync(method,Data(payload));}
                catch(Exception e) when(e is IOException or ArgumentException or InvalidDataException){Check(true,label);return;}
                throw new InvalidOperationException(label);
            }
            await Reject("previewPage",new{id=a.GetProperty("id")},"superseded plan is not usable");
            Check(N(await Plan(false,trip,wave,other))==4,"switching off recursion retains explicit child");
            Check(N(await Plan(false,wave,other))==2,"removing parent retains two independent files");
            var mixed=await Plan(true,trip,wave,other);
            var id=mixed.GetProperty("id").GetString();
            var video=Data(await bridge.InvokeAsync("previewPage",Data(new{id,filter="video",recursive=true})));
            Check(N(video)==5 && video.GetProperty("matches").GetArrayLength()==1,"filtered matches keep the whole selection");
            try{
                await bridge.PreviewMixed(Data(new{session,id=Guid.NewGuid(),resumeId=id,ids=new[]{trip},recursive=true}));
                throw new InvalidOperationException("Reopened selection changed sources");
            }catch(IOException){Check(true,"reject a different source set on re-entry");}
            await Reject("confirmImport",new{id,session,recursive=false},"cannot swap scope after preview");
            await Reject("confirmImport",new{id,session,recursive=true,excluded=new[]{99}},"reject invalid excluded index");
            File.WriteAllText(Path.Combine(top,"旅行","新文件.jpg"),"new");
            await Reject("confirmImport",new{id,session,recursive=true},"new file invalidates plan before first write");
            await Reject("previewPage",new{id},"consumed plan cannot be reopened");
            var fresh=await Plan(true,trip);
            await bridge.InvokeAsync("discardPreview",Data(new{id=fresh.GetProperty("id")}));
            await Reject("previewPage",new{id=fresh.GetProperty("id")},"explicit discard releases plan");
            // Pure PCM silence, one big nested folder and a small valid set.
            var deep=Directory.CreateDirectory(Path.Combine(top,"深层","二层")).FullName;
            var flat=Directory.CreateDirectory(Path.Combine(top,"测试音频")).FullName;
            var nested=Directory.CreateDirectory(Path.Combine(flat,"更深")).FullName;
            using var wav=new MemoryStream();
            using(var writer=new BinaryWriter(wav,System.Text.Encoding.ASCII,true)){
                writer.Write("RIFF"u8);writer.Write(36+1600);writer.Write("WAVEfmt "u8);
                writer.Write(16);writer.Write((short)1);writer.Write((short)1);writer.Write(8000);
                writer.Write(16000);writer.Write((short)2);writer.Write((short)16);
                writer.Write("data"u8);writer.Write(1600);writer.Write(new byte[1600]);
            }
            var sample=wav.ToArray();
            for(int i=0;i<256;i++)File.WriteAllBytes(Path.Combine(deep,i+".wav"),sample);
            for(int i=0;i<19;i++)File.WriteAllBytes(Path.Combine(flat,i+".wav"),sample);
            File.WriteAllBytes(Path.Combine(nested,"pin.wav"),sample);
            File.WriteAllBytes(Path.Combine(nested,"skip.wav"),sample);
            var volume=await Child(root,"深层");
            var audio=await Child(root,"测试音频");
            var omission=await Child(audio,"1.wav");
            var pinned=await Child(await Child(audio,"更深"),"pin.wav");
            async Task Deny(object payload,string label){
                try{await bridge.ImportMixed(Data(payload));}
                catch(Exception e) when(e is IOException or ArgumentException or InvalidDataException){Check(true,label);return;}
                throw new InvalidOperationException(label);
            }
            await Deny(new{session,id=Guid.NewGuid(),ids=new[]{root}},"no direct drive root");
            await Deny(new{session,id=Guid.NewGuid(),ids=new[]{flat}},"no raw path submission");
            await Deny(new{session,id=Guid.NewGuid(),ids=new[]{audio},current=true},"only the currently displayed folder");
            await Deny(new{session,id=Guid.NewGuid(),ids=new[]{audio},copy=true},"no direct copying");
            await Deny(new{session,id=Guid.NewGuid(),ids=new[]{audio},excluded=new[]{0}},"direct submissions cannot reuse numeric indices");
            string cancelId=Guid.NewGuid().ToString("D");
            var direct=bridge.ImportMixed(Data(new{session,id=cancelId,ids=new[]{volume}}));
            Check(bridge.CancelImport(cancelId),"cancel available as soon as direct import is posted");
            var cancelled=Data(await direct);
            Check(cancelled.GetProperty("phase").GetString()=="cancelled"&&
                cancelled.GetProperty("processed").GetInt32()==0&&!bridge.CancelImport(cancelId),"direct scan released its slot before indexing");
            await Reject("previewPage",new{id=cancelId},"direct import never published a preview");
            string scanId=Guid.NewGuid().ToString("D");
            var scan=bridge.PreviewMixed(Data(new{session,id=scanId,ids=new[]{volume}}));
            Check(bridge.CancelImport(scanId)&&await scan==null,"cancel preview during discovery");
            await Reject("previewPage",new{id=scanId},"cancelled preview not accessible");
            Check(await bridge.InvokeAsync("folderImportStatus",Data(new{}))==null,"cancelled preview cleared transient status");
            static HashSet<string> Rows(){
                using var db=DatabaseFactory.Open();
                using var query=db.CreateCommand();
                query.CommandText="SELECT path FROM images";
                using var reader=query.ExecuteReader();
                var result=new HashSet<string>(StringComparer.OrdinalIgnoreCase);
                while(reader.Read())result.Add(reader.GetString(0));
                return result;
            }
            Check(Rows().Count==0,"selection, reviews, rejected and cancelled submissions made no writes");
            var job=Guid.NewGuid().ToString("D");
            var submitted=Data(await bridge.ImportMixed(Data(new{session,id=job,ids=new[]{pinned,audio,pinned},
                recursive=false,omitted=new[]{omission},collectIds=true})));
            var expected=Enumerable.Range(0,19).Where(i=>i!=1).Select(i=>Path.Combine(flat,i+".wav")).Append(Path.Combine(nested,"pin.wav"));
            Check(submitted.GetProperty("phase").GetString()=="completed"&&submitted.GetProperty("added").GetInt32()==19&&
                submitted.GetProperty("assetIds").GetArrayLength()==19&&Rows().SetEquals(expected),
                "direct import spans batches; stable exclusion, explicit child, unique paths and no unrelated descendants");
            await Reject("previewPage",new{id=job},"successful quick import has no preview capability");
            bridge.DisposePicker();
            await Deny(new{session,id=Guid.NewGuid(),ids=new[]{audio}},"closed picker IDs cannot be reused");
            Console.WriteLine("MIXED_IMPORT=PASS");
            return 0;
        }finally{bridge.DisposePicker();}
    }
}
