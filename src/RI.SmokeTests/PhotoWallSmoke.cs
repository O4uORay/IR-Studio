using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Text;
using System.Text.Json;
using System.Windows.Threading;
using Microsoft.Web.WebView2.Core;
using RI.DesktopHost;
using RI.Infrastructure.Data;
using SkiaSharp;

// Runs the packaged workbench, never a mock HTML page. Only this WebView receives test input.
internal sealed partial class PhotoWallSmoke
{
    private static bool OptionsQa=>Environment.GetEnvironmentVariable("IR_OPTIONS_QA")=="1";
    private static bool CutEntryQa=>Environment.GetEnvironmentVariable("IR_CUT_ENTRY_QA")=="1";
    private static bool RadialQa=>Environment.GetEnvironmentVariable("IR_RADIAL_QA")=="1";
    private static bool GalleryGapsQa=>Environment.GetEnvironmentVariable("IR_GALLERY_GAPS_QA")=="1";
    private static bool ReleaseQa=>Environment.GetEnvironmentVariable("IR_UPDATE_QA")=="1";
    private static bool NativeLanguageQa=>Environment.GetEnvironmentVariable("IR_NATIVE_LANGUAGE_QA")=="1";
    private static bool ReviewQa=>Environment.GetEnvironmentVariable("IR_REVIEW_QA")=="1";
    private static int Count => GalleryGapsQa ? 332 : (DetailOnly || CareQa || OptionsQa || CutEntryQa || RadialQa || ReviewQa || ReleaseQa || NativeLanguageQa) ? 192 : 22016;
    private const int PoolCap = 100;
    private static bool RecheckOnly => Environment.GetEnvironmentVariable("IR_WALL_RECHECK")=="1";
    [DllImport("user32.dll")] private static extern nint GetThreadDesktop(uint tid);
    [DllImport("kernel32.dll")] private static extern uint GetCurrentThreadId();
    [DllImport("user32.dll", CharSet=CharSet.Unicode)] private static extern bool GetUserObjectInformationW(
        nint handle, int index, StringBuilder name, int length, out int need);
    [DllImport("kernel32.dll", CharSet=CharSet.Unicode, ExactSpelling=true)]
    private static extern bool CreateHardLinkW(string path, string source, nint attributes);

    private readonly string output;
    private readonly Stopwatch elapsed = Stopwatch.StartNew();
    private CoreWebView2 core = null!;
    private int failures;
    private PhotoWallSmoke(string directory) => output = Directory.CreateDirectory(directory).FullName;

    private void Log(string name, object data)
    {
        File.AppendAllText(Path.Combine(output, "events.jsonl"),
            JsonSerializer.Serialize(new {ms = elapsed.ElapsedMilliseconds, name, data}) + Environment.NewLine);
        Console.WriteLine($"WALL {elapsed.ElapsedMilliseconds} {name}");
    }

    private void Check(bool ok, string name)
    {
        Log(name, new {pass = ok});
        if (!ok) { Console.Error.WriteLine($"FAIL {name}"); failures++; }
    }

    private static void RequirePrivateDesktop()
    {
        var name = new StringBuilder(128);
        if (!GetUserObjectInformationW(GetThreadDesktop(GetCurrentThreadId()), 2, name, 256, out _) ||
            !name.ToString().StartsWith("IRWall", StringComparison.Ordinal))
            throw new InvalidOperationException("A private IRWall Windows desktop is required.");
    }

    internal static int Run()
    {
        RequirePrivateDesktop();
        var destination = Environment.GetEnvironmentVariable("IR_WALL_TEST_OUT");
        if (string.IsNullOrWhiteSpace(destination) || !Path.IsPathFullyQualified(destination))
            throw new ArgumentException("Set IR_WALL_TEST_OUT to a dedicated absolute test output directory.");
        var test = new PhotoWallSmoke(Path.Combine(destination, $"wall-{DateTime.UtcNow:yyyyMMdd-HHmmss}-{Guid.NewGuid():N}"));
        Console.WriteLine("WALL_REPORT=" + test.output);
        using (var run = TestRunDirectory.Create(AddAssetsQa?"add-assets":"photo-wall"))
        {
            if(UpdateFlowSmoke.WindowTrial==null)run.UseAsDatabaseDirectory();
            File.WriteAllText(Path.Combine(run.Root, ".ir-studio-isolated-test"), "photo-wall");
            Environment.SetEnvironmentVariable("IR_WEBVIEW_USER_DATA", Path.Combine(run.Root,"profile"));
            Environment.SetEnvironmentVariable("IR_CARD_ISOLATED", "1");
            Environment.SetEnvironmentVariable("IR_SUPPRESS_SYSTEM_MEDIA", "1");
            Environment.SetEnvironmentVariable("WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS",
                "--disable-features=HardwareMediaKeyHandling --mute-audio --disable-background-networking");
            DatabaseFactory.Initialize();
            App.ConfigureCardTest();
            if (!App.TestRunUsesIsolatedData) throw new InvalidOperationException("Test profile check failed");
            if(AddAssetsQa)test.SeedAddAssets(run.Root);
            else test.Seed(run.Root);
            if(ReviewQa)SeedReview(run.Root);
            if(CareQa)SeedCare(run.Root);
            Exception? failure = null;
            var thread = new Thread(() =>
            {
                try
                {
                    RequirePrivateDesktop();
                    var dispatcher = Dispatcher.CurrentDispatcher;
                    dispatcher.InvokeAsync(async () =>
                    {
                        try { await test.Verify(); }
                        catch(Exception e) { failure = e; test.Log("failure", e.ToString()); }
                        finally { dispatcher.BeginInvokeShutdown(DispatcherPriority.Background); }
                    });
                    Dispatcher.Run();
                }
                catch(Exception e) { failure = e; }
            }) { IsBackground = true };
            thread.SetApartmentState(ApartmentState.STA);
            thread.Start();
            thread.Join();
            if (failure != null) throw new AggregateException(failure);
        }
        test.Log("finished", new {test.failures, cleaned = true});
        var suite=AddAssetsQa?"ADD_ASSETS":"PHOTO_WALL";
        Console.WriteLine(test.failures == 0 ? $"{suite}=PASS" : $"{suite}=FAIL {test.failures}");
        return test.failures == 0 ? 0 : 1;
    }

    private static void Art(string path, int i, int width, int height)
    {
        using var bitmap = new SKBitmap(width,height);
        using var canvas = new SKCanvas(bitmap);
        using var paint = new SKPaint { IsAntialias = true };
        var alpha = path.EndsWith(".png", StringComparison.Ordinal);
        var hue = i * 137 % 360;
        canvas.Clear(alpha ? SKColors.Transparent : SKColor.FromHsv(hue, 34, 94));
        if (alpha) { paint.Color = SKColor.FromHsv(hue, 34, 94); canvas.DrawCircle(width*.5f,height*.5f,Math.Min(width,height)*.45f,paint); }
        paint.Color = SKColor.FromHsv((hue+132)%360, 48, 100);
        canvas.DrawCircle(width * (.29f + i%4 * .115f), height * (.24f+i%5*.051f), Math.Min(width,height)*.145f, paint);
        for(var layer=0;layer<4;layer++)
        {
            using var mountains = new SKPath();
            mountains.MoveTo(0,height);
            for (int x=0;x<=16;x++)
                mountains.LineTo(width*x/16f, height*(.47f+.115f*layer+.08f*MathF.Sin(x*.63f+i+layer*1.7f)));
            mountains.LineTo(width,height);
            mountains.Close();
            paint.Color = SKColor.FromHsv((hue+layer*14)%360, 38+layer*7, 76-layer*14);
            canvas.DrawPath(mountains,paint);
        }
        using var image = bitmap.Encode(alpha ? SKEncodedImageFormat.Png : SKEncodedImageFormat.Jpeg, 88);
        File.WriteAllBytes(path,image.ToArray());
    }

