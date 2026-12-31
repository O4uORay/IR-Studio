using System.Text.Json;
using RI.DesktopHost;

internal sealed partial class PhotoWallSmoke
{
    private static bool FinishOnly => Environment.GetEnvironmentVariable("IR_WALL_FINISH")=="1";
    private const string Expanded = "!!document.querySelector('[data-wall-island][data-expanded=true]')";
    private const string Collapsed = "!!document.querySelector('[data-wall-island][data-expanded=false]')";

    // Legacy suites expect the header actions immediately. Older release builds
    // have no island and keep those actions permanently exposed.
    private async Task ShowWallControls()
    {
        if (!(await Js(Collapsed)).GetBoolean()) return;
        await ClickControl("[data-wall-expand]");
        await Until(Expanded,"wall controls expanded");
        await Task.Delay(320);
    }

    private async Task<int> ListenerCount()
    {
        try { return await Listeners("window") + await Listeners("document"); }
        finally { await Protocol("Runtime.releaseObjectGroup",new{objectGroup="wall-probe"}); }
    }

    // Synthetic database IDs are assigned in wall-00000, wall-00001, ... order.
    // Look at the displayed buffer only, never the hidden preload/upgrade slot.
    private const string InstallMotionProbe="""
    (() => {
      let raf=0, phase='forward', lastFrame=0;
      const errors=[],wrong=[],evidence=new Map();
      const stats={};
      function phaseStats(){
        return stats[phase]??={frames:0,visible:0,ready:0,placeholder:0,centerMiss:0,
          peakMissing:0,peakPool:0,duplicateIds:0,direct:0,cached:0};
      }
      const error=e=>{
        const el=e.target;
        if(el instanceof HTMLImageElement && el.isConnected && el.hasAttribute('src') &&
            el.closest('.ir-pw-card') && errors.length<20)
          errors.push({phase,id:el.closest('.ir-pw-card').dataset.assetId,alt:el.alt});
      };
      function sourceIndex(src) {
        if(evidence.has(src))return evidence.get(src);
        let index=null;
        try{
          const encoded=new URL(src).searchParams.get('path');
          if(encoded){
            const tail=atob(encoded.replace(/-/g,'+').replace(/_/g,'/')).match(/wall-(\d+)\.(png|jpg)$/i);
            if(tail)index=Number(tail[1]);
          }
        }catch{}
        evidence.set(src,index);
        return index;
      }
      const sample=()=>{
        const s=phaseStats(),cards=document.querySelectorAll('.ir-pw-card[data-asset-id]');
        const seen=new Set();
        let missing=0,visible=0;
        const pending=[];
        s.frames++;
        s.peakPool=Math.max(s.peakPool,cards.length);
        for(const card of cards){
          const id=Number(card.dataset.assetId);
          if(seen.has(id))s.duplicateIds++;
          seen.add(id);
          if(card.dataset.mediaKind!=='image')continue;
          const box=card.querySelector('.ir-pw-media'), r=box?.getBoundingClientRect();
          if(!r||Math.min(r.right,innerWidth)-Math.max(r.left,0)<12||
            Math.min(r.bottom,innerHeight)-Math.max(r.top,0)<12)continue;
          visible++;
          const img=box.querySelector('img[data-thumb-ready="1"],img:not([data-thumb-ready])');
          if(!img||!img.complete||!img.naturalWidth||getComputedStyle(img).visibility==='hidden'){
            missing++;
            if(phase==='rest')pending.push({id,hasImage:!!img,src:img?.getAttribute('src')?.slice(0,48),
              width:img?.naturalWidth,failed:box.querySelector('.ir-pw-still')?.dataset.failed});
            if(card.dataset.focusedCenter==='true')s.centerMiss++;
            continue;
          }
          s.ready++;
          const src=img.currentSrc||img.src;
          const idx=sourceIndex(src);
          const alt=img.alt?.match(/wall-(\d+)\.(png|jpg)$/i);
          if(idx!=null)s.direct++;
          if(src.startsWith('https://ir-thumbnails-'))s.cached++;
          const ratio=[.75,1.5,1,4/3,2/3][((id-1)%96)%5];
          const aspect=img.naturalWidth/img.naturalHeight;
          if(wrong.length<20 && ((alt&&Number(alt[1])!==id-1)||(idx!=null&&idx!==id-1)||Math.abs(aspect-ratio)>.025))
            wrong.push({phase,id,alt:img.alt,sourceId:idx==null?null:idx+1,ratio,aspect});
        }
        s.visible+=visible;
        s.placeholder+=missing;
        s.peakMissing=Math.max(s.peakMissing,missing);
        return {visible,missing,pending};
      };
      const tick=t=>{
        if(t-lastFrame>=15){lastFrame=t;sample()}
        raf=requestAnimationFrame(tick);
      };
      document.addEventListener('error',error,true);
      raf=requestAnimationFrame(tick);
      window.WallMotion={
        reverse(){phase='reverse'},
        released(){phase='settling'},
        finish(){
          cancelAnimationFrame(raf);
          document.removeEventListener('error',error,true);
          phase='rest';
          const rest=sample();
          delete window.WallMotion;
          return {stats,errors,wrong,rest};
        }
      };
    })()
    """;

