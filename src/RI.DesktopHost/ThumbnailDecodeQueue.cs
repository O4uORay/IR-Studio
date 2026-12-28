namespace RI.DesktopHost;

internal sealed class ThumbnailRequest(int priority, CancellationToken lifetime) : IDisposable
{
    private readonly CancellationTokenSource _stop = CancellationTokenSource.CreateLinkedTokenSource(lifetime);
    private int _priority = priority;
    internal CancellationToken Token => _stop.Token;
    internal int Priority => Volatile.Read(ref _priority);

    internal void SetPriority(int value) => Volatile.Write(ref _priority, value);
    internal void Cancel() => _stop.Cancel();
    public void Dispose() => _stop.Dispose();
}

internal sealed class ThumbnailDecodeQueue(int capacity)
{
    private sealed class Flight(string key, Func<CancellationToken, string?> decode)
    {
        internal readonly string Key = key;
        internal readonly Func<CancellationToken, string?> Decode = decode;
        internal readonly HashSet<ThumbnailRequest> Subscribers = [];
        internal readonly CancellationTokenSource Stop = new();
        internal readonly TaskCompletionSource<string?> Result = new(TaskCreationOptions.RunContinuationsAsynchronously);
        internal LinkedListNode<Flight>? Pending;
    }

    private readonly object _gate = new();
    private readonly Dictionary<string, Flight> _flights = new(StringComparer.OrdinalIgnoreCase);
    private readonly LinkedList<Flight> _pending = new();
    private int _active;

    internal async Task<string?> GetAsync(string key, ThumbnailRequest request, Func<CancellationToken, string?> decode)
    {
        var token = request.Token;
        token.ThrowIfCancellationRequested();
        Flight flight;
        lock (_gate)
        {
            token.ThrowIfCancellationRequested();
            if (!_flights.TryGetValue(key, out flight!))
            {
                _flights[key] = flight = new Flight(key, decode);
                flight.Pending = _pending.AddLast(flight);
            }
            flight.Subscribers.Add(request);
            Drain();
        }

        using var cancellation = token.Register(() => Detach(flight, request));
        try { return await flight.Result.Task.WaitAsync(token).ConfigureAwait(false); }
        finally { Detach(flight, request); }
    }

    private void Detach(Flight flight, ThumbnailRequest request)
    {
        lock (_gate)
        {
            if (!flight.Subscribers.Remove(request) || flight.Subscribers.Count > 0 || !IsCurrent(flight)) return;
            _flights.Remove(flight.Key);
            flight.Stop.Cancel();
            if (flight.Pending is not { } node) return;
            _pending.Remove(node);
            flight.Pending = null;
            flight.Stop.Dispose();
        }
    }

    private bool IsCurrent(Flight flight) => _flights.TryGetValue(flight.Key, out var current) &&
        ReferenceEquals(flight, current);

    // Pending requests are FIFO within the highest current subscriber priority.
    private void Drain()
    {
        while (_active < capacity)
        {
            Flight? next = null;
            var bestPriority = 0;
            foreach (var flight in _pending)
            {
                var priority = flight.Subscribers.Where(item => !item.Token.IsCancellationRequested)
                    .Select(item => item.Priority).DefaultIfEmpty().Max();
                if (priority <= bestPriority) continue;
                next = flight;
                bestPriority = priority;
                if (priority == 2) break;
            }

            if (next is null) return;
            _pending.Remove(next.Pending!);
            next.Pending = null;
            _active++;
            _ = Task.Run(() => Run(next));
        }
    }

    private void Run(Flight flight)
    {
        var stop = flight.Stop.Token;
        try
        {
            stop.ThrowIfCancellationRequested();
            flight.Result.TrySetResult(flight.Decode(stop));
        }
        catch (OperationCanceledException) when (stop.IsCancellationRequested)
        {
            flight.Result.TrySetCanceled(stop);
        }
        catch (Exception ex) { flight.Result.TrySetException(ex); }
        finally
        {
            lock (_gate)
            {
                if (IsCurrent(flight)) _flights.Remove(flight.Key);
                flight.Stop.Dispose();
                _active--;
                Drain();
            }
        }
    }
}