    private void Seed(string root)
    {
        var source = Directory.CreateDirectory(Path.Combine(root,"fixtures")).FullName;
        var assets = Directory.CreateDirectory(Path.Combine(root,"assets")).FullName;
        var wallpaper = Path.Combine(root,"contrast.png");
        using(var b = new SKBitmap(1440,900))
        using(var c = new SKCanvas(b))
        using(var pen = new SKPaint { Color=SKColors.White, StrokeWidth=12 })
        {
            // Alternating hard lines and low-frequency colour patches exercise
            // both halves of the frosted layer: suppress detail, keep hue.
            c.Clear(new SKColor(15,64,125));
            using var glow = new SKPaint { IsAntialias=true, Color=new SKColor(90,177,210) };
            c.DrawCircle(1030,280,440,glow);
            glow.Color=new SKColor(241,167,130);
            c.DrawCircle(520,830,410,glow);
            for (int x=-900; x<1450; x+=86) c.DrawLine(x,0,x+900,900,pen);
            using var png = b.Encode(SKEncodedImageFormat.Png,100);
            File.WriteAllBytes(wallpaper,png.ToArray());
        }
        new SettingsStore().Set("CanvasUiSettingsV1",JsonSerializer.Serialize(new {
            background = new {mode="custom",customUrl=DesktopBridge.MediaUrl(wallpaper),customPath=wallpaper,
                customName="contrast.png",customMediaType="image",blur=0,overlay=0,zoom=100,
                adaptiveAccent=false,scrollParallax=false}, layout = new {viewMode="masonry"}
        }));
        if(ReviewQa)return;
        var folder = new LibraryRepository().AddFolder(assets);
        var templates = new List<(FileInfo File,int Width,int Height)>();
        // Equal timestamps keep hard-linked fixture files from forming blocks of
        // identical content when the host sorts by media time.
        var fixtureTime = DateTime.UtcNow.AddDays(-2).Date;
        for (var i=0;i<96;i++)
        {
            var (w,h)=(i%5) switch { 0=>(720,960),1=>(960,640),2=>(800,800),3=>(960,720),_=>(640,960) };
            var src=Path.Combine(source,i+(i%11==5 ? ".png" : ".jpg"));
            Art(src,i,w,h);
            File.SetLastWriteTimeUtc(src, fixtureTime);
            templates.Add((new FileInfo(src),w,h));
        }
        var wav = Path.Combine(source,"silent.wav");
        using (var stream=new BinaryWriter(File.Create(wav)))
        {
            const int length=16000*12;
            stream.Write("RIFF"u8);stream.Write(length+36);stream.Write("WAVEfmt "u8);stream.Write(16);
            stream.Write(0x00010001);stream.Write(8000);stream.Write(16000);stream.Write(0x00100002);
            stream.Write("data"u8);stream.Write(length);stream.Write(new byte[length]);
        }
        File.SetLastWriteTimeUtc(wav, fixtureTime);
        var audio=new FileInfo(wav);
        FileInfo? clip=null;
        if(!PerfOnly && Environment.GetEnvironmentVariable("IR_WALL_VIDEO_TEST") is { Length:>0 } external)
        {
            if(!Path.IsPathFullyQualified(external) || !string.Equals(Path.GetExtension(external),".mp4",StringComparison.OrdinalIgnoreCase))
                throw new InvalidDataException("Expected an absolute QA video path.");
            var copy=Path.Combine(source,"color-bars.mp4");
            File.Copy(external,copy);
            File.SetLastWriteTimeUtc(copy,fixtureTime);
            clip=new FileInfo(copy);
        }
        using var db=DatabaseFactory.Open();
        using var tx=db.BeginTransaction();
        using var cmd=db.CreateCommand();
        cmd.Transaction=tx;
        cmd.CommandText="""
            INSERT INTO images(path,file_name,ext,size_bytes,mtime,width,height,folder_id,status,indexed_at)
            VALUES($path,$name,$ext,$size,$mtime,$width,$height,$folder,0,$index)
            """;
        var p=cmd.Parameters.AddWithValue("$path","");
        var n=cmd.Parameters.AddWithValue("$name","");
        var ext=cmd.Parameters.AddWithValue("$ext","");
        var bytes=cmd.Parameters.AddWithValue("$size",0L);
        var stamp=cmd.Parameters.AddWithValue("$mtime",0L);
        var width=cmd.Parameters.AddWithValue("$width",0);
        var height=cmd.Parameters.AddWithValue("$height",0);
        var index=cmd.Parameters.AddWithValue("$index",0L);
        cmd.Parameters.AddWithValue("$folder",folder.Id);
        var tagged=Environment.GetEnvironmentVariable("IR_GALLERY_MOTION_QA")=="1"
            ?Environment.GetEnvironmentVariable("IR_COMFY_QA_FIXTURES"):null;
        int links=0, sounds=0;
        for(var i=0;i<Count;i++)
        {
            var (file,w,h)=templates[i%templates.Count];
            if (!GalleryGapsQa && i%17==3) { file=audio; sounds++; }
            // Only the two immediate neighbours in the synthetic set change for functional video tests.
            if (clip!=null && (i==1 || i==Count-2)) { file=clip; w=480; h=270; }
            if(tagged!=null && i is 2 or 3)
            {
                string fixture=i==2?"tagged.mp4":"tagged.flac";
                string local=Path.Combine(source,fixture);
                File.Copy(Path.Combine(tagged,fixture),local);
                File.SetLastWriteTimeUtc(local,fixtureTime);
                file=new FileInfo(local);
                w=160;h=96;
            }
            var name=$"wall-{i:D5}{file.Extension}";
            var path=Path.Combine(assets,name);
            if (CreateHardLinkW(path,file.FullName,0)) links++;
            else File.Copy(file.FullName,path);
            n.Value=name;p.Value=path;ext.Value=file.Extension;bytes.Value=file.Length;
            stamp.Value=File.GetLastWriteTimeUtc(path).Ticks;
            width.Value=file==audio ? DBNull.Value : w;
            height.Value=file==audio ? DBNull.Value : h;
            index.Value=DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
            cmd.ExecuteNonQuery();
        }
        tx.Commit();
        using var check=db.CreateCommand();
        check.CommandText="SELECT COUNT(DISTINCT path) FROM images";
        if ((long)check.ExecuteScalar()! != Count) throw new InvalidDataException("Fixture count mismatch");
        Log("seed",new {count=Count,sounds,links,templates=templates.Count,videoFixtures=(clip==null?0:2)+(tagged!=null?1:0),wallpaper="white diagonal lines over blue and amber"});
    }

    private async Task<JsonElement> Js(string expression, int timeoutMs = 8000)
    {
        var json=await core.ExecuteScriptAsync(expression).WaitAsync(TimeSpan.FromMilliseconds(timeoutMs));
        return JsonSerializer.Deserialize<JsonElement>(json);
    }

    private async Task Until(string expression,string name,int limit=12000)
    {
        var sw=Stopwatch.StartNew();
        do
        {
            if ((await Js(expression, Math.Max(1, limit-(int)sw.ElapsedMilliseconds))).ValueKind==JsonValueKind.True) {Log(name, new {wait=sw.ElapsedMilliseconds});return;}
            await Task.Delay(80);
        } while (sw.ElapsedMilliseconds<limit);
        throw new TimeoutException($"{name}: {expression}");
    }

    private async Task<JsonElement> Protocol(string method,object? args=null)
    {
        var json=await core.CallDevToolsProtocolMethodAsync(method,JsonSerializer.Serialize(args??new{}))
            .WaitAsync(TimeSpan.FromSeconds(10));
        return JsonSerializer.Deserialize<JsonElement>(json);
    }

