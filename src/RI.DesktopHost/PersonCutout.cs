using System.Collections.Concurrent;
using System.Diagnostics;
using System.IO;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using Microsoft.ML.OnnxRuntime;
using SkiaSharp;

namespace RI.DesktopHost;

/// <summary>One shared local, static-image job queue for the gallery, Prism and Cut.
/// Only the alpha mask is returned. Callers retain the source and its own transparency.</summary>
internal static class PersonCutout
{
    internal sealed record Result(string MaskUrl, int Width, int Height, string Model, string Device, long ElapsedMs);

    private const int Side = 320, Plane = Side * Side, MaskLimit = 1280;
    private const int IdleMs = 30000;
    private const string ModelHash = "8ADC5371EEE513F4E40898A5FBE7FC5E7094E1466BD970A3AE77967A842D5193";
    private const string RuntimeHash = "348C3D29D6995EEE37E3451825EADDB7EA7400BE3AFDA6CA2286B12BC775F042";
    private static readonly string Folder = Path.Combine(AppContext.BaseDirectory, "Models", "Cutout");
    private static readonly ConcurrentDictionary<string, CancellationTokenSource> Jobs = new(StringComparer.Ordinal);
    private static readonly SemaphoreSlim Gate = new(1, 1);
    private static readonly System.Threading.Timer Idle = new(_ => ReleaseIdle());
    private static readonly Lazy<IntPtr> Native = new(LoadRuntime);
    private static InferenceSession? _session;
    private static volatile bool _shutdown;
    private static long _lastRun;

    internal static async Task<Result> RunAsync(string path, string requestId)
    {
        if (_shutdown) throw new OperationCanceledException(global::IRSnap.InterfaceLanguage.Text("抠图服务已停止。", "Cutout service stopped."));
        if (string.IsNullOrWhiteSpace(requestId) || requestId.Length > 128)
            throw new ArgumentException(global::IRSnap.InterfaceLanguage.Text("请提供有效的抠图任务编号。", "Provide a valid cutout job ID."));
        if (string.IsNullOrWhiteSpace(path) || !Path.IsPathFullyQualified(path) ||
            path.StartsWith(@"\\", StringComparison.Ordinal) || path.StartsWith("//", StringComparison.Ordinal) ||
            Path.GetExtension(path).ToLowerInvariant() is not (".png" or ".jpg" or ".jpeg" or ".bmp" or ".webp" or ".gif" or ".avif" or ".heic" or ".heif"))
            throw new InvalidDataException(global::IRSnap.InterfaceLanguage.Text("请选择本机静态图片。", "Select a local still image."));

        using var cts = new CancellationTokenSource(TimeSpan.FromMinutes(2));
        if (!Jobs.TryAdd(requestId, cts)) throw new InvalidOperationException(global::IRSnap.InterfaceLanguage.Text("该抠图任务已在执行。", "Cutout job already running."));
        try
        {
            await Gate.WaitAsync(cts.Token).ConfigureAwait(false);
            try
            {
                if (_shutdown) throw new OperationCanceledException();
                Idle.Change(Timeout.Infinite, Timeout.Infinite);
                return await Task.Run(() => ProcessImage(path, cts.Token), cts.Token).ConfigureAwait(false);
            }
            finally
            {
                _lastRun = Environment.TickCount64;
                if (_shutdown) ReleaseSession();
                else Idle.Change(IdleMs, Timeout.Infinite);
                Gate.Release();
            }
        }
        finally { Jobs.TryRemove(requestId, out _); }
    }

    internal static bool Cancel(string requestId)
    {
        if (string.IsNullOrEmpty(requestId) || !Jobs.TryGetValue(requestId, out var cts)) return false;
        try { cts.Cancel(); return true; }
        catch (ObjectDisposedException) { return false; }
    }

    internal static void Shutdown()
    {
        _shutdown = true;
        Idle.Change(Timeout.Infinite, Timeout.Infinite);
        foreach (var id in Jobs.Keys) Cancel(id);
        ReleaseIdle();
    }

    private static void ReleaseIdle()
    {
        if (!Gate.Wait(0)) return;
        try
        {
            var elapsed = Environment.TickCount64 - _lastRun;
            if (_shutdown || elapsed >= IdleMs) ReleaseSession();
            else Idle.Change(IdleMs - (int)elapsed, Timeout.Infinite);
        }
        finally { Gate.Release(); }
    }

    private static void ReleaseSession()
    {
        _session?.Dispose();
        _session = null;
    }

