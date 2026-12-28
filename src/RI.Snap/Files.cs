using System.Drawing.Imaging;
using System.Security.Cryptography;
namespace IRSnap;
internal static class Files
{
    internal static Bitmap Open(string path)
    {
        using var stream=File.OpenRead(path);
        using var image=Image.FromStream(stream);
        if((long)image.Width*image.Height>120000000)throw new IOException(global::IRSnap.InterfaceLanguage.Text("图片太大", "Image too large"));
        return new Bitmap(image);
    }
    public static void SaveAs(Form form,Bitmap bitmap)
    {
        using var d=new SaveFileDialog{Filter=global::IRSnap.InterfaceLanguage.Text("PNG 图片|*.png", "PNG|*.png"),FileName=Name(),InitialDirectory=Options.Current.Folder,OverwritePrompt=true};
        if(d.ShowDialog(form)!=DialogResult.OK)throw new OperationCanceledException();
        Save(d.FileName,bitmap,true);
    }
    static string Name()=>$"IR-{DateTime.Now:yyyyMMdd-HHmmss-fff}-{Guid.NewGuid().ToString("N")[..6]}.png";
    internal static string Export(Bitmap bitmap,string folder)
    {
        Directory.CreateDirectory(folder);
        var path=Path.Combine(folder,Name());Save(path,bitmap,false);return path;
    }
    static void Save(string path,Bitmap b,bool replace)
    {
        var temp=path+"."+Guid.NewGuid().ToString("N")+".tmp";
        try
        {
            using(var output=new FileStream(temp,FileMode.CreateNew,FileAccess.Write))b.Save(output,ImageFormat.Png);
            File.Move(temp,path,replace);
        }
        finally{File.Delete(temp);}
    }
    static readonly object gate=new();
    static string HistoryDir=>Path.Combine(Options.Root,"History");
    static bool ValidDir()=>Directory.Exists(HistoryDir) && (File.GetAttributes(HistoryDir)&FileAttributes.ReparsePoint)==0;
    internal static IEnumerable<FileInfo> Items()=>ValidDir()?new DirectoryInfo(HistoryDir).EnumerateFiles("*.png")
        .Where(f=>f.Name.Length==69 && f.Name.StartsWith("S") && f.Name[1..65].All(Uri.IsHexDigit) && !f.Attributes.HasFlag(FileAttributes.ReparsePoint))
        .OrderByDescending(f=>f.LastWriteTimeUtc).ToArray():[];
    internal static void Trim(bool clear=false)
    {
        lock(gate)
        {
            var i=0;
            foreach(var f in Items())
            {
                if(!clear && ++i<=Options.Current.Limit && f.LastWriteTimeUtc>DateTime.UtcNow.AddDays(-Options.Current.Days))continue;
                using(var file=f.OpenRead())if(Convert.ToHexString(SHA256.HashData(file))!=f.Name[1..65])continue;
                f.Delete();
            }
        }
    }
    internal static void Record(Bitmap b)
    {
        lock(gate)
        {
            if(!Options.Current.History)return;
            Directory.CreateDirectory(HistoryDir);
            if(!ValidDir())return;
            using var data=new MemoryStream();b.Save(data,ImageFormat.Png);
            var name="S"+Convert.ToHexString(SHA256.HashData(data.GetBuffer().AsSpan(0,(int)data.Length)))+".png";
            var path=Path.Combine(HistoryDir,name);
            if(!File.Exists(path))
            {
                using var stream=new FileStream(path,FileMode.CreateNew,FileAccess.Write);data.WriteTo(stream);
            }
            Trim();
        }
    }
}