    private async Task<string> Shot(string name)
    {
        var path=Path.Combine(output,name+".png");
        await using var file=File.Create(path);
        await core.CapturePreviewAsync(CoreWebView2CapturePreviewImageFormat.Png,file).WaitAsync(TimeSpan.FromSeconds(10));
        Log("shot",name);
        return path;
    }

    private Task Pointer(string type,double x,double y,string button="none",int buttons=0,int clickCount=0)
        => Protocol("Input.dispatchMouseEvent",new{type,x,y,button,buttons,clickCount});
    private async Task Click(double x,double y,int count=1)
    {
        await Pointer("mouseMoved",x,y);
        for(var i=1;i<=count;i++)
        {
            await Pointer("mousePressed",x,y,"left",1,i);
            await Pointer("mouseReleased",x,y,"left",0,i);
        }
    }
    private async Task Key(string key)
    {
        var code=key=="r"?"KeyR":key;
        var vk=key=="r"?82:27;
        foreach(var type in new[]{"keyDown","keyUp"})
            await Protocol("Input.dispatchKeyEvent",new{type,key,code,windowsVirtualKeyCode=vk});
    }
    private async Task Drag(double x,double y,double dx,double dy,string button,int steps)
    {
        var mask=button=="left"?1:2;
        await Pointer("mouseMoved",x,y);
        await Pointer("mousePressed",x,y,button,mask,1);
        for(int i=1;i<=steps;i++)
        {
            await Pointer("mouseMoved",x+dx*i/steps,y+dy*i/steps,button,mask);
            await Task.Delay(16);
        }
    }

    private async Task<(double X,double Y,long Id)> Target(string kind, bool offCenter=false)
    {
        var args=JsonSerializer.Serialize(kind)+","+JsonSerializer.Serialize(offCenter);
        var query="WallProbe.idle() ? WallProbe.target("+args+") : null";
        string? previous=null;
        for(int i=0;i<20;i++)
        {
            var point=await Js(query);
            if(point.ValueKind==JsonValueKind.Object && point.GetRawText()==previous)
            {
                Log("hit-"+kind, point);
                return (point.GetProperty("x").GetDouble(),point.GetProperty("y").GetDouble(),point.GetProperty("id").GetInt64());
            }
            previous=point.GetRawText();
            await Task.Delay(80);
        }
        Log("miss-"+kind,await Js("WallProbe.hits("+args+").slice(0,12)"));
        throw new InvalidOperationException("No stable, pointer-accessible target: "+kind);
    }

    private async Task Enter()
    {
        await Until("!!document.querySelector('.cs-bar-content button[aria-label=\"更多工具操作\"],.cs-bar-content button:has(.lucide-ellipsis)')","gallery toolbar",30000);
        await Js("document.querySelector('.cs-bar-content button[aria-label=\"更多工具操作\"],.cs-bar-content button:has(.lucide-ellipsis)').click()");
        const string entry="[...document.querySelectorAll('.cs-toolbar-popup button')].find(b=>/3D/.test(b.textContent))";
        await Until("!!"+entry,"wall menu");
        await Js(entry+".click()");
        await Until("document.querySelectorAll('.ir-pw-card[data-asset-id]').length>0","wall cards mounted");
        await Until("WallProbe.images().filter(i=>i.complete&&i.naturalWidth>0).length>=20","real card thumbnails",30000);
        await Task.Delay(350);
        await Js("WallProbe.watch()");
        if (!FinishOnly) await ShowWallControls();
    }

    private async Task Back()
    {
        await Js("document.querySelector('button[data-wall-back]')?.click()");
        await Until("!document.querySelector('.ir-pw-root')&&!!document.querySelector('.cs-gallery-card')","masonry restored");
        await Task.Delay(600);
    }

    private async Task<int> Listeners(string expression)
    {
        var value = await Protocol("Runtime.evaluate",new{expression, objectGroup="wall-probe"});
        var objectId = value.GetProperty("result").GetProperty("objectId").GetString();
        var events = await Protocol("DOMDebugger.getEventListeners",new{objectId, depth=1});
        return events.GetProperty("listeners").GetArrayLength();
    }

    private async Task<(int Listeners, int Retained)> Memory(string phase,bool collect)
    {
        try { return await SampleMemory(phase,collect); }
        catch (Exception e)
        {
            Log(phase+"-unavailable",e.ToString());
            Check(false, "memory instrumentation "+phase);
            return (-1,-1);
        }
    }

    private async Task<(int Listeners, int Retained)> SampleMemory(string phase,bool collect)
    {
        if (collect)
        {
            await Protocol("HeapProfiler.collectGarbage");
            await Task.Delay(150);
            await Protocol("HeapProfiler.collectGarbage");
        }
        var dom=await Protocol("Memory.getDOMCounters");
        var heap=await Protocol("Runtime.getHeapUsage");
        int win, doc;
        try { win=await Listeners("window"); doc=await Listeners("document"); }
        finally { await Protocol("Runtime.releaseObjectGroup",new{objectGroup="wall-probe"}); }
        var alive=(await Js("WallProbe.retained()")).GetInt32();
        long privateBytes=0;
        var processes=new List<object>();
        foreach(var pid in core.Environment.GetProcessInfos().Select(x=>x.ProcessId).Append(Environment.ProcessId).Distinct())
        {
            try
            {
                using var process=Process.GetProcessById(pid);
                var bytes=process.PrivateMemorySize64;
                privateBytes+=bytes;
                processes.Add(new{pid,bytes});
            }
            catch(Exception e) when (e is ArgumentException or InvalidOperationException or System.ComponentModel.Win32Exception)
            { Log("process-unavailable",new {pid, reason=e.GetType().Name}); }
        }
        Log(phase,new{collect,dom,heap,win,doc,alive,privateBytes,processes});
        return (win+doc,alive);
    }

