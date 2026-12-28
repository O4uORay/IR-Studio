using RI.DesktopHost;

internal static class ThumbnailDecodeSmoke
{
    internal static int Run()
    {
        RunAsync().GetAwaiter().GetResult();
        Console.WriteLine("THUMBNAIL_DECODE_QUEUE=PASS");
        return 0;
    }

    private static async Task RunAsync()
    {
        using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(8));
        var queue = new ThumbnailDecodeQueue(1);
        using var visible = new ThumbnailRequest(2, timeout.Token);
        using var prefetch = new ThumbnailRequest(1, timeout.Token);
        using var offscreen = new ThumbnailRequest(1, timeout.Token);
        using var promoted = new ThumbnailRequest(1, timeout.Token);
        using var firstSubscriber = new ThumbnailRequest(1, timeout.Token);
        using var started = new ManualResetEventSlim();
        using var finish = new ManualResetEventSlim();
        int decodes = 0;
        var first = queue.GetAsync("same", firstSubscriber, stop =>
        {
            started.Set();
            finish.Wait(stop);
            return Interlocked.Increment(ref decodes).ToString();
        });
        started.Wait(timeout.Token);
        var second = queue.GetAsync("same", visible, _ => throw new Exception("Duplicate decode"));
        firstSubscriber.Cancel();
        var cancelled = queue.GetAsync("cancelled", offscreen, _ => throw new Exception("Offscreen request started"));
        offscreen.Cancel();
        var order = new System.Collections.Concurrent.ConcurrentQueue<string>();
        var waitingPrefetch = queue.GetAsync("prefetch", prefetch, _ => { order.Enqueue("prefetch"); return "ok"; });
        var waitingVisible = queue.GetAsync("promoted", promoted, _ => { order.Enqueue("visible"); return "ok"; });
        promoted.SetPriority(2);
        try
        {
            await AssertCancelled(first);
            await AssertCancelled(cancelled);
        }
        finally { finish.Set(); }
        if (await second.WaitAsync(timeout.Token) != "1" || decodes != 1)
            throw new InvalidOperationException("Shared decode was cancelled or executed twice.");
        await Task.WhenAll(waitingPrefetch, waitingVisible).WaitAsync(timeout.Token);
        if (!order.SequenceEqual(new[] { "visible", "prefetch" }))
            throw new InvalidOperationException("Promoted request did not overtake prefetch.");

        using var running = new ThumbnailRequest(1, timeout.Token);
        using var decoding = new ManualResetEventSlim();
        var acknowledged = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        var work = queue.GetAsync("active", running, stop =>
        {
            decoding.Set();
            stop.WaitHandle.WaitOne(TimeSpan.FromSeconds(5));
            if (stop.IsCancellationRequested) acknowledged.TrySetResult();
            stop.ThrowIfCancellationRequested();
            throw new InvalidOperationException("Decode did not observe cancellation.");
        });
        decoding.Wait(timeout.Token);
        running.Cancel();
        await AssertCancelled(work);
        await acknowledged.Task.WaitAsync(timeout.Token);
    }

    private static async Task AssertCancelled(Task<string?> work)
    {
        try { await work; }
        catch (OperationCanceledException) { return; }
        throw new InvalidOperationException("Subscriber did not observe cancellation.");
    }
}
