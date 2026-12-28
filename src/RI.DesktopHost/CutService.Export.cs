using System.Buffers.Binary;
using System.IO;
using System.Text.Json;
using System.Windows;
using static IRSnap.InterfaceLanguage;

namespace RI.DesktopHost;

internal sealed partial class CutService
{
    // Stateful, acknowledged frame streaming. At most one PNG is in flight; video remains compressed on disk.
    private sealed class Export : IDisposable
    {
        internal readonly string Id = Guid.NewGuid().ToString("N");
        internal readonly string Exe;
        internal readonly int Width, Height, Frames;
        internal readonly double Fps, DurationSec;
        internal readonly string Output, VideoPath, OutputTemp;
        internal readonly (long Size, long Stamp) Previous;
        internal readonly OutputProfile Profile;
        internal long SequenceSize;
        private string Still(int i) => Path.Combine(VideoPath, $"frame-{i+1:D8}.png");
        internal readonly Sound[] Audio;
        internal readonly CancellationTokenSource Cancel = new();
        internal Pipe? Writer;
        internal int Next;

        internal Export(string path, string exe, OutputProfile profile, JsonElement args)
        {
            Profile = profile;
            Output = profile.StillSequence ? Path.ChangeExtension(path,null) + "-frames" : path;
            if (profile.StillSequence && (Directory.Exists(Output) || File.Exists(Output)))
                throw new IOException(global::IRSnap.InterfaceLanguage.Text("同名帧序列目录已存在，请另选名称。", "Frame sequence folder already exists. Choose a different name."));
            Previous = Stamp(path);
            Exe = exe;
            VideoPath = Temporary(path, ".video"+profile.Extension);
            OutputTemp = Temporary(path, ".mix"+profile.Extension);
            Width = args.GetProperty("width").GetInt32();
            Height = args.GetProperty("height").GetInt32();
            Fps = args.GetProperty("fps").GetDouble();
            Frames = args.GetProperty("frames").GetInt32();
            if (Width is < 2 or > 8192 || Height is < 2 or > 8192 || (!Profile.StillSequence && (Width | Height) % 2 != 0) ||
                Fps is < 1 or > 240 || !double.IsFinite(Fps) || Frames < 1 || Frames / Fps > 86400)
                throw new InvalidDataException(Text("导出尺寸须为偶数，帧率或时长超限。", "Use even dimensions and a valid duration and frame rate."));
            DurationSec = profile.AudioOnly && args.TryGetProperty("durationSec", out var seconds)
                ? seconds.GetDouble() : Frames / Fps;
            if (!double.IsFinite(DurationSec) || DurationSec<=0 || DurationSec>Frames/Fps+.000001 || DurationSec < (Frames-1)/Fps-.000001)
                throw new InvalidDataException(global::IRSnap.InterfaceLanguage.Text("音频范围和帧数不一致。", "Audio range and frame count do not match."));
            Audio = Profile.Audio.Length == 0 ? [] : args.GetProperty("audio").Deserialize<Sound[]>(JsonSerializerOptions.Web) ?? [];
            foreach (var sound in Audio) sound.Validate();
            if (Profile.AudioOnly && Audio.Length == 0) throw new InvalidOperationException(Text("序列中没有可导出的声音。", "No active audio to export."));
            var sources = args.GetProperty("sourcePaths").EnumerateArray().Select(entry => entry.GetString()).Concat(Audio.Select(a => a.Path));
            if (sources.Any(source => !string.IsNullOrEmpty(source) && string.Equals(Path.GetFullPath(source), path, StringComparison.OrdinalIgnoreCase)))
                throw new InvalidDataException(Text("请另选导出位置，不能覆盖原始素材。", "Choose another destination to preserve the source."));
        }

        internal void Start()
        {
            Cancel.CancelAfter(TimeSpan.FromMinutes(5));
            if (Profile.AudioOnly) return;
            if (Profile.StillSequence) { Directory.CreateDirectory(VideoPath); return; }
            Writer = new Pipe(Exe, true, ["-f","image2pipe","-framerate",Number(Fps),"-c:v","png","-threads","2","-i","pipe:0",
                "-an",..Profile.VideoOptions(),VideoPath], Cancel.Token);
        }