    private const string InstallProbe="""
    (() => {
      const root=()=>document.querySelector('.ir-pw-root');
      const cards=()=>[...document.querySelectorAll('.ir-pw-card[data-asset-id]')];
      const images=()=>[...document.querySelectorAll('.ir-pw-card-media img')];
      const refs=[], errors=[];
      const onError=e=>errors.push(String(e.message||e.reason||'unknown').slice(0,200));
      window.addEventListener('error',onError); window.addEventListener('unhandledrejection',onError);
      const data=()=>root()?.dataset||{};
      const hits=(kind,offCenter=false)=>{
        const points=[];
        for(const card of cards()){
          const z=Number(card.dataset.wallZ);
          if(card.dataset.mediaKind!==kind || (offCenter&&z>=0))continue;
          const media=card.querySelector('.ir-pw-media');
          if(!media || (kind==='image' && ![...media.querySelectorAll('img')].some(i=>i.naturalWidth)))continue;
          // Aim at the image/poster, not metadata, player transport or the scrub bar.
          const r=media.getBoundingClientRect();
          if(r.width<40||r.height<40)continue;
          const x=Math.round(r.x+r.width*.5),y=Math.round(r.y+r.height*.5);
          if(x<30||y<70||x>innerWidth-30||y>innerHeight-60)continue;
          const top=document.elementFromPoint(x,y);
          const hit=top?.closest('.ir-pw-card')===card&&!top.closest('button,[data-wall-resize],.cs-wall-scrub-zone,.cs-wall-card-controls');
          points.push({x,y,id:Number(card.dataset.assetId),z,hit,top:top?.className||top?.tagName,
            d:Math.hypot(x-innerWidth/2,y-innerHeight/2)});
        }
        return points.sort((a,b)=>a.d-b.d);
      };
      const target=(kind,offCenter)=>hits(kind,offCenter).find(p=>p.hit)||null;
      // Longest uncovered span along each visible wall edge, in CSS pixels.
      // Projected bounding boxes include rotated corners. Record, never gate on this estimate.
      const edgeGaps=(base,list)=>{
        const left=Math.max(0,base.left),right=Math.min(innerWidth,base.right);
        const top=Math.max(0,base.top),bottom=Math.min(innerHeight,base.bottom);
        const boxes=list.map(c=>({l:c.x-c.w/2,r:c.x+c.w/2,t:c.y-c.h/2,b:c.y+c.h/2}));
        const gap=(start,end,segments)=>{
          let cursor=start,largest=0;
          for(const [lo,hi] of segments.sort((a,b)=>a[0]-b[0])){
            if(hi<=cursor||lo>=end)continue;
            largest=Math.max(largest,lo-cursor);
            cursor=Math.max(cursor,hi);
          }
          return +Math.max(largest,end-cursor).toFixed(1);
        };
        const vertical=x=>gap(top,bottom,boxes.filter(b=>b.l<=x&&b.r>=x).map(b=>[b.t,b.b]));
        const horizontal=y=>gap(left,right,boxes.filter(b=>b.t<=y&&b.b>=y).map(b=>[b.l,b.r]));
        return {left:vertical(left),right:vertical(right),top:horizontal(top),bottom:horizontal(bottom)};
      };
      // Compare local layout dimensions before the perspective transform. A
      // cover fit must fill the slot; contain is safe only for matched ratios.
      const fitCheck=el=>{
        const holder=el.closest('.ir-pw-media');
        const w=el.naturalWidth||el.videoWidth, h=el.naturalHeight||el.videoHeight;
        if(!holder||!w||!h||!el.clientWidth||!el.clientHeight)return null;
        const fit=getComputedStyle(el).objectFit, rw=el.clientWidth/w, rh=el.clientHeight/h;
        const factor=fit==='cover'?Math.max(rw,rh):Math.min(rw,rh);
        const gap=Math.max(0,holder.clientWidth-Math.min(el.clientWidth,w*factor),
          holder.clientHeight-Math.min(el.clientHeight,h*factor))/2;
        return {fit,gap:+gap.toFixed(2),slot:[holder.clientWidth,holder.clientHeight],source:[w,h]};
      };
      const geometry=()=>{
        const base=root().getBoundingClientRect(),list=cards().map(card=>{
          const r=card.getBoundingClientRect(), media=card.querySelector('.ir-pw-card-tilt .ir-pw-card-media');
          const image=media?.querySelector('img[data-thumb-ready="1"]')??media?.querySelector('img'), x=r.x+r.width*.5,y=r.y+r.height*.5;
          return {id:card.dataset.assetId,x,y,area:r.width*r.height,w:r.width,h:r.height,z:Number(card.dataset.wallZ),
            shade:Number(card.dataset.wallShade),image:!!image,ready:!!image?.naturalWidth,kind:card.dataset.mediaKind,
            effectiveScale:r.width/Math.max(1,card.offsetWidth),widthExcess:r.width-card.offsetWidth,
            cssWidth:card.offsetWidth,shadow:getComputedStyle(card.querySelector('.ir-pw-card-tilt')).boxShadow!=='none',
            fit:image&&card.dataset.mediaKind==='image' ? fitCheck(image):null,
            inside:x>36&&y>80&&x<innerWidth-36&&y<innerHeight-70&&document.elementFromPoint(x,y)?.closest('.ir-pw-card')===card,
            opacity:Math.min(...[card,card.querySelector('.ir-pw-card-tilt'),media,image].filter(Boolean).map(e=>+getComputedStyle(e).opacity)),
            layers:!!media};
        }).sort((a,b)=>b.z-a.z);
        const lead=list[0],ring=list.slice(1,7),urls=images().map(i=>i.currentSrc||i.src);
        const media=list.filter(c=>c.kind==='audio'||c.kind==='video'),photos=list.filter(c=>c.fit);
        return {viewport:[innerWidth,innerHeight],wall:[base.width,base.height],count:list.length,unique:new Set(list.map(c=>c.id)).size,
          mediaScales:media.map(c=>({kind:c.kind,effectiveScale:c.effectiveScale,widthExcess:c.widthExcess})),
          nextZ:ring[0]?.z,photoCount:photos.length,unfilled:photos.filter(c=>c.fit.gap>1).map(c=>({id:c.id,...c.fit})),
          edgeMaxGapCssPx:edgeGaps(base,list),
          lead,ratio:lead.area/Math.max(...ring.map(c=>c.area)),layers:list.every(c=>c.layers),minOpacity:Math.min(...list.map(c=>c.opacity)),
          maxShade:Math.max(...list.map(c=>c.shade)),ready:list.filter(c=>c.ready).length,images:urls.length,
          tier420:urls.filter(x=>/[?&]thumb=420(&|$)/.test(x)).length,
          tier640:urls.filter(x=>x.includes('thumb=640')).length,tier800:urls.filter(x=>x.includes('thumb=800')).length,
          cached:urls.filter(x=>x.startsWith('https://ir-thumbnails-')).length,alphaTier:urls.filter(x=>/[?&]hd=(640|800)(&|$)/.test(x)).length,
          rawCount:urls.filter(x=>x.startsWith('https://ir-media.local')&&!x.includes('thumb=')&&!/[?&]hd=(640|800)(&|$)/.test(x)).length,
          samples:hits('image').filter(p=>p.hit&&p.x>36&&p.y>80&&p.x<innerWidth-36&&p.y<innerHeight-70).map(p=>[p.x,p.y]),
          blockedPhotos:hits('image').filter(p=>!p.hit).slice(0,5),camera:{...data()}};
      };
      let frames=[],handle=0;
      const tick=t=>{frames.push(t);handle=requestAnimationFrame(tick)};
      window.WallProbe={images,target,hits,geometry,errors,data,fitCheck,
        signature:()=>cards().slice(0,12).map(c=>c.dataset.assetId+'/'+c.style.transform).join('|'),
        watch:()=>{for(const node of [root(),...cards()])refs.push(new WeakRef(node));},
        retained:()=>refs.filter(r=>r.deref()).length,
        idle:()=>['false','0'].includes(data().wallAwake),
        start:()=>{frames=[];handle=requestAnimationFrame(tick)},
        end:()=>{cancelAnimationFrame(handle);handle=0;const spans=frames.slice(1).map((v,i)=>v-frames[i]).sort((a,b)=>a-b);
          return {frames:frames.length,p50:spans[Math.floor(spans.length*.5)],p95:spans[Math.floor(spans.length*.95)],max:Math.max(...spans),over50:spans.filter(v=>v>50).length}},
        detach:()=>{cancelAnimationFrame(handle);removeEventListener('error',onError);removeEventListener('unhandledrejection',onError);delete window.WallProbe}
      };
    })()
    """;

    private async Task ClickControl(string selector, int clicks=1)
    {
        var css=JsonSerializer.Serialize(selector);
        var pt=await Js("(()=>{const el=document.querySelector("+css+");if(!el)return null;"+
            "const r=el.getBoundingClientRect(),x=r.x+r.width/2,y=r.y+r.height/2;"+
            "return el.contains(document.elementFromPoint(x,y))?[x,y]:null})()");
        if (pt.ValueKind!=JsonValueKind.Array) throw new InvalidOperationException("Control not hittable: "+selector);
        await Click(pt[0].GetDouble(),pt[1].GetDouble(),clicks);
    }

