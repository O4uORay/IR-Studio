using System.Text;
using System.Text.Json;
using RI.Core.Entities;
using RI.DesktopHost;
using RI.Infrastructure.Data;

internal static class VideoSubtitleSmoke
{
    internal static int Run()
    {
        using var run = TestRunDirectory.Create("video-subtitle-fixtures");
        run.UseAsDatabaseDirectory();
        DatabaseFactory.Initialize();

        var media = Directory.CreateDirectory(Path.Combine(run.Root, "media")).FullName;
        var library = new LibraryRepository();
        var folderId = library.AddFolder(media).Id;
        long SeedAsset(string fileName)
        {
            var path = Path.Combine(media, fileName);
            File.WriteAllBytes(path, [0]);
            return library.UpsertImage(new ImageItem
            {
                FolderId = folderId,
                FileName = fileName,
                Path = path,
                Extension = Path.GetExtension(fileName),
                ModifiedAt = File.GetLastWriteTimeUtc(path).Ticks,
                SizeBytes = 1
            });
        }

        var videoId = SeedAsset("Episode.07.mp4");
        var audioId = SeedAsset("Voice.mp3");
        var bridge = new DesktopBridge(null!);
        JsonElement Detect(object args) => JsonSerializer.SerializeToElement(
            bridge.InvokeAsync("detectVideoSubtitle", JsonSerializer.SerializeToElement(args)).GetAwaiter().GetResult(),
            new JsonSerializerOptions(JsonSerializerDefaults.Web));

        const string ass = "[Events]\nDialogue: 0,0:00:00.00,0:00:10.00,Default,,0,0,0,,中文简体\n";
        const string srt = "1\n00:00:00,000 --> 00:00:10,000\nSRT track\n";
        const string vtt = "WEBVTT\n\n00:00.000 --> 00:10.000\nVTT track\n";
        var assPath = Path.Combine(media, "Episode.07.chs.ass");
        var srtPath = Path.Combine(media, "Episode.07.srt");
        var vttPath = Path.Combine(media, "Episode.07.zh-Hans.vtt");
        var gb18030 = CodePagesEncodingProvider.Instance.GetEncoding(54936)!;
        File.WriteAllText(assPath, ass, gb18030);
        File.WriteAllText(srtPath, srt, new UTF8Encoding(true));
        File.WriteAllText(vttPath, vtt, Encoding.UTF8);

        // A traversal value supplied by Web code must have no influence on the indexed lookup.
        var outside = Path.Combine(run.Root, "Episode.07.ass");
        File.WriteAllText(outside, ass.Replace("中文简体", "outside-directory sentinel"));
        var best = Detect(new { assetId = videoId, path = @"..\Episode.07.ass" });
        AssertTrack(best, "Episode.07.chs.ass", ass);
        if (Detect(new { assetId = audioId }).ValueKind != JsonValueKind.Null)
            throw new InvalidOperationException("Subtitle discovery must accept only indexed video IDs.");
        if (Detect(new { assetId = long.MaxValue }).ValueKind != JsonValueKind.Null)
            throw new InvalidOperationException("An unindexed ID cannot discover files.");

        File.Delete(assPath);
        AssertTrack(Detect(new { assetId = videoId }), "Episode.07.srt", srt);
        File.Delete(srtPath);
        AssertTrack(Detect(new { assetId = videoId }), "Episode.07.zh-Hans.vtt", vtt);
        File.Delete(vttPath);

        var child = Directory.CreateDirectory(Path.Combine(media, "subs")).FullName;
        File.WriteAllText(Path.Combine(child, "Episode.07.ass"), ass);
        File.WriteAllText(Path.Combine(media, "Episode.070.ass"), ass);
        File.WriteAllText(Path.Combine(media, "Episode.07.unrelated.ass"), ass);
        if (Detect(new { assetId = videoId }).ValueKind != JsonValueKind.Null)
            throw new InvalidOperationException("Unrelated filenames, child folders and traversal targets must be ignored.");

        // Exercise a real reparse-point target on Windows installations that allow creating links.
        var linkedPath = Path.Combine(media, "Episode.07.ass");
        try { File.CreateSymbolicLink(linkedPath, outside); }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException) { }
        if (File.Exists(linkedPath) && Detect(new { assetId = videoId }).ValueKind != JsonValueKind.Null)
            throw new InvalidOperationException("A subtitle reparse point cannot redirect discovery outside the video directory.");

        Console.WriteLine("VIDEO_SUBTITLE_SMOKE=PASS (.ass/.srt/.vtt priority, locale suffixes, UTF-8 BOM/GB18030, indexed ID and traversal guards)");
        return 0;
    }

    private static void AssertTrack(JsonElement actual, string expectedName, string expectedText)
    {
        if (actual.ValueKind != JsonValueKind.Object)
            throw new InvalidOperationException("Expected a subtitle result from detectVideoSubtitle.");
        if (actual.GetProperty("fileName").GetString() != expectedName || actual.GetProperty("text").GetString() != expectedText)
            throw new InvalidOperationException($"Wrong filename priority or text decoding for {expectedName}.");
    }
}
