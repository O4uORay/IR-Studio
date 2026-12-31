using System.Text.Json;
using RI.DesktopHost;
using RI.Infrastructure.Data;

internal sealed partial class PhotoWallSmoke
{
    private static bool CareQa => Environment.GetEnvironmentVariable("IR_CARE_QA")=="1";
    private static void SeedCare(string root)
    {
        if(!App.TestRunUsesIsolatedData||DatabaseFactory.DataDirectory!=root)
            throw new InvalidOperationException("Isolated care fixture required");
        IRSnap.InterfaceLanguage.Initialize(root);
        var drive=Directory.CreateDirectory(Path.Combine(root,"IR-QA")).FullName;
        Environment.SetEnvironmentVariable("IR_ADD_ASSETS_TEST_ROOT",drive);
        var dir=Directory.CreateDirectory(Path.Combine(drive,"旅行")).FullName;
        Art(Path.Combine(drive,"收藏夹.jpg"),4,360,240);
        Art(Path.Combine(drive,"写真.jpg"),12,240,324);
        var images=Directory.GetFiles(Path.Combine(root,"fixtures"),"*.jpg");
        if(images.Length==0)images=[Path.Combine(drive,"写真.jpg")];
        for(int i=0;i<332;i++)File.Copy(images[i%images.Length],Path.Combine(dir,$"小旅行-{i:000}.jpg"));
    }

    private async Task CareViewport(MainWindow host,int width,int height)
    {
        for(int n=0;n<3;n++){
            var size=await Js("[innerWidth,innerHeight]");
            int dx=width-size[0].GetInt32(),dy=height-size[1].GetInt32();
            if(dx==0&&dy==0)break;
            host.Width=Math.Max(host.MinWidth,host.ActualWidth+dx);
            host.Height=Math.Max(host.MinHeight,host.ActualHeight+dy);
            await Task.Delay(330);
        }
        Log("care-size",await Js("[innerWidth,innerHeight,devicePixelRatio]"));
    }

