using System.IO;
using System.Runtime.InteropServices;
using System.Windows;
using System.Windows.Media;
using System.Windows.Media.Imaging;
using SkiaSharp;

namespace RI.Infrastructure.Imaging;

public static class ImagePreviewDecoder
{
    public static string? GetContentType(Stream input)
    {
        Span<byte> prefix = stackalloc byte[16];
        var start = input.Position;
        var read = input.ReadAtLeast(prefix, prefix.Length, throwOnEndOfStream: false);
        input.Position = start;
        var bytes = prefix[..read];
        if (bytes is [0xFF, 0xD8, 0xFF, ..]) return "image/jpeg";
        if (bytes is [0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A, ..]) return "image/png";
        if (bytes.Length >= 12 && bytes[..4].SequenceEqual("RIFF"u8) &&
            bytes[8..12].SequenceEqual("WEBP"u8))
            return "image/webp";
        if (bytes.Length >= 6 && (bytes[..6].SequenceEqual("GIF87a"u8) || bytes[..6].SequenceEqual("GIF89a"u8)))
            return "image/gif";
        if (bytes is [0x42, 0x4D, ..]) return "image/bmp";
        return null;
    }

    public static bool TryGetDimensions(Stream input, out int width, out int height)
    {
        width = 0;
        height = 0;
        var start = input.Position;
        var contentType = GetContentType(input);
        if (contentType != "image/webp")
        {
            try
            {
                input.Position = start;
                var frame = BitmapDecoder.Create(input, BitmapCreateOptions.DelayCreation, BitmapCacheOption.None)
                    .Frames.FirstOrDefault();
                if (frame is not null && frame.PixelWidth > 0 && frame.PixelHeight > 0)
                {
                    var swap = IsRotated90Or270(ReadExifOrientation(frame));
                    width = swap ? frame.PixelHeight : frame.PixelWidth;
                    height = swap ? frame.PixelWidth : frame.PixelHeight;
                    input.Position = start;
                    return true;
                }
            }
            catch
            {
                // Fall back to SkiaSharp for disguised / non-standard mobile images.
            }
        }

        try
        {
            input.Position = start;
            using var managed = new SKManagedStream(input, disposeManagedStream: false);
            using var codec = SKCodec.Create(managed);
            if (codec is not null && codec.Info.Width > 0 && codec.Info.Height > 0)
            {
                var swap = NeedsAxisSwap(codec.EncodedOrigin);
                width = swap ? codec.Info.Height : codec.Info.Width;
                height = swap ? codec.Info.Width : codec.Info.Height;
                return true;
            }
        }
        catch
        {
            // Ignore unreadable headers.
        }
        finally
        {
            if (input.CanSeek) input.Position = start;
        }
        return false;
    }

    public static BitmapSource Decode(Stream input, int maxEdge, string? contentType, long pixelBudget)
        => Decode(input, maxEdge, contentType, pixelBudget, default, false);

    private static BitmapSource Decode(Stream input, int maxEdge, string? contentType, long pixelBudget, CancellationToken cancellation, bool restrictDecodeMemory)
    {
        cancellation.ThrowIfCancellationRequested();
        var start = input.Position;
        if (contentType == "image/webp")
            return DecodeSkia(input, start, maxEdge, pixelBudget, cancellation, restrictDecodeMemory, ToBitmapSource);

        try
        {
            return DecodeWic(input, start, maxEdge, pixelBudget, cancellation);
        }
        catch (Exception ex) when (ex is COMException or FormatException or ArgumentException or NotSupportedException or IOException)
        {
            // Fallback to SkiaSharp for mobile photos with non-standard ICC profiles, disguised WebP/PNG/BMP,
            // truncated trailing markers, or codecs missing in Windows WIC.
            return DecodeSkia(input, start, maxEdge, pixelBudget, cancellation, restrictDecodeMemory, ToBitmapSource);
        }
    }

    public static BitmapSource DecodeThumbnail(Stream input, int maxEdge, string? contentType, long pixelBudget,
        CancellationToken cancellation = default)
        => Decode(input, maxEdge, contentType, pixelBudget, cancellation, true);

    internal static bool TryEncodeGalleryJpeg(Stream input, Stream destination, int maxEdge, long pixelBudget,
        CancellationToken cancellation)
    {
        var contentType = GetContentType(input);
        if (contentType is not ("image/jpeg" or "image/webp")) return false;
        SKData encoded;
        try
        {
            encoded = DecodeSkia(input, input.Position, maxEdge, pixelBudget, cancellation, true,
                bitmap => bitmap.Encode(SKEncodedImageFormat.Jpeg, 88) ??
                    throw new FormatException("无法编码缩略图。"));
        }
        catch (Exception ex) when (ex is FormatException or ArgumentException or NotSupportedException)
        {
            return false;
        }
        using (encoded)
        {
            cancellation.ThrowIfCancellationRequested();
            encoded.SaveTo(destination);
            cancellation.ThrowIfCancellationRequested();
        }
        return true;
    }

