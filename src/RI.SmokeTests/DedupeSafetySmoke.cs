using System.Text.Json;
using RI.DesktopHost;
using RI.Infrastructure.Data;
using RI.Infrastructure.Imaging;
using SkiaSharp;

internal static class DedupeSafetySmoke
{
    private static void Check(bool value,string name)
    {
        if(!value)throw new InvalidOperationException(name);
    }

    private static JsonElement Json(object value)=>JsonSerializer.SerializeToElement(value);
    private static string Url(string path,int? size,long? version)=>path;
    private static void Reject(Action action,string code)
    {
        try { action(); }
        catch(InvalidOperationException e) when(e.Message==code) { return; }
        throw new InvalidOperationException("Expected "+code);
    }

    private static byte[] Picture(SKColor? plain=null)
    {
        using var pixels=new SKBitmap(256,192);
        using var canvas=new SKCanvas(pixels);
        canvas.Clear(plain??SKColors.LightGray);
        if(plain==null)
        {
            var random=new Random(196);
            using var paint=new SKPaint();
            for(int j=0;j<160;j++)
            {
                paint.Color=new SKColor((uint)random.Next()|0xff000000);
                canvas.DrawCircle(random.Next(256),random.Next(192),random.Next(4,27),paint);
            }
        }
        using var encoded=pixels.Encode(SKEncodedImageFormat.Jpeg,92);
        return encoded.ToArray();
    }

