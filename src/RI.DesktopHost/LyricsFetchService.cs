using System.Globalization;
using System.IO;
using System.Net;
using System.Net.Http;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.RegularExpressions;

namespace RI.DesktopHost;

internal sealed record LyricsLookupResult(string Status, string Text = "", string? Source = null);

internal sealed partial class LyricsFetchService
{
    private const int MaxResponseBytes = 1024 * 1024;
    private const int MaxCacheBytes = AudioLyrics.MaxTextLength * 4;
    private const int TranslationToleranceMs = 50;
    private const uint LcmapSimplifiedChinese = 0x02000000;
    private static readonly TimeSpan OnlineTimeout = TimeSpan.FromSeconds(6);
    private static readonly UTF8Encoding Utf8 = new(false, true);
    private static readonly HttpClient SharedHttp = new(new SocketsHttpHandler
    {
        AllowAutoRedirect = false,
        AutomaticDecompression = DecompressionMethods.GZip | DecompressionMethods.Deflate | DecompressionMethods.Brotli,
        PooledConnectionLifetime = TimeSpan.FromMinutes(10)
    })
    {
        Timeout = OnlineTimeout,
        MaxResponseContentBufferSize = MaxResponseBytes
    };

    private readonly HttpClient _http;
    private readonly TimeSpan _onlineTimeout;

    internal LyricsFetchService(HttpClient? http = null, TimeSpan? onlineTimeout = null)
    {
        _http = http ?? SharedHttp;
        _onlineTimeout = onlineTimeout ?? OnlineTimeout;
        if (_onlineTimeout <= TimeSpan.Zero || _onlineTimeout > OnlineTimeout)
            throw new ArgumentOutOfRangeException(nameof(onlineTimeout));
    }

    internal async Task<LyricsLookupResult> ResolveAsync(
        string dataDirectory,
        string path,
        bool refresh,
        Func<string?> readCustom,
        CancellationToken cancellation,
        string? searchTitle = null,
        string? searchArtist = null,
        Func<AudioTrackMetadata>? readMetadata = null, bool allowNetwork = false)
    {
        cancellation.ThrowIfCancellationRequested();
        if (ReadSidecarWithCustomTranslation(path, readCustom) is { } sidecar) return new("local", sidecar, "sidecar");

        var custom = readCustom() is { } manual ? new LyricsLookupResult("local", manual, "custom") : null;
        var cachePath = GetCachePath(dataDirectory, path);
        var cached = TryReadCache(cachePath) is { } hit
            ? new LyricsLookupResult("cached", NormalizeCachedTimeline(hit,
                () => (readMetadata?.Invoke() ?? AudioMetadataReader.Read(path)).DurationSec), "cache")
            : null;
        if (!refresh && searchTitle is null && searchArtist is null && (custom ?? cached) is { } local) return local;

        LyricsLookupResult Fallback(string status)
        {
            cancellation.ThrowIfCancellationRequested();
            if (custom is not null) return custom;
            if (cached is not null) return cached;
            return AudioLyrics.ReadEmbedded(path) is { } embedded ? new("local", embedded, "embedded") : new(status);
        }

        if (!allowNetwork) return Fallback("notFound");
        var query = BuildTrackQuery(path, readMetadata?.Invoke());
        if (searchTitle is not null || searchArtist is not null)
        {
            var title = CleanTag(searchTitle);
            query = query with
            {
                Title = title.Length > 0 ? title : query.Title,
                Artist = searchArtist is null ? query.Artist : CleanTag(searchArtist),
                Album = ""
            };
        }
        if (ComparisonKey(query.Title).Length == 0) return Fallback("notFound");

        string? online;
        using (var deadline = CancellationTokenSource.CreateLinkedTokenSource(cancellation))
        {
            deadline.CancelAfter(_onlineTimeout);
            try
            {
                online = await SearchAsync(query, deadline.Token).ConfigureAwait(false);
                if (online is null) deadline.Token.ThrowIfCancellationRequested();
            }
            catch (Exception ex) when (ex is HttpRequestException or IOException or OperationCanceledException or JsonException)
            {
                cancellation.ThrowIfCancellationRequested();
                return ReadSidecarWithCustomTranslation(path, readCustom) is { } recentSidecar
                    ? new("local", recentSidecar, "sidecar") : Fallback("offline");
            }
        }

        cancellation.ThrowIfCancellationRequested();
        // Honor a sidecar added while the lookup ran, and avoid caching against a replaced track.
        if (ReadSidecarWithCustomTranslation(path, readCustom) is { } currentSidecar) return new("local", currentSidecar, "sidecar");
        if (online is null) return Fallback("notFound");
        if (string.Equals(cachePath, GetCachePath(dataDirectory, path), StringComparison.Ordinal))
            await TryWriteCacheAsync(cachePath, online, cancellation).ConfigureAwait(false);
        return new("matched", online, "online");
    }

