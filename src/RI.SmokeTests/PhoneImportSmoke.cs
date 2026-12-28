using System.Text.Json;
using RI.DesktopHost;
using RI.Infrastructure.Data;
using RI.Infrastructure.Imaging;

internal static class PhoneImportSmoke
{
    public static int Run()
    {
        using var run = TestRunDirectory.Create("phone-import");
        run.UseAsDatabaseDirectory();
        DatabaseFactory.Initialize();
        VerifyRules();
        var files = Directory.CreateDirectory(Path.Combine(run.Root, "incoming")).FullName;
        VerifyInterruptedTransfer(files).GetAwaiter().GetResult();
        VerifyAlbumRemoval(run.Root);
        VerifyFingerprints(files);
        VerifyAlbumPreviewHelpers();
        WirelessAdbSmoke.Run(run.Root).GetAwaiter().GetResult();
        IrSyncSmoke.Run(run.Root).GetAwaiter().GetResult();
        AdbUpgradeSmoke.Run(run.Root).GetAwaiter().GetResult();
        VerifyCache(run.Root, files);
        Console.WriteLine("PHONE_IMPORT=PASS (filters, capture time, 30000 fingerprints, interrupted 4 GiB transfer simulation, album preview & fallback, wireless ADB, cache scope)");
        return 0;
    }

    private static void VerifyRules()
    {
        Check(PhoneImportRules.AllowMediaPath("DCIM/Camera/猫📷.jpg", false), "camera");
        Check(!PhoneImportRules.AllowMediaPath("Android/data/Camera/a.jpg", true), "excluded Android data");
        Check(!PhoneImportRules.AllowMediaPath("DCIM/.thumbnails/a.jpg", true), "excluded thumbnails");
        Check(!PhoneImportRules.AllowMediaPath("Pictures/.trashed-old/a.jpg", true), "excluded trash");
        Check(!PhoneImportRules.AllowMediaPath("Download/a.mp4", false) &&
              PhoneImportRules.AllowMediaPath("Download/a.mp4", true), "optional downloads");
        foreach (var hiddenFolder in new[] { ".globalTrash", ".gs_fs0", ".gs_fs6", ".any" })
            Check(!PhoneImportRules.AllowMediaPath("DCIM/" + hiddenFolder + "/0/a.jpg", false), "hidden subtree " + hiddenFolder);
        Check(!PhoneImportRules.HasImportableBytes(0) && PhoneImportRules.HasImportableBytes(1), "empty album excluded");
        var phonePath = Path.Combine(DatabaseFactory.DataDirectory, "Phone");
        Check(PhoneImportRules.DestinationRoot(phonePath + Path.DirectorySeparatorChar) == phonePath &&
              PhoneImportRules.DestinationRoot(DatabaseFactory.DataDirectory) == phonePath, "Phone destination added once");
        Check(PhoneImportRules.HasWebpSignature("RIFF0000WEBPVP8L"u8) &&
              !PhoneImportRules.HasWebpSignature("RIFF0000WAVEfmt "u8), "WebP content sniff");
        Check(PhoneImportRules.HasNoMedia(["a.jpg", ".nomedia"]), "nomedia");
        Check(PhoneImportRules.FileSegment("猫📷") == "猫📷" &&
              PhoneImportRules.FileSegment("a:b") != PhoneImportRules.FileSegment("a?b") &&
              PhoneImportRules.FileSegment(new string('a', 256)).Length <= 92, "safe names");
        var meta = new DateTimeOffset(2025, 1, 2, 3, 4, 5, TimeSpan.Zero);
        var device = meta.AddDays(1);
        var fallback = meta.AddDays(2);
        const string name = "IMG_20241114_153022.jpg";
        Check(PhoneImportRules.ResolveCaptureTime(meta, device, name, fallback) == meta, "metadata first");
        Check(PhoneImportRules.ResolveCaptureTime(null, device, name, fallback) == device, "device second");
        var named = PhoneImportRules.ResolveCaptureTime(null, null, name, fallback);
        Check(named.Year == 2024 && named.Month == 11 && named.Day == 14 &&
              named.Hour == 15 && named.Minute == 30 && named.Second == 22, "name third");
        var screenshot = PhoneImportRules.ResolveCaptureTime(null, null, "Screenshot_2024-11-14-16-30-22.png", fallback);
        Check(screenshot.Year == 2024 && screenshot.Hour == 16, "screenshot timestamp");
        Check(PhoneImportRules.ResolveCaptureTime(null, null, "example.mov", fallback) == fallback, "mtime fallback");
    }

