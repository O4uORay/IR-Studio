using System.Buffers.Binary;
using System.IO;
using System.Security.Cryptography;
using System.Text.Json;
using System.Windows;
using System.Windows.Media;
using System.Windows.Media.Imaging;
using RI.Infrastructure.Data;
using Path=System.IO.Path;

namespace RI.DesktopHost;

// Only bounded, re-encoded PNG pixels cross this boundary. Never follow a path in a preset.
internal sealed record WidgetDecor
{
    public string? Image {get;init;}
    public string? Sticker {get;init;}
    public string? FontFamily {get;init;}
    public int FontWeight {get;init;}=400;
    public string? Paper {get;init;}
    public string? Ink {get;init;}
    public string? Accent {get;init;}
    public string? Line {get;init;}
    public int Stroke {get;init;}=1;
    public int Lift {get;init;}=22;
    public int Zoom {get;init;}=100;
    public int X {get;init;}=50;
    public int Y {get;init;}=50;
    public int Blur {get;init;}
    public int Wash {get;init;}=42;
    public int Veil {get;init;}
    public int Size {get;init;}=48;
    public int Left {get;init;}=86;
    public int Top {get;init;}=82;
    public int Rotation {get;init;}
    public int Alpha {get;init;}=86;
    public bool Front {get;init;}
    public bool Compact {get;init;}
}
internal static class WidgetArt
{
    private const string Png="data:image/png;base64,";
    private static string DirectoryPath=>Path.Combine(DatabaseFactory.DataDirectory,"WidgetArt");
    private static string FilePath(string id){
        if(id.Length!=64||!id.All(Uri.IsHexDigit))throw new InvalidDataException();
        return Path.Combine(DirectoryPath,id+".png");
    }
    private static void Check(byte[] bytes){
        if(bytes.Length<33||bytes.Length>4_000_000||!bytes.AsSpan(0,8).SequenceEqual(new byte[]{137,80,78,71,13,10,26,10})||
           BinaryPrimitives.ReadUInt32BigEndian(bytes.AsSpan(16)) is 0 or >960||
           BinaryPrimitives.ReadUInt32BigEndian(bytes.AsSpan(20)) is 0 or >960)throw new InvalidDataException();
    }
    internal static string Store(string data){
        if(data.Length>5_500_000||!data.StartsWith(Png,StringComparison.Ordinal))throw new InvalidDataException();
        var bytes=Convert.FromBase64String(data[Png.Length..]);Check(bytes);
        var id=Convert.ToHexString(SHA256.HashData(bytes));
        Directory.CreateDirectory(DirectoryPath);
        var path=FilePath(id);
        if(!File.Exists(path)){
            var tmp=path+"."+Guid.NewGuid().ToString("N");
            File.WriteAllBytes(tmp,bytes);File.Move(tmp,path);
        }
        return id;
    }
    private static byte[] Load(string id){
        var file=new FileInfo(FilePath(id));
        if(!file.Exists||file.Length>4_000_000||file.Attributes.HasFlag(FileAttributes.ReparsePoint))throw new InvalidDataException();
        var bytes=File.ReadAllBytes(file.FullName);Check(bytes);
        if(!string.Equals(Convert.ToHexString(SHA256.HashData(bytes)),id,StringComparison.OrdinalIgnoreCase))throw new InvalidDataException();
        return bytes;
    }
    internal static string Read(string id)=>Png+Convert.ToBase64String(Load(id));
    private static readonly Dictionary<string,WeakReference<BitmapSource>> cache=new();
    internal static BitmapSource? Decode(string? id,int blur){
        if(string.IsNullOrEmpty(id))return null;
        var key=id+":"+blur;
        if(cache.TryGetValue(key,out var saved)&&saved.TryGetTarget(out var cached))return cached;
        try{
            using var stream=new MemoryStream(Load(id));
            var image=new BitmapImage();
            image.BeginInit();image.CacheOption=BitmapCacheOption.OnLoad;image.StreamSource=stream;
            image.EndInit();image.Freeze();
            BitmapSource source=image;
            if(blur>0){
                var box=new System.Windows.Controls.Image{Source=image,Effect=new System.Windows.Media.Effects.BlurEffect{Radius=Math.Min(32,blur*2)}};
                var rect=new Rect(0,0,image.PixelWidth,image.PixelHeight);
                box.Measure(rect.Size);box.Arrange(rect);
                var result=new RenderTargetBitmap(image.PixelWidth,image.PixelHeight,96,96,PixelFormats.Pbgra32);
                result.Render(box);result.Freeze();source=result;
            }
            if(cache.Count>=24)cache.Clear();
            cache[key]=new(source);return source;
        }catch(Exception){return null;}
    }
    internal static bool Export(Window owner,JsonElement preset){
        var text=preset.GetRawText();
        if(text.Length>8_000_000||preset.GetProperty("format").GetString()!="ir.widget.v1")throw new InvalidDataException();
        if(App.TestRunUsesIsolatedData)return true;
        var dialog=new Microsoft.Win32.SaveFileDialog{Filter="IR Studio (*.irskin)|*.irskin",DefaultExt=".irskin",
            FileName="IR-Studio.irskin",AddExtension=true,OverwritePrompt=true};
        if(dialog.ShowDialog(owner)!=true)return false;
        if(!dialog.FileName.EndsWith(".irskin",StringComparison.OrdinalIgnoreCase))throw new InvalidDataException();
        File.WriteAllText(dialog.FileName,text);return true;
    }
}