    internal static string? ReadSidecarWithCustomTranslation(string path, Func<string?> readCustom)
    {
        var sidecar = AudioLyrics.ReadSidecar(path);
        if (sidecar is null || readCustom() is not { } custom) return sidecar;

        var translations = ReadTimeline(custom)
            .GroupBy(line => line.TimeMs)
            .Where(group => group.Skip(1).Any())
            .ToDictionary(group => group.Key, group => (group.First().Text, group.Skip(1).First().Text));
        if (translations.Count == 0) return sidecar;

        bool overlaid = false;
        var output = new StringBuilder();
        foreach (var group in ReadTimeline(sidecar).GroupBy(line => line.TimeMs))
        {
            var originals = group.ToArray();
            var first = originals[0];
            var tag = FormatTimestamp(first.TimeMs);
            output.Append(tag).Append(first.Text).Append('\n');
            // The browser editor saves centiseconds. A matching original line
            // and that rounded timestamp are both required for a local overlay.
            int rounded = ((first.TimeMs + 5) / 10) * 10;
            if ((translations.TryGetValue(first.TimeMs, out var patch) || translations.TryGetValue(rounded, out patch))
                && ComparisonKey(patch.Item1) == ComparisonKey(first.Text) && patch.Item2 != first.Text)
            {
                output.Append(tag).Append(patch.Item2).Append('\n');
                overlaid = true;
            }
            else
            {
                foreach (var line in originals.Skip(1))
                    output.Append(tag).Append(line.Text).Append('\n');
            }
        }
        return overlaid ? AudioLyrics.Clean(output.ToString().TrimEnd('\n')) ?? sidecar : sidecar;
    }

    internal static string? ReadCache(string dataDirectory, string path)
        => TryReadCache(GetCachePath(dataDirectory, path)) is { } hit
            ? NormalizeCachedTimeline(hit, () => AudioMetadataReader.Read(path).DurationSec)
            : null;

    // Old builds interpreted mm:ss:cc as hh:mm:ss and saved integral
    // mm:ss.000 tags. Correct a whole damaged cache in memory only. Never
    // rewrite sidecars, embedded lyrics, user edits or the cache on disk.
    internal static string NormalizeCachedTimeline(string raw, Func<double?> duration)
    {
        var tags = Timestamp().Matches(raw);
        var unique = new HashSet<int>();
        foreach (Match tag in tags)
        {
            if (tag.Groups[3].Success || tag.Groups[4].Value != "000") return raw;
            unique.Add(int.Parse(tag.Groups[1].ValueSpan, CultureInfo.InvariantCulture) * 60 +
                int.Parse(tag.Groups[2].ValueSpan, CultureInfo.InvariantCulture));
        }
        if (unique.Count < 6) return raw;
        var last = unique.Max();
        if (last < 600) return raw;
        if (duration() is not double length || !double.IsFinite(length) || length <= 0) return raw;
        var correctedEnd = last / 60 + last % 60 / 100d;
        if (correctedEnd < length * .60 || correctedEnd > length + 2 ||
            unique.Count(t => t >= length) * 4 < unique.Count * 3) return raw;

        return Timestamp().Replace(raw, tag =>
        {
            var seconds = int.Parse(tag.Groups[1].ValueSpan, CultureInfo.InvariantCulture);
            var centiseconds = int.Parse(tag.Groups[2].ValueSpan, CultureInfo.InvariantCulture);
            // Keep leading zero-minute credit timestamps. The original
            // centiseconds above 59 cannot always be recovered after carry.
            return seconds == 0 ? tag.Value : FormatTimestamp(seconds * 1000 + centiseconds * 10);
        });
    }

