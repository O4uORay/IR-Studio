using System.IO;
using System.Security.Cryptography;
using System.Text.Json;
using Microsoft.Data.Sqlite;

namespace RI.Infrastructure.Data;

// Never enumerate legacy backups for rotation. A manifest written last commits a new snapshot.
public static class RecoveryBackups
{
    private sealed record Receipt(string File, string Category, Guid Build, DateTime Utc, string Sha256);
    private static readonly Guid Build = typeof(DatabaseFactory).Module.ModuleVersionId;
    private static readonly object Gate = new();

    private static void Guard(string path)
    {
        if ((File.GetAttributes(path) & FileAttributes.ReparsePoint) != 0)
            throw new DataSafetyException("备份路径不能是链接：" + path);
    }
    private static string Child(string root, string name)
    {
        var path = Directory.CreateDirectory(Path.Combine(root, name)).FullName;
        Guard(path);
        return path;
    }
    private static string Hash(string file)
    {
        Guard(file);
        using var stream = File.OpenRead(file);
        return Convert.ToHexString(SHA256.HashData(stream));
    }
    private static bool Standalone(string file) =>
        !File.Exists(file+"-wal") && !File.Exists(file+"-shm") && !File.Exists(file+"-journal");
    private static Receipt? Read(string manifest, string category)
    {
        try
        {
            Guard(manifest);
            if (new FileInfo(manifest).Length > 1024) return null;
            var item=JsonSerializer.Deserialize<Receipt>(File.ReadAllBytes(manifest));
            if (item == null || item.Category != category ||
                item.File != Path.GetFileNameWithoutExtension(manifest) ||
                !Guid.TryParseExact(Path.GetFileNameWithoutExtension(item.File),"N",out _) ||
                Path.GetExtension(item.File)!=".db" || !File.Exists(manifest[..^5])) return null;
            return item;
        }
        catch(Exception e) when(e is IOException or UnauthorizedAccessException or JsonException){return null;}
    }
    private static IEnumerable<Receipt> List(string dir,string category) =>
        Directory.EnumerateFiles(dir,"*.db.json").Select(x=>Read(x,category))
            .OfType<Receipt>().OrderByDescending(x=>x.Utc);
    private static void Verify(string path)
    {
        if(!Standalone(path))throw new DataSafetyException("副本含未合并的日志，停止操作。");
        using var db=new SqliteConnection(new SqliteConnectionStringBuilder {
            DataSource=path,Mode=SqliteOpenMode.ReadOnly,Pooling=false }.ToString());
        db.Open();
        using var check=db.CreateCommand();check.CommandText="PRAGMA integrity_check;";
        if(check.ExecuteScalar() as string!="ok")throw new DataSafetyException("恢复副本完整性检查失败。");
    }

    internal static string Create(bool manual)
    {
        lock(Gate)
        {
            var root=Child(Child(DatabaseFactory.DataDirectory,"backups"),"managed-v2");
            var now=DateTime.UtcNow;
            var category="manual";
            if(!manual)
            {
                var upgrade=Child(root,"upgrade");
                var latest=List(upgrade,"upgrade").FirstOrDefault();
                category=latest?.Build==Build?"daily":"upgrade";
                var today=List(Child(root,"daily"),"daily").FirstOrDefault();
                if(category=="daily")
                {
                    var last=today!=null && today.Utc>latest!.Utc?today:latest!;
                    string prior=Path.Combine(root,last.Category,last.File);
                    if(last.Build==Build && last.Utc.Date==now.Date && Standalone(prior) && Hash(prior)==last.Sha256)
                        return prior;
                }
            }
            var dir=Child(root,category);
            var name=Guid.NewGuid().ToString("N")+".db";
            var file=Path.Combine(dir,name);
            SqliteDatabaseSafety.CreateVerifiedBackup(DatabaseFactory.DatabasePath,file);
            Verify(file);
            var receipt=new Receipt(name,category,Build,now,Hash(file));
            using(var output=new FileStream(file+".json",FileMode.CreateNew,FileAccess.Write,FileShare.None))
            {
                JsonSerializer.Serialize(output,receipt);output.Flush(true);
            }
            if(!manual)Rotate(dir,category,category=="daily"?7:3);
            return file;
        }
    }
    private static void Rotate(string dir,string category,int keep)
    {
        // A modified or incomplete snapshot is never a deletion candidate or counted toward retention.
        try
        {
            var entries=List(dir,category).ToArray();
            if(entries.Length<=keep)return;
            foreach(var entry in entries)
            {
                var file=Path.Combine(dir,entry.File);
                if(!Standalone(file)||Hash(file)!=entry.Sha256)continue;
                if(--keep>=0)continue;
                if(Read(file+".json",category)!=entry || !Standalone(file))continue;
                File.Delete(file);
                File.Delete(file+".json");
            }
        }
        catch(Exception e) when(e is IOException or UnauthorizedAccessException or DataSafetyException)
        { System.Diagnostics.Trace.WriteLine("IR 恢复副本轮换已暂停。"); }
    }

    // Offline inspection only. Never replace or redirect a working library.
    public static void RestoreCopy(string backup,string directory)
    {
        if(!Path.IsPathFullyQualified(backup)||!Path.IsPathFullyQualified(directory)||
            Directory.Exists(directory)||File.Exists(directory))throw new DataSafetyException("请指定新目录的绝对路径。");
        var category=new FileInfo(backup).Directory!.Name;
        var entry=Read(backup+".json",category);
        if(entry==null||!Standalone(backup)||Hash(backup)!=entry.Sha256)
            throw new DataSafetyException("备份凭据或校验值不符。");
        Verify(backup);
        var target=Path.Combine(Directory.CreateDirectory(directory).FullName,"ri.db");
        Guard(directory);
        File.Copy(backup,target,false);
        if(!Standalone(target)||Hash(target)!=entry.Sha256)throw new DataSafetyException("恢复副本校验失败。");
        Verify(target);
    }
}
