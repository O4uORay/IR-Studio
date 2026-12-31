using System.IO;
using System.Security.Cryptography;
using System.Text.Json;
using RI.Infrastructure.Data;
using static RI.Infrastructure.Data.SimilarityIndex;

namespace RI.DesktopHost;

internal sealed partial class DedupeSession
{
    private readonly object sync=new();
    private readonly SemaphoreSlim gate=new(1);
    private CancellationTokenSource? active;
    private int done,total,revision,ignored;
    private bool readOnly;
    private Stats stats=new(0,0,0,0);
    private Group[] groups=[];
    private Ticket? review;
    private sealed record Member(Asset Photo,int Score);
    private sealed record Group(string Id,string Kind,Member[] Members)
    {
        public Asset Keep=>Members[0].Photo;
        public static Group Create(string kind,Member[] members)
        {
            // A negative decision belongs to one exact version of a complete
            // set, independent of order or a later change to the recommended file.
            var signature=JsonSerializer.SerializeToUtf8Bytes(new {
                version=SimilarityIndex.Version,kind,
                members=members.OrderBy(m=>m.Photo.Id).Select(m=>new {
                    m.Photo.Id,m.Photo.Path,m.Photo.Modified,m.Photo.Bytes,m.Photo.Digest
                })
            });
            return new(Convert.ToHexString(SHA256.HashData(signature)),kind,members);
        }
    }
    private sealed record Ticket(string Id,int Revision,long[] Ids,long Expires);

    private static InvalidOperationException Stale()=>new("DEDUPE_STALE");
    private void Require(JsonElement args,bool writable=false)
    {
        if(active!=null || args.GetProperty("revision").GetInt32()!=revision)throw Stale();
        if(writable && readOnly)throw new InvalidOperationException("DEDUPE_SEED_READONLY");
    }
    public object Progress()=>new { done=Volatile.Read(ref done),total=Volatile.Read(ref total) };
    public void Cancel()
    {
        lock(sync)
        {
            active?.Cancel();
            groups=[];
            review=null;
            revision++;
        }
    }

    private static HashSet<long> Ids(JsonElement args,string field)=>
        args.GetProperty(field).EnumerateArray().Select(x=>x.GetInt64()).ToHashSet();

    public async Task<object> Run(JsonElement args)
    {
        var excluded=Ids(args,"excluded");
        long seed=args.GetProperty("seed").GetInt64();
        var mode=args.TryGetProperty("mode",out var value)?value.GetString():null;
        int threshold=mode switch
        {
            "strict"=>seed>0?94:97,
            "loose"=>seed>0?78:88,
            "standard"=>seed>0?88:94,
            _=>args.TryGetProperty("threshold",out var old)?old.GetInt32():seed>0?88:94
        };
        using var source=new CancellationTokenSource();
        lock(sync)
        {
            Cancel();
            active=source;
            done=total=0;
        }
        var token=source.Token;
        bool entered=false;
        try
        {
            await gate.WaitAsync(token);
            entered=true;
            var result=await Task.Run(()=>
            {
                using var db=DatabaseFactory.Open();
                excluded.UnionWith(DesktopBridge.DedupePrivacy(db,null));
                var work=Scan((n,count)=>{
                    Volatile.Write(ref total,count);Volatile.Write(ref done,n);
                },token,excluded:excluded);
                var pairs=ValidateCandidates(Find(Load(excluded,token),seed,threshold,token),token);
                using var cmd=db.CreateCommand();
                cmd.CommandText="SELECT signature FROM dedupe_ignored_groups";
                using var reader=cmd.ExecuteReader();
                HashSet<string> hidden=[];
                while(reader.Read())hidden.Add(reader.GetString(0));
                List<Group> found=[];
                foreach(var cluster in pairs.GroupBy(p=>(p.Exact,p.Keep.Id)))
                {
                    token.ThrowIfCancellationRequested();
                    var group=Group.Create(cluster.Key.Exact?"exact":"visual",
                        [new(cluster.First().Keep,100),..cluster.Select(x=>new Member(x.Copy,x.Score))]);
                    if(seed>0 || !hidden.Contains(group.Id))found.Add(group);
                }
                return (work,hidden.Count,groups:found.ToArray());
            },token);
            lock(sync)
            {
                token.ThrowIfCancellationRequested();
                stats=result.work;ignored=result.Count;groups=result.groups;
                readOnly=seed>0;
                active=null;
                return Summary();
            }
        }
        finally
        {
            if(entered)gate.Release();
            lock(sync)if(ReferenceEquals(active,source))active=null;
        }
    }

