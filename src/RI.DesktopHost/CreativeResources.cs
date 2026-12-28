using System.IO;
using System.Buffers.Binary;
using System.Security.Cryptography;
using System.Text.Json;
using System.Windows;
using RI.Infrastructure.Data;

namespace RI.DesktopHost;

// Contents are immutable per data profile. Keys, not paths or user names, are
// serialized into documents. Never reclaim a resource while undo/recovery or
// another document may still refer to it.
internal static class CreativeResources
{
    const int MaxBytes = 64 * 1024 * 1024;
    const string Prefix = "data:image/png;base64,";
    static readonly object Gate = new();
    static readonly byte[] Signature = [137,80,78,71,13,10,26,10];
    static JsonElement? layerClipboard;
    static uint layerSequence;
    [System.Runtime.InteropServices.DllImport("user32.dll")]
    static extern uint GetClipboardSequenceNumber();

    internal static async Task<object?> InvokeAsync(Window owner,string method,JsonElement args)
    {
        switch (method)
        {
            case "creativePickImages":
                var pick = new Microsoft.Win32.OpenFileDialog
                {
                    Multiselect = true, CheckFileExists = true,
                    Filter = global::IRSnap.InterfaceLanguage.Text("图像 |*.png;*.jpg;*.jpeg;*.bmp;*.webp", "Images |*.png;*.jpg;*.jpeg;*.bmp;*.webp"),
                    Title = global::IRSnap.InterfaceLanguage.Text("添加图片图层", "Add image layer")
                };
                return pick.ShowDialog(owner)==true ? pick.FileNames : Array.Empty<string>();
            case "creativeStoreImage":
                var url = args.GetProperty("dataUrl").GetString();
                return await Task.Run(()=>Store(url));
            case "creativeReadImage":
                var key=args.GetProperty("key").GetString();
                return await Task.Run(()=>Read(key));
            case "creativeWriteClipboard":
                var payload = args.GetProperty("payload");
                if (payload.ValueKind != JsonValueKind.Object || payload.GetRawText().Length > 24*1024*1024)
                    throw new InvalidDataException(global::IRSnap.InterfaceLanguage.Text("图层剪贴板超出容量，已保留原图层", "Layer clipboard full. Original layers preserved."));
                lock(Gate){layerClipboard=payload.Clone();layerSequence=GetClipboardSequenceNumber();}
                return true;
            case "creativeClipboardCurrent":
                lock(Gate)return layerClipboard.HasValue&&layerSequence!=0&&layerSequence==GetClipboardSequenceNumber();
            case "creativeReadClipboard":
                lock(Gate) return layerClipboard;
            case "creativeSaveClipboardPng":
                var png = Decode(args.GetProperty("dataUrl").GetString());
                using (var stream = new MemoryStream(png,false))
                {
                    var data=new System.Windows.DataObject();
                    data.SetData("PNG",stream);
                    var image=System.Windows.Media.Imaging.BitmapFrame.Create(stream,
                        System.Windows.Media.Imaging.BitmapCreateOptions.PreservePixelFormat,
                        System.Windows.Media.Imaging.BitmapCacheOption.OnLoad);
                    data.SetImage(image);
                    stream.Position=0;
                    System.Windows.Clipboard.SetDataObject(data,true);
                }
                return true;
            default: throw new ArgumentException("Unknown creative resource operation.");
        }
    }
    static byte[] Decode(string? value)
    {
        if(value is null || !value.StartsWith(Prefix,StringComparison.Ordinal) || value.Length-Prefix.Length > (MaxBytes+2)/3*4)
            throw new InvalidDataException(global::IRSnap.InterfaceLanguage.Text("请使用 64 MiB 以内的 PNG 图片", "Use a PNG of 64 MiB or less."));
        var bytes=Convert.FromBase64String(value[Prefix.Length..]);
        if(bytes.Length > MaxBytes || bytes.Length < 33 || !bytes.AsSpan().StartsWith(Signature) ||
           !bytes.AsSpan(12,4).SequenceEqual("IHDR"u8)) throw new InvalidDataException(global::IRSnap.InterfaceLanguage.Text("PNG 文件无效", "Invalid PNG"));
        var w=BinaryPrimitives.ReadUInt32BigEndian(bytes.AsSpan(16,4));
        var h=BinaryPrimitives.ReadUInt32BigEndian(bytes.AsSpan(20,4));
        if(w is 0 or >8192 || h is 0 or >8192 || w*h>32*1024*1024) throw new InvalidDataException(global::IRSnap.InterfaceLanguage.Text("图层图片过大", "Layer image too large"));
        return bytes;
    }
    internal static bool ValidKey(string? key) => key is { Length:64 } && key.All(c=>char.IsAsciiHexDigitUpper(c));

    internal static string Locate(string? key)
    {
        if(!ValidKey(key))throw new InvalidDataException(global::IRSnap.InterfaceLanguage.Text("无效的图片资源标识", "Invalid image resource ID"));
        var root=Path.Combine(DatabaseFactory.DataDirectory,"CreativeImages");
        Directory.CreateDirectory(root);
        if((File.GetAttributes(root)&FileAttributes.ReparsePoint)!=0)throw new IOException(global::IRSnap.InterfaceLanguage.Text("资源目录不能是符号链接", "Resource folder cannot be a symbolic link."));
        var path=Path.Combine(root,key+".png");
        if(File.Exists(path)&&(File.GetAttributes(path)&FileAttributes.ReparsePoint)!=0)
            throw new IOException(global::IRSnap.InterfaceLanguage.Text("资源文件不能是符号链接", "Resource file cannot be a symbolic link."));
        return path;
    }
    internal static string Store(string? url)
    {
        var bytes=Decode(url);
        var key=Convert.ToHexString(SHA256.HashData(bytes));
        lock(Gate)
        {
            var path=Locate(key);
            if(File.Exists(path))
            {
                using var previous=File.OpenRead(path);
                if(previous.Length!=bytes.Length || Convert.ToHexString(SHA256.HashData(previous))!=key)
                    throw new IOException(global::IRSnap.InterfaceLanguage.Text("已有图片资源损坏，未覆盖", "Existing image resource is damaged. Nothing overwritten."));
                return key;
            }
            var tmp=path+"."+Guid.NewGuid().ToString("N")+".tmp";
            try
            {
                using(var output=new FileStream(tmp,FileMode.CreateNew,FileAccess.Write,FileShare.None))
                {
                    output.Write(bytes);
                    output.Flush(true);
                }
                File.Move(tmp,path);
            }
            finally { if(File.Exists(tmp))File.Delete(tmp); }
        }
        return key;
    }
    private static string Read(string? key)
    {
        var path=Locate(key);
        if(!File.Exists(path))throw new FileNotFoundException(global::IRSnap.InterfaceLanguage.Text("找不到图层图片资源。请恢复原资料库中的 CreativeImages 文件夹。", "Layer image missing. Restore CreativeImages from the original library."));
        using var input=File.OpenRead(path);
        if(input.Length>MaxBytes)throw new InvalidDataException(global::IRSnap.InterfaceLanguage.Text("图层资源超出容量", "Layer resource too large"));
        var bytes=new byte[input.Length];
        input.ReadExactly(bytes);
        if(Convert.ToHexString(SHA256.HashData(bytes))!=key)throw new InvalidDataException(global::IRSnap.InterfaceLanguage.Text("图层资源文件损坏", "Layer resource file is damaged"));
        return Prefix+Convert.ToBase64String(bytes);
    }
}
