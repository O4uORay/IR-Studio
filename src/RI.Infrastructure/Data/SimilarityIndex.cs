using System.IO;
using Microsoft.Data.Sqlite;
using RI.Infrastructure.Imaging;

namespace RI.Infrastructure.Data;

public sealed class SimilarityIndex
{
    const int Version = 1;
    const string Valid = """
        i.status=0 AND i.hidden=0 AND f.is_enabled=1 AND i.size_bytes>0
        AND lower(i.ext) IN ('.jpg','.jpeg','.png','.webp','.gif','.bmp','.tif','.tiff','.ico','.heic','.heif')
        """;
    static readonly string Current = $"h.asset_id=i.id AND h.file_path=i.path AND h.file_size=i.size_bytes AND h.mtime_utc=i.mtime AND h.algo_version={Version}";
    public sealed record Asset(long Id, string Path, long Bytes, int Width, int Height, string Ai, VisualHash Hash);
    public sealed record Match(Asset Keep, Asset Copy, int Score);
    public sealed record Stats(int Total, int Cached, int Originals, int Failed);
    private sealed record Job(long Id, string Path, long Size, long Time);

    public static Stats Scan(Action<int,int> progress, CancellationToken token, Action<string>? trace = null, HashSet<long>? excluded = null)
    {
        using var db = DatabaseFactory.Open();
        using var cmd = db.CreateCommand();
        cmd.CommandText = $"""
            PRAGMA synchronous=NORMAL;
            CREATE TABLE IF NOT EXISTS asset_perceptual_hashes(
              asset_id INTEGER PRIMARY KEY REFERENCES images(id) ON DELETE CASCADE,
              file_path TEXT NOT NULL,file_size INTEGER NOT NULL,mtime_utc INTEGER NOT NULL,
              algo_version INTEGER NOT NULL,phash INTEGER,dhash INTEGER,crop_p INTEGER,crop_d INTEGER,tone INTEGER,indexed_at INTEGER);
            DELETE FROM asset_perceptual_hashes AS h WHERE NOT EXISTS(
              SELECT 1 FROM images i JOIN folders f ON f.id=i.folder_id WHERE {Current} AND {Valid});
            SELECT i.id,i.path,i.size_bytes,i.mtime FROM images i JOIN folders f ON f.id=i.folder_id
              LEFT JOIN asset_perceptual_hashes h ON h.asset_id=i.id WHERE h.asset_id IS NULL AND {Valid};
            """;
        List<Job> jobs = [];
        using (var reader = cmd.ExecuteReader())
            while (reader.Read()) if (excluded?.Contains(reader.GetInt64(0)) != true) jobs.Add(new(reader.GetInt64(0), reader.GetString(1), reader.GetInt64(2), reader.GetInt64(3)));
        progress(0, jobs.Count);
        if (jobs.Count == 0) return new(0,0,0,0);
        string? cache = null;
        try { cache = MediaCacheSettings.GetWebCache().Directory; }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException) { }
        int cached = 0, originals = 0, done = 0;
        var options = new ParallelOptions { MaxDegreeOfParallelism = Math.Clamp(Environment.ProcessorCount-2,1,10), CancellationToken = token };
        using var large = new SemaphoreSlim(1);
        cmd.CommandText = $"""
            INSERT OR REPLACE INTO asset_perceptual_hashes
            SELECT id,path,size_bytes,mtime,{Version},$p,$d,$cp,$cd,$tone,unixepoch()
            FROM images WHERE id=$id AND path=$path AND size_bytes=$size AND mtime=$time;
            """;
        foreach (var name in new[]{"$p","$d","$cp","$cd","$tone","$id","$path","$size","$time"})
            cmd.Parameters.Add(name, name == "$path" ? SqliteType.Text : SqliteType.Integer);
        cmd.Prepare();
        long readMs=0, writeMs=0;
        var timer = new System.Diagnostics.Stopwatch();
        foreach (var batch in jobs.Chunk(4096))
        {
            timer.Restart();
            var output = new VisualHash?[batch.Length];
            Parallel.For(0, batch.Length, options, i =>
            {
                var job = batch[i];
                try
                {
                    var file = new FileInfo(job.Path);
                    if (!file.Exists || file.Length != job.Size || file.LastWriteTimeUtc.Ticks != job.Time) return;
                    if (cache != null)
                    foreach (int edge in new[]{640,800})
                    {
                        var path = Path.Combine(cache, WicThumbnailService.ThumbnailKey(job.Path, job.Time, job.Size, edge)+".jpg");
                        if (!File.Exists(path)) continue;
                        try
                        {
                            output[i] = VisualHash.Read(path);
                            Interlocked.Increment(ref cached);
                            return;
                        }
                        catch (Exception e) when (e is IOException or InvalidDataException or UnauthorizedAccessException or ArgumentException) { }
                    }
                    large.Wait(token);
                    try { output[i] = VisualHash.Read(job.Path); Interlocked.Increment(ref originals); }
                    finally { large.Release(); }
                }
                catch (Exception e) when (e is IOException or InvalidDataException or UnauthorizedAccessException or ArgumentException) { }
                finally { progress(Interlocked.Increment(ref done), jobs.Count); }
            });
            readMs += timer.ElapsedMilliseconds;
            timer.Restart();
            using var tx = db.BeginTransaction();
            cmd.Transaction = tx;
            for (int i=0; i<batch.Length; i++)
            {
                if (output[i] is not VisualHash hash) continue;
                var job = batch[i];
                var p = cmd.Parameters;
                p[0].Value = (long)hash.P; p[1].Value = (long)hash.D;
                p[2].Value = (long)hash.CropP; p[3].Value = (long)hash.CropD;
                p[4].Value = hash.Tone; p[5].Value = job.Id; p[6].Value = job.Path;
                p[7].Value = job.Size; p[8].Value = job.Time;
                cmd.ExecuteNonQuery();
            }
            tx.Commit();
            writeMs += timer.ElapsedMilliseconds;
            if (done==jobs.Count || done%4096==0) trace?.Invoke($"DONE={done} READ_HASH_MS={readMs} WRITE_MS={writeMs}");
        }
        return new(jobs.Count,cached,originals,jobs.Count-cached-originals);
    }

    public static Asset[] Load(HashSet<long> excluded)
    {
        using var db = DatabaseFactory.Open();
        using var cmd = db.CreateCommand();
        cmd.CommandText = $"""
            SELECT i.id,i.path,i.size_bytes,coalesce(i.width,0),coalesce(i.height,0),
              CASE WHEN length(trim(m.workflow_json))>2 THEN 'ComfyUI'
                   WHEN length(trim(m.prompt))>0 OR length(trim(m.model))>0 THEN 'AI'
                   WHEN m.parse_status='no_metadata' THEN '未发现' ELSE '待确认' END,
              h.phash,h.dhash,h.crop_p,h.crop_d,h.tone
            FROM asset_perceptual_hashes h JOIN images i ON {Current} JOIN folders f ON f.id=i.folder_id
            LEFT JOIN image_metadata m ON m.path=i.path WHERE {Valid}

            """;
        using var r = cmd.ExecuteReader();
        List<Asset> result = [];
        while (r.Read())
        {
            if (excluded.Contains(r.GetInt64(0))) continue;
            result.Add(new(r.GetInt64(0),r.GetString(1),r.GetInt64(2),r.GetInt32(3),r.GetInt32(4),r.GetString(5),
                new((ulong)r.GetInt64(6),(ulong)r.GetInt64(7),(ulong)r.GetInt64(8),(ulong)r.GetInt64(9),r.GetInt32(10))));
        }
        // Sort compact keys in memory rather than spilling rows containing paths to a temp file.
        return result.OrderByDescending(a => a.Ai == "ComfyUI" ? 2 : a.Ai == "AI" ? 1 : 0)
            .ThenByDescending(a => (long)a.Width * a.Height)
            .ThenByDescending(a => a.Path.EndsWith(".png", StringComparison.OrdinalIgnoreCase) ||
                                   a.Path.EndsWith(".bmp", StringComparison.OrdinalIgnoreCase))
            .ThenByDescending(a => a.Bytes).ThenBy(a => a.Id).ToArray();
    }

    public static Match[] Find(Asset[] assets, long seed, int threshold, CancellationToken token)
    {
        if (seed > 0)
        {
            var anchor = assets.FirstOrDefault(a=>a.Id == seed) ?? throw new InvalidOperationException("原图不可用，请刷新素材库");
            return assets.Where(a=>a.Id!=seed).Select(a=>new Match(anchor,a,anchor.Hash.Score(a.Hash,true)))
                .Where(m=>m.Score>=threshold).OrderByDescending(m=>m.Score).ToArray();
        }
        // A copy must match its recommended original directly. No transitive merges.
        var used = new bool[assets.Length];
        var hashes = assets.Select(a=>a.Hash).ToArray();
        List<Match> matches = [];
        for (int i=0;i<assets.Length;i++)
        {
            token.ThrowIfCancellationRequested();
            if (used[i]) continue;
            List<Match>? group = null;
            for (int j=i+1;j<assets.Length;j++)
            {
                if (used[j] || hashes[i].Distance(hashes[j]) > ((101-threshold)*128/100)) continue;
                int score = hashes[i].Score(hashes[j],false);
                if (score < threshold) continue;
                used[j] = true;
                (group ??= []).Add(new(assets[i],assets[j],score));
            }
            if (group != null) matches.AddRange(group.OrderByDescending(m=>m.Score));
        }
        return matches.ToArray();
    }
}
