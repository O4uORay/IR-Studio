using System.Buffers.Binary;
using System.Diagnostics;
using System.Globalization;
using System.IO;
using System.Runtime.InteropServices;
using System.Text.Json;
using static IRSnap.InterfaceLanguage;

namespace RI.DesktopHost;

internal sealed partial class CutService
{
    private const int SampleRate = 48000;
    private readonly CancellationTokenSource _shutdown = new();
    private readonly SemaphoreSlim _peakSlots = new(2);
    private static string Number(double value) => value.ToString("0.#########", CultureInfo.InvariantCulture);

    // Every encode/decode is owned by its caller, with bounded resources, stderr drainage and cancellation.
    private sealed class Pipe : IDisposable
    {
        private readonly Process _process;
        private readonly Task<string> _errors;
        private readonly CancellationTokenRegistration _cancel;
        private readonly bool _write;
        internal Stream Stream { get; }

        internal Pipe(string exe, bool write, IEnumerable<string> args, CancellationToken token)
        {
            token.ThrowIfCancellationRequested();
            _write = write;
            var start = new ProcessStartInfo(exe)
            {
                UseShellExecute = false, CreateNoWindow = true, RedirectStandardInput = write,
                RedirectStandardOutput = !write, RedirectStandardError = true
            };
            foreach (var arg in new[] { "-loglevel", "error", "-nostats", "-nostdin", "-n", "-filter_threads", "2" }.Concat(args))
                start.ArgumentList.Add(arg);
            _process = Process.Start(start) ?? throw new IOException("FFmpeg failed to start.");
            Stream = write ? _process.StandardInput.BaseStream : _process.StandardOutput.BaseStream;
            _errors = _process.StandardError.ReadToEndAsync();
            _cancel = token.Register(Kill);
        }

        internal async Task Complete(CancellationToken token)
        {
            if (_write) Stream.Close();
            await _process.WaitForExitAsync(token);
            token.ThrowIfCancellationRequested();
            var error = await _errors;
            if (_process.ExitCode != 0)
                throw new IOException($"FFmpeg ({_process.ExitCode}) · {error[Math.Max(0, error.Length - 480)..]}");
        }
        private void Kill()
        {
            try { if (!_process.HasExited) _process.Kill(entireProcessTree: true); }
            catch (Exception ex) when (ex is InvalidOperationException or System.ComponentModel.Win32Exception or NotSupportedException) { }
        }
        public void Dispose()
        {
            _cancel.Dispose();
            Kill();
            Stream.Dispose();
            _process.Dispose();
        }
    }

    // A request without waveChannels preserves the original flat array contract.
    internal async Task<object> PeaksAsync(string path, int waveChannels = 0)
    {
        path = LocalMedia(path);
        await _peakSlots.WaitAsync(_shutdown.Token);
        try
        {
            using var timeout = CancellationTokenSource.CreateLinkedTokenSource(_shutdown.Token);
            timeout.CancelAfter(TimeSpan.FromMinutes(8));
            var token = timeout.Token;
            var exe = Ffmpeg;
            return await Task.Run<object>(async () =>
            {
                int channels = waveChannels == 1 ? 1 : 2;
                using var decoder = new Pipe(exe, false, ["-threads","2","-i",path,"-map","0:a:0","-ac",Number(channels),"-ar","48000","-f","s16le","pipe:1"], token);
                var buffer = new byte[480 * 4 * 32];
                var waveform = waveChannels > 0 ? new CutWaveform(channels) : null;
                var peaks = new List<float>(waveform == null ? 16384 : 0);
                var group = 1;
                var index = 0;
                var peak = 0;
                while (true)
                {
                    var bytes = await decoder.Stream.ReadAtLeastAsync(buffer, buffer.Length, false, token);
                    if (bytes == 0) break;
                    if (waveform != null)
                    {
                        waveform.Add(MemoryMarshal.Cast<byte, short>(buffer.AsSpan(0, bytes)));
                        continue;
                    }
                    for (var offset = 0; offset < bytes; offset += 480 * 4)
                    {
                        foreach (var sample in MemoryMarshal.Cast<byte, short>(buffer.AsSpan(offset, Math.Min(480 * 4, bytes - offset))))
                            peak = Math.Max(peak, Math.Abs((int)sample));
                        if (++index < group) continue;
                        peaks.Add(peak / 32768f);
                        index = peak = 0;
                        if (peaks.Count < 16384) continue;
                        for (var i = 0; i < 8192; i++) peaks[i] = Math.Max(peaks[i * 2], peaks[i * 2 + 1]);
                        peaks.RemoveRange(8192, 8192);
                        group *= 2;
                    }
                }
                if (index > 0) peaks.Add(peak / 32768f);
                await decoder.Complete(token);
                if (waveform != null)
                    return new { channels, secondsPerBin = (double)waveform.Stride / SampleRate, data = waveform.Pack() };
                return peaks.ToArray();
            }, token);
        }
        finally { _peakSlots.Release(); }
    }