    private static async Task VerifyInterruptedTransfer(string root)
    {
        const long expected = 4L * 1024 * 1024 * 1024;
        var existing = Path.Combine(root, "existing.mp4");
        File.WriteAllText(existing, "preserve");
        try
        {
            await PhoneImportFiles.Stage(root, expected, async (output, token) =>
            {
                await output.WriteAsync(new byte[4096], token);
                throw new IOException("simulated cable disconnect");
            }, CancellationToken.None);
            throw new InvalidOperationException("Failed transfer was accepted.");
        }
        catch (IOException) { }
        Check(Directory.GetFiles(root, "*.part").Length == 0 && File.ReadAllText(existing) == "preserve", "disconnect cleanup");

        try
        {
            await PhoneImportFiles.Stage(root, expected,
                (output, token) => output.WriteAsync(new byte[4096], token).AsTask(), CancellationToken.None);
            throw new InvalidOperationException("A truncated stream that ended normally was accepted.");
        }
        catch (IOException) { }
        Check(Directory.GetFiles(root, "*.part").Length == 0, "truncated stream cleanup");
        using (var connection = DatabaseFactory.Open())
        using (var command = connection.CreateCommand())
        {
            command.CommandText = "SELECT COUNT(*) FROM phone_imports;";
            Check((long)command.ExecuteScalar()! == 0, "no fingerprint after interrupted transfer");
        }

        using var cancellation = new CancellationTokenSource();
        try
        {
            await PhoneImportFiles.Stage(root, expected, async (output, token) =>
            {
                await output.WriteAsync(new byte[4096], token);
                await cancellation.CancelAsync();
                token.ThrowIfCancellationRequested();
            }, cancellation.Token);
            throw new InvalidOperationException("Cancelled transfer was accepted.");
        }
        catch (OperationCanceledException) { }
        Check(Directory.GetFiles(root, "*.part").Length == 0, "cancel cleanup");
    }

    private static void VerifyFingerprints(string root)
    {
        const string id = "test-device";
        var path = Path.Combine(root, "Camera.jpg");
        File.WriteAllBytes(path, [1, 2, 3]);
        var first = new PhoneFingerprint(id, "DCIM/Camera/0.jpg", 3, 123);
        var capture = DateTimeOffset.UtcNow;
        PhoneImportStore.CommitFile(root, "Test Device", path, first, capture, 1, 1);
        using (var connection = DatabaseFactory.Open())
        using (var command = connection.CreateCommand())
        {
            command.CommandText = """
                WITH RECURSIVE numbers(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM numbers WHERE i < 29999)
                INSERT INTO images(path,file_name,ext,size_bytes,mtime,folder_id,indexed_at)
                SELECT 'synthetic-'||i, i||'.jpg', '.jpg', 3, 0, (SELECT folder_id FROM images LIMIT 1), 0
                FROM numbers;
                INSERT INTO phone_imports(device_id,remote_path,source_size,source_modified_at,asset_id,captured_at)
                SELECT 'test-device', 'DCIM/Camera/'||substr(path,11)||'.jpg', 3, 123, id, 0
                FROM images WHERE path LIKE 'synthetic-%';
                """;
            command.ExecuteNonQuery();
        }
        var saved = PhoneImportStore.ReadFingerprints(id);
        var newCount = Enumerable.Range(0, 30001)
            .Count(i => !saved.ContainsKey(first with { RelativePath = $"DCIM/Camera/{i}.jpg" }));
        Check(saved.Count == 30000 && saved[first] == path && newCount == 1, "incremental comparison of 30000 files");
        Check(!saved.ContainsKey(first with { ModifiedAt = 124 }), "modified file is a new revision");
    }

