using System.IO;

namespace RI.DesktopHost;

internal sealed class PhoneFingerprintIndex
{
    private readonly Dictionary<(string Path, long Size, long Time, bool Exact), List<string>> _paths = new();

    internal void Add(PhoneFingerprint item, string path, bool sameClock)
    {
        var time = sameClock ? item.ModifiedAt : item.ModifiedAt / 1000;
        var key = (item.RelativePath, item.Size, time, sameClock);
        if (!_paths.TryGetValue(key, out var candidates)) _paths[key] = candidates = [];
        candidates.Add(path);
    }

    internal bool ContainsExisting(PhoneFingerprint item) =>
        HasFile((item.RelativePath, item.Size, item.ModifiedAt, true)) ||
        item.ModifiedAt > 0 && HasFile((item.RelativePath, item.Size, item.ModifiedAt / 1000, false));

    private bool HasFile((string Path, long Size, long Time, bool Exact) key)
        => _paths.TryGetValue(key, out var paths) && paths.Exists(File.Exists);
}
