using System.Diagnostics;
using System.Net.Http;
using System.Security.Cryptography;
using System.Text.Json;
using Microsoft.Data.Sqlite;
using RI.DesktopHost;
using RI.Infrastructure.Data;

internal static class UpdateFlowSmoke
{
    static string Root {
        get{
            var dir=new DirectoryInfo(AppContext.BaseDirectory);
            while(dir!=null && dir.Parent?.Name!=".tmp-test")dir=dir.Parent;
            if(dir==null||!dir.Name.StartsWith("build-")||!Guid.TryParseExact(dir.Name[6..],"N",out _))
                throw new InvalidOperationException("Use dedicated build artifacts under .tmp-test.");
            var path=Path.Combine(dir.FullName,"update-fixture");
            PackageTransfer.Plain(path);
            return path;
        }
    }
    static void Check(bool ok,string label)
    {
        if(!ok)throw new InvalidOperationException(label);
        Console.WriteLine("PASS "+label);
    }

    static void Reject(Action action,string label)
    {
        try{action();}
        catch(Exception e) when(e is InvalidDataException or FormatException or CryptographicException or JsonException){
            Check(true,label);return;
        }
        throw new InvalidOperationException(label);
    }
    static string Hash(string path)=>Convert.ToHexString(SHA256.HashData(File.ReadAllBytes(path)));
    internal static async Task<UpdateProgress> AwaitTransfer(ReleaseUpdater service)
    {
        var watch=Stopwatch.StartNew();
        while(service.Status.State is "downloading" or "verifying"){
            if(watch.Elapsed.TotalSeconds>20)throw new TimeoutException();
            await Task.Delay(15);
        }
        return service.Status;
    }

    static async Task Cases()
    {
        using var run=TestRunDirectory.Create("release-check");
        using var source=new LocalUpdateFeed(RandomNumberGenerator.GetBytes(524288));
        using var http=new HttpClient(source);
        using var service=new ReleaseUpdater(http,source.Trust,"1.2.0",run.Root,true);
        using var unconfigured=new ReleaseUpdater(http,null,"1.2.0",run.Root,false);
        Check((await unconfigured.Check()).State=="unconfigured","no network without trust");
        var m=source.Release;
        Reject(()=>UpdateManifest.Authenticate("{}"u8,source.Trust),"no unsigned manifest");
        Reject(()=>UpdateManifest.Authenticate(source.Envelope,source.Trust with{Channel="stable"}),"cross-channel rejected");
        using var key=ECDsa.Create(ECCurve.NamedCurves.nistP256);
        var trust=source.Trust with{PublicKey=Convert.ToBase64String(key.ExportSubjectPublicKeyInfo())};
        Reject(()=>UpdateManifest.Authenticate(source.Envelope,trust),"wrong signing key");
        foreach(var bad in new[]{m with{File="../other.exe"},m with{Bytes=0},m with{Sha256="bad"},m with{Version="01.20.3"},
            m with{Notes=new(){{"en","only"}}},m with{Version="1.2.1-beta"},m with{Schema=2}})
            Reject(()=>UpdateManifest.Authenticate(LocalUpdateFeed.Sign(bad,key),trust),"invalid signed manifest");
        Check(UpdateManifest.ParseVersion("1.12.2")>UpdateManifest.ParseVersion("1.2.19"),"numeric ordering");
        foreach(string here in new[]{"1.2.1","1.3.0"}){
            using var old=new ReleaseUpdater(http,source.Trust,here,run.Root,true);
            Check((await old.Check()).State=="current"&&old.Start(m.Version).State=="blocked","no same-version or downgrade");
        }
        source.CorruptSignature=true;
        Check((await service.Check()).State=="invalid"&&service.Start(m.Version).State=="blocked","tampered signature blocked");
        source.CorruptSignature=false;
        var card=await service.Check();
        Check(card is {State:"update",Verified:true,CanInstall:true}&&card.LocalizedNotes?.Count==4,"signed offer with four release notes");
        Check(service.Start("1.0.0").State=="blocked","stale card");
        source.Pause=true;
        service.Start(m.Version);
        await Task.Delay(120);
        service.Cancel();
        Check((await AwaitTransfer(service)).State=="cancelled","cancel in flight");
        source.Pause=false;
        var dir=Path.Combine(run.Root,m.Channel);
        Directory.CreateDirectory(dir);
        string file=Path.Combine(dir,m.Sha256+".exe");
        source.Payload[1]^=1;
        service.Start(m.Version);
        Check((await AwaitTransfer(service)).Reason=="integrity"&&!File.Exists(file),"damaged response blocked");
        source.Payload[1]^=1;
        string part=file+".partial";
        await File.WriteAllBytesAsync(part,source.Payload[..12000]);
        source.WrongRange=true;
        service.Start(m.Version);
        Check((await AwaitTransfer(service)).State=="ready"&&source.Requests.TakeLast(2).SequenceEqual([12000L,0L]),"incorrect range discarded and retried");
        File.Delete(file);
        source.WrongRange=false;
        await File.WriteAllBytesAsync(part,source.Payload[..30000]);
        using var retry=new ReleaseUpdater(http,source.Trust,"1.2.0",run.Root,true);
        await retry.Check();
        retry.Start(m.Version);
        Check((await AwaitTransfer(retry)).State=="ready"&&source.Requests.Last()==30000&&Hash(file)==m.Sha256,"restart resumes exact range and verifies bytes");
        File.WriteAllBytes(file,new byte[source.Payload.Length]);
        var triggered=false;
        var after=await retry.Install(m.Version,_=>{triggered=true;return Task.FromResult(true);});
        Check(after.Reason=="integrity"&&!triggered,"modified after ready rejected before process creation");
    }

