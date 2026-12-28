using System.IO;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Text;
using System.Windows;
using System.Windows.Media.Imaging;
using SkiaSharp;
using RI.Core.Interfaces;
using RI.Infrastructure.Data;

namespace RI.Infrastructure.Imaging;

/// <summary>
/// 基于 WIC（Windows Imaging Component）的缩略图服务。
/// 解码时降采样，产物写入 MediaCacheSettings 解析的当前缓存目录，绝不修改原图。
/// </summary>
public sealed class WicThumbnailService : IThumbnailService
{
    [Flags]
    private enum ShellImageFlags : uint
    {
        ThumbnailOnly = 0x00000008,
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct NativeSize
    {
        public int Width;
        public int Height;

        public NativeSize(int width, int height)
        {
            Width = width;
            Height = height;
        }
    }

    [ComImport]
    [Guid("BCC18B79-BA16-442F-80C4-8A59C30C463B")]
    [InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    private interface IShellItemImageFactory
    {
        [PreserveSig]
        int GetImage(NativeSize size, ShellImageFlags flags, out IntPtr bitmapHandle);
    }

    [DllImport("shell32.dll", CharSet = CharSet.Unicode, PreserveSig = true)]
    private static extern int SHCreateItemFromParsingName(
        [MarshalAs(UnmanagedType.LPWStr)] string path,
        IntPtr bindingContext,
        ref Guid interfaceId,
        [MarshalAs(UnmanagedType.Interface)] out IShellItemImageFactory? imageFactory);

    [DllImport("gdi32.dll")]
    [return: MarshalAs(UnmanagedType.Bool)]
    private static extern bool DeleteObject(IntPtr objectHandle);

    private static readonly SemaphoreSlim[] CacheWriters = Enumerable.Range(0, 64).Select(_ => new SemaphoreSlim(1, 1)).ToArray();
    // Bound concurrent Windows Shell / Media Foundation video frame extractions so 4K video folders never saturate GPU MFT slots or stall UI.
    private static readonly SemaphoreSlim ShellThumbnailGate = new(2, 2);

    public const int MaxCachedThumbnailBytes = 4 * 1024 * 1024;
    private const int DecodeFailureLimit = 4096;
    private static readonly TimeSpan DecodeFailureLifetime = TimeSpan.FromMinutes(2);
    private static readonly object DecodeFailureGate = new();
    private static readonly Dictionary<(string CachePath, long SourceLength), long> DecodeFailures = new();

    public bool HasRecentDecodeFailure(string sourcePath, int size)
    {
        var file = new FileInfo(Path.GetFullPath(sourcePath));
        return file.Exists && HasRecentDecodeFailure((ThumbnailPath(file, size, TryGetWebThumbnailCache(size)), file.Length));
    }

    private static bool HasRecentDecodeFailure((string CachePath, long SourceLength) key)
    {
        lock (DecodeFailureGate)
        {
            if (!DecodeFailures.TryGetValue(key, out var stamp)) return false;
            if (System.Diagnostics.Stopwatch.GetElapsedTime(stamp) < DecodeFailureLifetime) return true;
            DecodeFailures.Remove(key);
            return false;
        }
    }

    private static BitmapSource? DecodeThumbnail(FileInfo file, int size,
        Func<string, int, CancellationToken, BitmapSource?> createThumbnail, (string CachePath, long SourceLength) key, CancellationToken cancellation)
    {
        cancellation.ThrowIfCancellationRequested();
        if (HasRecentDecodeFailure(key)) return null;
        try
        {
            var result = createThumbnail(file.FullName, size, cancellation);
            cancellation.ThrowIfCancellationRequested();
            if (result is not null) return result;
        }
        catch (Exception ex) when (ex is COMException or NotSupportedException or FormatException or ArgumentException)
        {
            // Only decoder failures are cached. A locked source or a failed disk write can be retried immediately.
        }
        cancellation.ThrowIfCancellationRequested();
        lock (DecodeFailureGate)
        {
            if (DecodeFailures.Count >= DecodeFailureLimit)
                DecodeFailures.Remove(DecodeFailures.Keys.First());
            DecodeFailures[key] = System.Diagnostics.Stopwatch.GetTimestamp();
        }
        return null;
    }

    // 缩略图缓存跟随数据目录（默认 %LOCALAPPDATA%\IR Studio\Data，RI_DATA_DIR 可覆盖）
    public string ThumbnailCacheRoot => MediaCacheSettings.Root;

    public string? GetOrCreateThumbnail(string imagePath, int size = 256)
        => GetOrCreateThumbnail(imagePath, size, CreateWicThumbnail, false, default);

    public string? GetOrCreateThumbnail(string imagePath, int size, bool verify, CancellationToken cancellation = default)
        => GetOrCreateThumbnail(imagePath, size, CreateWicThumbnail, verify, cancellation);

    public string? GetOrCreateMediaThumbnail(string mediaPath, int size = 256, bool verify = false, CancellationToken cancellation = default)
        => GetOrCreateThumbnail(mediaPath, size, CreateShellThumbnail, verify, cancellation);

    public string? GetCacheKey(string sourcePath, int size)
    {
        var file = new FileInfo(Path.GetFullPath(sourcePath));
        if (!file.Exists) return null;
        var web = TryGetWebThumbnailCache(size);
        var path = ThumbnailPath(file, size, web);
        return web is null ? path : web.Host + "/" + path;
    }

    public string? GetCachedWebThumbnail(string sourcePath, int size, WebThumbnailCache cache)
    {
        if (!IsWebSize(size)) return null;
        var file = new FileInfo(Path.GetFullPath(sourcePath));
        if (!file.Exists) return null;
        var path = ThumbnailPath(file, size, cache);
        return IsUsableCacheFile(path, false) ? Path.GetFileName(path) : null;
    }

    // Write both gallery renditions from a single browser decode. The mapped directory is the lookup index.
    public string? StoreVideoPoster(string sourcePath, long modifiedTicks, long length, byte[] jpeg, int requestedSize,
        WebThumbnailCache cache)
    {
        if (!IsWebSize(requestedSize) || jpeg.Length is < 4 or > 768 * 1024 ||
            jpeg[0] != 0xff || jpeg[1] != 0xd8 || jpeg[^2] != 0xff || jpeg[^1] != 0xd9) return null;

        var source = new FileInfo(Path.GetFullPath(sourcePath));
        bool IsCurrentSource()
        {
            source.Refresh();
            return source.Exists && source.Length == length && source.LastWriteTimeUtc.Ticks == modifiedTicks;
        }
        if (!IsCurrentSource()) return null;
        using var data = SKData.CreateCopy(jpeg);
        using var codec = SKCodec.Create(data);
        if (codec is null || codec.EncodedFormat != SKEncodedImageFormat.Jpeg ||
            codec.Info.Width is < 1 or > 800 || codec.Info.Height is < 1 or > 800) return null;
        using var pixels = new SKBitmap(codec.Info);
        if (codec.GetPixels(pixels.Info, pixels.GetPixels()) != SKCodecResult.Success) return null;

        string? requestedName = null;
        foreach (var size in new[] { 800, 640 })
        {
            var path = Path.Combine(cache.Directory, ThumbnailKey(source.FullName, modifiedTicks, length, size) + ".jpg");
            var gate = WriterFor(path);
            gate.Wait();
            try
            {
                if (!IsCurrentSource()) return null;
                if (!IsUsableCacheFile(path, true))
                {
                    var pending = Path.Combine(cache.Root, $"poster-{Guid.NewGuid():N}.tmp");
                    try
                    {
                        if (Math.Max(pixels.Width, pixels.Height) <= size)
                        {
                            File.WriteAllBytes(pending, jpeg);
                        }
                        else
                        {
                            var scale = size / (double)Math.Max(pixels.Width, pixels.Height);
                            var scaledInfo = pixels.Info.WithSize(Math.Max(1, (int)Math.Round(pixels.Width * scale)),
                                Math.Max(1, (int)Math.Round(pixels.Height * scale)));
                            using var resized = pixels.Resize(scaledInfo, new SKSamplingOptions(SKFilterMode.Linear, SKMipmapMode.Linear));
                            using var output = resized?.Encode(SKEncodedImageFormat.Jpeg, 83);
                            if (output is null) return null;
                            using var stream = new FileStream(pending, FileMode.CreateNew, FileAccess.Write, FileShare.None);
                            output.SaveTo(stream);
                        }
                        if (!IsCurrentSource() || !MediaCacheSettings.CommitWebThumbnail(cache, pending, path, default)) return null;
                    }
                    finally { File.Delete(pending); }
                }
                if (size == requestedSize) requestedName = Path.GetFileName(path);
            }
            finally { gate.Release(); }
        }
        return IsCurrentSource() ? requestedName : null;
    }

    public string? GetCachedThumbnail(string sourcePath, int size)
    {
        var file = new FileInfo(Path.GetFullPath(sourcePath));
        if (!file.Exists) return null;
        var cacheFile = ThumbnailPath(file, size, TryGetWebThumbnailCache(size));
        return IsUsableCacheFile(cacheFile, false) ? cacheFile : null;
    }

    private static bool IsWebSize(int size) => size is 640 or 800;

    private static WebThumbnailCache? TryGetWebThumbnailCache(int size)
    {
        if (!IsWebSize(size)) return null;
        try { return MediaCacheSettings.GetWebCache(); }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException) { return null; }
    }

