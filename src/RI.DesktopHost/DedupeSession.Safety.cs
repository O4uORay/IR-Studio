using System.IO;
using System.Text.Json;
using Microsoft.Data.Sqlite;
using RI.Infrastructure.Data;
using RI.Infrastructure.Imaging;
using static RI.Infrastructure.Data.SimilarityIndex;

namespace RI.DesktopHost;

internal sealed partial class DedupeSession
{
    // A ticket belongs to the complete selection, not the current review page.
    // Reordering or paging does not invalidate it. Any result or ID change does.
    private (Group[] Affected,Member[] Selected) Selection(HashSet<long> ids)
    {
        if(ids.Count==0)throw Stale();
        List<Group> affected=[];
        List<Member> selected=[];
        foreach(var group in groups)
        {
            int before=selected.Count;
            foreach(var member in group.Members)
                if(ids.Contains(member.Photo.Id))selected.Add(member);
            if(before==selected.Count)continue;
            if(selected.Count-before==group.Members.Length)throw new InvalidOperationException("DEDUPE_KEEP_ONE");
            affected.Add(group);
        }
        if(selected.Count!=ids.Count)throw Stale();
        return (affected.ToArray(),selected.ToArray());
    }

    public object Review(JsonElement args,Func<string,int?,long?,string> url)
    {
        lock(sync)
        {
            Require(args,true);
            var ids=Ids(args,"ids");
            var ordered=ids.Order().ToArray();
            if(review!=null&&!review.Ids.SequenceEqual(ordered))review=null;
            var (_,selected)=Selection(ids);
            if(review==null||review.Revision!=revision||review.Expires<Environment.TickCount64)
                review=new(Guid.NewGuid().ToString("N"),revision,ordered,Environment.TickCount64+600000);
            return new {count=selected.Length,bytes=selected.Sum(m=>m.Photo.Bytes),ticket=review.Id,
                items=Slice(selected,args).Select(m=>Photo(m.Photo,url,m.Score)).ToArray()};
        }
    }

    public object Ignore(JsonElement args,bool clear)
    {
        Group? group;
        lock(sync)
        {
            Require(args,true);
            group=clear?null:FindGroup(args);
        }
        using var db=DatabaseFactory.Open();
        using var tx=db.BeginTransaction();
        using var cmd=db.CreateCommand();
        cmd.Transaction=tx;
        if(group==null)cmd.CommandText="DELETE FROM dedupe_ignored_groups";
        else
        {
            CurrentAssets(db,tx,group.Members.Select(m=>m.Photo),[],default);
            cmd.CommandText="INSERT OR IGNORE INTO dedupe_ignored_groups(signature,created_at) VALUES($signature,unixepoch())";
            cmd.Parameters.AddWithValue("$signature",group.Id);
        }
        cmd.ExecuteNonQuery();
        cmd.CommandText="SELECT count(*) FROM dedupe_ignored_groups";
        int count=Convert.ToInt32(cmd.ExecuteScalar());
        lock(sync)
        {
            Require(args,true);
            tx.Commit();
            if(group!=null)groups=groups.Where(x=>x.Id!=group.Id).ToArray();
            ignored=count;
            review=null;
            revision++;
            return Summary();
        }
    }

    private static void CurrentAssets(SqliteConnection db,SqliteTransaction tx,IEnumerable<Asset> assets,
        HashSet<long> excluded,CancellationToken token)
    {
        excluded.UnionWith(DesktopBridge.DedupePrivacy(db,tx));
        using var cmd=db.CreateCommand();
        cmd.Transaction=tx;
        cmd.CommandText=$"""
            SELECT 1 FROM images i JOIN folders f ON f.id=i.folder_id
            JOIN asset_perceptual_hashes h ON h.asset_id=i.id
            WHERE i.id=$id AND i.status=0 AND i.hidden=0 AND f.is_enabled=1
              AND i.path=$path AND i.size_bytes=$bytes AND i.mtime=$mtime
              AND coalesce(i.width,0)=$width AND coalesce(i.height,0)=$height
              AND h.file_path=i.path AND h.file_size=i.size_bytes AND h.mtime_utc=i.mtime
              AND h.algo_version={SimilarityIndex.Version} AND h.content_hash=$digest
            """;
        foreach(var name in new[]{"$id","$path","$bytes","$mtime","$width","$height","$digest"})
            cmd.Parameters.Add(name,name is "$path" or "$digest"?SqliteType.Text:SqliteType.Integer);
        cmd.Prepare();
        foreach(var a in assets)
        {
            token.ThrowIfCancellationRequested();
            if(excluded.Contains(a.Id)||a.Digest==null)throw Stale();
            var p=cmd.Parameters;
            p[0].Value=a.Id;p[1].Value=a.Path;p[2].Value=a.Bytes;p[3].Value=a.Modified;
            p[4].Value=a.Width;p[5].Value=a.Height;p[6].Value=a.Digest;
            if(cmd.ExecuteScalar()==null)throw Stale();
        }
    }

