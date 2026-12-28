using System.Buffers.Binary;
using System.Diagnostics;
using System.IO;
using RI.Infrastructure.Imaging;

namespace RI.DesktopHost;

/// <summary>Builds derived media for HEVC-in-MP4 when the local browser cannot render the original track.</summary>
internal static class VideoCompatibility
{
    internal static string? ResolveFfmpeg() => FindFfmpeg();
    private static readonly SemaphoreSlim PosterSlot = new(1);
    private static readonly SemaphoreSlim PlaybackSlot = new(1);
    private static readonly SemaphoreSlim HoverSlot = new(1);
    private static readonly object ActiveHoverGate = new();
    private static CancellationTokenSource? _activeHoverCts;
    private static string? _activeHoverPath;
    private static readonly object HevcCacheGate = new();
    private static readonly Dictionary<string, bool> HevcTrackCache = new(StringComparer.OrdinalIgnoreCase);
    private const int MaxHevcCacheEntries = 2048;
    private const string VideoEncoder = "libx264";
    internal static readonly string[] HoverPreviewFfmpegArgs =
    [
        "-map", "0:V:0", "-an", "-map_metadata", "-1", "-sn", "-dn",
        "-t", "30",
        "-vf", Scale(720), "-fpsmax", "24", "-c:v", VideoEncoder,
        "-g", "24", "-keyint_min", "24", "-sc_threshold", "0",
        "-preset", "ultrafast", "-crf", "26", "-pix_fmt", "yuv420p", "-threads:v", "2",
        "-movflags", "+faststart", "-f", "mp4"
    ];

    private static string? FindFfmpeg() => VideoStudioService.FindExecutable("ffmpeg.exe");

