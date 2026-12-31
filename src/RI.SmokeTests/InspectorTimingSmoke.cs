using System.Diagnostics;
using System.Text.Json;

internal sealed partial class PhotoWallSmoke
{
    private static bool InspectorTiming => Environment.GetEnvironmentVariable("IR_INSPECTOR_TIMING")=="1";

    // CDP sends trusted mouse input to the actual desktop WebView. No cache
    // priming, synthetic DOM clicks, mocked bridge replies or app instrumentation.
    private const string InspectorProbe="""
        (() => {
          const shell=()=>document.querySelector('.cs-drawer-shell.right');
          const panel=()=>shell()?.querySelector('.cs-inspector');
          const open=()=>!!shell()?.classList.contains('open');
          const toggle='.cs-floating-bar button[aria-label="切换检查抽屉"],.cs-floating-bar button[aria-label="Toggle inspector"]';
          const control='button,[data-card-control],[data-resize-handle],.cs-focal-card-editor';
          const now=()=>performance.now();
          const ms=n=>Number(n.toFixed(2));
          const tasks=[];
          let sample,armed,chosen,frame=0;
          const longTask=PerformanceObserver.supportedEntryTypes.includes('longtask')?
            new PerformanceObserver(batch=>tasks.push(...batch.getEntries())):null;
          longTask?.observe({type:'longtask',buffered:true});
          function arm(mode) {
            const closing=mode==='close';
            if(open()!==closing)return {error:'unexpected drawer state',open:open(),mode};
            const selectors={
              asset:'.cs-gallery-card[data-media-kind=image]',
              toolbar:toggle,edge:'.cs-edge-wake.right',
              close:'.cs-inspector.open .cs-inspector-head-actions button:last-child'
            };
            const choices=[];
            for(const el of document.querySelectorAll(selectors[mode])){
              const rect=el.getBoundingClientRect();
              const x=Math.round(rect.left+rect.width*.5),y=Math.round(rect.top+rect.height*.5);
              const hit=document.elementFromPoint(x,y);
              if(!rect.width || !rect.height || !el.contains(hit))continue;
              const id=el.dataset.assetCardId;
              if(mode==='asset' && (hit.closest(control)|| !id || (chosen && id!==chosen)))continue;
              // The first tile's top-left anchor stays put while the initial
              // column count is settling. A centre slot can change ownership.
              choices.push({el,x,y,id,d:mode==='asset'?rect.top+rect.left*.2:Math.hypot(x-innerWidth/2,y-innerHeight/2)});
            }
            const first=choices.sort((a,b)=>a.d-b.d)[0];
            if(!first)return {error:'no accessible trigger',mode,chosen};
            if(mode==='asset')chosen=first.id;
            armed={mode,el:first.el,opening:!closing,id:first.id};
            sample=null;
            return {mode,x:first.x,y:first.y,id:first.id};
          }
          function click(e) {
            if(!armed)return;
            const sameCard=armed.mode==='asset' && e.target.closest('.cs-gallery-card')?.dataset.assetCardId===armed.id;
            if(!armed.el.contains(e.target)&&!sameCard)return;
            const start=now();
            sample={start,mode:armed.mode,opening:armed.opening,id:armed.id,trusted:e.isTrusted,
              dispatchDelay:ms(start-e.timeStamp),frames:[],warmAtClick:performance.getEntriesByName('ir.drawer.layout.warm').length};
            armed=null;
            frame=requestAnimationFrame(tick);
          }
          function commit() {
            if(!sample||sample.commitMs!=null||open()!==sample.opening)return;
            sample.commitMs=ms(now()-sample.start);
          }
          const observer=new MutationObserver(commit);
          observer.observe(shell(),{attributes:true,attributeFilter:['class']});
          function transition(e) {
            if(!sample || e.propertyName!=='transform' || e.target!==panel())return;
            if(e.type==='transitionstart')sample.transitionStartMs=ms(now()-sample.start);
            if(e.type==='transitionend')sample.transitionEndMs=ms(now()-sample.start);
          }
          function tick() {
            const s=sample;
            const t=ms(now()-s.start);
            s.frames.push(t);
            s.firstRafMs??=t;
            if(s.commitMs!=null) {
              s.nextFrameMs??=t;
              const p=panel(),r=p.getBoundingClientRect(),w=p.closest('.cs-workspace').getBoundingClientRect();
              const image=p.querySelector('[data-inspector-preview-path]');
              if(image?.naturalWidth && image.complete)s.previewReadyMs??=t;
              const visible=Math.max(0,Math.min(w.right,r.right,innerWidth)-Math.max(r.left,w.left,0));
              const showing=visible>1 && r.height>0 && getComputedStyle(p).visibility!=='hidden' && +getComputedStyle(p).opacity>.01;
              if(showing===s.opening){
                if(s.firstVisibleMs==null)s.firstVisibleMs=t;
                else s.visibleNextFrameMs??=t;
              }
              const animating=shell().classList.contains('is-travelling') || p.getAnimations().some(a=>
                a.transitionProperty==='transform' && (a.pending||a.playState==='running'));
              if(!animating && (showing===s.opening && s.visibleNextFrameMs!=null ||
                 !s.opening && !open() && shell().inert && s.frames.length>=3)) {
                s.animationCompleteMs=s.transitionEndMs??t;
                s.settledMs=t;
                s.finalWidth=ms(r.width);
                s.done=true;
                return;
              }
            }
            if(t<6000) frame=requestAnimationFrame(tick);
          }
          function take(){
            if(!sample)return {error:'no trusted input'};
            const s=sample;
            cancelAnimationFrame(frame);
            const elapsed=now()-s.start;
            const delays=s.frames.slice(1).map((v,i)=>ms(v-s.frames[i])).sort((a,b)=>a-b);
            const measures=performance.getEntriesByType('measure').filter(m=>
              m.name.startsWith('ir.drawer.')&&m.startTime>=s.start-1).map(m=>({name:m.name,atMs:ms(m.startTime-s.start),ms:ms(m.duration)}));
            const longTasks=longTask?[...tasks,...longTask.takeRecords()].filter(m=>m.startTime+m.duration>s.start)
              .map(m=>({atMs:ms(m.startTime-s.start),ms:ms(m.duration)})):null;
            const selected=document.querySelector('.cs-gallery-card.selected')?.dataset.assetCardId;
            const path=panel()?.querySelector('[data-inspector-preview-path]')?.dataset.inspectorPreviewPath;
            const previewId=path?.match(/wall-(\d+)\./)?.[1];
            sample=null;
            return {...s,shortened:performance.getEntriesByName('ir.drawer.travel.shortened').some(m=>m.startTime>=s.start),
              observedMs:ms(elapsed),open:open(),selected,previewId:previewId==null?null:+previewId+1,
              frameP95:delays[Math.max(0,Math.ceil(delays.length*.95)-1)]??null,maxFrameGapMs:delays.at(-1)??null,
              measures,longTasks};
          }
          document.addEventListener('click',click,true);
          document.addEventListener('transitionstart',transition,true);
          document.addEventListener('transitionend',transition,true);
          window.InspectorTimingProbe={arm,take,done:()=>!!sample?.done,detach(){
            cancelAnimationFrame(frame);longTask?.disconnect();observer.disconnect();
            document.removeEventListener('click',click,true);
            document.removeEventListener('transitionstart',transition,true);
            document.removeEventListener('transitionend',transition,true);
            delete window.InspectorTimingProbe;
          }};
          return {viewport:[innerWidth,innerHeight,devicePixelRatio],open:open(),
            warmBeforeInput:performance.getEntriesByName('ir.drawer.layout.warm').length,
            galleryHeight:document.querySelector('.cs-canvas-scroll')?.scrollHeight,
            reducedMotion:matchMedia('(prefers-reduced-motion: reduce)').matches,
            motionOff:document.documentElement.dataset.motionOff==='true'};
        })()
        """;