    private static string VerifiedAsset(string name, string sha)
    {
        string path = Path.Combine(Folder, name);
        if (!File.Exists(path))
            throw new FileNotFoundException(global::IRSnap.InterfaceLanguage.Text($"缺少本机抠图组件 Models/Cutout/{name}，请恢复完整的 IR 测试目录。", $"Missing Models/Cutout/{name}. Restore the complete IR installation."));
        using var input = File.OpenRead(path);
        if (!Convert.ToHexString(SHA256.HashData(input)).Equals(sha, StringComparison.Ordinal))
            throw new InvalidDataException(global::IRSnap.InterfaceLanguage.Text($"本机抠图组件 {name} 校验失败，请恢复原始文件。", $"Cutout component {name} failed validation. Restore the original file."));
        return path;
    }

    private static IntPtr LoadRuntime()
    {
        // The OS may include a different onnxruntime.dll. Never bind it by search order.
        var path = VerifiedAsset("onnxruntime.dll", RuntimeHash);
        IntPtr handle = NativeLibrary.Load(path, typeof(PersonCutout).Assembly,
            DllImportSearchPath.UseDllDirectoryForDependencies | DllImportSearchPath.System32);
        NativeLibrary.SetDllImportResolver(typeof(InferenceSession).Assembly, (name, _, _) =>
            name is "onnxruntime" or "onnxruntime.dll" ? handle : IntPtr.Zero);
        return handle;
    }

    // Read only when the first cutout job opens a session. ONNX Runtime
    // imports the bytes synchronously, so no permanent buffer or file is needed.
    private static byte[] ReadEmbeddedModel()
    {
        const string resourceName = "IR.DesktopHost.Models.u2netp.onnx";
        using var stream = typeof(PersonCutout).Assembly.GetManifestResourceStream(resourceName);
        if (stream is null || stream.Length != 4_575_318)
            throw new InvalidDataException(global::IRSnap.InterfaceLanguage.Text(
                "内置抠图模型缺失或不完整，请重新安装 IR Studio。",
                "The built-in cutout model is missing or incomplete. Reinstall IR Studio."));

        var model = new byte[stream.Length];
        stream.ReadExactly(model);
        if (!Convert.ToHexString(SHA256.HashData(model)).Equals(ModelHash, StringComparison.Ordinal))
            throw new InvalidDataException(global::IRSnap.InterfaceLanguage.Text(
                "内置抠图模型校验失败，请重新安装 IR Studio。",
                "The built-in cutout model failed verification. Reinstall IR Studio."));
        return model;
    }

    private static InferenceSession OpenModel()
    {
        _ = Native.Value;
        var model = ReadEmbeddedModel();
        OrtEnv.Instance().DisableTelemetryEvents();
        using var options = new SessionOptions
        {
            IntraOpNumThreads = Math.Clamp(Environment.ProcessorCount / 2, 1, 4),
            InterOpNumThreads = 1,
            EnableCpuMemArena = false
        };
        options.AddSessionConfigEntry("session.intra_op.allow_spinning", "0");
        options.AddSessionConfigEntry("session.inter_op.allow_spinning", "0");
        return new InferenceSession(model, options);
    }

    private static Result ProcessImage(string path, CancellationToken token)
    {
        var sw = Stopwatch.StartNew();
        token.ThrowIfCancellationRequested();
        using var image = Decode(path, out var width, out var height);
        var rgba = image.Bytes;
        using var scaled = image.Resize(new SKImageInfo(Side, Side, SKColorType.Rgba8888, SKAlphaType.Opaque),
            new SKSamplingOptions(SKCubicResampler.Mitchell));
        var inputPixels = scaled.Bytes;
        float[] planes = EncodeInput(inputPixels);
        token.ThrowIfCancellationRequested();
        try
        {
            var session = _session ??= OpenModel();
            using var input = OrtValue.CreateTensorValueFromMemory(planes, new long[] { 1, 3, Side, Side });
            using var options = new RunOptions();
            using var registration = token.Register(() => options.Terminate = true);
            token.ThrowIfCancellationRequested();
            using var outputs = session.Run(options, session.InputNames, new[] { input }, new[] { session.OutputNames[0] });
            var logits = outputs[0].GetTensorDataAsSpan<float>().ToArray();
            token.ThrowIfCancellationRequested();
            NormalizeMask(logits);
            var mask = BuildMask(image.Width, image.Height, rgba, inputPixels, logits, token);
            token.ThrowIfCancellationRequested();
            return new(mask, width, height, "U²-NetP", "CPU", sw.ElapsedMilliseconds);
        }
        catch (OnnxRuntimeException) when (token.IsCancellationRequested)
        {
            throw new OperationCanceledException(token);
        }
        catch (Exception ex) when (ex is OnnxRuntimeException or DllNotFoundException or BadImageFormatException)
        {
            ReleaseSession();
            throw new InvalidOperationException(global::IRSnap.InterfaceLanguage.Text("本机抠图引擎初始化或推理失败，请检查 x64 运行库与模型。", "Local cutout failed. Check the x64 runtime and model."), ex);
        }
    }

