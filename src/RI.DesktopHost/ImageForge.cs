using System.IO;
using System.Diagnostics;
using System.Text.Json;
using System.Windows.Media.Imaging;
using RI.Infrastructure.Data;
using SkiaSharp;

namespace RI.DesktopHost;

internal sealed partial class ImageForge
{
    private string? output;
    private CancellationTokenSource? pending;
    internal Func<string?>? FolderPicker {get;set;}
    internal string? Pick(MainWindow owner)
    {
        var dialog=new Microsoft.Win32.OpenFolderDialog { Title=global::IRSnap.InterfaceLanguage.Text("选择副本导出目录", "Choose export folder") };
        var selected=FolderPicker!=null?FolderPicker():(dialog.ShowDialog(owner)==true?dialog.FolderName:null);
        if(selected!=null)SelectDirectory(selected);
        return output;
    }
    internal void SelectDirectory(string path)
    {
        if(!Directory.Exists(path))throw new IOException(global::IRSnap.InterfaceLanguage.Text("目录不存在", "Folder missing"));
        output=Path.GetFullPath(path);
    }
    private readonly Dictionary<long,string> results=new();
    internal bool Open(JsonElement args)
    {
        var directory=args.ValueKind==JsonValueKind.Object && args.TryGetProperty("id",out var id)
            ? results.GetValueOrDefault(id.GetInt64()) : output??lastFolder;
        if(directory==null||!Directory.Exists(directory))return false;
        Process.Start(new ProcessStartInfo(directory){UseShellExecute=true,Verb="open"});
        return true;
    }
    internal bool Cancel(){pending?.Cancel();return true;}
    internal async Task<object> Run(JsonElement args)
    {
        if(pending!=null)throw new InvalidOperationException(global::IRSnap.InterfaceLanguage.Text("上一项仍在处理", "Previous item still running"));
        var id=args.GetProperty("id").GetInt64();
        var edge=args.GetProperty("edge").GetInt32();
        var quality=args.GetProperty("quality").GetInt32();
        var sample=args.GetProperty("sample").GetBoolean();
        var compress=args.GetProperty("compress").GetBoolean();
        var folder=output;
        if(quality is <1 or >100 || edge is <0 or >32768 || (!sample&&folder==null&&!args.TryGetProperty("format",out _)))
            throw new ArgumentException(global::IRSnap.InterfaceLanguage.Text("请检查质量、尺寸和导出目录", "Check quality, dimensions and output folder"));
        using var job=new CancellationTokenSource();
        pending=job;
        try
        {
            var path=id<0?local.GetValueOrDefault(id):null;
            var options=JsonSerializer.Deserialize<Options>(args,new JsonSerializerOptions {PropertyNameCaseInsensitive=true})!;
            var result=await Task.Run(async ()=>{
                path??=id>0?new LibraryRepository().GetImageById(id,true)?.Path:null;
                if(path==null||!File.Exists(path))throw new IOException(global::IRSnap.InterfaceLanguage.Text("源文件已失效", "Source unavailable"));
                folder??=Path.GetDirectoryName(path);
                var ext=Path.GetExtension(path).ToLowerInvariant();
                if(!Allowed.Contains(ext))throw new InvalidDataException(global::IRSnap.InterfaceLanguage.Text("不支持的文件类型", "Unsupported file type"));
                var image=Images.Contains(ext);
                if(!sample && image && options.Same && !compress && options.Format==Normalize(ext)
                    && edge==0 && options.Percent==100 && options.Width==0 && options.Height==0)
                    return (object)new {before=new FileInfo(path).Length,after=0,skip=global::IRSnap.InterfaceLanguage.Text("同格式原尺寸，避免重复编码", "Skipped unchanged format and dimensions")};
                if(image && options.Format is "jpg" or "png" or "webp" or "bmp" or "tiff" or "ico")
                    return ConvertItem(path,edge,quality,sample,compress,folder,job.Token,options);
                if(sample||folder==null)throw new InvalidDataException(global::IRSnap.InterfaceLanguage.Text("试算仅支持静态图片", "Estimate available for still images only"));
                return await ConvertMedia(path,folder,options,job.Token);
            });
            if(!sample && folder!=null && JsonSerializer.SerializeToElement(result).TryGetProperty("name",out _))
                results[id]=lastFolder=folder;
            return result;
        }
        finally {pending=null;Status="";}
    }