    private async Task SetWallBlur(bool enabled, bool checkSave)
    {
        string value=enabled?"true":"false";
        await ShowWallControls();
        await ClickControl("[data-wall-blur]");
        await Until("document.querySelector('[data-wall-blur]')?.getAttribute('aria-pressed')==='"+value+
            "' && document.querySelector('.cs-custom-bg-layer.active')?.getAttribute('data-wall-soften')==='"+value+"'",
            "wall blur "+value);
        await Task.Delay(550);
        if (checkSave)
        {
            bool saved=await WaitSetting("wallEffectsV1", x=>x.TryGetProperty("wallBlur",out var e)&&
                e.ValueKind==(enabled ? JsonValueKind.True : JsonValueKind.False));
            Check(saved, "wall blur persisted "+value);
        }
    }

    private static async Task<bool> WaitSetting(string key, Func<JsonElement,bool> predicate)
    {
        var store=new SettingsStore();
        for(int i=0;i<40;i++)
        {
            using var saved=JsonDocument.Parse(store.Get("CanvasUiSettingsV1")??"{}");
            if(saved.RootElement.TryGetProperty(key,out var value) && value.ValueKind==JsonValueKind.Object && predicate(value))
                return true;
            await Task.Delay(100);
        }
        return false;
    }

    private async Task InspectBackground(Func<Task> pan)
    {
        const string settings="""
            (() => {
              const layer=document.querySelector('.cs-custom-bg-layer.active');
              return {pressed:document.querySelector('[data-wall-blur]')?.getAttribute('aria-pressed'),
                soften:layer?.dataset.wallSoften, filter:getComputedStyle(layer).filter,
                image:getComputedStyle(layer.querySelector('.cs-custom-bg-img')).filter};
            })()
            """;
        var initial=await Js(settings);
        Log("background-off",initial);
        Check(initial.GetProperty("pressed").GetString()=="false" && initial.GetProperty("soften").GetString()=="false",
              "unblurred wallpaper by default");
        var off=await Shot("02a-wallpaper-sharp");
        await SetWallBlur(true,true);
        var blurred=await Js(settings);
        Log("background-on",blurred);
        var on=await Shot("02b-wallpaper-soft");
        using var first=SKBitmap.Decode(off);
        using var second=SKBitmap.Decode(on);
        int changed=0, samples=0;
        for(int y=90;y<Math.Min(first.Height,second.Height)-60;y+=6)
        for(int x=5;x<Math.Min(first.Width,second.Width);x+=6)
        {
            var a=first.GetPixel(x,y);
            var b=second.GetPixel(x,y);
            if(Math.Abs(a.Red-b.Red)+Math.Abs(a.Green-b.Green)+Math.Abs(a.Blue-b.Blue)>24) changed++;
            samples++;
        }
        Log("blur-pixel-contrast",new {changed,samples});
        Check(changed>50 && initial.GetProperty("image").GetString()=="none" &&
            blurred.GetProperty("image").GetString()!.Contains("blur("),"blur changes the wallpaper filter and rendered pixels");
        await pan();
        await SetWallBlur(false,true);
        await Shot("02c-wallpaper-restored");
    }

    private async Task InspectWindow(MainWindow host)
    {
        int drag=0, maximize=0;
        void Observe(object? sender, CoreWebView2WebMessageReceivedEventArgs args)
        {
            using var packet=JsonDocument.Parse(args.WebMessageAsJson);
            var root=packet.RootElement;
            if(root.ValueKind!=JsonValueKind.Object || !root.TryGetProperty("method",out var method) ||
                method.ValueKind!=JsonValueKind.String) return;
            if(method.GetString() is "windowDrag" or "startWindowDrag") drag++;
            if(method.GetString()=="windowMaximize") maximize++;
        }
        async Task<bool> NativeState(System.Windows.WindowState target)
        {
            for(int i=0;i<30 && host.WindowState!=target;i++)await Task.Delay(80);
            return host.WindowState==target;
        }
        core.WebMessageReceived+=Observe;
        try
        {
            var signature=await Js("WallProbe.signature()");
            var bar=await Js("""
              (()=>{const el=document.querySelector('[data-wall-drag]'),r=el.getBoundingClientRect();
                const x=r.x+r.width/2,y=r.y+r.height/2;return {x,y,hit:el.contains(document.elementFromPoint(x,y))}})()
              """);
            Check(bar.GetProperty("hit").GetBoolean(),"wall title area receives pointer input");
            var x=bar.GetProperty("x").GetDouble();var y=bar.GetProperty("y").GetDouble();
            await Drag(x,y,42,8,"left",6);
            await Pointer("mouseReleased",x+42,y+8,"left",0,1);
            await Task.Delay(250);
            // CDP controls only the test WebView. The physical-button guard in
            // BeginDrag intentionally keeps the OS modal move loop inactive.
            var dragRequests=drag;
            Check(dragRequests>0 && (await Js("WallProbe.signature()")).GetString()==signature.GetString(),
                "title drag delivered to host without panning the wall");
            await ClickControl("[data-wall-drag]",2);
            var enlarged=await NativeState(System.Windows.WindowState.Maximized);
            Check(enlarged,"double-click title maximizes native window");
            if(enlarged)
            {
                await Task.Delay(450);
                await Shot("02d-maximized");
                await ClickControl("[data-wall-drag]",2);
                var normal=await NativeState(System.Windows.WindowState.Normal);
                Check(normal && maximize>=2,"double-click title restores native window");
                if(!normal)host.WindowState=System.Windows.WindowState.Normal;
                await Task.Delay(450);
            }
            Log("title-host-messages",new {dragRequests,maximize,physicalMoveTested=false});
            await Shot("02e-restored");
        }
        finally {core.WebMessageReceived-=Observe;}
    }

    private async Task InspectVideo()
    {
        if(string.IsNullOrEmpty(Environment.GetEnvironmentVariable("IR_WALL_VIDEO_TEST")))
        {
            Log("video-unavailable","IR_WALL_VIDEO_TEST not supplied");
            return;
        }
        var (x,y,id)=await Target("video");
        await Click(x,y);
        await Until("Array.from(document.querySelectorAll('.ir-pw-card video')).some(v=>v.readyState>=2&&v.videoWidth>0)",
            "real video loaded in a wall slot",18000);
        try
        {
            await Pointer("mouseMoved",15,55);
            await Task.Delay(300);
            var v=await Js("""
              (()=>{const el=document.querySelector('.ir-pw-card video'), card=el.closest('.ir-pw-card'),
                width=card.getBoundingClientRect().width;
                return {id:+card.dataset.assetId,frame:WallProbe.fitCheck(el),effectiveScale:width/card.offsetWidth,
                  widthExcess:width-card.offsetWidth,playing:!el.paused,clock:el.currentTime}})()
              """);
            Log("inline-video",v);
            var frame=v.GetProperty("frame");
            Check(v.GetProperty("id").GetInt64()==id && v.GetProperty("widthExcess").GetDouble()<=1 &&
                frame.ValueKind==JsonValueKind.Object && frame.GetProperty("gap").GetDouble()<=1,
                "real video uses the chosen card, fills frame, and stays at or below 1x");
            await Shot("02f-inline-video");
            if (FinishOnly) await SwitchWallVideo(id);
        }
        finally
        {
            await Js("document.querySelector('.ir-pw-dock .cs-dock-right button:last-child')?.click()");
            await Task.Delay(280);
        }
    }

