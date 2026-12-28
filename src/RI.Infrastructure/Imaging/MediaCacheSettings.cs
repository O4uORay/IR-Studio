using System.IO;
using RI.Infrastructure.Data;

namespace RI.Infrastructure.Imaging;

public sealed record MediaCacheStatus(string Path, long Bytes, int Failed)
{
    public string Source { get; init; } = "profile";
    public string? RequestedPath { get; init; }
}

public sealed record WebThumbnailCache(string Root, string Directory, string Host);

public static class MediaCacheSettings
{
    private const string Setting = "MediaCachePathV1";
    private const string Marker = "IR.MediaCache.V1";
    private static readonly object Gate = new();
    private sealed record Location(string Path, string Source, string? RequestedPath = null);
    private static string? _appRoot, _installationCache;
    private static string? _userRoot;
    private static readonly Lazy<string> ProfileId = new(() =>
        Convert.ToHexString(System.Security.Cryptography.SHA256.HashData(
            System.Text.Encoding.UTF8.GetBytes(Path.TrimEndingDirectorySeparator(
                Path.GetFullPath(DatabaseFactory.DataDirectory)).ToUpperInvariant()))));
    internal const string WebDirectory = "web-v3";
    internal const string VideoPreviewDirectory = "video-preview-v1";
    private static Location? _selected;
    private static WebThumbnailCache? _webCache;

    public static WebThumbnailCache GetWebCache()
    {
        lock (Gate)
        {
            if (_webCache is not null) return _webCache;
            var root = Root;
            CheckBoundary(root);
            if (!Owns(root)) throw new IOException("当前目录缺少 IR 缓存标记，请重新选择位置。");
            var directory = Directory.CreateDirectory(Path.Combine(root, WebDirectory));
            if ((directory.Attributes & FileAttributes.ReparsePoint) != 0 ||
                directory.EnumerateFileSystemInfos().Any(entry => entry is not FileInfo file || !IsThumbnail(file)))
                throw new IOException("网页缩略图目录中有不受支持的文件。");
            return _webCache = new(root, directory.FullName, $"ir-thumbnails-{Guid.NewGuid():N}.invalid");
        }
    }

    public static bool CommitWebThumbnail(WebThumbnailCache cache, string pending, string destination,
        CancellationToken cancellation)
    {
        lock (Gate)
        {
            cancellation.ThrowIfCancellationRequested();
            if (!ReferenceEquals(cache, _webCache)) return false;
            File.Move(pending, destination, overwrite: true);
            return true;
        }
    }

    public static string GetVideoPreviewFile(WebThumbnailCache cache, FileInfo source)
        => GetVideoPreviewFile(cache, source, 800);

    /// <summary>Cache key variant 481 isolates dense-keyframe (GOP=1s) hover/scrub previews from legacy long-GOP files.</summary>
    public static string GetVideoHoverPreviewFile(WebThumbnailCache cache, FileInfo source)
        => GetVideoPreviewFile(cache, source, 481);

    private static string GetVideoPreviewFile(WebThumbnailCache cache, FileInfo source, int variant)
    {
        lock (Gate)
        {
            if (!ReferenceEquals(cache, _webCache)) throw new IOException("缓存位置已变更。");
            var directory = Directory.CreateDirectory(Path.Combine(cache.Root, VideoPreviewDirectory));
            if ((directory.Attributes & FileAttributes.ReparsePoint) != 0)
                throw new IOException("视频预览缓存不能经过目录联接。");
            var key = WicThumbnailService.ThumbnailKey(source.FullName, source.LastWriteTimeUtc.Ticks, source.Length, variant);
            return Path.Combine(directory.FullName, key + ".mp4");
        }
    }

    public static bool CommitVideoPreview(WebThumbnailCache cache, string pending, string destination, CancellationToken cancellation)
        => CommitWebThumbnail(cache, pending, destination, cancellation);

    private static bool IsVideoPreview(FileInfo file) =>
        (file.Attributes & FileAttributes.ReparsePoint) == 0 &&
        file.Extension.Equals(".mp4", StringComparison.OrdinalIgnoreCase) &&
        Path.GetFileNameWithoutExtension(file.Name) is { Length: 40 } key && key.All(Uri.IsHexDigit);

