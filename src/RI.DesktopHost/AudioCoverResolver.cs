using System.Collections.Concurrent;
using System.IO;

namespace RI.DesktopHost;

internal static class AudioCoverResolver
{
    private static readonly string[] Extensions = [".jpg", ".jpeg", ".png", ".webp"];
    private static readonly ConcurrentDictionary<string, (long Until, string? Path)> Cache = new(StringComparer.OrdinalIgnoreCase);

    internal static bool Valid(string? path)
    {
        if (string.IsNullOrWhiteSpace(path) || !Path.IsPathFullyQualified(path) ||
            path.StartsWith(@"\\", StringComparison.Ordinal) || path.Contains(".."+Path.DirectorySeparatorChar) ||
            path.AsSpan(2).Contains(':') || !Extensions.Contains(Path.GetExtension(path), StringComparer.OrdinalIgnoreCase)) return false;
        try
        {
            return Path.GetFullPath(path).Equals(path, StringComparison.OrdinalIgnoreCase) &&
                File.Exists(path) && !File.GetAttributes(path).HasFlag(FileAttributes.ReparsePoint);
        }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException or ArgumentException) { return false; }
    }

    internal static string? Find(string audio)
    {
        if (!Path.IsPathFullyQualified(audio) || !File.Exists(audio) ||
            !Path.GetFullPath(audio).Equals(audio, StringComparison.OrdinalIgnoreCase) ||
            Path.GetDirectoryName(audio) is not { } folder) return null;
        var now = Environment.TickCount64;
        if (Cache.TryGetValue(folder, out var hit) && hit.Until > now)
        {
            if (hit.Path is null) return Probe(Path.GetFileNameWithoutExtension(audio));
            if (Valid(hit.Path)) return hit.Path;
        }
        var common = Probe("cover") ?? Probe("folder") ?? Probe("front") ?? Probe("album");
        if (Cache.Count >= 512) Cache.Clear();
        Cache[folder] = (now + 15000, common);
        return common ?? Probe(Path.GetFileNameWithoutExtension(audio));

        string? Probe(string stem)
        {
            foreach (var ext in Extensions)
            {
                var candidate = Path.Combine(folder, stem + ext);
                if (Valid(candidate)) return candidate;
            }
            return null;
        }
    }
}
