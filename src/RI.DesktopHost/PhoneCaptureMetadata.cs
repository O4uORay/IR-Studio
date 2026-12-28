using System.Buffers.Binary;
using System.Globalization;
using System.IO;
using System.Runtime.InteropServices;
using System.Windows.Media.Imaging;

namespace RI.DesktopHost;

internal static class PhoneCaptureMetadata
{
    internal static DateTimeOffset? Read(string path, string extension)
    {
        try
        {
            using var file = new FileStream(path, FileMode.Open, FileAccess.Read, FileShare.Read);
            if (extension is ".mp4" or ".mov" or ".m4v" or ".3gp") return ReadMovieHeader(file);
            var decoder = BitmapDecoder.Create(file, BitmapCreateOptions.DelayCreation, BitmapCacheOption.None);
            var metadata = decoder.Frames.FirstOrDefault()?.Metadata as BitmapMetadata;
            if (metadata is null) return null;
            foreach (var prefix in new[] { "/app1/ifd/exif", "/ifd/exif", "/eXIf/ifd/exif" })
            {
                if (QueryString(metadata, prefix + "/{ushort=36867}") is not string original) continue;
                var offset = QueryString(metadata, prefix + "/{ushort=36881}");
                if (DateTimeOffset.TryParseExact(original + " " + offset, "yyyy:MM:dd HH:mm:ss zzz",
                    CultureInfo.InvariantCulture, DateTimeStyles.None, out var withOffset)) return withOffset;
                if (DateTimeOffset.TryParseExact(original, "yyyy:MM:dd HH:mm:ss", CultureInfo.InvariantCulture,
                    DateTimeStyles.AssumeLocal, out var local)) return local;
            }
        }
        catch (Exception ex) when (ex is IOException or InvalidOperationException or NotSupportedException
            or ArgumentException or FormatException or COMException) { }
        return null;
    }

    private static string? QueryString(BitmapMetadata metadata, string key)
    {
        try { return (metadata.GetQuery(key) as string)?.TrimEnd('\0', ' '); }
        catch (Exception ex) when (ex is COMException or NotSupportedException or ArgumentException) { return null; }
    }

    internal static DateTimeOffset? ReadMovieHeader(Stream input)
    {
        var end = input.Length;
        var inMovie = false;
        Span<byte> header = stackalloc byte[16];
        for (var box = 0; box < 4096 && input.Position <= end - 8; box++)
        {
            var offset = input.Position;
            input.ReadExactly(header[..8]);
            ulong length = BinaryPrimitives.ReadUInt32BigEndian(header);
            var type = BinaryPrimitives.ReadUInt32BigEndian(header[4..]);
            if (length == 1)
            {
                if (input.Position > end - 8) return null;
                input.ReadExactly(header[..8]);
                length = BinaryPrimitives.ReadUInt64BigEndian(header);
            }
            if (length == 0) length = (ulong)(end - offset);
            if (length < (ulong)(input.Position - offset) || length > (ulong)(end - offset)) return null;
            var next = offset + (long)length;
            if (!inMovie && type == 0x6d6f6f76) // moov
            {
                inMovie = true;
                end = next;
                continue;
            }
            if (inMovie && type == 0x6d766864 && next - input.Position >= 8) // mvhd
            {
                input.ReadExactly(header[..8]);
                ulong seconds;
                if (header[0] == 0) seconds = BinaryPrimitives.ReadUInt32BigEndian(header[4..8]);
                else if (header[0] == 1 && next - input.Position >= 4)
                {
                    input.ReadExactly(header[8..12]);
                    seconds = BinaryPrimitives.ReadUInt64BigEndian(header[4..12]);
                }
                else return null;
                if (seconds is 0 or > 255_000_000_000) return null;
                return new DateTimeOffset(1904, 1, 1, 0, 0, 0, TimeSpan.Zero).AddSeconds(seconds);
            }
            input.Position = next;
        }
        return null;
    }
}
