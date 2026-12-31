using RI.DesktopHost;
using System.Diagnostics;

internal sealed partial class PhotoWallSmoke
{
    private async Task VerifyReadingWorkflow(MainWindow host)
    {
        if(!App.TestRunUsesIsolatedData)throw new InvalidOperationException("Isolated gallery required");
        async Task MeasureSidebar(string label)
        {
            await Task.Delay(220);
            var size=await Js("""
              (()=>{
                const list=document.querySelector('.cs-sidebar-scroll')
                const top=list.getBoundingClientRect().top
                const first=list.querySelector(':scope>.cs-menu-item').getBoundingClientRect()
                const shelf=list.querySelector('[data-bookshelf]').getBoundingClientRect()
                return {offset:list.scrollTop,firstTop:first.top-top,firstBottom:first.bottom-top,
                  shelfBottom:shelf.bottom-top,viewport:list.clientHeight,firstCut:first.top<top&&first.bottom>top,
                  shelfVisible:shelf.top>=top-1 && shelf.bottom<=top+list.clientHeight+1}
              })()
              """);
            Log(label,size);
            Check(!size.GetProperty("firstCut").GetBoolean()&&size.GetProperty("shelfVisible").GetBoolean(),"automatic reveal keeps whole rows");
        }
        await Js(GalleryGapProbe);
        try
        {
            await CareViewport(host,1440,900);
            await Memory("cycle-initial",false);
            foreach(var language in new[]{"zh","en","zh-Hant","ja"})
            {
                var label="cycle-"+language;
                await Until("!!GalleryGapProbe.target()","selectable card");
                var point=await Js("GalleryGapProbe.target()");
                var timer=Stopwatch.StartNew();
                await Click(point.GetProperty("x").GetDouble(),point.GetProperty("y").GetDouble());
                await Until(Has(".cs-inspector.open"),"inspector opened");
                var inspector=timer.ElapsedMilliseconds;
                await Task.Delay(300);
                await ClickControl(".cs-inspector.open .cs-inspector-head-actions button:last-child");
                await Until("!"+Has(".cs-inspector.open"),"inspector closed");
                await Task.Delay(400);
                timer.Restart();
                await CareSettings();
                var preferences=timer.ElapsedMilliseconds;
                Log(label+"-open",new{inspector,preferences});
                await Js("(()=>{const el=document.querySelector('#ir-language');el.value='"+language+"';el.dispatchEvent(new Event('change',{bubbles:true}));el.blur()})()");
                await Until("document.documentElement.lang==='"+(language=="zh"?"zh-CN":language)+"'","locale "+language);
                await Key("Escape");
                await Until("!"+Has(".cs-settings-layout"),"settings closed");
                await Enter();
                await Back();
                await Js("document.querySelector('[data-bookshelf]').click()");
                await Until(Has("[data-book-id=ir-official-manual-book]"),"manual present");
                await Js("document.querySelector('[data-book-id=ir-official-manual-book]').click()");
                await Until(Has(".bk-page:not([data-transition]) .bk-number"),"index");
                if(!(await Js("!!document.querySelector('[data-toc-read]')")).GetBoolean()){
                    await Js("document.querySelector('[data-toc-open]').click()");
                    await Until(Has("[data-toc-read]"),"contents shown");
                }
                Check((await Js("document.querySelector('[data-guide-language]')?.dataset.guideLanguage==='"+language+"'")).GetBoolean(),"guide follows locale "+language);
                await ReadLayout(label+"-toc",".bk-page");
                await Js("document.querySelector('[data-toc-read]').click()");
                await Until(Has(".bk-number"),"text loaded");
                await CareViewport(host,980,700);
                await MeasureSidebar(label+"-sidebar");
                if(language=="zh"){
                    await Js("""
                        (()=>{const r=document.querySelector('.cs-sidebar-scroll');const gap=document.createElement('div')
                         gap.id='inserted-rows';gap.style.height='42px';r.firstElementChild.after(gap);window.dispatchEvent(new Event('resize'))})()
                        """);
                    await MeasureSidebar("extra-rows");
                    await Js("document.querySelector('#inserted-rows').remove();window.dispatchEvent(new Event('resize'))");
                    await MeasureSidebar("rows-restored");
                }
                await Until("!!document.querySelector('.bk-spread[data-compact] nav[hidden]')","compact index closed");
                Check((await Js("!document.querySelector('.bk-dual')")).GetBoolean(),"single page at narrow width");
                await ReadLayout(label+"-narrow",".bk-page");
                var header=await Js("""
                  (()=>{const h=document.querySelector('.bk-page>header')
                   return {overflow:h.scrollWidth-h.clientWidth,scrollable:getComputedStyle(h).overflowX,
                    lineCount:new Set([...h.children].filter(c=>c.offsetWidth).map(x=>Math.round(x.getBoundingClientRect().top+x.offsetHeight/2))).size,
                    bottomOffset:Math.abs(h.lastElementChild.getBoundingClientRect().y-h.firstElementChild.getBoundingClientRect().y),
                    text:h.innerText,controls:h.querySelectorAll('button').length,
                    body:document.querySelector('.bk-scroll article').innerText.slice(0,60)}})()
                """);
                Log(label+"-header",header);
                Check(header.GetProperty("overflow").GetInt32()<=1&&header.GetProperty("bottomOffset").GetDouble()<12,"single row at 980 px");
                await ClickControl("[data-book-index]");
                await Until(Has(".bk-index-scrim"),"overlay open");
                await Task.Delay(220);
                await ReadLayout(label+"-index",".bk-spread>nav");
                await Key("Escape");
                await Until("!"+Has(".bk-index-scrim"),"Escape closed only the overlay");
                await ClickControl("[data-book-index]");
                await Until(Has(".bk-index-scrim"),"overlay reopens");
                await Js("document.querySelectorAll('nav .bk-toc-row [data-toc-jump]')[3].click()");
                await Until("!"+Has(".bk-index-scrim")+" && document.querySelector('.bk-number').innerText.split('/')[0].trim()!=='1'","chapter jump dismisses overlay");
                await CareViewport(host,1440,900);
                await Until(Has(".bk-spread:not([data-compact])>nav:not([hidden])"),"wide layout restored");
                await Js("document.querySelector('.bk-page>header button:first-child').click()");
                await Until("!"+Has(".bk-page"),"shelf returned");
                await CareViewport(host,1440,900);
                await Js("document.querySelector('button:has(.lucide-layers)')?.click()");
                await Until(Has(".cs-gallery-card"),"gallery returned",8000);
                await Task.Delay(650);
                await Until("GalleryGapProbe.settled()","gallery settled");
                var grid=await Js("GalleryGapProbe.sample()");
                Check(grid.GetProperty("holes").GetArrayLength()==0 && grid.GetProperty("overlaps").GetArrayLength()==0,"adjacent cards intact");
                Check((await Js("!document.querySelector('.bk-page,.bk-folder,.bk-board,.bk-toc-page,.ir-pw-root,.cs-inspector.open')")).GetBoolean(),"closed surfaces unmounted");
                await Memory(label,false);
            }
            await Memory("cycle-collected",true);
            for(int i=0;i<5;i++){
                await Enter();await Back();
                await CareSettings();await Key("Escape");
                await Until("!"+Has(".cs-settings-layout"),"preferences dismissed");
                await Js("document.querySelector('[data-bookshelf]').click()");
                await Until(Has("[data-book-id=ir-official-manual-book]"),"shelf for loop");
                await Js("document.querySelector('[data-book-id=ir-official-manual-book]').click()");
                await Until(Has(".bk-page:not([data-transition]) .bk-number"),"manual for loop");
                await Js("document.querySelector('.bk-page>header button:first-child').click()");
                await Until("!"+Has(".bk-page"),"reader dismissed");
                await Js("document.querySelector('button:has(.lucide-layers)')?.click()");
                await Until(Has(".cs-gallery-card"),"restored gallery");
                await Task.Delay(620);
                await Memory("cycle-loop-"+i,false);
            }
            await Memory("cycle-complete",true);
            Log("cycle-process-kinds",core.Environment.GetProcessInfos().Select(p=>new {pid=p.ProcessId,kind=p.Kind.ToString()}).ToArray());
            // Observe natural release after the last interaction. Do not request an OS trim.
            await Task.Delay(16000);
            await Memory("cycle-rested",false);
            Check((await Js("WallProbe.errors.length===0")).GetBoolean(),"no page exceptions");
        }
        finally{await Js("delete window.GalleryGapProbe");}
    }
}