    private static bool IsThumbnail(FileInfo file) =>
        (file.Attributes & FileAttributes.ReparsePoint) == 0 &&
        file.Extension.Equals(".jpg", StringComparison.OrdinalIgnoreCase) &&
        Path.GetFileNameWithoutExtension(file.Name) is { Length: 40 } key && key.All(Uri.IsHexDigit);

    // The desktop host opts in once, before its first cache request. Isolated tests
    // and non-desktop consumers retain their private database-adjacent scratch root.
    public static void ConfigureApplication(string applicationDirectory, string localAppData, string? initialCache = null)
    {
        lock (Gate)
        {
            if (_selected is not null) throw new InvalidOperationException("Cache already active.");
            _installationCache = initialCache;
            _appRoot = Path.Combine(Path.GetFullPath(applicationDirectory), "Cache");
            _userRoot = string.IsNullOrWhiteSpace(localAppData) ? null :
                Path.Combine(Path.GetFullPath(localAppData), "IR Studio", "Cache");
        }
    }

    private static string ProfileRoot => Path.Combine(DatabaseFactory.DataDirectory, "ThumbCache");
    private static string OwnerMarker => "IR.MediaCache.V2:" + ProfileId.Value;
    public static string Root => Current.Path;

    private static Location Current
    {
        get
        {
            if (Volatile.Read(ref _selected) is { } value) return value;
            lock (Gate)
            {
                if (_selected is not null) return _selected;
                var saved = new SettingsStore().Get(Setting);
                var next = Resolve(saved);
                Volatile.Write(ref _selected, next);
                return next;
            }
        }
    }

