using System.Globalization;
using System.IO;
using System.Runtime.CompilerServices;
using System.Text;

namespace RI.DesktopHost;

internal static class AdbBatchScan
{
    internal const string Script = """
        cd /storage/emulated/0 || exit 41
        printf 'IRADB3\n'
        for root do
          [ -d "$root" ] || continue
          toybox find "$root" \( -type d \( -name '.*' -o -iname 'cache' \) -prune \) -o \
            -type f -exec toybox stat -c '%s %Y %n' -- {} + || exit 42
        done
        printf 'IRADB-END\n'
        """;

    internal static async IAsyncEnumerable<PhoneFile> Choose(Func<Task<List<PhoneFile>?>> batch,
        Func<IAsyncEnumerable<PhoneFile>> fallback, [EnumeratorCancellation] CancellationToken token)
    {
        var items = await batch();
        token.ThrowIfCancellationRequested();
        if (items is null)
        {
            await foreach (var item in fallback().WithCancellation(token)) yield return item;
            yield break;
        }
        foreach (var item in items)
        {
            token.ThrowIfCancellationRequested();
            yield return item;
        }
    }

    internal static async Task<List<PhoneFile>?> Read(Stream output, bool downloads, Action activity,
        CancellationToken token, Action<PhoneFile>? observed = null)
    {
        using var reader = new StreamReader(output, Encoding.UTF8, leaveOpen: true);
        if (await reader.ReadLineAsync(token) != "IRADB3") return null;
        var files = new List<PhoneFile>();
        var hidden = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        while (await reader.ReadLineAsync(token) is { } line)
        {
            if (line == "IRADB-END")
            {
                activity(); // A valid empty album set is a complete response.
                if (hidden.Count > 0) files.RemoveAll(file => IsHidden(file.RelativePath, hidden));
                return files;
            }

            var first = line.IndexOf(' ');
            var second = first < 0 ? -1 : line.IndexOf(' ', first + 1);
            if (second < 0 ||
                !long.TryParse(line.AsSpan(0, first), NumberStyles.None, CultureInfo.InvariantCulture, out var size) ||
                !long.TryParse(line.AsSpan(first + 1, second - first - 1), NumberStyles.Integer, CultureInfo.InvariantCulture, out var seconds))
                return null; // Includes filenames containing actual line breaks; the NUL protocol handles those.
            var path = line[(second + 1)..];
            if (!path.Contains('/')) return null;
            // A valid metadata record proves the process is advancing even when the file is filtered out.
            activity();
            var slash = path.LastIndexOf('/');
            if (path.AsSpan(slash + 1).Equals(".nomedia", StringComparison.OrdinalIgnoreCase))
                hidden.Add(path[..slash]);
            else if (size > 0 && PhoneImportRules.AllowMediaPath(path, downloads))
            {
                var file = new PhoneFile("/storage/emulated/0/" + path, path, size,
                    seconds is >= 0 and <= 253402300799L ? seconds * 1000 : 0, 0);
                files.Add(file);
                observed?.Invoke(file);
            }
        }
        return null;
    }

    private static bool IsHidden(string path, HashSet<string> hidden)
    {
        for (var separator = path.LastIndexOf('/'); separator > 0; separator = path.LastIndexOf('/', separator - 1))
            if (hidden.Contains(path[..separator])) return true;
        return false;
    }
}
