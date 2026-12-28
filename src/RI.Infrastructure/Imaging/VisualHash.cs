using System.IO;
using System.Numerics;
using SkiaSharp;

namespace RI.Infrastructure.Imaging;

public readonly record struct VisualHash(ulong P, ulong D, ulong CropP, ulong CropD, int Tone)
{
    private static readonly double[] Cos = Enumerable.Range(0, 256)
        .Select(i => Math.Cos(Math.PI / 64 * (2 * (i % 32) + 1) * (i / 32))).ToArray();

    // Decode JPEG at the nearest native scale. Cap non-scalable inputs before allocation.
    public static VisualHash Read(string path)
    {
        using var stream = new FileStream(path, FileMode.Open, FileAccess.Read, FileShare.ReadWrite | FileShare.Delete, 65536, FileOptions.SequentialScan);
        using var codec = SKCodec.Create(stream) ?? throw new InvalidDataException();
        var size = codec.GetScaledDimensions(Math.Min(1f, 64f / Math.Min(codec.Info.Width, codec.Info.Height)));
        if (size.Width <= 0 || size.Height <= 0 || (long)size.Width * size.Height > 64_000_000)
            throw new InvalidDataException();
        using var pixels = new SKBitmap(size.Width, size.Height, SKColorType.Bgra8888, SKAlphaType.Premul);
        if (codec.GetPixels(pixels.Info, pixels.GetPixels()) != SKCodecResult.Success)
            throw new InvalidDataException();
        using var small = pixels.Resize(new SKImageInfo(64, 64), new SKSamplingOptions(SKFilterMode.Linear))
            ?? throw new InvalidDataException();
        Span<int> gray = stackalloc int[4096];
        var bytes = small.GetPixelSpan();
        int r = 0, g = 0, b = 0;
        for (int i = 0; i < gray.Length; i++)
        {
            int offset = i * 4;
            b += bytes[offset]; g += bytes[offset+1]; r += bytes[offset+2];
            gray[i] = (29 * bytes[offset] + 150 * bytes[offset+1] + 77 * bytes[offset+2]) >> 8;
        }
        var full = Compute(gray, 0);
        var crop = Compute(gray, 6);
        return new(full.P, full.D, crop.P, crop.D, ((r >> 12) << 16) | ((g >> 12) << 8) | (b >> 12));
    }

    private static (ulong P, ulong D) Compute(ReadOnlySpan<int> gray, int inset)
    {
        Span<double> row = stackalloc double[256];
        Span<double> low = stackalloc double[64];
        Span<int> map = stackalloc int[32];
        for (int i = 0; i < 32; i++) map[i] = inset + i * (64 - 2 * inset) / 32;
        for (int y = 0; y < 32; y++)
        for (int u = 0; u < 8; u++)
        {
            double sum = 0;
            int start = map[y] * 64;
            for (int x = 0; x < 32; x++)
            {
                int j = start + map[x];
                sum += (gray[j] + gray[j+1] + gray[j+64] + gray[j+65]) * Cos[u*32+x];
            }
            row[y*8+u] = sum;
        }
        for (int v = 0; v < 8; v++)
        for (int u = 0; u < 8; u++)
        {
            double sum = 0;
            for (int y = 0; y < 32; y++) sum += row[y*8+u] * Cos[v*32+y];
            low[v*8+u] = Math.Round(sum, 4);
        }
        Span<double> sorted = stackalloc double[63];
        low[1..].CopyTo(sorted);
        sorted.Sort();
        ulong p = 0, d = 0;
        for (int i = 0; i < 64; i++)
        {
            if (low[i] > sorted[31]) p |= 1UL << i;
            int y = inset + (i/8*2+1)*(64-2*inset)/16;
            int x = inset + (i%8*2+1)*(64-2*inset)/18;
            if (gray[y*64+x] > gray[y*64+x+(64-2*inset)/9]) d |= 1UL << i;
        }
        return (p, d);
    }

    public int Distance(in VisualHash other) =>
        BitOperations.PopCount(P ^ other.P) + BitOperations.PopCount(D ^ other.D);

    public int Score(in VisualHash other, bool crops)
    {
        int distance = Distance(other);
        if (crops)
        {
            distance = Math.Min(distance, 4 + Math.Min(
                BitOperations.PopCount(P ^ other.CropP) + BitOperations.PopCount(D ^ other.CropD),
                BitOperations.PopCount(CropP ^ other.P) + BitOperations.PopCount(CropD ^ other.D)));
        }
        int tint = 0;
        for (int shift = 0; shift <= 16; shift += 8)
            tint += Math.Abs(((Tone >> shift) & 255) - ((other.Tone >> shift) & 255));
        return Math.Max(0, 100 - (distance * 100 + 64) / 128 - tint / 18);
    }
}
