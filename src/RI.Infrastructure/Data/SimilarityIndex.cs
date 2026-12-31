using System.IO;
using System.Security.Cryptography;
using Microsoft.Data.Sqlite;
using RI.Infrastructure.Imaging;

namespace RI.Infrastructure.Data;

public sealed partial class SimilarityIndex
{
    public const int Version = 4;
    const string Valid = """
        i.status=0 AND i.hidden=0 AND f.is_enabled=1 AND i.size_bytes>0
        AND lower(i.ext) IN ('.jpg','.jpeg','.png','.webp','.gif','.bmp','.tif','.tiff','.ico','.heic','.heif')
        """;
    static readonly string Current = $"h.asset_id=i.id AND h.file_path=i.path AND h.file_size=i.size_bytes AND h.mtime_utc=i.mtime AND h.algo_version={Version}";
    public sealed record Asset(long Id, string Path, long Bytes, int Width, int Height, string Ai, VisualHash Hash,
        long Modified=0, string? Digest=null);
    public sealed record Match(Asset Keep, Asset Copy, int Score, bool Exact=false);
    public sealed record Stats(int Total, int Cached, int Originals, int Failed);
    private sealed record Job(long Id, string Path, long Size, long Time, bool Visual, bool Content);

    private static void EnsureSchema(SqliteConnection db)
    {
        using var cmd=db.CreateCommand();
        cmd.CommandText="""
            PRAGMA synchronous=NORMAL;
            CREATE TABLE IF NOT EXISTS asset_perceptual_hashes(
              asset_id INTEGER PRIMARY KEY REFERENCES images(id) ON DELETE CASCADE,
              file_path TEXT NOT NULL,file_size INTEGER NOT NULL,mtime_utc INTEGER NOT NULL,
              algo_version INTEGER NOT NULL,phash INTEGER,dhash INTEGER,crop_p INTEGER,crop_d INTEGER,
              tone INTEGER,indexed_at INTEGER,spatial BLOB,content_hash TEXT);
            CREATE TABLE IF NOT EXISTS dedupe_ignored_groups(
              signature TEXT PRIMARY KEY, created_at INTEGER NOT NULL);
            """;
        cmd.ExecuteNonQuery();
        using var tx=db.BeginTransaction();
        cmd.Transaction=tx;
        // v1 kept no colour grid. Only the derived index is invalidated.
        foreach (var (name,type) in new[]{("spatial","BLOB"),("content_hash","TEXT")})
        {
            cmd.CommandText=$"SELECT count(*) FROM pragma_table_info('asset_perceptual_hashes') WHERE name='{name}'";
            if(Convert.ToInt32(cmd.ExecuteScalar())!=0)continue;
            cmd.CommandText=$"ALTER TABLE asset_perceptual_hashes ADD COLUMN {name} {type}";
            cmd.ExecuteNonQuery();
        }
        cmd.CommandText=$"""
            DELETE FROM asset_perceptual_hashes AS h WHERE NOT EXISTS(
              SELECT 1 FROM images i JOIN folders f ON f.id=i.folder_id WHERE {Current} AND {Valid});
            """;
        cmd.ExecuteNonQuery();
        tx.Commit();
    }

    // Different byte lengths cannot be exact copies. Read original bytes only
    // for shared lengths (including a newly added twin) or a matched group.
    // A cache hit never establishes byte equality.
    public static string Digest(Stream stream, CancellationToken token)
    {
        using var hash=IncrementalHash.CreateHash(HashAlgorithmName.SHA256);
        var buffer=System.Buffers.ArrayPool<byte>.Shared.Rent(131072);
        try
        {
            int n;
            while((n=stream.Read(buffer,0,buffer.Length))>0)
            {
                token.ThrowIfCancellationRequested();
                hash.AppendData(buffer,0,n);
            }
            return Convert.ToHexString(hash.GetHashAndReset());
        }
        finally { System.Buffers.ArrayPool<byte>.Shared.Return(buffer); }
    }

    private static bool Unchanged(Job job)
    {
        var file=new FileInfo(job.Path);
        return file.Exists && file.Length==job.Size && file.LastWriteTimeUtc.Ticks==job.Time;
    }

