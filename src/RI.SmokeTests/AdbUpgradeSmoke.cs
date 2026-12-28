using System.Diagnostics;
using System.Formats.Tar;
using System.Text;
using RI.DesktopHost;

internal static class AdbUpgradeSmoke
{
    internal static async Task Run(string root)
    {
        using var stop = new CancellationTokenSource(TimeSpan.FromSeconds(18));
        if (EmbeddedAdb.Available) await VerifyInstallation(root, stop.Token);
        else VerifyLocalSelection(root);
        await VerifyBatch(stop.Token);
        await VerifyStalledScan(root, stop.Token);
        await VerifyTar(root, stop.Token);
    }

    private static void VerifyLocalSelection(string root)
    {
        var sdk = Directory.CreateDirectory(Path.Combine(root, "sdk", "platform-tools"));
        var stub = Path.Combine(sdk.FullName, "adb.exe");
        File.WriteAllText(stub, "discovery only - never execute");
        var prior = Environment.GetEnvironmentVariable("ANDROID_HOME");
        try
        {
            Environment.SetEnvironmentVariable("ANDROID_HOME", sdk.Parent!.FullName);
            Check(AdbPhoneTransport.ResolveExecutable(null) == stub, "locates local SDK without bundling it");
            var manual = Path.Combine(root, "adb.exe");
            File.WriteAllText(manual, "selection only");
            Check(AdbPhoneTransport.ResolveExecutable(manual) == manual, "manual selection wins");
            Check(!Directory.Exists(Path.Combine(root, "isolated-adb")), "no implicit ADB extraction");
        }
        finally { Environment.SetEnvironmentVariable("ANDROID_HOME", prior); }
        Console.WriteLine("LOCAL_ADB=PASS (SDK discovery and explicit override; no binary bundled)");
    }

    private static async Task VerifyInstallation(string root, CancellationToken token)
    {
        Check(EmbeddedAdb.Available, "packaged ADB is available");
        var directory = Path.Combine(root, "isolated-adb");
        var exe = EmbeddedAdb.Install(directory);
        Check(Directory.GetFiles(directory).Select(Path.GetFileName).Order().SequenceEqual(
            new[] { "adb.exe", "AdbWinApi.dll", "AdbWinUsbApi.dll" }.Order()), "only the three runtime files were extracted");
        var stamp = File.GetLastWriteTimeUtc(exe);
        Check(EmbeddedAdb.Install(directory) == exe && File.GetLastWriteTimeUtc(exe) == stamp, "valid files are reused");
        var dll = Path.Combine(directory, "AdbWinApi.dll");
        var expected = File.ReadAllBytes(dll);
        File.WriteAllText(dll, "invalid content");
        EmbeddedAdb.Install(directory);
        Check(File.ReadAllBytes(dll).SequenceEqual(expected) && !Directory.EnumerateFiles(directory, "*.tmp").Any(),
            "invalid binary is repaired and staging is removed");
        var adbHome = Directory.CreateDirectory(Path.Combine(root, "adb-profile")).FullName;
        var previousHome = Environment.GetEnvironmentVariable("ANDROID_USER_HOME");
        var previousSdkHome = Environment.GetEnvironmentVariable("ANDROID_SDK_HOME");
        try
        {
            Environment.SetEnvironmentVariable("ANDROID_USER_HOME", adbHome);
            Environment.SetEnvironmentVariable("ANDROID_SDK_HOME", adbHome);
            var version = await AdbPhoneTransport.RunCommand(exe, ["version"], null, token);
            Check(version.Ok && version.Output.Contains("37.0.1", StringComparison.Ordinal), "extracted adb runs with only the declared runtime set");
        }
        finally
        {
            Environment.SetEnvironmentVariable("ANDROID_USER_HOME", previousHome);
            Environment.SetEnvironmentVariable("ANDROID_SDK_HOME", previousSdkHome);
        }
        Console.WriteLine("EMBEDDED_ADB=PASS (extraction, verification, repair and isolated version command)");
    }

