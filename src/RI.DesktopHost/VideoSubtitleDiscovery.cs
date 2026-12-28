using System.IO;
using System.Text;
using System.Text.RegularExpressions;

namespace RI.DesktopHost;

internal sealed record DiscoveredVideoSubtitle(string FileName, string Text);

internal static partial class VideoSubtitleDiscovery
{
    private const int MaxSubtitleBytes = 2 * 1024 * 1024;
    private static readonly UTF8Encoding StrictUtf8 = new(false, true);

    [GeneratedRegex("^[A-Za-z]{2,3}(?:[-_][A-Za-z0-9]{2,8})*$", RegexOptions.CultureInvariant)]
    private static partial Regex LanguageTag();

    internal static DiscoveredVideoSubtitle? Read(string videoPath)
    {
        var fullVideo = Path.GetFullPath(videoPath);
        var directory = Path.GetDirectoryName(fullVideo)!;
        var videoStem = Path.GetFileNameWithoutExtension(fullVideo);
        try
        {
            var candidates = Directory.EnumerateFiles(directory, videoStem + ".*", new EnumerationOptions
            {
                AttributesToSkip = FileAttributes.ReparsePoint,
                MatchCasing = MatchCasing.CaseInsensitive
            })
                .Select(path => (Path: path, Rank: Priority(Path.GetFileName(path), videoStem)))
                .Where(candidate => candidate.Rank >= 0)
                .OrderBy(candidate => candidate.Rank)
                .ThenBy(candidate => candidate.Path, StringComparer.OrdinalIgnoreCase);

            foreach (var candidate in candidates)
            {
                var path = Path.GetFullPath(candidate.Path);
                if (!string.Equals(Path.GetDirectoryName(path), directory, StringComparison.OrdinalIgnoreCase))
                    continue;
                if (ReadBoundedText(path) is { Length: > 0 } text)
                    return new DiscoveredVideoSubtitle(Path.GetFileName(path), text);
            }
        }
        catch (IOException) { }
        catch (UnauthorizedAccessException) { }

        return null;
    }

    internal static string[] Files(string video){
        var folder=Path.GetDirectoryName(video)!;
        var stem=Path.GetFileNameWithoutExtension(video);
        try{
            return Directory.EnumerateFiles(folder,stem+".*",new EnumerationOptions{
                    MatchCasing=MatchCasing.CaseInsensitive,AttributesToSkip=FileAttributes.ReparsePoint})
                .Where(f=>Priority(Path.GetFileName(f),stem)>=0)
                .OrderBy(f=>Priority(Path.GetFileName(f),stem)).Take(32).Select(f=>Path.GetFileName(f)).ToArray();
        }catch(Exception e)when(e is IOException or UnauthorizedAccessException){return [];}
    }
    internal static string ReadSelected(string video,string file){
        if(Path.GetFileName(file)!=file||file.IndexOfAny(Path.GetInvalidFileNameChars())>=0||
           !Files(video).Contains(file,StringComparer.OrdinalIgnoreCase))throw new InvalidDataException();
        return ReadBoundedText(Path.Combine(Path.GetDirectoryName(video)!,file))??throw new InvalidDataException();
    }

    private static int Priority(string name, string videoStem)
    {
        var formatRank = Path.GetExtension(name).ToLowerInvariant() switch
        {
            ".ass" or ".ssa" => 0,
            ".srt" => 2,
            ".vtt" => 4,
            _ => -1
        };
        if (formatRank < 0) return -1;
        var stem = Path.GetFileNameWithoutExtension(name);
        if (string.Equals(stem, videoStem, StringComparison.OrdinalIgnoreCase)) return formatRank;
        if (stem.Length <= videoStem.Length + 1 || stem[videoStem.Length] != '.'
            || !stem.StartsWith(videoStem, StringComparison.OrdinalIgnoreCase)
            || !LanguageTag().IsMatch(stem[(videoStem.Length + 1)..]))
            return -1;
        return formatRank + 1;
    }

    private static string? ReadBoundedText(string path)
    {
        try
        {
            if (File.GetAttributes(path).HasFlag(FileAttributes.ReparsePoint)) return null;
            using var stream = File.Open(path, FileMode.Open, FileAccess.Read, FileShare.Read);
            if (stream.Length is <= 0 or > MaxSubtitleBytes) return null;
            var bytes = new byte[(int)stream.Length];
            stream.ReadExactly(bytes);
            if (bytes.AsSpan().StartsWith(new byte[] { 0xff, 0xfe }))
                return Encoding.Unicode.GetString(bytes, 2, bytes.Length - 2);
            if (bytes.AsSpan().StartsWith(new byte[] { 0xfe, 0xff }))
                return Encoding.BigEndianUnicode.GetString(bytes, 2, bytes.Length - 2);
            try { return StrictUtf8.GetString(bytes).TrimStart('\uFEFF'); }
            catch (DecoderFallbackException)
            {
                return CodePagesEncodingProvider.Instance.GetEncoding(54936)?.GetString(bytes);
            }
        }
        catch (IOException) { return null; }
        catch (UnauthorizedAccessException) { return null; }
    }
}