    private static SKBitmap Decode(string path, out int width, out int height)
    {
        using var file = new FileStream(path, FileMode.Open, FileAccess.Read, FileShare.Read);
        if (file.Length is 0 or > 268435456) throw new InvalidDataException(global::IRSnap.InterfaceLanguage.Text("图片为空或超过 256 MiB。", "Empty image or larger than 256 MiB."));
        using var codec = SKCodec.Create(file) ?? throw new InvalidDataException(global::IRSnap.InterfaceLanguage.Text("无法解码该图片，请转换为 PNG 或 JPG。", "Cannot decode this image. Convert to PNG or JPG."));
        if (codec.FrameCount > 1) throw new InvalidDataException(global::IRSnap.InterfaceLanguage.Text("人物抠图仅支持静态图片。", "Subject cutout only supports still images."));
        if (codec.Info.Width < 1 || codec.Info.Height < 1 || (long)codec.Info.Width * codec.Info.Height > 150_000_000)
            throw new InvalidDataException(global::IRSnap.InterfaceLanguage.Text("图片尺寸超出可处理范围。", "Image dimensions exceed limits."));
        var orientation = codec.EncodedOrigin;
        var swap = orientation is SKEncodedOrigin.LeftTop or SKEncodedOrigin.RightTop or SKEncodedOrigin.RightBottom or SKEncodedOrigin.LeftBottom;
        width = swap ? codec.Info.Height : codec.Info.Width;
        height = swap ? codec.Info.Width : codec.Info.Height;
        var ratio = Math.Min(1f, (float)MaskLimit / Math.Max(width, height));
        int w = Math.Max(1, (int)Math.Round(width * ratio)), h = Math.Max(1, (int)Math.Round(height * ratio));
        var dims = codec.GetScaledDimensions(Math.Min(1, ratio * 1.25f));
        if ((long)dims.Width * dims.Height > 48_000_000)
            throw new InvalidDataException(global::IRSnap.InterfaceLanguage.Text("图片解码需要较多内存，请先另存为较小的静态图片。", "Image needs too much memory. Save a smaller still copy first."));
        using var original = SKBitmap.Decode(codec, new SKImageInfo(dims.Width, dims.Height, SKColorType.Rgba8888, SKAlphaType.Premul))
            ?? throw new InvalidDataException(global::IRSnap.InterfaceLanguage.Text("图片已损坏或解码失败。", "Image damaged or undecodable."));
        var image = new SKBitmap(w, h, SKColorType.Rgba8888, SKAlphaType.Opaque);
        try
        {
            using var canvas = new SKCanvas(image);
            canvas.Clear(SKColors.White);
            var matrix = orientation switch
            {
                SKEncodedOrigin.TopRight    => new SKMatrix(-w, 0, w, 0, h, 0, 0, 0, 1),
                SKEncodedOrigin.BottomRight => new SKMatrix(-w, 0, w, 0, -h, h, 0, 0, 1),
                SKEncodedOrigin.BottomLeft  => new SKMatrix(w, 0, 0, 0, -h, h, 0, 0, 1),
                SKEncodedOrigin.LeftTop     => new SKMatrix(0, w, 0, h, 0, 0, 0, 0, 1),
                SKEncodedOrigin.RightTop    => new SKMatrix(0, -w, w, h, 0, 0, 0, 0, 1),
                SKEncodedOrigin.RightBottom => new SKMatrix(0, -w, w, -h, 0, h, 0, 0, 1),
                SKEncodedOrigin.LeftBottom  => new SKMatrix(0, w, 0, -h, 0, h, 0, 0, 1),
                _ => SKMatrix.CreateScale(w, h)
            };
            canvas.SetMatrix(matrix);
            using var src = SKImage.FromBitmap(original);
            canvas.DrawImage(src, new SKRect(0, 0, 1, 1), new SKSamplingOptions(SKCubicResampler.Mitchell));
            return image;
        }
        catch { image.Dispose(); throw; }
    }

    private static float[] EncodeInput(byte[] rgba)
    {
        int top = 1;
        for (int i = 0; i < Plane; i++)
            top = Math.Max(top, Math.Max(rgba[i*4], Math.Max(rgba[i*4+1], rgba[i*4+2])));
        var input = new float[3 * Plane];
        for (var i = 0; i < Plane; i++)
        {
            input[i] = (rgba[4*i] / (float)top - .485f) / .229f;
            input[i+Plane] = (rgba[4*i+1] / (float)top - .456f) / .224f;
            input[i+2*Plane] = (rgba[4*i+2] / (float)top - .406f) / .225f;
        }
        return input;
    }

