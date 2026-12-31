using RI.DesktopHost;
using RI.Infrastructure.Data;
using System.Net.Http;

internal sealed partial class PhotoWallSmoke
{
    private async Task VerifyUpdateCard(MainWindow host)
    {
        if(!App.TestRunUsesIsolatedData)throw new InvalidOperationException("Isolated tests only");
        var trial=UpdateFlowSmoke.WindowTrial;
        using var transport=new LocalUpdateFeed(File.ReadAllBytes(trial!=null?UpdateFlowSmoke.WindowSetup:
            Path.Combine(AppContext.BaseDirectory,"RI.SmokeTests.exe")));
        using var http=new HttpClient(transport);
        host.InstallTestFeed(new ReleaseUpdater(http,transport.Trust,"1.2.0",trial!=null?Path.Combine(trial,"downloads"):Path.Combine(DatabaseFactory.DataDirectory,"update-probe"),true));
        await CareViewport(host,1440,900);
        await CareSettings();
        await Js("document.querySelector('.cs-settings-nav button:last-child').click()");
        await Until(Has("[data-update-check]:enabled"),"About / manual update");
        await Js("document.querySelector('[data-update-check]').scrollIntoView({block:'center',behavior:'instant'})");
        await Task.Delay(350);
        await Shot("check");
        await ClickControl("[data-update-check]");
        await Until(Has("[data-update-card]")+" && "+Has("[data-update-download]:enabled"),"new release");
        foreach(var (language,tag) in new[]{("zh","zh-CN"),("en","en"),("zh-Hant","zh-Hant"),("ja","ja")}){
            await Js("(()=>{const c=new BroadcastChannel('ir.ui.language');c.postMessage('"+language+"');c.close()})()");
            await Until("document.documentElement.lang==='"+tag+"'","update locale "+language);
            await Js("document.querySelector('[data-update-card]').scrollIntoView({block:'center',behavior:'instant'})");
            await Task.Delay(420);
            var card=await Js("""
                (()=>{const el=document.querySelector('[data-update-card]'),box=el.getBoundingClientRect();
                    return {text:el.innerText,overflow:el.scrollWidth-el.clientWidth,
                      visible:box.y>=0&&box.bottom<=innerHeight}})()
                """);
            Log("update-card-"+language,card);
            Check(card.GetProperty("text").GetString()!.Contains("1.2.1")&&card.GetProperty("overflow").GetInt32()<=1
                &&card.GetProperty("visible").GetBoolean(),"visible version without overflow "+language);
            await Shot("available-"+language);
        }
        await ClickControl("[data-update-download]");
        await Until(Has("[data-update-install]:enabled"),"verified download; user confirmation required");
        await Task.Delay(300);
        await Shot("verified");
        Check(transport.Requests.Count==1,"one download; no automatic execution");
        if(trial==null){await Key("Escape");return;}
        host.SetImageEditorSession(true);
        await ClickControl("[data-update-install]");
        await Until(Has("[data-update-state=blocked]"),"active editing blocked restart");
        host.SetImageEditorSession(false);
        bool closed=false;
        host.Closed+=(_,_)=>closed=true;
        await ClickControl("[data-update-install]");
        for(int n=0;!closed&&n<400;n++)await Task.Delay(100);
        if(!closed){
            Log("stayed-open",await Js("document.querySelector('[data-update-card]')?.innerText"));
            throw new TimeoutException("The workbench did not commit the handoff.");
        }
        Check(closed,"confirmed exit ignored the tray preference after flush");
    }
}
