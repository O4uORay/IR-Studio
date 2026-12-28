using System.Windows;
using System.Windows.Media;
using static System.Math;
using MediaBrush = System.Windows.Media.Brush;
using MediaPen = System.Windows.Media.Pen;
using MediaColor = System.Windows.Media.Color;
namespace RI.DesktopHost;

// Film of diffuse light on a stationary pair of original cubic edges.
// u runs parallel to the diagonal. d measures the signed offset from the glass.
internal sealed class SplashGlass
{
    private readonly record struct Light(double Soft, double Reflection, double Front, double Fade);
    static double Sq(double x) => x * x;
    static double Bell(double x) => 1 / Sq(1 + x * x);
    static double Smooth(double x) { x = Clamp(x, 0, 1); return x * x * (3 - 2 * x); }
    static byte Code(double v) => (byte)Clamp(v + .5, 0, 255);
    static double Height(double u)
    {
        double lo = 0, hi = 1;
        for (int i = 0; i < 20; i++)
        {
            var s = (lo + hi) * .5;
            var c = 1 - s;
            var x = -30 * c * c * c + 3 * 103 * c * c * s + 3 * 56 * c * s * s + 230 * s * s * s;
            var y = 198 * c * c * c + 3 * 163 * c * c * s + 3 * 51 * c * s * s - 24 * s * s * s;
            if (x - y < u) lo = s; else hi = s;
        }
        var z = (lo + hi) * .5;
        var v = 1 - z;
        return .5 * (168 * v * v * v + 3 * 266 * v * v * z + 3 * 107 * v * z * z + 206 * z * z * z);
    }
    // The fixed 520 x 320 surface projects onto [-320, 520] along x - y.
    // Keep a two-sample guard band and reflect the index for the opposite rim.
    const int Origin = 322, Samples = 846, ReflectionIndex = 2 * Origin + (520 - 320);
    static readonly double[] height = Enumerable.Range(-Origin, Samples).Select(i => Height(i)).ToArray();
    private readonly Light[] left = new Light[Samples], right = new Light[Samples];
    private static Light Sample(int side, double u, double t)
    {
        // A broad wash arrives, travels along the curved bevel and exits.
        // The narrow reflection is a nonlinear response to that same wash.
        double period = side == 0 ? 3.87 : 3.47;
        double center = side == 0 ? 2.36 : .94;
        double pointer = t - center;
        double a = pointer - period * Floor(pointer / period + .5);
        double speed = side == 0 ? 248 : 256;
        double position = speed * a - 13 * Sin(3.15 * a + side * .4);
        double front = u - position;
        double sweep = Bell(front / (front > 0 ? 127 : 164));
        double response = Bell((front - 3) / (front > 0 ? 65 : 90));
        double gate = Smooth((period * .5 - Abs(a)) / .43);
        double local = .5 + .5 * Cos(.018 * u - 1.8 * t + side * 1.4);
        double soft = .16 * local + .84 * sweep * gate;
        double spec = response * gate * (.77 + .23 * local) * Smooth(soft * 1.6);
        return new(soft, spec, front, gate);
    }
    static void Illuminate(Light s, double d, int side, ref double r, ref double g, ref double b)
    {
        // Only the rim is sharp; the light on either side is diffused into the film.
        var bend = s.Front + d * .69 + 23 * Sin(d * .035);
        double spread = Bell(bend / 153) * s.Fade * Bell(d / 129);
        double frost = (.014 + .15 * s.Soft + .09 * s.Reflection) * Bell((d - 1) / 19);
        double core = .22 * s.Reflection * Bell(d / 4.0);
        double glow = (side == 0 ? .21 : .33) * spread;
        double ink = (.022 + .034 * s.Soft) * Bell((d - 12) / 14);
        if (side == 0)
        {
            // Cold indirect light just inside the warm edge makes the
            // pearl glint legible without widening the stroke.
            double lift = Bell((d - 5.5) / 12) * s.Soft;
            ink += .125 * lift + .095 * Bell((d + 9) / 33) * s.Reflection;
            b += (249 - b) * lift * .45;
        }
        r += (side == 0 ? 255 - r : 210 - r) * glow + (255 - r) * (frost + core) + (85 - r) * ink;
        g += (side == 0 ? 246 - g : 255 - g) * glow + (255 - g) * (frost + core) + (75 - g) * ink;
        b += (side == 0 ? 232 - b : 255 - b) * glow + (255 - b) * (frost + core) + (215 - b) * ink;
    }
    internal void Render(int w, int h, byte[] frame, double t)
    {
        for (int n = 0; n < left.Length; n++)
        {
            left[n] = Sample(0, n - Origin, t);
            right[n] = Sample(1, n - Origin, t);
        }
        for (int j = 0; j < h; j++)
        {
            double y = (j + .5) / h, py = y * 320;
            double e = Sin(4.68 * y + 1.78 * t + .2), f = Cos(5.43 * y - 2.19 * t + 1.42);
            double shift = .067 + .032 * Sin(5.2 * y - 1.34 * t);
            for (int i = 0; i < w; i++)
            {
                double x = (i + .5) / w, px = x * 520;
                // Colour boundaries bend on a much longer wavelength than the rim.
                double a = Sin(5.27 * x + 2.92 * y - 2.06 * t + .61 * f);
                double b = Cos(4.55 * x + 4.44 * y + 2.33 * t + .72 * a);
                double c = Sin(8.34 * x - 3.48 * y + 1.61 * t - .57 * b);
                double u = x + .081 * e + .074 * b + .058 * c;
                double v = y + .123 * a + .078 * c + .065 * b;
                double U = Smooth((u + shift) / 1.09);
                double V = Smooth((v + .078) / 1.125);
                double C = Smooth((u + .165 * v - .084) / 1.11);
                double P = Smooth((v + .34 * u - .165) / 1.018);
                double red = (253 - 78 * U) * (1 - V) + (248 - 149 * C) * V;
                double green = (239 - 2 * U) * (1 - P) + (190 - 84 * C) * P;
                double blue = (210 + 25 * U) * (1 - V) + (239 - 8 * C) * V;
                // Soft transmissions run through the entire card, with no
                // circular spotlight below the logo or star-shaped decoration.
                double veil = .24 * Bell((v + .34 * u - .62 + .108 * a) / .34);
                double reflection = .18 * Bell((u - .44 + .13 * b - .08 * e) / .32);
                red += (223 - red) * veil + (252 - red) * reflection;
                green += (249 - green) * veil + (226 - green) * reflection;
                blue += (255 - blue) * (veil + reflection);
                int l = (int)Round(px - py) + Origin, ri = ReflectionIndex - l;
                double diag = .5 * (px + py);
                if (!dark && decor && diag < 320) Illuminate(left[l], diag - height[l], 0, ref red, ref green, ref blue);
                if (!dark && decor && diag > 100) Illuminate(right[ri], 420 - diag - height[ri], 1, ref red, ref green, ref blue);
                // Preserve the same travelling light in night mode. Work in
                // the original night palette, keeping contrast below the pale mark.
                if (dark)
                {
                    double pearl = Smooth((red + green + blue - 605) / 145);
                    red = (37 - 16 * U) * (1 - V) + (67 - 26 * C) * V + 18 * pearl;
                    green = (35 + 17 * U) * (1 - P) + (44 + 2 * C) * P + 16 * pearl;
                    blue = (51 + 28 * U) * (1 - V) + (73 + 30 * C) * V + 21 * pearl;
                    red += 12 * reflection + 7 * veil;
                    green += 11 * veil;
                    blue += 23 * (veil + reflection);
                    if (decor)
                    {
                        var side = diag < 210 ? left[l] : right[ri];
                        var d = diag < 210 ? diag - height[l] : 420 - diag - height[ri];
                        var light = (.8 * side.Soft + .2 * side.Reflection) * Bell(d / 24) + .44 * side.Reflection * Bell(d / 5);
                        red += 21 * light; green += 28 * light; blue += 40 * light;
                    }
                }
                int offset = 4 * (j * w + i);
                frame[offset] = Code(blue);
                frame[offset + 1] = Code(green);
                frame[offset + 2] = Code(red);
                frame[offset + 3] = 255;
            }
        }
    }

