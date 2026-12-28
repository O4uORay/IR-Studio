using System.IO;
using System.Text.Json;
using System.Windows.Media.Imaging;
using System.Windows;
using RI.Infrastructure.Data;
using static IRSnap.InterfaceLanguage;

namespace RI.DesktopHost;
public sealed partial class DesktopBridge
{
    private static object ViewerMetadata(string path)
    {
        if(!AcceptLocal(path))throw new FileNotFoundException();
        var f=new FileInfo(path);
        var info=new Dictionary<string,string>{{"modified",f.LastWriteTime.ToString("yyyy-MM-dd  HH:mm:ss")}};
        if(ExternalKind(path)!="image")return info;
        try{
            using var stream=File.Open(path,FileMode.Open,FileAccess.Read,FileShare.ReadWrite|FileShare.Delete);
            var decoder=BitmapDecoder.Create(stream,BitmapCreateOptions.DelayCreation|BitmapCreateOptions.IgnoreColorProfile,BitmapCacheOption.None);
            var frame=decoder.Frames[0];
            info["dimensions"]=$"{frame.PixelWidth:N0} × {frame.PixelHeight:N0} px";
            info["dpi"]=$"{frame.DpiX:0.#} × {frame.DpiY:0.#}";
            if(frame.Metadata is BitmapMetadata meta){
                if(meta.CameraModel is {Length:>0} camera)info["camera"]=camera;
                if(meta.DateTaken is {Length:>0} date)info["shot"]=date;
                if(meta.GetQuery("/app1/ifd/{ushort=274}") is ushort orientation)info["orientation"]=orientation.ToString();
                if(meta.GetQuery("/app1/ifd/exif/{ushort=33434}") is ulong exposure&&(exposure>>32)>0)
                    info["exposure"]=$"{(uint)exposure}/{exposure>>32} s";
            }
            if(frame.ColorContexts?.Count>0)info["profile"]=Text("内嵌 ICC","Embedded ICC");
        }catch(Exception e)when(e is IOException or NotSupportedException or ArgumentException or System.Runtime.InteropServices.COMException or InvalidOperationException or FormatException){ }
        return info;
    }
    internal async Task<object?> SaveViewedImage(Window owner,JsonElement args){
        var ext=RequiredString(args,"format");
        if(ext is not ("png" or "jpg" or "webp"))throw new InvalidDataException();
        var data=RequiredString(args,"bytes");
        if(data.Length>90_000_000)throw new InvalidDataException(Text("导出超过 64 MiB","Export exceeds 64 MiB"));
        string target;
        if(App.TestRunUsesIsolatedData&&args.TryGetProperty("testName",out var test)){
            var name=test.GetString()??"";
            if(name.Length<1||name!=Path.GetFileName(name)||name.IndexOfAny(Path.GetInvalidFileNameChars())>=0||
                !name.EndsWith("."+ext,StringComparison.OrdinalIgnoreCase))throw new InvalidDataException();
            var dir=DatabaseFactory.DataDirectory;
            target=TestWorkspacePaths.ValidatePath(dir,Path.Combine(dir,name));
        }else{
            var stem=Path.GetFileNameWithoutExtension(RequiredString(args,"name"));
            var picker=new Microsoft.Win32.SaveFileDialog{Title=Text("导出新图片","Export a new image"),
                FileName=stem+" - IR."+ext,DefaultExt="."+ext,Filter=ext.ToUpperInvariant()+"|*."+ext,AddExtension=true,OverwritePrompt=false};
            if(picker.ShowDialog(owner)!=true)return null;
            target=picker.FileName;
        }
        if(!target.EndsWith("."+ext,StringComparison.OrdinalIgnoreCase)||File.Exists(target))
            throw new IOException(Text("请使用对应扩展名和新文件名，原图未修改","Choose a new name and matching extension. Original preserved."));
        await Task.Run(()=>{
            var bytes=Convert.FromBase64String(data);
            var valid=bytes.Length is >20 and <=67108864&&(ext switch{
                "png"=>bytes.AsSpan().StartsWith(new byte[]{137,80,78,71,13,10,26,10}),
                "jpg"=>bytes[0]==255&&bytes[1]==216&&bytes[2]==255,
                _=>bytes.AsSpan().StartsWith("RIFF"u8)&&bytes.AsSpan(8).StartsWith("WEBP"u8)
            });
            if(!valid)throw new InvalidDataException(Text("图片编码无效或过大","Invalid or oversized image"));
            var temp=target+"."+Guid.NewGuid().ToString("N")+".tmp";
            try{
                using(var output=new FileStream(temp,FileMode.CreateNew,FileAccess.Write,FileShare.None))output.Write(bytes);
                File.Move(temp,target,false);
            }finally{if(File.Exists(temp))File.Delete(temp);}
        });
        return new{path=target};
    }
    internal async Task<object> SendImageToCut(JsonElement args){
        var path=RequiredString(args,"path");
        if(!AcceptLocal(path)||ExternalKind(path)!="image")throw new FileNotFoundException();
        var placement=String(args,"placement")??"append";
        if(placement is not ("new" or "append" or "cursor" or "overlay" or "replace"))throw new ArgumentException();
        if(args.TryGetProperty("base64",out var pixels)&&pixels.ValueKind==JsonValueKind.String){
            var dir=Path.Combine(DatabaseFactory.DataDirectory,"CreativeFrames");
            Directory.CreateDirectory(dir);
            var destination=Path.Combine(dir,"IR-"+Guid.NewGuid().ToString("N")+".png");
            path=await Task.Run(()=>ImageEditorStorage.WriteNewPng(destination,pixels.GetString()!));
        }
        return await _window.OpenCutWindow(JsonSerializer.SerializeToElement(new{paths=new[]{path},placement,place=true,seconds=0}));
    }
}
