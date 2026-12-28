using System.IO;
using System.Text.Json;
using IR.Components;
using static IRSnap.InterfaceLanguage;

namespace RI.DesktopHost;

internal sealed record MediaOpenPolicy(bool Reuse=true,bool Folder=true,bool Resident=false,bool AutoAdd=false,string AudioAction="play")
{
    internal MediaOpenPolicy Normalize()=>AudioAction is "play" or "enqueue" or "next" or "replace" ? this:this with{AudioAction="play"};
}
public sealed partial class DesktopBridge
{
    private const string OpenKey="IR.Media.OpenPolicy.v1";
    private MediaOpenPolicy? policy;
    private const string SizeKey = "IR.Media.ViewerSize.v1";
    internal sealed record ViewerSize(double Width, double Height);
    internal ViewerSize? ReadViewerSize()
    {
        try
        {
            var size = JsonSerializer.Deserialize<ViewerSize>(_settings.Get(SizeKey) ?? "null");
            return size is {Width: >= 320 and <= 32768, Height: >= 220 and <= 32768} ? size : null;
        }
        catch (Exception e) when (e is not OutOfMemoryException) { App.Trace("Viewer size unavailable"); return null; }
    }
    internal void RememberViewerSize(double width, double height)
    {
        try { _settings.Set(SizeKey, JsonSerializer.Serialize(new ViewerSize(width, height))); }
        catch (Exception e) when (e is not OutOfMemoryException) { App.Trace("Could not save viewer size"); }
    }
    internal MediaOpenPolicy OpenPolicy{
        get{
            if(policy!=null)return policy;
            try{policy=JsonSerializer.Deserialize<MediaOpenPolicy>(_settings.Get(OpenKey)??"{}",JsonSerializerOptions.Web)?.Normalize();}
            catch(JsonException){App.Trace("Invalid media open preferences");}
            return policy??=new();
        }
    }
    private object OpenBehavior(JsonElement args){
        if(args.TryGetProperty("policy",out var input)){
            var next=(input.Deserialize<MediaOpenPolicy>(JsonSerializerOptions.Web)??throw new ArgumentException()).Normalize();
            _settings.Set(OpenKey,JsonSerializer.Serialize(next,JsonSerializerOptions.Web));
            policy=next;
        }
        return new{policy=OpenPolicy,images=FileIntegration.Images,videos=FileIntegration.Videos,audio=FileIntegration.Audio};
    }
    // A one-file reference uses the existing partial-import path. It must not
    // expand folder scope, re-enable a disabled root, or replace a picker selection.
    private async Task<bool> CollectViewed(string path){
        if(!AcceptLocal(path))throw new FileNotFoundException();
        path=Path.GetFullPath(path);
        if(Interlocked.CompareExchange(ref _rescanRunning,1,0)!=0)throw new IOException(Text("素材库正在扫描","Library busy"));
        try{
            var added=await Task.Run(()=>{
                lock(_indexGate){
                    if(_library.GetImageId(path)>0)return false;
                    var dir=Path.GetDirectoryName(path)!;
                    if(_library.GetFolders().Any(f=>!f.IsEnabled&&string.Equals(Path.TrimEndingDirectorySeparator(f.Path),dir,StringComparison.OrdinalIgnoreCase)))
                        throw new IOException(Text("素材目录已停用","Library folder disabled"));
                    var state=new ImportState(Guid.NewGuid().ToString("D"),dir,DateTimeOffset.UtcNow.ToUnixTimeMilliseconds()){Phase="indexing",Found=1};
                    var result=ImportFolder(dir,state,CancellationToken.None,[path],"files",false,null);
                    if(result.Phase=="failed"||result.Failed>0)throw new IOException(Text("收录失败","Could not add to library"));
                    Interlocked.Exchange(ref _startupSnapshot,null);
                    return true;
                }
            });
            if(added)_window.NotifyViewedImport();
            return added;
        }finally{Interlocked.Exchange(ref _rescanRunning,0);}
    }
    internal Task NavigateViewer(MediaViewerWindow viewer,string path)=>ViewLocal(path,source:viewer);
}