    private static void CheckSize(int w,int h)
    {
        if(w<=0||h<=0||w>32768||h>32768||(long)w*h>32000000)
            throw new InvalidDataException(global::IRSnap.InterfaceLanguage.Text("尺寸异常或超过 3200 万像素安全上限", "Invalid size or over 32 MP"));
    }
    private static SKBitmap DecodeInput(Stream stream,string ext,out int origin)
    {
        try{return Load(stream,ext,out origin);}
        catch(Exception ex) when((ext is ".heic" or ".heif") && ex is not InvalidDataException)
        {throw new InvalidDataException(global::IRSnap.InterfaceLanguage.Text("HEIC 无法读取，请检查 Windows HEIF 图像扩展、HEVC 支持或文件完整性", "Can’t read HEIC. Check HEIF and HEVC support or file integrity."));}
    }
    private static SKBitmap Load(Stream stream,string ext,out int origin)
    {
        origin=1;
        if(ext is ".heic" or ".heif" or ".tif" or ".tiff" or ".avif" or ".ico")
        {
            BitmapDecoder decoder;
            try {decoder=BitmapDecoder.Create(stream,BitmapCreateOptions.PreservePixelFormat,BitmapCacheOption.OnDemand);}
            catch(Exception ex) when(ex is NotSupportedException or FileFormatException or System.Runtime.InteropServices.COMException)
            {throw new InvalidDataException(global::IRSnap.InterfaceLanguage.Text("无法解码，请检查 Windows 图像扩展或文件完整性", "Decode failed. Check Windows extensions and file integrity."));}
            if(decoder.Frames.Count!=1 && ext!=".ico")throw new InvalidDataException(global::IRSnap.InterfaceLanguage.Text("多帧图片，已跳过", "Skipped multi-frame image"));
            var frame=decoder.Frames.MaxBy(f=>(long)f.PixelWidth*f.PixelHeight)!;
            CheckSize(frame.PixelWidth,frame.PixelHeight);
            if(ext!=".ico" && frame.Metadata is BitmapMetadata meta && meta.GetQuery("/app1/ifd/{ushort=274}") is ushort o)origin=o;
            var pixels=new FormatConvertedBitmap(frame,System.Windows.Media.PixelFormats.Bgra32,null,0);
            var bitmap=new SKBitmap(frame.PixelWidth,frame.PixelHeight,SKColorType.Bgra8888,SKAlphaType.Unpremul);
            try { pixels.CopyPixels(System.Windows.Int32Rect.Empty,bitmap.GetPixels(),bitmap.ByteCount,bitmap.RowBytes);return bitmap; }
            catch{bitmap.Dispose();throw;}
        }
        ImageFrameGuard.CheckStillHeader(stream);
        stream.Position=0;
        using var codec=SKCodec.Create(stream)??throw new InvalidDataException(global::IRSnap.InterfaceLanguage.Text("文件损坏或无法解码", "Damaged or undecodable file"));
        if(codec.EncodedFormat is not (SKEncodedImageFormat.Jpeg or SKEncodedImageFormat.Png or SKEncodedImageFormat.Webp or SKEncodedImageFormat.Bmp)
            || codec.FrameCount>1)throw new InvalidDataException(global::IRSnap.InterfaceLanguage.Text("动图、多帧或不支持的格式", "Animated, multi-frame or unsupported file"));
        CheckSize(codec.Info.Width,codec.Info.Height);
        origin=(int)codec.EncodedOrigin;
        var image=new SKBitmap(codec.Info.Width,codec.Info.Height,SKColorType.Bgra8888,SKAlphaType.Premul);
        if(codec.GetPixels(image.Info,image.GetPixels())==SKCodecResult.Success)return image;
        image.Dispose();
        throw new InvalidDataException(global::IRSnap.InterfaceLanguage.Text("图像数据不完整", "Incomplete image data"));
    }
    private static SKBitmap Render(SKBitmap src,int edge,int orientation,Options? o=null)
    {
        var swap=orientation is >=5 and <=8;
        int w=swap?src.Height:src.Width,h=swap?src.Width:src.Height;
        double dw=w,dh=h;
        if(o!=null)
        {
            if(o.Width is <0 or >32768 || o.Height is <0 or >32768 || o.Percent is <1 or >800)
                throw new InvalidDataException(global::IRSnap.InterfaceLanguage.Text("尺寸无效，缩放范围 1–800%", "Scale must be 1–800%"));
            if(o.Lock && (o.Width>0 || o.Height>0))
            {
                double factor=Math.Min(o.Width>0?(double)o.Width/w:double.MaxValue,o.Height>0?(double)o.Height/h:double.MaxValue);
                dw*=factor;dh*=factor;
            }
            else {dw=o.Width>0?o.Width:w*o.Percent/100d;dh=o.Height>0?o.Height:h*o.Percent/100d;}
            if(o.Format=="ico")edge=edge==0?256:Math.Min(256,edge);
        }
        var ratio=edge==0?1:Math.Min(1d,edge/Math.Max(dw,dh));
        int width=Math.Max(1,(int)Math.Round(dw*ratio)),height=Math.Max(1,(int)Math.Round(dh*ratio));
        CheckSize(width,height);
        var dst=new SKBitmap(width,height,SKColorType.Bgra8888,SKAlphaType.Premul);
        using var canvas=new SKCanvas(dst);
        canvas.Clear(o==null||o.Format is "jpg" or "bmp" ? o?.Black==true?SKColors.Black:SKColors.White : SKColors.Transparent);
        canvas.Translate(dst.Width/2f,dst.Height/2f);
        canvas.Scale((float)dst.Width/w,(float)dst.Height/h);
        if(orientation is 2 or 4 or 5 or 7)canvas.Scale(-1,1);
        canvas.RotateDegrees(orientation switch {3 or 4=>180,5 or 6=>90,7 or 8=>-90,_=>0});
        using var image=SKImage.FromBitmap(src);
        canvas.DrawImage(image,-src.Width/2f,-src.Height/2f,width==w&&height==h?new SKSamplingOptions(SKFilterMode.Nearest):new SKSamplingOptions(SKCubicResampler.Mitchell));
        return dst;
    }
    private static string Preview(SKBitmap image,int orientation)
    {
        using var small=Render(image,640,orientation);
        using var data=small.Encode(SKEncodedImageFormat.Jpeg,96);
        return "data:image/jpeg;base64,"+Convert.ToBase64String(data.ToArray());
    }

