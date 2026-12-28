using System.Windows;
using System.Windows.Controls;
using System.Windows.Media;
using Brush = System.Windows.Media.Brush;
using Color = System.Windows.Media.Color;
using Pen = System.Windows.Media.Pen;
using Point = System.Windows.Point;
using Shape = System.Windows.Shapes.Path;

namespace RI.DesktopHost;

/// <summary>One retained illustration, plus a few movable details on the existing splash clock.</summary>
internal sealed class SplashScene
{
    internal readonly record struct Palette(Color TL, Color TR, Color BL, Color BR, Color Ink, Color Accent);
    internal Palette Colors { get; }
    internal DrawingImage Artwork { get; }
    private readonly Canvas _details;
    private readonly List<(Shape Shape, TranslateTransform Shift, RotateTransform Turn, double X, double Y)> _moving = [];
    private readonly string _skin;
    internal SplashGlass? Glass { get; }

    private static Color Rgb(uint value) => Color.FromRgb((byte)(value >> 16), (byte)(value >> 8), (byte)value);
    private static Palette Paint(uint tl, uint tr, uint bl, uint br, uint ink, uint accent) =>
        new(Rgb(tl), Rgb(tr), Rgb(bl), Rgb(br), Rgb(ink), Rgb(accent));

    internal static Palette For(string skin, bool dark) => (skin, dark) switch
    {
        ("hearth", _) => Paint(0x132F24, 0x081913, 0x0D201C, 0x41281F, 0xFFE5B3, 0xF3B362),
        ("obsidian", _) => Paint(0x092333, 0x070C16, 0x08101D, 0x291944, 0xC6FBFF, 0x3CE5F7),
        ("sakura", false) => Paint(0xFCD8E1, 0xFFF9F1, 0xFFFCF6, 0xEFCAD9, 0x63293E, 0xA43B62),
        ("sakura", true) => Paint(0x502740, 0x1D1B35, 0x211D37, 0x4F284B, 0xFFE0E9, 0xFF9CB7),
        ("classic", false) => Paint(0xFFFDF8, 0xF7F5EE, 0xECEBE9, 0xF2E9D7, 0x27292F, 0x996117),
        ("classic", true) => Paint(0x24252A, 0x16181D, 0x14161A, 0x2B2724, 0xF7F2E9, 0xE7AD59),
        (_, true) => Paint(0x252333, 0x15343F, 0x432C49, 0x292E67, 0xEEF2FF, 0xAFB7FF),
        _ => Paint(0xFEF5E6, 0xBBE7E1, 0xF1CBF3, 0x7B82EA, 0x161D36, 0x5055B7)
    };

    internal SplashScene(string skin, bool dark, bool decorOff, Canvas details, bool flow = false)
    {
        _skin = skin;
        _details = details;
        _details.Children.Clear();
        Colors = For(skin, dark);
        if (skin == "mellow") Glass = new SplashGlass(dark, !decorOff);
        var frame = new DrawingGroup { ClipGeometry = new RectangleGeometry(new Rect(0, 0, 520, 320)) };
        using (var dc = frame.Open())
        {
            dc.DrawRectangle(System.Windows.Media.Brushes.Transparent, null, new Rect(0, 0, 520, 320));
            if (!decorOff)
            {
                switch (skin)
                {
                    case "hearth": Cedar(dc); break;
                    case "obsidian": Scope(dc); break;
                    case "sakura": Cherry(dc, dark); break;
                    case "classic": Studio(dc); break;
                    default: Glass?.Draw(dc); break;
                }
            }
        }
        Artwork = new DrawingImage(frame);
        Advance(0);
        if (Glass == null || !flow || decorOff) Artwork.Freeze();
    }

    private static SolidColorBrush Wash(Color c, double alpha) => new(c) { Opacity = alpha };
    private static Pen Line(Color c, double alpha, double width = 1) => new(Wash(c, alpha), width);
    private static void Light(DrawingContext dc, Color color, double alpha, double x, double y, double rx, double ry)
    {
        var bloom = new RadialGradientBrush(color, Color.FromArgb(0, color.R, color.G, color.B)) { Opacity = alpha };
        dc.DrawEllipse(bloom, null, new Point(x, y), rx, ry);
    }

    private void Detail(Geometry glyph, Brush fill, double x, double y)
    {
        var shift = new TranslateTransform();
        var turn = new RotateTransform();
        var transforms = new TransformGroup { Children = { turn, shift } };
        var item = new Shape { Data = glyph, Fill = fill, RenderTransform = transforms };
        _moving.Add((item, shift, turn, x, y));
        _details.Children.Add(item);
    }