    private sealed record Sound(string Path, double StartSec, double OffsetSec, double DurationSec, double Speed, float[] Left, float[] Right)
    {
        internal long Start => (long)Math.Round(StartSec * SampleRate);
        internal long End => (long)Math.Round((StartSec + DurationSec) * SampleRate);

        internal void Validate()
        {
            LocalMedia(Path);
            if (StartSec is < 0 or > 86400 || DurationSec is <= 0 or > 86400 || OffsetSec is < 0 or > 86400 ||
                Speed is < 0.0625 or > 16 || Left is not {Length: > 0} || Right == null || Left.Length != Right.Length ||
                Left.Any(v => !float.IsFinite(v) || v is < 0 or > 32) || Right.Any(v => !float.IsFinite(v) || v is < 0 or > 32))
                throw new InvalidDataException(Text("音频片段的时长、速度或增益无效。", "Invalid audio duration, speed or gain."));
        }

        internal Pipe Open(string exe, CancellationToken token)
        {
            var tempo = Speed;
            var filters = new List<string>();
            while (tempo < .5) { filters.Add("atempo=0.5"); tempo *= 2; }
            while (tempo > 2) { filters.Add("atempo=2"); tempo /= 2; }
            if (tempo != 1) filters.Add("atempo=" + Number(tempo));
            filters.Add("aresample=48000");
            // Keep tempo filters away from the last real sample when editing near the end of a source.
            return new Pipe(exe, false, ["-threads","2","-ss", Number(OffsetSec), "-i", Path, "-map","0:a:0",
                "-af",string.Join(',',filters), "-t", Number(DurationSec), "-ac","2","-f","f32le","pipe:1"], token);
        }

        internal void Mix(float[] output, int offset, byte[] input, int length, long localSample, double fps)
        {
            var samples = MemoryMarshal.Cast<byte, float>(input.AsSpan(0, length));
            // Interpolate the exact preview gain pairs at audio sample positions to prevent zipper noise.
            for (var i = 0; i + 1 < samples.Length; i += 2)
            {
                var at = Math.Min((localSample + i / 2) * fps / SampleRate, Left.Length - 1);
                var lo = (int)at;
                var hi = Math.Min(lo + 1, Left.Length - 1);
                var rem = (float)(at - lo);
                output[offset + i] += samples[i] * (Left[lo] + rem * (Left[hi] - Left[lo]));
                output[offset + i + 1] += samples[i + 1] * (Right[lo] + rem * (Right[hi] - Right[lo]));
            }
        }
    }

    // Open decoders only for currently active timeline spans. No PCM cache, one small reusable mix buffer.
    private static async Task MixAsync(Export job, CancellationToken token)
    {
        const int block = 4096;
        var total = (long)Math.Round(job.DurationSec * SampleRate);
        var clips = job.Audio.OrderBy(s => s.Start).ToArray();
        var active = new Dictionary<int, Pipe>();
        var input = new byte[block * 8];
        var mix = new float[block * 2];
        var bytes = new byte[block * 8];
        var args = new List<string> { "-f", "f32le", "-ac", "2", "-ar", "48000", "-i", "pipe:0" };
        if (!job.Profile.AudioOnly) args.AddRange(["-i",job.VideoPath,"-map","1:v:0","-map","0:a:0","-c:v","copy"]);
        args.AddRange(job.Profile.AudioOptions());
        args.Add(job.OutputTemp);
        using var writer = new Pipe(job.Exe, true, args, token);
        var first = 0;
        try
        {
            for (long pos = 0; pos < total; pos += block)
            {
                token.ThrowIfCancellationRequested();
                var end = Math.Min(total, pos + block);
                var count = (int)(end - pos) * 2;
                Array.Clear(mix, 0, count);
                while (first < clips.Length && clips[first].End <= pos) first++;
                for (var i = first; i < clips.Length && clips[i].Start < end; i++)
                {
                    var clip = clips[i];
                    if (clip.End <= pos) continue;
                    if (!active.TryGetValue(i, out var decoder))
                    {
                        if (active.Count >= 8) throw new InvalidDataException("Too many concurrent audio tracks.");
                        active[i] = decoder = clip.Open(job.Exe, token);
                    }
                    var start = Math.Max(pos, clip.Start);
                    var size = (int)(Math.Min(end, clip.End) - start) * 8;
                    var actual = await decoder.Stream.ReadAtLeastAsync(input.AsMemory(0, size), size, false, token);
                    if (actual > 0) clip.Mix(mix, (int)(start - pos) * 2, input, actual, start - clip.Start, job.Fps);
                    if (end < clip.End && end < total) continue;
                    await decoder.Stream.CopyToAsync(Stream.Null, token);
                    await decoder.Complete(token);
                    active.Remove(i);
                    decoder.Dispose();
                }
                for (var i = 0; i < count; i++) mix[i] = Math.Clamp(mix[i], -1f, 1f);
                Buffer.BlockCopy(mix, 0, bytes, 0, count * 4);
                await writer.Stream.WriteAsync(bytes.AsMemory(0, count * 4), token);
            }
            await writer.Complete(token);
        }
        finally { foreach (var decoder in active.Values) decoder.Dispose(); }
    }
}
