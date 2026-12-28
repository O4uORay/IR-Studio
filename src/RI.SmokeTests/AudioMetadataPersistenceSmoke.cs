using System.Net;
using System.Text;
using System.Text.Json;
using Microsoft.Data.Sqlite;
using RI.Core.Entities;
using RI.DesktopHost;
using RI.Infrastructure.Data;

internal static class AudioMetadataPersistenceSmoke
{
    private static readonly JsonSerializerOptions WebJson = new(JsonSerializerDefaults.Web);

    internal static int Run()
    {
        using var run = TestRunDirectory.Create("audio-metadata");
        run.UseAsDatabaseDirectory();
        DatabaseFactory.Initialize();
        Verify(run.Root).GetAwaiter().GetResult();
        return 0;
    }

    private static async Task Verify(string directory)
    {
        Mp3DurationSmoke.Verify(directory);
        var library = new LibraryRepository();
        var media = Directory.CreateDirectory(Path.Combine(directory, "media")).FullName;
        var folder = library.AddFolder(media);
        long Register(string fileName, byte[] bytes)
        {
            var path = Path.Combine(media, fileName);
            File.WriteAllBytes(path, bytes);
            var file = new FileInfo(path);
            return library.UpsertImage(new ImageItem
            {
                FolderId = folder.Id, Path = file.FullName, FileName = file.Name, Extension = file.Extension,
                SizeBytes = file.Length, ModifiedAt = file.LastWriteTimeUtc.Ticks
            });
        }

        byte[] taggedFile = CanvasHostSmoke.BuildSyntheticId3v23Mp3("Tagged title", "Tagged artist", "Tagged album", 126_000);
        const string taggedName = "Filename Artist - Filename Title.mp3";
        var taggedId = Register(taggedName, taggedFile);
        var songPath = Path.Combine(media, taggedName);
        var originalWriteTime = File.GetLastWriteTimeUtc(songPath);
        var fallbackId = Register("01) 夜空樂團 — 回聲.mp3", [0]);
        var fallbackPath = Path.Combine(media, "01) 夜空樂團 — 回聲.mp3");
        var imageId = Register("cover.jpg", [0]);
        var missingId = Register("missing.mp3", [0]);
        File.Delete(Path.Combine(media, "missing.mp3"));

        var bridge = new DesktopBridge(null!);
        using (var old = DatabaseFactory.Open())
        using (var setup = old.CreateCommand())
        {
            setup.CommandText = """
                DROP TABLE audio_metadata_overrides;
                CREATE TABLE audio_metadata_overrides (asset_id INTEGER PRIMARY KEY REFERENCES images(id) ON DELETE CASCADE,
                    title TEXT, artist TEXT, album TEXT, CHECK (title IS NOT NULL OR artist IS NOT NULL OR album IS NOT NULL));
                INSERT INTO audio_metadata_overrides(asset_id,title) VALUES ($id,'Before migration');
                """;
            setup.Parameters.AddWithValue("$id", taggedId);
            setup.ExecuteNonQuery();
        }
        DatabaseFactory.Initialize();
        Require(library.GetAudioMetadataOverrides()[taggedId].Title == "Before migration", "Legacy metadata survived migration");
        var cover = Path.Combine(media, "cover.jpg");
        Require(AudioCoverResolver.Find(songPath) == cover, "Same directory artwork");
        Require(AudioCoverResolver.Find(Path.Combine(media, "..", "media", taggedName)) is null &&
            !AudioCoverResolver.Valid(Path.Combine(media, "..", "media", "cover.jpg")) &&
            !AudioCoverResolver.Valid(songPath), "Reject traversal and non-images");
        await Call(bridge, "updateAudioMetadata", new { assetId = taggedId, title = "", artist = "", album = "", coverPath = cover });
        Require(new LibraryRepository().GetAudioMetadataOverrides()[taggedId].CoverPath == cover, "Cover persisted");
        await Call(bridge, "updateAudioMetadata", new { assetId = taggedId, title = "", artist = "", album = "", coverPath = (string?)null });
        Require(!library.GetAudioMetadataOverrides().ContainsKey(taggedId), "Restore default artwork");
        await Save(bridge, taggedId, "  Edited title  ", "Edited artist", "Edited album");

        using (var connection = DatabaseFactory.Open())
        using (var command = connection.CreateCommand())
        {
            command.CommandText = "SELECT title, artist, album FROM audio_metadata_overrides WHERE asset_id = $id;";
            command.Parameters.AddWithValue("$id", taggedId);
            using var row = command.ExecuteReader();
            Require(row.Read() && row.GetString(0) == "Edited title" && row.GetString(1) == "Edited artist"
                && row.GetString(2) == "Edited album", "Audio overrides were persisted in their own SQLite table");
        }
        SqliteConnection.ClearAllPools();

        using var handler = new RecordingLyricsHandler();
        using var http = new HttpClient(handler);
        var reopened = new DesktopBridge(null!, new LyricsFetchService(http));
        var snapshot = await Call(reopened, "getSnapshot", new { });
        var snapshotItems = snapshot.GetProperty("assets").EnumerateArray().ToDictionary(row => row.GetProperty("id").GetInt64());
        CheckFields(snapshotItems[taggedId], "audioTitle", "Edited title", "Edited artist", "Edited album");
        CheckFields(snapshotItems[fallbackId], "audioTitle", "回聲", "夜空樂團", null);
        var detail = await Call(reopened, "getAsset", new { path = songPath });
        CheckFields(detail, "audioTitle", "Edited title", "Edited artist", "Edited album");
        var batch = await Call(reopened, "getAudioMetadataBatch", new { assetIds = new[] { taggedId, fallbackId, missingId, imageId } });
        var taggedKey = taggedId.ToString(System.Globalization.CultureInfo.InvariantCulture);
        var fallbackKey = fallbackId.ToString(System.Globalization.CultureInfo.InvariantCulture);
        CheckFields(batch.GetProperty(taggedKey), "title", "Edited title", "Edited artist", "Edited album");
        CheckFields(batch.GetProperty(fallbackKey), "title", "回聲", "夜空樂團", null);
        Require(batch.EnumerateObject().Count() == 2, "Batch excludes unavailable and non-audio files");

        var lyrics = await Call(reopened, "resolveAudioLyrics", new
        {
            assetId = taggedId, requestId = Guid.NewGuid().ToString("N"), refresh = true, authorizeOnline = true
        });
        Require(lyrics.GetProperty("status").GetString() == "matched" && handler.Requests.Any(query =>
            query.Contains("track_name=Edited title", StringComparison.Ordinal)
            && query.Contains("artist_name=Edited artist", StringComparison.Ordinal)
            && query.Contains("album_name=Edited album", StringComparison.Ordinal)),
            "Lyrics lookup receives the persisted title, artist and album as effective tags");

        await Save(reopened, taggedId, "", "Edited artist", "");
        CheckFields(await Call(reopened, "getAsset", new { path = songPath }), "audioTitle", "Tagged title", "Edited artist", "Tagged album");
        await Save(reopened, taggedId, "", "", "");
        CheckFields(await Call(reopened, "getAsset", new { path = songPath }), "audioTitle", "Tagged title", "Tagged artist", "Tagged album");
        CheckFields(await Call(reopened, "getAsset", new { path = fallbackPath }), "audioTitle", "回聲", "夜空樂團", null);
        Require(File.ReadAllBytes(songPath).SequenceEqual(taggedFile) && File.GetLastWriteTimeUtc(songPath) == originalWriteTime,
            "Metadata save preserves the original audio bytes and last write time");

        await RejectSave(reopened, imageId);
        await RejectSave(reopened, missingId);
        await Save(reopened, fallbackId, "Temporary override", "", "");
        library.DeleteImageByPath(fallbackPath);
        using (var connection = DatabaseFactory.Open())
        using (var command = connection.CreateCommand())
        {
            command.CommandText = "SELECT COUNT(*) FROM audio_metadata_overrides;";
            Require(Convert.ToInt64(command.ExecuteScalar()) == 0, "Clearing fields and removing an index row leave no metadata override residue");
        }

        Console.WriteLine("AUDIO_METADATA_PERSISTENCE=PASS");
    }

