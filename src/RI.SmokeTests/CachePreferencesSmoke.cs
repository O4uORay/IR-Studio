using System.IO;
using RI.Infrastructure.Data;
using RI.Infrastructure.Imaging;

internal static class CachePreferencesSmoke
{
    internal static int Run()
    {
        using var run = TestRunDirectory.Create("cache-preferences");
        var data = Path.Combine(run.Root, "data");
        var app = Directory.CreateDirectory(Path.Combine(run.Root, "应用 程序")).FullName;
        var user = Directory.CreateDirectory(Path.Combine(run.Root, "current-user")).FullName;
        Environment.SetEnvironmentVariable("RI_DATA_DIR", data);
        Check(DatabaseFactory.DataDirectory == data, "isolated profile");
        DatabaseFactory.Initialize();
        var settings = new SettingsStore();
        var standard = Path.Combine(app, "Cache");
        MediaCacheSettings.ConfigureApplication(app, user);
        var first = MediaCacheSettings.Inspect(false);
        Check(first.Path == standard && first.Source == "app" &&
              File.Exists(Path.Combine(standard, ".ir-cache")), "app-local default with ownership marker");

        var handles = MediaCacheSettings.GetWebCache();
        var entry = Path.Combine(handles.Directory, new string('a',40)+".jpg");
        File.WriteAllText(entry, "prior");
        var parent = Directory.CreateDirectory(Path.Combine(run.Root, "自定义 位置")).FullName;
        var custom = MediaCacheSettings.Choose(parent);
        Check(custom.Source == "custom" && custom.Path == Path.Combine(parent,"IR-Cache") &&
              settings.Get("MediaCachePathV1") == custom.Path, "custom path persisted");
        Check(!MediaCacheSettings.CommitWebThumbnail(handles, "unused", "unused", default) &&
              File.ReadAllText(entry) == "prior", "previous generation retired and retained");
        var current = MediaCacheSettings.GetWebCache();
        var preview = Path.Combine(current.Directory, new string('b',40)+".jpg");
        File.WriteAllText(preview, "latest");
        var document = Path.Combine(current.Root, "user-file.txt");
        File.WriteAllText(document, "retain");
        Check(MediaCacheSettings.Inspect(false).Bytes == 6, "count only cache entries");

        var originals = Directory.CreateDirectory(Path.Combine(run.Root, "pictures")).FullName;
        new LibraryRepository().AddFolder(originals);
        Reject(originals);
        Reject(data);
        var foreign = Directory.CreateDirectory(Path.Combine(run.Root, "occupied", "IR-Cache")).FullName;
        File.WriteAllText(Path.Combine(foreign,"unrelated.txt"), "leave me");
        Reject(Path.GetDirectoryName(foreign)!);
        Check(!File.Exists(Path.Combine(foreign,".ir-cache")) &&
              settings.Get("MediaCachePathV1") == custom.Path, "refusals preserve selection and foreign folder");
        Check(MediaCacheSettings.Reset().Path == standard && settings.Get("MediaCachePathV1") == "" &&
              File.ReadAllText(preview) == "latest", "reset returns to default without moving previews");

        // This is a synthetic application folder. A file named Cache prevents
        // directory creation even for an elevated test process.
        MediaCacheSettings.Choose(parent);
        var original = standard+"-retained";
        Directory.Move(standard,original);
        File.WriteAllText(standard,"not a directory");
        var fallback = MediaCacheSettings.Reset();
        Check(fallback.Source == "fallback" && fallback.RequestedPath == standard &&
              fallback.Path.StartsWith(user + Path.DirectorySeparatorChar, StringComparison.OrdinalIgnoreCase) &&
              File.ReadAllText(standard) == "not a directory", "blocked app directory uses user-local fallback");
        File.Delete(standard);
        Directory.Move(original, standard);
        Check(MediaCacheSettings.Reset().Source == "app", "default works after recovery");
        MediaCacheSettings.Choose(parent);
        MediaCacheSettings.Inspect(true);
        Check(!File.Exists(preview) && File.ReadAllText(document) == "retain" &&
              File.ReadAllText(entry) == "prior" && File.Exists(DatabaseFactory.DatabasePath),
              "clear affects only selected owned cache");
        Console.WriteLine("CACHE_PREFERENCES=PASS");
        return 0;
    }

    private static void Reject(string parent)
    {
        try { MediaCacheSettings.Choose(parent); }
        catch (IOException) { return; }
        throw new InvalidOperationException("Unsafe cache path accepted");
    }

    private static void Check(bool ok, string what)
    {
        if (!ok) throw new InvalidOperationException("Cache check failed: " + what);
        Console.WriteLine("PASS " + what);
    }
}