    private static BitmapSource DecodeWic(Stream input, long start, int maxEdge, long pixelBudget, CancellationToken cancellation)
    {
        input.Position = start;
        var frame = BitmapDecoder.Create(input, BitmapCreateOptions.DelayCreation, BitmapCacheOption.None)
            .Frames.FirstOrDefault() ?? throw new FormatException("无法读取图片尺寸。");
        var width = frame.PixelWidth;
        var height = frame.PixelHeight;
        ValidateSize(width, height, pixelBudget);
        var orientation = ReadExifOrientation(frame);

        BitmapSource Load(BitmapCreateOptions options)
        {
            cancellation.ThrowIfCancellationRequested();
            input.Position = start;
            var bitmap = new BitmapImage();
            bitmap.BeginInit();
            bitmap.CacheOption = BitmapCacheOption.OnLoad;
            bitmap.CreateOptions = options;
            if (width >= height) bitmap.DecodePixelWidth = Math.Min(maxEdge, width);
            else bitmap.DecodePixelHeight = Math.Min(maxEdge, height);
            bitmap.StreamSource = input;
            bitmap.EndInit();
            cancellation.ThrowIfCancellationRequested();
            bitmap.Freeze();
            var result = ApplyWicOrientation(bitmap, orientation);
            cancellation.ThrowIfCancellationRequested();
            return result;
        }

        try { return Load(BitmapCreateOptions.None); }
        catch (Exception ex) when (ex is COMException or FormatException or ArgumentException)
        {
            return Load(BitmapCreateOptions.IgnoreColorProfile);
        }
    }

    private static T DecodeSkia<T>(Stream input, long start, int maxEdge, long pixelBudget,
        CancellationToken cancellation, bool restrictDecodeMemory, Func<SKBitmap, T> consume)
    {
        input.Position = start;
        using var stream = new SKManagedStream(input, disposeManagedStream: false);
        using var codec = SKCodec.Create(stream) ?? throw new FormatException("无法读取图片内容。");
        var source = codec.Info;
        ValidateSize(source.Width, source.Height, pixelBudget);

        var desiredScale = Math.Min(1.0f, (float)maxEdge / Math.Max(source.Width, source.Height));
        // Important: VP8L (lossless WebP), VP8X, PNG and some mobile formats reject arbitrary scale factors in
        // SKCodec.GetPixels (returning InvalidScale). Always ask the codec for a natively supported scale first,
        // then downsample cleanly via SKBitmap.Resize when needed.
        var nativeSize = codec.GetScaledDimensions(desiredScale);
        var decodeWidth = nativeSize.Width > 0 ? nativeSize.Width : source.Width;
        var decodeHeight = nativeSize.Height > 0 ? nativeSize.Height : source.Height;

        using var colorSpace = SKColorSpace.CreateSrgb();
        using var decoded = DecodeCodecPixels(codec, decodeWidth, decodeHeight, source, colorSpace, restrictDecodeMemory ? Math.Min(pixelBudget, 256L * 1024 * 1024 / 4) : pixelBudget, cancellation);
        cancellation.ThrowIfCancellationRequested();
        using var orientedCopy = codec.EncodedOrigin is SKEncodedOrigin.TopLeft or SKEncodedOrigin.Default
            ? null : ApplySkiaOrigin(decoded, codec.EncodedOrigin);
        var oriented = orientedCopy ?? decoded;
        cancellation.ThrowIfCancellationRequested();

        var longEdge = Math.Max(oriented.Width, oriented.Height);
        SKBitmap finalBitmap = oriented;
        SKBitmap? resized = null;
        try
        {
            if (longEdge > maxEdge)
            {
                var resizeScale = (double)maxEdge / longEdge;
                var targetW = Math.Max(1, (int)Math.Round(oriented.Width * resizeScale));
                var targetH = Math.Max(1, (int)Math.Round(oriented.Height * resizeScale));
                var targetInfo = new SKImageInfo(targetW, targetH, SKColorType.Bgra8888, SKAlphaType.Premul, colorSpace);
                resized = oriented.Resize(targetInfo, new SKSamplingOptions(SKFilterMode.Linear, SKMipmapMode.Linear))
                    ?? throw new FormatException("图片降采样失败。");
                finalBitmap = resized;
            }

            cancellation.ThrowIfCancellationRequested();
            return consume(finalBitmap);
        }
        finally
        {
            resized?.Dispose();
        }
    }

    private static BitmapSource ToBitmapSource(SKBitmap bitmap)
    {
        var source = BitmapSource.Create(bitmap.Width, bitmap.Height, 96, 96, PixelFormats.Pbgra32, null,
            bitmap.GetPixels(), checked(bitmap.RowBytes * bitmap.Height), bitmap.RowBytes);
        source.Freeze();
        return source;
    }