    public static int Run()
    {
        Cases().GetAwaiter().GetResult();
        foreach(var trial in new[]{"commit","rollback"})Exercise(trial);
        Console.WriteLine("UPDATE_FLOW=PASS");
        return 0;
    }
    internal static string? WindowTrial {get;private set;}
    internal static string WindowSetup=>Path.Combine(Root,"SampleSetup.exe");
    internal static int RunWindow()
    {
        Exercise("window");
        Console.WriteLine("WINDOW_UPDATE=PASS");
        return 0;
    }

    private static void Exercise(string trial)
    {
        string dir=Path.Combine(Root,trial);
        if(Directory.Exists(dir))throw new InvalidOperationException("Use a fresh fixture directory");
        var info=new ProcessStartInfo(Environment.ProcessPath!){UseShellExecute=false,CreateNoWindow=true,RedirectStandardOutput=true,RedirectStandardError=true};
        info.ArgumentList.Add("--upgrade-parent");info.ArgumentList.Add(trial);
        using var old=Process.Start(info)??throw new IOException();
        var stdout=old.StandardOutput.ReadToEndAsync();
        var stderr=old.StandardError.ReadToEndAsync();
        if(!old.WaitForExit(120000))throw new TimeoutException();
        Console.Write(stdout.GetAwaiter().GetResult());
        Console.Write(stderr.GetAwaiter().GetResult());
        Check(old.ExitCode==0,trial+" old process exited normally");
        var home=Path.Combine(dir,"IR Studio");
        string result=Path.Combine(dir,"downloads","preview","installer.result");
        string restart=Path.Combine(home,"restart.result");
        Check(SpinWait.SpinUntil(()=>File.Exists(result)&&File.Exists(restart),30000),trial+" bootstrap and restart");
        var version=trial!="rollback"?"1.2.1":"1.2.0";
        Check(File.ReadAllText(result)==(trial!="rollback"?"0":"8")&&File.ReadAllText(restart)==version,trial+" launched intended image");
        Check(Hash(Path.Combine(home,"IR.exe"))==Hash(Path.Combine(Root,trial!="rollback"?"NEXT.exe":"OLD.exe")),trial+" binary hash");
        Check(File.ReadAllText(Path.Combine(home,"Licenses","version.txt"))==version,trial+" secondary resource");
        using var record=JsonDocument.Parse(File.ReadAllText(Path.Combine(home,".ir-setup.json")));
        Check(record.RootElement.GetProperty("Version").GetString()==version,trial+" receipt");
        var prior=JsonSerializer.Deserialize<Dictionary<string,string>>(File.ReadAllText(Path.Combine(dir,"baseline.json")))!;
        foreach(var (name,digest) in prior)Check(Hash(Path.Combine(home,name))==digest,trial+" retained "+name);
        using var db=new SqliteConnection(new SqliteConnectionStringBuilder{
            DataSource=Path.Combine(home,"Data","ri.db"),Mode=SqliteOpenMode.ReadOnly,Pooling=false}.ToString());
        db.Open();
        using var query=db.CreateCommand();
        query.CommandText="SELECT value FROM settings WHERE key='cache-test'";
        Check((string?)query.ExecuteScalar()=="偏好設定・テスト",trial+" saved SQLite value");
        query.CommandText="PRAGMA quick_check";
        Check((string?)query.ExecuteScalar()=="ok",trial+" database quick_check");
        Check(!Directory.EnumerateFiles(home,"*.prev-*",SearchOption.AllDirectories).Any(),trial+" no pending file backups");
    }
    public static int Parent(string trial)
    {
        if(trial is not ("commit" or "rollback" or "window"))return 7;
        string dir=Path.Combine(Root,trial);
        if(Directory.Exists(dir))return 8;
        string home=Path.Combine(dir,"IR Studio"), data=Path.Combine(home,"Data"), cache=Path.Combine(home,"Cache");
        Directory.CreateDirectory(data);Directory.CreateDirectory(cache);
        Environment.SetEnvironmentVariable("RI_DATA_DIR",data);
        Environment.SetEnvironmentVariable("TEMP",dir);
        Environment.SetEnvironmentVariable("TMP",dir);
        if(DatabaseFactory.DataDirectory!=data)throw new IOException("isolated path");
        DatabaseFactory.Initialize();
        var settings=new SettingsStore();
        settings.Set("cache-test","偏好設定・テスト");
        settings.Set("notebookV1","試験のノート");
        Directory.CreateDirectory(Path.Combine(home,"Licenses"));
        File.Copy(Path.Combine(Root,"OLD.exe"),Path.Combine(home,"IR.exe"));
        void Save(string name,string value)=>File.WriteAllText(Path.Combine(home,name),value);
        var id=Guid.NewGuid().ToString("N");
        Save("Licenses/version.txt","1.2.0");
        Save(".fixture","synthetic");
        Save("Data/.ir-studio-owner",id+"\n"+home);
        Save(".ir-studio-install","IR_STUDIO_SETUP_V1\nPROFILE="+id+"\nDATA="+data+"\nCACHE="+cache+"\n");
        Save("Data/ui-language.txt","ja");
        Save("Data/notes.txt","笔记 · 日本語");
        Save("Cache/custom.txt","Cache preference");
        Save("original.jpg","unmanaged user data");
        string[] owned=["IR.exe",@"Licenses\version.txt",".ir-studio-install"];
        Save(".ir-setup.json",JsonSerializer.Serialize(new{Id=id,Home=home,Data=data,Cache=cache,Version="1.2.0",ShortcutFormat=1,
            Hashes=owned.ToDictionary(k=>k,k=>Hash(Path.Combine(home,k)))}));
        if(trial=="window"){
            WindowTrial=dir;
            Environment.SetEnvironmentVariable("IR_UPDATE_QA","1");
            Save("Data/.ir-studio-isolated-test","photo-wall");
            var result=PhotoWallSmoke.Run();
            if(result!=0)return result;
            Snapshot();
            return 0;
        }
        var setup=File.ReadAllBytes(WindowSetup);
        using var feed=new LocalUpdateFeed(setup);
        using var client=new HttpClient(feed);
        using var service=new ReleaseUpdater(client,feed.Trust,"1.2.0",Path.Combine(dir,"downloads"),true);
        var card=service.Check().GetAwaiter().GetResult();
        Check(card.State=="update"&&card.Verified,trial+" verified manifest");
        service.Start("1.2.1");
        Check(AwaitTransfer(service).GetAwaiter().GetResult().State=="ready",trial+" ready");
        void Snapshot()
        {
            DesktopBridge.CheckpointForUpdate();
            SqliteConnection.ClearAllPools();
            var snapshot=new[]{"Data/ri.db","Data/ui-language.txt","Data/notes.txt","Data/.ir-studio-owner","Cache/custom.txt","original.jpg"}
                .ToDictionary(k=>k,k=>Hash(Path.Combine(home,k)));
            File.WriteAllText(Path.Combine(dir,"baseline.json"),JsonSerializer.Serialize(snapshot));
        }
        var next=service.Install("1.2.1",_=>{
            Snapshot();
            return Task.FromResult(true);
        }).GetAwaiter().GetResult();
        Check(next.State=="installing",trial+" approved after checkpoint "+next.Reason);
        return 0;
    }
}
