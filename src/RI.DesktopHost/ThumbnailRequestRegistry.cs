namespace RI.DesktopHost;

// The browser's resource and message channels can deliver a cancellation in either order.
internal sealed class ThumbnailRequestRegistry
{
    private readonly Dictionary<Guid, ThumbnailRequest> _active = [];
    private readonly Dictionary<Guid, int> _early = [];
    private const int EarlyLimit = 256;

    internal ThumbnailRequest Begin(Guid? id, int priority, CancellationToken lifetime)
    {
        var request = new ThumbnailRequest(priority, lifetime);
        if (id is not Guid key) return request;
        if (_active.ContainsKey(key))
        {
            request.Cancel();
            return request;
        }
        _active.Add(key, request);
        if (_early.Remove(key, out var update)) Apply(request, update);
        return request;
    }

    internal void End(Guid? id, ThumbnailRequest request)
    {
        if (id is Guid key && _active.TryGetValue(key, out var current) && ReferenceEquals(current, request))
            _active.Remove(key);
        request.Dispose();
    }

    internal void Signal(Guid id, int priority)
    {
        if (_active.TryGetValue(id, out var request))
        {
            Apply(request, priority);
            return;
        }

        if (_early.TryGetValue(id, out var previous) && previous == 0) return;
        if (_early.Count >= EarlyLimit) _early.Remove(_early.Keys.First());
        _early[id] = priority;
    }

    private static void Apply(ThumbnailRequest request, int priority)
    {
        if (priority == 0) request.Cancel();
        else request.SetPriority(priority);
    }
}