    private static async Task VerifyBatch(CancellationToken token)
    {
        using var data = new MemoryStream();
        void Line(string text) => data.Write(Encoding.UTF8.GetBytes(text + "\n"));
        Line("IRADB3");
        for (var index = 0; index < 30_000; index++)
            Line($"10240 1760000000 DCIM/旅行 相册/照片 {index:D5}.jpg");
        Line("10240 1760000000 DCIM/Hidden/photo.jpg");
        Line("0 1760000000 DCIM/Hidden/.nomedia");
        Line("10240 1760000000 DCIM/.thumbnails/photo.jpg");
        Line("0 1760000000 DCIM/zero.jpg");
        Line("10240 1760000000 Download/not-selected.jpg");
        Line("IRADB-END");
        data.Position = 0;
        var watch = Stopwatch.StartNew();
        var result = await AdbBatchScan.Read(data, false, () => { }, token);
        Check(result?.Count == 30_000 && result[0].RelativePath == "DCIM/旅行 相册/照片 00000.jpg",
            "batch stream parsing preserves Unicode and spaces, and excludes hidden, empty or unchecked items");
        var elapsed = watch.Elapsed.TotalMilliseconds;
        using var broken = new MemoryStream(Encoding.UTF8.GetBytes("IRADB3\n10240 1760000000 DCIM/a\n.jpg\nIRADB-END\n"));
        var fallbackUsed = false;
        async IAsyncEnumerable<PhoneFile> Legacy()
        {
            fallbackUsed = true;
            await Task.Yield();
            yield return new PhoneFile("/storage/emulated/0/DCIM/original.jpg", "DCIM/original.jpg", 10, 5, 0);
        }
        await foreach (var item in AdbBatchScan.Choose(() => AdbBatchScan.Read(broken, false, () => { }, token), Legacy, token))
            Check(item.RelativePath == "DCIM/original.jpg", "unsupported protocol does not publish a partial batch");
        Check(fallbackUsed && AdbBatchScan.Script.Contains("toybox stat -c '%s %Y %n' -- {} +") &&
            !AdbBatchScan.Script.Contains("-exec sh -c 'test"), "batch stat and compatibility fallback");
        Console.WriteLine($"ADB_BATCH=PASS (30000 records, {elapsed:F1} ms host-only parsing)");
    }

