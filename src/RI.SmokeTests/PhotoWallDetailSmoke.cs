using System.Reflection;
using System.Text.Json;
using Microsoft.Web.WebView2.Core;
using RI.DesktopHost;

internal sealed partial class PhotoWallSmoke
{
    private static bool DetailOnly => Environment.GetEnvironmentVariable("IR_WALL_DETAIL_QA")=="1";
    private const string Original="document.querySelector('img[data-wall-original]')";
    private const string Scale="Number("+Original+"?.dataset.detailScale)";

    private static T? Owned<T>(MainWindow host,string field) where T:class =>
        typeof(MainWindow).GetField(field,BindingFlags.Instance|BindingFlags.NonPublic)?.GetValue(host) as T;

    private static async Task WaitDetail(Func<Task<bool>> ready,string message)
    {
        for(int i=0;i<240;i++)
        {
            if(await ready())return;
            await Task.Delay(70);
        }
        throw new TimeoutException(message);
    }

    private async Task DetailKey(string key,string code,int vk)
    {
        foreach(var type in new[]{"keyDown","keyUp"})
            await Protocol("Input.dispatchKeyEvent",new{type,key,code,windowsVirtualKeyCode=vk});
    }

    private async Task DetailViewer(MainWindow host)
    {
        var prior=Owned<MediaViewerWindow>(host,"_viewerWindow");
        long retired=0;
        foreach(bool recycled in new[]{false,true})
        {
            var (x,y,id)=await Target("image",!recycled);
            await Js("""
              (()=>{
                const root=document.querySelector('.ir-pw-root');
                let black=0;
                const observer=new MutationObserver(records=>{
                  if(root.dataset.focused==='true'||records.some(r=>r.oldValue==='true'))black++;
                });
                observer.observe(root,{attributes:true,attributeFilter:['data-focused'],attributeOldValue:true});
                window.finishBlackProbe=()=>{observer.disconnect();return black};
              })()
              """);
            var clock=System.Diagnostics.Stopwatch.StartNew();
            await Click(x,y,2);
            await WaitDetail(()=>Task.FromResult(Owned<MediaViewerWindow>(host,"_viewerWindow") is { IsVisible:true }),
                "double-click did not open the standalone viewer");
            var full=Owned<MediaViewerWindow>(host,"_viewerWindow")!;
            var web=full.ViewerWebView.CoreWebView2;
            var shownMs=clock.ElapsedMilliseconds;
            var first=JsonSerializer.Deserialize<JsonElement>(await web.ExecuteScriptAsync("""
                (()=>{
                  const frame=document.querySelector('[data-viewer-asset]');
                  const veil=document.querySelector('[data-viewer-placeholder]');
                  const image=frame?.querySelector('.cs-sv-img');
                  return {id:frame?+frame.dataset.viewerAsset:null,state:frame?.dataset.imageState??'waiting',
                    original:!!image?.naturalWidth&&image.complete,
                    placeholder:!!veil&&!veil.hidden&&getComputedStyle(veil).visibility!=='hidden',
                    preview:!!veil?.querySelector('img')?.naturalWidth,origin:image?.alt};
                })()
                """));
            await using(var file=File.Create(Path.Combine(output,recycled?"detail-reuse-first.png":"detail-initial-first.png")))
                await web.CapturePreviewAsync(CoreWebView2CapturePreviewImageFormat.Png,file);
            var black=(await Js("window.finishBlackProbe()")).GetInt32();
            Log("viewer-first-frame",new{recycled,id,black,shownMs,source=full.LastImageReveal,first});
            var visibleId=first.GetProperty("id");
            Check(black==0 && (await Js("WallProbe.idle() && WallProbe.data().focused==='false'")).GetBoolean(),
                "zero lightbox mounts and wall is idle");
            Check((full.LastImageReveal is "original" or "thumbnail" or "placeholder") &&
                (visibleId.ValueKind==JsonValueKind.Null || visibleId.GetInt64()==id) &&
                (first.GetProperty("placeholder").GetBoolean()||first.GetProperty("original").GetBoolean()),
                "first observation has the requested image or the isolated placeholder");
            await WaitDetail(async ()=>await web.ExecuteScriptAsync(
                "document.querySelector('[data-viewer-asset=\""+id+"\"]')?.dataset.imageState==='original'&&"+
                "!!document.querySelector('.cs-sv-img')?.naturalWidth")=="true","current full image decoded");
            Check(full.Title.Contains($"wall-{id-1:D5}",StringComparison.OrdinalIgnoreCase) &&
                (!recycled || (id!=retired && ReferenceEquals(prior,full))),"same window, correct item, retired frame gone");
            if(!recycled)
            {
                await using var file=File.Create(Path.Combine(output,"detail-01-standalone.png"));
                await web.CapturePreviewAsync(CoreWebView2CapturePreviewImageFormat.Png,file);
            }
            var area=JsonSerializer.Deserialize<double[]>(await web.ExecuteScriptAsync(
                "(()=>{const r=document.querySelector('.cs-sv-stage').getBoundingClientRect();return [r.left+r.width*.6,r.top+r.height*.4]})()"));
            for(int i=0;i<6;i++)
                await web.CallDevToolsProtocolMethodAsync("Input.dispatchMouseEvent",JsonSerializer.Serialize(
                    new { type="mouseWheel",x=area![0],y=area![1],deltaX=0,deltaY=-180 }));
            await WaitDetail(async ()=>await web.ExecuteScriptAsync(
                "new DOMMatrix(getComputedStyle(document.querySelector('.cs-sv-img')).transform).a>2")=="true",
                "standalone wheel on original");
            await Task.Delay(250);
            Check((await Js("WallProbe.idle()")).GetBoolean(),"standalone zoom does not wake the underlying wall");
            full.Dismiss();
            await WaitDetail(()=>Task.FromResult(!full.IsVisible),"standalone dismissal");
            prior=full;
            retired=id;
            await Task.Delay(400);
        }
    }