    private static async Task Save(DesktopBridge bridge, long assetId, string title, string artist, string album)
    {
        var result = await Call(bridge, "updateAudioMetadata", new { assetId, title, artist, album });
        Require(result.GetBoolean(), "Bridge acknowledged saved metadata");
    }

    private static async Task RejectSave(DesktopBridge bridge, long assetId)
    {
        try { await Save(bridge, assetId, "Rejected", "", ""); }
        catch (ArgumentException) { return; }
        throw new InvalidOperationException("The bridge accepted metadata for a non-audio or unavailable file.");
    }

    private static async Task<JsonElement> Call(DesktopBridge bridge, string method, object args) =>
        JsonSerializer.SerializeToElement(await bridge.InvokeAsync(method, JsonSerializer.SerializeToElement(args)), WebJson);

    private static void CheckFields(JsonElement row, string titleKey, string title, string? artist, string? album)
    {
        Require(row.GetProperty(titleKey).GetString() == title && row.GetProperty("artist").GetString() == artist
            && row.GetProperty("album").GetString() == album, "Bridge exposes effective audio metadata");
    }

    private static void Require(bool result, string description)
    {
        if (!result) throw new InvalidOperationException(description);
        Console.WriteLine("PASS " + description);
    }

    private sealed class RecordingLyricsHandler : HttpMessageHandler
    {
        internal List<string> Requests { get; } = [];

        protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellationToken)
        {
            Requests.Add(Uri.UnescapeDataString(request.RequestUri!.Query));
            var response = new[]
            {
                new
                {
                    trackName = "Edited title", artistName = "Edited artist", albumName = "Edited album",
                    duration = 126, syncedLyrics = "[00:02.10]Matched words", translatedLyrics = "[00:02.10]时间对齐"
                }
            };
            return Task.FromResult(new HttpResponseMessage(HttpStatusCode.OK)
            {
                Content = new StringContent(JsonSerializer.Serialize(response), Encoding.UTF8, "application/json")
            });
        }
    }
}