    private async Task TimeInspector()
    {
        string mode=Environment.GetEnvironmentVariable("IR_INSPECTOR_TRIGGER")??"asset";
        if(mode is not ("asset" or "toolbar" or "edge"))throw new ArgumentException("Expected asset, toolbar or edge.");
        int delay=int.TryParse(Environment.GetEnvironmentVariable("IR_INSPECTOR_DELAY_MS"),out int value)
            ? Math.Clamp(value,0,15000):0;
        var initial=await Js(InspectorProbe);
        Log("inspector-environment",new {mode,delay,assets=Count,initial});
        try
        {
            if(delay>0)await Task.Delay(delay);
            await MeasureInspector("first",mode);
            await MeasureInspector("close","close");
            await MeasureInspector("second",mode);
        }
        finally { await Js("window.InspectorTimingProbe?.detach()"); }
    }

    private async Task MeasureInspector(string name, string trigger)
    {
        var query="InspectorTimingProbe.arm("+JsonSerializer.Serialize(trigger)+")";
        var target=await Js(query);
        for(int i=0;i<16 && target.TryGetProperty("error",out _);i++)
        {
            await Task.Delay(40);
            target=await Js(query);
        }
        if(target.TryGetProperty("error",out _))throw new InvalidOperationException(target.GetRawText());
        double x=target.GetProperty("x").GetDouble(),y=target.GetProperty("y").GetDouble();
        await Pointer("mouseMoved",x,y);
        var roles=core.Environment.GetProcessInfos().ToDictionary(p=>p.ProcessId,p=>p.Kind.ToString());
        roles[Environment.ProcessId]="Host";
        var previous=WallProcesses();
        var timer=Stopwatch.StartNew();
        double last=0;
        var slices=new List<object>();
        void Sample()
        {
            var current=WallProcesses();
            double end=timer.Elapsed.TotalMilliseconds;
            var grouped=previous.Join(current,p=>(p.Pid,p.Started),p=>(p.Pid,p.Started),
                (a,b)=>new {role=roles.GetValueOrDefault(b.Pid,"Other"),ms=b.CpuMs-a.CpuMs}).ToArray();
            double cpuMs=grouped.Sum(p=>p.ms);
            slices.Add(new {fromMs=last,toMs=end,cpuMs,cpuCorePct=100*cpuMs/Math.Max(1,end-last),
                matched=grouped.Length,priorCount=previous.Count,liveCount=current.Count,
                byRole=grouped.GroupBy(p=>p.role).ToDictionary(g=>g.Key,g=>g.Sum(p=>p.ms))});
            previous=current;
            last=end;
        }
        // Timings above use the WebView click capture timestamp. CPU intervals
        // below begin at the host mouse-down request, with actual boundaries
        // included so a delayed dispatcher cannot masquerade as a fast frame.
        await Pointer("mousePressed",x,y,"left",1,1);
        await Pointer("mouseReleased",x,y,"left",0,1);
        foreach(int t in new[]{80,260,520,900})
        {
            int remaining=t-(int)timer.ElapsedMilliseconds;
            if(remaining>0)await Task.Delay(remaining);
            if(timer.Elapsed.TotalMilliseconds-last>=8)Sample();
        }
        for(int i=0;i<80 && !(await Js("InspectorTimingProbe.done()")).GetBoolean();i++)await Task.Delay(70);
        if(timer.Elapsed.TotalMilliseconds-last>35)Sample();
        var timing=await Js("InspectorTimingProbe.take()");
        Log("inspector-"+name,new {target,timing,slices});
        bool ok=timing.TryGetProperty("done",out var done)&&done.GetBoolean() &&
            timing.GetProperty("trusted").GetBoolean()&&timing.GetProperty("open").GetBoolean()==(trigger!="close");
        Check(ok,"trusted inspector "+name+" completed");
        if(!ok)throw new InvalidOperationException("Inspector phase did not settle: "+name);
        if(trigger=="asset")
        {
            var id=target.GetProperty("id").GetString();
            Check(timing.TryGetProperty("selected",out var selected) && selected.GetString()==id &&
                timing.GetProperty("previewId").ValueKind==JsonValueKind.Number &&
                timing.GetProperty("previewId").GetInt32().ToString()==id,"correct inspector asset "+name);
        }
    }
}
