using System.Diagnostics;
using System.Globalization;
using System.IO;
using System.Text;
using System.Text.Json;
using System.Windows;

namespace RI.DesktopHost;

/// <summary>
/// Real FFmpeg/FFprobe backed Video Creative Workbench service for IR Studio.
/// Verifies the private tool pair before considering local fallback installs,
/// probes real media streams, imports/exports UTF-8 SRT subtitles, and performs
/// real frame-accurate trimming, concatenation, color grading, audio mixing and subtitle burn-in.
/// </summary>
internal sealed class VideoStudioService
{
    private readonly object _gate = new();
    private Process? _activeExport;

    internal sealed record ToolPaths(string? Ffmpeg, string? Ffprobe);

    internal static ToolPaths ResolveTools()
    {
        var folder=IR.Components.MediaTools.Find(AppContext.BaseDirectory);
        return folder==null ? new(null,null) : new(Path.Combine(folder,"ffmpeg.exe"),Path.Combine(folder,"ffprobe.exe"));
    }

    internal static string? FindExecutable(string exeName)
    {
        var dir=IR.Components.MediaTools.Find(AppContext.BaseDirectory);
        return dir==null?null:Path.Combine(dir,exeName);
    }

    internal async Task<object> GetStatusAsync()
    {
        var tools = await Task.Run(ResolveTools);
        string? version = null;
        if (tools.Ffmpeg is not null)
        {
            try
            {
                var (code, stdout, _) = await RunProcessCaptureAsync(tools.Ffmpeg, new[] { "-version" }, TimeSpan.FromSeconds(5));
                if (code == 0 && !string.IsNullOrWhiteSpace(stdout))
                {
                    var firstLine = stdout.Split('\n', StringSplitOptions.RemoveEmptyEntries).FirstOrDefault()?.Trim() ?? "";
                    version = firstLine.Length > 72 ? firstLine[..72] : firstLine;
                }
            }
            catch { }
        }
        return new
        {
            available = tools.Ffmpeg is not null,
            managed = IR.Components.MediaTools.IsManaged(Path.GetDirectoryName(tools.Ffmpeg)),
            registered = IR.Components.FileIntegration.Registered(AppContext.BaseDirectory),
            previousRegistration = IR.Components.FileIntegration.Previous(AppContext.BaseDirectory),
            choices = IR.Components.FileIntegration.UserChoices(),
            ffmpegPath = tools.Ffmpeg,
            ffprobePath = tools.Ffprobe,
            version
        };
    }

    internal object? PickMedia(Window owner, Func<string, string> mediaUrl)
    {
        return owner.Dispatcher.Invoke(() =>
        {
            var dlg = new Microsoft.Win32.OpenFileDialog
            {
                Title = global::IRSnap.InterfaceLanguage.Text("导入视频素材到创作工坊", "Import video"),
                Filter = global::IRSnap.InterfaceLanguage.Text("视频文件 (*.mp4;*.mov;*.mkv;*.webm;*.m4v;*.avi)|*.mp4;*.mov;*.mkv;*.webm;*.m4v;*.avi|所有文件 (*.*)|*.*", "Videos|*.mp4;*.mov;*.mkv;*.webm;*.m4v;*.avi|All files|*.*"),
                CheckFileExists = true
            };
            if (dlg.ShowDialog(owner) != true) return null;
            return new
            {
                path = dlg.FileName,
                name = Path.GetFileName(dlg.FileName),
                mediaUrl = mediaUrl(dlg.FileName)
            };
        });
    }