    private static SKBitmap DecodeCodecPixels(
        SKCodec codec, int decodeWidth, int decodeHeight, SKImageInfo source, SKColorSpace colorSpace,
        long pixelBudget, CancellationToken cancellation)
    {
        // Bound actual pixel memory, including full-size fallback when scaled decode is rejected.
        SKBitmap? TryDecode(int width, int height, out SKCodecResult result)
        {
            cancellation.ThrowIfCancellationRequested();
            ValidateSize(width, height, pixelBudget);
            var info = new SKImageInfo(width, height, SKColorType.Bgra8888, SKAlphaType.Premul, colorSpace);
            var bitmap = new SKBitmap(info);
            try
            {
                result = codec.GetPixels(bitmap.Info, bitmap.GetPixels());
                cancellation.ThrowIfCancellationRequested();
                if (result is SKCodecResult.Success or SKCodecResult.IncompleteInput) return bitmap;
            }
            catch
            {
                bitmap.Dispose();
                throw;
            }
            bitmap.Dispose();
            return null;
        }

        var scaled = TryDecode(decodeWidth, decodeHeight, out var status);
        if (scaled is not null) return scaled;
        if (decodeWidth != source.Width || decodeHeight != source.Height)
        {
            var full = TryDecode(source.Width, source.Height, out status);
            if (full is not null) return full;
        }

        throw new FormatException($"无法解码图片（Skia 状态：{status}）。");
    }

    private static bool NeedsAxisSwap(SKEncodedOrigin origin) => origin is
        SKEncodedOrigin.LeftTop or SKEncodedOrigin.RightTop or
        SKEncodedOrigin.RightBottom or SKEncodedOrigin.LeftBottom;

    private static SKBitmap ApplySkiaOrigin(SKBitmap source, SKEncodedOrigin origin)
    {
        var swapped = NeedsAxisSwap(origin);
        var targetW = swapped ? source.Height : source.Width;
        var targetH = swapped ? source.Width : source.Height;
        var target = new SKBitmap(new SKImageInfo(targetW, targetH, source.ColorType, source.AlphaType, source.ColorSpace));
        using var canvas = new SKCanvas(target);
        switch (origin)
        {
            case SKEncodedOrigin.TopRight:
                canvas.Scale(-1, 1, targetW / 2f, 0);
                break;
            case SKEncodedOrigin.BottomRight:
                canvas.RotateDegrees(180, targetW / 2f, targetH / 2f);
                break;
            case SKEncodedOrigin.BottomLeft:
                canvas.Scale(1, -1, 0, targetH / 2f);
                break;
            case SKEncodedOrigin.LeftTop:
                canvas.Translate(targetW, 0);
                canvas.RotateDegrees(90);
                canvas.Scale(1, -1, 0, source.Height / 2f);
                break;
            case SKEncodedOrigin.RightTop:
                canvas.Translate(targetW, 0);
                canvas.RotateDegrees(90);
                break;
            case SKEncodedOrigin.RightBottom:
                canvas.Translate(0, targetH);
                canvas.RotateDegrees(270);
                canvas.Scale(1, -1, 0, source.Height / 2f);
                break;
            case SKEncodedOrigin.LeftBottom:
                canvas.Translate(0, targetH);
                canvas.RotateDegrees(270);
                break;
        }
        canvas.DrawBitmap(source, 0, 0);
        canvas.Flush();
        return target;
    }

    private static ushort ReadExifOrientation(BitmapFrame frame)
    {
        try
        {
            if (frame.Metadata is BitmapMetadata meta && meta.ContainsQuery("System.Photo.Orientation"))
            {
                var raw = meta.GetQuery("System.Photo.Orientation");
                if (raw is ushort value) return value;
            }
        }
        catch
        {
            // Ignore malformed EXIF metadata.
        }
        return 1;
    }

    private static bool IsRotated90Or270(ushort orientation) => orientation is 5 or 6 or 7 or 8;

    private static BitmapSource ApplyWicOrientation(BitmapSource source, ushort orientation)
    {
        if (orientation <= 1 || orientation > 8) return source;
        Transform? transform = orientation switch
        {
            2 => new ScaleTransform(-1, 1),
            3 => new RotateTransform(180),
            4 => new ScaleTransform(1, -1),
            5 => new TransformGroup { Children = { new RotateTransform(90), new ScaleTransform(-1, 1) } },
            6 => new RotateTransform(90),
            7 => new TransformGroup { Children = { new RotateTransform(270), new ScaleTransform(-1, 1) } },
            8 => new RotateTransform(270),
            _ => null
        };
        if (transform is null) return source;
        var transformed = new TransformedBitmap(source, transform);
        transformed.Freeze();
        return transformed;
    }

    private static void ValidateSize(int width, int height, long budget)
    {
        if (width <= 0 || height <= 0 || (long)width * height > budget)
            throw new FormatException("图片尺寸无效或超过像素预算。");
    }
}
