using RI.DesktopHost;
using System.IO.Compression;
using System.Text.Json;

internal static class LocalDiagnosticsSmoke
{
    internal static int Run()
    {
        using var run=TestRunDirectory.Create("diagnostics");
        var root=run.Root;
        var count=0;
        void Check(bool ok,string message) {if(!ok)throw new Exception(message);Console.WriteLine("PASS "+message);count++;}
        JsonElement State(DiagnosticStore store)=>JsonSerializer.SerializeToElement(store.ListReports());
        var folder = Path.Combine(root,"Diagnostics-v1");
        var watch=System.Diagnostics.Stopwatch.StartNew();
        using(var store=new DiagnosticStore(root))
        {
            store.Begin();
            Check(!State(store).GetProperty("reports").EnumerateArray().Any(),"clean first run");
            try{using var other=new DiagnosticStore(root);other.Begin();throw new Exception("shared lock");}
            catch(IOException){Check(true,"concurrent instance cannot flag running instance");}
            store.Mark(DiagnosticArea.Cut);
            var record=store.Record(DiagnosticSignal.Storage,DiagnosticArea.Cut,new IOException("PRIVATE_FILE_DO_NOT_EXPORT"),false)!;
            using(var z=ZipFile.OpenRead(store.CheckedPath(record.Id))){
              Check(z.Entries.Count==1&&z.Entries[0].Name=="Report.json","ZIP only contains Report.json");
              using var json=new StreamReader(z.Entries[0].Open());
              var text=json.ReadToEnd();
              Check(!text.Contains("PRIVATE_FILE")&&!text.Contains(root)&&!text.Contains(Environment.UserName,StringComparison.OrdinalIgnoreCase),"no exception text, path or username");
            }
            Check(store.Record(DiagnosticSignal.Storage,DiagnosticArea.Cut,null,false)==null,"same incident throttled");
            try{store.CheckedPath("../data");throw new Exception("path accepted");}
            catch(InvalidDataException){Check(true,"non-report ids rejected");}
            var tampered=store.Record(DiagnosticSignal.Manual,DiagnosticArea.App,null,false)!;
            var tamperedFile=store.CheckedPath(tampered.Id);
            File.AppendAllText(tamperedFile,"EXTRA_PRIVATE_CONTENT");
            try { store.CheckedPath(tampered.Id);throw new Exception("extra content"); }
            catch(InvalidDataException) {Check(true,"extra archive data refused before clipboard export");}
            File.SetLastWriteTimeUtc(tamperedFile,DateTime.UtcNow.AddDays(-9));
            var foreign=Path.Combine(folder,"other.zip");
            File.WriteAllText(foreign,"private");
            for(int j=0;j<14;j++)store.Record(DiagnosticSignal.Manual,DiagnosticArea.App,null,false);
            Check(State(store).GetProperty("reports").GetArrayLength()==10,"last 10 only");
            var first=Directory.GetFiles(folder,"IR-Report-*.zip").First(p=>p!=tamperedFile);
            File.SetLastWriteTimeUtc(first,DateTime.UtcNow.AddDays(-8));
            Check(State(store).GetProperty("reports").GetArrayLength()==9,"expire after seven days");
            store.ListReports(true);
            Check(File.Exists(foreign)&&File.Exists(tamperedFile)&&State(store).GetProperty("reports").GetArrayLength()==0,"clear preserves foreign files");
        }
        using(var s=new DiagnosticStore(root)){s.Begin(); Check(State(s).GetProperty("pending").ValueKind==JsonValueKind.Null,"clean exit no warning");s.End(false);}
        using(var s=new DiagnosticStore(root)){
            s.Begin();var pending=State(s).GetProperty("pending");
            Check(pending.GetProperty("Signal").GetString()=="Interrupted","unknown exit never classified as crash");
            s.Acknowledge(pending.GetProperty("Id").GetString()!);
            Check(State(s).GetProperty("pending").ValueKind==JsonValueKind.Null,"user dismissed");
        }
        using(var s=new DiagnosticStore(root)){
            s.Begin();Check(State(s).GetProperty("pending").ValueKind==JsonValueKind.Null,"dismissal survives restart");
            s.Record(DiagnosticSignal.RendererExit,DiagnosticArea.Workspace,null,true);
        }
        using(var s=new DiagnosticStore(root)){
            s.Begin();Check(State(s).GetProperty("pending").GetProperty("Signal").GetString()=="RendererExit","renderer crash distinct");
        }
        var invalid=Path.Combine(root,"bad");Directory.CreateDirectory(invalid);
        File.WriteAllText(Path.Combine(invalid,"Diagnostics-v1"),"existing");
        try{using var bad=new DiagnosticStore(invalid);bad.Begin();throw new Exception("clobbered existing");}
        catch(IOException){Check(File.ReadAllText(Path.Combine(invalid,"Diagnostics-v1"))=="existing","unwritable directory leaves existing content intact");}
        Console.WriteLine($"TOTAL={count} elapsedMs={watch.ElapsedMilliseconds}");
        return 0;
    }
}
