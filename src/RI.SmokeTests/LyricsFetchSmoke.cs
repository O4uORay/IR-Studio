using System.Net;
using System.Text.Json;
using RI.Core.Entities;
using RI.DesktopHost;
using RI.Infrastructure.Data;

internal static class LyricsFetchSmoke
{
    private static readonly JsonSerializerOptions JsonOptions = new(JsonSerializerDefaults.Web);

    internal static int Run()
    {
        using var run = TestRunDirectory.Create("lyrics-fetch");
        run.UseAsDatabaseDirectory();
        DatabaseFactory.Initialize();
        Verify(run.Root);
        return 0;
    }

    internal static void Verify(string root) => VerifyAsync(root).GetAwaiter().GetResult();

    private static async Task VerifyAsync(string root)
    {
        const string broken = "[00:01.000]info\n[09:33.000]a\n[09:33.000]A\n[11:00.000]b\n[12:25.000]c\n[83:32.000]d\n[161:36.000]z";
        var correctedTimeline = LyricsFetchService.NormalizeCachedTimeline(broken, () => 173.834);
        VerifyValue(correctedTimeline == "[00:01.000]info\n[00:09.330]a\n[00:09.330]A\n[00:11.000]b\n[00:12.250]c\n[01:23.320]d\n[02:41.360]z"
            && LyricsFetchService.NormalizeCachedTimeline(broken, () => 12000) == broken
            && LyricsFetchService.NormalizeCachedTimeline(broken, () => null) == broken
            && LyricsFetchService.NormalizeCachedTimeline(correctedTimeline, () => 173.834) == correctedTimeline,
            "repair malformed colon cache only when whole timeline and media duration agree");

        var library = new LibraryRepository();
        var media = Directory.CreateDirectory(Path.Combine(root, "lyrics-fixtures")).FullName;
        var folder = library.AddFolder(media);
        (string Path, long Id) Register(string title, string extension = ".mp3", string? embeddedLyrics = null, string artist = "Fixture Artist")
        {
            var path = Path.Combine(media, title + extension);
            File.WriteAllBytes(path, CanvasHostSmoke.BuildSyntheticId3v23Mp3(title, artist, "Fixture Album", 120_000, embeddedLyrics));
            var item = new FileInfo(path);
            var id = library.UpsertImage(new ImageItem
            {
                FolderId = folder.Id, Path = path, FileName = item.Name, Extension = extension,
                ModifiedAt = item.LastWriteTimeUtc.Ticks, SizeBytes = item.Length
            });
            return (path, id);
        }

        var track = Register("Night Rain");
        var stampPath = Path.ChangeExtension(track.Path, ".lrc");
        File.WriteAllText(stampPath, "[offset:250]\n[00:09:33]A\n[02:41:36]B");
        var stampOverlay = LyricsFetchService.ReadSidecarWithCustomTranslation(track.Path,
            () => "[00:09.58]A\n[00:09.58]a\n[02:41.61]B\n[02:41.61]b");
        VerifyValue(stampOverlay == "[00:09.580]A\n[00:09.580]a\n[02:41.610]B\n[02:41.610]b",
            "clock parsing distinguishes LRC hundredths from hour timestamps");
        File.Delete(stampPath);
        var fixtureCandidates = new[]
        {
            new { trackName = "Night Rain", artistName = "Other Singer", albumName = "Fixture Album", duration = 120, syncedLyrics = "[00:01]Wrong singer", translatedLyrics = "" },
            new { trackName = "Night Rain", artistName = "Fixture Artist", albumName = "Fixture Album", duration = 240, syncedLyrics = "[00:01]Wrong duration", translatedLyrics = "" },
            new { trackName = "Night Rain", artistName = "Fixture Artist", albumName = "Fixture Album", duration = 120, syncedLyrics = "[00:03.5]Second line\n[00:01.00]First line", translatedLyrics = "[offset:-20]\n[00:01.040]第一句\n[00:03.52]第二句\n[00:07]孤立译文" }
        };
        var handler = new FixtureHandler((request, _) =>
        {
            var uri = request.RequestUri ?? throw new InvalidOperationException("Missing lyric search URI.");
            var query = Uri.UnescapeDataString(uri.Query);
            VerifyValue(uri.Host == "lrclib.net" && uri.AbsolutePath == "/api/search"
                && query.Contains("track_name=Night Rain", StringComparison.Ordinal)
                && query.Contains("artist_name=Fixture Artist", StringComparison.Ordinal)
                && query.Contains("album_name=Fixture Album", StringComparison.Ordinal)
                && !query.Contains(media, StringComparison.Ordinal), "public lyric query uses tags without leaking the file path");
            return Task.FromResult(JsonResponse(fixtureCandidates));
        });
        using var http = new HttpClient(handler);
        var bridge = new DesktopBridge(null!, new LyricsFetchService(http));

        static async Task<JsonElement> Call(DesktopBridge bridge, string method, object args)
            => JsonSerializer.SerializeToElement(await bridge.InvokeAsync(method, JsonSerializer.SerializeToElement(args)), JsonOptions);
        Task<JsonElement> Resolve(long id, bool refresh = false)
            => Call(bridge, "resolveAudioLyrics", new { assetId = id, requestId = Guid.NewGuid().ToString("N"), refresh, authorizeOnline = true });
        static string? Status(JsonElement result) => result.GetProperty("status").GetString();

        var offlineFirst = await Call(bridge, "resolveAudioLyrics", new {
            assetId = track.Id, requestId = Guid.NewGuid().ToString("N"), refresh = true
        });
        VerifyValue(handler.Calls == 0 && Status(offlineFirst) != "matched", "no provider request without explicit consent");
        var fetched = await Resolve(track.Id);
        var expected = "[00:01.000]First line\n[00:01.000]第一句\n[00:03.500]Second line\n[00:03.500]第二句";
        var cacheRoot = Path.Combine(root, "LyricsCache");
        var cacheFile = Directory.GetFiles(cacheRoot, "*.lrc").Single();
        VerifyValue(Status(fetched) == "matched" && fetched.GetProperty("text").GetString() == expected
            && File.ReadAllText(cacheFile) == expected && Path.GetFileNameWithoutExtension(cacheFile).Length == 64,
            "matched title, artist and duration; sorted bilingual LRC atomically cached under DataDir");

        var cached = await Resolve(track.Id);
        VerifyValue(Status(cached) == "cached" && handler.Calls == 1 && cached.GetProperty("text").GetString() == expected,
            "second resolve hits the cache without an HTTP request");

        var lrc = Path.ChangeExtension(track.Path, ".lrc");
        const string sidecarText = "[00:01.00]User sidecar\n[00:01.00]保留";
        File.WriteAllText(lrc, sidecarText);
        var sidecar = await Resolve(track.Id, refresh: true);
        VerifyValue(Status(sidecar) == "local" && sidecar.GetProperty("source").GetString() == "sidecar"
            && sidecar.GetProperty("text").GetString() == sidecarText && File.ReadAllText(lrc) == sidecarText
            && File.ReadAllText(cacheFile) == expected && handler.Calls == 1,
            "same-directory user LRC wins over cache and explicit refresh without being overwritten");

        await Call(bridge, "saveAudioLyrics", new { assetId = track.Id,
            text = "[00:01.00]User sidecar\n[00:01.00]用户在 IR 校准的翻译\n[00:07.00]Do not add this time" });
        bridge = new DesktopBridge(null!, new LyricsFetchService(http));
        var overlaid = await Resolve(track.Id);
        VerifyValue(Status(overlaid) == "local" && overlaid.GetProperty("source").GetString() == "sidecar"
            && overlaid.GetProperty("text").GetString() == "[00:01.000]User sidecar\n[00:01.000]用户在 IR 校准的翻译"
            && File.ReadAllText(lrc) == sidecarText && handler.Calls == 1,
            "saved translations reapply after restart only to matching original sidecar lines, without writing the sidecar");

        var unindexed = Path.Combine(media, "unindexed.mp3");
        File.WriteAllBytes(unindexed, File.ReadAllBytes(track.Path));
        await Reject(() => Call(bridge, "resolveAudioLyrics", new { path = unindexed, requestId = Guid.NewGuid().ToString("N") }));
        await Reject(() => Resolve(Register("Not audio", ".png").Id));
        library.HideImage(track.Path);
        await Reject(() => Resolve(track.Id));
        VerifyValue(handler.Calls == 1, "unindexed, non-audio and recycled assets cannot trigger network lookup");

        var solo = Register("Solo", embeddedLyrics: "Embedded fallback");
        var monoHandler = new FixtureHandler((_, _) => Task.FromResult(JsonResponse(new[]
        {
            new { trackName = "Solo", artistName = "Fixture Artist", albumName = "Fixture Album", duration = 120, syncedLyrics = "[00:02.5]Only original" }
        })));
        using var monoHttp = new HttpClient(monoHandler);
        bridge = new DesktopBridge(null!, new LyricsFetchService(monoHttp));
        var mono = await Resolve(solo.Id);
        VerifyValue(Status(mono) == "matched" && mono.GetProperty("text").GetString() == "[00:02.500]Only original"
            && !File.Exists(Path.ChangeExtension(solo.Path, ".lrc")) && Directory.GetFiles(cacheRoot, "*.lrc").Length == 2,
            "timed monolingual responses are cached without writing to the media directory");

        var missing = Register("Unknown");
        var embedded = Register("Embedded only", embeddedLyrics: "Locally embedded text");
        using var noMatchHttp = new HttpClient(new FixtureHandler((_, _) => Task.FromResult(JsonResponse(Array.Empty<object>()))));
        bridge = new DesktopBridge(null!, new LyricsFetchService(noMatchHttp));
        VerifyValue(Status(await Resolve(missing.Id)) == "notFound", "an empty provider result reports notFound");
        var local = await Resolve(embedded.Id);
        VerifyValue(Status(local) == "local" && local.GetProperty("source").GetString() == "embedded"
            && local.GetProperty("text").GetString() == "Locally embedded text",
            "embedded lyrics remain available when there is no online match");
        await Call(bridge, "saveAudioLyrics", new { assetId = solo.Id, text = "[00:05.00]Manual lyric" });
        var explicitLocal = await Resolve(solo.Id);
        VerifyValue(Status(explicitLocal) == "local" && explicitLocal.GetProperty("source").GetString() == "custom",
            "explicit app-authored lyrics take priority over a downloaded cache");
        await Call(bridge, "saveAudioLyrics", new { assetId = solo.Id, text = "" });

        using var offlineHttp = new HttpClient(new FixtureHandler((_, _) => throw new HttpRequestException("Offline fixture.")));
        bridge = new DesktopBridge(null!, new LyricsFetchService(offlineHttp));
        VerifyValue(Status(await Resolve(missing.Id)) == "offline" && Directory.GetFiles(cacheRoot, "*.lrc").Length == 2,
            "offline gracefully returns with no partial cache or missing-result marker");
        var restored = await Resolve(solo.Id, refresh: true);
        VerifyValue(Status(restored) == "cached" && restored.GetProperty("text").GetString() == "[00:02.500]Only original",
            "refresh failure preserves the previously cached lyric");

        var delayed = new FixtureHandler(async (_, token) =>
        {
            await Task.Delay(Timeout.InfiniteTimeSpan, token);
            throw new InvalidOperationException("Infinite delay returned without cancellation.");
        });
        using var delayedHttp = new HttpClient(delayed);
        bridge = new DesktopBridge(null!, new LyricsFetchService(delayedHttp, TimeSpan.FromMilliseconds(150)));
        var timedOut = await Resolve(missing.Id).WaitAsync(TimeSpan.FromSeconds(2));
        VerifyValue(Status(timedOut) == "offline", "bounded request timeout degrades to offline");

        var started = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        using var cancellableHttp = new HttpClient(new FixtureHandler(async (_, token) =>
        {
            started.SetResult();
            await Task.Delay(Timeout.InfiniteTimeSpan, token);
            throw new InvalidOperationException("Infinite delay returned without cancellation.");
        }));
        bridge = new DesktopBridge(null!, new LyricsFetchService(cancellableHttp));
        var requestId = Guid.NewGuid().ToString("N");
        var pending = Call(bridge, "resolveAudioLyrics", new { path = missing.Path, requestId, authorizeOnline = true });
        await started.Task.WaitAsync(TimeSpan.FromSeconds(2));
        VerifyValue((await Call(bridge, "cancelAudioLyrics", new { requestId })).GetBoolean(), "request can be cancelled by its ID");
        VerifyValue(Status(await pending.WaitAsync(TimeSpan.FromSeconds(2))) == "cancelled"
            && Directory.GetFiles(cacheRoot, "*.lrc").Length == 2,
            "cancellation stays distinct from timeout and leaves no partial cache");

        var duet = Register("Signal", artist: "ヰ世界情緒/笹川真生");
        var queriedArtists = new List<string>();
        using var translatedHttp = new HttpClient(new FixtureHandler(async (request, token) =>
        {
            var uri = request.RequestUri!;
            if (uri.Host == "lrclib.net")
            {
                queriedArtists.Add(Uri.UnescapeDataString(uri.Query));
                return queriedArtists.Count == 1
                    ? JsonResponse(Array.Empty<object>())
                    : JsonResponse(new[] { new { trackName = "Signal", artistName = "ヰ世界情緒", duration = 120,
                        syncedLyrics = "[00:01.00]星の声" } });
            }
            if (uri.AbsolutePath.Contains("/search/", StringComparison.Ordinal))
            {
                var query = Uri.UnescapeDataString(uri.Query);
                if (request.Content is not null) query += Uri.UnescapeDataString(await request.Content.ReadAsStringAsync(token));
                VerifyValue(query.Contains("Signal", StringComparison.Ordinal), "translation provider gets public song metadata");
                return JsonResponse(new { result = new { songs = new[] { new { id = 721, name = "Signal", duration = 120000,
                    artists = new[] { new { name = "ヰ世界情緒" } }, album = new { name = "Fixture Album" } } } } });
            }
            return JsonResponse(new { lrc = new { lyric = "[00:01.000]星の声" }, tlyric = new { lyric = "[00:01.020]星星的声音" } });
        }));
        bridge = new DesktopBridge(null!, new LyricsFetchService(translatedHttp));
        var bilingual = await Resolve(duet.Id);
        VerifyValue(queriedArtists.Count == 2
            && queriedArtists[0].Contains("artist_name=ヰ世界情緒/笹川真生", StringComparison.Ordinal)
            && queriedArtists[1].Contains("artist_name=ヰ世界情緒", StringComparison.Ordinal)
            && !queriedArtists[1].Contains("笹川真生", StringComparison.Ordinal), "full artist lookup falls back to the first slash-delimited singer");
        VerifyValue(Status(bilingual) == "matched"
            && bilingual.GetProperty("text").GetString() == "[00:01.000]星の声\n[00:01.000]星星的声音"
            && LyricsFetchService.ReadCache(root, duet.Path) == bilingual.GetProperty("text").GetString()
            && !File.Exists(Path.ChangeExtension(duet.Path, ".lrc")), "NetEase lrc and tlyric are paired and cached without touching sidecars");

        var renamed = Register("Unhelpful filename", artist: "Wrong artist");
        using var durationHttp = new HttpClient(new FixtureHandler((request, _) =>
        {
            var uri = request.RequestUri!;
            var query = Uri.UnescapeDataString(uri.Query);
            if (uri.Host != "lrclib.net" || query.Contains("artist_name=", StringComparison.Ordinal))
                return Task.FromResult(JsonResponse(Array.Empty<object>()));
            VerifyValue(query == "?track_name=Corrected", "manual query falls back to pure title");
            return Task.FromResult(JsonResponse(new[] {
                new { trackName = "Corrected", artistName = "Other", duration = 124, syncedLyrics = "[00:00]Too long" },
                new { trackName = "Corrected", artistName = "Singer", duration = 123, syncedLyrics = "[00:00]Matched by duration" }
            }));
        }));
        bridge = new DesktopBridge(null!, new LyricsFetchService(durationHttp));
        var corrected = await Call(bridge, "resolveAudioLyrics", new { assetId = renamed.Id,
            requestId = Guid.NewGuid().ToString("N"), refresh = true, authorizeOnline = true, title = " Corrected ", artist = "Override" });
        VerifyValue(Status(corrected) == "matched" && corrected.GetProperty("text").GetString() == "[00:00.000]Matched by duration"
            && Status(await Resolve(renamed.Id)) == "cached", "manual keywords use strict three-second title fallback and cache against the original asset");

        var mandarin = Register("Traditional fixture");
        using var mandarinHttp = new HttpClient(new FixtureHandler((_, _) => Task.FromResult(JsonResponse(new[]
        {
            new { trackName = "Traditional fixture", artistName = "Fixture Artist", duration = 120,
                syncedLyrics = "[00:01.00]繁體與獨處，夢裡見過這個世界", translatedLyrics = "[00:01.00]風裡寫著我們的約定" }
        }))));
        bridge = new DesktopBridge(null!, new LyricsFetchService(mandarinHttp));
        var chinese = await Resolve(mandarin.Id);
        const string simplified = "[00:01.000]繁体与独处，梦里见过这个世界\n[00:01.000]风里写着我们的约定";
        VerifyValue(Status(chinese) == "matched" && chinese.GetProperty("text").GetString() == simplified
            && LyricsFetchService.ReadCache(root, mandarin.Path) == simplified,
            "Mandarin original and translation are simplified in the cached result");

        var japanese = Register("Railway fixture");
        List<long> probedSongs = [];
        using var japaneseHttp = new HttpClient(new FixtureHandler((request, _) =>
        {
            var uri = request.RequestUri!;
            if (uri.Host == "lrclib.net") return Task.FromResult(JsonResponse(Array.Empty<object>()));
            if (uri.AbsolutePath.Contains("/search/", StringComparison.Ordinal))
                return Task.FromResult(JsonResponse(new { result = new { songs = new[]
                {
                    new { id = 811, name = "Railway fixture", duration = 120000, artists = new[] { new { name = "Fixture Artist" } }, album = new { name = "Another Edition" } },
                    new { id = 812, name = "Railway fixture", duration = 121000, artists = new[] { new { name = "Fixture Artist" } }, album = new { name = "Another Edition" } },
                    new { id = 813, name = "Railway fixture", duration = 123000, artists = new[] { new { name = "Fixture Artist" } }, album = new { name = "Another Edition" } },
                    new { id = 814, name = "Railway fixture", duration = 124000, artists = new[] { new { name = "Fixture Artist" } }, album = new { name = "Fixture Album" } }
                } } }));
            var id = long.Parse(uri.Query.Split('&')[0]["?id=".Length..], System.Globalization.CultureInfo.InvariantCulture);
            probedSongs.Add(id);
            var original = id == 811 ? "[00:01]First version" : "[00:01]夜には夢を見る\n[00:02]東京鐵道";
            var translation = id switch
            {
                812 => "[00:30]不在同一時間",
                813 => "[00:01]夜裡夢見了往事\n[00:02]東京鐵道的回憶",
                _ => ""
            };
            return Task.FromResult(JsonResponse(new { lrc = new { lyric = original }, tlyric = new { lyric = translation } }));
        }));
        bridge = new DesktopBridge(null!, new LyricsFetchService(japaneseHttp));
        var ranked = await Resolve(japanese.Id);
        const string rankedText = "[00:01.000]夜には夢を見る\n[00:01.000]夜里梦见了往事\n[00:02.000]東京鐵道\n[00:02.000]东京铁道的回忆";
        VerifyValue(Status(ranked) == "matched" && ranked.GetProperty("text").GetString() == rankedText
            && probedSongs.SequenceEqual(new long[] { 811, 812, 813 })
            && LyricsFetchService.ReadCache(root, japanese.Path) == rankedText,
            "NetEase prefers aligned Chinese translation inside the three-second window and preserves all Japanese original lines");

        var japaneseTags = Register("Original fixture", artist: "ヰ世界情緒");
        using var japaneseTagHttp = new HttpClient(new FixtureHandler((_, _) => Task.FromResult(JsonResponse(new[]
        {
            new { trackName = "Original fixture", artistName = "ヰ世界情緒", duration = 120,
                syncedLyrics = "[00:01]東京鐵道\n[00:02]選擇", translatedLyrics = "[00:01]東京鐵道的回憶\n[00:02]譯文かな" }
        }))));
        bridge = new DesktopBridge(null!, new LyricsFetchService(japaneseTagHttp));
        var japaneseByTag = await Resolve(japaneseTags.Id);
        VerifyValue(Status(japaneseByTag) == "matched" && japaneseByTag.GetProperty("text").GetString()
            == "[00:01.000]東京鐵道\n[00:01.000]东京铁道的回忆\n[00:02.000]選擇\n[00:02.000]譯文かな",
            "Japanese metadata protects the original and kana-bearing translation lines are never converted");

        var partialTrack = Register("Budget fixture");
        var slowTranslationCancelled = false;
        using var partialHttp = new HttpClient(new FixtureHandler(async (request, token) =>
        {
            var uri = request.RequestUri!;
            if (uri.Host == "lrclib.net") return JsonResponse(Array.Empty<object>());
            if (uri.AbsolutePath.Contains("/search/", StringComparison.Ordinal))
                return JsonResponse(new { result = new { songs = new[]
                {
                    new { id = 901, name = "Budget fixture", duration = 120000, artists = new[] { new { name = "Fixture Artist" } } },
                    new { id = 902, name = "Budget fixture", duration = 121000, artists = new[] { new { name = "Fixture Artist" } } }
                } } });
            if (uri.Query.StartsWith("?id=901&", StringComparison.Ordinal))
                return JsonResponse(new { lrc = new { lyric = "[00:01]先讀到的歌詞" } });
            try
            {
                await Task.Delay(Timeout.InfiniteTimeSpan, token);
                throw new InvalidOperationException("Expected the shared deadline to cancel translation.");
            }
            catch (OperationCanceledException)
            {
                slowTranslationCancelled = true;
                throw;
            }
        }));
        bridge = new DesktopBridge(null!, new LyricsFetchService(partialHttp, TimeSpan.FromMilliseconds(500)));
        var partial = await Resolve(partialTrack.Id).WaitAsync(TimeSpan.FromSeconds(2));
        VerifyValue(slowTranslationCancelled && Status(partial) == "matched"
            && partial.GetProperty("text").GetString() == "[00:01.000]先读到的歌词",
            "a slow translation probe respects the shared deadline and retains a completed original");
    }

    private static HttpResponseMessage JsonResponse<T>(T body) => new(HttpStatusCode.OK)
    {
        Content = new StringContent(JsonSerializer.Serialize(body), System.Text.Encoding.UTF8, "application/json")
    };

    private static async Task Reject(Func<Task<JsonElement>> action)
    {
        try { await action(); }
        catch (Exception ex) when (ex is ArgumentException or InvalidOperationException) { return; }
        throw new InvalidOperationException("Expected the lyric request to be rejected.");
    }

    private static void VerifyValue(bool passed, string label)
    {
        if (!passed) throw new InvalidOperationException(label);
        Console.WriteLine($"PASS {label}");
    }

    private sealed class FixtureHandler(Func<HttpRequestMessage, CancellationToken, Task<HttpResponseMessage>> send)
        : HttpMessageHandler
    {
        private int _calls;
        internal int Calls => Volatile.Read(ref _calls);
        protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellationToken)
        {
            Interlocked.Increment(ref _calls);
            return send(request, cancellationToken);
        }
    }
}