    private static async Task VerifyStalledScan(string root, CancellationToken token)
    {
        var powershell = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.System), "WindowsPowerShell",
            "v1.0", "powershell.exe");

        string[] Stall(string pidFile) => ["-NoProfile", "-NonInteractive", "-Command",
            $"[IO.File]::WriteAllText('{pidFile.Replace("'", "''")}', [string]$PID); " +
            "[Console]::Out.WriteLine('IRADB3'); [Console]::Error.WriteLine(('x' * 262144)); Start-Sleep -Seconds 30"];

        var timeoutPid = Path.Combine(root, "scan-first-record.pid");
        using var cancellation = CancellationTokenSource.CreateLinkedTokenSource(token);
        var cancelPid = Path.Combine(root, "scan-cancel.pid");
        var activity = 0;
        var watch = Stopwatch.StartNew();
        var fallbackUsed = false;
        async IAsyncEnumerable<PhoneFile> Fallback()
        {
            fallbackUsed = true;
            Check(Exited(timeoutPid), "the stalled batch child is gone before fallback starts");
            await Task.Yield();
            yield return new PhoneFile("/storage/emulated/0/DCIM/ok.jpg", "DCIM/ok.jpg", 10, 5, 0);
        }
        await foreach (var file in AdbBatchScan.Choose(
                           () => AdbPhoneTransport.TryBatchProcess(powershell, Stall(timeoutPid), false,
                               () => activity++, TimeSpan.FromSeconds(2), token, true), Fallback, token))
            Check(file.RelativePath == "DCIM/ok.jpg", "first-record timeout produces fallback results");
        Check(fallbackUsed && activity == 0 && watch.Elapsed < TimeSpan.FromSeconds(8),
            "the header and a full stderr pipe do not extend the first-record deadline");

        var pending = AdbPhoneTransport.TryBatchProcess(powershell, Stall(cancelPid), false,
            () => activity++, TimeSpan.FromSeconds(15), cancellation.Token, true);
        while (!File.Exists(cancelPid) || new FileInfo(cancelPid).Length == 0)
        {
            Check(!pending.IsCompleted, "the scan must be running before cancellation");
            await Task.Delay(20, token);
        }
        watch.Restart();
        await cancellation.CancelAsync();
        try
        {
            await pending;
            throw new InvalidOperationException("Scan cancellation was swallowed.");
        }
        catch (OperationCanceledException) when (cancellation.IsCancellationRequested) { }
        Check(Exited(cancelPid) && watch.Elapsed < TimeSpan.FromSeconds(3), "cancel promptly releases the running scan process");
        Console.WriteLine("ADB_SCAN_TIMEOUT=PASS (real Windows child, stderr drain, first-record fallback and cancellation)");

        static bool Exited(string pidFile)
        {
            var pid = int.Parse(File.ReadAllText(pidFile));
            try { using var child = Process.GetProcessById(pid); return child.HasExited; }
            catch (ArgumentException) { return true; }
        }
    }

    private static async Task VerifyTar(string root, CancellationToken token)
    {
        var stamp = DateTimeOffset.FromUnixTimeSeconds(1760000000);
        var first = new PhoneFile("1", "DCIM/旅行 相册/照片.jpg", 5, stamp.ToUnixTimeMilliseconds(), 0);
        var second = new PhoneFile("2", "Movies/Clip 1.mp4", 5, stamp.ToUnixTimeMilliseconds(), 0);
        const string content = "hello";
        MemoryStream Archive(params string[] names)
        {
            var output = new MemoryStream();
            using (var writer = new TarWriter(output, TarEntryFormat.Pax, leaveOpen: true))
            {
                foreach (var name in names) writer.WriteEntry(new PaxTarEntry(TarEntryType.RegularFile, name)
                {
                    DataStream = new MemoryStream(Encoding.ASCII.GetBytes(content)),
                    ModificationTime = stamp
                });
            }
            output.Position = 0;
            return output;
        }
        var completed = new List<string>();
        using var good = Archive(first.RelativePath, second.RelativePath);
        await AdbTarStream.Read(good, [first, second], Consume, () => { }, token);
        Check(completed.SequenceEqual([first.RelativePath, second.RelativePath]), "tar direct streaming preserves spaces and Unicode");

        completed.Clear();
        using var broken = Archive(first.RelativePath, "../unexpected.mp4");
        try
        {
            await AdbTarStream.Read(broken, [first, second], Consume, () => { }, token);
            throw new InvalidOperationException("Invalid archive entry was accepted");
        }
        catch (InvalidDataException) { }
        Check(completed.SequenceEqual([first.RelativePath]), "only an expected completed entry is handed to the staged writer");
        var remaining = AdbTarStream.Remaining([first, second], completed.ToHashSet(StringComparer.Ordinal)).ToArray();
        Check(remaining.SequenceEqual([second]), "fallback excludes already committed entries");
        var pull = await PhoneImportFiles.StagePull(root, second.Size,
            (path, stop) => File.WriteAllTextAsync(path, content, stop), token);
        Check(File.ReadAllText(pull) == content, "the fallback payload stays private until its exact length is verified");
        File.Delete(pull);
        try
        {
            await PhoneImportFiles.StagePull(root, second.Size,
                (path, stop) => File.WriteAllTextAsync(path, "shortened", stop), token);
            throw new InvalidOperationException("An invalid fallback payload was accepted.");
        }
        catch (IOException) { }
        Check(!Directory.EnumerateFiles(root, "*.part").Any(), "failed pull leaves no staging files");
        var group = AdbTarStream.Group(Enumerable.Repeat(first, 2000)).ToArray();
        Check(group.Length > 1 && group.Sum(part => part.Count) == 2000, "long file lists are split without dropping paths");
        Console.WriteLine("ADB_TAR=PASS (Unicode, streaming stage, unexpected entry rejection, remaining-file fallback and command bounds)");

        async Task Consume(PhoneFile file, Stream source)
        {
            var staged = await PhoneImportFiles.Stage(root, file.Size,
                (target, stop) => AdbTarStream.CopyEntry(source, target, () => { }, stop), token);
            try
            {
                Check(await File.ReadAllTextAsync(staged, token) == content, "tar bytes are preserved");
                completed.Add(file.RelativePath);
            }
            finally { File.Delete(staged); }
        }
    }

    private static void Check(bool passed, string label)
    {
        if (!passed) throw new InvalidOperationException("ADB upgrade check failed: " + label);
    }
}