    private static object ConvertItem(string path,int edge,int quality,bool sample,bool compress,string? folder,CancellationToken token,Options options)
    {
        var ext=Path.GetExtension(path).ToLowerInvariant();
        using var file=File.Open(path,FileMode.Open,FileAccess.Read,FileShare.Read);
        long before=file.Length;
        if(before<8)throw new InvalidDataException(global::IRSnap.InterfaceLanguage.Text("图片过短或已损坏", "Incomplete or damaged image"));
        if(before>128*1024*1024)throw new InvalidDataException(global::IRSnap.InterfaceLanguage.Text("超过 128 MiB 安全上限", "Exceeds 128 MiB limit"));
        using var src=DecodeInput(file,ext,out int origin);
        token.ThrowIfCancellationRequested();
        using var result=Render(src,edge,origin,options);
        var format=options.Format;
        using var buffer=new MemoryStream();
        if(format is "tiff" or "bmp")
        {
            BitmapEncoder encoder=format=="bmp"?new BmpBitmapEncoder():new TiffBitmapEncoder();
            var pixels=System.Windows.Media.Imaging.BitmapSource.Create(result.Width,result.Height,96,96,
                System.Windows.Media.PixelFormats.Pbgra32,null,result.GetPixels(),result.ByteCount,result.RowBytes);
            encoder.Frames.Add(BitmapFrame.Create(pixels));
            encoder.Save(buffer);
        }
        else
        {
            using var data=result.Encode(format switch {"jpg"=>SKEncodedImageFormat.Jpeg,"webp"=>SKEncodedImageFormat.Webp,
                _=>SKEncodedImageFormat.Png},quality)??throw new IOException(global::IRSnap.InterfaceLanguage.Text("图片编码失败", "Image encoding failed"));
            if(format=="ico")
            {
                using var header=new BinaryWriter(buffer,System.Text.Encoding.UTF8,true);
                header.Write(new byte[]{0,0,1,0,1,0,(byte)result.Width,(byte)result.Height,0,0,1,0,32,0});
                header.Write((int)data.Size);header.Write(22);
            }
            data.SaveTo(buffer);
        }
        token.ThrowIfCancellationRequested();
        long after=buffer.Length;
        buffer.Position=0;
        using(var decoded=DecodeInput(buffer,"."+format,out _))
        {
            if(decoded.Width!=result.Width||decoded.Height!=result.Height)throw new IOException(global::IRSnap.InterfaceLanguage.Text("输出尺寸校验失败", "Output dimensions failed validation"));
            if(sample)return new {before,after,result.Width,result.Height,left=Preview(src,origin),right=Preview(decoded,1)};
        }
        if(compress&&after>=before)return new {before,after,skip=global::IRSnap.InterfaceLanguage.Text("未变小，未写入", "Skipped larger output")};
        var temp=Path.Combine(folder!,Guid.NewGuid().ToString("N")+".tmp");
        bool created=false;
        try
        {
            using(var stream=new FileStream(temp,FileMode.CreateNew,FileAccess.Write,FileShare.None))
            {
                created=true;
                stream.Write(buffer.GetBuffer(),0,(int)after);
                stream.Flush(true);
            }
            return Commit(path,folder!,temp,format,before,token);
        }
        finally {if(created&&File.Exists(temp))File.Delete(temp);}
    }

    private static object Commit(string path,string folder,string temp,string format,long before,CancellationToken token,string? note=null)
    {
        var stem=Path.GetFileNameWithoutExtension(path);
        if(string.IsNullOrWhiteSpace(stem)||stem.Length>230)throw new IOException(global::IRSnap.InterfaceLanguage.Text("文件名无效或过长", "Invalid or long file name"));
        long after=new FileInfo(temp).Length;
        if(after==0)throw new IOException(global::IRSnap.InterfaceLanguage.Text("输出为空", "Empty output"));
        for(int i=0;i<10000;i++)
        {
            token.ThrowIfCancellationRequested();
            var name=stem+(i==0?"":$" ({i})")+"."+format;
            var target=Path.Combine(folder,name);
            try {File.Move(temp,target,false);return new {before,after,name,note};}
            catch(IOException) when(File.Exists(target)||Directory.Exists(target)){}
        }
        throw new IOException(global::IRSnap.InterfaceLanguage.Text("同名副本过多", "Too many duplicate names"));
    }
}