    private async Task CareSettings()
    {
        await Protocol("Input.dispatchKeyEvent",new { type="keyDown",modifiers=2,key=",",code="Comma",windowsVirtualKeyCode=188 });
        await Protocol("Input.dispatchKeyEvent",new { type="keyUp",modifiers=2,key=",",code="Comma",windowsVirtualKeyCode=188 });
        await Until(Has("[data-general-tab]"),"general preferences");
        await Js("document.querySelector('[data-general-tab]').click()");
        await Until(Has("select#ir-language"),"language control");
    }
    private async Task ReadLayout(string name,string root)
    {
        await Task.Delay(300);
        var result=await Js("""
          (selector=>{
            const el=document.querySelector(selector)
            if(!el)return {missing:selector}
            const rect=el.getBoundingClientRect()
            const visible=e=>e.offsetWidth>0&&e.offsetHeight>0&&getComputedStyle(e).visibility!=='hidden'
            const controls=[...el.querySelectorAll('button,select,label')].filter(visible)
            const clipped=controls.filter(e=>e.scrollWidth>e.clientWidth+4&&e.textContent.trim()&&
              !e.matches('[data-entry-name],.cs-side-item,.ir-pick-path button,.ir-pick-sort select,.ir-pick-summary-button')&&
              getComputedStyle(e).overflowX!=='auto').map(x=>[x.className,x.textContent.slice(0,35),x.scrollWidth-x.clientWidth])
            return {locale:document.documentElement.lang,w:innerWidth,h:innerHeight,
              box:[rect.left,rect.top,rect.right,rect.bottom],overflow:el.scrollWidth-el.clientWidth,
              fits:rect.left>=-2&&rect.top>=-2&&rect.right<=innerWidth+2&&rect.bottom<=innerHeight+2,
              clipped,controls:controls.length,labels:controls.slice(0,20).map(e=>e.title||e.getAttribute('aria-label')||e.innerText.slice(0,38))}
          })(
          """ +JsonSerializer.Serialize(root)+")");
        Log("layout-"+name,result);
        Check(result.TryGetProperty("fits",out var fits)&&fits.GetBoolean(),"viewport "+name);
        await Shot(name);
    }
    private async Task CheckImportIsland()
    {
        await Js("""
          (()=>{
            const probe=window.importIsland={events:[],shown:false}
            const observe=new MutationObserver(()=>{
              const island=document.querySelector('.folder-feedback .folder-summary')
              const progress=document.querySelector('.folder-feedback .folder-track')
              if(!island||!progress)return
              const r=island.getBoundingClientRect()
              const unobstructed=!document.querySelector('.ir-aa-shell')&&
                !document.elementFromPoint(50,innerHeight/2)?.closest('.folder-feedback')
              if(probe.events.length<80)probe.events.push({y:r.y,unobstructed,label:island.innerText})
              probe.shown=true
            })
            observe.observe(document.body,{subtree:true,childList:true,characterData:true,attributes:true,attributeFilter:['aria-valuenow']})
            probe.stop=()=>observe.disconnect()
          })()
          """);
        await Js("document.querySelector('[data-entry-name=旅行] [data-picker-enter]').click()");
        await Until(Has("[data-entry-name='小旅行-000.jpg']"),"332 selected");
        await Until(Has("[data-picker-confirm][data-current=true]:not(:disabled)"),"current folder enabled");
        await Js("document.querySelector('[data-picker-confirm]').click()");
        await Until("!!importIsland.shown","nonmodal progress",20000);
        await Shot("import-top");
        await CareSettings();
        var during=await Js("!!document.querySelector('.folder-track')&&!!document.querySelector('select#ir-language')");
        Log("preferences-during-import",during);
        Check(during.GetBoolean(),"preferences remained usable during import");
        await Key("Escape");
        await Until("!!document.querySelector('.folder-feedback[data-phase=completed]')","background import completes",65000);
        var probe=await Js("(importIsland.stop(),importIsland.events)");
        Log("import-island",probe);
        Check(probe.GetArrayLength()>0&&probe.EnumerateArray().All(x=>x.GetProperty("unobstructed").GetBoolean()&&
            x.GetProperty("y").GetDouble()<175),"top island only, no input shield");
    }

