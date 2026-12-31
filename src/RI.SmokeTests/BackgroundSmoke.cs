using System.Diagnostics;
using System.Text.Json;
using System.Windows;
using Microsoft.Web.WebView2.Core;
using RI.DesktopHost;
using SkiaSharp;

internal sealed partial class PhotoWallSmoke
{
    private static bool BackgroundQa => Environment.GetEnvironmentVariable("IR_BACKGROUND_QA")=="1";

    // Install before the application bundle so pre-existing intervals are counted.
    // No polling, rAF loops, GC, input injection or extra JS clocks during a sample.
    private const string ActivityMeter="""
        (()=>{
          if(window.__irActivityMeter)return
          const timers=new Map(), frames=new Set(), id=crypto.randomUUID()
          let tick=0,delayed=0,raf=0,strings=0,visibility=0
          const byDelay={}
          document.addEventListener('visibilitychange',()=>visibility++)
          for(const type of ['Interval','Timeout']){
            const set=window['set'+type].bind(window), clear=window['clear'+type].bind(window),repeat=type==='Interval'
            window['set'+type]=function(callback,delay,...args){
              if(typeof callback!=='function'){strings++;return set(callback,delay,...args)}
              const key=type+':'+(Number(delay)||0)
              const handle=set(function(...params){
                if(!repeat){timers.delete(handle);delayed++}else tick++
                byDelay[key]=(byDelay[key]||0)+1
                return callback.apply(this,params)
              },delay,...args)
              timers.set(handle,{repeat,key})
              return handle
            }
            window['clear'+type]=function(handle){timers.delete(handle);return clear(handle)}
          }
          const frame=window.requestAnimationFrame.bind(window),cancel=window.cancelAnimationFrame.bind(window)
          window.requestAnimationFrame=fn=>{
            const handle=frame(t=>{frames.delete(handle);raf++;return fn(t)})
            frames.add(handle)
            return handle
          }
          window.cancelAnimationFrame=handle=>{frames.delete(handle);cancel(handle)}
          window.__irActivityMeter=()=>{
            const all=[...timers.values()],active=all.filter(x=>x.repeat)
            return {id,time:performance.now(),visibility,visible:document.visibilityState,
              focus:document.hasFocus(),tray:document.documentElement.hasAttribute('data-ir-background'),
              asleep:document.documentElement.hasAttribute('data-ir-sleep'),
              intervals:active.length,timeouts:all.length-active.length,pendingRAF:frames.size,
              pending:all.map(x=>x.key).slice(0,40),tick,delayed,raf,strings,byDelay:{...byDelay},
              animations:document.getAnimations().filter(a=>a.playState==='running').length,
              cards:document.querySelectorAll('.cs-gallery-card').length,
              ready:document.querySelectorAll('.cs-gallery-card img[data-thumb-ready="1"]').length,
              galleryScroll:document.querySelector('.cs-canvas-scroll')?.scrollTop}
          }
        })()
        """;

    private sealed record ProcessPoint(int Id,string Kind,long PrivateBytes,double CpuMs);
    private ProcessPoint[] ActivityProcesses()
    {
        var list=new List<ProcessPoint>();
        void Add(int id,string kind)
        {
            try
            {
                using var p=Process.GetProcessById(id);
                list.Add(new(id,kind,p.PrivateMemorySize64,p.TotalProcessorTime.TotalMilliseconds));
            }
            catch(Exception ex) when(ex is ArgumentException or InvalidOperationException or System.ComponentModel.Win32Exception)
            { Log("bg-process-left",new {id,kind,error=ex.GetType().Name}); }
        }
        Add(Environment.ProcessId,"Host");
        foreach(var p in core.Environment.GetProcessInfos().DistinctBy(p=>p.ProcessId))
            Add(p.ProcessId,p.Kind.ToString());
        return list.ToArray();
    }