    private async Task InspectEffects()
    {
        await ShowWallControls();
        await ClickControl("[data-wall-effects]");
        const string range="document.querySelector('[data-wall-drawer] input[data-wall-control=maxOuterShade]')";
        await Until("!!"+range,"wall effects open");
        await Task.Delay(400);
        await Shot(FinishOnly ? "finish-03-effects" : "11a-effects");
        var before=await Js("(()=>{const r="+range+";r.scrollIntoView({block:'center',behavior:'instant'});return +r.value})()");
        await Task.Delay(100);
        var point=await Js("(()=>{const r="+range+".getBoundingClientRect();return [r.x+r.width*.37,r.y+r.height*.5]})()");
        await Click(point[0].GetDouble(),point[1].GetDouble());
        await Task.Delay(280);
        var current=(await Js("+"+range+".value")).GetDouble();
        var button=await Js("document.querySelector('[data-wall-drawer] input[data-wall-control=wallBlur]')?.checked===false");
        var view=await Js("WallProbe.geometry()");
        var limits=await Js("""
            (()=>{const c=document.querySelector('[data-wall-drawer] input[data-wall-control=maxVisibleCards]');
            return c?{min:+c.min,max:+c.max,value:+c.value}:null})()
            """);
        Log("effects-change",new{previous=before.GetDouble(),current,maxShade=view.GetProperty("maxShade"),limits});
        Check(limits.ValueKind==JsonValueKind.Object && limits.GetProperty("min").GetInt32()==36 &&
            limits.GetProperty("max").GetInt32()==PoolCap && limits.GetProperty("value").GetInt32()==56,
            "drawer offers a 36 to 100 card budget, default 56");
        Check(button.GetBoolean() && Math.Abs(current-before.GetDouble())>.005 &&
            view.GetProperty("maxShade").GetDouble()<=current+.002,"drawer reflects blur off and updates shading");
        await Shot("11b-effects-changed");
        await Key("Escape");
        await Until("!document.querySelector('[data-wall-drawer]')&&!!document.querySelector('.ir-pw-root')",
            "Esc closes effects only");
        var saved=await WaitSetting("wallEffectsV1",value=>value.TryGetProperty("maxOuterShade",out var shade) &&
            shade.TryGetDouble(out var d) && Math.Abs(current-d)<.001);
        Check(saved,"wall effects persisted in the isolated database");
    }

    private void CheckThumbnailSources(JsonElement g)
    {
        // Include the host's low-cost preview for distant cards only. A 420
        // response is never sufficient proof that the central JPG is sharp.
        var lead = g.GetProperty("lead");
        var size = lead.GetProperty("fit").GetProperty("source");
        Check(g.GetProperty("ready").GetInt32()>=20 && g.GetProperty("rawCount").GetInt32()==0 &&
            g.GetProperty("tier420").GetInt32()+g.GetProperty("tier640").GetInt32()+
            g.GetProperty("tier800").GetInt32()+g.GetProperty("cached").GetInt32()>=20 &&
            Math.Max(size[0].GetInt32(),size[1].GetInt32())>=800,
            "roaming uses real thumbnail URLs and the centre reaches 800px");
    }

    private async Task InspectCards()
    {
        await Until("WallProbe.idle()", "initial idle");
        await Task.Delay(1000);
        var g=await Js("WallProbe.geometry()");
        Log("front-projection",g);
        var lead=g.GetProperty("lead");
        var count=g.GetProperty("count").GetInt32();
        Check(count is >=48 and <=56 && g.GetProperty("unique").GetInt32()==count,
            "default projection has 48 to 56 distinct asset IDs");
        Check(g.GetProperty("photoCount").GetInt32()>0 && g.GetProperty("unfilled").GetArrayLength()==0,
            "decoded photos fill each frame within a pixel");
        var media=g.GetProperty("mediaScales").EnumerateArray().ToArray();
        Check(media.Length>0 && media.All(item=>item.GetProperty("widthExcess").GetDouble()<=1),
            "default media cards do not exceed native CSS width");
        Check(g.GetProperty("layers").GetBoolean() && g.GetProperty("minOpacity").GetDouble()>=.999 &&
            g.GetProperty("maxShade").GetDouble()<=.301 && lead.GetProperty("shade").GetDouble()<=.01,
            "three layers, opaque media and bounded shading");
        Check(Math.Abs(lead.GetProperty("z").GetDouble())<=.01 && g.GetProperty("nextZ").GetDouble()<0 &&
            Math.Abs(lead.GetProperty("widthExcess").GetDouble())<=1 && lead.GetProperty("shadow").GetBoolean(),
            "center at 1x and Z=0 with shadow and receding neighbours");
        CheckThumbnailSources(g);
        try
        {
            await Until("!!document.querySelector('.ir-pw-media--alpha img[data-thumb-ready=\"1\"][data-thumb-hd=\"1\"]')",
                "transparent image received a bounded alpha preview");
        }
        catch(TimeoutException e)
        {
            Check(false,"alpha thumbnail readiness");
            Log("alpha-probe",new {e.Message, alphaCards=await Js("document.querySelectorAll('.ir-pw-media--alpha').length")});
        }
        var first=await Shot("01-wall");
        // Change only the underlying wallpaper for an A/B pixel check, then restore its exact inline style.
        const string bg="document.querySelector('.cs-custom-bg-layer.active .cs-custom-bg-img')";
        var style=await Js(bg+".style.cssText");
        string second;
        try
        {
            await Js(bg+".style.setProperty('filter','invert(1)','important')");
            await Task.Delay(650);
            second=await Shot("02-inverted-wallpaper");
        }
        finally { await Js(bg+".style.cssText="+style.GetRawText()); }
        using var before=SKBitmap.Decode(first);
        using var after=SKBitmap.Decode(second);
        var scaleX=before.Width/g.GetProperty("viewport")[0].GetDouble();
        var scaleY=before.Height/g.GetProperty("viewport")[1].GetDouble();
        int Diff(int x,int y)
        {
            var a=before.GetPixel(x,y);
            var b=after.GetPixel(x,y);
            return Math.Max(Math.Abs(a.Red-b.Red),Math.Max(Math.Abs(a.Green-b.Green),Math.Abs(a.Blue-b.Blue)));
        }
        var deltas=new List<int>();
        foreach(var xy in g.GetProperty("samples").EnumerateArray())
        {
            int cx=(int)(xy[0].GetDouble()*scaleX),cy=(int)(xy[1].GetDouble()*scaleY);
            for(int row=-8;row<=8;row+=4)
            for(int col=-8;col<=8;col+=4) deltas.Add(Diff(cx+col,cy+row));
        }
        deltas.Sort();
        var contrast=0;
        for(var y=45; y<before.Height; y+=8)
        for(var x=5; x<before.Width; x+=8) if(Diff(x,y)>12)contrast++;
        var p95=deltas.Count>0?deltas[(int)(deltas.Count*.95)]:255;
        Log("wallpaper-ab",new{cards=g.GetProperty("samples").GetArrayLength(),pixels=deltas.Count,p95,max=deltas.LastOrDefault(),contrast});
        Check(deltas.Count>=100 && p95<=4 && contrast>50,"opaque interiors under inverted high-contrast wallpaper");
        await Task.Delay(400);
    }

