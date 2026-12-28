using System.IO;
using System.Windows;
using System.Windows.Media;
using System.Windows.Media.Imaging;
using Microsoft.Win32;
using RI.Infrastructure.Data;
namespace RI.DesktopHost;

// Only user-selected local packs. The browser receives opaque category + leaf names.
internal static class ArtBrushLibrary
{
    static readonly string[] Kinds = ["brshape","blotmap","brushtex","papertex","bristle","scatter"];
    static string FileName => Path.Combine(DatabaseFactory.DataDirectory,"private-brush-folder.txt");
    static readonly object Gate=new();
    static string Check(string path)
    {
        if(!Path.IsPathFullyQualified(path) || path.StartsWith(@"\\") || path[1]!=':' || path[2]!='\\' ||
          path.Split('\\','/').Contains("_archive",StringComparer.OrdinalIgnoreCase))throw new IOException(global::IRSnap.InterfaceLanguage.Text("请选择本机笔刷文件夹", "Choose a local brush folder"));
        var dir=new DirectoryInfo(path);
        for(var p=dir;p!=null;p=p.Parent)
            if(!p.Exists||p.Attributes.HasFlag(FileAttributes.ReparsePoint))throw new IOException(global::IRSnap.InterfaceLanguage.Text("笔刷目录不可用，请重新关联", "Relink the brush folder"));
        return dir.FullName;
    }
    static string Root()
    {
        var f=new FileInfo(FileName);
        if(!Plain(f)||f.Length>4096)throw new IOException(global::IRSnap.InterfaceLanguage.Text("笔刷目录配置无效", "Invalid brush folder"));
        return Check(File.ReadAllText(FileName));
    }
    static bool Plain(FileInfo f)=>f.Exists&&!f.Attributes.HasFlag(FileAttributes.ReparsePoint);
    public static bool Choose(Window owner)
    {
        var dlg=new OpenFolderDialog{Title=global::IRSnap.InterfaceLanguage.Text("选择包含 brshape 或 brushtex 等子目录的本地笔刷文件夹", "Choose a folder containing brshape or brushtex")};
        if(dlg.ShowDialog(owner)!=true)return false;
        var root=Check(dlg.FolderName);
        if(!Kinds.Any(k=>Directory.Exists(Path.Combine(root,k))))throw new IOException(global::IRSnap.InterfaceLanguage.Text("未发现可用的笔刷子目录", "No brush folders found"));
        if(File.Exists(FileName)&&!Plain(new FileInfo(FileName)))throw new IOException(global::IRSnap.InterfaceLanguage.Text("配置路径异常", "Invalid path"));
        var temp=FileName+Guid.NewGuid().ToString("N");
        try{File.WriteAllText(temp,root);File.Move(temp,FileName,true);}finally{if(File.Exists(temp))File.Delete(temp);}
        return true;
    }
    public static object List()
    {
        if(!File.Exists(FileName))return Array.Empty<string>();
        string root=Root();
        var keys=new List<string>();
        foreach(var k in Kinds){
            string dir=Path.Combine(root,k);
            if(!Directory.Exists(dir))continue;
            foreach(var f in new DirectoryInfo(Check(dir)).EnumerateFiles("*.bmp").Take(2048))
                if(Plain(f)&&f.Length is > 54 and <= 33554432 && f.Extension.Equals(".bmp",StringComparison.OrdinalIgnoreCase))
                    keys.Add(k+"/"+f.Name);
        }
        return keys.OrderBy(k=>k).ToArray();
    }
    public static object Mask(string key)
    {
        var a=key.Split('/');
        if(a.Length!=2||!Kinds.Take(4).Contains(a[0])||a[1].IndexOfAny(Path.GetInvalidFileNameChars())>=0||
            !a[1].EndsWith(".bmp",StringComparison.OrdinalIgnoreCase))throw new IOException(global::IRSnap.InterfaceLanguage.Text("笔刷资源类型无效", "Invalid brush type"));
        lock(Gate){
            string path=Path.Combine(Check(Path.Combine(Root(),a[0])),a[1]);
            var file=new FileInfo(path);
            if(!Plain(file)||file.Length>33554432)throw new IOException(global::IRSnap.InterfaceLanguage.Text("资源已移动或过大，请重新关联", "Resource moved or too large. Relink it."));
            using var stream=file.OpenRead();
            using var reader=new BinaryReader(stream);
            if(reader.ReadUInt16()!=0x4d42)throw new IOException(global::IRSnap.InterfaceLanguage.Text("无效 BMP", "Invalid BMP"));
            stream.Position=14;
            int header=reader.ReadInt32(),w=reader.ReadInt32(),h=Math.Abs(reader.ReadInt32());
            if(header<40||w<1||h<1||w>4096||h>4096||w*(long)h>8388608||reader.ReadUInt16()!=1||
               reader.ReadUInt16()!=8||reader.ReadUInt32()!=0)throw new IOException(global::IRSnap.InterfaceLanguage.Text("仅支持有限尺寸的 8 位未压缩 BMP", "Use a small uncompressed 8-bit BMP"));
            stream.Position=0;
            var src=new BmpBitmapDecoder(stream,BitmapCreateOptions.PreservePixelFormat,BitmapCacheOption.OnLoad).Frames[0];
            if(src.PixelWidth!=w||src.PixelHeight!=h)throw new IOException(global::IRSnap.InterfaceLanguage.Text("资源尺寸异常", "Invalid resource size"));
            var gray=new FormatConvertedBitmap(src,PixelFormats.Gray8,null,0);
            var data=new byte[w*h];gray.CopyPixels(data,w,0);
            const int dim=64;
            byte[] mask=new byte[dim*dim];
            bool tip=a[0]=="brshape";
            bool white=(data[0]+data[w-1]+data[^w]+data[^1])>=510;
            for(int y=0;y<dim;y++)for(int x=0;x<dim;x++){
                long value=0;int count=0;
                for(int j=y*h/dim;j<Math.Max(y*h/dim+1,(y+1)*h/dim);j++)
                  for(int i=x*w/dim;i<Math.Max(x*w/dim+1,(x+1)*w/dim);i++){value+=data[j*w+i];count++;}
                int v=(int)(value/count);
                mask[y*dim+x]=(byte)(tip&&white?255-v:v);
            }
            // Only accept a bounded spacing hint, never interpret a complete external preset.
            int spacing=20;
            var ini=new FileInfo(Path.ChangeExtension(path,"ini"));
            if(tip&&Plain(ini)&&ini.Length<32768)
                foreach(string line in File.ReadLines(ini.FullName)){
                    var pair=line.Split('=');
                    if(pair.Length==2&&pair[0].Trim()=="Spacing"&&int.TryParse(pair[1].Trim(),out int n))
                        spacing=Math.Clamp(n,6,65);
                }
            return new {key,mask=Convert.ToBase64String(mask),spacing};
        }
    }
}