    internal async Task<object> ProbeAsync(string filePath, Func<string, string>? mediaUrl = null)
    {
        if (string.IsNullOrWhiteSpace(filePath) || !File.Exists(filePath))
            throw new FileNotFoundException(global::IRSnap.InterfaceLanguage.Text("找不到指定的视频文件", "File not found"), filePath);

        var tools = ResolveTools();
        if (tools.Ffprobe is null)
        {
            return new
            {
                path = filePath,
                name = Path.GetFileName(filePath),
                mediaUrl = mediaUrl?.Invoke(filePath),
                durationSec = 0d,
                width = 0,
                height = 0,
                fps = 30d,
                hasAudio = true,
                probedBy = "fallback"
            };
        }

        var (code, stdout, stderr) = await RunProcessCaptureAsync(
            tools.Ffprobe,
            new[] { "-v", "error", "-protocol_whitelist", "file,pipe", "-print_format", "json", "-show_format", "-show_streams", "-show_chapters", filePath },
            TimeSpan.FromSeconds(15));

        if (code != 0 || string.IsNullOrWhiteSpace(stdout))
            throw new InvalidOperationException((global::IRSnap.InterfaceLanguage.English ? $"FFprobe failed · {stderr.Trim()}" : $"FFprobe 解析视频失败：{stderr.Trim()}"));

        using var doc = JsonDocument.Parse(stdout);
        double duration = 0;
        if (doc.RootElement.TryGetProperty("format", out var fmt) &&
            fmt.TryGetProperty("duration", out var durEl) &&
            double.TryParse(durEl.GetString(), NumberStyles.Float, CultureInfo.InvariantCulture, out var parsedDur))
        {
            duration = Math.Max(0, parsedDur);
        }

        int width = 0, height = 0;
        double fps = 30;
        string? videoCodec = null, audioCodec = null, pixelFormat = null;
        var tracks=new List<object>();
        var chapters=new List<object>();
        if(doc.RootElement.TryGetProperty("chapters",out var sections)){
            foreach(var section in sections.EnumerateArray().Take(500)){
                if(section.TryGetProperty("start_time",out var at)&&double.TryParse(at.GetString(),NumberStyles.Float,CultureInfo.InvariantCulture,out var start)&&double.IsFinite(start))
                    chapters.Add(new{start,title=Tag(section,"title")});
            }
        }
        bool hasAudio = false;
        int audioChannels = 0;
        if (doc.RootElement.TryGetProperty("streams", out var streams) && streams.ValueKind == JsonValueKind.Array)
        {
            foreach (var st in streams.EnumerateArray())
            {
                var codecType = st.TryGetProperty("codec_type", out var ct) ? ct.GetString() : null;
                if((codecType=="audio"||codecType=="subtitle")&&tracks.Count<128&&st.TryGetProperty("index",out var index)){
                    var codec=st.TryGetProperty("codec_name",out var type)?type.GetString():"";
                    tracks.Add(new{index=index.GetInt32(),kind=codecType,codec,title=Tag(st,"title"),language=Tag(st,"language"),
                        preferred=st.TryGetProperty("disposition",out var flags)&&flags.TryGetProperty("default",out var chosen)&&chosen.GetInt32()==1,
                        channels=st.TryGetProperty("channels",out var number)?number.GetInt32():0});
                }
                if (codecType == "video" && width == 0)
                {
                    if (st.TryGetProperty("disposition",out var disposition) &&
                        disposition.TryGetProperty("attached_pic",out var art) && art.GetInt32()!=0) continue;
                    videoCodec = st.TryGetProperty("codec_name",out var vc) ? vc.GetString() : null;
                    pixelFormat = st.TryGetProperty("pix_fmt",out var pix) ? pix.GetString() : null;
                    if (st.TryGetProperty("width", out var wEl) && wEl.TryGetInt32(out var w)) width = w;
                    if (st.TryGetProperty("height", out var hEl) && hEl.TryGetInt32(out var h)) height = h;
                    if(st.TryGetProperty("side_data_list",out var side) && side.ValueKind == JsonValueKind.Array &&
                       side.EnumerateArray().Any(x=>x.TryGetProperty("rotation",out var angle)&&angle.TryGetInt32(out var rotation)&&Math.Abs(rotation%180)==90))
                        (width,height)=(height,width);
                    if (st.TryGetProperty("r_frame_rate", out var rEl))
                    {
                        var rStr = rEl.GetString() ?? "";
                        var parts = rStr.Split('/');
                        if (parts.Length == 2 &&
                            double.TryParse(parts[0], NumberStyles.Float, CultureInfo.InvariantCulture, out var num) &&
                            double.TryParse(parts[1], NumberStyles.Float, CultureInfo.InvariantCulture, out var den) &&
                            den > 0)
                        {
                            fps = Math.Clamp(num / den, 1, 240);
                        }
                    }
                    if (duration <= 0 && st.TryGetProperty("duration", out var sDur) &&
                        double.TryParse(sDur.GetString(), NumberStyles.Float, CultureInfo.InvariantCulture, out var sd))
                    {
                        duration = Math.Max(0, sd);
                    }
                }
                else if (codecType == "audio")
                {
                    if (!hasAudio && st.TryGetProperty("channels", out var ch)) ch.TryGetInt32(out audioChannels);
                    hasAudio = true;
                    audioCodec ??= st.TryGetProperty("codec_name",out var ac) ? ac.GetString() : null;
                    if (duration<=0 && st.TryGetProperty("duration",out var ad) &&
                        double.TryParse(ad.GetString(),NumberStyles.Float,CultureInfo.InvariantCulture,out var ads))duration=Math.Max(0,ads);
                }
            }
        }

        return new
        {
            path = filePath,
            name = Path.GetFileName(filePath),
            mediaUrl = mediaUrl?.Invoke(filePath),
            durationSec = Math.Round(duration, 3),
            width,
            height,
            fps = Math.Round(fps, 3),
            hasAudio, audioChannels, videoCodec, audioCodec, pixelFormat,tracks,chapters,
            probedBy = "ffprobe"
        };
    }

