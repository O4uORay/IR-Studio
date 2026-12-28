using System.IO;

namespace RI.DesktopHost;

/// <summary>Debounces deletion notifications, including removal of registered roots.</summary>
internal sealed class LibraryIndexWatcher(Action<IReadOnlyCollection<string>?> reconcile) : IDisposable
{
    private readonly object _gate = new();
    private readonly Dictionary<(string Path, bool Recursive), FileSystemWatcher> _watchers = new();
    private readonly HashSet<string> _pending = new(StringComparer.OrdinalIgnoreCase);
    private string[] _roots = [];
    private bool _fullCheck;
    private bool _disposed;
    private System.Threading.Timer? _debounce;

    internal void Update(IEnumerable<string> roots)
    {
        lock (_gate)
        {
            if (_disposed) return;
            _roots = roots.ToArray();
            var desired = new HashSet<(string Path, bool Recursive)>();
            foreach (var root in _roots)
            {
                if (Directory.Exists(root)) desired.Add((root, true));
                var parent = Path.GetDirectoryName(Path.TrimEndingDirectorySeparator(root));
                if (parent is not null && Directory.Exists(parent)) desired.Add((parent, false));
            }
            foreach (var key in _watchers.Keys.Except(desired).ToArray())
            {
                _watchers[key].Dispose();
                _watchers.Remove(key);
            }
            foreach (var key in desired)
            {
                if (_watchers.ContainsKey(key)) continue;
                FileSystemWatcher? watcher = null;
                try
                {
                    watcher = new FileSystemWatcher(key.Path)
                    {
                        IncludeSubdirectories = key.Recursive,
                        NotifyFilter = NotifyFilters.FileName | NotifyFilters.DirectoryName
                    };
                    watcher.Deleted += (_, eventArgs) => Queue(eventArgs.FullPath);
                    watcher.Renamed += (_, eventArgs) => Queue(eventArgs.OldFullPath);
                    watcher.Error += (_, _) => Queue(null);
                    watcher.EnableRaisingEvents = true;
                    _watchers.Add(key, watcher);
                }
                catch (Exception ex) when (ex is IOException or ArgumentException or UnauthorizedAccessException)
                {
                    watcher?.Dispose();
                }
            }
        }
    }

    private void Queue(string? path)
    {
        lock (_gate)
        {
            if (_disposed) return;
            if (path is null) _fullCheck = true;
            else
            {
                if (!_roots.Any(root => MissingLibraryIndex.ContainsPath(root, path) ||
                    MissingLibraryIndex.ContainsPath(path, root))) return;
                _pending.Add(path);
            }
            _debounce ??= new System.Threading.Timer(_ => Flush());
            _debounce.Change(260, Timeout.Infinite);
        }
    }

    private void Flush()
    {
        string[]? paths;
        lock (_gate)
        {
            if (_disposed || (!_fullCheck && _pending.Count == 0)) return;
            paths = _fullCheck ? null : _pending.ToArray();
            _fullCheck = false;
            _pending.Clear();
        }
        try { reconcile(paths); }
        catch (Exception ex) { App.Trace($"外部文件变动校验失败：{ex.GetType().Name}"); }
    }

    public void Dispose()
    {
        lock (_gate)
        {
            if (_disposed) return;
            _disposed = true;
            _debounce?.Dispose();
            foreach (var watcher in _watchers.Values) watcher.Dispose();
            _watchers.Clear();
        }
    }
}