    private async Task VerifyBackground()
    {
        RequirePrivateDesktop();
        var host=new MainWindow(DesktopBridge.PreloadUiSettings(Task.CompletedTask),new SplashWindow(dark:true),"dark")
            {ShowActivated=false,ShowInTaskbar=false,Width=1440,Height=900};
        var registered=new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        var exited=new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        host.WebView.CoreWebView2InitializationCompleted+=async (_,args)=>{
            try
            {
                if(!args.IsSuccess)throw new InvalidOperationException("Background QA initialization failed");
                var web=host.WebView.CoreWebView2!;
                web.IsMuted=true;
                web.Environment.BrowserProcessExited+=(_,_)=>exited.TrySetResult();
                await web.AddScriptToExecuteOnDocumentCreatedAsync(ActivityMeter);
                registered.TrySetResult();
            }
            catch(Exception error){registered.TrySetException(error);}
        };
        host.Show();
        try
        {
            await registered.Task.WaitAsync(TimeSpan.FromSeconds(35));
            core=host.WebView.CoreWebView2!;
            const string ready="!!document.querySelector('.cs-gallery-card')&&!document.querySelector('.cs-startup-handoff')";
            await Until(ready,"bg-workbench-ready",50000);
            if((await Js("typeof __irActivityMeter==='function'")).ValueKind!=JsonValueKind.True)
            {
                // Initialization event ordering depends on WebView2. Never reload after measurements start.
                core.Reload();
                await Until("typeof __irActivityMeter==='function'&&"+ready,"bg-probe-ready-after-navigation",50000);
            }
            var tray=host.WidgetMusic;
            host.Activate();
            await Task.Delay(7000);
            var original=await Js("__irActivityMeter().id");
            Log("bg-protocol",new {documents=1,assets=Count,seconds=30,cores=Environment.ProcessorCount,
                version=core.Environment.BrowserVersionString,original,host.Width,host.Height});
            await Shot("bg-foreground");
            async Task Sample(string phase)
            {
                var first=await Js("__irActivityMeter()");
                var start=ActivityProcesses();
                var previous=start;
                var cpu=new Dictionary<int,double>();
                var history=new List<object>();
                var sw=Stopwatch.StartNew();
                // Lightweight process-only samples catch disappearing child processes. No page wakeups.
                for(int i=1;i<=6;i++)
                {
                    await Task.Delay(Math.Max(1,5000*i-(int)sw.ElapsedMilliseconds));
                    var next=ActivityProcesses();
                    foreach(var p in next)
                    {
                        var last=previous.FirstOrDefault(info=>info.Id==p.Id);
                        if(last!=null)cpu[p.Id]=cpu.GetValueOrDefault(p.Id)+Math.Max(0,p.CpuMs-last.CpuMs);
                    }
                    previous=next;
                    history.Add(new {elapsed=sw.ElapsedMilliseconds,bytes=next.Sum(p=>p.PrivateBytes),count=next.Length});
                }
                sw.Stop();
                var end=await Js("__irActivityMeter()");
                int Change(string name)=>end.GetProperty(name).GetInt32()-first.GetProperty(name).GetInt32();
                var cpuMs=cpu.Values.Sum();
                var oneCore=100.0*cpuMs/sw.Elapsed.TotalMilliseconds;
                var hostCpu=cpu.GetValueOrDefault(Environment.ProcessId);
                Log("bg-"+phase,new {
                    elapsedMs=sw.ElapsedMilliseconds,host.IsVisible,host.IsActive,state=host.WindowState.ToString(),
                    target=core.MemoryUsageTargetLevel.ToString(),cpuMs,hostCpuMs=hostCpu,webCpuMs=cpuMs-hostCpu,
                    oneCorePercent=oneCore,machinePercent=oneCore/Environment.ProcessorCount,
                    privateStart=start.Sum(p=>p.PrivateBytes),privateEnd=previous.Sum(p=>p.PrivateBytes),
                    hostBytes=previous.Where(p=>p.Kind=="Host").Sum(p=>p.PrivateBytes),
                    webBytes=previous.Where(p=>p.Kind!="Host").Sum(p=>p.PrivateBytes),start,history,last=previous,
                    raf=Change("raf"),intervalCallbacks=Change("tick"),timeoutCallbacks=Change("delayed"),
                    first,end });
                Check(end.GetProperty("id").GetString()==original.GetString(),"same document "+phase);
            }
            async Task Wake(string label,Action restore)
            {
                var sw=Stopwatch.StartNew();
                restore();
                var shown=await Js("__irActivityMeter()");
                long responsive=sw.ElapsedMilliseconds;
                var image=await Shot("bg-"+label+"-first");
                long captured=sw.ElapsedMilliseconds;
                using var bitmap=SKBitmap.Decode(image);
                var colors=new HashSet<SKColor>();
                for(int y=50;y<bitmap.Height;y+=32)for(int x=15;x<bitmap.Width;x+=32)colors.Add(bitmap.GetPixel(x,y));
                await Until(ready+"&&document.querySelectorAll('.cs-gallery-card img[data-thumb-ready=\"1\"]').length>0",
                    "bg-restored-"+label,10000);
                Log("bg-wake-"+label,new{responsive,captured,readyMs=sw.ElapsedMilliseconds,distinctColors=colors.Count,shown});
                Check(colors.Count>20&&shown.GetProperty("id").GetString()==original.GetString()&&host.IsVisible,
                    "first captured frame contains content without navigation "+label);
                await Task.Delay(900);
                await Shot("bg-"+label+"-settled");
            }
            await Sample("foreground");
            host.WindowState=WindowState.Minimized;
            await Task.Delay(450);
            Check(host.WindowState==WindowState.Minimized,"native minimized");
            await Sample("minimized");
            await Wake("unminimized",()=>{host.WindowState=WindowState.Normal;host.Activate();});
            await Task.Delay(2200);
            tray.HideHost();
            await Task.Delay(450);
            Check(!host.IsVisible&&tray.InTray,"native tray hidden");
            await Sample("tray");
            await Wake("unhidden",tray.Restore);
            await Sample("resumed");
            Log("bg-complete",new {failures});
        }
        finally
        {
            host.Close();
            if(registered.Task.IsCompletedSuccessfully)await exited.Task.WaitAsync(TimeSpan.FromSeconds(20));
        }
    }
}