    // Remove isolated residual specks without selecting only the largest subject.
    private static void NormalizeMask(float[] values)
    {
        if (values.Length != Plane) throw new InvalidDataException(global::IRSnap.InterfaceLanguage.Text("抠图模型输出尺寸无效。", "Invalid cutout model output dimensions."));
        float min = values.Min(), max = values.Max();
        if (!float.IsFinite(min + max) || max - min < .05f || max < .14f)
            throw new InvalidDataException(global::IRSnap.InterfaceLanguage.Text("没有找到清晰可分离的主体。", "No clear subject found."));
        for (var i = 0; i < Plane; i++)
            values[i] = Math.Clamp(((values[i] - min) / (max - min) - .025f) / .95f, 0, 1);
        var seen = new bool[Plane];
        var queue = new int[Plane];
        for (int i = 0; i < Plane; i++)
        {
            if (seen[i] || values[i] == 0) continue;
            seen[i] = true;
            queue[0] = i;
            int count = 1;
            float weight = 0;
            for (int head = 0; head < count; head++)
            {
                int index = queue[head], x = index % Side;
                weight += values[index];
                for (int dx = x == 0 ? 0 : -1; dx <= (x == Side-1 ? 0 : 1); dx++)
                for (int dy = -Side; dy <= Side; dy += Side)
                {
                    int next = index + dx + dy;
                    if ((uint)next >= Plane || seen[next] || values[next] == 0) continue;
                    seen[next] = true;
                    queue[count++] = next;
                }
            }
            if (weight < 36)
                for (int j = 0; j < count; j++) values[queue[j]] = 0;
        }
        if (values.Max() < .1f) throw new InvalidDataException(global::IRSnap.InterfaceLanguage.Text("没有找到清晰可分离的主体。", "No clear subject found."));
    }

    // Reconstruct only the uncertain edge band with color-aware upsampling.
    private static string BuildMask(int w, int h, byte[] rgba, byte[] small, float[] mask, CancellationToken token)
    {
        using var output = new SKBitmap(w, h, SKColorType.Rgba8888, SKAlphaType.Unpremul);
        var dst = output.GetPixelSpan();
        dst.Fill(255);
        for (int y = 0; y < h; y++)
        {
            token.ThrowIfCancellationRequested();
            float fy = Math.Clamp((y+.5f)*Side/h-.5f, 0, Side-1);
            int y0 = (int)fy;
            for (int x = 0; x < w; x++)
            {
                float fx = Math.Clamp((x+.5f)*Side/w-.5f, 0, Side-1);
                int x0 = (int)fx, src = (y*w + x)*4;
                int a = y0*Side + x0, b = Math.Min(a + Side, Plane - Side + x0);
                int dx = x0 < Side-1 ? 1 : 0;
                float t = fx - x0;
                float top = mask[a] + t * (mask[a+dx] - mask[a]);
                float bottom = mask[b] + t * (mask[b+dx] - mask[b]);
                float alpha = top + (fy - y0) * (bottom - top);
                if (alpha is > .001f and < .999f)
                {
                    float sum = 0, total = 0;
                    for (int iy = Math.Max(0, y0-1); iy <= Math.Min(Side-1, y0+2); iy++)
                    for (int ix = Math.Max(0, x0-1); ix <= Math.Min(Side-1, x0+2); ix++)
                    {
                        int pos = iy * Side + ix, p = pos*4;
                        int dr = small[p] - rgba[src], dg = small[p+1] - rgba[src+1], db = small[p+2] - rgba[src+2];
                        float color = 1 + (dr*dr + dg*dg + db*db) / 1750f;
                        float spatial = 1 + (fx-ix)*(fx-ix) + (fy-iy)*(fy-iy);
                        float k = 1 / (color * spatial * spatial);
                        sum += mask[pos] * k;
                        total += k;
                    }
                    alpha = .24f*alpha + .76f*sum/total;
                    alpha = Math.Clamp((alpha-.035f)/.93f, 0, 1);
                }
                dst[src+3] = (byte)MathF.Round(alpha*255f);
            }
        }
        output.NotifyPixelsChanged();
        using var png = output.Encode(SKEncodedImageFormat.Png, 100);
        if (png == null || png.Size > 1_500_000) throw new InvalidDataException(global::IRSnap.InterfaceLanguage.Text("蒙版尺寸超出可保存范围。", "Mask exceeds size limits."));
        return "data:image/png;base64," + Convert.ToBase64String(png.AsSpan());
    }
}

