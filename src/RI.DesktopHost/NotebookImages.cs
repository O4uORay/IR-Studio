using System.IO;
using SkiaSharp;
using System.Windows.Media.Imaging;
using RI.Infrastructure.Data;

namespace RI.DesktopHost;

internal static class NotebookImages
{
    private const int Limit = 16 * 1024 * 1024;
    private static readonly string Root = Path.GetFullPath(Path.Combine(DatabaseFactory.DataDirectory, "NotebookImages"));
    private static bool Linked(string path) => (File.GetAttributes(path) & FileAttributes.ReparsePoint) != 0;
    internal static bool Contains(string path) => Path.GetFullPath(path).StartsWith(Root + Path.DirectorySeparatorChar, StringComparison.OrdinalIgnoreCase);

    internal static void Check(Stream file, string ext)
    {
        if (file.Length is <= 0 or > Limit || ext is not (".png" or ".jpg" or ".jpeg" or ".webp"))
            throw new InvalidDataException(global::IRSnap.InterfaceLanguage.Text("请选择不超过 16 MiB 的 PNG、JPEG 或 WebP。", "Use PNG, JPEG or WebP up to 16 MiB."));
        if (file.Length < 12) throw new InvalidDataException(global::IRSnap.InterfaceLanguage.Text("图片数据不完整。", "Incomplete image."));
        if (ext == ".webp")
        {
            Span<byte> magic = stackalloc byte[12];
            file.ReadExactly(magic);
            if (!magic[..4].SequenceEqual("RIFF"u8) || !magic[8..].SequenceEqual("WEBP"u8) ||
                System.Buffers.Binary.BinaryPrimitives.ReadUInt32LittleEndian(magic[4..8]) != file.Length - 8)
                throw new InvalidDataException(global::IRSnap.InterfaceLanguage.Text("WebP 文件头或长度不符。", "Invalid WebP header or size."));
            file.Position = 0;
            using var source = new SKManagedStream(file, disposeManagedStream: false);
            using var codec = SKCodec.Create(source);
            if (codec is null || codec.EncodedFormat != SKEncodedImageFormat.Webp ||
                codec.Info.Width <= 0 || codec.Info.Height <= 0 || (long)codec.Info.Width * codec.Info.Height > 64_000_000)
                throw new InvalidDataException(global::IRSnap.InterfaceLanguage.Text("WebP 格式无效或像素超限。", "Invalid or oversized WebP."));
            var scaled = codec.GetScaledDimensions(Math.Min(1f, 512f / Math.Max(codec.Info.Width, codec.Info.Height)));
            using var bitmap = new SKBitmap(new SKImageInfo(scaled.Width, scaled.Height, SKColorType.Bgra8888, SKAlphaType.Premul));
            if (bitmap.GetPixels() == IntPtr.Zero || codec.GetPixels(bitmap.Info,bitmap.GetPixels()) != SKCodecResult.Success)
                throw new InvalidDataException(global::IRSnap.InterfaceLanguage.Text("WebP 解码失败。", "WebP decoding failed."));
            return;
        }
        Span<byte> header = stackalloc byte[8];
        file.ReadExactly(header);
        if (ext == ".png" ? !header.SequenceEqual(new byte[]{137,80,78,71,13,10,26,10})
            : header[0] != 255 || header[1] != 216 || header[2] != 255)
            throw new InvalidDataException(global::IRSnap.InterfaceLanguage.Text("图片格式与扩展名不符。", "Image type and extension differ."));
        file.Position = 0;
        var decoder = BitmapDecoder.Create(file, BitmapCreateOptions.PreservePixelFormat, BitmapCacheOption.None);
        var frame = decoder.Frames[0];
        if (frame.PixelWidth < 1 || frame.PixelHeight < 1 || (long)frame.PixelWidth * frame.PixelHeight > 64_000_000)
            throw new InvalidDataException(global::IRSnap.InterfaceLanguage.Text("图片像素超限。", "Image too large."));
    }

    internal static string Save(string name, string base64)
    {
        if (name.Length > 255 || name != Path.GetFileName(name) || name.Contains(':') || base64.Length > (Limit + 2) / 3 * 4)
            throw new InvalidDataException(global::IRSnap.InterfaceLanguage.Text("图片名称或大小不符合要求。", "Invalid image name or size."));
        var ext = Path.GetExtension(name).ToLowerInvariant();
        var bytes = Convert.FromBase64String(base64);
        using (var stream = new MemoryStream(bytes,false)) Check(stream,ext);
        Directory.CreateDirectory(Root);
        if (Linked(Root)) throw new IOException(global::IRSnap.InterfaceLanguage.Text("书本图片目录不能是链接。", "Book image folder cannot be a link."));
        var key = Guid.NewGuid().ToString("N") + ext;
        var path = Path.Combine(Root,key);
        using var output = new FileStream(path,FileMode.CreateNew,FileAccess.Write,FileShare.None);
        output.Write(bytes);
        return key;
    }

    internal static string? Resolve(string key)
    {
        if (key.Length is not (36 or 37) || key[32] != '.' || !Guid.TryParseExact(key[..32],"N",out var id)
            || id.ToString("N") != key[..32] || key[32..] is not (".jpg" or ".jpeg" or ".png" or ".webp")) return null;
        try
        {
            var path = Path.Combine(Root,key);
            if (!Contains(path) || !File.Exists(path) || Linked(Root) || Linked(path)) return null;
            using var file = File.OpenRead(path);
            Check(file,key[32..]);
            return path;
        }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException or NotSupportedException or ArgumentException or InvalidDataException or FormatException) { return null; }
    }
}
