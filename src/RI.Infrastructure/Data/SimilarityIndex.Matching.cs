using System.IO;
using Microsoft.Data.Sqlite;

namespace RI.Infrastructure.Data;

public sealed partial class SimilarityIndex
{
    // Completes fingerprints only for visual candidates that did not share
    // a byte length. They are used to validate review/restore, not to guess
    // exact matches from the thumbnail or the perceptual score.
    public static Match[] ValidateCandidates(Match[] matches,CancellationToken token)
    {
        if(matches.Length==0)return matches;
        var verified=new Dictionary<long,Asset>();
        var fresh=new List<Asset>();
        foreach(var a in matches.SelectMany(m=>new[]{m.Keep,m.Copy}).DistinctBy(a=>a.Id))
        {
            token.ThrowIfCancellationRequested();
            if(!Unchanged(new(a.Id,a.Path,a.Bytes,a.Modified,false,false)))continue;
            if(a.Digest!=null){verified.Add(a.Id,a);continue;}
            try
            {
                using var stream=new FileStream(a.Path,FileMode.Open,FileAccess.Read,FileShare.Read,1,FileOptions.SequentialScan);
                var item=a with { Digest=Digest(stream,token) };
                verified.Add(a.Id,item);
                fresh.Add(item);
            }
            catch(Exception e) when(e is IOException or UnauthorizedAccessException) { }
        }
        if(fresh.Count>0)
        {
            using var db=DatabaseFactory.Open();
            using var tx=db.BeginTransaction();
            using var cmd=db.CreateCommand();
            cmd.Transaction=tx;
            cmd.CommandText=$"""
                UPDATE asset_perceptual_hashes SET content_hash=$digest
                WHERE asset_id=$id AND file_path=$path AND file_size=$bytes AND mtime_utc=$mtime AND algo_version={Version}
                """;
            foreach(var name in new[]{"$digest","$id","$path","$bytes","$mtime"})
                cmd.Parameters.Add(name,name is "$digest" or "$path"?SqliteType.Text:SqliteType.Integer);
            foreach(var a in fresh)
            {
                token.ThrowIfCancellationRequested();
                var p=cmd.Parameters;
                p[0].Value=a.Digest!;p[1].Value=a.Id;p[2].Value=a.Path;p[3].Value=a.Bytes;p[4].Value=a.Modified;
                if(cmd.ExecuteNonQuery()!=1)verified.Remove(a.Id);
            }
            tx.Commit();
        }
        return matches.Where(m=>verified.ContainsKey(m.Keep.Id)&&verified.ContainsKey(m.Copy.Id))
            .Select(m=>m with{Keep=verified[m.Keep.Id],Copy=verified[m.Copy.Id]}).ToArray();
    }

    public static Match[] Find(Asset[] assets, long seed, int threshold, CancellationToken token)
    {
        token.ThrowIfCancellationRequested();
        threshold=Math.Clamp(threshold,seed>0?55:85,100);
        List<Match> matches=[];
        if(seed>0)
        {
            var anchor=assets.FirstOrDefault(a=>a.Id==seed)??throw new InvalidOperationException("DEDUPE_STALE");
            foreach(var a in assets)
            {
                token.ThrowIfCancellationRequested();
                if(a.Id==seed)continue;
                if(a.Digest!=null && a.Bytes==anchor.Bytes && a.Digest==anchor.Digest)
                    matches.Add(new(anchor,a,100,true));
                else
                {
                    int score=anchor.Hash.Score(a.Hash,true);
                    if(score>=threshold)matches.Add(new(anchor,a,score));
                }
            }
            return matches.OrderByDescending(m=>m.Score).ToArray();
        }

        // Keep exact and visual groups disjoint. A group can never nominate a
        // file for removal that another visible group depends on as its keeper.
        var used=new bool[assets.Length];
        var first=new Dictionary<(long Size,string Digest),int>();
        for(int i=0;i<assets.Length;i++)
        {
            token.ThrowIfCancellationRequested();
            var a=assets[i];
            if(a.Digest==null)continue;
            var key=(a.Bytes,a.Digest);
            if(first.TryAdd(key,i))continue;
            int keep=first[key];
            used[keep]=used[i]=true;
            matches.Add(new(assets[keep],a,100,true));
        }
        if(threshold>=100)return matches.ToArray();

        var visual=assets.Where((a,i)=>!used[i]&&a.Hash.HasDetail()).ToArray();
        if(visual.Length<2)return matches.ToArray();
        var taken=new bool[visual.Length];
        // A score of T allows at most d differing bits (round-to-nearest
        // distance penalty). Splitting 128 bits into d+1 disjoint bands
        // guarantees a true candidate shares at least one complete band.
        // Evaluate the full score only once, then match directly to the keeper.
        int distance=((99-threshold)*128+63)/100;
        int bands=Math.Max(4,distance+1);
        int size=visual.Length;
        var keys=new UInt128[size];
        var heads=new Dictionary<uint,int>[bands];
        var next=new int[bands][];
        uint Band(int index,int band)
        {
            int start=128*band/bands, bits=128*(band+1)/bands-start;
            return (uint)(keys[index]>>start) & (uint.MaxValue>>(32-bits));
        }
        for(int b=0;b<bands;b++){heads[b]=new();next[b]=new int[size];}
        for(int i=size-1;i>=0;i--)
        {
            if((i&255)==0)token.ThrowIfCancellationRequested();
            var hash=visual[i].Hash;
            keys[i]=((UInt128)hash.P<<64)|hash.D;
            for(int b=0;b<bands;b++)
            {
                var key=Band(i,b);
                next[b][i]=heads[b].GetValueOrDefault(key,-1);
                heads[b][key]=i;
            }
        }
        var seen=new int[size];
        for(int i=0;i<size;i++)
        {
            token.ThrowIfCancellationRequested();
            if(taken[i])continue;
            List<Match>? group=null;
            var hash=visual[i].Hash;
            for(int b=0;b<bands;b++)
            {
                int checkedCount=0;
                for(int j=next[b][i];j>=0;j=next[b][j])
                {
                    if((checkedCount++&1023)==0)token.ThrowIfCancellationRequested();
                    if(taken[j]||seen[j]==i+1)continue;
                    seen[j]=i+1;
                    if(hash.Distance(visual[j].Hash)>distance)continue;
                    int score=hash.Score(visual[j].Hash,false);
                    if(score<threshold)continue;
                    taken[j]=true;
                    (group??=[]).Add(new(visual[i],visual[j],score));
                }
            }
            if(group!=null)matches.AddRange(group.OrderByDescending(m=>m.Score).ThenBy(m=>m.Copy.Id));
        }
        return matches.ToArray();
    }
}