    private static string Tag(JsonElement stream,string field){
        if(!stream.TryGetProperty("tags",out var tags)||!tags.TryGetProperty(field,out var value)||value.ValueKind!=JsonValueKind.String)return "";
        var s=value.GetString()??"";return s[..Math.Min(s.Length,180)];
    }
    internal object? PickSrt(Window owner)
    {
        return owner.Dispatcher.Invoke(() =>
        {
            var dlg = new Microsoft.Win32.OpenFileDialog
            {
                Title = global::IRSnap.InterfaceLanguage.Text("导入 SRT 字幕文件", "Import SRT"),
                Filter = global::IRSnap.InterfaceLanguage.Text("SRT 字幕 (*.srt)|*.srt|所有文件 (*.*)|*.*", "SRT|*.srt|All files|*.*"),
                CheckFileExists = true
            };
            if (dlg.ShowDialog(owner) != true) return null;
            var content = File.ReadAllText(dlg.FileName, Encoding.UTF8);
            return new { name = Path.GetFileName(dlg.FileName), content };
        });
    }

    internal string? SaveSrt(Window owner, string suggestedName, string content)
    {
        return owner.Dispatcher.Invoke(() =>
        {
            var dlg = new Microsoft.Win32.SaveFileDialog
            {
                Title = global::IRSnap.InterfaceLanguage.Text("导出 SRT 字幕文件", "Export SRT"),
                FileName = string.IsNullOrWhiteSpace(suggestedName) ? "subtitles.srt" : suggestedName,
                DefaultExt = ".srt",
                Filter = global::IRSnap.InterfaceLanguage.Text("SRT 字幕 (*.srt)|*.srt", "SRT|*.srt")
            };
            if (dlg.ShowDialog(owner) != true) return null;
            File.WriteAllText(dlg.FileName, content ?? string.Empty, new UTF8Encoding(encoderShouldEmitUTF8Identifier: false));
            return dlg.FileName;
        });
    }

    internal void CancelExport()
    {
        lock (_gate)
        {
            try
            {
                if (_activeExport is { HasExited: false })
                    _activeExport.Kill(entireProcessTree: true);
            }
            catch { }
        }
    }