    private async Task CheckMotion()
    {
        await Until("WallProbe.idle()&&WallProbe.geometry().lead.fit?.source?.includes(800)",
            "finish 800px neutral center",18000);
        var front=await Js("WallProbe.geometry()");
        Log("finish-front",front);
        CheckThumbnailSources(front);
        Check(front.GetProperty("unfilled").GetArrayLength()==0 &&
            Math.Abs(front.GetProperty("lead").GetProperty("widthExcess").GetDouble())<=1,
            "neutral decoded photos cover their slots at a native-size center");
        var (x,y,_)=await Target("image");
        var before=await ListenerCount();
        var start=(await Js("WallProbe.signature()")).GetString();
        await Js(InstallMotionProbe);
        JsonElement report;
        try
        {
            var dx=Math.Min(750,Math.Min(x-55,1865-x));
            var dy=Math.Min(190,Math.Min(y-80,1000-y));
            Check(dx>=500,"wide sweep from a central asset");
            await Pointer("mouseMoved",x,y);
            await Pointer("mousePressed",x,y,"left",1,1);
            try
            {
                for(int i=1;i<=12;i++)
                {
                    await Pointer("mouseMoved",x-dx*i/12,y+dy*i/12,"left",1);
                    await Task.Delay(8);
                }
                await Js("WallMotion.reverse()");
                for(int i=1;i<=20;i++)
                {
                    await Pointer("mouseMoved",x-dx+dx*i/10,y+dy-dy*i/10,"left",1);
                    await Task.Delay(8);
                }
            }
            finally { await Pointer("mouseReleased",x+dx,y-dy,"left",0,1); }
            await Js("WallMotion.released()");
            await Until("WallProbe.idle()&&WallProbe.data().focused==='false'","fling settles without focus",18000);
            await Task.Delay(950);
        }
        finally
        {
            report=await Js("WallMotion.finish()");
            Log("finish-sweep",report);
        }
        var stats=report.GetProperty("stats");
        foreach(string phase in new[]{"forward","reverse"})
        {
            Check(stats.TryGetProperty(phase,out var s) && s.GetProperty("frames").GetInt32()>0 &&
                s.GetProperty("visible").GetInt32()>0,phase+" has sampled image frames");
        }
        Check(stats.EnumerateObject().All(p=>p.Value.GetProperty("peakPool").GetInt32()<=PoolCap &&
            p.Value.GetProperty("duplicateIds").GetInt32()==0),"bounded unique card pool during direction change");
        Check(report.GetProperty("wrong").GetArrayLength()==0,"no wrong displayed source, label or image aspect");
        Check(report.GetProperty("errors").GetArrayLength()==0,"no attached wall image load errors");
        var rest=report.GetProperty("rest");
        Check(rest.GetProperty("missing").GetInt32()==0 && rest.GetProperty("visible").GetInt32()>0,
            "no visible placeholder at rest");
        var end=(await Js("WallProbe.signature()")).GetString();
        var settled=await ListenerCount();
        await Task.Delay(850);
        var idle=await ListenerCount();
        Log("finish-idle",new {before,settled,idle});
        Check(start!=end && end==(await Js("WallProbe.signature()")).GetString() &&
            (await Js("WallProbe.idle()")).GetBoolean(),"camera moved then stopped");
        Check(settled<=before && idle<=settled,"no listener growth after the sweep");
    }