    private static void VerifyAlbumRemoval(string testRoot)
    {
        const string device = "android-removal";
        var root = Directory.CreateDirectory(Path.Combine(testRoot, "Phone", "Device")).FullName;
        var camera = Directory.CreateDirectory(Path.Combine(root, "DCIM", "Camera")).FullName;
        var pictures = Directory.CreateDirectory(Path.Combine(root, "Pictures", "Camera")).FullName;
        File.WriteAllText(Path.Combine(root, ".ir-phone-owner"), PhoneImportRules.StableSuffix(device));

        PhoneFingerprint Add(string directory, string leaf, string remote)
        {
            var path = Path.Combine(directory, leaf);
            File.WriteAllText(path, "trip");
            var fingerprint = new PhoneFingerprint(device, remote, 4, 456);
            PhoneImportStore.CommitFile(root, "Device", path, fingerprint, DateTimeOffset.UtcNow, 1, 1);
            return fingerprint;
        }

        var keep = Add(pictures, "keep.jpg", "Pictures/Camera/keep.jpg");
        var remove = Add(camera, "remove.jpg", "DCIM/Camera/remove.jpg");
        var edited = Add(camera, "edited.jpg", "DCIM/Camera/edited.jpg");
        File.AppendAllText(Path.Combine(camera, "edited.jpg"), " edited");
        var unrelated = Path.Combine(camera, "unindexed.jpg");
        File.WriteAllText(unrelated, "unindexed");

        var bridge = new DesktopBridge(null!);
        var options = new JsonSerializerOptions(JsonSerializerDefaults.Web);
        JsonElement Call(string method, object input) => JsonSerializer.SerializeToElement(
            bridge.InvokeAsync(method, JsonSerializer.SerializeToElement(input)).GetAwaiter().GetResult(), options);
        var albums = Call("getSnapshot", new { }).GetProperty("subfolders").EnumerateArray()
            .Where(node => node.TryGetProperty("remotePath", out _)).ToArray();
        Check(albums.Length == 2 && albums.All(album => album.GetProperty("name").GetString() == "Camera") &&
            albums[0].GetProperty("id").GetString() != albums[1].GetProperty("id").GetString(), "separate same-name album routes");
        var removed = Call("phoneRemoveAlbum", new { key = PhoneImportRules.AlbumKey(device, "DCIM/Camera"), deleteCopies = true })
            .Deserialize<PhoneAlbumRemoval>(options)!;
        var remaining = PhoneImportStore.ReadFingerprints(device);
        Check(removed.Removed == 2 && removed.DeletedCopies == 1 && removed.KeptCopies == 1, "owned copies only");
        Check(!remaining.ContainsKey(remove) && !remaining.ContainsKey(edited) && remaining.ContainsKey(keep),
            "fingerprints clear only for exact device album");
        Check(!File.Exists(Path.Combine(camera, "remove.jpg")) && File.Exists(Path.Combine(camera, "edited.jpg")) &&
              File.Exists(unrelated), "edited and unindexed files preserved");
        var retained = Call("phoneRemoveAlbum", new { key = PhoneImportRules.AlbumKey(device, "Pictures/Camera"), deleteCopies = false })
            .Deserialize<PhoneAlbumRemoval>(options)!;
        Check(retained.Removed == 1 && retained.DeletedCopies == 0 && File.Exists(Path.Combine(pictures, "keep.jpg")) &&
              PhoneImportStore.ReadFingerprints(device).Count == 0, "index-only removal and reimport fingerprint");
        var rescan = Call("rescanLibrary", new { });
        Check(rescan.GetProperty("added").GetInt32() == 0 &&
              !rescan.GetProperty("snapshot").GetProperty("subfolders").EnumerateArray().Any(node => node.TryGetProperty("remotePath", out _)),
              "rescanning does not reindex retained local copies");
        var reimportable = new[] { keep, remove, edited }.Count(item => !PhoneImportStore.ReadFingerprints(device).ContainsKey(item));
        Check(reimportable == 3, "removed phone files count as new during the next scan");
    }