    // Do not trust a caller-provided path, a displayed thumbnail, or a matching
    // timestamp alone. Keep every selected AND surviving file open without
    // write/delete sharing until the all-or-nothing IR visibility change commits.
    private static void VerifyFiles(Asset[] affected,List<FileStream> handles,CancellationToken token)
    {
        try
        {
            foreach(var a in affected)
            {
                token.ThrowIfCancellationRequested();
                var stream=new FileStream(a.Path,FileMode.Open,FileAccess.Read,FileShare.Read,1,FileOptions.SequentialScan);
                handles.Add(stream);
                if(stream.Length!=a.Bytes || File.GetLastWriteTimeUtc(a.Path).Ticks!=a.Modified || a.Digest==null)
                    throw Stale();
                if(Digest(stream,token)==a.Digest)continue;
                // Same length and timestamp, different bytes. A plain rescan
                // would otherwise keep reusing the rejected digest forever.
                using var db=DatabaseFactory.Open();
                using var stale=db.CreateCommand();
                stale.CommandText="""
                    DELETE FROM asset_perceptual_hashes
                    WHERE asset_id=$id AND file_path=$path AND file_size=$bytes AND mtime_utc=$time AND content_hash=$digest
                    """;
                stale.Parameters.AddWithValue("$id",a.Id);
                stale.Parameters.AddWithValue("$path",a.Path);
                stale.Parameters.AddWithValue("$bytes",a.Bytes);
                stale.Parameters.AddWithValue("$time",a.Modified);
                stale.Parameters.AddWithValue("$digest",a.Digest);
                if(stale.ExecuteNonQuery()==1)
                    new WicThumbnailService().CaptureAssetCacheRemoval(a.Path,a.Modified,a.Bytes)();
                throw Stale();
            }
        }
        catch(Exception ex) when(ex is IOException or UnauthorizedAccessException or ArgumentException){throw Stale();}
    }

    public async Task<object> Trash(JsonElement args)
    {
        using var source=new CancellationTokenSource();
        var ids=Ids(args,"ids");
        var excluded=Ids(args,"excluded");
        Asset[] affected;
        Group[] remaining;
        lock(sync)
        {
            Require(args,true);
            if(!args.TryGetProperty("confirmed",out var confirm)||confirm.ValueKind!=JsonValueKind.True)
                throw new InvalidOperationException("DEDUPE_CONFIRM");
            if(review==null || !args.TryGetProperty("ticket",out var ticket) || ticket.GetString()!=review.Id ||
                revision!=review.Revision || review.Expires<Environment.TickCount64 || !review.Ids.SequenceEqual(ids.Order()))
                throw Stale();
            review=null;
            affected=Selection(ids).Affected.SelectMany(g=>g.Members).Select(m=>m.Photo).ToArray();
            remaining=Without(groups,ids);
            if(affected.Any(a=>excluded.Contains(a.Id)))throw Stale();
            active=source;
        }
        var token=source.Token;
        bool entered=false;
        try
        {
            await gate.WaitAsync(token);
            entered=true;
            return await Task.Run<object>(()=>
            {
                using var db=DatabaseFactory.Open();
                excluded.UnionWith(DesktopBridge.DedupePrivacy(db,null));
                if(affected.Any(a=>excluded.Contains(a.Id)))throw Stale();
                var files=new List<FileStream>();
                var cleanup=new List<Action>();
                int failures=0;
                Result committed;
                try
                {
                    VerifyFiles(affected,files,token);
                    var thumbnails=new WicThumbnailService();
                    foreach(var a in affected)
                    {
                        if(!ids.Contains(a.Id))continue;
                        token.ThrowIfCancellationRequested();
                        try { cleanup.Add(thumbnails.CaptureAssetCacheRemoval(a.Path,a.Modified,a.Bytes)); }
                        catch(Exception e) when(e is IOException or UnauthorizedAccessException or ArgumentException){ failures++; }
                    }
                    using var tx=db.BeginTransaction();
                    CurrentAssets(db,tx,affected,excluded,token);
                    using var cmd=db.CreateCommand();
                    cmd.Transaction=tx;
                    cmd.Parameters.AddWithValue("$ids",JsonSerializer.Serialize(ids));
                    cmd.CommandText="UPDATE images SET hidden=1,thumb_state=0 WHERE hidden=0 AND id IN (SELECT value FROM json_each($ids))";
                    if(cmd.ExecuteNonQuery()!=ids.Count)throw Stale();
                    cmd.CommandText="DELETE FROM asset_perceptual_hashes WHERE asset_id IN (SELECT value FROM json_each($ids))";
                    if(cmd.ExecuteNonQuery()!=ids.Count)throw Stale();
                    lock(sync)
                    {
                        token.ThrowIfCancellationRequested();
                        tx.Commit();
                        groups=remaining;revision++;
                        committed=Summary();
                    }
                }
                finally { foreach(var stream in files)stream.Dispose(); }
                // Only owned, derived cache paths returned by the thumbnail
                // service can be removed. Originals, tags and metadata remain.
                foreach(var remove in cleanup)
                    try { remove(); }
                    catch(Exception e) when(e is IOException or UnauthorizedAccessException or ArgumentException){ failures++; }
                // Once visibility committed, cancellation during cache cleanup
                // must not turn success into a false "nothing changed" response.
                return committed with {cacheFailures=failures};
            },token);
        }
        finally
        {
            if(entered)gate.Release();
            lock(sync)if(ReferenceEquals(source,active))active=null;
        }
    }
}
