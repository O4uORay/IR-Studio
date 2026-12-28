using System.Drawing.Drawing2D;
using System.Runtime.InteropServices;

namespace IRSnap;

/// <summary>
/// 轻盈原生完成反馈 Toast（不抢焦点、不依赖 WebView2、自动柔和消失）。
/// </summary>
internal sealed class SnapToast : Form
{
    private const int WsExNoActivate = 0x08000000;
    private const int WsExToolWindow = 0x00000080;
    private const int WsExTopMost = 0x00000008;
    private const int WsExTransparent = 0x00000020;
    private const int DwmwaWindowCornerPreference = 33;
    private const int DwmwcpRound = 2;

    [DllImport("dwmapi.dll")]
    private static extern int DwmSetWindowAttribute(nint hwnd, int attr, ref int value, int size);

    private readonly string _message;
    private readonly string _iconId;
    private readonly System.Windows.Forms.Timer _life;
    private int _step;

    private SnapToast(string message, string iconId, Point anchorScreen)
    {
        _message = message;
        _iconId = iconId;
        FormBorderStyle = FormBorderStyle.None;
        StartPosition = FormStartPosition.Manual;
        ShowInTaskbar = false;
        TopMost = true;
        DoubleBuffered = true;
        AutoScaleMode = AutoScaleMode.None;
        Opacity = 0.96;

        int dpi = DeviceDpi;
        using var font = new Font(SnapVisualTokens.UiFontName, 9.2f, FontStyle.Regular);
        var textSz = TextRenderer.MeasureText(message, font);
        int h = SnapVisualTokens.ScaleInt(36, dpi);
        int w = textSz.Width + SnapVisualTokens.ScaleInt(48, dpi);
        Size = new Size(w, h);

        var wa = Screen.FromPoint(anchorScreen).WorkingArea;
        int x = Math.Clamp(anchorScreen.X - w / 2, wa.Left + 16, Math.Max(wa.Left + 16, wa.Right - w - 16));
        int y = Math.Clamp(wa.Bottom - h - SnapVisualTokens.ScaleInt(28, dpi), wa.Top + 16, wa.Bottom - h - 16);
        Location = new Point(x, y);

        using var path = SnapVisualTokens.RoundedRect(new RectangleF(0, 0, w, h), h * 0.5f);
        Region = new Region(path);

        _life = new System.Windows.Forms.Timer { Interval = 45 };
        _life.Tick += (_, _) =>
        {
            _step++;
            if (_step > 20)
            {
                Opacity = Math.Max(0, Opacity - 0.14);
                if (Opacity <= 0.04)
                {
                    _life.Stop();
                    Close();
                }
            }
        };
    }

    protected override bool ShowWithoutActivation => true;

    protected override CreateParams CreateParams
    {
        get
        {
            var cp = base.CreateParams;
            cp.ExStyle |= WsExNoActivate | WsExToolWindow | WsExTopMost | WsExTransparent;
            return cp;
        }
    }

    protected override void OnHandleCreated(EventArgs e)
    {
        base.OnHandleCreated(e);
        try
        {
            int pref = DwmwcpRound;
            _ = DwmSetWindowAttribute(Handle, DwmwaWindowCornerPreference, ref pref, sizeof(int));
        }
        catch { }
    }

    protected override void OnPaint(PaintEventArgs e)
    {
        var g = e.Graphics;
        int dpi = DeviceDpi;
        var p = SnapVisualTokens.Current;
        g.SmoothingMode = SmoothingMode.AntiAlias;
        g.TextRenderingHint = System.Drawing.Text.TextRenderingHint.ClearTypeGridFit;

        var rect = new RectangleF(0.5f, 0.5f, Width - 1f, Height - 1f);
        using var path = SnapVisualTokens.RoundedRect(rect, Height * 0.5f);
        using var bg = new SolidBrush(p.TooltipBg);
        using var border = new Pen(p.TooltipBorder, 1f);
        g.FillPath(bg, path);
        g.DrawPath(border, path);

        int iconSz = SnapVisualTokens.ScaleInt(15, dpi);
        int ix = SnapVisualTokens.ScaleInt(13, dpi);
        int iy = (Height - iconSz) / 2;
        SnapVectorIcons.Draw(g, _iconId, new RectangleF(ix, iy, iconSz, iconSz), p.Accent, 2.0f);

        using var font = new Font(SnapVisualTokens.UiFontName, 9.2f, FontStyle.Regular);
        var tr = new Rectangle(ix + iconSz + SnapVisualTokens.ScaleInt(8, dpi), 0, Width - ix - iconSz - SnapVisualTokens.ScaleInt(18, dpi), Height);
        TextRenderer.DrawText(g, _message, font, tr, p.TooltipInk,
            TextFormatFlags.Left | TextFormatFlags.VerticalCenter | TextFormatFlags.NoPadding);
    }

    internal static void ShowBrief(string message, string iconId = "check", Point? anchorScreen = null)
    {
#if LAB
        _ = message; _ = iconId; _ = anchorScreen;
        return;
#else
        var t = new SnapToast(message, iconId, anchorScreen ?? Cursor.Position);
        t.Show();
        t._life.Start();
#endif
    }

    protected override void Dispose(bool disposing)
    {
        if (disposing) _life.Dispose();
        base.Dispose(disposing);
    }
}
