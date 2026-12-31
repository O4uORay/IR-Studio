using System.Diagnostics;
using System.Text.Json;
using Microsoft.Web.WebView2.Core;
using RI.DesktopHost;

internal sealed partial class PhotoWallSmoke
{
    // Run only in the clean StudioCare fixture. Screenshots are taken in a
    // separate pass so that CapturePreviewAsync cannot bias frame times.
    private async Task VerifyBookCare(MainWindow host)
    {
        if (!App.TestRunUsesIsolatedData) throw new InvalidOperationException("Book fixture requires isolated storage");
        if(Environment.GetEnvironmentVariable("IR_BOOK_WORKFLOW")=="1"){
            await VerifyReadingWorkflow(host);
            return;
        }
        if(Environment.GetEnvironmentVariable("IR_BOOK_CONTINUITY")=="1"){
            await VerifyReadingContinuity(host);
            return;
        }
        await CareViewport(host,1440,900);
        await Until(Has("[data-bookshelf]"),"notebook shelf entry");
        await Js("document.querySelector('[data-bookshelf]').click()");
        const string volume = "[data-book-id=ir-official-manual-book]";
        await Until(Has(volume),"official manual");
        await Task.Delay(320);
        await Shot("book-00-shelf");
        await Js("""
          (()=>{
            const q=s=>document.querySelector(s)
            const probe=window.bookCare={frames:[],long:[],slow:[],mutations:0,mark:0,prev:0,raf:0}
            const fonts=()=>({
              requests:performance.getEntriesByType('resource').filter(r=>r.name.includes('/fonts/')).map(r=>[r.name,r.startTime,r.duration,r.decodedBodySize]),
              faces:[...document.fonts].map(f=>[f.family,f.status]),
              body:getComputedStyle(document.body).fontFamily,
              reading:q('.bk-scroll article p')?getComputedStyle(q('.bk-scroll article p')).fontFamily:null
            })
            probe.fonts=fonts
            const tracker=new MutationObserver(batch=>{probe.mutations+=batch.length})
            const tasks=new PerformanceObserver(batch=>{for(const e of batch.getEntries())probe.long.push([e.startTime,e.duration])})
            if(PerformanceObserver.supportedEntryTypes.includes('longtask'))tasks.observe({type:'longtask'})
            const unpatch=[]
            const frameTasks=new PerformanceObserver(batch=>{
              for(const f of batch.getEntries()) if(f.startTime>=probe.mark)
                probe.slow.push([Math.round(f.startTime-probe.mark),Math.round(f.duration),
                  Math.round(f.startTime+f.duration-(f.styleAndLayoutStart||f.startTime)),
                  f.scripts.map(s=>[s.invoker,Math.round(s.duration),Math.round(s.forcedStyleAndLayoutDuration)])])
            })
            if(PerformanceObserver.supportedEntryTypes.includes('long-animation-frame'))frameTasks.observe({type:'long-animation-frame'})
            const instrument=(proto,key)=>{
              const d=Object.getOwnPropertyDescriptor(proto,key)
              if(!d?.configurable)return
              const prop=d.get?'get':'value',fn=d[prop]
              const read=function(...args){
                const t=performance.now(),value=fn.apply(this,args),ms=performance.now()-t
                const stat=probe.reads[key]??=[0,0]
                stat[0]++;stat[1]+=ms
                if(ms>1&&probe.cost.length<20)probe.cost.push([Math.round(t-probe.mark),key,this.nodeName,String(this.className),Math.round(ms*10)/10])
                return value
              }
              Object.defineProperty(proto,key,{...d,[prop]:read})
              unpatch.push(()=>Object.defineProperty(proto,key,d))
            }
            probe.begin=(selector)=>{
              probe.slow=[];probe.reads={};probe.cost=[]
              if(selector?.includes('data-book-id')||selector?.includes('data-toc-read')){
                for(const key of ['offsetTop','offsetHeight'])instrument(HTMLElement.prototype,key)
                for(const key of ['clientWidth','clientHeight','getBoundingClientRect'])instrument(Element.prototype,key)
                instrument(Range.prototype,'getBoundingClientRect')
              }
              probe.frames=[];probe.long=[];probe.mutations=0
              probe.mark=probe.prev=performance.now()
              tracker.observe(document.body,{childList:true,subtree:true,attributes:true,characterData:true})
              const tick=()=>{
                const now=performance.now()
                probe.frames.push(now-probe.prev);probe.prev=now
                probe.raf=requestAnimationFrame(tick)
              }
              probe.raf=requestAnimationFrame(tick)
              if(selector)q(selector)?.click()
            }
            probe.end=()=>{
              cancelAnimationFrame(probe.raf);tracker.disconnect()
              unpatch.splice(0).forEach(restore=>restore())
              const sorted=[...probe.frames].sort((a,b)=>a-b)
              const p95=sorted[Math.floor(sorted.length*.95)]??null
              return {ms:performance.now()-probe.mark,first:probe.frames[0]??null,p95,max:sorted.at(-1)??null,
                reads:probe.reads,cost:probe.cost,slow:probe.slow,
                frames:sorted.length,over33:sorted.filter(n=>n>33.4).length,over50:sorted.filter(n=>n>50).length,
                long:probe.long.filter(t=>t[0]>=probe.mark),mutations:probe.mutations,
                blocks:document.querySelectorAll('.bk-scroll [id^=book-]').length,
                page:q('.bk-number')?.textContent,painted:q('.bk-number')?.innerText,
                shots:performance.getEntriesByType('resource').filter(r=>r.name.includes('/guide/')&&r.startTime>=probe.mark).map(r=>[Math.round(r.startTime-probe.mark),Math.round(r.duration),r.decodedBodySize]),
                reserved:document.querySelectorAll('.bk-scroll [data-guide-reserved]').length,guide:q('[data-guide-language]')?.dataset.guideLanguage,
                toc:q('.bk-toc-page')?.querySelectorAll('[data-toc-jump]').length,fonts:fonts()}
            }
            probe.freeze=(selector,phase)=>{
              probe.phase='waiting';probe.motion=[]
              const limit=performance.now()+1800
              const wait=()=>{
                const panel=q('.bk-page[data-transition="'+phase+'"]')
                const motion=panel?.getAnimations({subtree:true}).filter(a=>a.effect?.target?.closest('.bk-page'))??[]
                if(motion.length){
                  for(const a of motion)a.pause()
                  probe.motion=motion;probe.phase=phase;return
                }
                if(performance.now()<limit)requestAnimationFrame(wait)
                else probe.phase='no-motion'
              }
              q(selector)?.click()
              requestAnimationFrame(wait)
            }
            probe.position=(fraction)=>{
              for(const a of probe.motion){
                const duration=Number(a.effect.getTiming().duration)
                if(Number.isFinite(duration))a.currentTime=fraction*duration
              }
              const info={}
              for(const sel of ['.bk-page','.bk-board','.bk-toc-page','.bk-spread>nav','.bk-scroll','.bk-pager']){
                const el=q(sel)
                if(!el)continue
                const b=el.getBoundingClientRect(),s=getComputedStyle(el)
                info[sel]={opacity:s.opacity,visibility:s.visibility,overflow:s.overflow,z:s.zIndex,rect:[b.x,b.y,b.width,b.height]}
              }
              return info
            }
            probe.resume=()=>{for(const a of probe.motion)a.play();probe.motion=[]}
            probe.stop=()=>{tracker.disconnect();tasks.disconnect();frameTasks.disconnect();unpatch.splice(0).forEach(restore=>restore());cancelAnimationFrame(probe.raf);probe.resume()}
          })()
          """);
        var watch = new Stopwatch();
        var calls = new List<object>();
        void Observe(object? sender, CoreWebView2WebMessageReceivedEventArgs args)
        {
            using var msg = JsonDocument.Parse(args.WebMessageAsJson);
            if (msg.RootElement.ValueKind == JsonValueKind.Object && msg.RootElement.TryGetProperty("method",out var method))
                calls.Add(new { ms = watch.ElapsedMilliseconds, method = method.GetString() });
        }
        core.WebMessageReceived += Observe;
        try
        {
            if (Environment.GetEnvironmentVariable("IR_BOOK_COMPARE") == "sans")
            {
                Log("book-control-font", "Only the reader uses Source Han Sans for this measurement.");
                await Js("""
                    (()=>{const s=document.createElement('style');s.id='book-test-font'
                    s.textContent='.bk-page {--book-face:"Source Han Sans VF",sans-serif!important}'
                    document.head.append(s)})()
                    """);
            }
            if (Environment.GetEnvironmentVariable("IR_BOOK_COMPARE") == "silent")
            {
                var disabled=await Js("""
                    (() => {
                      const audio=Object.getOwnPropertyDescriptor(window,'AudioContext')
                      if(!audio?.configurable)return false
                      window.bookCare.restoreAudio=()=>Object.defineProperty(window,'AudioContext',audio)
                      Object.defineProperty(window,'AudioContext',{configurable:true,value:undefined})
                      return !window.AudioContext
                    })()
                    """);
                if(!disabled.GetBoolean())throw new InvalidOperationException("Unable to isolate the audio comparison.");
                Log("book-control-silent",true);
            }
            Log("book-fonts-before",await Js("bookCare.fonts()"));
            watch.Start();
            await Js("bookCare.begin('[data-book-id=ir-official-manual-book]')");
            await Until(Has(".bk-page:not([data-transition]) .bk-scroll article"),"manual opened",20000);
            await Task.Delay(850);
            var opened=await Js("bookCare.end()");
            Log("book-cold-open",opened);
            Check(opened.GetProperty("toc").GetInt32()>0 && opened.GetProperty("blocks").GetInt32()>0,
                "manual chapters and text populated after opening");
            Log("book-open-bridge",calls.ToArray());
            await Shot("book-01-open");
            calls.Clear();
            watch.Restart();
            await Js("bookCare.begin('[data-toc-read]')");
            await Until("!document.querySelector('.bk-toc-page') && !!document.querySelector('.bk-scroll article p')","readable text",15000);
            await Task.Delay(620);
            Log("book-reading-first",await Js("bookCare.end()"));
            Log("book-reading-bridge",calls.ToArray());
            await Js("bookCare.begin()");
            await Task.Delay(1800);
            Log("book-reading-idle",await Js("bookCare.end()"));
            await Shot("book-02-read");
            var oldPage=await Js("document.querySelector('.bk-number')?.innerText||''");
            if (!string.IsNullOrEmpty(oldPage.GetString()))
            {
                await Js("bookCare.begin('.bk-number+button')");
                await Task.Delay(900);
                var turned=await Js("bookCare.end()");
                Log("book-turn",turned);
                Check(turned.GetProperty("page").GetString()!=oldPage.GetString(),"book can turn");
                await Shot("book-03-turn");
            }
            await Js("bookCare.begin('.bk-page>header button:first-child')");
            await Until("!document.querySelector('.bk-page')","manual closed");
            await Task.Delay(300);
            Log("book-close",await Js("bookCare.end()"));
            foreach (var phase in new[]{"opening","closing"})
            {
                if(phase=="closing")
                {
                    await Js("document.querySelector('[data-toc-open]')?.click()");
                    await Task.Delay(200);
                }
                var selector=phase=="opening"?volume:".bk-page>header button:first-child";
                await Js("bookCare.freeze('"+selector+"','"+phase+"')");
                await Until("bookCare.phase!=='waiting'","capture "+phase);
                var actual=await Js("bookCare.phase");
                Log("book-animation-"+phase,actual);
                if(actual.GetString()==phase)
                {
                    foreach(var percent in new[]{18,50,82})
                    {
                        var label="book-"+phase+"-"+percent;
                        var layers=await Js("bookCare.position("+percent+"/100)");
                        Log(label,layers);
                        Check(layers.TryGetProperty(".bk-board",out var board)&&board.GetProperty("visibility").GetString()=="visible"&&
                            new[]{".bk-toc-page",".bk-spread>nav",".bk-scroll",".bk-pager"}.All(name=>
                                !layers.TryGetProperty(name,out var layer)||layer.GetProperty("visibility").GetString()=="hidden"),
                            "jacket isolated from contents and scroll "+label);
                        await Task.Delay(70);
                        await Shot(label);
                    }
                    await Js("bookCare.resume()");
                }
                await Until(phase=="opening"?"!!document.querySelector('.bk-page:not([data-transition])')":"!document.querySelector('.bk-page')","release "+phase);
            }
            Log("book-fonts-after",await Js("bookCare.fonts()"));
            Check((await Js("!document.querySelector('.bk-page,.bk-toc-page,.bk-scroll,.bk-fold,.bk-sheet,.bk-board') && !!document.querySelector('[data-book-id=ir-official-manual-book] .bk-cover')")).GetBoolean(),
                "clean shelf after second close");
        }
        finally
        {
            core.WebMessageReceived -= Observe;
            await Js("window.bookCare?.restoreAudio?.();window.bookCare?.stop();delete window.bookCare;document.querySelector('#book-test-font')?.remove()");
        }
    }
}