    public static int Run()
    {
        using var run=TestRunDirectory.Create("dedupe-safety");
        run.UseAsDatabaseDirectory();
        DatabaseFactory.Initialize();
        var directory=Directory.CreateDirectory(Path.Combine(run.Root,"synthetic")).FullName;
        var cache=MediaCacheSettings.GetWebCache();
        var thumbnails=new WicThumbnailService();
        using var db=DatabaseFactory.Open();
        using var cmd=db.CreateCommand();
        cmd.CommandText="""
            INSERT INTO folders(path,name,added_at) VALUES($p,'QA',1);
            CREATE TABLE asset_perceptual_hashes(
              asset_id INTEGER PRIMARY KEY REFERENCES images(id) ON DELETE CASCADE,
              file_path TEXT NOT NULL,file_size INTEGER NOT NULL,mtime_utc INTEGER NOT NULL,
              algo_version INTEGER NOT NULL,phash INTEGER,dhash INTEGER,crop_p INTEGER,crop_d INTEGER,tone INTEGER,indexed_at INTEGER);
            """;
        cmd.Parameters.AddWithValue("$p",directory);
        cmd.ExecuteNonQuery();
        var paths=new Dictionary<int,string>();
        var cached=new Dictionary<int,string>();
        void Add(int id,byte[] bytes,bool thumb=false)
        {
            var file=new FileInfo(Path.Combine(directory,$"qa-{id}.jpg"));
            File.WriteAllBytes(file.FullName,bytes);
            paths[id]=file.FullName;
            cmd.CommandText="""
                INSERT INTO images(id,path,file_name,ext,size_bytes,mtime,width,height,folder_id,indexed_at)
                VALUES($id,$path,$name,'.jpg',$bytes,$modified,$width,192,1,1)
                """;
            cmd.Parameters.Clear();
            cmd.Parameters.AddWithValue("$id",id);
            cmd.Parameters.AddWithValue("$path",file.FullName);
            cmd.Parameters.AddWithValue("$name",file.Name);
            cmd.Parameters.AddWithValue("$bytes",file.Length);
            cmd.Parameters.AddWithValue("$modified",file.LastWriteTimeUtc.Ticks);
            cmd.Parameters.AddWithValue("$width",id==8?120:256);
            cmd.ExecuteNonQuery();
            if(!thumb)return;
            var key=thumbnails.GetCacheKey(file.FullName,id%2==0?800:640)!;
            var destination=key[(cache.Host.Length+1)..];
            File.Copy(file.FullName,destination);
            cached[id]=destination;
        }
        int Scalar(string sql)
        {
            cmd.Parameters.Clear();
            cmd.CommandText=sql;
            return Convert.ToInt32(cmd.ExecuteScalar());
        }

        var flat=Picture(SKColors.Black);
        var picture=Picture();
        for(int i=1;i<=14;i++)Add(i,flat,true);
        var white=Picture(SKColors.White);
        Add(15,white);Add(16,white);
        Add(17,picture);
        // A valid JPEG comment changes the original bytes but not the pixels.
        Add(18,[0xff,0xd8,0xff,0xfe,0,4,65,66,..picture[2..]]);
        Add(19,Picture(new SKColor(249,249,249)));
        Add(20,Picture(new SKColor(7,7,7)));
        Add(21,flat);Add(22,flat);Add(23,flat);
        cmd.Parameters.Clear();
        cmd.CommandText="""
            INSERT INTO image_metadata(path,parsed_at,workflow_json) SELECT path,1,'{"nodes":[]}' FROM images WHERE id=8;
            UPDATE images SET status=1 WHERE id=22;
            UPDATE images SET hidden=1 WHERE id=23;
            """;
        cmd.ExecuteNonQuery();
        var settings=new SettingsStore();
        void Privacy(params long[] ids)=>settings.Set("CanvasUiSettingsV1",JsonSerializer.Serialize(new{privacy=new{privateIds=ids}}));
        Privacy(21);

        var hash=VisualHash.Read(paths[17]);
        Check(hash.HasDetail(),"pattern is suitable for visual matching");
        SimilarityIndex.Asset Sample(long id,ulong mask)=>new(id,"stage",5,256,192,"AI",hash with{P=hash.P^mask});
        // A-B and B-C differ by five bits, A-C by ten. In standard mode
        // B must not become a transitive bridge from A to C.
        SimilarityIndex.Asset[] staged=[Sample(1,0),Sample(2,31),Sample(3,1023)];
        Check(SimilarityIndex.Find(staged,0,97,default).Length==0,"strict mode");
        var standard=SimilarityIndex.Find(staged,0,94,default);
        Check(standard.Length==1&&standard[0].Keep.Id==1&&standard[0].Copy.Id==2,"direct keeper only");
        Check(SimilarityIndex.Find(staged,0,88,default).Length==2,"loose mode");
        var colours=hash.Spatial!.ToArray();
        for(int i=0;i<32;i++)colours[4*i]=(byte)(colours[4*i]^128);
        Check(hash.Score(hash with{Spatial=colours},false)<88,"different colours cannot match on geometry alone");
        Check(!VisualHash.Read(paths[19]).HasDetail()&&!VisualHash.Read(paths[20]).HasDetail(),"dark and blank fields");
        using(var aborted=new CancellationTokenSource())
        {
            aborted.Cancel();
            try { SimilarityIndex.Scan((_,_)=>{},aborted.Token);throw new Exception("cancelled scan ran"); }
            catch(OperationCanceledException) { }
        }

        var session=new DedupeSession();
        int revision=0;
        JsonElement Update(object result)
        {
            var value=Json(result);
            revision=value.GetProperty("revision").GetInt32();
            return value;
        }
        JsonElement RunScan(long seed=0,string mode="standard")=>
            Update(session.Run(Json(new{seed,mode,excluded=Array.Empty<int>()})).GetAwaiter().GetResult());
        JsonElement Groups(string kind)=>Json(session.Groups(Json(new{revision,kind,offset=0,limit=10}),Url));
        JsonElement Review(long[] ids,int offset=0)=>Json(session.Review(Json(new{revision,ids,offset,limit=1}),Url));
        string Ticket(long[] ids)=>Review(ids).GetProperty("ticket").GetString()!;
        JsonElement Trash(long[] ids,string ticket,bool confirmed=true)=>Update(session.Trash(
            Json(new{revision,ids,ticket,confirmed,excluded=Array.Empty<int>()})).GetAwaiter().GetResult());

        var cold=RunScan();
        Check(cold.GetProperty("exact").GetInt32()==2&&cold.GetProperty("visual").GetInt32()==1,"exact and visual are disjoint");
        Check(cold.GetProperty("stats").GetProperty("Cached").GetInt32()==14,"uses both thumbnail sizes");
        Check(Scalar("SELECT count(*) FROM asset_perceptual_hashes WHERE asset_id>=21")==0,"privacy and availability filters");
        Check(RunScan().GetProperty("stats").GetProperty("Total").GetInt32()==0,"incremental rescan");
        var big=Groups("exact").EnumerateArray().Single(g=>g.GetProperty("count").GetInt32()==14);
        string groupId=big.GetProperty("id").GetString()!;
        Check(big.GetProperty("keep").GetProperty("id").GetInt64()==8,"AI source beats larger dimensions");
        Check(big.GetProperty("maxPixels").GetInt64()==256*192,"largest dimensions");
        Check(Json(session.Members(Json(new{revision,groupId,offset=12,limit=12}),Url)).GetArrayLength()==2,"large group last page");
        var exact=session.Select(Json(new{revision,kind="exact"}));
        Check(exact.Length==14&&!exact.Contains(8)&&!exact.Contains(21),"all non-keepers, no private assets");
        Check(session.Select(Json(new{revision,kind="exact",groupId})).Length==13,"single group selection");
        Check(Groups("visual")[0].GetProperty("score").GetInt32()<100,"visually equal JPEG is not byte-identical");
        Reject(()=>Review([1,15,16]),"DEDUPE_KEEP_ONE");
        Reject(()=>Review([21]),"DEDUPE_STALE");
        var first=Ticket([1,2]);
        Check(Review([2,1],1).GetProperty("ticket").GetString()==first,"stable cross-page ticket");
        Reject(()=>Trash([1,2],first,false),"DEDUPE_CONFIRM");
        Reject(()=>Trash([1,3],first),"DEDUPE_STALE");
        Update(session.Ignore(Json(new{revision,groupId}),false));
        Reject(()=>Trash([1,2],first),"DEDUPE_STALE");
        session=new DedupeSession();
        Check(RunScan().GetProperty("exact").GetInt32()==1,"ignored group survives a new session");
        Add(24,flat);
        Check(RunScan().GetProperty("exact").GetInt32()==2,"membership change invalidates suppression");
        Check(Update(session.Ignore(Json(new{revision}),true)).GetProperty("ignored").GetInt32()==0,"clear ignored");
        RunScan(1);
        Check(Groups("exact")[0].GetProperty("keep").GetProperty("id").GetInt32()==1,"seed stays first");
        Reject(()=>Review([2]),"DEDUPE_SEED_READONLY");
        RunScan();
        var cancelled=Ticket([1]);
        session.Cancel();
        Reject(()=>Trash([1],cancelled),"DEDUPE_STALE");
        RunScan();
        var privateTicket=Ticket([1]);
        Privacy(8,21);
        Reject(()=>Trash([1],privateTicket),"DEDUPE_STALE");
        Privacy(21);
        RunScan();
        var changed=Ticket([1,16]);
        var originalTime=File.GetLastWriteTimeUtc(paths[8]);
        var altered=flat.ToArray();
        altered[^4]^=1;
        File.WriteAllBytes(paths[8],altered);
        File.SetLastWriteTimeUtc(paths[8],originalTime);
        Reject(()=>Trash([1,16],changed),"DEDUPE_STALE");
        Check(Scalar("SELECT count(*) FROM asset_perceptual_hashes WHERE asset_id=8")==0,"stale digest invalidated");
        Check(!File.Exists(cached[8]),"a stale thumbnail must not be reused after a same-stamp replacement");
        Check(Scalar("SELECT sum(hidden) FROM images WHERE id IN (1,16)")==0,"changed keeper rolls back the entire batch");
        File.WriteAllBytes(paths[8],flat);
        File.SetLastWriteTimeUtc(paths[8],originalTime);
        RunScan();
        var success=Ticket([1,16]);
        var result=Trash([1,16],success);
        Check(result.GetProperty("cacheFailures").GetInt32()==0,"owned cache cleanup");
        Check(!File.Exists(cached[1])&&File.Exists(cached[2]),"only the removed thumbnail was purged");
        Check(Scalar("SELECT count(*) FROM asset_perceptual_hashes WHERE asset_id IN (1,16)")==0,"derived hashes removed");
        Check(Scalar("SELECT sum(hidden) FROM images WHERE id IN (1,16)")==2,"IR trash state committed");
        Check(File.ReadAllBytes(paths[1]).SequenceEqual(flat)&&File.ReadAllBytes(paths[16]).SequenceEqual(white),"originals unchanged");
        Reject(()=>Trash([1,16],success),"DEDUPE_STALE");
        new LibraryRepository().UnhideImage(paths[1]);
        Check(Scalar("SELECT hidden FROM images WHERE id=1")==0,"normal IR restore works");
        Check(RunScan().GetProperty("stats").GetProperty("Total").GetInt32()==1,"restore reindexes one item");
        Console.WriteLine("DEDUPE_SAFETY_OK");
        return 0;
    }
}