    private static void VerifyAlbumPreviewHelpers()
    {
        var candidates = new (PhoneFile File, bool IsPending)[]
        {
            (new PhoneFile("v1", "DCIM/Camera/clip.mp4", 4096, 900, 900), true),
            (new PhoneFile("huge", "DCIM/Camera/raw.jpg", 25L * 1024 * 1024, 950, 950), true),
            (new PhoneFile("old", "DCIM/Camera/old.jpg", 2048, 100, 100), false),
            (new PhoneFile("new1", "DCIM/Camera/new1.jpg", 2048, 300, 300), true),
            (new PhoneFile("new2", "DCIM/Camera/new2.png", 2048, 500, 500), true),
            (new PhoneFile("new3", "DCIM/Camera/new3.webp", 2048, 400, 400), true),
            (new PhoneFile("new4", "DCIM/Camera/new4.jpg", 2048, 200, 200), true)
        };
        var picked = PhoneImportService.SelectPreviewCandidates(candidates, 3);
        Check(picked.Length == 3 && picked[0].Id == "new2" && picked[1].Id == "new3" && picked[2].Id == "new1",
            "preview candidate prioritization excludes videos/oversized files and prefers newest pending images");

        // Valid 1x1 PNG encodes cleanly into lightweight JPEG data URL; invalid bytes degrade cleanly to null.
        var pngBytes = Convert.FromBase64String(
            "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+X2m0AAAAASUVORK5CYII=");
        using (var pngStream = new MemoryStream(pngBytes))
        {
            var dataUrl = PhoneImportService.EncodePreviewDataUrl(pngStream, 240);
            Check(dataUrl is not null && dataUrl.StartsWith("data:image/jpeg;base64,", StringComparison.Ordinal),
                "preview encoder outputs JPEG data URL");
        }
        using (var brokenStream = new MemoryStream(new byte[] { 1, 2, 3, 4, 5 }))
        {
            Check(PhoneImportService.EncodePreviewDataUrl(brokenStream, 240) is null,
                "corrupted preview bytes degrade to null without throwing");
        }

        var jobState = new PhoneJobState("importing", "DCIM/Camera", 2, 5, 2, 0, 0, "", null, [], 1024, 4096);
        Check(jobState.ImportedBytes == 1024 && jobState.TotalBytes == 4096, "job state exposes byte progress");

        var bridge = new DesktopBridge(null!);
        var emptyPreviews = bridge.InvokeAsync("phoneAlbumPreview",
            JsonSerializer.SerializeToElement(new { albumPath = "DCIM/Camera", limit = 3 })).GetAwaiter().GetResult() as string[];
        Check(emptyPreviews is not null && emptyPreviews.Length == 0, "phoneAlbumPreview degrades to empty without active scan");
        var cancelled = bridge.InvokeAsync("phonePreviewCancel",
            JsonSerializer.SerializeToElement(new { })).GetAwaiter().GetResult();
        Check(cancelled is true, "phonePreviewCancel succeeds safely");
    }

    private static void VerifyCache(string testRoot, string originals)
    {
        var foreign = Directory.CreateDirectory(Path.Combine(testRoot, "preserve")).FullName;
        var original = Path.Combine(foreign, "a.jpg");
        File.WriteAllText(original, "original");
        var path = MediaCacheSettings.Root;
        var bucket = Directory.CreateDirectory(Path.Combine(path, "256")).FullName;
        var cache = Path.Combine(bucket, new string('a', 40) + ".jpg");
        File.WriteAllText(cache, "cache");
        var unrelated = Path.Combine(bucket, "user.jpg");
        File.WriteAllText(unrelated, "retain");
        Check(MediaCacheSettings.Inspect(false).Bytes == 5, "count known cache only");
        MediaCacheSettings.Inspect(true);
        Check(!File.Exists(cache) && File.ReadAllText(unrelated) == "retain" &&
              File.ReadAllText(original) == "original" && File.Exists(DatabaseFactory.DatabasePath), "cache deletion scope");
        try
        {
            MediaCacheSettings.Choose(originals);
            throw new InvalidOperationException("Unsafe cache path was accepted.");
        }
        catch (IOException) { }
    }

    private static void Check(bool value, string description)
    {
        if (!value) throw new InvalidOperationException("Phone import check failed: " + description);
    }
}
