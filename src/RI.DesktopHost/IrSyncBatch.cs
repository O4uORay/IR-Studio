using System.IO;
using System.Text.Json;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Http.Features;

namespace RI.DesktopHost;

internal sealed record IrSyncBatchStatus(string Id, string Phase, int Total, int Imported, int Skipped,
    long TotalBytes, long ReceivedBytes);

internal sealed partial class IrSyncServer
{
    private sealed record BatchRequest(string Id, string Phase, int Total, int Skipped, long Bytes);

    // Counts are session-local. Only the recipient's successful commits can
    // advance Imported. Received bytes alone cannot signal success.
    private sealed class Batch(string id, int total)
    {
        public readonly string Id = id;
        public readonly int Total = total;
        public string Phase = "checking";
        public int Imported, Skipped;
        public long TotalBytes, ReceivedBytes;
        public long LastActivity = Environment.TickCount64;
        public bool Running => Phase is "checking" or "receiving";
        public void Touch() => Interlocked.Exchange(ref LastActivity, Environment.TickCount64);
        public void Expire()
        {
            if (Running && Environment.TickCount64 - Interlocked.Read(ref LastActivity) > 90_000)
                Phase = "interrupted";
        }
        public IrSyncBatchStatus Read()
        {
            Expire();
            return new(Id, Phase, Total, Imported, Skipped, TotalBytes, Interlocked.Read(ref ReceivedBytes));
        }
    }

    private Batch? _batch;

    private async Task BatchMessage(HttpContext context, CancellationToken cancel)
    {
        var request=context.Request;
        if (request.ContentLength is <= 0 or > 2048) { context.Response.StatusCode=400; return; }
        // HttpClient may use chunked encoding. Cap the stream even when the
        // Content-Length header is not set.
        var limit=context.Features.Get<IHttpMaxRequestBodySizeFeature>();
        if(limit is { IsReadOnly:false }) limit.MaxRequestBodySize=2048;
        else if(request.ContentLength==null) { context.Response.StatusCode=411; return; }
        var msg=await JsonSerializer.DeserializeAsync<BatchRequest>(request.Body,Json,cancel);
        if (msg == null || !Guid.TryParseExact(msg.Id,"N",out _) ||
            msg.Total is <= 0 or > 10_000_000 || msg.Skipped<0 || msg.Skipped>msg.Total ||
            msg.Bytes<0 || msg.Bytes>MaximumFile*(msg.Total-msg.Skipped))
        {
            context.Response.StatusCode=400;
            return;
        }
        bool accepted;
        lock (_gate) accepted = ApplyBatch(msg);
        if (!accepted) { context.Response.StatusCode=409; return; }
        await context.Response.WriteAsJsonAsync(new { accepted=true },cancel);
    }

    private bool ApplyBatch(BatchRequest msg)
    {
        var batch = _batch;
        batch?.Expire();
        if (msg.Phase=="start")
        {
            if (batch is { Running:true } || _active>0) return false;
            _batch=new Batch(msg.Id,msg.Total);
            return true;
        }
        if (batch == null || batch.Id!=msg.Id || batch.Total!=msg.Total || !batch.Running) return false;
        switch (msg.Phase)
        {
            case "ready" when batch.Phase=="checking" && (msg.Skipped==msg.Total || msg.Bytes>0):
                batch.Phase="receiving";
                batch.Skipped=msg.Skipped;
                batch.TotalBytes=msg.Bytes;
                break;
            case "complete" when batch.Phase=="receiving":
                batch.Phase=batch.Imported+batch.Skipped==batch.Total ? "complete" : "failed";
                break;
            case "canceled":
            case "failed":
                batch.Phase=msg.Phase;
                break;
            default: return false;
        }
        batch.Touch();
        return true;
    }

    private void RecordReceipt(Batch? batch, bool existing)
    {
        if (batch == null) return;
        lock (_gate)
        {
            if (existing) batch.Skipped++;
            else batch.Imported++;
            batch.Touch();
        }
    }
}