    private string ThumbnailPath(FileInfo source, int size, WebThumbnailCache? web)
    {
        var key = ThumbnailKey(source.FullName, source.LastWriteTimeUtc.Ticks, source.Length, web is null ? null : size);
        var directory = web?.Directory ?? Path.Combine(ThumbnailCacheRoot, size >= 640 ? "v2-" + size : size.ToString());
        return Path.Combine(directory, key + ".jpg");
    }

    internal static string ThumbnailKey(string path, long modifiedTicks, long bytes, int? webSize)
    {
        var identity = path.ToUpperInvariant() + "|" + modifiedTicks + "|" + bytes;
        if (webSize is int size) identity += "|" + size;
        return Convert.ToHexString(SHA1.HashData(Encoding.UTF8.GetBytes(identity)));
    }

    public Action CaptureAssetCacheRemoval(string sourcePath, long indexedTicks, long indexedLength)
    {
        var info = new FileInfo(Path.GetFullPath(sourcePath));
        var revisions = new HashSet<(long Ticks, long Bytes)> { (indexedTicks, indexedLength) };
        if (info.Exists) revisions.Add((info.LastWriteTimeUtc.Ticks, info.Length));
        var files = new List<string>();
        foreach (var directory in MediaCacheSettings.GetOwnedDerivedMediaDirectories())
        {
            var folder = Path.GetFileName(directory);
            var videoPreview = folder == MediaCacheSettings.VideoPreviewDirectory;
            int?[] sizes = folder == MediaCacheSettings.WebDirectory ? [640, 800] : videoPreview ? [800] : [null];
            var extension = videoPreview ? ".mp4" : ".jpg";
            foreach (var revision in revisions)
                foreach (var size in sizes)
                    files.Add(Path.Combine(directory, ThumbnailKey(info.FullName, revision.Ticks, revision.Bytes, size) + extension));
        }
        return () =>
        {
            foreach (var file in files)
            {
                var gate = WriterFor(file);
                gate.Wait();
                try
                {
                    var entry = new FileInfo(file);
                    if (entry.Exists && (entry.Attributes & FileAttributes.ReparsePoint) == 0 &&
                        (entry.Directory!.Attributes & FileAttributes.ReparsePoint) == 0) entry.Delete();
                }
                finally { gate.Release(); }
            }
        };
    }