    private static string? GetCachePath(string dataDirectory, string path)
    {
        try
        {
            var file = new FileInfo(path);
            if (!file.Exists) return null;
            var identity = FormattableString.Invariant($"{file.FullName.ToUpperInvariant()}\n{file.Length}\n{file.LastWriteTimeUtc.Ticks}");
            var key = Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(identity)));
            return Path.Combine(dataDirectory, "LyricsCache", key + ".lrc");
        }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException) { return null; }
    }

    private static bool IsReparsePoint(string path)
    {
        try { return File.GetAttributes(path).HasFlag(FileAttributes.ReparsePoint); }
        catch (FileNotFoundException) { return false; }
        catch (DirectoryNotFoundException) { return false; }
    }

    private static string? TryReadCache(string? path)
    {
        if (path is null) return null;
        try
        {
            if (IsReparsePoint(Path.GetDirectoryName(path)!) || IsReparsePoint(path)) return null;
            using var stream = new FileStream(path, FileMode.Open, FileAccess.Read, FileShare.Read | FileShare.Delete);
            if (stream.Length is <= 0 or > MaxCacheBytes) return null;
            var bytes = new byte[(int)stream.Length];
            stream.ReadExactly(bytes);
            return AudioLyrics.Clean(Utf8.GetString(bytes));
        }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException or DecoderFallbackException)
        {
            return null;
        }
    }

    private static async Task TryWriteCacheAsync(string? path, string text, CancellationToken cancellation)
    {
        if (path is null) return;
        var directory = Path.GetDirectoryName(path)!;
        string? temporary = null;
        try
        {
            Directory.CreateDirectory(directory);
            if (IsReparsePoint(directory) || IsReparsePoint(path)) return;
            temporary = Path.Combine(directory, Guid.NewGuid().ToString("N") + ".tmp");
            await using (var stream = new FileStream(temporary, FileMode.CreateNew, FileAccess.Write,
                FileShare.None, bufferSize: 4096, FileOptions.Asynchronous))
            {
                await stream.WriteAsync(Utf8.GetBytes(text), cancellation).ConfigureAwait(false);
            }
            cancellation.ThrowIfCancellationRequested();
            File.Move(temporary, path, overwrite: true);
            temporary = null;
        }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException)
        {
            // A read-only or unavailable cache should not suppress a valid online result.
        }
        finally
        {
            if (temporary is not null)
                try { File.Delete(temporary); }
                catch (Exception ex) when (ex is IOException or UnauthorizedAccessException) { }
        }
    }

    private async Task<string?> SearchAsync(TrackQuery query, CancellationToken cancellation)
    {
        string? lyrics = null;
        Exception? failure = null;
        try
        {
            foreach (var attempt in SearchAttempts(query))
            {
                lyrics = await SearchLrcLibAsync(attempt, cancellation).ConfigureAwait(false);
                if (lyrics is not null) break;
            }
        }
        catch (Exception ex) when (ex is HttpRequestException or IOException or JsonException)
        {
            failure = ex;
        }

        if (lyrics is not null && HasChineseTranslation(lyrics)) return lyrics;
        try
        {
            var secondSource = await SearchNetEaseAsync(query, cancellation).ConfigureAwait(false);
            if (secondSource is not null && (lyrics is null || HasChineseTranslation(secondSource))) return secondSource;
        }
        catch (OperationCanceledException) when (lyrics is not null)
        {
            // A slower second provider must not discard timed lyrics already received.
            return lyrics;
        }
        catch (Exception ex) when (ex is HttpRequestException or IOException or JsonException)
        {
            failure ??= ex;
        }

        if (lyrics is null && failure is not null) throw failure;
        return lyrics;
    }

    private static IEnumerable<TrackQuery> SearchAttempts(TrackQuery query)
    {
        if (query.Artist.Length > 0)
        {
            yield return query;
            var first = ArtistParts(query.Artist).FirstOrDefault();
            if (!string.IsNullOrEmpty(first) && ComparisonKey(first) != ComparisonKey(query.Artist))
                yield return query with { Artist = first };
        }
        if (query.Duration is > 0)
            yield return query with { Artist = "", Album = "" };
        else if (query.Artist.Length == 0)
            yield return query;
    }

    private async Task<string?> SearchLrcLibAsync(TrackQuery query, CancellationToken cancellation)
    {
        var url = "https://lrclib.net/api/search?track_name=" + Uri.EscapeDataString(query.Title);
        if (query.Artist.Length > 0) url += "&artist_name=" + Uri.EscapeDataString(query.Artist);
        if (query.Album.Length > 0) url += "&album_name=" + Uri.EscapeDataString(query.Album);
        var payload = await GetJsonAsync(url, cancellation).ConfigureAwait(false);
        if (payload is not { ValueKind: JsonValueKind.Array } results) return null;

        var candidates = results.EnumerateArray()
            .Where(item => ReadStr(item, "syncedLyrics") is not null)
            .Select(item => new SearchCandidate(item, ReadStr(item, "trackName") ?? ReadStr(item, "name"),
                ReadStr(item, "artistName"), ReadStr(item, "albumName"), Number(item, "duration")));
        return BestMatch(candidates, query,
            item => MergeTimeline(ReadStr(item, "syncedLyrics"), ReadStr(item, "translatedLyrics"),
                query.JapaneseMetadata || ContainsKana(ReadStr(item, "trackName") ?? ReadStr(item, "name"),
                    ReadStr(item, "artistName"), ReadStr(item, "albumName")), cancellation), cancellation);
    }

    private async Task<string?> SearchNetEaseAsync(TrackQuery query, CancellationToken cancellation)
    {
        var probed = new HashSet<long>();
        Exception? failure = null;
        foreach (var attempt in SearchAttempts(query))
        {
            var keywords = attempt.Artist.Length > 0 ? $"{attempt.Title} {attempt.Artist}" : attempt.Title;
            var searchUrl = "https://music.163.com/api/search/get/web?type=1&limit=10&s=" + Uri.EscapeDataString(keywords);
            var response = await GetJsonAsync(searchUrl, cancellation).ConfigureAwait(false);
            var songs = response.HasValue ? Property(Property(response.Value, "result"), "songs") : default;
            if (songs.ValueKind != JsonValueKind.Array) continue;

            var candidates = RankMatches(songs.EnumerateArray().Select(ReadNetEaseCandidate), attempt,
                strictDuration: true, cancellation);
            var rankedIds = candidates.Select(match => (Match: match, Id: NetEaseSongId(match.Candidate.Item)))
                .Where(entry => entry.Id > 0).ToArray();
            if (rankedIds.Length == 0) continue;

            var titleOnly = attempt.Artist.Length == 0;
            var best = rankedIds[0].Match;
            if (titleOnly && rankedIds.Any(entry => entry.Match.Artist != best.Artist && SameRank(entry.Match, best)))
                continue;

            string? originalOnly = null;
            foreach (var (match, id) in rankedIds)
            {
                // A title-only fallback chooses one artist before considering editions.
                if ((titleOnly && match.Artist != best.Artist) || !probed.Add(id)) continue;
                try
                {
                    var lyricUrl = $"https://music.163.com/api/song/lyric?id={id.ToString(CultureInfo.InvariantCulture)}&lv=1&tv=1";
                    if (await GetJsonAsync(lyricUrl, cancellation).ConfigureAwait(false) is not { } payload) continue;
                    var candidate = match.Candidate;
                    var merged = MergeTimeline(ReadStr(Property(payload, "lrc"), "lyric"),
                        ReadStr(Property(payload, "tlyric"), "lyric"),
                        query.JapaneseMetadata || ContainsKana(candidate.Title, candidate.Artist, candidate.Album), cancellation);
                    if (merged is null) continue;
                    if (HasChineseTranslation(merged)) return merged;
                    originalOnly ??= merged;
                }
                catch (OperationCanceledException) when (originalOnly is not null)
                {
                    // Retain the first valid original when its translation probes exhaust the shared budget.
                    return originalOnly;
                }
                catch (Exception ex) when (ex is HttpRequestException or IOException or JsonException)
                {
                    failure ??= ex;
                }
            }
            if (originalOnly is not null) return originalOnly;
        }
        if (failure is not null) throw failure;
        return null;
    }

    private static SearchCandidate ReadNetEaseCandidate(JsonElement item)
    {
        var artists = Property(item, "artists");
        if (artists.ValueKind != JsonValueKind.Array) artists = Property(item, "ar");
        var names = artists.ValueKind == JsonValueKind.Array
            ? string.Join("/", artists.EnumerateArray().Select(artist => ReadStr(artist, "name")).OfType<string>()) : "";
        var album = ReadStr(Property(item, "album"), "name") ?? ReadStr(Property(item, "al"), "name");
        return new SearchCandidate(item, ReadStr(item, "name"), names, album,
            (Number(item, "duration") ?? Number(item, "dt")) / 1000);
    }

    private static long NetEaseSongId(JsonElement item)
        => Property(item, "id") is { ValueKind: JsonValueKind.Number } value
            && value.TryGetInt64(out var id) && id > 0 ? id : 0;

    private async Task<JsonElement?> GetJsonAsync(string url, CancellationToken cancellation)
    {
        using var request = new HttpRequestMessage(HttpMethod.Get, url);
        request.Headers.UserAgent.ParseAdd("IR-Studio/1.0");
        request.Headers.Accept.ParseAdd("application/json");
        using var response = await _http.SendAsync(request, cancellation).ConfigureAwait(false);
        if (response.StatusCode == HttpStatusCode.NotFound) return null;
        response.EnsureSuccessStatusCode();
        var bytes = await response.Content.ReadAsByteArrayAsync(cancellation).ConfigureAwait(false);
        if (bytes.Length > MaxResponseBytes) return null;
        using var payload = JsonDocument.Parse(bytes);
        return payload.RootElement.Clone();
    }

    private sealed record SearchCandidate(JsonElement Item, string? Title, string? Artist, string? Album, double? Duration);
    private sealed record RankedCandidate(SearchCandidate Candidate, string Artist, bool AlbumMatches, double Delta);

    private static IEnumerable<RankedCandidate> RankMatches(IEnumerable<SearchCandidate> items,
        TrackQuery query, bool strictDuration, CancellationToken cancellation)
    {
        var title = ComparisonKey(query.Title);
        var artist = ComparisonKey(query.Artist);
        var album = ComparisonKey(query.Album);
        var useStrictDuration = query.Duration is > 0 && (strictDuration || artist.Length == 0);
        var requireFirstArtist = ArtistParts(query.Artist).Take(2).Count() == 1;
        var candidates = new List<RankedCandidate>();
        foreach (var item in items)
        {
            cancellation.ThrowIfCancellationRequested();
            if (ComparisonKey(item.Title) != title) continue;
            var itemArtist = ComparisonKey(item.Artist);
            if (artist.Length > 0 && itemArtist != artist
                && (!requireFirstArtist || ComparisonKey(ArtistParts(item.Artist).FirstOrDefault()) != artist)) continue;
            var delta = query.Duration is double expected && item.Duration is > 0
                ? Math.Abs(expected - item.Duration.Value) : double.PositiveInfinity;
            if (useStrictDuration && delta > 3) continue;
            if (double.IsFinite(delta) && delta > Math.Max(5, query.Duration!.Value * 0.03)) continue;
            candidates.Add(new(item, itemArtist, album.Length > 0 && ComparisonKey(item.Album) == album, delta));
        }
        return candidates.OrderByDescending(item => item.AlbumMatches).ThenBy(item => item.Delta);
    }

    private static bool SameRank(RankedCandidate left, RankedCandidate right)
        => left.AlbumMatches == right.AlbumMatches && left.Delta == right.Delta;

    private static string? BestMatch(IEnumerable<SearchCandidate> items, TrackQuery query,
        Func<JsonElement, string?> selector, CancellationToken cancellation)
    {
        var titleOnly = query.Artist.Length == 0;
        string? result = null;
        RankedCandidate? best = null;
        foreach (var candidate in RankMatches(items, query, strictDuration: false, cancellation))
        {
            cancellation.ThrowIfCancellationRequested();
            if (best is not null && !SameRank(candidate, best)) break;
            if (selector(candidate.Candidate.Item) is not { } value) continue;
            if (best is not null)
            {
                if (titleOnly && candidate.Artist != best.Artist) return null;
                continue;
            }
            (result, best) = (value, candidate);
        }
        return result;
    }

    private static JsonElement Property(JsonElement item, string key)
        => item.ValueKind == JsonValueKind.Object && item.TryGetProperty(key, out var value) ? value : default;

    private static double? Number(JsonElement item, string key)
        => Property(item, key) is { ValueKind: JsonValueKind.Number } value && value.TryGetDouble(out var number) ? number : null;

    private static IEnumerable<string> ArtistParts(string? artist)
        => ArtistSeparator().Split(CleanTag(artist)).Select(part => part.Trim()).Where(part => part.Length > 0);

    private static bool HasChineseTranslation(string lyrics)
        => ReadTimeline(lyrics).GroupBy(line => line.TimeMs).Any(group => group.Skip(1).Any(line =>
            Han().IsMatch(line.Text) && !Kana().IsMatch(line.Text)));

    private static string? ReadStr(JsonElement item, string key)
        => item.ValueKind == JsonValueKind.Object && item.TryGetProperty(key, out var value) && value.ValueKind == JsonValueKind.String
            ? value.GetString() : null;

    private sealed record TrackQuery(string Title, string Artist, string Album, double? Duration, bool JapaneseMetadata = false);

    private static TrackQuery BuildTrackQuery(string path, AudioTrackMetadata? metadata)
    {
        metadata ??= AudioMetadataReader.Read(path);
        var title = CleanTag(metadata.Title);
        var artist = CleanTag(metadata.Artist);
        if (title.Length == 0)
        {
            title = TrackNumberPrefix().Replace(CleanTag(Path.GetFileNameWithoutExtension(path)), "");
            var separator = title.IndexOf(" - ", StringComparison.Ordinal);
            if (artist.Length == 0 && separator > 0)
            {
                artist = title[..separator].Trim();
                title = title[(separator + 3)..].Trim();
            }
        }
        var album = CleanTag(metadata.Album);
        return new(title, artist, album, metadata.DurationSec is > 0 ? metadata.DurationSec : null,
            ContainsKana(title, artist, album));
    }

    private static string CleanTag(string? s) => Whitespace().Replace((s ?? "").Normalize(NormalizationForm.FormKC).Trim(), " ");
    private static string ComparisonKey(string? s) => string.Concat(
        CleanTag(s).EnumerateRunes().Where(Rune.IsLetterOrDigit).Select(r => Rune.ToUpperInvariant(r).ToString()));

    private readonly record struct TimedLine(int TimeMs, string Text);

    private static bool ContainsKana(params string?[] values)
        => values.Any(value => value is not null && Kana().IsMatch(value));

    private static string SimplifyChineseLine(string text)
    {
        if (!Han().IsMatch(text) || Kana().IsMatch(text)) return text;

        const string locale = "zh-CN";
        var size = LCMapStringEx(locale, LcmapSimplifiedChinese, text, text.Length, null, 0, IntPtr.Zero, IntPtr.Zero, 0);
        if (size <= 0) return text;
        var mapped = new char[size];
        var written = LCMapStringEx(locale, LcmapSimplifiedChinese, text, text.Length, mapped, size,
            IntPtr.Zero, IntPtr.Zero, 0);
        return written > 0 ? new string(mapped, 0, written) : text;
    }

    [DllImport("kernel32.dll", CharSet = CharSet.Unicode, ExactSpelling = true)]
    private static extern int LCMapStringEx(string locale, uint flags, string source, int sourceLength,
        [Out] char[]? destination, int destinationLength, IntPtr version, IntPtr reserved, nint sortHandle);

    private static string? MergeTimeline(string? original, string? translation, bool japaneseMetadata, CancellationToken cancellation)
    {
        var main = ReadTimeline(original);
        if (main.Length == 0) return null;
        var translated = ReadTimeline(translation);
        var output = new StringBuilder();
        var cursor = 0;
        var groups = main.GroupBy(line => line.TimeMs).ToArray();
        // Detect the song language from its original lines before processing any kanji-only line.
        var preserveOriginal = japaneseMetadata || groups.Any(group => Kana().IsMatch(group.First().Text));
        foreach (var group in groups)
        {
            cancellation.ThrowIfCancellationRequested();
            var lines = group.Select(line => line.Text).Distinct(StringComparer.Ordinal).Take(2).ToArray();
            var time = group.Key;
            var prefix = FormatTimestamp(time);
            var mainLine = preserveOriginal ? lines[0] : SimplifyChineseLine(lines[0]);
            output.Append(prefix).Append(mainLine).Append('\n');
            if (lines.Length == 2)
            {
                var inlineTranslation = SimplifyChineseLine(lines[1]);
                if (inlineTranslation != mainLine) output.Append(prefix).Append(inlineTranslation).Append('\n');
            }

            while (cursor < translated.Length && translated[cursor].TimeMs < time - TranslationToleranceMs) cursor++;
            if (lines.Length == 1 && cursor < translated.Length && translated[cursor].TimeMs <= time + TranslationToleranceMs)
            {
                var best = cursor;
                while (best + 1 < translated.Length
                    && Math.Abs(translated[best + 1].TimeMs - time) < Math.Abs(translated[best].TimeMs - time)) best++;
                var second = SimplifyChineseLine(translated[best].Text);
                if (second != mainLine) output.Append(prefix).Append(second).Append('\n');
                cursor = best + 1;
            }
        }
        return AudioLyrics.Clean(output.ToString().TrimEnd('\n'));
    }

    private static string FormatTimestamp(int timeMs)
        => FormattableString.Invariant($"[{timeMs / 60000:00}:{timeMs / 1000 % 60:00}.{timeMs % 1000:000}]");

    private static TimedLine[] ReadTimeline(string? raw)
    {
        if (AudioLyrics.Clean(raw) is not { } text) return [];
        var offsetTag = OffsetTag().Match(text);
        int.TryParse(offsetTag.Groups[1].Value, NumberStyles.Integer, CultureInfo.InvariantCulture, out var offset);
        var lines = new List<TimedLine>();
        foreach (var line in text.Split('\n'))
        {
            var rawLine = line.Trim();
            var matches = Timestamp().Matches(rawLine);
            if (matches.Count == 0 || matches[0].Index != 0) continue;
            var contentStart = 0;
            foreach (Match stamp in matches)
            {
                if (stamp.Index != contentStart) break;
                contentStart += stamp.Length;
            }
            var content = rawLine[contentStart..].Trim();
            if (content.Length == 0) continue;
            foreach (Match stamp in matches)
            {
                if (stamp.Index >= contentStart) break;
                var part1 = int.Parse(stamp.Groups[1].ValueSpan, CultureInfo.InvariantCulture);
                var part2 = int.Parse(stamp.Groups[2].ValueSpan, CultureInfo.InvariantCulture);
                var totalSeconds = stamp.Groups[3].Success
                    ? part1 * 3600 + part2 * 60 + int.Parse(stamp.Groups[3].ValueSpan, CultureInfo.InvariantCulture)
                    : part1 * 60 + part2;
                var fraction = stamp.Groups[4].Value;
                var ms = fraction.Length == 0 ? 0 : int.Parse(fraction.PadRight(3, '0'), CultureInfo.InvariantCulture);
                var adjusted = Math.Max(0L, totalSeconds * 1000L + ms + offset);
                if (adjusted < 60_000_000) lines.Add(new((int)adjusted, content));
            }
        }
        return lines.OrderBy(line => line.TimeMs).ToArray();
    }

    [GeneratedRegex(@"[/、,，&]|\b(?:feat|ft)\.\s*", RegexOptions.IgnoreCase | RegexOptions.CultureInvariant)]
    private static partial Regex ArtistSeparator();

    [GeneratedRegex(@"[\u3400-\u9fff\uf900-\ufaff]", RegexOptions.CultureInvariant)]
    private static partial Regex Han();

    [GeneratedRegex(@"[\u3040-\u30ff\uff66-\uff9f]", RegexOptions.CultureInvariant)]
    private static partial Regex Kana();

    [GeneratedRegex(@"^\s*\d{1,3}\s*[-._]\s+", RegexOptions.CultureInvariant)]
    private static partial Regex TrackNumberPrefix();

    [GeneratedRegex(@"\s+", RegexOptions.CultureInvariant)]
    private static partial Regex Whitespace();

    [GeneratedRegex(@"\[offset:\s*([+-]?[0-9]+)\s*\]", RegexOptions.IgnoreCase | RegexOptions.CultureInvariant)]
    private static partial Regex OffsetTag();

    [GeneratedRegex(@"\[([0-9]{1,3}):([0-9]{2})(?::([0-9]{2})(?=[.:]))?(?:[.:]([0-9]{1,3}))?\]", RegexOptions.CultureInvariant)]
    private static partial Regex Timestamp();
}