    // Gilt corner cuts, cedar tips and lifting sparks above a low pool of amber light.
    private void Cedar(DrawingContext dc)
    {
        var brass = Colors.Accent;
        Light(dc, Rgb(0xD35D24), .52, 270, 350, 225, 145);
        Light(dc, Rgb(0xFFC971), .4, 258, 330, 112, 51);
        var trim = Line(brass, .34, .8);
        var bracket = Geometry.Parse("M 14 62 L 14 29 29 14 88 14 M 23 35 L 35 23 53 23");
        var needle = Geometry.Parse("M 0 0 Q 6 -16 22 -26 Q 10 -8 0 0 M 1 0 Q 11 5 25 18 Q 5 12 1 0");
        for (int i = 0; i < 4; i++)
        {
            dc.PushTransform(new ScaleTransform(i % 2 == 0 ? 1 : -1, i < 2 ? 1 : -1, 260, 160));
            dc.DrawGeometry(null, Line(brass, .78, 1.2), bracket);
            dc.DrawEllipse(Wash(brass, .85), null, new Point(26, 26), 2.2, 2.2);
            dc.Pop();
        }
        dc.DrawRoundedRectangle(null, trim, new Rect(14, 14, 492, 292), 15, 15);
        for (int side = 0; side < 2; side++)
        {
            dc.PushTransform(new ScaleTransform(side == 0 ? 1 : -1, 1, 260, 160));
            dc.PushTransform(new RotateTransform(-31, 0, 256));
            dc.DrawLine(trim, new Point(0, 256), new Point(129, 256));
            for (int i = 0; i < 21; i++)
            {
                double size = 1.12 - i * .032;
                dc.PushTransform(new TranslateTransform(4 + i * 5.5, 256));
                dc.PushTransform(new ScaleTransform(size, size));
                dc.DrawGeometry(Wash(Rgb(i % 3 == 0 ? 0x7FA787u : 0x4B826Eu), .63), null, needle);
                dc.Pop();
                dc.Pop();
            }
            dc.Pop();
            dc.Pop();
        }
        for (int i = 0; i < 18; i++)
        {
            double r = i % 3 == 0 ? 1.8 : 1.1;
            Detail(new EllipseGeometry(new Point(), r, r), Wash(brass, .94), 95 + (i * 97) % 330, (i * 103) % 153);
        }
    }

    private void Scope(DrawingContext dc)
    {
        var laser = Colors.Accent;
        var violet = Rgb(0xA47AFF);
        var grid = Line(laser, .08, .7);
        for (int x = 0; x < 520; x += 20) dc.DrawLine(grid, new Point(x, 0), new Point(x, 320));
        for (int y = 0; y < 320; y += 20) dc.DrawLine(grid, new Point(0, y), new Point(520, y));
        var guide = Geometry.Parse("M 20 124 V 43 L 43 20 H 153 L 161 28 H 213 M 36 153 V 167 M 29 160 H 43 M 20 107 H 26 M 20 88 H 26");
        var notch = Geometry.Parse("M 39 40 H 81 L 76 44 H 35 Z M 87 40 H 95 L 90 44 H 82 Z");
        for (int i = 0; i < 4; i++)
        {
            var c = i is 0 or 3 ? laser : violet;
            dc.PushTransform(new ScaleTransform(i % 2 == 0 ? 1 : -1, i < 2 ? 1 : -1, 260, 160));
            dc.DrawGeometry(null, Line(c, .60), guide);
            dc.DrawGeometry(Wash(c, .9), null, notch);
            dc.Pop();
        }
        Light(dc, laser, .13, 260, 150, 142, 123);
        var sweep = new LinearGradientBrush(Color.FromArgb(0, 60, 229, 247), laser, 90);
        Detail(new RectangleGeometry(new Rect(0, 0, 452, 1.5)), sweep, 34, 0);
        Detail(new RectangleGeometry(new Rect(0, 0, 4, 3)), Wash(laser, .8), 34, 0);
        Detail(new RectangleGeometry(new Rect(0, 0, 4, 3)), Wash(laser, .8), 482, 0);
    }