    private static SemaphoreSlim WriterFor(string path) =>
        CacheWriters[(uint)StringComparer.OrdinalIgnoreCase.GetHashCode(path) % (uint)CacheWriters.Length];

    private static bool IsUsableCacheFile(string path, bool verify)
    {
        var file = new FileInfo(path);
        if (!file.Exists || file.Length is < 4 or > MaxCachedThumbnailBytes ||
            (file.Attributes & FileAttributes.ReparsePoint) != 0) return false;
        if (!verify) return true;

        using var stream = new FileStream(path, FileMode.Open, FileAccess.Read, FileShare.ReadWrite | FileShare.Delete);
        if (stream.ReadByte() != 0xff || stream.ReadByte() != 0xd8) return false;
        stream.Seek(-2, SeekOrigin.End);
        return stream.ReadByte() == 0xff && stream.ReadByte() == 0xd9;
    }

    private string? GetOrCreateThumbnail(
        string sourcePath, int size, Func<string, int, CancellationToken, BitmapSource?> createThumbnail, bool verify, CancellationToken cancellation)
    {
        try
        {
            cancellation.ThrowIfCancellationRequested();
            var info = new FileInfo(Path.GetFullPath(sourcePath));
            if (!info.Exists) return null;

            var web = TryGetWebThumbnailCache(size);
            var cacheFile = ThumbnailPath(info, size, web);
            if (IsUsableCacheFile(cacheFile, verify)) return cacheFile;

            var gate = WriterFor(cacheFile);
            gate.Wait(cancellation);
            try
            {
                cancellation.ThrowIfCancellationRequested();
                if (IsUsableCacheFile(cacheFile, verify)) return cacheFile;

                var decodeKey = (cacheFile, info.Length);
                if (HasRecentDecodeFailure(decodeKey)) return null;
                Directory.CreateDirectory(Path.GetDirectoryName(cacheFile)!);
                var pending = web is null ? cacheFile + $".{Guid.NewGuid():N}.tmp"
                    : Path.Combine(web.Root, $"thumb-{Guid.NewGuid():N}.tmp");
                try
                {
                    using (var stream = new FileStream(pending, FileMode.CreateNew, FileAccess.Write, FileShare.None))
                    {
                        var encoded = IsWebSize(size) && createThumbnail == CreateWicThumbnail &&
                            TryEncodeGalleryThumbnail(info.FullName, size, stream, cancellation);
                        if (!encoded)
                        {
                            var bitmap = DecodeThumbnail(info, size, createThumbnail, decodeKey, cancellation);
                            if (bitmap is null) return null;
                            bitmap.Freeze();
                            cancellation.ThrowIfCancellationRequested();
                            var encoder = new JpegBitmapEncoder { QualityLevel = 88 };
                            encoder.Frames.Add(BitmapFrame.Create(bitmap));
                            encoder.Save(stream);
                        }
                    }
                    cancellation.ThrowIfCancellationRequested();
                    if (web is not null)
                        return MediaCacheSettings.CommitWebThumbnail(web, pending, cacheFile, cancellation) ? cacheFile : null;
                    if (File.Exists(cacheFile))
                        File.Replace(pending, cacheFile, destinationBackupFileName: null);
                    else
                        File.Move(pending, cacheFile);
                }
                finally
                {
                    File.Delete(pending);
                }
                return cacheFile;
            }
            finally { gate.Release(); }
        }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException or NotSupportedException
            or COMException or ArgumentException or InvalidOperationException or FormatException)
        {
            return null;
        }
    }