    private static Location Resolve(string? saved)
    {
        // An explicit reset persists an empty value, so it supersedes the installer's first choice.
        var firstChoice = saved is null && _installationCache is not null;
        if (firstChoice) saved = _installationCache;
        var custom = !string.IsNullOrWhiteSpace(saved);
        var path = custom ? saved! : _appRoot;
        if (path is null) return new(ProfileRoot, "profile");
        try
        {
            if (!Path.IsPathFullyQualified(path)) throw new IOException("Invalid cache path.");
            path = Path.GetFullPath(path);
            // Never recreate a missing custom drive or adopt an unrelated directory.
            Prepare(path, create: !custom || firstChoice && Directory.Exists(path));
            return new(path, custom ? "custom" : "app");
        }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException or ArgumentException or NotSupportedException)
        {
            if (_userRoot is null)
            {
                CheckBoundary(ProfileRoot);
                return new(ProfileRoot, "fallback", path);
            }
            var fallback = Path.Combine(_userRoot, ProfileId.Value[..24]);
            Prepare(fallback, create: true);
            return new(fallback, "fallback", path);
        }
    }

    private static void Prepare(string path, bool create)
    {
        CheckBoundary(path);
        if (!Owns(path))
        {
            if (!create || Directory.Exists(path) && Directory.EnumerateFileSystemEntries(path).Any())
                throw new IOException("Cannot use a folder containing unrelated files.");
            Directory.CreateDirectory(path);
            CheckBoundary(path);
            using var file = new FileStream(Path.Combine(path, ".ir-cache"), FileMode.CreateNew, FileAccess.Write);
            using var writer = new StreamWriter(file);
            writer.Write(OwnerMarker);
        }
        // Probe only our own randomly named file; no previous data is moved or erased.
        using var probe = new FileStream(Path.Combine(path, ".probe-" + Guid.NewGuid().ToString("N")),
            FileMode.CreateNew, FileAccess.Write, FileShare.None, 1, FileOptions.DeleteOnClose);
        probe.WriteByte(0);
    }

    public static MediaCacheStatus Choose(string parent)
    {
        lock (Gate)
        {
            if (!Path.IsPathFullyQualified(parent)) throw new IOException("Invalid cache path.");
            var path = Path.Combine(Path.GetFullPath(parent), "IR-Cache");
            Prepare(path, create: true);
            return Select(new(path, "custom"), path);
        }
    }

    public static MediaCacheStatus Reset()
    {
        lock (Gate) return Select(Resolve(null), "");
    }

    private static MediaCacheStatus Select(Location next, string saved)
    {
        new SettingsStore().Set(Setting, saved);
        Volatile.Write(ref _selected, next);
        _webCache = null;
        return Inspect(false);
    }

    private static MediaCacheStatus Describe(Location location, long bytes, int failed) =>
        new(location.Path, bytes, failed) { Source = location.Source, RequestedPath = location.RequestedPath };

    public static MediaCacheStatus Inspect(bool clear)
    {
        lock (Gate)
        {
            if (clear) _webCache = null;
            var root = Root;
            CheckBoundary(root);
            if (!Directory.Exists(root)) return Describe(Current, 0, 0);
            if (!Owns(root)) throw new IOException("当前目录缺少 IR 缓存标记，请重新选择位置。");
            long bytes = 0;
            var failed = 0;
            foreach (var directory in new DirectoryInfo(root).EnumerateDirectories())
            {
                var name = directory.Name.StartsWith("v2-", StringComparison.Ordinal) ? directory.Name[3..] : directory.Name;
                var videoPreview = directory.Name == VideoPreviewDirectory;
                if ((!videoPreview && directory.Name != WebDirectory && (!int.TryParse(name, out var size) || size <= 0)) ||
                    (directory.Attributes & FileAttributes.ReparsePoint) != 0) continue;
                foreach (var file in directory.EnumerateFiles(videoPreview ? "*.mp4" : "*.jpg"))
                {
                    try
                    {
                        if (!(videoPreview ? IsVideoPreview(file) : IsThumbnail(file))) continue;
                        var length = file.Length;
                        if (clear) file.Delete();
                        else bytes += length;
                    }
                    catch (FileNotFoundException) { }
                    catch (IOException) { failed++; }
                    catch (UnauthorizedAccessException) { failed++; }
                }
            }
            return Describe(Current, bytes, failed);
        }
    }

    internal static string[] GetOwnedDerivedMediaDirectories()
    {
        lock (Gate)
        {
            var root = Root;
            CheckBoundary(root);
            if (!Directory.Exists(root) || !Owns(root)) return [];
            return new DirectoryInfo(root).EnumerateDirectories()
                .Where(directory => (directory.Attributes & FileAttributes.ReparsePoint) == 0 &&
                    (directory.Name == WebDirectory || directory.Name == VideoPreviewDirectory ||
                     int.TryParse(directory.Name.StartsWith("v2-", StringComparison.Ordinal) ? directory.Name[3..] : directory.Name,
                         out var size) && size > 0))
                .Select(directory => directory.FullName).ToArray();
        }
    }

    private static bool Owns(string path)
    {
        if (path.Equals(ProfileRoot, StringComparison.OrdinalIgnoreCase)) return true;
        var marker = new FileInfo(Path.Combine(path, ".ir-cache"));
        if (!marker.Exists || (marker.Attributes & FileAttributes.ReparsePoint) != 0 || marker.Length > 128)
            return false;
        var id = File.ReadAllText(marker.FullName);
        if (id == OwnerMarker) return true;
        // Honor legacy unscoped markers only for this profile's existing selection.
        return id == Marker && Path.GetFileName(path).Equals("IR-Cache", StringComparison.OrdinalIgnoreCase) &&
            path.Equals(new SettingsStore().Get(Setting), StringComparison.OrdinalIgnoreCase);
    }

    private static void CheckBoundary(string path)
    {
        for (DirectoryInfo? current = new DirectoryInfo(path); current is not null; current = current.Parent)
        {
            try
            {
                if ((File.GetAttributes(current.FullName) & FileAttributes.ReparsePoint) != 0)
                    throw new IOException("缓存位置不能经过符号链接或目录联接。");
            }
            catch (FileNotFoundException) { }
            catch (DirectoryNotFoundException) { }
        }
        if ((!path.Equals(ProfileRoot, StringComparison.OrdinalIgnoreCase) && Overlaps(path, DatabaseFactory.DataDirectory)) ||
            new LibraryRepository().GetFolders().Any(folder => Overlaps(folder.Path, path)))
            throw new IOException("缓存位置不能和数据库或已登记的素材目录重叠。");
    }

    private static bool Overlaps(string a, string b)
    {
        static string Key(string path) => Path.EndsInDirectorySeparator(path = Path.GetFullPath(path))
            ? path : path + Path.DirectorySeparatorChar;
        var first = Key(a);
        var second = Key(b);
        return first.StartsWith(second, StringComparison.OrdinalIgnoreCase) ||
            second.StartsWith(first, StringComparison.OrdinalIgnoreCase);
    }
}
