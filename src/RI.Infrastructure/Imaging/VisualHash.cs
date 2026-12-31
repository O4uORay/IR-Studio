using System.IO;
using System.Numerics;
using SkiaSharp;

namespace RI.Infrastructure.Imaging;

public readonly record struct VisualHash(ulong P, ulong D, ulong CropP, ulong CropD, int Tone, byte[]? Spatial = null)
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
        // Downscale large non-scalable sources in powers of two. A single
        // bilinear pass from a poster to 64 px would ignore most pixels, so
        // mixed original/thumbnail scans could disagree on the same artwork.
        var linear = new SKSamplingOptions(SKFilterMode.Linear);
        using var filtered = Math.Max(size.Width,size.Height)>256
            ? pixels.Resize(new SKImageInfo(256,256), linear) : null;
        using var half = Math.Max(size.Width,size.Height)>192
            ? (filtered??pixels).Resize(new SKImageInfo(128,128), linear) : null;
        using var small = (half??filtered??pixels).Resize(new SKImageInfo(64,64),linear)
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
        var spatial = new byte[2 * GridBytes];
        Sample(bytes,gray,0,spatial.AsSpan(0,GridBytes));
        Sample(bytes,gray,6,spatial.AsSpan(GridBytes));
        return new(full.P, full.D, crop.P, crop.D, ((r >> 12) << 16) | ((g >> 12) << 8) | (b >> 12), spatial);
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
        // Compare adjacent 9x8 cell means rather than individual point samples.
        // Very small gradients flip sign with JPEG quantization.
        int span=64-inset*2;
        for(int rowIndex=0;rowIndex<8;rowIndex++)
        {
            int previous=0;
            int top=inset+rowIndex*span/8, bottom=inset+(rowIndex+1)*span/8;
            for(int col=0;col<9;col++)
            {
                int start=inset+col*span/9, stop=inset+(col+1)*span/9;
                int sum=0;
                for(int y=top;y<bottom;y++)
                    for(int x=start;x<stop;x++)sum+=gray[y*64+x];
                int mean=sum/((bottom-top)*(stop-start));
                if(col>0)
                {
                    int bit=rowIndex*8+col-1;
                    if(low[bit]>sorted[31])p|=1UL<<bit;
                    if(previous>mean+2)d|=1UL<<bit;
                }
                previous=mean;
            }
        }
        return (p, d);
    }

    public int Distance(in VisualHash other) =>
        BitOperations.PopCount(P ^ other.P) + BitOperations.PopCount(D ^ other.D);

    // Each cell stores mean BGR plus luminance deviation. The central grid
    // allows a crop comparison to use corresponding regions, not the full frame.
    private const int GridBytes = 8 * 8 * 4;
    private static void Sample(ReadOnlySpan<byte> pixels, ReadOnlySpan<int> gray, int inset, Span<byte> grid)
    {
        var span = 64 - 2 * inset;
        for (int row=0;row<8;row++)
        for (int col=0;col<8;col++)
        {
            int b=0,g=0,r=0,sum=0,squares=0,count=0;
            for (int y=inset+row*span/8;y<inset+(row+1)*span/8;y++)
            for (int x=inset+col*span/8;x<inset+(col+1)*span/8;x++)
            {
                int i=y*64+x;
                b+=pixels[i*4];g+=pixels[i*4+1];r+=pixels[i*4+2];
                sum+=gray[i];squares+=gray[i]*gray[i];count++;
            }
            int j=(row*8+col)*4;
            grid[j]=(byte)(b/count);grid[j+1]=(byte)(g/count);grid[j+2]=(byte)(r/count);
            var mean=(double)sum/count;
            grid[j+3]=(byte)Math.Sqrt(Math.Max(0,(double)squares/count-mean*mean));
        }
    }

    // Flat fields have unstable perceptual hashes even if every bit agrees.
    // Require a useful amount of foreground detail before proposing a visual
    // match. Byte-identical files are classified separately and always survive.
    public bool HasDetail()
    {
        if (Spatial is not { Length: 2*GridBytes }) return false;
        int textured=0,midtones=0;
        for(int i=0;i<GridBytes;i+=4)
        {
            if(Spatial[i+3]>=7) textured++;
            int light=(Spatial[i]*29+Spatial[i+1]*150+Spatial[i+2]*77)>>8;
            if(light is >19 and <236) midtones++;
        }
        return textured>=6 && (midtones>=8 || textured>=16);
    }

    public int Score(in VisualHash other, bool crops)
    {
        if (!HasDetail() || !other.HasDetail()) return 0;
        int distance=Distance(other), first=0, second=0;
        if (crops)
        {
            int left=4+BitOperations.PopCount(CropP^other.P)+BitOperations.PopCount(CropD^other.D);
            int right=4+BitOperations.PopCount(P^other.CropP)+BitOperations.PopCount(D^other.CropD);
            if (Math.Min(left,right)<distance)
            {
                distance=Math.Min(left,right);
                if (left<=right) first=GridBytes; else second=GridBytes;
            }
        }
        var a=Spatial!;
        var b=other.Spatial!;
        int sum=0,peak=0,texture=0;
        for(int i=0;i<GridBytes;i+=4)
        {
            int x=i+first,y=i+second;
            int blue=Math.Abs(a[x]-b[y]),green=Math.Abs(a[x+1]-b[y+1]),red=Math.Abs(a[x+2]-b[y+2]);
            int channel=Math.Max(blue,Math.Max(green,red));
            sum+=channel;
            peak=Math.Max(peak,channel);
            texture+=Math.Abs(a[x+3]-b[y+3]);
        }
        // A large localized colour change must not be diluted by 63 matching
        // background tiles. Minor JPEG/resize noise incurs no extra penalty.
        int colour=Math.Max(0,sum/64-3)/2+Math.Max(0,peak-18)/5;
        int structure=Math.Max(0,texture/64-3)/2;
        return Math.Max(0,99-(distance*100+64)/128-colour-structure);
    }
}
