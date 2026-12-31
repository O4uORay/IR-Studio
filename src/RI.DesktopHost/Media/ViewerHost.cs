using System.Text.Json;
using Microsoft.Web.WebView2.Core;
using Forms=System.Windows.Forms;
using static IRSnap.InterfaceLanguage;

namespace RI.DesktopHost;
public partial class MainWindow
{
    private readonly HashSet<MediaViewerWindow> LiveViewers=new();
    private MediaViewerWindow? audioViewer;
    private bool _embeddedDirty;
    private ViewerStreams? _embeddedStreams;

    private bool SetEmbeddedMedia(JsonElement args)
    {
        _embeddedStreams?.Dispose();
        _embeddedStreams=null;
        if(args.TryGetProperty("assetId",out var id))
            _embeddedStreams=_bridge!.LibraryVideo(id.GetInt64());
        return true;
    }
    private Forms.NotifyIcon? _quickTray;
    private void ShowQuickTray(){
        if(_quickTray!=null)return;
        var menu=new Forms.ContextMenuStrip();
        menu.Items.Add(Text("打开 IR Studio","Open IR Studio"),null,(_,_)=>RestoreStudio());
        menu.Items.Add(Text("退出","Exit"),null,(_,_)=>Close());
        // Quick-view and main notification icons keep the original tray artwork.
        using var resource=System.Windows.Application.GetResourceStream(new Uri("pack://application:,,,/IR;component/Assets/Ray.ico")).Stream;
        var glyph=new System.Drawing.Icon(resource,32,32);
        _quickTray=new Forms.NotifyIcon{Icon=glyph,Text="IR Studio",ContextMenuStrip=menu,Visible=true};
        _quickTray.DoubleClick+=(_,_)=>RestoreStudio();
        _quickTray.Disposed+=(_,_)=>{menu.Dispose();glyph.Dispose();};
    }
    internal void NotifyViewedImport(){
        if(_closed)return;
        WebView.CoreWebView2?.PostWebMessageAsJson("{\"event\":\"libraryIndexChanged\"}");
        RefreshLibraryPickers();
    }
    internal void ViewerNotice(string message){
        foreach(var viewer in LiveViewers)viewer.Send("notice",new{message});
    }
    private MediaViewerWindow CreateViewer(CoreWebView2Environment environment){
        var viewer=new MediaViewerWindow(environment,_bridge!,NotifyMainFromViewer);
        LiveViewers.Add(viewer);
        viewer.ViewerDismissed+=()=>{
            if(viewer!=_viewerWindow)viewer.DestroyViewer();
            if(!_closed&&viewer==_viewerWindow)
                WebView.CoreWebView2?.PostWebMessageAsJson("{\"event\":\"viewerClosed\"}");
            CloseQuickIfIdle();
        };
        viewer.Closed+=(_,_)=>{
            ReleaseStage(viewer,false);
            LiveViewers.Remove(viewer);
            if(viewer==_viewerWindow)_viewerWindow=null;
            if(viewer==audioViewer)audioViewer=null;
        };
        if(_viewerHotkeyBindings is {} keys)viewer.PostHotkeyBindings(keys);
        try{viewer.Prewarm();}
        catch{viewer.DestroyViewer();throw;}
        return viewer;
    }
    // No extra renderer for an untouched gallery. Keep opening directly
    // through EnsureViewer valid even when the idle hint hasn't run yet.
    private bool PrepareSelectedViewer()
    {
        if (_closed || !_startupRevealed || _environment is null || LiveViewers.Count != 0) return false;
        EnsureViewer(_environment);
        return true;
    }

    internal MediaViewerWindow EnsureViewer(CoreWebView2Environment environment)=>_viewerWindow??=CreateViewer(environment);
    public async Task OpenMediaViewer(JsonElement payload,bool separate=false,MediaViewerWindow? source=null){
        if(_environment==null||_closed)throw new InvalidOperationException(Text("查看器尚未就绪","Viewer not ready"));
        var asset=payload.GetProperty("asset");
        var kind=asset.GetProperty("kind").GetString();
        var audio=kind=="audio";
        MediaViewerWindow target;
        if(audio){
            // Reuse the prewarmed view when no visual media is on screen. Only allocate
            // a separate controller if another live window really needs to stay open.
            if(audioViewer==null&&_viewerWindow is {IsVisible:false,Opening:false,HasDraft:false} idle){
                audioViewer=idle;_viewerWindow=null;
            }
            target=audioViewer??=CreateViewer(_environment);
            if(source==null&&target.IsVisible&&target.EnqueueAudio(payload))return;
        }else if(source!=null&&LiveViewers.Contains(source))target=source;
        else if(separate||_viewerWindow?.HasDraft==true)target=CreateViewer(_environment);
        else target=EnsureViewer(_environment);
        await target.PresentAsync(payload,this);
    }
    public void CloseMediaViewer()=>_viewerWindow?.Dismiss();
}

public sealed partial class DesktopBridge
{
    internal ViewerStreams LibraryVideo(long id)
    {
        var path=_library.GetImageById(id,availableOnly:true)?.Path;
        if(path==null||ExternalKind(path)!="video")throw new ArgumentException();
        return new ViewerStreams(path);
    }
}