    const int N = 48;
    readonly List<(int Side, int Layer, LinearGradientBrush Brush)> brushes = new();
    readonly bool dark, decor;
    internal SplashGlass(bool dark, bool decor) { this.dark = dark; this.decor = decor; }

    static Geometry Fixed(string path)
    {
        var g = Geometry.Parse(path);
        g.Freeze();
        return g;
    }
    static readonly Geometry Edge = Fixed("M -30 198 C 103 163, 56 51, 230 -24");
    static readonly Geometry Echo = Fixed("M -30 206 C 105 174, 62 60, 241 -24");
    static readonly Geometry Lip = Fixed("M -30 198 C 103 163, 56 51, 230 -24 L 241 -24 C 62 60, 105 174, -30 206 Z");
    MediaBrush Along(int side, int layer)
    {
        var brush = new LinearGradientBrush
        {
            MappingMode = BrushMappingMode.Absolute,
            StartPoint = new System.Windows.Point(-39, 231),
            EndPoint = new System.Windows.Point(231, -39)
        };
        for (int i = 0; i <= N; i++) brush.GradientStops.Add(new GradientStop(MediaColor.FromArgb(0, 255, 255, 255), i / (double)N));
        brushes.Add((side, layer, brush));
        return brush;
    }

    // The cubic paths and pen widths never move. Only light on those paths changes.
    internal void Draw(DrawingContext dc)
    {
        if (!decor) return;
        for (int side = 0; side < 2; side++)
        {
            dc.PushTransform(new RotateTransform(180 * side, 260, 160));
            dc.DrawGeometry(Along(side, 2), null, Lip);
            dc.DrawGeometry(null, new MediaPen(Along(side, 3), 3.0), Edge);
            dc.DrawGeometry(null, new MediaPen(Along(side, 1), .60), Echo);
            dc.DrawGeometry(null, new MediaPen(Along(side, 0), .86), Edge);
            dc.Pop();
        }
    }

    internal void Advance(double t)
    {
        foreach (var (side, layer, brush) in brushes)
        {
            for (int i = 0; i <= N; i++)
            {
                double u = -270 + i * (540d / N);
                // The trailing edge picks up the same reflection a few pixels later.
                var ray = Sample(side, u - (layer == 1 ? 18 : 0), t);
                var lum = ray.Reflection;
                var alpha = layer switch
                {
                    0 => .082 + .140 * ray.Soft + .769 * lum,
                    1 => .037 + .082 * ray.Soft + .39 * lum,
                    2 => .008 + .021 * ray.Soft + .069 * lum,
                    _ => .058 * lum
                };
                if (side == 0) alpha = Min(1, alpha * 1.17);
                if (dark) alpha *= .53;
                var opacity = (byte)Round(alpha * 255);
                var stop = brush.GradientStops[i];
                if (stop.Color.A == opacity) continue;
                stop.Color = MediaColor.FromArgb(opacity,
                    (byte)(layer == 1 ? 228 : 255), (byte)(layer == 1 ? 245 : 255), 255);
            }
        }
    }
}
