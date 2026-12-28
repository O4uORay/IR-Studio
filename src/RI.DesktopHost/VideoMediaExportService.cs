using System.Collections.Concurrent;
using System.Diagnostics;
using System.Globalization;
using System.IO;
using System.Text;
using RI.Core.Entities;
using RI.Infrastructure.Data;
using RI.Infrastructure.Imaging;

namespace RI.DesktopHost;

/// <summary>
/// Handles lossless video frame screenshots and two-pass palette GIF exports
/// into IR-managed dedicated export directories (or user-configured custom directories),
/// with automatic library indexing, below-normal background priority, and cancellation support.
/// </summary>
internal sealed class VideoMediaExportService
{
    private const int MaxScreenshotBytes = 64 * 1024 * 1024;
    private const double MaxGifDurationSeconds = 15.05;
    private const double MinGifDurationSeconds = 0.15;
    private static readonly byte[] PngSignature = [0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A];

    public static string DefaultScreenshotsDirectory => Path.Combine(DatabaseFactory.DataDirectory, "Exports", "Screenshots");
    public static string DefaultGifDirectory => Path.Combine(DatabaseFactory.DataDirectory, "Exports", "GIF");

    private readonly LibraryRepository _library;
    private readonly Func<string, long, long> _indexFile;
    private readonly Func<string, int?, long?, string> _mediaUrl;
    private readonly Func<string, (int? width, int? height)> _dimensions;
    private readonly Action _notifyIndexChanged;
    private readonly ConcurrentDictionary<string, CancellationTokenSource> _activeExports = new(StringComparer.Ordinal);

    public VideoMediaExportService(
        LibraryRepository library,
        Func<string, long, long> indexFile,
        Func<string, int?, long?, string> mediaUrl,
        Func<string, (int? width, int? height)> dimensions,
        Action notifyIndexChanged)
    {
        _library = library;
        _indexFile = indexFile;
        _mediaUrl = mediaUrl;
        _dimensions = dimensions;
        _notifyIndexChanged = notifyIndexChanged;
    }

    private string OutputSource(long id,string? path){
        if(id>0)return ResolveVideoAsset(id).FullPath;
        if(id<0&&path!=null&&DesktopBridge.AcceptLocal(path)&&DesktopBridge.ExternalKind(path)=="video")return Path.GetFullPath(path);
        throw new FileNotFoundException(global::IRSnap.InterfaceLanguage.Text("视频不可用","Video unavailable"));
    }
    public async Task<object> SaveScreenshotAsync(long assetId, string dataUrl, double timeSec, string? customOutputDir = null,string? externalPath=null)
    {
        var sourcePath=OutputSource(assetId,externalPath);
        if (string.IsNullOrWhiteSpace(dataUrl))
            throw new ArgumentException(global::IRSnap.InterfaceLanguage.Text("截图数据为空。", "Empty capture."));

        var comma = dataUrl.IndexOf(',');
        var b64 = comma >= 0 ? dataUrl[(comma + 1)..] : dataUrl;
        byte[] bytes;
        try { bytes = Convert.FromBase64String(b64); }
        catch (FormatException ex) { throw new ArgumentException(global::IRSnap.InterfaceLanguage.Text("截图数据编码无效。", "Invalid capture encoding."), ex); }

        if (bytes.Length < PngSignature.Length || bytes.Length > MaxScreenshotBytes)
            throw new ArgumentException(global::IRSnap.InterfaceLanguage.Text("截图数据体积超出允许范围。", "Capture too large."));
        if (!bytes.AsSpan(0, PngSignature.Length).SequenceEqual(PngSignature))
            throw new ArgumentException(global::IRSnap.InterfaceLanguage.Text("仅支持 PNG 格式原画截图。", "Use PNG for full-resolution stills."));

        var (targetDir, owningFolderId) = ResolveExportTargetDirectory(DefaultScreenshotsDirectory, customOutputDir);
        Directory.CreateDirectory(targetDir);

        var stem = SanitizeFileStem(Path.GetFileNameWithoutExtension(sourcePath), "video");
        var timeTag = FormatTimeCodeForFilename(timeSec);
        var finalPath = MediaOutputPath.Available(targetDir, $"{stem}_{timeTag}", ".png");
        var tempPath = Path.Combine(targetDir, $".ir-shot-{Guid.NewGuid():N}.tmp");

        try
        {
            await File.WriteAllBytesAsync(tempPath, bytes).ConfigureAwait(false);
            File.Move(tempPath, finalPath, overwrite: false);
        }
        finally
        {
            TryDeleteQuietly(tempPath);
        }

        var indexedId = _indexFile(finalPath, owningFolderId);
        var info = new FileInfo(finalPath);
        var (width, height) = _dimensions(finalPath);
        _notifyIndexChanged();

        return new
        {
            path = finalPath,
            fileName = info.Name,
            directory = targetDir,
            assetId = indexedId,
            thumbUrl = _mediaUrl(finalPath, 420, info.LastWriteTimeUtc.Ticks),
            width,
            height
        };
    }

