using System.IO;
namespace RI.DesktopHost;

internal static class MediaOutputPath
{
    internal static string Available(string directory, string stem, string extension)
    {
        var candidate = Path.Combine(directory, stem + extension);
        if (!File.Exists(candidate) && !Directory.Exists(candidate)) return candidate;
        for (var i = 1; i < 10_000; i++)
        {
            var next = Path.Combine(directory, $"{stem}_{i}{extension}");
            if (!File.Exists(next) && !Directory.Exists(next)) return next;
        }
        return Path.Combine(directory, $"{stem}_{Guid.NewGuid():N}{extension}");
    }
}
