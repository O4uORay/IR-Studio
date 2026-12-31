using System.IO;
using System.Text.Json;
using System.Windows;

namespace RI.DesktopHost;
public sealed partial class DesktopBridge
{
    // This route never calls the optional online lyrics resolver.
    internal object LocalTrack(string path){
        if(!AcceptLocal(path)||ExternalKind(path)!="audio")throw new FileNotFoundException();
        var tags=AudioMetadataReader.Read(path);
        var sidecar=AudioCoverResolver.Find(path);
        return new{tags.Title,tags.Artist,tags.Album,tags.HasArtwork,cover=sidecar==null?null:MediaUrl(sidecar),
            lyrics=AudioLyrics.ReadSidecar(path)??AudioLyrics.ReadEmbedded(path)??""};
    }
    internal object StageRequest(MediaViewerWindow from,string method,JsonElement args)=>_window.StageRequest(from,method,args);
}
public partial class MainWindow
{
    private MediaViewerWindow? musicOwner;
    private JsonElement? lastLibraryMusic,lastLibraryTrack;
    private bool lastLibraryHasTrack;
    private string? lastLibraryTitle;
    internal void PushIslandAvailability(){
        audioViewer?.Send("islandState",new {active=Widgets?.IslandActive==true,duck=Widgets?.IslandDuck==true});
    }
    internal bool SendOwnedCommand(object args){
        if(musicOwner is not { IsVisible:true } viewer)return false;
        viewer.Send("audioTransport",args);
        return true;
    }
    internal bool FocusStage(){
        if(musicOwner is not { IsVisible:true } viewer)return false;
        if(viewer.WindowState==WindowState.Minimized)viewer.WindowState=WindowState.Normal;
        viewer.Activate();return true;
    }
    private void ClaimStage(MediaViewerWindow from){
        if(musicOwner==from)return;
        musicOwner=from;
        // Tell the workbench to pause, without disturbing an unrelated user session.
        WebView.CoreWebView2?.PostWebMessageAsJson("{\"event\":\"taskbarMediaCommand\",\"command\":\"pause\"}");
        PushIslandAvailability();
    }
    private void ReleaseStage(MediaViewerWindow from,bool pause){
        if(from!=musicOwner)return;
        musicOwner=null;
        if(pause)from.Send("audioRelease",new{});
        if(_closed)return;
        if(_widgets?.IslandActive==true){
            if(lastLibraryMusic is {} packet)_widgets.Request(packet);
            else _widgets.ClearPlayer();
        }
        if(lastLibraryTrack is {} track)_music?.Request(track);
        else _music?.ClearPlayback();
        UpdateTaskbarPlayback(lastLibraryHasTrack,false,lastLibraryTitle);
        SyncSystemMedia(JsonSerializer.SerializeToElement(new{state="stopped",title="",artist="",album=""}));
    }
    private object LibraryWidgets(JsonElement args){
        var op=args.GetProperty("op").GetString();
        // A notebook alarm still rings without the optional island. Never create
        // a window host just to answer the alarm's read-only sound check.
        if(op=="audible" && _widgets==null)return true;
        if(!WidgetsEnabled)throw new InvalidOperationException("WIDGETS_DISABLED");
        if(op=="islandMusic"){
            lastLibraryMusic=args.Clone();
            if(musicOwner!=null)return true;
        }
        if(op=="audioDuck"){
            musicOwner?.Send("audioDuck",new{duck=args.GetProperty("duck").GetBoolean()});
            return true;
        }
        return WidgetRequest(args);
    }
    private async Task<object> LibraryLyrics(JsonElement args){
        if(args.GetProperty("action").GetString()=="setCloseMode")
            return await WidgetMusic.SetCloseModeAsync(args.GetProperty("closeMode").GetString());
        if(args.GetProperty("action").GetString()=="sync"){
            var update=args;
            if(!args.TryGetProperty("track",out _)&&lastLibraryTrack is {} prior&&prior.TryGetProperty("track",out var song))
                update=JsonSerializer.SerializeToElement(new{action="sync",track=song,clock=args.GetProperty("clock")});
            lastLibraryTrack=update;
            if(musicOwner!=null)return true;
        }
        return WidgetMusic.Request(args, workbench: true);
    }
    internal object StageRequest(MediaViewerWindow from,string method,JsonElement args){
        if(from!=audioViewer)throw new InvalidOperationException();
        switch(method){
            case "musicDesktop":
                if(args.GetProperty("action").GetString()=="sync"&&musicOwner!=from)return true;
                return WidgetMusic.Request(args);
            case "stageStatus":
                if(args.TryGetProperty("acquire",out var claim)&&claim.GetBoolean())ClaimStage(from);
                return new{active=Widgets?.IslandActive==true,duck=Widgets?.IslandDuck==true,owned=musicOwner==from};
            case "desktopWidgets":
                if(musicOwner==from&&_widgets!=null&&args.GetProperty("op").GetString()=="islandMusic")return _widgets.Request(args);
                return true;
            case "stagePlayback":
                var playing=args.GetProperty("playing").GetBoolean();
                // Metadata, preference and pause messages may arrive late. Only
                // the explicit play event can acquire control of the transport.
                if(musicOwner!=from)return false;
                UpdateTaskbarPlayback(true,playing,args.GetProperty("title").GetString(),true);
                return SyncSystemMedia(args);
            case "stageFocus":return FocusStage();
            default:throw new ArgumentException();
        }
    }
    internal void SendMusicOptions(){
        audioViewer?.PostMusicOptions(WidgetMusic.Options);
    }
}
public partial class MediaViewerWindow
{
    internal void PostMusicOptions(MusicOptions options){
        if(_webReady&&_core!=null&&!_closed)
            _core.PostWebMessageAsJson(JsonSerializer.Serialize(new{@event="musicDesktop",options,action="options",background=false},_json));
    }
    private System.Windows.Rect? previousAudioBounds;
    private bool MiniAudio(bool mini){
        if(_pendingPayload.ValueKind!=JsonValueKind.Object||_pendingPayload.GetProperty("asset").GetProperty("kind").GetString()!="audio")return false;
        if(mini==previousAudioBounds.HasValue)return mini;
        _fullscreen.SetFullscreen(false);
        WindowState=WindowState.Normal;
        var work=WindowFullscreenController.WorkArea(this);
        if(mini){
            previousAudioBounds=new(Left,Top,ActualWidth,ActualHeight);
            MinHeight=164;Width=Math.Min(work.Width,432);Height=184;
        }else{
            var previous=previousAudioBounds!.Value;
            previousAudioBounds=null;MinHeight=220;
            Width=Math.Min(previous.Width,work.Width);Height=Math.Min(previous.Height,work.Height);
        }
        Left=Math.Clamp(Left,work.Left,Math.Max(work.Left,work.Right-Width));
        Top=Math.Clamp(Top,work.Top,Math.Max(work.Top,work.Bottom-Height));
        return mini;
    }
}