    internal async Task<object?> ExportAsync(Window owner, JsonElement args)
    {
        var tools = ResolveTools();
        if (tools.Ffmpeg is null)
            throw new InvalidOperationException(global::IRSnap.InterfaceLanguage.Text("未检测到本机 FFmpeg，请先安装 FFmpeg（如 winget install Gyan.FFmpeg）后再导出视频。", "Install FFmpeg before exporting video."));

        var sourcePath = args.GetProperty("sourcePath").GetString() ?? "";
        if (string.IsNullOrWhiteSpace(sourcePath) || !File.Exists(sourcePath))
            throw new FileNotFoundException(global::IRSnap.InterfaceLanguage.Text("找不到源视频文件，无法导出。", "Source video missing."), sourcePath);

        // Determine output path (never overwrite source file!)
        string? outputPath = null;
        if (args.TryGetProperty("outputPath", out var outEl) && outEl.ValueKind == JsonValueKind.String && !string.IsNullOrWhiteSpace(outEl.GetString()))
        {
            outputPath = outEl.GetString();
        }
        else
        {
            var suggested = args.TryGetProperty("suggestedName", out var nEl) ? nEl.GetString() : null;
            if (string.IsNullOrWhiteSpace(suggested))
                suggested = Path.GetFileNameWithoutExtension(sourcePath) + global::IRSnap.InterfaceLanguage.Text("-剪辑.mp4", "-edited.mp4");
            outputPath = owner.Dispatcher.Invoke(() =>
            {
                var dlg = new Microsoft.Win32.SaveFileDialog
                {
                    Title = global::IRSnap.InterfaceLanguage.Text("导出剪辑与调色视频 (MP4)", "Export graded video"),
                    InitialDirectory = Path.GetDirectoryName(sourcePath) ?? "",
                    FileName = suggested,
                    DefaultExt = ".mp4",
                    Filter = global::IRSnap.InterfaceLanguage.Text("MP4 视频 (*.mp4)|*.mp4", "MP4 video|*.mp4")
                };
                return dlg.ShowDialog(owner) == true ? dlg.FileName : null;
            });
        }

        if (string.IsNullOrWhiteSpace(outputPath)) return null;
        if (string.Equals(Path.GetFullPath(outputPath), Path.GetFullPath(sourcePath), StringComparison.OrdinalIgnoreCase))
            throw new InvalidOperationException(global::IRSnap.InterfaceLanguage.Text("为保护原始素材，不允许直接覆盖原视频文件，请另存为新文件名。", "Choose a different name to protect your source."));

        var hasAudio = !args.TryGetProperty("hasAudio", out var haEl) || haEl.GetBoolean();
        var muted = args.TryGetProperty("muted", out var mEl) && mEl.GetBoolean();
        var volume = args.TryGetProperty("volume", out var vEl) && vEl.TryGetDouble(out var vol) ? Math.Clamp(vol, 0, 2) : 1.0;
        var fadeInSec = args.TryGetProperty("fadeInSec", out var fiEl) && fiEl.TryGetDouble(out var fi) ? Math.Clamp(fi, 0, 10) : 0.0;
        var fadeOutSec = args.TryGetProperty("fadeOutSec", out var foEl) && foEl.TryGetDouble(out var fo) ? Math.Clamp(fo, 0, 10) : 0.0;

        // Parse clips list (ordered timeline segments)
        var clips = new List<(double Start, double End)>();
        if (args.TryGetProperty("clips", out var clipsEl) && clipsEl.ValueKind == JsonValueKind.Array)
        {
            foreach (var c in clipsEl.EnumerateArray())
            {
                var s = c.GetProperty("startSec").GetDouble();
                var e = c.GetProperty("endSec").GetDouble();
                if (e > s + 0.04) clips.Add((Math.Max(0, s), e));
            }
        }
        if (clips.Count == 0)
            throw new InvalidDataException(global::IRSnap.InterfaceLanguage.Text("时间轴上没有可导出的有效视频片段。", "No valid clips to export."));

        // Parse color grading parameters (mapped faithfully to FFmpeg eq / colorbalance / hue)
        double exposure = 0, brightness = 0, contrast = 0, saturation = 0, temperature = 0, tint = 0, hue = 0;
        if (args.TryGetProperty("grade", out var gEl) && gEl.ValueKind == JsonValueKind.Object)
        {
            if (gEl.TryGetProperty("exposure", out var x) && x.TryGetDouble(out var v)) exposure = Math.Clamp(v, -4, 4);
            if (gEl.TryGetProperty("brightness", out x) && x.TryGetDouble(out v)) brightness = Math.Clamp(v, -100, 100);
            if (gEl.TryGetProperty("contrast", out x) && x.TryGetDouble(out v)) contrast = Math.Clamp(v, -100, 100);
            if (gEl.TryGetProperty("saturation", out x) && x.TryGetDouble(out v)) saturation = Math.Clamp(v, -100, 100);
            if (gEl.TryGetProperty("temperature", out x) && x.TryGetDouble(out v)) temperature = Math.Clamp(v, -100, 100);
            if (gEl.TryGetProperty("tint", out x) && x.TryGetDouble(out v)) tint = Math.Clamp(v, -100, 100);
            if (gEl.TryGetProperty("hue", out x) && x.TryGetDouble(out v)) hue = Math.Clamp(v, -180, 180);
        }

        // Optional SRT burn-in
        var srtContent = args.TryGetProperty("srtContent", out var srtEl) && srtEl.ValueKind == JsonValueKind.String
            ? srtEl.GetString()
            : null;
        string? tempSrtPath = null;

        try
        {
            var fc = new StringBuilder();
            var useAudio = hasAudio && !muted && volume > 0.001;
            double totalDuration = 0;

            for (var i = 0; i < clips.Count; i++)
            {
                var (st, en) = clips[i];
                totalDuration += (en - st);
                var stStr = st.ToString("0.###", CultureInfo.InvariantCulture);
                var enStr = en.ToString("0.###", CultureInfo.InvariantCulture);
                fc.Append($"[0:v]trim=start={stStr}:end={enStr},setpts=PTS-STARTPTS[v{i}];");
                if (useAudio)
                    fc.Append($"[0:a]atrim=start={stStr}:end={enStr},asetpts=PTS-STARTPTS[a{i}];");
            }

            if (clips.Count > 1)
            {
                for (var i = 0; i < clips.Count; i++)
                {
                    fc.Append($"[v{i}]");
                    if (useAudio) fc.Append($"[a{i}]");
                }
                fc.Append($"concat=n={clips.Count}:v=1:a={(useAudio ? 1 : 0)}[vcat]");
                if (useAudio) fc.Append("[acat]");
                fc.Append(';');
            }
            else
            {
                fc.Append("[v0]null[vcat];");
                if (useAudio) fc.Append("[a0]anull[acat];");
            }

            // Build video grading + optional subtitle filter chain
            var vFilters = new List<string>();
            var eqBright = Math.Clamp(exposure * 0.16 + brightness / 220.0, -0.8, 0.8);
            var eqContrast = Math.Clamp(1.0 + contrast / 100.0, 0.2, 2.5);
            var eqSat = Math.Clamp(1.0 + saturation / 100.0, 0.0, 3.0);
            if (Math.Abs(eqBright) > 0.005 || Math.Abs(eqContrast - 1.0) > 0.005 || Math.Abs(eqSat - 1.0) > 0.005)
            {
                vFilters.Add(string.Format(
                    CultureInfo.InvariantCulture,
                    "eq=brightness={0:0.###}:contrast={1:0.###}:saturation={2:0.###}",
                    eqBright, eqContrast, eqSat));
            }
            if (Math.Abs(temperature) > 0.5 || Math.Abs(tint) > 0.5)
            {
                var rs = Math.Clamp(temperature / 260.0 + tint / 520.0, -0.5, 0.5);
                var gs = Math.Clamp(-tint / 360.0, -0.5, 0.5);
                var bs = Math.Clamp(-temperature / 260.0 + tint / 520.0, -0.5, 0.5);
                vFilters.Add(string.Format(
                    CultureInfo.InvariantCulture,
                    "colorbalance=rm={0:0.###}:gm={1:0.###}:bm={2:0.###}:rh={0:0.###}:gh={1:0.###}:bh={2:0.###}",
                    rs, gs, bs));
            }
            if (Math.Abs(hue) > 0.5)
            {
                vFilters.Add(string.Format(CultureInfo.InvariantCulture, "hue=h={0:0.##}", hue));
            }

            if (!string.IsNullOrWhiteSpace(srtContent))
            {
                var outDir = Path.GetDirectoryName(outputPath) ?? Path.GetTempPath();
                tempSrtPath = Path.Combine(outDir, $".ir-sub-{Guid.NewGuid():N}.srt");
                File.WriteAllText(tempSrtPath, srtContent, new UTF8Encoding(encoderShouldEmitUTF8Identifier: false));
                // Escape path for FFmpeg subtitles filter on Windows (C\:/path/file.srt)
                var escapedSrt = tempSrtPath.Replace("\\", "/").Replace(":", "\\:").Replace("'", "\\'");
                vFilters.Add($"subtitles=filename='{escapedSrt}':charenc=UTF-8:force_style='FontName=Microsoft YaHei UI,FontSize=20,OutlineColour=&H80000000,BorderStyle=1,Outline=2,Shadow=1'");
            }

            if (vFilters.Count > 0)
                fc.Append($"[vcat]{string.Join(',', vFilters)}[vout]");
            else
                fc.Append("[vcat]null[vout]");

            if (useAudio)
            {
                var aFilters = new List<string>();
                if (Math.Abs(volume - 1.0) > 0.01)
                    aFilters.Add(string.Format(CultureInfo.InvariantCulture, "volume={0:0.###}", volume));
                if (fadeInSec > 0.05)
                    aFilters.Add(string.Format(CultureInfo.InvariantCulture, "afade=t=in:st=0:d={0:0.###}", Math.Min(fadeInSec, totalDuration * 0.45)));
                if (fadeOutSec > 0.05 && totalDuration > fadeOutSec + 0.1)
                    aFilters.Add(string.Format(CultureInfo.InvariantCulture, "afade=t=out:st={0:0.###}:d={1:0.###}", Math.Max(0, totalDuration - fadeOutSec), fadeOutSec));

                fc.Append(';');
                if (aFilters.Count > 0)
                    fc.Append($"[acat]{string.Join(',', aFilters)}[aout]");
                else
                    fc.Append("[acat]anull[aout]");
            }

            var ffArgs = new List<string>
            {
                "-y",
                "-i", sourcePath,
                "-filter_complex", fc.ToString(),
                "-map", "[vout]"
            };
            if (useAudio)
                ffArgs.AddRange(new[] { "-map", "[aout]", "-c:a", "aac", "-b:a", "192k" });
            else
                ffArgs.Add("-an");

            ffArgs.AddRange(new[]
            {
                "-c:v", "libx264",
                "-preset", "veryfast",
                "-crf", "19",
                "-pix_fmt", "yuv420p",
                "-movflags", "+faststart",
                outputPath
            });

            var sw = Stopwatch.StartNew();
            var (exitCode, _, stderr) = await RunExportProcessAsync(tools.Ffmpeg, ffArgs);
            sw.Stop();

            if (exitCode != 0 || !File.Exists(outputPath))
            {
                var tail = stderr.Length > 400 ? stderr[^400..] : stderr;
                throw new InvalidOperationException((global::IRSnap.InterfaceLanguage.English ? $"FFmpeg failed ({exitCode}) · {tail.Trim()}" : $"FFmpeg 视频导出失败 (exit={exitCode})：{tail.Trim()}"));
            }

            var info = new FileInfo(outputPath);
            return new
            {
                outputPath,
                bytes = info.Length,
                durationSec = Math.Round(totalDuration, 3),
                elapsedMs = sw.ElapsedMilliseconds
            };
        }
        finally
        {
            if (tempSrtPath is not null)
            {
                try { if (File.Exists(tempSrtPath)) File.Delete(tempSrtPath); } catch { }
            }
        }
    }