    public async Task<object> ExportGifAsync(
        string exportId,
        long assetId,
        double startSec,
        double endSec,
        string? customOutputDir,
        int maxWidth,
        int fps,string? externalPath=null)
    {
        var sourcePath=OutputSource(assetId,externalPath);

        if (!double.IsFinite(startSec) || !double.IsFinite(endSec) || startSec < 0 || endSec <= startSec)
            throw new ArgumentException(global::IRSnap.InterfaceLanguage.Text("导出区间无效，请确保终点 B 大于起点 A。", "End B must follow start A."));
        var clipDuration = endSec - startSec;
        if (clipDuration < MinGifDurationSeconds)
            throw new ArgumentException(global::IRSnap.InterfaceLanguage.Text("导出区间过短，请至少选择 0.2 秒片段。", "Select at least 0.2 seconds."));
        if (clipDuration > MaxGifDurationSeconds)
            throw new ArgumentException(global::IRSnap.InterfaceLanguage.Text("单段导出 GIF 时长上限为 15 秒，请缩短 A→B 区间后重试。", "Select up to 15 seconds."));

        var ffmpeg = VideoCompatibility.ResolveFfmpeg();
        if (string.IsNullOrWhiteSpace(ffmpeg) || !File.Exists(ffmpeg))
            throw new InvalidOperationException(global::IRSnap.InterfaceLanguage.Text("未检测到本机 FFmpeg，无法导出 GIF。请先安装 FFmpeg 后重试。", "Install FFmpeg before exporting GIFs."));

        var safeFps = Math.Clamp(fps <= 0 ? 15 : fps, 5, 24);
        var safeWidth = Math.Clamp(maxWidth <= 0 ? 540 : maxWidth, 240, 640);
        var (targetDir, owningFolderId) = ResolveExportTargetDirectory(DefaultGifDirectory, customOutputDir);
        Directory.CreateDirectory(targetDir);

        var stem = SanitizeFileStem(Path.GetFileNameWithoutExtension(sourcePath), "clip");
        var startTag = FormatTimeCodeShort(startSec);
        var endTag = FormatTimeCodeShort(endSec);
        var finalPath = MediaOutputPath.Available(targetDir, $"{stem}_{startTag}-{endTag}", ".gif");

        var cacheRoot = MediaCacheSettings.GetWebCache().Root;
        Directory.CreateDirectory(cacheRoot);
        var tokenKey = string.IsNullOrWhiteSpace(exportId) ? Guid.NewGuid().ToString("N") : exportId;
        var cts = new CancellationTokenSource();
        if (_activeExports.TryRemove(tokenKey, out var previousCts))
        {
            try { previousCts.Cancel(); } catch { }
            previousCts.Dispose();
        }
        _activeExports[tokenKey] = cts;

        var palettePath = Path.Combine(cacheRoot, $"gif-pal-{Guid.NewGuid():N}.png");
        var stagingGifPath = Path.Combine(targetDir, $".ir-gif-{Guid.NewGuid():N}.tmp");

        try
        {
            var token = cts.Token;
            var startArg = startSec.ToString("0.###", CultureInfo.InvariantCulture);
            var durArg = clipDuration.ToString("0.###", CultureInfo.InvariantCulture);
            var scaleFilter = $"fps={safeFps},scale=w='min({safeWidth},iw)':h=-1:flags=lanczos";

            // Pass 1: generate optimal palette
            var pass1Args = new[]
            {
                "-nostdin", "-loglevel", "error", "-y",
                "-threads", "2", "-filter_threads", "1",
                "-ss", startArg, "-t", durArg,
                "-i", sourcePath,
                "-vf", $"{scaleFilter},palettegen=stats_mode=diff",
                palettePath
            };
            var (ok1, err1) = await RunFfmpegBelowNormalAsync(ffmpeg, pass1Args, TimeSpan.FromMinutes(2), token).ConfigureAwait(false);
            if (!ok1 || !File.Exists(palettePath) || new FileInfo(palettePath).Length < 32)
            {
                token.ThrowIfCancellationRequested();
                throw new InvalidOperationException(string.IsNullOrWhiteSpace(err1)
                    ? global::IRSnap.InterfaceLanguage.Text("生成 GIF 调色板失败，请检查视频文件是否可读。", "Cannot create GIF palette. Check source.")
                    : (global::IRSnap.InterfaceLanguage.English ? $"GIF palette failed · {TrimError(err1)}" : $"生成 GIF 调色板失败：{TrimError(err1)}"));
            }

            // Pass 2: render high-quality looping GIF using generated palette
            var pass2Args = new[]
            {
                "-nostdin", "-loglevel", "error", "-y",
                "-threads", "2", "-filter_threads", "1",
                "-ss", startArg, "-t", durArg,
                "-i", sourcePath,
                "-i", palettePath,
                "-lavfi", $"{scaleFilter}[x];[x][1:v]paletteuse=dither=bayer:bayer_scale=4:diff_mode=rectangle",
                "-loop", "0",
                "-f", "gif",
                stagingGifPath
            };
            var (ok2, err2) = await RunFfmpegBelowNormalAsync(ffmpeg, pass2Args, TimeSpan.FromMinutes(3), token).ConfigureAwait(false);
            if (!ok2 || !IsValidGifFile(stagingGifPath))
            {
                token.ThrowIfCancellationRequested();
                throw new InvalidOperationException(string.IsNullOrWhiteSpace(err2)
                    ? global::IRSnap.InterfaceLanguage.Text("导出 GIF 失败，请重试。", "GIF export failed. Retry.")
                    : (global::IRSnap.InterfaceLanguage.English ? $"GIF export failed · {TrimError(err2)}" : $"导出 GIF 失败：{TrimError(err2)}"));
            }

            File.Move(stagingGifPath, finalPath, overwrite: false);

            var indexedId = _indexFile(finalPath, owningFolderId);
            var info = new FileInfo(finalPath);
            var (width, height) = _dimensions(finalPath);
            _notifyIndexChanged();

            return new
            {
                path = finalPath,
                fileName = info.Name,
                directory = targetDir,
                assetId = indexedId,
                sizeBytes = info.Length,
                durationSec = Math.Round(clipDuration, 2),
                width,
                height
            };
        }
        catch (OperationCanceledException)
        {
            throw new InvalidOperationException(global::IRSnap.InterfaceLanguage.Text("已取消导出 GIF。", "GIF export canceled."));
        }
        finally
        {
            if (_activeExports.TryRemove(tokenKey, out var removed))
            {
                removed.Dispose();
            }
            else
            {
                cts.Dispose();
            }
            TryDeleteQuietly(palettePath);
            TryDeleteQuietly(stagingGifPath);
        }
    }