    private void Cherry(DrawingContext dc, bool dark)
    {
        var gold = Rgb(0xDAA15C);
        var rose = dark ? Rgb(0xFF95B6) : Rgb(0xE46F97);
        var paper = dark ? Rgb(0xFFD3E2) : Rgb(0xFFFBF5);
        var stem = Geometry.Parse("M -4 156 Q 28 109 52 94 Q 100 68 135 0 L 127 0 Q 108 46 53 85 Q 66 63 63 22 Q 56 74 37 92 L -4 129 Z M 73 76 Q 105 74 163 45 Q 115 74 73 80");
        var petal = Geometry.Parse("M 0 1 C -3 -1 -8 -7 -3 -13 L 0 -10 L 3 -13 C 8 -8 4 -2 0 1 Z");
        for (int side = 0; side < 2; side++)
        {
            dc.PushTransform(new RotateTransform(180 * side, 260, 160));
            dc.DrawEllipse(null, Line(gold, .56, .7), new Point(-14, 3), 204, 165);
            dc.DrawEllipse(null, Line(gold, .42, .7), new Point(-14, 3), 210, 169);
            dc.DrawGeometry(Wash(dark ? Rgb(0xB177A2) : Rgb(0x996264), .42), null, stem);
            foreach (var (x, y, size) in new[] { (50, 92, 1.6), (94, 54, 1.35), (117, 63, .85), (64, 44, .84), (30, 111, .7), (127, 16, 1.05) })
            {
                dc.PushTransform(new TranslateTransform(x, y));
                dc.PushTransform(new ScaleTransform(size, size));
                var silk = new LinearGradientBrush(paper, rose, 90) { Opacity = .86 };
                for (int i = 0; i < 5; i++)
                {
                    dc.PushTransform(new RotateTransform(i * 72 + y));
                    dc.DrawGeometry(silk, Line(rose, .48, .55), petal);
                    dc.Pop();
                }
                dc.DrawEllipse(Wash(gold, .94), null, new Point(), 2.1, 2.1);
                dc.Pop();
                dc.Pop();
            }
            dc.Pop();
        }
        foreach (var (x, y) in new[] { (102, 178), (141, 81), (79, 284), (190, 247), (353, 47), (401, 139), (474, 74), (329, 269) })
            Detail(petal, Wash(rose, .65), x, y);
    }

    private void Studio(DrawingContext dc)
    {
        // Fine concentric record grooves and contrasting index marks, like a turntable dial.
        for (int side = 0; side < 2; side++)
        {
            dc.PushTransform(new RotateTransform(side * 180, 260, 160));
            var center = new Point(-52, 160);
            for (int r = 106; r < 209; r += 5)
                dc.DrawEllipse(null, Line(Colors.Ink, r % 3 == 0 ? .12 : .065, .75), center, r, r);
            dc.DrawEllipse(null, Line(Colors.Accent, .8, 1.2), center, 169, 169);
            var dial = Line(Colors.Accent, .7, .9);
            for (int i = -17; i <= 17; i++)
            {
                dc.PushTransform(new RotateTransform(i * 3, center.X, center.Y));
                dc.DrawLine(dial, new Point(118, 160), new Point(i % 4 == 0 ? 127 : 122, 160));
                dc.Pop();
            }
            dc.Pop();
            Detail(new EllipseGeometry(new Point(), 3.5, 3.5), Wash(Colors.Accent, .92), center.X, center.Y);
        }
    }

    internal void Advance(double seconds)
    {
        if (Glass != null)
        {
            if (!Artwork.IsFrozen) Glass.Advance(seconds);
            return;
        }
        for (int i = 0; i < _moving.Count; i++)
        {
            var (shape, shift, turn, x, y) = _moving[i];
            double t = seconds + i;
            switch (_skin)
            {
                case "hearth":
                    double height = (y + 37 * seconds) % 153;
                    shift.X = x + 7 * Math.Sin(t * 2.2);
                    shift.Y = 311 - height * .67;
                    shape.Opacity = .94 * Math.Sin(Math.PI * height / 153);
                    break;
                case "obsidian":
                    shift.X = x;
                    shift.Y = 48 + ((seconds * 92 + 31) % 224);
                    shape.Opacity = (i == 0 ? .35 : .93) * Math.Sin((shift.Y - 48) / 224 * Math.PI);
                    break;
                case "sakura":
                    shift.X = x + 8 * Math.Sin(t * .88);
                    shift.Y = (y + seconds * 22) % 340 - 10;
                    turn.Angle = 47 * t + 28 * Math.Sin(t);
                    break;
                case "classic":
                    double angle = .66 * Math.Sin(.78 * seconds + .4);
                    shift.X = x + 169 * Math.Cos(angle);
                    shift.Y = y + 169 * Math.Sin(angle);
                    if (i == 1) { shift.X = 520 - shift.X; shift.Y = 320 - shift.Y; }
                    break;
                default:
                    shift.X = x + 4 * Math.Sin(t);
                    shift.Y = y + 7 * Math.Cos(t);
                    shape.Opacity = .66 + .26 * Math.Sin(t * 2);
                    break;
            }
        }
    }
}