    private static VisualHash? ReadCached(Job job,string? cache)
    {
        if(cache==null)return null;
        foreach(int edge in new[]{640,800})
        {
            var path=Path.Combine(cache,WicThumbnailService.ThumbnailKey(job.Path,job.Time,job.Size,edge)+".jpg");
            if(!File.Exists(path))continue;
            try { return VisualHash.Read(path); }
            catch(Exception e) when(e is IOException or InvalidDataException or UnauthorizedAccessException or ArgumentException) { }
        }
        return null;
    }

    public static Stats Scan(Action<int,int> progress, CancellationToken token, Action<string>? trace=null, HashSet<long>? excluded=null)
    {
        token.ThrowIfCancellationRequested();
        using var db=DatabaseFactory.Open();
        EnsureSchema(db);
        using var cmd=db.CreateCommand();
        cmd.CommandText=$"""
            WITH eligible AS (
                SELECT i.id,i.path,i.size_bytes,i.mtime
                FROM images i JOIN folders f ON f.id=i.folder_id
                WHERE {Valid} AND i.id NOT IN (SELECT value FROM json_each($skip))
            ), duplicates AS (
                SELECT size_bytes FROM eligible GROUP BY size_bytes HAVING count(*)>1
            )
            SELECT i.id,i.path,i.size_bytes,i.mtime,h.asset_id IS NULL,
                  d.size_bytes IS NOT NULL AND h.content_hash IS NULL
            FROM eligible i
            LEFT JOIN asset_perceptual_hashes h ON {Current}
            LEFT JOIN duplicates d ON i.size_bytes=d.size_bytes
            WHERE h.asset_id IS NULL OR (d.size_bytes IS NOT NULL AND h.content_hash IS NULL)
            """;
        cmd.Parameters.AddWithValue("$skip",System.Text.Json.JsonSerializer.Serialize(excluded??[]));
        List<Job> jobs=[];
        using(var reader=cmd.ExecuteReader())
            while(reader.Read())
            {
                token.ThrowIfCancellationRequested();
                jobs.Add(new(reader.GetInt64(0),reader.GetString(1),reader.GetInt64(2),reader.GetInt64(3),
                    reader.GetBoolean(4),reader.GetBoolean(5)));
            }
        progress(0,jobs.Count);
        if(jobs.Count==0)return new(0,0,0,0);
        string? cache=null;
        try { cache=MediaCacheSettings.GetWebCache().Directory; }
        catch(Exception ex) when(ex is IOException or UnauthorizedAccessException) { }
        int cached=0,originals=0,failed=0,done=0;
        var options=new ParallelOptions { MaxDegreeOfParallelism=Math.Clamp(Environment.ProcessorCount-2,1,8),CancellationToken=token };
        using var large=new SemaphoreSlim(1);
        cmd.Parameters.Clear();
        cmd.CommandText=$"""
            INSERT INTO asset_perceptual_hashes
                (asset_id,file_path,file_size,mtime_utc,algo_version,phash,dhash,crop_p,crop_d,tone,indexed_at,spatial,content_hash)
            SELECT id,path,size_bytes,mtime,{Version},$p,$d,$cp,$cd,$tone,unixepoch(),$grid,$digest
            FROM images WHERE id=$id AND path=$path AND size_bytes=$size AND mtime=$time AND status=0 AND hidden=0
            ON CONFLICT(asset_id) DO UPDATE SET content_hash=excluded.content_hash
            WHERE file_path=excluded.file_path AND file_size=excluded.file_size AND mtime_utc=excluded.mtime_utc
            """;
        foreach(var name in new[]{"$p","$d","$cp","$cd","$tone","$id","$path","$size","$time","$grid","$digest"})
            cmd.Parameters.Add(name,name switch{"$path" or "$digest"=>SqliteType.Text,"$grid"=>SqliteType.Blob,_=>SqliteType.Integer});
        cmd.Prepare();
        long readMs=0,writeMs=0;
        var timer=new System.Diagnostics.Stopwatch();
        foreach(var batch in jobs.Chunk(256))
        {
            timer.Restart();
            var output=new (VisualHash? Hash,string? Digest)[batch.Length];
            Parallel.For(0,batch.Length,options,i=>
            {
                var job=batch[i];
                try
                {
                    if(!Unchanged(job))return;
                    if(job.Content)
                    {
                        using var source=new FileStream(job.Path,FileMode.Open,FileAccess.Read,FileShare.Read,1,FileOptions.SequentialScan);
                        output[i].Digest=Digest(source,token);
                    }
                    if(!job.Visual)return;
                    if(ReadCached(job,cache) is {} hash)
                    {
                        output[i].Hash=hash;
                        Interlocked.Increment(ref cached);
                        return;
                    }
                    large.Wait(token);
                    try { output[i].Hash=VisualHash.Read(job.Path);Interlocked.Increment(ref originals); }
                    finally { large.Release(); }
                }
                catch(Exception e) when(e is IOException or InvalidDataException or UnauthorizedAccessException or ArgumentException) { }
                finally
                {
                    if(output[i]==default)Interlocked.Increment(ref failed);
                    progress(Interlocked.Increment(ref done),jobs.Count);
                }
            });
            readMs+=timer.ElapsedMilliseconds;
            timer.Restart();
            using var tx=db.BeginTransaction();
            cmd.Transaction=tx;
            for(int i=0;i<batch.Length;i++)
            {
                token.ThrowIfCancellationRequested();
                var (hash,digest)=output[i];
                if(hash==null && digest==null)continue;
                var job=batch[i];
                var p=cmd.Parameters;
                p[0].Value=(object?)(long?)hash?.P??DBNull.Value;p[1].Value=(object?)(long?)hash?.D??DBNull.Value;
                p[2].Value=(object?)(long?)hash?.CropP??DBNull.Value;p[3].Value=(object?)(long?)hash?.CropD??DBNull.Value;
                p[4].Value=(object?)hash?.Tone??DBNull.Value;p[5].Value=job.Id;p[6].Value=job.Path;
                p[7].Value=job.Size;p[8].Value=job.Time;
                p[9].Value=(object?)hash?.Spatial??DBNull.Value;p[10].Value=(object?)digest??DBNull.Value;
                cmd.ExecuteNonQuery();
            }
            tx.Commit();
            writeMs+=timer.ElapsedMilliseconds;
            if(done==jobs.Count || done%4096==0)trace?.Invoke($"DONE={done} READ_HASH_MS={readMs} WRITE_MS={writeMs}");
        }
        return new(jobs.Count,cached,originals,failed);
    }