    private async Task CheckIsland()
    {
        await Until(Collapsed,"clean profile starts collapsed",4000);
        await Task.Delay(350);
        var controls=await Js("""
            (()=>{
              const island=document.querySelector('[data-wall-island]'),r=island.getBoundingClientRect();
              const visible=el=>!!el && el.getClientRects().length>0 && getComputedStyle(el).visibility!=='hidden'
                && +getComputedStyle(el).opacity>0;
              const buttons=[...island.querySelectorAll('button')].filter(visible);
              const reset=document.querySelector('.ir-pw-reset-view-btn');
              return {x:r.x,y:r.y,w:r.width,h:r.height,right:innerWidth-r.right,
                compact:r.x>innerWidth*.65&&r.y<80&&r.width<innerWidth*.35,
                back:buttons.some(b=>b.hasAttribute('data-wall-back')),
                expand:buttons.some(b=>b.hasAttribute('data-wall-expand')),
                count:buttons.length,resetVisible:visible(reset),resetDisabled:reset?.disabled,
                hint:[...document.querySelectorAll('.cs-wall-hint,.ir-pw-hint-secondary')].some(visible)};
            })()
            """);
        Log("finish-collapsed",controls);
        Check(controls.GetProperty("compact").GetBoolean() && controls.GetProperty("count").GetInt32()==2 &&
            controls.GetProperty("back").GetBoolean() && controls.GetProperty("expand").GetBoolean() &&
            !controls.GetProperty("resetVisible").GetBoolean() && !controls.GetProperty("hint").GetBoolean(),
            "compact top-right island, no persistent bottom hint or reset at rest");
        await Shot("finish-01-closed");
        await Protocol("Input.dispatchMouseEvent",new{type="mouseWheel",x=960,y=540,deltaX=0,deltaY=-165,modifiers=2});
        const string reset="document.querySelector('.ir-pw-reset-view-btn')";
        await Until("WallProbe.idle()&&"+reset+"?.offsetWidth>0&&!"+reset+".disabled","tilted or zoomed view exposes reset");
        await ClickControl(".ir-pw-reset-view-btn");
        await Until("WallProbe.idle()&&Math.abs(+WallProbe.data().wallZoom-1)<.005&&!"+reset+".offsetWidth",
            "reset restores neutral collapsed controls");
        await ShowWallControls();
        Check(await WaitControls(true),"expanded state written separately");
        Check((await Js(reset+"?.disabled && "+reset+".offsetWidth>0")).GetBoolean(),
            "expanded neutral reset visible and disabled");
        await ClickControl("[data-wall-help]");
        await Until("!!document.querySelector('[data-wall-panel=help]')","wall help opened");
        await Task.Delay(360);
        await Shot("finish-02-open");
        await Key("Escape");
        await Until(Expanded+"&&!document.querySelector('[data-wall-panel]')","Esc closes help without collapsing");
        await ClickControl("[data-wall-scope]");
        await Until("!!document.querySelector('[data-wall-panel=scope]')","wall scope opened");
        await Key("Escape");
        await Until(Expanded+"&&!document.querySelector('[data-wall-panel]')","Esc closes scope only");
        await InspectEffects();
        Check((await Js(Expanded)).GetBoolean() && await WaitControls(true),
            "editing and dismissing effects keeps the island expanded");
        // Change the control preference alone, then verify the effect survived.
        var before=ReadShade();
        await Key("Escape");
        await Until(Collapsed,"next Esc collapses island");
        Check(await WaitControls(false) && before.HasValue && before==ReadShade(),
            "control collapse persisted without overwriting effects");
        await Key("Escape");
        await Until("!document.querySelector('.ir-pw-root')&&!!document.querySelector('.cs-gallery-card')",
            "final Esc returns to masonry");
        await Enter();
        Check((await Js(Collapsed)).GetBoolean() && before==ReadShade(),"re-entered with separate island and effects state");
    }

