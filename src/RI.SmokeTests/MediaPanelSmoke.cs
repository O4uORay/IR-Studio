using System.Text.Json;
using RI.DesktopHost;

internal sealed partial class PhotoWallSmoke
{
    private async Task CheckMediaSettings(MainWindow host)
    {
        if(!App.TestRunUsesIsolatedData)throw new InvalidOperationException("Isolated workspace required");
        await CareViewport(host,1440,900);
        await CareSettings();
        await Js("document.querySelector('.cs-settings-nav button:last-child').click()");
        await Until(Has("[data-media-settings]"),"media component disclosure");
        await Js("document.querySelector('[data-media-settings] summary').click()");
        await Until(Has("[data-media-action=archive]:enabled"),"media controls available",30000);
        await Js("document.querySelector('[data-media-settings]').scrollIntoView({block:'center',behavior:'instant'})");
        await Task.Delay(400);
        var component=await Js("""
          (()=>{const panel=document.querySelector('[data-media-settings]')
            return {buttons:[...panel.querySelectorAll('[data-media-action]')].map(x=>x.dataset.mediaAction),
              status:panel.querySelector('[data-media-phase]')?.dataset.mediaPhase,
              overflow:panel.scrollWidth-panel.clientWidth, hasZip:panel.innerText.includes('.zip')}
          })()
          """);
        Log("media-settings",component);
        Check(component.GetProperty("overflow").GetInt32()<=1&&component.GetProperty("status").GetString()=="idle"&&
            component.GetProperty("buttons").EnumerateArray().Any(x=>x.GetString()=="install"),
            "online and offline controls idle without a download");
        await Shot("media-settings");
        await Key("Escape");
        await Until("!"+Has(".cs-settings-layout"),"preferences closed");
        // Force both local faces through real WebView2 font loading for the
        // sample glyphs. Font files are served from the private app origin.
        await Js("""
            (()=>{window.faceTest=null
              const samples=['简体中文','繁體中文','日本語かなカナ','English']
              const families=['Source Han Sans VF','Source Han Serif VF']
              Promise.all(families.flatMap(f=>samples.map(s=>document.fonts.load('400 16px "' + f + '"',s)
                .then(a=>a.length===1&&a[0].status==='loaded')))).then(result=>{
                  window.faceTest={result,files:performance.getEntriesByType('resource').filter(r=>r.name.includes('/fonts/')).map(r=>[r.name,r.decodedBodySize]),
                    registered:[...document.fonts].map(f=>f.family)}
                },()=>window.faceTest={result:[]})
            })()
            """);
        await Until("!!window.faceTest","fonts loaded");
        var faces=await Js("faceTest");
        Log("font-glyphs",faces);
        var results=faces.GetProperty("result");
        Check(results.GetArrayLength()==8&&results.EnumerateArray().All(x=>x.GetBoolean())&&
            faces.GetProperty("registered").GetArrayLength()==2 &&
            faces.GetProperty("files").EnumerateArray().All(x=>!x[0].GetString()!.Contains("SansSC")&&x[1].GetInt64()>0),
            "two registered faces load for all four scripts without missing resources");
    }
}