    internal static bool HasHevcTrack(string path)
    {
        var extension = Path.GetExtension(path);
        if (!extension.Equals(".mp4", StringComparison.OrdinalIgnoreCase) &&
            !extension.Equals(".mov", StringComparison.OrdinalIgnoreCase) &&
            !extension.Equals(".m4v", StringComparison.OrdinalIgnoreCase)) return false;
        try
        {
            var info = new FileInfo(path);
            if (!info.Exists) return false;
            var cacheKey = $"{info.FullName}|{info.Length}|{info.LastWriteTimeUtc.Ticks}";
            lock (HevcCacheGate)
            {
                if (HevcTrackCache.TryGetValue(cacheKey, out var cached)) return cached;
            }
            bool detected;
            using (var stream = new FileStream(path, FileMode.Open, FileAccess.Read, FileShare.ReadWrite | FileShare.Delete))
            {
                var budget = 512;
                detected = Search(stream, stream.Length, depth: 0, ref budget);
            }
            lock (HevcCacheGate)
            {
                if (HevcTrackCache.Count >= MaxHevcCacheEntries) HevcTrackCache.Clear();
                HevcTrackCache[cacheKey] = detected;
            }
            return detected;
        }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException) { return false; }
    }

    private static bool Search(Stream stream, long end, int depth, ref int budget)
    {
        while (budget-- > 0 && ReadAtom(stream, end, out var type, out var next))
        {
            if (depth == 6 && (type == 0x68766331 || type == 0x68657631)) return true; // hvc1, hev1
            var childContainer = (depth, type) switch
            {
                (0, 0x6d6f6f76) => true, // moov
                (1, 0x7472616b) => true, // trak
                (2, 0x6d646961) => true, // mdia
                (3, 0x6d696e66) => true, // minf
                (4, 0x7374626c) => true, // stbl
                (5, 0x73747364) => true, // stsd
                _ => false
            };
            if (childContainer)
            {
                // stsd entries follow the full-box version/flags and entry count.
                if (depth != 5 || next - stream.Position >= 8)
                {
                    if (depth == 5) stream.Position += 8;
                    if (Search(stream, next, depth + 1, ref budget)) return true;
                }
            }
            stream.Position = next;
        }
        return false;
    }

    private static bool ReadAtom(Stream stream, long limit, out uint type, out long end)
    {
        type = 0;
        end = 0;
        var start = stream.Position;
        if (limit - start < 8) return false;
        Span<byte> header = stackalloc byte[8];
        stream.ReadExactly(header);
        ulong size = BinaryPrimitives.ReadUInt32BigEndian(header);
        type = BinaryPrimitives.ReadUInt32BigEndian(header[4..]);
        if (size == 1)
        {
            if (limit - start < 16) return false;
            stream.ReadExactly(header);
            size = BinaryPrimitives.ReadUInt64BigEndian(header);
        }
        if (size == 0) size = (ulong)(limit - start);
        if (size < (ulong)(stream.Position - start) || size > (ulong)(limit - start)) return false;
        end = start + (long)size;
        return true;
    }

    internal static string? TryCreatePoster(string path, int size, WicThumbnailService thumbnails, CancellationToken token)
    {
        if (FindFfmpeg() is not { } encoder || !HasHevcTrack(path)) return null;
        var webSize = size <= 640 ? 640 : 800;
        return CreatePosterAsync(path, webSize, encoder, thumbnails, token).GetAwaiter().GetResult();
    }

    private static async Task<string?> CreatePosterAsync(string path, int size, string executable,
        WicThumbnailService thumbnails, CancellationToken token)
    {
        await PosterSlot.WaitAsync(token).ConfigureAwait(false);
        try
        {
            var cache = MediaCacheSettings.GetWebCache();
            if (thumbnails.GetCachedWebThumbnail(path, size, cache) is { } hit)
                return Path.Combine(cache.Directory, hit);
            var source = new FileInfo(path);
            if (!source.Exists) return null;
            var stamp = source.LastWriteTimeUtc.Ticks;
            var length = source.Length;
            var pending = Path.Combine(cache.Root, $"poster-{Guid.NewGuid():N}.tmp");
            try
            {
                var ok = await RunAsync(executable, path, pending, [
                    "-map", "0:V:0", "-an", "-frames:v", "1", "-vf", Scale(800),
                    "-c:v", "mjpeg", "-q:v", "5", "-update", "1", "-f", "image2"
                ], TimeSpan.FromSeconds(12), token).ConfigureAwait(false);
                var generated = new FileInfo(pending);
                if (!ok || !generated.Exists || generated.Length is <= 0 or > 768 * 1024) return null;
                var jpeg = await File.ReadAllBytesAsync(pending, token).ConfigureAwait(false);
                var name = thumbnails.StoreVideoPoster(path, stamp, length, jpeg, size, cache);
                return name is null ? null : Path.Combine(cache.Directory, name);
            }
            finally { File.Delete(pending); }
        }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException or System.ComponentModel.Win32Exception)
        {
            App.Trace($"HEVC 封面生成失败：{ex.GetType().Name}");
            return null;
        }
        finally { PosterSlot.Release(); }
    }

    internal static async Task<string?> GetPlaybackAsync(string path, CancellationToken token)
    {
        if (FindFfmpeg() is not { } executable) return null;
        try
        {
            var source = new FileInfo(path);
            if (!source.Exists) return null;
            var originalTicks = source.LastWriteTimeUtc.Ticks;
            var originalLength = source.Length;
            var cache = MediaCacheSettings.GetWebCache();
            var destination = MediaCacheSettings.GetVideoPreviewFile(cache, source);
            if (Usable(destination)) return destination;

            await PlaybackSlot.WaitAsync(token).ConfigureAwait(false);
            try
            {
                bool SourceUnchanged()
                {
                    source.Refresh();
                    return source.Exists && source.Length == originalLength && source.LastWriteTimeUtc.Ticks == originalTicks;
                }
                if (!SourceUnchanged()) return null;
                if (Usable(destination)) return destination;
                var pending = Path.Combine(cache.Root, $"preview-{Guid.NewGuid():N}.tmp");
                try
                {
                    var ok = await RunAsync(executable, path, pending, [
                        "-map", "0:V:0", "-map", "0:a:0?", "-map_metadata", "-1", "-sn", "-dn",
                        "-vf", Scale(1920), "-fpsmax", "60", "-c:v", VideoEncoder,
                        "-preset", "ultrafast", "-crf", "20", "-pix_fmt", "yuv420p", "-threads:v", "2",
                        "-c:a", "aac", "-b:a", "160k", "-movflags", "+faststart", "-f", "mp4"
                    ], TimeSpan.FromMinutes(3), token).ConfigureAwait(false);
                    if (!ok || !Usable(pending) || !SourceUnchanged() ||
                        !MediaCacheSettings.CommitVideoPreview(cache, pending, destination, token)) return null;
                    return destination;
                }
                finally { File.Delete(pending); }
            }
            finally { PlaybackSlot.Release(); }
        }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException or System.ComponentModel.Win32Exception)
        {
            App.Trace($"HEVC 播放预览生成失败：{ex.GetType().Name}");
            return null;
        }
    }

    internal static async Task<string?> GetHoverPreviewAsync(string path, CancellationToken token)
    {
        if (FindFfmpeg() is not { } executable) return null;
        try
        {
            var source = new FileInfo(path);
            if (!source.Exists) return null;
            var originalTicks = source.LastWriteTimeUtc.Ticks;
            var originalLength = source.Length;
            var cache = MediaCacheSettings.GetWebCache();

            // Zero-cost hit: reuse dedicated dense-keyframe (GOP=1s) hover/scrub preview cache.
            // Intentionally isolated from full 1080p long-GOP playback cache so fastSeek hits 1s keyframes.
            var hoverDestination = MediaCacheSettings.GetVideoHoverPreviewFile(cache, source);
            if (Usable(hoverDestination)) return hoverDestination;

            // Preempt any stale hover transcode for a different video so rapid card traversal never queues ffmpeg jobs.
            CancellationTokenSource linkedCts;
            lock (ActiveHoverGate)
            {
                if (!string.Equals(_activeHoverPath, source.FullName, StringComparison.OrdinalIgnoreCase))
                {
                    try { _activeHoverCts?.Cancel(); } catch { }
                }
                linkedCts = CancellationTokenSource.CreateLinkedTokenSource(token);
                _activeHoverCts = linkedCts;
                _activeHoverPath = source.FullName;
            }

            try
            {
                await HoverSlot.WaitAsync(linkedCts.Token).ConfigureAwait(false);
                try
                {
                    bool SourceUnchanged()
                    {
                        source.Refresh();
                        return source.Exists && source.Length == originalLength && source.LastWriteTimeUtc.Ticks == originalTicks;
                    }
                    if (!SourceUnchanged()) return null;
                    if (Usable(hoverDestination)) return hoverDestination;
                    var pending = Path.Combine(cache.Root, $"hover-{Guid.NewGuid():N}.tmp");
                    try
                    {
                        var ok = await RunAsync(executable, path, pending, HoverPreviewFfmpegArgs,
                            TimeSpan.FromSeconds(20), linkedCts.Token).ConfigureAwait(false);
                        if (!ok || !Usable(pending) || !SourceUnchanged() ||
                            !MediaCacheSettings.CommitVideoPreview(cache, pending, hoverDestination, linkedCts.Token)) return null;
                        return hoverDestination;
                    }
                    finally { File.Delete(pending); }
                }
                finally { HoverSlot.Release(); }
            }
            finally
            {
                lock (ActiveHoverGate)
                {
                    if (ReferenceEquals(_activeHoverCts, linkedCts))
                    {
                        _activeHoverCts = null;
                        _activeHoverPath = null;
                    }
                }
                linkedCts.Dispose();
            }
        }
        catch (OperationCanceledException)
        {
            return null;
        }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException or System.ComponentModel.Win32Exception)
        {
            App.Trace($"HEVC 悬停预览生成失败：{ex.GetType().Name}");
            return null;
        }
    }

    private static bool Usable(string path)
    {
        var file = new FileInfo(path);
        return file.Exists && (file.Attributes & FileAttributes.ReparsePoint) == 0 && file.Length > 32;
    }

    private static string Scale(int edge) =>
        $"scale=w='min({edge},iw)':h='min({edge},ih)':force_original_aspect_ratio=decrease:force_divisible_by=2";

    private static async Task<bool> RunAsync(string executable, string source, string destination,
        string[] outputArguments, TimeSpan timeout, CancellationToken token)
    {
        using var deadline = CancellationTokenSource.CreateLinkedTokenSource(token);
        deadline.CancelAfter(timeout);
        var start = new ProcessStartInfo(executable) { UseShellExecute = false, CreateNoWindow = true };
        foreach (var argument in new[] { "-nostdin", "-loglevel", "quiet", "-n", "-threads", "2", "-filter_threads", "1", "-protocol_whitelist", "file", "-i", source })
            start.ArgumentList.Add(argument);
        foreach (var argument in outputArguments) start.ArgumentList.Add(argument);
        start.ArgumentList.Add(destination);
        using var process = Process.Start(start);
        if (process is null) return false;
        try { process.PriorityClass = ProcessPriorityClass.BelowNormal; }
        catch { }
        try
        {
            await process.WaitForExitAsync(deadline.Token).ConfigureAwait(false);
            return process.ExitCode == 0;
        }
        catch (OperationCanceledException)
        {
            try { if (!process.HasExited) process.Kill(); }
            catch (InvalidOperationException) { }
            await process.WaitForExitAsync().ConfigureAwait(false);
            token.ThrowIfCancellationRequested();
            return false;
        }
    }
}
