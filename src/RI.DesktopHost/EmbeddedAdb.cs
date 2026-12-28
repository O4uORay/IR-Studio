using System.IO;
using System.Security.Cryptography;

namespace RI.DesktopHost;

internal static class EmbeddedAdb
{
    // Official Windows Platform-Tools 37.0.1. A source update requires deliberate hash changes.
    private static readonly (string Name, string Sha256)[] Files =
    [
        ("AdbWinApi.dll", "C1D653030B4BDE65D3E07E4D0B0979E17BE56DF1436CDD15528630F27808050D"),
        ("AdbWinUsbApi.dll", "0710E894D9B40F71A670C13C694079D564C92C1279DA382CFE4850983AAEBE1B"),
        ("adb.exe", "B4A6B455702684652CCCF7B46258B29E653538904359A58FD4931CF3EF286B3F")
    ];
    private static readonly System.Reflection.Assembly Assembly = typeof(EmbeddedAdb).Assembly;

    internal static bool Available => Assembly.GetManifestResourceInfo("IR.Adb.adb.exe") is not null;

    internal static string EnsureInstalled()
    {
        var local = Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData);
        if (string.IsNullOrWhiteSpace(local)) throw new IOException(global::IRSnap.InterfaceLanguage.Text("无法定位 Windows 本地应用数据目录。", "Windows app data unavailable."));
        return Install(Path.Combine(local, "IR Studio", "tools", "adb"));
    }

    internal static string Install(string root)
    {
        root = Path.GetFullPath(root);
        var name = @"Local\IR.Adb." + PhoneImportRules.StableSuffix(root.ToUpperInvariant());
        using var mutex = new Mutex(false, name);
        try
        {
            if (!mutex.WaitOne(TimeSpan.FromSeconds(5))) throw new IOException(global::IRSnap.InterfaceLanguage.Text("内置 ADB 正在准备，请稍后重试。", "Preparing ADB. Retry shortly."));
        }
        catch (AbandonedMutexException) { /* A preceding process exited while installing. Revalidate all files. */ }

        try
        {
            PhoneImportFiles.RejectLinks(root);
            Directory.CreateDirectory(root);
            PhoneImportFiles.RejectLinks(root);
            foreach (var (leaf, hash) in Files)
            {
                var destination = Path.Combine(root, leaf);
                PhoneImportFiles.RejectLinks(destination);
                if (Matches(destination, hash)) continue;
                var temporary = Path.Combine(root, ".adb-" + Guid.NewGuid().ToString("N") + ".tmp");
                try
                {
                    using (var resource = Assembly.GetManifestResourceStream("IR.Adb." + leaf)
                        ?? throw new IOException(global::IRSnap.InterfaceLanguage.Text("内置 ADB 资源不完整。", "Incomplete ADB installation.")))
                    using (var output = new FileStream(temporary, FileMode.CreateNew, FileAccess.Write, FileShare.None))
                    {
                        resource.CopyTo(output);
                        output.Flush(flushToDisk: true);
                    }
                    if (!Matches(temporary, hash)) throw new IOException(global::IRSnap.InterfaceLanguage.Text("内置 ADB 文件校验未通过。", "ADB verification failed."));
                    PhoneImportFiles.RejectLinks(destination);
                    File.Move(temporary, destination, overwrite: true);
                }
                finally { PhoneImportFiles.TryDeleteOwned(temporary); }
            }
            return Path.Combine(root, "adb.exe");
        }
        finally { mutex.ReleaseMutex(); }
    }

    private static bool Matches(string path, string hash)
    {
        if (!File.Exists(path)) return false;
        using var input = new FileStream(path, FileMode.Open, FileAccess.Read, FileShare.Read | FileShare.Delete);
        return Convert.ToHexString(SHA256.HashData(input)) == hash;
    }
}