    private async Task<(int Code, string Stdout, string Stderr)> RunExportProcessAsync(string exe, IReadOnlyList<string> args)
    {
        var psi = new ProcessStartInfo(exe)
        {
            UseShellExecute = false,
            CreateNoWindow = true,
            RedirectStandardOutput = true,
            RedirectStandardError = true,
            StandardOutputEncoding = Encoding.UTF8,
            StandardErrorEncoding = Encoding.UTF8
        };
        foreach (var a in args) psi.ArgumentList.Add(a);

        using var proc = new Process { StartInfo = psi };
        proc.Start();
        lock (_gate) _activeExport = proc;
        try
        {
            var outTask = proc.StandardOutput.ReadToEndAsync();
            var errTask = proc.StandardError.ReadToEndAsync();
            await proc.WaitForExitAsync();
            return (proc.ExitCode, await outTask, await errTask);
        }
        finally
        {
            lock (_gate) { if (ReferenceEquals(_activeExport, proc)) _activeExport = null; }
        }
    }

    private static async Task<(int Code, string Stdout, string Stderr)> RunProcessCaptureAsync(string exe, IReadOnlyList<string> args, TimeSpan timeout)
    {
        var psi = new ProcessStartInfo(exe)
        {
            UseShellExecute = false,
            CreateNoWindow = true,
            RedirectStandardOutput = true,
            RedirectStandardError = true,
            StandardOutputEncoding = Encoding.UTF8,
            StandardErrorEncoding = Encoding.UTF8
        };
        foreach (var a in args) psi.ArgumentList.Add(a);

        using var proc = new Process { StartInfo = psi };
        proc.Start();
        var outTask = proc.StandardOutput.ReadToEndAsync();
        var errTask = proc.StandardError.ReadToEndAsync();
        using var cts = new CancellationTokenSource(timeout);
        try
        {
            await proc.WaitForExitAsync(cts.Token);
        }
        catch (OperationCanceledException)
        {
            try { proc.Kill(entireProcessTree: true); } catch { }
            throw new TimeoutException((global::IRSnap.InterfaceLanguage.English ? $"Timed out · {Path.GetFileName(exe)}" : $"外部命令执行超时：{Path.GetFileName(exe)}"));
        }
        return (proc.ExitCode, await outTask, await errTask);
    }
}