    private sealed record Result(int revision,int count,int groups,int exact,int visual,int ignored,Stats stats,int cacheFailures=0);
    private Result Summary()
    {
        var exact=groups.Count(g=>g.Kind=="exact");
        return new(revision,groups.Sum(g=>g.Members.Length-1),groups.Length,exact,groups.Length-exact,ignored,stats);
    }

    // Keep the previous pair endpoint for existing callers. Both views use the
    // same immutable group snapshot; no UI interaction can change a reference.
    private static object Photo(Asset a,Func<string,int?,long?,string> url,int score=100)=>new {
        id=a.Id,path=a.Path,width=a.Width,height=a.Height,ai=a.Ai,bytes=a.Bytes,score,
        name=Path.GetFileName(a.Path),thumb=url(a.Path,640,null),preview=url(a.Path,null,null)
    };
    private static IEnumerable<T> Slice<T>(IEnumerable<T> items,JsonElement args)
    {
        int skip=args.TryGetProperty("offset",out var offset)?Math.Max(0,offset.GetInt32()):0;
        int take=args.TryGetProperty("limit",out var count)?Math.Clamp(count.GetInt32(),1,100):12;
        return items.Skip(skip).Take(take);
    }
    private Group FindGroup(JsonElement args)
    {
        var id=args.GetProperty("groupId").GetString();
        return groups.FirstOrDefault(g=>g.Id==id)??throw Stale();
    }
    private IEnumerable<Group> ByKind(JsonElement args)
    {
        var kind=args.GetProperty("kind").GetString();
        if(kind is not ("exact" or "visual"))throw Stale();
        return groups.Where(g=>g.Kind==kind);
    }
    public object Groups(JsonElement args,Func<string,int?,long?,string> url)
    {
        lock(sync)
        {
            Require(args);
            return Slice(ByKind(args),args).Select(g=>new {
                id=g.Id,kind=g.Kind,count=g.Members.Length,bytes=g.Members.Sum(m=>m.Photo.Bytes),
                maxPixels=g.Members.Max(m=>(long)m.Photo.Width*m.Photo.Height),
                score=g.Members.Min(m=>m.Score),keep=Photo(g.Keep,url)
            }).ToArray();
        }
    }
    public object Members(JsonElement args,Func<string,int?,long?,string> url)
    {
        lock(sync)
        {
            Require(args);
            return Slice(FindGroup(args).Members,args).Select(m=>Photo(m.Photo,url,m.Score)).ToArray();
        }
    }
    public object Page(JsonElement args,Func<string,int?,long?,string> url)
    {
        lock(sync)
        {
            Require(args);
            return Slice(groups.SelectMany(g=>g.Members.Skip(1).Select(m=>(g.Keep,m))),args)
                .Select(x=>new {keep=Photo(x.Keep,url),copy=Photo(x.m.Photo,url),score=x.m.Score}).ToArray();
        }
    }
    public long[] Select(JsonElement args)
    {
        lock(sync)
        {
            Require(args,true);
            var list=ByKind(args);
            if(args.TryGetProperty("groupId",out var id)&&id.ValueKind==JsonValueKind.String)
            {
                var group=FindGroup(args);
                if(group.Kind!=args.GetProperty("kind").GetString())throw Stale();
                list=[group];
            }
            return list.SelectMany(g=>g.Members.Skip(1)).Select(m=>m.Photo.Id).ToArray();
        }
    }
    private static Group[] Without(Group[] source,HashSet<long> ids)
    {
        List<Group> result=[];
        foreach(var group in source)
        {
            if(!group.Members.Any(m=>ids.Contains(m.Photo.Id))){result.Add(group);continue;}
            if(group.Kind=="visual"&&ids.Contains(group.Keep.Id))continue;
            var left=group.Members.Where(m=>!ids.Contains(m.Photo.Id)).ToArray();
            if(left.Length>=2)result.Add(Group.Create(group.Kind,left));
        }
        return result.ToArray();
    }
    public object Prune(JsonElement args)
    {
        lock(sync)
        {
            Require(args);
            var updated=Without(groups,Ids(args,"ids"));
            if(!updated.SequenceEqual(groups)){groups=updated;revision++;review=null;}
            return Summary();
        }
    }
}