    public bool CancelGifExport(string exportId)
    {
        if (string.IsNullOrWhiteSpace(exportId)) return false;
        if (_activeExports.TryGetValue(exportId, out var cts))
        {
            try { cts.Cancel(); } catch { }
            return true;
        }
        return false;
    }

    private (ImageItem Asset, string FullPath) ResolveVideoAsset(long assetId)
    {
        var asset = _library.GetImageById(assetId)
            ?? throw new InvalidOperationException(global::IRSnap.InterfaceLanguage.Text("找不到对应的视频素材。", "Video missing."));
        var ext = asset.Extension.ToLowerInvariant();
        if (ext is not (".mp4" or ".mov" or ".webm" or ".mkv" or ".avi" or ".m4v" or ".3gp"))
            throw new ArgumentException(global::IRSnap.InterfaceLanguage.Text("仅视频素材支持此操作。", "Video only."));
        var fullPath = Path.GetFullPath(asset.Path);
        if (!File.Exists(fullPath))
            throw new FileNotFoundException(global::IRSnap.InterfaceLanguage.Text("视频原始文件不存在。", "Video source missing."), fullPath);
        return (asset, fullPath);
    }

    private (string DirectoryPath, long OwningFolderId) ResolveExportTargetDirectory(
        string defaultIrDir,
        string? customDir)
    {
        var folders = _library.GetFolders();
        var phoneFolderIds = PhoneImportStore.ReadFolderIds();

        var chosenRaw = !string.IsNullOrWhiteSpace(customDir) ? customDir.Trim() : defaultIrDir;
        var targetDir = Path.TrimEndingDirectorySeparator(Path.GetFullPath(chosenRaw));
        Directory.CreateDirectory(targetDir);

        var matchedOwner = FindOwningFolderId(targetDir, folders);
        if (matchedOwner is long ownerId && !phoneFolderIds.Contains(ownerId))
        {
            var owning = folders.FirstOrDefault(f => f.Id == ownerId);
            if (owning is not null && !owning.IsEnabled) _library.SetFolderEnabled(ownerId, true);
            return (targetDir, ownerId);
        }

        // Register dedicated IR export folder (or user custom export folder) in ri.db
        // so newly exported screenshots / GIFs are immediately indexed and visible without touching user source folders.
        var registered = _library.AddFolder(targetDir);
        return (targetDir, registered.Id);
    }

