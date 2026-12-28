using System.Diagnostics;
using System.Globalization;
using System.IO;
using System.Text;
using System.Text.Json;
using System.Windows;
using RI.Infrastructure.Data;
using static IRSnap.InterfaceLanguage;

namespace RI.DesktopHost;

// One lifetime per presented video. No decoder is launched until metadata or a
// non-native track is requested. All temporary results belong to this session.
internal sealed class ViewerStreams : IDisposable
{
    private readonly string path;
    private readonly CancellationTokenSource lifetime=new();
    private readonly SemaphoreSlim queue=new(1,1);
    private readonly Dictionary<string,string> outputs=new();
    private readonly string cache=Path.Combine(DatabaseFactory.DataDirectory,"ViewerWork",Guid.NewGuid().ToString("N"));
    private CancellationTokenSource? work;
    private Task<object>? details;
    private bool disposed;
    private VideoOutput? output;
    internal object Output(JsonElement args)
    {
        if(disposed)throw new ObjectDisposedException(nameof(ViewerStreams));
        return VideoOutput.Request(ref output,args);
    }
    internal ViewerStreams(string source)=>path=source;
    private static string Number(double x)=>x.ToString("0.####",CultureInfo.InvariantCulture);
    internal Task<object> Describe()=>details??=Task.Run<object>(async()=>{
        var sidecars=VideoSubtitleDiscovery.Files(path);
        try{
            var media=await new VideoStudioService().ProbeAsync(path);
            return new{sidecars,media};
        }catch(Exception ex)when(ex is not OutOfMemoryException){
            App.Trace("Stream probe "+ex.GetType().Name);
            return new{sidecars,media=new{probedBy="fallback"}};
        }
    });
    internal bool Cancel(){work?.Cancel();return true;}
    private void Prepare(){
        var parent=Path.GetDirectoryName(cache)!;
        Directory.CreateDirectory(parent);
        if(File.GetAttributes(parent).HasFlag(FileAttributes.ReparsePoint))throw new IOException();
        Directory.CreateDirectory(cache);
        if(File.GetAttributes(cache).HasFlag(FileAttributes.ReparsePoint))throw new IOException();
    }
    private static void DeleteOwned(string file){
        try{File.Delete(file);}catch(Exception ex)when(ex is IOException or UnauthorizedAccessException){}
    }
    internal async Task<object?> Request(Window owner,JsonElement args){
        if(disposed||!File.Exists(path)||DesktopBridge.ExternalKind(path)!="video")throw new FileNotFoundException();
        var action=args.GetProperty("action").GetString();
        if(action=="describe")return await Describe();
        if(action=="cancel")return Cancel();
        if(action=="sidecar")return await Task.Run(()=>VideoSubtitleDiscovery.ReadSelected(path,args.GetProperty("name").GetString()!));
        if(action is not ("audio" or "subtitle" or "compatible" or "styled" or "trim"))throw new ArgumentException();
        var index=args.TryGetProperty("index",out var id)?id.GetInt32():-1;
        var ass=action=="styled"?args.GetProperty("text").GetString()??"":"";
        if(ass.Length>2_000_000)throw new InvalidDataException(Text("字幕超过上限","Subtitle file too large"));
        var delta=args.TryGetProperty("offset",out var delay)?Math.Clamp(delay.GetDouble(),-30,30):0;
        string? dest=null;
        double start=0,end=0;
        if(action=="trim"){
            start=args.GetProperty("start").GetDouble();end=args.GetProperty("end").GetDouble();
            if(!double.IsFinite(start+end)||start<0||end-start<.1||end-start>14400)throw new InvalidDataException(Text("请检查片段起止时间","Check the clip range"));
            if(App.TestRunUsesIsolatedData&&args.TryGetProperty("testName",out var test)){
                var name=test.GetString()??"";
                if(name!=Path.GetFileName(name)||name.IndexOfAny(Path.GetInvalidFileNameChars())>=0)throw new InvalidDataException();
                var root=DatabaseFactory.DataDirectory;
                dest=TestWorkspacePaths.ValidatePath(root,Path.Combine(root,name));
            }else{
                var dialog=new Microsoft.Win32.SaveFileDialog{Title=Text("另存视频片段","Save video clip"),FileName=Path.GetFileNameWithoutExtension(path)+" - IR.mp4",
                    Filter="MP4|*.mp4",DefaultExt=".mp4",AddExtension=true,OverwritePrompt=false};
                if(dialog.ShowDialog(owner)!=true)return null;
                dest=dialog.FileName;
            }
            if(!dest.EndsWith(".mp4",StringComparison.OrdinalIgnoreCase)||File.Exists(dest))
                throw new IOException(Text("请选择新的 MP4 文件名","Choose an unused MP4 file name"));
        }
        if(!await queue.WaitAsync(0))throw new InvalidOperationException(Text("上个任务尚未结束","Another media operation is running"));
        using var task=CancellationTokenSource.CreateLinkedTokenSource(lifetime.Token);
        work=task;
        task.CancelAfter(action=="subtitle"?TimeSpan.FromSeconds(50):TimeSpan.FromMinutes(30));
        var ct=task.Token;
        try{
            var ff=await Task.Run(()=>VideoStudioService.ResolveTools().Ffmpeg,ct);
            if(ff==null)throw new FileNotFoundException(Text("请先在 IR 设置里配置 FFmpeg","Configure FFmpeg in IR settings first"));
            if(index>=0){
                var meta=JsonSerializer.SerializeToElement(await Describe()).GetProperty("media");
                if(!meta.TryGetProperty("tracks",out var tracks)||
                   !tracks.EnumerateArray().Any(t=>t.GetProperty("index").GetInt32()==index&&t.GetProperty("kind").GetString()==(action=="subtitle"?"subtitle":"audio")))
                    throw new InvalidDataException(Text("所选轨道不可用","Selected stream unavailable"));
            }else if(action is "audio" or "subtitle")throw new ArgumentException();
            if(action!="trim")Prepare();
            var ext=action switch{"subtitle"=>".ass","audio"=>".m4a",_=>".mp4"};
            var key=action+"-"+index+"-"+Number(delta)+"-"+(ass.Length>0?PortableArchive.Hash(Encoding.UTF8.GetBytes(ass)):"");
            if(outputs.TryGetValue(key,out var existing)&&File.Exists(existing))return DesktopBridge.MediaUrl(existing);
            var stem=Guid.NewGuid().ToString("N");
            var output=dest!=null?dest+"."+stem+".tmp.mp4":Path.Combine(cache,stem+ext);
            var caption=stem+".ass";
            var retained=false;
            try{
                var psi=new ProcessStartInfo(ff){UseShellExecute=false,CreateNoWindow=true,RedirectStandardError=true,
                    WorkingDirectory=dest!=null?Path.GetDirectoryName(dest)!:cache,StandardErrorEncoding=Encoding.UTF8};
                void Add(params string[] argv){foreach(var a in argv)psi.ArgumentList.Add(a);}
                Add("-nostdin","-hide_banner","-loglevel","error","-n","-protocol_whitelist","file,pipe","-threads","2");
                if(action=="trim")Add("-ss",Number(start));
                Add("-i",path);
                if(action=="subtitle"){
                    Add("-map","0:"+index,"-c:s","ass","-fs","4194304",output);
                }else if(action=="audio"){
                    Add("-map","0:"+index,"-vn","-sn","-map_metadata","-1","-af","aresample=async=1:first_pts=0","-c:a","aac","-ac","2","-b:a","192k","-movflags","+faststart",output);
                }else{
                    if(action=="trim")Add("-t",Number(end-start));
                    Add("-map","0:V:0","-map",index>=0?"0:"+index:"0:a:0?","-sn","-dn","-map_metadata","-1");
                    var filter="scale='min(1920,iw)':-2:force_original_aspect_ratio=decrease:force_divisible_by=2,setsar=1";
                    if(action=="styled"){
                        if(ass.Length==0)throw new InvalidDataException();
                        await File.WriteAllTextAsync(Path.Combine(cache,caption),ass,Encoding.UTF8,ct);
                        filter+=",setpts=PTS-("+Number(delta)+")/TB,ass="+caption+",setpts=PTS+("+Number(delta)+")/TB";
                    }
                    Add("-vf",filter,"-c:v","libx264","-preset","veryfast","-threads","2","-pix_fmt","yuv420p","-crf","20",
                        "-c:a","aac","-b:a","192k","-movflags","+faststart",output);
                }
                using var process=Process.Start(psi)??throw new IOException();
                var errors=process.StandardError.ReadToEndAsync();
                try{
                    var limit=action=="audio"?512L<<20:1536L<<20;
                    var exited=process.WaitForExitAsync(ct);
                    while(!exited.IsCompleted){
                        await Task.WhenAny(exited,Task.Delay(350,ct));
                        ct.ThrowIfCancellationRequested();
                        if(dest==null&&File.Exists(output)&&new FileInfo(output).Length>limit)
                            throw new IOException(Text("临时媒体超出缓存上限","Media cache limit exceeded"));
                    }
                    await exited;
                }catch{
                    try{if(!process.HasExited)process.Kill(true);await process.WaitForExitAsync();}catch(InvalidOperationException){}
                    throw;
                }
                var stderr=await errors;
                ct.ThrowIfCancellationRequested();
                if(process.ExitCode!=0||!File.Exists(output)||new FileInfo(output).Length==0)
                    throw new IOException(Text("无法处理该轨道，请检查编码和组件","Unable to process stream. Check codec support")+
                        (string.IsNullOrWhiteSpace(stderr)?"":" · "+stderr.Trim()[..Math.Min(160,stderr.Trim().Length)]));
                if(action=="subtitle"){
                    if(new FileInfo(output).Length>=4194304)throw new IOException(Text("字幕过大","Subtitle file too large"));
                    return await File.ReadAllTextAsync(output,ct);
                }
                if(dest!=null){File.Move(output,dest,false);return dest;}
                retained=true;outputs[key]=output;
                if(outputs.Count>4){
                    var first=outputs.First();outputs.Remove(first.Key);DeleteOwned(first.Value);
                }
                return DesktopBridge.MediaUrl(output);
            }finally{
                if(!retained)DeleteOwned(output);
                if(action=="styled")DeleteOwned(Path.Combine(cache,caption));
            }
        }catch(OperationCanceledException){throw new InvalidOperationException(Text("操作已取消或超时","Operation cancelled or timed out"));}
        finally{work=null;queue.Release();if(disposed)Cleanup();}
    }
    private void Cleanup(){
        foreach(var output in outputs.Values)DeleteOwned(output);
        outputs.Clear();
        try{if(Directory.Exists(cache))Directory.Delete(cache,false);}catch(Exception ex)when(ex is IOException or UnauthorizedAccessException){}
    }
    public void Dispose(){disposed=true;output?.Dispose();output=null;lifetime.Cancel();if(work==null)Cleanup();lifetime.Dispose();}
}