    private async Task<long> DetailZoom()
    {
        var (x,y,id)=await Target("image");
        await Js("""
          (()=>{
            const start=()=>{window.detailPress=performance.now()};
            document.addEventListener('pointerup',start,{capture:true,once:true});
            const observer=new MutationObserver(()=>{
              if(!document.querySelector('.cs-wall-spotlight-shade.open img[data-wall-original]'))return;
              observer.disconnect();window.detailLatency=performance.now()-window.detailPress;
            });
            observer.observe(document.querySelector('.ir-pw-root'),{subtree:true,childList:true,attributes:true,attributeFilter:['class']});
          })()
          """);
        await Click(x,y);
        await Until("!!"+Original+"?.naturalWidth && !!document.querySelector('[data-wall-edit]')","original image and edit ready");
        await Task.Delay(450);
        var first=await Js("""
          (()=>{const image=document.querySelector('img[data-wall-original]'),r=image.getBoundingClientRect();
            const button=document.querySelector('[data-wall-edit]'),style=getComputedStyle(button);
            return {ms:window.detailLatency,x:r.x+r.width*.71,y:r.y+r.height*.43,
              title:button.title||button.getAttribute('aria-label'),border:style.borderTopWidth,
              width:image.naturalWidth,height:image.naturalHeight,raw:!/[?&](thumb|hd)=/.test(image.currentSrc)};
          })()
          """);
        Log("detail-initial",first);
        Check(first.GetProperty("raw").GetBoolean() && first.GetProperty("border").GetString()=="0px" &&
            first.GetProperty("title").GetString()!.Contains("Prism"),"original and borderless Prism button");
        double px=first.GetProperty("x").GetDouble(),py=first.GetProperty("y").GetDouble();
        await Protocol("Input.dispatchMouseEvent",new{type="mouseWheel",x=px,y=py,deltaX=0,deltaY=-440});
        await Until(Scale+">2.3","wheel zoom in");
        await Task.Delay(400);
        var rect=await Js("(()=>{const r="+Original+".getBoundingClientRect();return [r.x,r.y,r.width,r.height]})()");
        var u=(px-rect[0].GetDouble())/rect[2].GetDouble();
        var v=(py-rect[1].GetDouble())/rect[3].GetDouble();
        Log("detail-wheel",new{u,v,scale=await Js(Scale)});
        Check((await Js("WallProbe.idle()")).GetBoolean(),"detail zoom leaves wall physics asleep");
        Check(Math.Abs(u-.71)<.004 && Math.Abs(v-.43)<.004,"wheel preserves the pointed image position");
        await Shot("detail-02-zoom-prism");
        await Drag(px,py,650,70,"left",10);
        await Pointer("mouseReleased",px+650,py+70,"left",0,1);
        var shifted=(await Js(Original+".getBoundingClientRect().x")).GetDouble();
        await Pointer("mouseMoved",px,py);
        Check(shifted>rect[0].GetDouble()+50 &&
            Math.Abs((await Js(Original+".getBoundingClientRect().x")).GetDouble()-shifted)<1,"pan captured and released");
        await Protocol("Input.dispatchMouseEvent",new{type="mouseWheel",x=px,y=py,deltaX=0,deltaY=-3000});
        await Until(Scale+"===6","zoom ceiling");
        await DetailKey("0","Digit0",48);
        await Until(Scale+"===1","zero key reset");
        await Click(px,py,2);
        await Until(Scale+"===2","photo double-click 2x");
        await Click(px,py,2);
        await Until(Scale+"===1","photo double-click 1x");
        await Click(px,py,2);
        await Until(Scale+"===2","zoom before next");
        await ClickControl(".ir-pw-focus-nav--next");
        await Task.Delay(220);
        await DetailKey("ArrowLeft","ArrowLeft",37);
        await Until(Scale+"===1&&"+Original+".naturalWidth>0","step and keyboard return reset zoom");
        Check((await Js(Original+".alt")).GetString()!.Contains($"wall-{id-1:D5}"),"returned to the same original");
        return id;
    }

