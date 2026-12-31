using System.Text.Json;

internal sealed partial class PhotoWallSmoke
{
    private async Task VerifyToolLanguages(string tool, Func<string,Task> inspect)
    {
        var previous = (await Js("document.documentElement.dataset.theme || ''")).GetString();
        var labels = new HashSet<string>();
        foreach (var (code,tag) in new[]{("en","en"),("ja","ja"),("zh-Hant","zh-Hant"),("zh","zh-CN")})
        {
            await Js("(()=>{const channel=new BroadcastChannel('ir.ui.language');channel.postMessage('"+code+"');channel.close()})()");
            await Until("document.documentElement.lang==='"+tag+"'","locale "+code);
            await Js(code=="zh" ? (string.IsNullOrEmpty(previous)?"delete document.documentElement.dataset.theme":
                "document.documentElement.dataset.theme="+JsonSerializer.Serialize(previous))
                : "document.documentElement.dataset.theme='dark'");
            await Task.Delay(200);
            string label = (await Js(tool=="review" ? "document.querySelector('.dd-header').innerText"
                : "document.querySelector('[data-radial]').innerText")).GetString()!;
            labels.Add(label);
            Log(tool+"-locale",new {code,label});
            await inspect(code);
        }
        Check(labels.Count==4,"four languages "+tool);
    }
}