        internal async Task WriteFrame(JsonElement args)
        {
            if (Profile.AudioOnly || Next >= Frames || args.GetProperty("index").GetInt32() != Next)
                throw new InvalidOperationException(Text("导出帧序号不连续。", "Out-of-order export frame."));
            const string prefix = "data:image/png;base64,";
            var url = args.GetProperty("png").GetString() ?? "";
            if (url.Length > (long)Width * Height * 7 + 65536 || !url.StartsWith(prefix, StringComparison.Ordinal))
                throw new InvalidDataException("Invalid PNG data URL.");
            var buffer = new byte[(url.Length - prefix.Length) / 4 * 3];
            if (!Convert.TryFromBase64Chars(url.AsSpan(prefix.Length), buffer, out var length) || length < 32 ||
                BinaryPrimitives.ReadUInt64BigEndian(buffer) != 0x89504e470d0a1a0a ||
                BinaryPrimitives.ReadInt32BigEndian(buffer.AsSpan(16)) != Width ||
                BinaryPrimitives.ReadInt32BigEndian(buffer.AsSpan(20)) != Height)
                throw new InvalidDataException(Text("帧尺寸与序列不匹配。", "Frame dimensions do not match the sequence."));
            Cancel.CancelAfter(TimeSpan.FromMinutes(5));
            if (Profile.StillSequence)
            {
                var dest = Still(Next);
                await using var file = new FileStream(dest, FileMode.CreateNew, FileAccess.Write, FileShare.None, 65536, true);
                Next++; // The cleanup path only considers successfully created names.
                await file.WriteAsync(buffer.AsMemory(0,length), Cancel.Token);
                SequenceSize += length;
                return;
            }
            await Writer!.Stream.WriteAsync(buffer.AsMemory(0, length), Cancel.Token);
            Next++;
        }

        internal async Task<string> Complete()
        {
            var token = Cancel.Token;
            if (!Profile.AudioOnly)
            {
                if (Next != Frames) throw new InvalidDataException(Text("渲染尚未完成。", "The render is incomplete."));
                if (Profile.StillSequence) return VideoPath;
                await Writer!.Complete(token);
                Writer.Dispose();
                Writer = null;
            }
            if (Audio.Length == 0) return VideoPath;
            Cancel.CancelAfter(TimeSpan.FromMinutes(Math.Max(5, Frames / Fps / 30)));
            await MixAsync(this, token);
            return OutputTemp;
        }

        public void Dispose()
        {
            Cancel.Cancel();
            Writer?.Dispose();
            Cancel.Dispose();
            if (Profile.StillSequence)
            {
                if (Directory.Exists(VideoPath) && (File.GetAttributes(VideoPath) & FileAttributes.ReparsePoint) == 0)
                {
                    for (int i=0;i<Next;++i) RemoveTemp(Still(i));
                    try { Directory.Delete(VideoPath, recursive:false); }
                    catch (Exception ex) when (ex is IOException or UnauthorizedAccessException) { }
                }
            }
            else RemoveTemp(VideoPath);
            RemoveTemp(OutputTemp);
        }
    }

    private readonly SemaphoreSlim _gate = new(1);
    private Export? _export;

    internal void Shutdown()
    {
        _shutdown.Cancel();
        _ = CancelAsync(null);
    }

    internal async Task<bool> CancelAsync(string? id)
    {
        var job = _export;
        if (job == null || (id != null && job.Id != id)) return true;
        job.Cancel.Cancel();
        await _gate.WaitAsync();
        try
        {
            if (_export == job)
            {
                _export = null;
                job.Dispose();
            }
        }
        finally { _gate.Release(); }
        return true;
    }

    internal async Task<object?> ExportAsync(Window owner, string method, JsonElement args)
    {
        if (method == "cutCancel") return await CancelAsync(args.GetProperty("id").GetString());
        await _gate.WaitAsync(_shutdown.Token);
        try
        {
            if (method == "cutBegin")
            {
                if (_export is { } unfinished)
                {
                    if (!unfinished.Cancel.IsCancellationRequested)
                        throw new InvalidOperationException(Text("已有导出正在进行。", "An export is already running."));
                    _export = null;
                    unfinished.Dispose();
                }
                var profile = OutputProfile.Parse(args);
                var exe = profile.StillSequence ? "" : Ffmpeg;
                var path = Destination(owner, args, profile.Extension);
                if (path == null) return null;
                _shutdown.Token.ThrowIfCancellationRequested();
                var session = new Export(path, exe, profile, args);
                try { session.Start(); }
                catch { session.Dispose(); throw; }
                _export = session;
                return new { id = session.Id, path };
            }
            var job = _export;
            if (job == null || job.Id != args.GetProperty("id").GetString())
                throw new InvalidOperationException(Text("导出会话已结束。", "Export session ended."));
            var keep = false;
            try
            {
                var token = job.Cancel.Token;
                token.ThrowIfCancellationRequested();
                if (method == "cutFrame")
                {
                    await Task.Run(() => job.WriteFrame(args), token);
                    token.ThrowIfCancellationRequested();
                    keep = true;
                    return true;
                }
                var ready = await Task.Run(job.Complete, token);
                token.ThrowIfCancellationRequested();
                if (job.Profile.StillSequence)
                {
                    Directory.Move(ready, job.Output);
                    return new { path = job.Output, bytes = job.SequenceSize, durationSec = job.DurationSec };
                }
                var size = new FileInfo(ready).Length;
                if (size == 0) throw new InvalidDataException("Empty export.");
                CheckUnchanged(job.Output, job.Previous);
                File.Move(ready, job.Output, job.Previous.Size >= 0);
                return new { path = job.Output, bytes = size, durationSec = job.DurationSec };
            }
            finally
            {
                if (!keep)
                {
                    _export = null;
                    job.Dispose();
                }
            }
        }
        finally { _gate.Release(); }
    }
}
