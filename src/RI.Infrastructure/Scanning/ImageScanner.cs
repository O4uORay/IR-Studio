using System.IO;
using RI.Core.Interfaces;

namespace RI.Infrastructure.Scanning;

public sealed class ImageScanner : IImageScanner
{
    private static readonly HashSet<string> SupportedExtensions = new(StringComparer.OrdinalIgnoreCase)
    {
        ".jpg", ".jpeg", ".png", ".webp", ".gif", ".bmp", ".tif", ".tiff", ".ico", ".heic", ".heif",
        ".mp4", ".mov", ".webm", ".mkv", ".avi", ".mp3", ".wav", ".flac", ".m4a", ".ogg",
    };

    public static string Filter=>string.Join(";",SupportedExtensions.Select(x=>"*"+x));
    public static bool Supports(string path)=>SupportedExtensions.Contains(Path.GetExtension(path));

    // Preserve the original extension and attribute filters. A bad subtree must not erase valid siblings.
    public List<string> ScanImport(string root, CancellationToken token, Action<int,int,int> report,
        out (int Skipped, int Errors) counts, bool recursive = true,
        Func<DirectoryInfo,bool>? visitDirectory = null)
    {
        var options = new EnumerationOptions {
            IgnoreInaccessible = false,
            AttributesToSkip = FileAttributes.Hidden | FileAttributes.System | FileAttributes.ReparsePoint
        };
        var files = new List<string>();
        var folders = new Stack<DirectoryInfo>();
        folders.Push(new DirectoryInfo(root));
        var skipped = 0;
        var errors = 0;
        while (folders.TryPop(out var dir))
        {
            if (token.IsCancellationRequested) break;
            try
            {
                if (visitDirectory != null && !visitDirectory(dir)) continue;
                foreach (var entry in dir.EnumerateFileSystemInfos("*", options))
                {
                    if (token.IsCancellationRequested) break;
                    if (entry is DirectoryInfo child) { if (recursive) folders.Push(child); }
                    else if (SupportedExtensions.Contains(entry.Extension)) files.Add(entry.FullName);
                    else skipped++;
                    report(files.Count, skipped, errors);
                }
            }
            catch (Exception ex) when (ex is IOException or UnauthorizedAccessException)
            {
                if (dir.Parent == null || dir.FullName == Path.GetFullPath(root)) throw;
                errors++;
                report(files.Count, skipped, errors);
            }
        }
        counts = (skipped, errors);
        return files;
    }

    public IReadOnlyList<string> FindImages(string folderPath, bool recursive)
    {
        _ = TryEnumerateFiles(folderPath, recursive, ignoreInaccessible: true, out var results);
        return results;
    }

    public bool TryFindImages(string folderPath, bool recursive, out IReadOnlyList<string> results)
        => TryEnumerateFiles(folderPath, recursive, ignoreInaccessible: false, out results);

    private static bool TryEnumerateFiles(string folderPath, bool recursive, bool ignoreInaccessible, out IReadOnlyList<string> files)
    {
        var options = new EnumerationOptions
        {
            RecurseSubdirectories = recursive,
            IgnoreInaccessible = ignoreInaccessible,
            AttributesToSkip = FileAttributes.Hidden | FileAttributes.System | FileAttributes.ReparsePoint,
        };

        var results = new List<string>();
        files = results;
        if (!Directory.Exists(folderPath)) return false;
        try
        {
            foreach (var file in Directory.EnumerateFiles(folderPath, "*.*", options))
            {
                if (SupportedExtensions.Contains(Path.GetExtension(file)))
                    results.Add(file);
            }
            return true;
        }
        catch (Exception ex) when (ex is UnauthorizedAccessException or IOException or DirectoryNotFoundException)
        {
            results.Clear();
            return false;
        }
    }
}
