using static RI.DesktopHost.MediaCodecCatalog;
using System.IO;
using System.Globalization;
using static RI.DesktopHost.VideoMediaExportService;

namespace RI.DesktopHost;

internal sealed partial class ImageForge
{
    private readonly Func<string?> resolve;
    internal ImageForge(Func<string?>? resolver=null) => resolve=resolver??VideoCompatibility.ResolveFfmpeg;

    private static readonly string[] Images=".jpg .jpeg .png .bmp .webp .tif .tiff .ico .heic .heif .avif".Split();
    private static readonly string[] Allowed=[..Images,..".gif .mp3 .flac .wav .aac .m4a .ogg .opus .wma .aiff .aif .alac .mp4 .mov .mkv .webm .avi .wmv .flv .m4v .ts .mpeg .mpg".Split()];
    private static string Normalize(string ext)=>ext switch {".jpeg"=>"jpg",".tif"=>"tiff",_=>ext.TrimStart('.')};
    private readonly Dictionary<long,string> local=new();
    private long sequence;
    private string? lastFolder;
    internal volatile string Status="";
    private sealed record Options(string Format="jpg",int Width=0,int Height=0,int Percent=100,
        bool Lock=true,bool Black=false,bool Same=false,int Rate=0,int Channels=0,int Bitrate=192,
        int Resolution=0,int Fps=0,int Crf=23,bool Mute=false,bool Hardware=false,int Seconds=6,int Start=0);

    internal object PickFiles(MainWindow owner)
    {
        var dialog=new Microsoft.Win32.OpenFileDialog { Multiselect=true,Title=global::IRSnap.InterfaceLanguage.Text("添加本地媒体", "Add local media"),
            Filter=global::IRSnap.InterfaceLanguage.Text("图片、音频、视频|", "Images, audio and video|")+string.Join(';',Allowed.Select(x=>"*"+x)) };
        return AddFiles(dialog.ShowDialog(owner)==true?dialog.FileNames:[]);
    }
    internal object AddFiles(IEnumerable<string> paths)
    {
        var items=new List<object>();
        foreach(var path in paths.Distinct(StringComparer.OrdinalIgnoreCase))
        {
            var info=new FileInfo(path);
            if(!info.Exists||!Allowed.Contains(info.Extension.ToLowerInvariant()))continue;
            var id=--sequence;
            local[id]=info.FullName;
            items.Add(new {id,name=info.Name,sizeBytes=info.Length});
        }
        return items;
    }

    private readonly HashSet<string> encoders=new();
    internal async Task<object> Init(bool reset=true)
    {
        if(pending!=null)throw new InvalidOperationException(global::IRSnap.InterfaceLanguage.Text("请等待当前任务结束", "Wait for the current job to finish"));
        if(reset){local.Clear();results.Clear();output=null;lastFolder=null;}
        if(resolve() is {} exe && encoders.Count==0)
        {
            try
            {
                var (ok,list)=await RunFfmpegBelowNormalAsync(exe,["-hide_banner","-encoders"],TimeSpan.FromSeconds(8),default,list:true);
                if(ok)foreach(var line in list.Split('\n'))
                {
                    var parts=line.Split(' ',StringSplitOptions.RemoveEmptyEntries);
                    if(parts.Length>=2 && parts[0].Length==6 && parts[0][0] is 'A' or 'V')encoders.Add(parts[1]);
                }
            }
            catch(System.ComponentModel.Win32Exception){ }
        }
        bool Available(string? c)=>c is null or "" or "copy"||encoders.Contains(c);
        return Profiles.Where(p=>encoders.Count>0&&Available(p.Value.Codec)&&Available(p.Value.Audio)).Select(p=>p.Key).ToArray();
    }