    private async Task VerifyCare(MainWindow host)
    {
        try
        {
            if(Environment.GetEnvironmentVariable("IR_MEDIA_PANEL_QA")=="1"){
                await CheckMediaSettings(host);
                return;
            }
            if(Environment.GetEnvironmentVariable("IR_ENTRY_PROFILE")=="1")
            {
                await CaptureEntry();
                return;
            }
            await Js(InstallProbe);
            await Task.Delay(800);
            Log("font-startup",await Js("""
              ({ui:getComputedStyle(document.body).fontFamily,
               cards:getComputedStyle(document.querySelector('.cs-gallery-card')).fontFamily,
               resources:performance.getEntriesByType('resource').filter(r=>r.name.includes('/fonts/')).map(r=>[r.name,r.duration,r.decodedBodySize]),
               faces:[...document.fonts].map(f=>[f.family,f.status]),load:performance.getEntriesByType('navigation')[0]?.loadEventEnd})
              """));
            await Until("[...document.fonts].every(f=>f.status!=='loading')","first fonts resolved",18000);
            Log("font-loaded",await Js("""
              ({resources:performance.getEntriesByType('resource').filter(r=>r.name.includes('/fonts/')).map(r=>[r.name,r.duration,r.decodedBodySize]),
               faces:[...document.fonts].map(f=>[f.family,f.status])})
              """));
            if(Environment.GetEnvironmentVariable("IR_BOOK_CARE")=="1")
            {
                await VerifyBookCare(host);
                return;
            }
            if(Environment.GetEnvironmentVariable("IR_CARE_IMPORT_ONLY")=="1"){
                await CareViewport(host,1440,900);
                await Js("document.querySelector('.cs-floating-bar button.cs-bar-add-btn').click()");
                await Until(Has(Entry),"add for import");
                await Js("document.querySelector('[data-aa-browse]').click()");
                await Until(Has("[data-entry-name=旅行]"),"picker for import");
                await CheckImportIsland();
                return;
            }
            if(Environment.GetEnvironmentVariable("IR_CARE_VIDEO_ONLY")=="1"){
                await Enter();
                await InspectVideo();
                var (x,y,id)=await Target("video");
                await Click(x,y,2);
                await Until("WallProbe.data().focused==='true'","video double click opens focus");
                Check((await Js("document.querySelectorAll('.ir-pw-root video').length")).GetInt32()<=1,"no duplicate players");
                await Shot("detail-video-focus");
                await Key("Escape");
                await Until("WallProbe.data().focused==='false'","video exit");
                await Back();
                return;
            }
            var modes=Environment.GetEnvironmentVariable("IR_CARE_MODES")??"zh,en,zh-Hant,ja";
            foreach(var language in modes.Split(','))
            {
                for(int i=0;i<2;i++){
                    int width=i==0?1440:960;
                    await CareViewport(host,width,i==0?900:700);
                    var tag=language+"-"+(await Js("innerWidth")).GetInt32();
                    await CareSettings();
                    await Js("(()=>{const n=document.querySelector('#ir-language');n.value='"+language+"';n.dispatchEvent(new Event('change',{bubbles:true}));n.blur()})()");
                    await Until("document.documentElement.lang==='"+(language=="zh"?"zh-CN":language)+"'","applied "+language);
                    if(i==0 && language!="zh"){
                        IRSnap.InterfaceLanguage.Initialize(DatabaseFactory.DataDirectory);
                        Check(IRSnap.InterfaceLanguage.Code==language,"profile reload "+language);
                    }
                    await ReadLayout(tag+"-settings",".cs-settings-layout");
                    await Key("Escape");
                    await Until("!"+Has(".cs-settings-layout"),"closed preferences");
                    await ReadLayout(tag+"-main","body");
                    Log(tag+"-sidebar",await Js("""
                      [...document.querySelectorAll('.cs-artist-link')].map(el=>[el.innerText,el.scrollWidth,el.clientWidth,el.scrollHeight,el.clientHeight])
                      """));
                    await Js("document.querySelector('.cs-floating-bar button.cs-bar-add-btn').click()");
                    await Until(Has(Entry),"add entry");
                    await ReadLayout(tag+"-entry",Entry);
                    await Js("document.querySelector('[data-aa-browse]').click()");
                    await Until(Has("[data-entry-name='收藏夹.jpg']"),"user filename remains literal");
                    await ReadLayout(tag+"-picker",Mixed);
                    await Js("document.querySelector('[data-picker-view=grid]').click()");
                    await ReadLayout(tag+"-grid",Mixed);
                    await Js("document.querySelector('[data-picker-view=list]').click()");
                    await Js("document.querySelector('[data-mixed-picker] [data-aa-close]').click()");
                    await Until("!"+Has(Mixed),"picker closed");
                    await Enter();
                    await ReadLayout(tag+"-island","[data-wall-effects]");
                    await Js("document.querySelector('[data-wall-effects]').click()");
                    await Until(Has("[data-wall-drawer]"),"effect drawer");
                    await ReadLayout(tag+"-drawer","[data-wall-drawer]");
                    await Key("Escape");
                    await Until("!"+Has("[data-wall-drawer]"),"drawer closed");
                    await Task.Delay(220);
                    var (x,y,_)=await Target("image");
                    await Click(x,y);
                    await Until(Has(".cs-wall-spotlight-shade.open"),"spotlight ready");
                    await ReadLayout(tag+"-focus",".cs-wall-spotlight-shade.open");
                    await Key("Escape");
                    await Until("!"+Has(".cs-wall-spotlight-shade.open"),"spotlight closed");
                    await Back();
                }
            }
        }
        catch(Exception e){
            Log("care-error",e.ToString());
            await Shot("care-error");
            throw;
        }
    }
}