    private async Task DetailPrism(MainWindow host,long id)
    {
        await Js("""
          (()=>{
            window.detailSaved=0;
            const listener=e=>{
              const msg=typeof e.data==='string'?JSON.parse(e.data):e.data;
              if(msg?.event==='prismEvent'&&msg.action==='projectSaved')window.detailSaved=msg.args.assetId;
            };
            chrome.webview.addEventListener('message',listener);
            window.offDetail=()=>chrome.webview.removeEventListener('message',listener);
          })()
          """);
        int refreshed=0;
        void Observe(object? sender,CoreWebView2WebMessageReceivedEventArgs args)
        {
            using var msg=JsonDocument.Parse(args.WebMessageAsJson);
            if(msg.RootElement.ValueKind==JsonValueKind.Object &&
                msg.RootElement.TryGetProperty("method",out var method) && method.GetString()=="getSnapshot")refreshed++;
        }
        core.WebMessageReceived+=Observe;
        try
        {
            await ClickControl("[data-wall-edit]");
            await WaitDetail(async ()=>{
                var editor=Owned<PrismEditorWindow>(host,"_prismWindow");
                return editor is { IsVisible:true } && editor.PrismWebView.CoreWebView2 is {} web &&
                    await web.ExecuteScriptAsync("!!document.querySelector('[data-crop-toggle]:not(:disabled)')")=="true";
            },"Prism editor readiness");
            var prism=Owned<PrismEditorWindow>(host,"_prismWindow")!;
            var editorWeb=prism.PrismWebView.CoreWebView2;
            const string marks="window.performance.getEntriesByName('ir:prism-module').length";
            var editorMarks=await editorWeb.ExecuteScriptAsync(marks);
            var mainMarks=(await Js(marks)).GetInt32();
            Log("prism-module-marks",new{editorMarks,mainMarks});
            Check(editorMarks=="1" && mainMarks==0,"Prism executes once in its own window and never in gallery");
            await using(var file=File.Create(Path.Combine(output,"detail-03-editor.png")))
                await editorWeb.CapturePreviewAsync(CoreWebView2CapturePreviewImageFormat.Png,file);
            async Task EditorButton(string selector)
            {
                var query="document.querySelector("+JsonSerializer.Serialize(selector)+")";
                await WaitDetail(async()=>await editorWeb.ExecuteScriptAsync("!!"+query+"&&!"+query+".disabled")=="true",selector);
                await editorWeb.ExecuteScriptAsync(query+".click()");
            }
            await EditorButton("[data-crop-toggle]");
            await EditorButton(".iep-crop-transform-ops button:nth-child(2)");
            await EditorButton(".iep-crop-commit-ops button:last-child");
            refreshed=0;
            await EditorButton(".prism-save-btn");
            await Until("window.detailSaved==="+id,"non-destructive project saved for correct image",16000);
            await WaitDetail(()=>Task.FromResult(!prism.HasUnsavedChanges&&refreshed>0),"Prism saved and gallery refreshed");
            prism.ForceCloseIfClean();
            await WaitDetail(()=>Task.FromResult(!prism.IsVisible),"release clean QA editor");
            await Until("WallProbe.data().focused==='true' && "+Original+"?.naturalWidth>0","original lightbox retained");
            Log("detail-project",new{id,refreshed});
            await Shot("detail-04-return");
        }
        finally
        {
            core.WebMessageReceived-=Observe;
            await Js("window.offDetail?.()");
        }
    }

    private async Task VerifyWallDetail(MainWindow host)
    {
        await Enter();
        await Until("WallProbe.idle()","detail ready");
        var expanded=await Js("document.querySelector('[data-wall-island]')?.getAttribute('data-expanded')");
        await DetailViewer(host);
        var id=await DetailZoom();
        await DetailPrism(host,id);
        await Key("Escape");
        await Until("WallProbe.data().focused==='false'","Esc leaves only the lightbox");
        Check((await Js("document.querySelector('[data-wall-island]')?.getAttribute('data-expanded')")).GetString()==expanded.GetString(),
            "island state preserved after editing");
        await InspectAudioFocus();
        Check((await Js("WallProbe.errors")).GetArrayLength()==0,"no page errors during detail interactions");
        await Back();
        Log("detail-complete",new{failures});
    }
}