    private static bool TryEncodeGalleryThumbnail(string path, int size, Stream output, CancellationToken cancellation)
    {
        using var source = new FileStream(path, FileMode.Open, FileAccess.Read, FileShare.ReadWrite | FileShare.Delete);
        return ImagePreviewDecoder.TryEncodeGalleryJpeg(source, output, size, 128_000_000, cancellation);
    }

    private static BitmapSource? CreateWicThumbnail(string imagePath, int size, CancellationToken cancellation)
    {
        try
        {
            using var stream = new FileStream(imagePath, FileMode.Open, FileAccess.Read, FileShare.ReadWrite | FileShare.Delete);
            var type = ImagePreviewDecoder.GetContentType(stream);
            return size >= 640 ? ImagePreviewDecoder.DecodeThumbnail(stream, size, type, 128_000_000, cancellation)
                : ImagePreviewDecoder.Decode(stream, size, type, 128_000_000);
        }
        catch (Exception ex) when (ex is COMException or NotSupportedException or FormatException or ArgumentException)
        {
            // Fallback to Windows Shell thumbnail provider (e.g. HEIC/HEIF/AVIF via OS extensions).
            return CreateShellThumbnail(imagePath, size, cancellation);
        }
    }

    private static BitmapSource? CreateShellThumbnail(string mediaPath, int size, CancellationToken cancellation)
    {
        ShellThumbnailGate.Wait(cancellation);
        IShellItemImageFactory? factory = null;
        var bitmapHandle = IntPtr.Zero;
        try
        {
            cancellation.ThrowIfCancellationRequested();
            var interfaceId = typeof(IShellItemImageFactory).GUID;
            if (SHCreateItemFromParsingName(mediaPath, IntPtr.Zero, ref interfaceId, out factory) < 0 || factory is null)
                return null;
            if (factory.GetImage(new NativeSize(size, size), ShellImageFlags.ThumbnailOnly, out bitmapHandle) < 0 || bitmapHandle == IntPtr.Zero)
                return null;

            cancellation.ThrowIfCancellationRequested();
            var bitmap = System.Windows.Interop.Imaging.CreateBitmapSourceFromHBitmap(
                bitmapHandle,
                IntPtr.Zero,
                Int32Rect.Empty,
                BitmapSizeOptions.FromEmptyOptions());
            bitmap.Freeze();
            return bitmap;
        }
        finally
        {
            if (bitmapHandle != IntPtr.Zero) DeleteObject(bitmapHandle);
            if (factory is not null && Marshal.IsComObject(factory)) Marshal.FinalReleaseComObject(factory);
            ShellThumbnailGate.Release();
        }
    }
}