    private static long? FindOwningFolderId(string directoryPath, IReadOnlyList<LibraryFolder> folders)
    {
        long? owner = null;
        var longest = -1;
        var normalizedDir = Path.TrimEndingDirectorySeparator(Path.GetFullPath(directoryPath));
        foreach (var folder in folders)
        {
            string root;
            try { root = Path.TrimEndingDirectorySeparator(Path.GetFullPath(folder.Path)); }
            catch { continue; }
            if (normalizedDir.Equals(root, StringComparison.OrdinalIgnoreCase) ||
                normalizedDir.StartsWith(root + Path.DirectorySeparatorChar, StringComparison.OrdinalIgnoreCase))
            {
                if (root.Length > longest)
                {
                    longest = root.Length;
                    owner = folder.Id;
                }
            }
        }
        return owner;
    }

    private static string SanitizeFileStem(string raw, string fallback)
    {
        if (string.IsNullOrWhiteSpace(raw)) return fallback;
        var invalid = Path.GetInvalidFileNameChars();
        var sb = new StringBuilder(raw.Length);
        foreach (var ch in raw.Trim())
        {
            sb.Append(Array.IndexOf(invalid, ch) >= 0 ? '_' : ch);
        }
        var cleaned = sb.ToString().Trim().TrimEnd('.');
        if (cleaned.Length > 72) cleaned = cleaned[..72].TrimEnd();
        return string.IsNullOrWhiteSpace(cleaned) ? fallback : cleaned;
    }

