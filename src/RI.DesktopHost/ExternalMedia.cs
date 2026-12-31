using System.IO;
using System.Text.Json;
using IR.Components;
using static IRSnap.InterfaceLanguage;

namespace RI.DesktopHost;

public sealed partial class DesktopBridge
{
    internal static string? ExternalKind(string path){
        var ext=Path.GetExtension(path).ToLowerInvariant();
        return FileIntegration.Images.Contains(ext)?"image":FileIntegration.Audio.Contains(ext)?"audio":
            FileIntegration.Videos.Contains(ext)?"video":null;
    }
    internal static bool StaticImage(string path)=>ImageFrameGuard.IsStill(path);
    internal static bool LocalProject(string path)=>Path.IsPathFullyQualified(path)&&!path.StartsWith(@"\\")&&!path.StartsWith("//")&&path.IndexOf(':',2)<0&&
        Path.GetExtension(path).ToLowerInvariant() is ".ircut" or ".irprism" && File.Exists(path);
    internal async Task LaunchProject(string path){
        if(!LocalProject(path))throw new FileNotFoundException();
        path=Path.GetFullPath(path);
        if(path.EndsWith(".ircut",StringComparison.OrdinalIgnoreCase)){
            var project=await _cut.Value.ProjectAsync(_window.CutOwner(),"cutOpen",default,path);
            await _window.OpenCutWindow(JsonSerializer.SerializeToElement(new{project}));
        }else await OpenPrismProject(path);
    }
    internal static bool AcceptLocal(string path)=>Path.IsPathFullyQualified(path)&&!path.StartsWith(@"\\")&&
        !path.StartsWith("//")&&path.IndexOf(':',2)<0&&ExternalKind(path)!=null&&File.Exists(path);
    internal static object Temporary(string path,int id){
        var file=new FileInfo(path);
        return new {id,path,name=file.Name,extension=file.Extension.ToLowerInvariant(),sizeBytes=file.Length,
            folderId=0,kind=ExternalKind(path),favorite=false,hidden=false,modifiedAt=file.LastWriteTimeUtc.Ticks,
            thumbUrl=MediaUrl(path,320),previewUrl=MediaUrl(path),tags=Array.Empty<string>()};
    }
    internal async Task ViewLocal(string path,bool separate=false,MediaViewerWindow? source=null,bool launch=false){
        if(!AcceptLocal(path))throw new FileNotFoundException(Text("无法打开此素材","Media unavailable"));
        path=Path.GetFullPath(path);
        var prefs=OpenPolicy;
        var asset=Temporary(path,-1);
        var editable=ExternalKind(path)=="image"&&await Task.Run(()=>StaticImage(path));
        var key=Directory.GetLastWriteTimeUtc(Path.GetDirectoryName(path)!).Ticks.ToString(System.Globalization.CultureInfo.InvariantCulture);
        var payload=JsonSerializer.SerializeToElement(new {asset,external=true,theme=GetTheme(),
            browseFolder=prefs.Folder,directoryVersion=key,audioAction=source!=null?"navigate":prefs.AudioAction,
            editable});
        await _window.OpenMediaViewer(payload,separate||source==null&&!prefs.Reuse,source);
        if(launch&&prefs.AutoAdd) {
            try{await CollectViewed(path);}
            catch(Exception){_window.ViewerNotice(Text("未能收录此文件","Could not add this file to the library"));}
        }
    }
    private static object[] Siblings(string path){
        var kind=ExternalKind(path);
        var items=new List<object>();
        if(kind==null||!AcceptLocal(path))return [];
        var options=new EnumerationOptions{IgnoreInaccessible=true,AttributesToSkip=FileAttributes.Hidden|FileAttributes.System|FileAttributes.ReparsePoint};
        foreach(var sibling in Directory.EnumerateFiles(Path.GetDirectoryName(path)!,"*",options)){
            if(ExternalKind(sibling)!=kind)continue;
            try {items.Add(Temporary(sibling,-2-items.Count));}
            catch(Exception ex) when(ex is IOException or UnauthorizedAccessException){}
        }
        return items.ToArray();
    }
    internal async Task EditSnap(string id){
        var data=await Task.Run(()=>IRSnap.PrismCapture.Read(id));
        await EditLocal([data.path],0,handoff:JsonSerializer.SerializeToElement(new{layers=data.layers,source="snap"}));
    }
    internal async Task EditLocal(string[] paths,double seconds,bool cut=false,JsonElement? handoff=null){
        if(paths.Length==0||!paths.All(AcceptLocal))throw new IOException(Text("文件不可用或格式不支持","Unsupported or missing file"));
        if(!cut&&paths.All(StaticImage)){
            if(paths.Length>32)throw new InvalidOperationException(Text("最多支持 32 个图层，未导入","Maximum 32 layers"));
            var asset=LocalPrismAsset(paths[0])??throw new FileNotFoundException();
            await _window.OpenPrismWindow(JsonSerializer.SerializeToElement(new {asset,handoff,layers=paths.Skip(1).ToArray()}));
        }else{
            if((await Task.Run(VideoStudioService.ResolveTools)).Ffprobe==null){
                var answer=System.Windows.MessageBox.Show(Text("剪辑需要 FFmpeg 和 FFprobe。现在下载约 119 MB 并配置？","Download and configure FFmpeg and FFprobe (119 MB) now?"),"IR Cut",System.Windows.MessageBoxButton.YesNo);
                if(answer!=System.Windows.MessageBoxResult.Yes)return;
                using var timeout=new CancellationTokenSource(TimeSpan.FromMinutes(15));
                await Task.Run(()=>MediaTools.Install(timeout.Token,_=>{}));
            }
            await _window.OpenCutWindow(JsonSerializer.SerializeToElement(new {paths,seconds,place=true}));
        }
    }
}

public partial class MainWindow
{
    readonly TaskCompletionSource _startWorkspace=new(TaskCreationOptions.RunContinuationsAsynchronously);
    bool _quick;
    internal async Task ReceiveFile(string command,string path){
        try{
            if(_bridge==null)throw new IOException();
            if(command=="snapPrism")await _bridge.EditSnap(path);
            else if(DesktopBridge.LocalProject(path))await _bridge.LaunchProject(path);
            else if(!DesktopBridge.AcceptLocal(path))throw new IOException();
            else if(command=="edit")await _bridge.EditLocal([path],0);
            else await _bridge.ViewLocal(path,separate:command=="openNew",launch:true);
        }catch(Exception e){
            App.Trace("External open: "+e.GetType().Name);
            if(!App.TestRunUsesIsolatedData)System.Windows.MessageBox.Show(Text("无法打开该文件，请检查路径、格式及组件。","Check the file, format and installed components."),"IR Studio");
        }
        CloseQuickIfIdle();
    }
    private void CloseQuickIfIdle(){
        if(!_quick||_closed||LiveViewers.Any(w=>w.IsVisible||w.Opening)||_cutWindow!=null||_prismWindow!=null)return;
        if(_bridge?.OpenPolicy.Resident==true&&!App.TestRunUsesIsolatedData){
            ShowQuickTray();return;
        }
        Close();
    }
}