    private async Task Gestures()
    {
        var (x,y,_)=await Target("image");
        var before=await Js("WallProbe.signature()");
        var viewport=await Js("[innerWidth,innerHeight]");
        var width=viewport[0].GetDouble();var height=viewport[1].GetDouble();
        var left=Math.Min(x-80,width*.27);
        await Js("WallProbe.start()");
        await Drag(x,y,-left,36,"left",18);
        await Pointer("mouseReleased",x-left,y+36,"left",0,1);
        await Task.Delay(600);
        var frames=await Js("WallProbe.end()");
        Log("pan-rAF-ms",frames);
        Check(frames.GetProperty("frames").GetInt32()>2 && before.GetString()!=(await Js("WallProbe.signature()")).GetString(),
            "left drag changes projection");
        await Until("WallProbe.idle()&&WallProbe.data().focused!=='true'","drag settles without focus",18000);
        await Shot("03-pan");

        var startX=width*.34;var startY=height*.36;
        var dx=width*.41;var dy=height*.38;
        await Drag(startX,startY,dx,dy,"right",22);
        try
        {
            await Task.Delay(350);
            var tilted=await Js("WallProbe.geometry()");
            Log("right-hold",tilted);
            var data=tilted.GetProperty("camera");
            static double Angle(JsonElement data,string key) =>
                Math.Abs(double.Parse(data.GetProperty(key).GetString()!,System.Globalization.CultureInfo.InvariantCulture));
            Check(Angle(data,"wallYaw") is >1 and <=14.01 && Angle(data,"wallPitch") is >1 and <=9.01,
                "right orbit limited to 14 and 9 degrees");
            await Shot("04-orbit");
        }
        finally {await Pointer("mouseReleased",startX+dx,startY+dy,"right",0,1);}
        await Until("WallProbe.idle()&&Math.abs(+WallProbe.data().wallYaw)<.02&&Math.abs(+WallProbe.data().wallPitch)<.02",
            "automatic spring return",14000);
        Check((await Js("!document.querySelector('[data-asset-menu]')")).GetBoolean(),"drag did not open context menu");
        await Shot("05-recenter");

        async Task Zoom(int delta,double bound,string label)
        {
            var counts = new List<int>();
            for(int step=0;step<10;step++)
            {
                await Protocol("Input.dispatchMouseEvent",new{type="mouseWheel",x=width/2,y=height/2,
                    deltaX=0,deltaY=delta,modifiers=2});
                await Task.Delay(70);
                counts.Add((await Js("document.querySelectorAll('.ir-pw-card[data-asset-id]').length")).GetInt32());
            }
            await Until("WallProbe.idle()&&Math.abs(+WallProbe.data().wallZoom-"+JsonSerializer.Serialize(bound)+")<.01",label,15000);
            var geometry=await Js("WallProbe.geometry()");
            Log(label+"-geometry",geometry);
            int settled=geometry.GetProperty("count").GetInt32();
            counts.Add(settled);
            Log(label+"-pool-counts",counts);
            Check(counts.All(count=>count>0 && count<=PoolCap) && settled==geometry.GetProperty("unique").GetInt32(),
                $"{label} stays within {PoolCap} cards and settles on distinct IDs");
            await Shot(label);
        }
        await Zoom(-900,1.45,"06-zoom-in");
        await Zoom(900,.85,"07-zoom-out");
        await Key("r");
        await Until("WallProbe.idle()&&Math.abs(+WallProbe.data().wallZoom-1)<.005","R reset");

        await InspectCardMenu();
        await InspectPhotoFocus();
        await InspectAudioFocus();
    }

    private async Task InspectCardMenu()
    {
        var (x,y,id)=await Target("image",true);
        await Drag(x,y,3,4,"right",1);
        await Pointer("mouseReleased",x+3,y+4,"right",0,1);
        await Until("!!document.querySelector('[data-asset-menu=\""+id+"\"]')","5 px right tap opens real asset menu");
        await Task.Delay(300);
        await Shot("08-context");
        await Key("Escape");
        await Until("!document.querySelector('[data-asset-menu]')&&!!document.querySelector('.ir-pw-root')","dismiss menu only");
    }

    private async Task InspectPhotoFocus()
    {
        var (x,y,_)=await Target("image");
        await Click(x,y);
        await Until("WallProbe.data().focused==='true'&&!!document.querySelector('.cs-wall-spotlight-shade.open .cs-wall-spotlight-media img')?.naturalWidth",
            "image focus full resolution");
        await Task.Delay(450);
        var focus=await Js("""
          (()=>{const img=document.querySelector('.cs-wall-spotlight-shade.open .cs-wall-spotlight-media img');
          return {w:img.naturalWidth,h:img.naturalHeight,thumbnail:img.currentSrc.includes('thumb=')||img.currentSrc.includes('ir-thumbnails-')}})()
          """);
        Log("focus-image",focus);
        Check(!focus.GetProperty("thumbnail").GetBoolean(),"focus switches from thumbnails to original media");
        var darkroom=await Js("""
          (() => {
            const card=document.querySelector('.cs-wall-spotlight-shade.open .cs-wall-spotlight-card');
            const media=card.querySelector('.cs-wall-spotlight-media'), image=media.querySelector('img');
            const bar=document.querySelector('.ir-pw-focus-bar');
            const bg=getComputedStyle(card).backgroundColor, area=media.getBoundingClientRect();
            const ink=bar?getComputedStyle(bar).backgroundColor:'';
            const rgb=(ink.match(/[\d.]+/g)||[]).map(Number);
            const strip=bar?.getBoundingClientRect();
            const expected=image.naturalWidth/image.naturalHeight;
            return {bg,ink,strip:strip?[strip.width,strip.height]:null,box:[area.width,area.height],
              clear:bg==='rgba(0, 0, 0, 0)'||bg==='transparent',
              hasInfo:!!strip&&strip.width>0&&strip.height>0&&strip.top>=-1&&strip.bottom<=innerHeight+1&&
                !!bar.textContent.trim()&&rgb.length>=3&&Math.max(...rgb.slice(0,3))<145,
              fit:getComputedStyle(image).objectFit,
              aspectErrorPx:Math.abs(area.width-area.height*expected)/Math.max(1,expected)};
          })()
          """);
        Log("focus-darkroom",darkroom);
        Check(darkroom.GetProperty("clear").GetBoolean() && darkroom.GetProperty("hasInfo").GetBoolean() &&
            darkroom.GetProperty("aspectErrorPx").GetDouble()<=2 && darkroom.GetProperty("fit").GetString()=="contain",
            "darkroom shows complete original aspect with a transparent frame and a dark info bar");
        await Shot("09-focus");
        await Key("Escape");
        await Until("!!document.querySelector('.ir-pw-root')&&WallProbe.data().focused!=='true'", "Esc returns to wall");
        await Task.Delay(500);
    }

    private async Task InspectAudioFocus()
    {
        var (x,y,id)=await Target("audio");
        await Click(x,y);
        await Until("!!document.querySelector('.ir-pw-card.is-playing[data-asset-id=\""+id+"\"]')&&WallProbe.data().focused!=='true'",
            "silent WAV plays inline");
        await Task.Delay(350);
        await Until("[...document.querySelectorAll('audio,video')].some(el=>!el.paused&&el.currentTime>0)",
            "inline media clock advances");
        await Shot("10-audio");
        await Click(x,y,2);
        await Until("WallProbe.data().focused==='true'","audio double click opens focus");
        await Task.Delay(350);
        await Shot("11-audio-focus");
        await Key("Escape");
        await Until("!!document.querySelector('.ir-pw-root')&&WallProbe.data().focused!=='true'","Esc leaves audio focus");
    }

    private async Task Recheck()
    {

        async Task VerifyStep(string label, Func<Task> work)
        {
            try { await work(); }
            catch (Exception error)
            {
                Check(false,"recheck "+label);
                Log(label+"-error",error.ToString());
                await Shot("recheck-"+label+"-failure");
                if((await Js("WallProbe.data().focused==='true'||!!document.querySelector('[data-asset-menu]')")).GetBoolean())
                    await Key("Escape");
                await Task.Delay(500);
            }
        }
        if (PerfOnly || string.IsNullOrWhiteSpace(Environment.GetEnvironmentVariable("IR_WALL_VIDEO_TEST")))
            throw new InvalidOperationException("Use IR_WALL_VIDEO_TEST and unset IR_WALL_PERF_ONLY for the targeted run.");
        // ProfileWall includes the front geometry and wallpaper A/B checks on the reset view.
        await VerifyStep("pan-and-geometry",ProfileWall);
        if ((await Js("!!document.querySelector('.ir-pw-root')")).GetBoolean()) await Back();
        await Enter();
        await Until("WallProbe.idle()","recheck stable wall",18000);
        await Task.Delay(900);
        var hitMap=await Js("""
            ['image','video','audio'].map(kind=>{
              const all=WallProbe.hits(kind), offAxis=all.filter(p=>p.z<0);
              return {kind,total:all.length,hit:all.filter(p=>p.hit).length,offAxis:offAxis.length,
                offAxisHits:offAxis.filter(p=>p.hit).length,blocked:all.filter(p=>!p.hit).slice(0,5)};
            })
            """);
        Log("recheck-hits",hitMap);
        Check(hitMap.EnumerateArray().All(group=>group.GetProperty("offAxisHits").GetInt32()>0),
            "receding image, audio and video cards all allow pointer input");
        await VerifyStep("video",InspectVideo);
        await VerifyStep("menu",InspectCardMenu);
        await VerifyStep("photo",InspectPhotoFocus);
        await VerifyStep("audio",InspectAudioFocus);
        var errors=await Js("WallProbe.errors");
        Log("page-errors",errors);
        Check(errors.GetArrayLength()==0,"no unhandled wall exceptions");
        await Back();
        Log("recheck-complete",new {failures});
    }