    private static string FormatTimeCodeForFilename(double sec)
    {
        var safe = double.IsFinite(sec) && sec > 0 ? sec : 0;
        var ts = TimeSpan.FromSeconds(safe);
        return ts.TotalHours >= 1
            ? $"{(int)ts.TotalHours:D2}-{ts.Minutes:D2}-{ts.Seconds:D2}_{ts.Milliseconds:D3}"
            : $"{ts.Minutes:D2}-{ts.Seconds:D2}_{ts.Milliseconds:D3}";
    }

    private static string FormatTimeCodeShort(double sec)
    {
        var safe = double.IsFinite(sec) && sec > 0 ? sec : 0;
        var ts = TimeSpan.FromSeconds(safe);
        return ts.TotalHours >= 1
            ? $"{(int)ts.TotalHours:D2}h{ts.Minutes:D2}m{ts.Seconds:D2}s"
            : $"{ts.Minutes:D2}m{ts.Seconds:D2}s";
    }

    private static bool IsValidGifFile(string path)
    {
        try
        {
            var info = new FileInfo(path);
            if (!info.Exists || info.Length < 14) return false;
            Span<byte> header = stackalloc byte[6];
            using var stream = new FileStream(path, FileMode.Open, FileAccess.Read, FileShare.ReadWrite);
            if (stream.Read(header) < 6) return false;
            return header.SequenceEqual("GIF89a"u8) || header.SequenceEqual("GIF87a"u8);
        }
        catch { return false; }
    }

    internal static async Task<(bool Ok, string StdErr)> RunFfmpegBelowNormalAsync(
        string executable,
        string[] arguments,
        TimeSpan timeout,
        CancellationToken token, Action<string>? progress = null, bool list = false)
    {
        using var linked = CancellationTokenSource.CreateLinkedTokenSource(token);
        linked.CancelAfter(timeout);

        var start = new ProcessStartInfo(executable)
        {
            UseShellExecute = false,
            CreateNoWindow = true,
            RedirectStandardError = true,
            RedirectStandardOutput = list,
            StandardErrorEncoding = Encoding.UTF8
        };
        foreach (var arg in arguments) start.ArgumentList.Add(arg);

        using var process = Process.Start(start);
        if (process is null) return (false, global::IRSnap.InterfaceLanguage.Text("无法启动 FFmpeg 进程。", "Couldn’t start FFmpeg."));
        try { process.PriorityClass = ProcessPriorityClass.BelowNormal; }
        catch { /* ignore on restricted environments */ }

        async Task<string> Drain()
        {
            var errors = new StringBuilder();
            while (await process.StandardError.ReadLineAsync().ConfigureAwait(false) is { } line)
            {
                progress?.Invoke(line);
                if (errors.Length < 8192) errors.AppendLine(line);
            }
            return errors.ToString();
        }
        var stderrTask = Drain();
        var stdout = list ? process.StandardOutput.ReadToEndAsync() : null;
        try
        {
            await process.WaitForExitAsync(linked.Token).ConfigureAwait(false);
            var err = await stderrTask.ConfigureAwait(false);
            return (process.ExitCode == 0, stdout==null?err:await stdout.ConfigureAwait(false));
        }
        catch (OperationCanceledException)
        {
            try { if (!process.HasExited) process.Kill(entireProcessTree: true); }
            catch { /* ignore */ }
            try { await process.WaitForExitAsync().ConfigureAwait(false); } catch { }
            await stderrTask.ConfigureAwait(false);
            token.ThrowIfCancellationRequested();
            return (false, global::IRSnap.InterfaceLanguage.Text("导出超时，已自动停止。", "Export timed out and stopped."));
        }
    }

    private static string TrimError(string raw)
    {
        var single = raw.Replace('\r', ' ').Replace('\n', ' ').Trim();
        return single.Length > 180 ? single[..180] + "…" : single;
    }

    private static void TryDeleteQuietly(string path)
    {
        try { if (File.Exists(path)) File.Delete(path); }
        catch { /* ignore */ }
    }
}
