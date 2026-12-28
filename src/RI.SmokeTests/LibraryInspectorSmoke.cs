using System.Text.Json;
using Microsoft.Data.Sqlite;
using RI.Core.Entities;
using RI.DesktopHost;
using RI.Infrastructure.Data;

internal static class LibraryInspectorSmoke
{
    public static int Run()
    {
        using var run = TestRunDirectory.Create("library-inspector");
        var root = run.Root;
        run.UseAsDatabaseDirectory();
        DatabaseFactory.Initialize();
        var library = new LibraryRepository();
        var studio = new StudioRepository();
        var folder = library.AddFolder(Path.Combine(root, "assets"));
        var path = Path.Combine(folder.Path, "Forest_100%.png");
        var id = library.UpsertImage(new ImageItem
        {
            Path = path, FileName = Path.GetFileName(path), Extension = ".png", FolderId = folder.Id
        });
        using (var connection = DatabaseFactory.Open())
        using (var command = connection.CreateCommand())
        {
            // Emulate an existing database lacking the new table, with existing records retained.
            command.CommandText = "DROP TABLE IF EXISTS asset_colors; UPDATE images SET display_name='Sketch', note='À vérifier';";
            command.ExecuteNonQuery();
        }
        DatabaseFactory.Initialize();
        studio.SetTags(path, ["世界观"]);
        studio.SaveMetadata(new StudioMetadata
        {
            ImageId = id, Path = path, Prompt = "misty landscape", NegativePrompt = "oversaturated",
            Model = "checkpoint_a.safetensors", Loras = "LineArt.safetensors"
        });

        var bridge = new DesktopBridge(null!);
        JsonElement Invoke(DesktopBridge instance, string method, object args)
            => JsonSerializer.SerializeToElement(
                instance.InvokeAsync(method, JsonSerializer.SerializeToElement(args)).GetAwaiter().GetResult(),
                new JsonSerializerOptions(JsonSerializerDefaults.Web));

        var failures = 0;
        void Check(string name, Action test)
        {
            try { test(); Console.WriteLine($"PASS {name}"); }
            catch (Exception ex) { failures++; Console.Error.WriteLine($"FAIL {name}: {ex.Message}"); }
        }
        static void Require(bool value)
        {
            if (!value) throw new InvalidOperationException("Unexpected Bridge result");
        }

        Check("filename, title, note, tag, prompt, negative prompt, model and LoRA", () =>
        {
            foreach (var query in new[] { "  forest_  ", "sketch", "à VÉRIFIER", "世界观", "misty landscape", "oversaturated", "checkpoint_a", "lineART" })
            {
                var matches = Invoke(bridge, "searchAssets", new { query });
                Require(matches.GetArrayLength() == 1 && matches[0].GetInt64() == id);
            }
            foreach (var query in new[] { "not indexed", "99%", "' OR 1=1 --" })
                Require(Invoke(bridge, "searchAssets", new { query }).GetArrayLength() == 0);
            Require(Invoke(bridge, "searchAssets", new { query = "100%" })[0].GetInt64() == id);
            studio.SetTags(path, ["新标签"]);
            Require(Invoke(bridge, "searchAssets", new { query = "世界观" }).GetArrayLength() == 0);
            Require(Invoke(bridge, "searchAssets", new { query = "新标签" })[0].GetInt64() == id);
        });
        Check("color on existing schema, reopen and replace", () =>
        {
            Require(Invoke(bridge, "getAsset", new { path }).GetProperty("color").ValueKind == JsonValueKind.Null);
            Require(Invoke(bridge, "setAssetColor", new { assetId = id, color = "#AABBCC" }).GetString() == "#aabbcc");
            SqliteConnection.ClearAllPools();
            var reopened = new DesktopBridge(null!);
            Require(Invoke(reopened, "getAsset", new { path }).GetProperty("color").GetString() == "#aabbcc");
            Invoke(reopened, "setAssetColor", new { assetId = id, color = "#112233" });
            Require(Invoke(bridge, "getAsset", new { path }).GetProperty("color").GetString() == "#112233");
        });
        Check("invalid color and missing asset are rejected", () =>
        {
            void Reject(long assetId, string color)
            {
                try { Invoke(bridge, "setAssetColor", new { assetId, color }); }
                catch (ArgumentException) { return; }
                catch (InvalidOperationException) { return; }
                throw new Exception("Unexpected successful update");
            }
            Reject(id, "red");
            Reject(long.MaxValue, "#112233");
            Require(Invoke(bridge, "getAsset", new { path }).GetProperty("color").GetString() == "#112233");
        });
        Check("asset notes persist, clear and keep other settings on host reopen", () =>
        {
            Invoke(bridge, "saveUiSettings", new
            {
                layout = new { toolbarCollapsed = true },
                assetNotes = new Dictionary<string, string> { [id.ToString()] = "手写便签" }
            });
            var reopened = new DesktopBridge(null!);
            var saved = Invoke(reopened, "getUiSettings", new { });
            Require(saved.GetProperty("assetNotes").GetProperty(id.ToString()).GetString() == "手写便签");
            Invoke(reopened, "saveUiSettings", new { assetNotes = new Dictionary<string, string> { [id.ToString()] = "" } });
            saved = Invoke(bridge, "getUiSettings", new { });
            Require(saved.GetProperty("assetNotes").GetProperty(id.ToString()).GetString() == "");
            Require(saved.GetProperty("layout").GetProperty("toolbarCollapsed").GetBoolean());
            Require(Invoke(bridge, "getAsset", new { path }).GetProperty("note").GetString() == "À vérifier");
        });
        Check("EXIF DateTimeOriginal and offset reach the asset list and detail", () =>
        {
            Directory.CreateDirectory(folder.Path);
            var exifPath = Path.Combine(folder.Path, "拍摄 100%.tif");
            // One grayscale pixel with an EXIF IFD containing DateTimeOriginal and OffsetTimeOriginal.
            File.WriteAllBytes(exifPath, Convert.FromHexString(
                "49492a00080000000a000001040001000000010000000101040001000000010000000201030001000000080000000301030001000000010000000601030001000000010000001101040001000000bf0000001501030001000000010000001601040001000000010000001701040001000000010000006987040001000000860000000000000002000390020014000000a40000001190020007000000b800000000000000323032343a30353a31322031323a30303a3030002b30383a30300080"));
            var indexed = new DateTimeOffset(2026, 1, 1, 0, 0, 0, TimeSpan.Zero).ToUnixTimeMilliseconds();
            var exifId = library.UpsertImage(new ImageItem
            {
                Path = exifPath, FileName = Path.GetFileName(exifPath), Extension = ".tif", FolderId = folder.Id,
                SizeBytes = new FileInfo(exifPath).Length, ModifiedAt = File.GetLastWriteTimeUtc(exifPath).Ticks, IndexedAt = indexed
            });
            var expected = new DateTimeOffset(2024, 5, 12, 12, 0, 0, TimeSpan.FromHours(8)).ToUnixTimeMilliseconds();
            var detail = Invoke(bridge, "getAsset", new { path = exifPath });
            Require(detail.GetProperty("exifTakenAt").GetInt64() == expected && detail.GetProperty("captureSortAt").GetInt64() == expected);
            Require(detail.GetProperty("indexedAt").GetInt64() == indexed);
            var item = Invoke(bridge, "getSnapshot", new { }).GetProperty("assets").EnumerateArray()
                .Single(asset => asset.GetProperty("id").GetInt64() == exifId);
            Require(item.GetProperty("exifTakenAt").GetInt64() == expected && item.GetProperty("captureSortAt").GetInt64() == expected && item.GetProperty("indexedAt").GetInt64() == indexed);
        });
        Check("viewing an asset persists its timestamp and promotes it in the refreshed snapshot", () =>
        {
            var secondPath = Path.Combine(folder.Path, "Second.png");
            library.UpsertImage(new ImageItem { Path = secondPath, FileName = "Second.png", Extension = ".png", FolderId = folder.Id });
            Invoke(bridge, "recordView", new { path });
            Invoke(bridge, "recordView", new { path = secondPath });
            var before = Invoke(bridge, "getSnapshot", new { }).GetProperty("recentViews");
            Require(before[0].GetProperty("path").GetString() == secondPath);

            var record = Invoke(bridge, "recordView", new { path });
            SqliteConnection.ClearAllPools();
            var reopened = new DesktopBridge(null!);
            var views = Invoke(reopened, "getSnapshot", new { }).GetProperty("recentViews");
            Require(views.GetArrayLength() == 2 && views[0].GetProperty("path").GetString() == path);
            Require(views[0].GetProperty("lastViewedAt").GetInt64() == record.GetProperty("lastViewedAt").GetInt64());
        });
        return failures == 0 ? 0 : 1;
    }
}
