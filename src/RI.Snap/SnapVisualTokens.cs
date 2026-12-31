using System.Drawing.Drawing2D;
using Microsoft.Win32;

namespace IRSnap;

/// <summary>
/// IR Studio DESIGN-04 统一轻量原生视觉令牌（浅色和纸云白 / 深色纯净炭墨 / 高 DPI 缩放）
/// 与主程序 Mellow 柔光与经典双色语言同源，零 WebView2 依赖。
/// </summary>
internal sealed record SnapPalette(
    bool Dark,
    Color Surface,
    Color SurfaceElevated,
    Color SurfaceSubtle,
    Color Border,
    Color BorderSubtle,
    Color Separator,
    Color InkPrimary,
    Color InkSecondary,
    Color InkMuted,
    Color HoverBg,
    Color ActiveBg,
    Color ActiveInk,
    Color Accent,
    Color AccentHover,
    Color AccentInk,
    Color DangerInk,
    Color DangerHoverBg,
    Color SelectionOuter,
    Color SelectionInner,
    Color HandleFill,
    Color HandleStroke,
    Color MaskDim,
    Color TooltipBg,
    Color TooltipBorder,
    Color TooltipInk,
    Color ShadowBase
);

internal static class SnapVisualTokens
{
    private static bool? _themeOverride;

    internal static bool IsDark
    {
        get
        {
            if (_themeOverride.HasValue) return _themeOverride.Value;
            try
            {
                return Registry.GetValue(
                    @"HKEY_CURRENT_USER\Software\Microsoft\Windows\CurrentVersion\Themes\Personalize",
                    "AppsUseLightTheme", 1) is 0;
            }
            catch { return false; }
        }
        set => _themeOverride = value;
    }

    // An older Studio passes an empty attach path. Leave the current tone alone.
    internal static void ApplyStudioTheme(string? mode)
    {
        if (mode is "light" or "dark") IsDark = mode == "dark";
    }

    internal static void ResetThemeToSystem() => _themeOverride = null;

    internal static readonly SnapPalette Light = new(
        Dark: false,
        Surface: Color.FromArgb(248, 250, 251, 254),
        SurfaceElevated: Color.FromArgb(252, 255, 255, 255),
        SurfaceSubtle: Color.FromArgb(255, 241, 244, 250),
        Border: Color.FromArgb(46, 28, 38, 60),
        BorderSubtle: Color.FromArgb(24, 28, 38, 60),
        Separator: Color.FromArgb(30, 28, 38, 60),
        InkPrimary: Color.FromArgb(255, 28, 35, 51),
        InkSecondary: Color.FromArgb(255, 86, 97, 120),
        InkMuted: Color.FromArgb(255, 132, 143, 166),
        HoverBg: Color.FromArgb(22, 30, 42, 68),
        ActiveBg: Color.FromArgb(32, 86, 102, 238),
        ActiveInk: Color.FromArgb(255, 76, 92, 228),
        Accent: Color.FromArgb(255, 84, 100, 235),
        AccentHover: Color.FromArgb(255, 69, 85, 224),
        AccentInk: Color.White,
        DangerInk: Color.FromArgb(255, 217, 68, 68),
        DangerHoverBg: Color.FromArgb(24, 217, 68, 68),
        SelectionOuter: Color.FromArgb(135, 16, 22, 36),
        SelectionInner: Color.FromArgb(255, 92, 108, 244),
        HandleFill: Color.White,
        HandleStroke: Color.FromArgb(255, 78, 94, 232),
        MaskDim: Color.FromArgb(96, 12, 16, 28),
        TooltipBg: Color.FromArgb(242, 24, 28, 40),
        TooltipBorder: Color.FromArgb(42, 255, 255, 255),
        TooltipInk: Color.FromArgb(255, 244, 247, 255),
        ShadowBase: Color.FromArgb(255, 16, 22, 38)
    );

