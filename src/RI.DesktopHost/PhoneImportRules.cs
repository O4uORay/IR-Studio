using System.Globalization;
using System.IO;
using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;

namespace RI.DesktopHost;

public static partial class PhoneImportRules
{
    private static readonly HashSet<string> BaseRoots = new(["DCIM", "Pictures", "Movies"], StringComparer.OrdinalIgnoreCase);
    private static readonly HashSet<string> MediaExtensions = new(
        [".jpg", ".jpeg", ".png", ".webp", ".gif", ".bmp", ".tif", ".tiff", ".heic", ".heif",
         ".avif", ".mp4", ".mov", ".m4v", ".3gp", ".webm", ".mkv", ".avi"], StringComparer.OrdinalIgnoreCase);

    public static bool AllowRoot(string name, bool downloads)
        => BaseRoots.Contains(name) || (downloads && name.Equals("Download", StringComparison.OrdinalIgnoreCase));

    public static bool SkipDirectory(string name)
        => name.StartsWith('.') || name.Equals("cache", StringComparison.OrdinalIgnoreCase);

    public static bool AllowMediaPath(string relativePath, bool downloads)
    {
        var parts = relativePath.Split('/');
        return parts.Length > 1 && AllowRoot(parts[0], downloads) &&
            parts.All(part => part.Length > 0 && part is not ("." or "..") &&
                !part.Contains('\0') && !SkipDirectory(part)) &&
            MediaExtensions.Contains(Path.GetExtension(parts[^1]));
    }

    public static bool HasImportableBytes(long pendingBytes) => pendingBytes > 0;

    public static string DestinationRoot(string selected)
    {
        var root = Path.TrimEndingDirectorySeparator(Path.GetFullPath(selected));
        return Path.GetFileName(root).Equals("Phone", StringComparison.OrdinalIgnoreCase)
            ? root : Path.Combine(root, "Phone");
    }

    public static string AlbumKey(string device, string remoteFolder)
        => Convert.ToHexStringLower(SHA256.HashData(Encoding.UTF8.GetBytes(device + "\0" + remoteFolder)));

    public static bool HasWebpSignature(ReadOnlySpan<byte> bytes) =>
        bytes.Length >= 16 && bytes[..4].SequenceEqual("RIFF"u8) &&
        (bytes[8..16].SequenceEqual("WEBPVP8 "u8) || bytes[8..16].SequenceEqual("WEBPVP8L"u8) ||
         bytes[8..16].SequenceEqual("WEBPVP8X"u8));

    public static bool HasWebpSignature(string path)
    {
        using var input = new FileStream(path, FileMode.Open, FileAccess.Read, FileShare.ReadWrite | FileShare.Delete);
        Span<byte> header = stackalloc byte[16];
        return HasWebpSignature(header[..input.ReadAtLeast(header, header.Length, throwOnEndOfStream: false)]);
    }

    public static bool HasNoMedia(IEnumerable<string> childNames)
        => childNames.Contains(".nomedia", StringComparer.OrdinalIgnoreCase);

    public static string FileSegment(string name, int maxLength = 92)
    {
        var cleaned = string.Concat(name.EnumerateRunes().Select(rune =>
            rune.Value < 32 || (rune.IsAscii && "<>:\"/\\|?*".Contains((char)rune.Value)) ? "_" : rune.ToString()))
            .TrimEnd(' ', '.');
        var reserved = ReservedName().IsMatch(cleaned);
        if (!reserved && cleaned == name && cleaned.Length is > 0 && cleaned.Length <= maxLength) return cleaned;
        var suffix = "~" + StableSuffix(name);
        var extension = Path.GetExtension(cleaned);
        if (extension.Length > 12) extension = "";
        var stem = cleaned[..(cleaned.Length - extension.Length)];
        var take = Math.Min(stem.Length, maxLength - suffix.Length - extension.Length);
        if (take > 0 && char.IsHighSurrogate(stem[take - 1])) take--;
        return (take > 0 ? stem[..take] : "item") + suffix + extension;
    }

    public static string StableSuffix(string text)
        => Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(text)))[..12].ToLowerInvariant();

    public static DateTimeOffset ResolveCaptureTime(DateTimeOffset? metadata, DateTimeOffset? device,
        string fileName, DateTimeOffset fallback)
    {
        if (Usable(metadata)) return metadata!.Value;
        if (Usable(device)) return device!.Value;
        var match = FileDate().Match(fileName);
        if (match.Success)
        {
            var year = match.Groups["year"].Value;
            var month = match.Groups["month"].Value;
            var day = match.Groups["day"].Value;
            var hour = match.Groups["hour"].Success ? match.Groups["hour"].Value : "00";
            var minute = match.Groups["minute"].Success ? match.Groups["minute"].Value : "00";
            var second = match.Groups["second"].Success ? match.Groups["second"].Value : "00";
            if (DateTime.TryParseExact(year + month + day + hour + minute + second, "yyyyMMddHHmmss",
                CultureInfo.InvariantCulture, DateTimeStyles.AssumeLocal, out var fromName) && Usable(fromName))
                return new DateTimeOffset(fromName);
        }
        return fallback;
    }

    private static bool Usable(DateTimeOffset? value) => value is { Year: >= 1971 and <= 9998 };

    [GeneratedRegex(@"^(?:CON|PRN|AUX|NUL|COM[1-9¹²³]|LPT[1-9¹²³])(?:[. ]|$)", RegexOptions.IgnoreCase | RegexOptions.CultureInvariant)]
    private static partial Regex ReservedName();

    [GeneratedRegex(@"(?<!\d)(?<year>19\d{2}|20\d{2})[-_]?(?<month>\d{2})[-_]?(?<day>\d{2})(?!\d)(?:[-_ T]+(?<hour>\d{2})[-_:.]?(?<minute>\d{2})[-_:.]?(?<second>\d{2}))?", RegexOptions.CultureInvariant)]
    private static partial Regex FileDate();
}

public readonly record struct PhoneFingerprint(string Device, string RelativePath, long Size, long ModifiedAt);
