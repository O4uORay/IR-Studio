using System.Diagnostics;
using RI.Infrastructure.Data;
using RI.Infrastructure.Imaging;
using SkiaSharp;

internal static class DedupeSmoke
{
    static void Check(bool ok,string message)
    {
        if (!ok) throw new InvalidOperationException(message);
    }

    public static int Run()
    {
        using var run = TestRunDirectory.Create("dedupe");
        var folder = Directory.CreateDirectory(Path.Combine(run.Root,"synthetic-assets")).FullName;
        Environment.SetEnvironmentVariable("RI_DATA_DIR",Directory.CreateDirectory(Path.Combine(run.Root,"db")).FullName);
        Check(DatabaseFactory.DataDirectory == Path.Combine(run.Root,"db"),"isolation");
        DatabaseFactory.Initialize();
        var cache = MediaCacheSettings.GetWebCache();
        var service = new WicThumbnailService();
        using var db = DatabaseFactory.Open();
        using var c = db.CreateCommand();
        c.CommandText = "INSERT INTO folders(path,name,added_at) VALUES($dir,'synthetic',1)";
        c.Parameters.AddWithValue("$dir",folder);
        c.ExecuteNonQuery();
        const int count = 23000;
        var files = new FileInfo[count];
        Parallel.For(0,count,new ParallelOptions{MaxDegreeOfParallelism=8},i=>{
            int edge = i%5 == 4 ? 800 : 640;
            var rng = new Random(i==1 ? 0 : i);
            using var bitmap = new SKBitmap(edge, edge*3/4);
            using var canvas = new SKCanvas(bitmap);
            using var paint = new SKPaint();
            canvas.Clear(SKColors.White);
            for(int j=0;j<64;j++)
            {
                paint.Color = new SKColor((uint)rng.Next() | 0xff000000);
                canvas.DrawRect(rng.Next(edge),rng.Next(bitmap.Height),rng.Next(edge/2),rng.Next(edge/2),paint);
            }
            using var jpeg = bitmap.Encode(SKEncodedImageFormat.Jpeg,85);
            var path = Path.Combine(folder,i+".jpg");
            File.WriteAllBytes(path,jpeg.ToArray());
            var key = service.GetCacheKey(path,edge)!;
            File.Copy(path,key[(cache.Host.Length+1)..]);
            files[i] = new FileInfo(path);
        });
        using(var tx=db.BeginTransaction())
        {
            c.Transaction=tx;
            c.CommandText = """
                INSERT INTO images(path,file_name,ext,size_bytes,mtime,width,height,folder_id,indexed_at)
                VALUES($p,$n,'.jpg',$b,$t,$w,$h,1,1)
                """;
            foreach(var f in files)
            {
                int w=int.Parse(Path.GetFileNameWithoutExtension(f.Name))%5==4 ? 800 : 640;
                c.Parameters.Clear();
                c.Parameters.AddWithValue("$p",f.FullName); c.Parameters.AddWithValue("$n",f.Name);
                c.Parameters.AddWithValue("$b",f.Length); c.Parameters.AddWithValue("$t",f.LastWriteTimeUtc.Ticks);
                c.Parameters.AddWithValue("$w",w); c.Parameters.AddWithValue("$h",w*3/4);
                c.ExecuteNonQuery();
            }
            tx.Commit();
            c.Transaction=null;
        }
        c.Parameters.Clear();
        c.CommandText = "INSERT INTO image_metadata(path,parsed_at,workflow_json) SELECT path,1,'{ \"nodes\": [] }' FROM images WHERE id=2";
        c.ExecuteNonQuery();
        var clock = Stopwatch.StartNew();
        var stats=SimilarityIndex.Scan((_,_)=>{},default,Console.WriteLine);
        Console.WriteLine($"COLD_MS={clock.Elapsed.TotalMilliseconds:F3} {stats}");
        Check(stats.Cached==count,"cache");
        for(int i=0;i<5;i++){
            clock.Restart();
            var warm=SimilarityIndex.Scan((_,_)=>{},default);
            Console.WriteLine($"INCREMENTAL_MS={clock.Elapsed.TotalMilliseconds:F3}");
            Check(warm.Total==0,"unchanged");
        }
        clock.Restart();
        var all=SimilarityIndex.Load([]);
        Console.WriteLine($"LOAD_MS={clock.Elapsed.TotalMilliseconds:F3}");
        Check(all.Length==count && all[0].Id==2,"AI precedence");
        Check(all.All(x=>x.Path.StartsWith(folder,StringComparison.OrdinalIgnoreCase)),"isolated paths");
        for(int i=0;i<5;i++){
            clock.Restart();
            var results=SimilarityIndex.Find(all,1,80,default);
            Console.WriteLine($"SEARCH_MS={clock.Elapsed.TotalMilliseconds:F3} RESULTS={results.Length}");
            Check(results[0].Copy.Id==2 && results[0].Score==100,"exact");
        }
        clock.Restart();
        var matches=SimilarityIndex.Find(all,0,94,default);
        Console.WriteLine($"GROUP_MS={clock.Elapsed.TotalMilliseconds:F3} PAIRS={matches.Length}");
        Check(matches.Any(m=>m.Keep.Id==2 && m.Copy.Id==1),"direct pair");
        c.CommandText="DELETE FROM asset_perceptual_hashes";
        c.ExecuteNonQuery();
        clock.Restart();
        var rebuilt=SimilarityIndex.Scan((_,_)=>{},default,Console.WriteLine);
        Console.WriteLine($"REBUILD_MS={clock.Elapsed.TotalMilliseconds:F3} {rebuilt}");
        Check(rebuilt.Cached==count,"rebuild");
        int compressed=0,cropped=0;
        for (int i=0;i<50;i++)
        {
            using var source=SKBitmap.Decode(files[i].FullName);
            var original=VisualHash.Read(files[i].FullName);
            var path=Path.Combine(folder,"variant.jpg");
            using var smaller=source.Resize(new SKImageInfo(320,240),new SKSamplingOptions(SKFilterMode.Linear));
            using var jpg=smaller.Encode(SKEncodedImageFormat.Jpeg,55);
            File.WriteAllBytes(path,jpg.ToArray());
            if(original.Score(VisualHash.Read(path),false)>=94) compressed++;
            using var crop=new SKBitmap();
            int x=source.Width*6/64,y=source.Height*6/64;
            Check(source.ExtractSubset(crop,new SKRectI(x,y,source.Width-x,source.Height-y)),"crop");
            using var cut=crop.Encode(SKEncodedImageFormat.Jpeg,85);
            File.WriteAllBytes(path,cut.ToArray());
            if(original.Score(VisualHash.Read(path),true)>=78) cropped++;
        }
        Console.WriteLine($"JPEG_94={compressed}/50 CENTER_CROP_78={cropped}/50");
        var session = new RI.DesktopHost.DedupeSession();
        var args = System.Text.Json.JsonSerializer.SerializeToElement(new {seed=1,threshold=80,excluded=new long[0]});
        var result=session.Run(args).GetAwaiter().GetResult();
        var rev=System.Text.Json.JsonSerializer.SerializeToElement(result).GetProperty("revision").GetInt32();
        var page=session.Page(System.Text.Json.JsonSerializer.SerializeToElement(new {revision=rev,offset=0}),(path,size,_)=>path);
        Check(System.Text.Json.JsonSerializer.SerializeToElement(page).GetArrayLength()==1,"bridge paging");
        using var stop = new CancellationTokenSource();
        stop.Cancel();
        try { SimilarityIndex.Find(all,0,94,stop.Token); throw new Exception("cancellation ignored"); }
        catch(OperationCanceledException) { }
        c.CommandText = """
            UPDATE images SET ext='.mp4' WHERE id=3;
            UPDATE images SET ext='.mp3' WHERE id=4;
            UPDATE images SET hidden=1 WHERE id=5;
            UPDATE images SET status=1 WHERE id=6;
            UPDATE asset_perceptual_hashes SET algo_version=0 WHERE asset_id=7;
            UPDATE images SET size_bytes=0 WHERE id=8;
            UPDATE images SET path=path||'.missing' WHERE id=9;
            """;
        c.ExecuteNonQuery();
        var changed=SimilarityIndex.Scan((_,_)=>{},default);
        Check(changed.Cached==1 && changed.Failed==1 && SimilarityIndex.Load([1]).Length==count-7,"invalidations");
        File.SetLastWriteTimeUtc(files[9].FullName, DateTime.UtcNow.AddMinutes(-2));
        files[9].Refresh();
        c.CommandText="UPDATE images SET mtime="+files[9].LastWriteTimeUtc.Ticks+" WHERE id=10";
        c.ExecuteNonQuery();
        Check(SimilarityIndex.Scan((_,_)=>{},default).Originals==1,"original fallback");
        c.CommandText="UPDATE images SET mtime=mtime+1 WHERE id=11";
        c.ExecuteNonQuery();
        var skipped=SimilarityIndex.Scan((_,_)=>{},default,excluded:[11]);
        Check(skipped.Total==1 && skipped.Failed==1,"private exclusion");
        c.CommandText="PRAGMA quick_check";
        Check((string?)c.ExecuteScalar()=="ok","database");
        Console.WriteLine("DEDUPE_OK");
        return 0;
    }
}