    private async Task<object> ConvertMedia(string path,string folder,Options o,CancellationToken token)
    {
        if(resolve() is not {} exe)throw new InvalidOperationException(global::IRSnap.InterfaceLanguage.Text("未检测到 FFmpeg，请安装后重启", "Install FFmpeg and restart IR"));
        if(!Profiles.TryGetValue(o.Format,out var p))throw new InvalidDataException(global::IRSnap.InterfaceLanguage.Text("请选择匹配的输出类型", "Choose a matching format"));
        if(o.Rate is not (0 or 44100 or 48000) || o.Channels is <0 or >2 || o.Bitrate is not (128 or 192 or 256 or 320)
            ||o.Resolution is not (0 or 480 or 720 or 1080 or 1440 or 2160)||o.Fps is not (0 or 10 or 15 or 24 or 25 or 30 or 50 or 60)
            ||o.Crf is <14 or >40 ||o.Seconds is <1 or >15 ||o.Start is <0 or >86400)
            throw new InvalidDataException(global::IRSnap.InterfaceLanguage.Text("请检查音视频参数", "Check audio and video settings"));
        var before=new FileInfo(path).Length;
        var temp=Path.Combine(folder,".ir-"+Guid.NewGuid().ToString("N")+"."+p.Extension);
        using(var file=new FileStream(temp,FileMode.CreateNew,FileAccess.Write)){}
        try
        {
            var common=new List<string>{"-nostdin","-hide_banner","-loglevel","error","-xerror","-y","-threads","2","-filter_threads","1",
                "-protocol_whitelist","file","-format_whitelist","gif,apng,mp3,wav,flac,aac,mov,matroska,webm,ogg,asf,aiff,avi,flv,mpegts,mpeg,m4a,3gp,3g2,mj2"};
            if(p.Audio=="")common.AddRange(["-ss",o.Start.ToString()]);
            common.AddRange(["-i",path,"-progress","pipe:2","-abort_on","empty_output","-map_metadata",p.Audio==""?"-1":"0"]);
            if(p.Audio==null)
            {
                common.AddRange(["-map","0:a:0","-c:a",p.Codec]);
                if(p.Codec!="copy")
                {
                    if(o.Rate>0 && p.Codec!="libopus")common.AddRange(["-ar",o.Rate.ToString()]);
                    if(o.Channels>0)common.AddRange(["-ac",o.Channels.ToString()]);
                    if(o.Format is "mp3" or "aac" or "m4a" or "ogg" or "opus" or "wma")
                        common.AddRange(["-b:a",(o.Format is "wma" or "ogg"?Math.Min(192,o.Bitrate):o.Bitrate)+"k"]);
                }
                if(o.Format is "mp3" or "flac" or "alac" or "m4a")
                    common.AddRange(["-map","0:v:disp:attached_pic?","-c:v","copy","-disposition:v","attached_pic"]);
            }
            else
            {
                common.AddRange(["-map","0:V:0"]);
                if(p.Audio!=""&&!o.Mute)common.AddRange(["-map","0:a:0?","-c:a",p.Audio]);
                if(p.Extension=="mkv")common.AddRange(["-map","0:s?","-c:s","copy","-map_chapters","0"]);
                if(p.Codec=="gif")
                {
                    int height=Math.Min(720,o.Resolution==0?480:o.Resolution);
                    common.AddRange(["-t",o.Seconds.ToString(),"-vf",$"fps={Math.Min(30,o.Fps==0?15:o.Fps)},scale=w='min(iw,{height*2})':h='min(ih,{height})':force_original_aspect_ratio=decrease:flags=lanczos,split[a][b];[a]palettegen=stats_mode=single[pal];[b][pal]paletteuse=new=1","-loop","0"]);
                }
                else if(p.Codec=="png")common.AddRange(["-frames:v","1","-update","1"]);
                else if(p.Codec!="copy")
                {
                    var height=o.Resolution==0?"ih":$"min(ih,{o.Resolution})";
                    common.AddRange(["-vf",$"scale=iw:'{height}':force_original_aspect_ratio=decrease:force_divisible_by=2,format=yuv420p"]);
                    if(o.Fps>0)common.AddRange(["-r",o.Fps.ToString()]);
                }
            }
            Status="";
            async Task<(bool Ok,string Error)> Encode(string codec)
            {
                token.ThrowIfCancellationRequested();
                var args=new List<string>(common);
                if(p.Audio!=null)args.AddRange(["-c:v",codec]);
                var q=o.Crf.ToString();
                switch(codec)
                {
                    case "libx264":args.AddRange(["-crf",q,"-preset","fast"]);break;
                    case "libx265":args.AddRange(["-crf",q,"-preset","fast","-x265-params","pools=2","-tag:v","hvc1"]);break;
                    case "libsvtav1":args.AddRange(["-crf",q,"-preset","9","-svtav1-params","lp=2"]);break;
                    case "libvpx-vp9":args.AddRange(["-crf",q,"-b:v","0","-cpu-used","4"]);break;
                    case "h264_nvenc":args.AddRange(["-cq",q,"-b:v","0"]);break;
                    case "h264_qsv":args.AddRange(["-global_quality",q]);break;
                    case "h264_amf":args.AddRange(["-rc","cqp","-qp_i",q,"-qp_p",q]);break;
                }
                args.AddRange(["-threads","2",temp]);
                return await RunFfmpegBelowNormalAsync(exe,[..args],TimeSpan.FromHours(12),token,line=>{
                    if(line.StartsWith("out_time=")&&TimeSpan.TryParse(line.AsSpan(9),CultureInfo.InvariantCulture,out var time))
                        Status=global::IRSnap.InterfaceLanguage.Text("已编码 ", "Encoded ")+time.ToString(@"hh\:mm\:ss");
                });
            }
            string? hardwareEncoder = null;
            bool tryHardware = o.Hardware && p.Codec == "libx264";
            if (tryHardware)
            {
                foreach(var candidate in new[]{"h264_nvenc","h264_qsv","h264_amf"}.Where(encoders.Contains))
                    if ((await Encode(candidate)).Ok) { hardwareEncoder = candidate; break; }
            }
            if (hardwareEncoder == null)
            {
                var (ok,error)=await Encode(p.Codec);
                if(!ok)throw new InvalidDataException(error.Contains("matches no streams")?
                    global::IRSnap.InterfaceLanguage.Text("缺少所需音轨或画面", "Required stream missing"):p.Codec=="copy"?global::IRSnap.InterfaceLanguage.Text("流与封装不兼容，请选择重新编码", "Incompatible container. Choose re-encoding."):global::IRSnap.InterfaceLanguage.Text("编码失败，请检查源文件、编码器、参数或剩余空间", "Encoding failed. Check source, encoder, settings and space."));
            }
            Status=global::IRSnap.InterfaceLanguage.Text("正在校验", "Verifying");
            var check=await RunFfmpegBelowNormalAsync(exe,["-nostdin","-v","error","-xerror","-threads","2","-protocol_whitelist","file",
                "-i",temp,"-map",p.Audio==null?"0:a:0":"0:V:0","-t","1","-abort_on","empty_output","-f","null","-"],TimeSpan.FromSeconds(45),token);
            if(!check.Ok)throw new IOException(global::IRSnap.InterfaceLanguage.Text("输出无法解码，已取消保存", "Output cannot be decoded. Save canceled."));
            var note = hardwareEncoder ?? (tryHardware
                ? global::IRSnap.InterfaceLanguage.Text("已回退软件编码", "Using software encoding")
                : null);
            return Commit(path,folder,temp,p.Extension,before,token,note);
        }
        finally {Status="";if(File.Exists(temp))File.Delete(temp);}
    }
}