    private static Task<bool> WaitControls(bool expanded) => WaitSetting("wallControlsV1",v=>
        v.TryGetProperty("expanded",out var bit) && bit.ValueKind==(expanded?JsonValueKind.True:JsonValueKind.False));

    private static double? ReadShade()
    {
        using var saved=JsonDocument.Parse(new RI.Infrastructure.Data.SettingsStore().Get("CanvasUiSettingsV1")??"{}");
        return saved.RootElement.TryGetProperty("wallEffectsV1",out var value) &&
            value.TryGetProperty("maxOuterShade",out var shade) && shade.TryGetDouble(out var d) ? d : null;
    }

    private async Task SwitchWallVideo(long original)
    {
        // Verify the actual transport buttons, media ownership and decoder switches.
        await ClickControl(".ir-pw-card[data-asset-id='"+original+"'] [data-wall-next]");
        await Until("WallProbe.idle()&&Array.from(document.querySelectorAll('.ir-pw-card.is-playing')).some(c=>+c.dataset.assetId!=="+original+")",
            "next playable item takes over",16000);
        var next=await Js("+document.querySelector('.ir-pw-card.is-playing').dataset.assetId");
        await ClickControl(".ir-pw-card.is-playing [data-wall-prev]");
        await Until("WallProbe.idle()&&document.querySelector('.ir-pw-card.is-playing[data-asset-id=\""+original+"\"] video')?.readyState>=2",
            "previous returns to the requested video",16000);
        var active=await Js("""
            (()=>{const v=document.querySelector('.ir-pw-card.is-playing video');
              return {players:document.querySelectorAll('.ir-pw-card.is-playing').length,
                videos:document.querySelectorAll('.ir-pw-root video').length,
                gap:WallProbe.fitCheck(v)?.gap,paused:v.paused,time:v.currentTime};})()
            """);
        Log("finish-media-switch",new {original,next,active});
        Check(next.GetInt64()!=original && active.GetProperty("players").GetInt32()==1 &&
            active.GetProperty("videos").GetInt32()==1 && active.GetProperty("gap").GetDouble()<=1 &&
            !active.GetProperty("paused").GetBoolean(),"one playing card with no video bars after next/previous");
    }

    private async Task FinishWall(MainWindow host)
    {
        if(PerfOnly || RecheckOnly || string.IsNullOrWhiteSpace(Environment.GetEnvironmentVariable("IR_WALL_VIDEO_TEST")))
            throw new InvalidOperationException("Finish mode requires the QA video and no other test mode.");
        async Task VerifyStep(string label,Func<Task> work)
        {
            try { await work(); }
            catch(Exception e)
            {
                Check(false,"finish "+label);
                Log("finish-error-"+label,e.ToString());
                await Shot("finish-failed-"+label);
                if((await Js("!!document.querySelector('.ir-pw-root')")).GetBoolean()) await Back();
                await Enter();
            }
        }
        await Enter();
        await VerifyStep("sweep",CheckMotion);
        await Back();
        if(Environment.GetEnvironmentVariable("IR_WALL_SWEEP_ONLY")=="1")return;
        await Enter();
        await Until("WallProbe.idle()&&WallProbe.geometry().lead.fit?.source?.includes(800)","neutral wall ready",18000);
        await VerifyStep("island",CheckIsland);
        await VerifyStep("title",()=>InspectWindow(host));
        await VerifyStep("darkroom",InspectPhotoFocus);
        await VerifyStep("video",InspectVideo);
        var errors=await Js("WallProbe.errors");
        Log("page-errors",errors);
        Check(errors.GetArrayLength()==0,"no unhandled exceptions during the targeted run");
        await Back();
        Log("finish-complete",new {failures});
    }
}
