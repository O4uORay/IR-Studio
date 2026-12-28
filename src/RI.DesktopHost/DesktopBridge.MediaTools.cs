using System.Text.Json;
namespace RI.DesktopHost;

public sealed partial class DesktopBridge
{
    private async Task<object?> ManageMediaTools(JsonElement args)
    {
        var operation=RequiredString(args,"action");
        if(operation=="select"){
            var picker=new Microsoft.Win32.OpenFolderDialog{Title=global::IRSnap.InterfaceLanguage.Text("选择包含 ffmpeg.exe 和 ffprobe.exe 的可信目录","Choose a trusted FFmpeg and FFprobe folder")};
            if(picker.ShowDialog(_window)!=true)return null;
            var location=picker.FolderName;
            await Task.Run(()=>IR.Components.MediaTools.Select(location));
        }else if(operation=="scan")await Task.Run(()=>IR.Components.MediaTools.Find(AppContext.BaseDirectory,true));
        else if(operation=="reset")IR.Components.MediaTools.Select(null);
        else if(operation=="remove")await Task.Run(IR.Components.MediaTools.Remove);
        else if(operation=="install"){
            using var limit=new CancellationTokenSource(TimeSpan.FromMinutes(20));
            await Task.Run(()=>IR.Components.MediaTools.Install(limit.Token,_=>{}));
        }else if(!App.TestRunUsesIsolatedData){
            if(operation=="register"||operation=="transfer"){
                var prior=operation=="transfer"?RequiredString(args,"previous"):null;
                try{IR.Components.FileIntegration.Register(AppContext.BaseDirectory,replace:prior);}
                catch(System.IO.IOException e){
                    throw new System.IO.IOException(global::IRSnap.InterfaceLanguage.Text(
                        "注册未完成。请重新检测，检查是否有其他程序占用或修改了 IR 入口。",
                        "Could not register. Rescan and check for conflicting or modified IR entries."),e);
                }
            }
            else if(operation=="unregister")IR.Components.FileIntegration.Remove(AppContext.BaseDirectory);
            else if(operation=="defaults")IR.Components.FileIntegration.Defaults();
        }
        return await _videoStudio.GetStatusAsync();
    }
}
