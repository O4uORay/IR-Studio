using System.IO;
using System.Text.Json;
using RI.Infrastructure.Data;
using static RI.Infrastructure.Data.SimilarityIndex;

namespace RI.DesktopHost;

internal sealed class DedupeSession
{
    private readonly SemaphoreSlim gate = new(1);
    private CancellationTokenSource? active;
    private int done, total;
    private Match[] results = [];
    private int revision;
    private Stats stats = new(0,0,0,0);

    public object Progress() => new { done = Volatile.Read(ref done), total = Volatile.Read(ref total) };
    public void Cancel()
    {
        active?.Cancel();
        results = [];
        revision++;
    }

    public async Task<object> Run(JsonElement args)
    {
        var excluded = args.GetProperty("excluded").EnumerateArray().Select(x=>x.GetInt64()).ToHashSet();
        long seed = args.GetProperty("seed").GetInt64();
        int threshold = Math.Clamp(args.GetProperty("threshold").GetInt32(), seed==0 ? 85 : 55, 100);
        Cancel();
        var source = active = new CancellationTokenSource();
        var token = source.Token;
        bool entered = false;
        try
        {
            await gate.WaitAsync(token);
            entered = true;
            done = total = 0;
            var output = await Task.Run(() =>
            {
                stats = Scan((n,count)=>{Volatile.Write(ref total,count); Volatile.Write(ref done,n);},token,excluded:excluded);
                token.ThrowIfCancellationRequested();
                var matches = Find(Load(excluded),seed,threshold,token);
                // Recheck filesystem presence only for displayed candidates, outside the UI thread.
                var exists = new Dictionary<long,bool>();
                bool Present(Asset a)
                {
                    token.ThrowIfCancellationRequested();
                    if (!exists.TryGetValue(a.Id, out bool ok)) exists[a.Id] = ok = File.Exists(a.Path);
                    return ok;
                }
                return matches.Where(m=>Present(m.Keep) && Present(m.Copy)).ToArray();
            },token);
            token.ThrowIfCancellationRequested();
            results = output;
            return Summary();
        }
        finally
        {
            if (entered) gate.Release();
            if (ReferenceEquals(active, source)) active = null;
            source.Dispose();
        }
    }

    private object Summary() => new { revision, count=results.Length, groups=results.Select(x=>x.Keep.Id).Distinct().Count(), stats };

    // Invalidate pairs by stable IDs only after the caller has refreshed the real library.
    // The session has no file mutation or DB deletion authority.
    public object Prune(JsonElement args)
    {
        if (args.GetProperty("revision").GetInt32() != revision || active != null)
            throw new InvalidOperationException(global::IRSnap.InterfaceLanguage.Text("请重新扫描", "Scan again"));
        var ids = args.GetProperty("ids").EnumerateArray().Select(a => a.GetInt64()).ToHashSet();
        var retained = results.Where(m => !ids.Contains(m.Keep.Id) && !ids.Contains(m.Copy.Id)).ToArray();
        if (retained.Length != results.Length) { results = retained; revision++; }
        return Summary();
    }

    public object Page(JsonElement args, Func<string,int?,long?,string> url)
    {
        if (args.GetProperty("revision").GetInt32()!=revision) throw new InvalidOperationException(global::IRSnap.InterfaceLanguage.Text("请重新扫描", "Scan again"));
        object Map(Asset a) => new { a.Id, a.Path, a.Width, a.Height, a.Ai, a.Bytes,
            name=Path.GetFileName(a.Path), thumb=url(a.Path,640,null), preview=url(a.Path,null,null) };
        var offset = Math.Clamp(args.GetProperty("offset").GetInt32(),0,results.Length);
        return results.Skip(offset).Take(12).Select(m=>new {keep=Map(m.Keep),copy=Map(m.Copy),m.Score}).ToArray();
    }
}