    public static Asset[] Load(HashSet<long> excluded, CancellationToken token=default)
    {
        using var db=DatabaseFactory.Open();
        using var cmd=db.CreateCommand();
        cmd.CommandText=$"""
            SELECT i.id,i.path,i.size_bytes,coalesce(i.width,0),coalesce(i.height,0),
              CASE WHEN length(trim(m.workflow_json))>2 THEN 'ComfyUI'
                   WHEN length(trim(m.prompt))>0 OR length(trim(m.model))>0 THEN 'AI'
                   WHEN m.parse_status='no_metadata' THEN '未发现' ELSE '待确认' END,
              h.phash,h.dhash,h.crop_p,h.crop_d,h.tone,h.spatial,i.mtime,h.content_hash
            FROM asset_perceptual_hashes h JOIN images i ON {Current} JOIN folders f ON f.id=i.folder_id
            LEFT JOIN image_metadata m ON m.path=i.path WHERE {Valid}
            """;
        using var r=cmd.ExecuteReader();
        List<Asset> result=[];
        while(r.Read())
        {
            token.ThrowIfCancellationRequested();
            if(excluded.Contains(r.GetInt64(0)))continue;
            var hash=r.IsDBNull(11)?default:new VisualHash((ulong)r.GetInt64(6),(ulong)r.GetInt64(7),
                (ulong)r.GetInt64(8),(ulong)r.GetInt64(9),r.GetInt32(10),r.GetFieldValue<byte[]>(11));
            result.Add(new(r.GetInt64(0),r.GetString(1),r.GetInt64(2),r.GetInt32(3),r.GetInt32(4),r.GetString(5),
                hash,r.GetInt64(12),r.IsDBNull(13)?null:r.GetString(13)));
        }
        return result.OrderByDescending(a=>a.Ai is "ComfyUI" or "AI")
            .ThenByDescending(a=>(long)a.Width*a.Height)
            .ThenByDescending(a=>a.Bytes)
            .ThenByDescending(a=>Path.GetExtension(a.Path).ToLowerInvariant() is ".png" or ".bmp" or ".tiff" or ".tif")
            .ThenBy(a=>a.Id).ToArray();
    }
}