    internal static readonly SnapPalette Dark = new(
        Dark: true,
        Surface: Color.FromArgb(245, 24, 27, 37),
        SurfaceElevated: Color.FromArgb(250, 32, 36, 49),
        SurfaceSubtle: Color.FromArgb(255, 38, 43, 58),
        Border: Color.FromArgb(38, 255, 255, 255),
        BorderSubtle: Color.FromArgb(22, 255, 255, 255),
        Separator: Color.FromArgb(26, 255, 255, 255),
        InkPrimary: Color.FromArgb(255, 238, 242, 250),
        InkSecondary: Color.FromArgb(255, 166, 176, 200),
        InkMuted: Color.FromArgb(255, 118, 129, 154),
        HoverBg: Color.FromArgb(26, 255, 255, 255),
        ActiveBg: Color.FromArgb(52, 114, 130, 255),
        ActiveInk: Color.FromArgb(255, 152, 166, 255),
        Accent: Color.FromArgb(255, 102, 118, 248),
        AccentHover: Color.FromArgb(255, 118, 132, 255),
        AccentInk: Color.White,
        DangerInk: Color.FromArgb(255, 244, 112, 112),
        DangerHoverBg: Color.FromArgb(34, 244, 112, 112),
        SelectionOuter: Color.FromArgb(168, 0, 0, 0),
        SelectionInner: Color.FromArgb(255, 126, 142, 255),
        HandleFill: Color.FromArgb(255, 246, 248, 255),
        HandleStroke: Color.FromArgb(255, 110, 126, 252),
        MaskDim: Color.FromArgb(118, 8, 10, 18),
        TooltipBg: Color.FromArgb(246, 18, 20, 29),
        TooltipBorder: Color.FromArgb(44, 255, 255, 255),
        TooltipInk: Color.FromArgb(255, 238, 242, 250),
        ShadowBase: Color.FromArgb(255, 0, 0, 0)
    );

    internal static SnapPalette Current => IsDark ? Dark : Light;

    // Curated annotation swatch palette (6 refined swatches)
    internal static readonly Color[] Swatches =
    [
        Color.FromArgb(239, 77, 77),   // 珊瑚红
        Color.FromArgb(242, 157, 46),  // 暖琥珀
        Color.FromArgb(34, 184, 126),  // 翡翠绿
        Color.FromArgb(66, 133, 244),  // 晴空蓝
        Color.FromArgb(124, 108, 246), // 柔靛紫
        Color.FromArgb(30, 36, 51)     // 炭墨（深色模式或取反可配白）
    ];

    internal static float Scale(float dip, int dpi) => dip * (Math.Max(96, dpi) / 96f);
    internal static int ScaleInt(float dip, int dpi) => Math.Max(1, (int)Math.Round(Scale(dip, dpi)));

    internal static string UiFontName => "Microsoft YaHei UI";
    internal static string MonoFontName => "Consolas";

    internal static GraphicsPath RoundedRect(RectangleF bounds, float radius)
    {
        var path = new GraphicsPath();
        float r = Math.Max(0f, Math.Min(radius, Math.Min(bounds.Width, bounds.Height) * 0.5f));
        if (r <= 0.5f)
        {
            path.AddRectangle(bounds);
            return path;
        }
        float d = r * 2f;
        path.AddArc(bounds.X, bounds.Y, d, d, 180, 90);
        path.AddArc(bounds.Right - d, bounds.Y, d, d, 270, 90);
        path.AddArc(bounds.Right - d, bounds.Bottom - d, d, d, 0, 90);
        path.AddArc(bounds.X, bounds.Bottom - d, d, d, 90, 90);
        path.CloseFigure();
        return path;
    }

    internal static void PaintSoftShadow(Graphics g, RectangleF bounds, float radius, int dpi, SnapPalette p)
    {
        // Three lightweight offset fills approximate an ambient Fluent elevation shadow without runtime blur cost.
        (float expand, float dy, int alpha)[] layers = p.Dark
            ? [(4.5f, 3.5f, 34), (2.2f, 1.8f, 44), (0.8f, 0.8f, 52)]
            : [(5.0f, 4.0f, 12), (2.4f, 2.0f, 18), (0.9f, 0.8f, 22)];
        foreach (var (exp, dy, a) in layers)
        {
            float e = Scale(exp, dpi);
            float y = Scale(dy, dpi);
            var rect = new RectangleF(bounds.X - e, bounds.Y - e * 0.5f + y, bounds.Width + e * 2f, bounds.Height + e * 1.6f);
            using var path = RoundedRect(rect, radius + e * 0.6f);
            using var brush = new SolidBrush(Color.FromArgb(a, p.ShadowBase));
            g.FillPath(brush, path);
        }
    }
}