    private async Task Verify()
    {
        if(BackgroundQa){ await VerifyBackground(); return; }
        var host=new MainWindow(DesktopBridge.PreloadUiSettings(Task.CompletedTask), new SplashWindow(dark:true),"dark")
            {ShowActivated=false, ShowInTaskbar=false,Width=AddAssetsQa?1440:1920,Height=AddAssetsQa?900:1080};
        var exited=new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        CoreWebView2Environment? observedEnvironment=null;
        var started=false;
        host.Show();
        try
        {
            for(int i=0;i<350 && host.WebView.CoreWebView2==null;i++)await Task.Delay(80);
            core=host.WebView.CoreWebView2 ?? throw new InvalidOperationException("Main WebView unavailable");
            core.IsMuted=true;
            // A long scenario may collect a temporary environment wrapper and
            // lose its exit subscription before the browser actually closes.
            observedEnvironment=core.Environment;
            observedEnvironment.BrowserProcessExited+=(_,_)=>exited.TrySetResult();
            started=true;
            if(AddAssetsQa)
            {
                await VerifyAddAssets(host);
                return;
            }
            await Until("!!document.querySelector('.cs-gallery-card')&&!document.querySelector('.cs-startup-handoff')&&!!document.querySelector('.cs-custom-bg-layer.active .cs-custom-bg-img')",
                "real workbench gallery and wallpaper",50000);
            if(ReleaseQa){await VerifyUpdateCard(host);return;}
            if(NativeLanguageQa){await VerifyNativeLanguage(host);return;}
            if(Environment.GetEnvironmentVariable("IR_GALLERY_MOTION_QA")=="1"){await VerifyGalleryMotion();return;}
            if(GalleryGapsQa){await VerifyGalleryGaps(host);return;}
            if(ReviewQa){await VerifyReview(host);return;}
            if(OptionsQa){await VerifyOptions(host);return;}
            if(CutEntryQa){await VerifyCutEntry(host);return;}
            if(CareQa){await VerifyCare(host);return;}
            await SizeForPerformance(host);
            if (InspectorTiming)
            {
                await TimeInspector();
                return;
            }
            await Js(InstallProbe);
            await Task.Delay(700);
            if(RadialQa){await VerifyRadial(host);return;}
            if (DetailOnly)
            {
                await VerifyWallDetail(host);
                return;
            }
            if (FinishOnly)
            {
                await FinishWall(host);
                return;
            }
            if (Environment.GetEnvironmentVariable("IR_WALL_SOURCE_AUDIT")=="1")
            {
                await Enter();
                await Until("WallProbe.idle() && WallProbe.geometry().ready>=20 && WallProbe.geometry().lead.fit?.source?.includes(800)","sharp centre loaded",18000);
                var observation=await Js("WallProbe.geometry()");
                Log("thumbnail-audit",observation);
                CheckThumbnailSources(observation);
                Check(observation.GetProperty("tier420").GetInt32()>0,"distant preview tier is used");
                await Back();
                return;
            }
            if (RecheckOnly)
            {
                await Recheck();
                return;
            }
            if (!PerfOnly) await Shot("00-gallery");
            if (PerfOnly)
            {
                await ProfileWall();
                return;
            }
            // A failed measurement must not discard the remaining interaction evidence.
            try { await ProfileWall(); }
            catch (Exception e)
            {
                Check(false, "wall performance sequence");
                Log("performance-error",e.ToString());
                await Js("WallProbe.end()");
                await Shot("performance-failure");
                if((await Js("!!document.querySelector('.ir-pw-root')")).GetBoolean()) await Back();
            }
            await Memory("initial-gallery",false);
            await Enter();
            await Memory("wall-live",false);
            try { await InspectWindow(host); }
            catch(Exception e){ Check(false,"title controls"); Log("title-failure",e.ToString()); }
            try { await InspectVideo(); }
            catch(Exception e){ Check(false,"inline video"); Log("video-failure",e.ToString()); }
            try { await Gestures(); }
            catch(Exception error)
            {
                Check(false,"gesture sequence");
                Log("gesture-interruption",new {detail=error.ToString(),camera=await Js("WallProbe.data()")});
                await Shot("gesture-failure");
                if((await Js("WallProbe.data().focused==='true'||!!document.querySelector('[data-asset-menu]')")).GetBoolean())
                    await Key("Escape");
                await Task.Delay(300);
            }
            if((await Js("!!document.querySelector('.ir-pw-root')")).GetBoolean())
            {
                try { await InspectEffects(); }
                catch(Exception e){ Check(false,"effects controls"); Log("effects-failure",e.ToString()); await Shot("effects-failure"); }
                await Back();
            }
            await Memory("after-interactions",false);
            // Warm a regular enter/back cycle before comparing like-for-like post-GC samples.
            await Enter();
            await Back();
            // Compare both at the same delay after returning to the gallery.
            // First record short-lived in-flight image decoders separately.
            await Memory("warm-immediate",true);
            await Task.Delay(2200);
            var first=await Memory("warm-gallery",true);
            for(int i=1;i<=4;i++)
            {
                await Enter();
                await Until("WallProbe.idle()","idle-"+i);
                await Back();
                await Memory("released-"+i,false);
            }
            await Memory("final-immediate",true);
            await Task.Delay(2200);
            var last=await Memory("final-gallery",true);
            Check(first.Retained==0, "warm-up cards released after idle");
            Check(last.Retained==0,"post-GC wall roots and card weak references released");
            Check(first.Listeners>=0 && last.Listeners>=0 && last.Listeners<=first.Listeners,"no window/document listener growth");
            var errors=await Js("WallProbe.errors");
            Log("page-errors",errors);
            Check(errors.GetArrayLength()==0,"no unhandled wall exceptions");
            await Shot("12-gallery-restored");
        }
        catch
        {
            if(started)
            {
                try
                {
                    Log("failure-state",await Js("""
                        ({url:location.origin,active:document.visibilityState,
                          cards:document.querySelectorAll('.cs-gallery-card').length,
                          wall:document.querySelectorAll('.ir-pw-card').length,
                          camera:window.WallProbe?.data(), errors:window.WallProbe?.errors,
                          menus:[...document.querySelectorAll('[role=menu]')].map(m=>m.className)})
                        """));
                    await Shot("failure");
                }
                catch(Exception error){Log("capture-failed",error.Message);}
            }
            throw;
        }
        finally
        {
            if(started&&host.IsLoaded)
            {
                try { await Js("window.WallProbe?.detach()"); } catch(Exception error){Log("probe-cleanup",error.Message);}
            }
            if(host.IsLoaded)host.Close();
            if(started)
            {
                await exited.Task.WaitAsync(TimeSpan.FromSeconds(20));
                GC.KeepAlive(observedEnvironment);
                Log("browser-exited",true);
            }
        }
    }
}
