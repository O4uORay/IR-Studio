using System.Drawing.Drawing2D;
using System.Drawing.Imaging;
using System.Drawing.Text;
using System.Runtime.InteropServices;

namespace IRSnap;

internal sealed partial class Overlay : Form
{
    readonly Bitmap image;
    readonly int[] srcPixels;
    readonly int srcWidth, srcHeight;
    readonly Rectangle desktop;
    internal Bitmap? FullImage;
    readonly Action<Bitmap, string> publish;

    // Frozen source is immutable for this session. Coalesce input into one damage region.
    Region damage = new(), pending = new();
    readonly SolidBrush shade = new(Color.FromArgb(112, 10, 14, 24));
    Font? tipFont;
    int tipFontDpi;
    Rectangle area, original, painted, lastBadge;
    bool dirty, ending;
    internal bool CleanExit { get; private set; }
    Point anchor, point;
    bool selected, down, moved, wasSelected, child = true;
    int edge;
    readonly int threshold = Math.Max(3, SystemInformation.DragSize.Width / 2);

    [System.ComponentModel.DesignerSerializationVisibility(System.ComponentModel.DesignerSerializationVisibility.Hidden)]
    internal int RenderDpiOverride { get; set; }
    internal int EffectiveDpi => RenderDpiOverride > 0 ? RenderDpiOverride : (DeviceDpi > 0 ? DeviceDpi : 96);

    internal Font GetTipFont(int dpi)
    {
        if (tipFont != null && tipFontDpi == dpi) return tipFont;
        tipFont?.Dispose();
        tipFontDpi = dpi;
        tipFont = new Font(SnapVisualTokens.UiFontName, SnapVisualTokens.Scale(11.5f, dpi), FontStyle.Regular, GraphicsUnit.Pixel);
        return tipFont;
    }
    internal Rectangle Area => area;
    internal bool Selected => selected;

    internal Overlay(Bitmap source, Rectangle bounds, Action<Bitmap, string> publish, Rectangle? initial = null)
    {
        image = source;
        srcWidth = source.Width;
        srcHeight = source.Height;
        srcPixels = ExtractPixels(source);
        desktop = bounds;
        this.publish = publish;
        FormBorderStyle = FormBorderStyle.None;
        StartPosition = FormStartPosition.Manual;
        ShowInTaskbar = false;
        TopMost = true;
        DoubleBuffered = true;
        KeyPreview = true;
        SetStyle(ControlStyles.Opaque | ControlStyles.AllPaintingInWmPaint | ControlStyles.UserPaint, true);
        AutoScaleMode = AutoScaleMode.None;
        Icon = Native.Icon;
        Bounds = desktop;
        Text = global::IRSnap.InterfaceLanguage.Text("IR Studio · 截图", "IR Studio · Capture");
        Cursor = Cursors.Cross;
        if (initial is Rectangle clip) { area = clip; selected = true; }
        SetupTools();
    }

    private static int[] ExtractPixels(Bitmap bmp)
    {
        var buf = new int[bmp.Width * bmp.Height];
        var data = bmp.LockBits(new Rectangle(0, 0, bmp.Width, bmp.Height), ImageLockMode.ReadOnly, PixelFormat.Format32bppArgb);
        try
        {
            if (data.Stride == bmp.Width * 4)
            {
                Marshal.Copy(data.Scan0, buf, 0, buf.Length);
            }
            else
            {
                for (int y = 0; y < bmp.Height; y++)
                    Marshal.Copy(data.Scan0 + y * data.Stride, buf, y * bmp.Width, bmp.Width);
            }
        }
        finally { bmp.UnlockBits(data); }
        return buf;
    }

    internal Color SamplePixel(int x, int y)
    {
        int cx = Math.Clamp(x, 0, srcWidth - 1);
        int cy = Math.Clamp(y, 0, srcHeight - 1);
        return Color.FromArgb(255, Color.FromArgb(srcPixels[cy * srcWidth + cx]));
    }
    Color FastPixel(int x, int y) => SamplePixel(x, y);

    internal void Begin(Point screen)
    {
        _ = Handle;
        if (!selected) Hover(screen);
        Show();
        Bounds = desktop;
        Activate();
        UpdateCursor(point);
        Update();
    }

    void Hover(Point screen)
    {
        var r = FullImage != null ? desktop : Native.Hit(screen, Handle, desktop, child);
        r.Offset(-desktop.X, -desktop.Y);
        area = r;
        point = new(screen.X - desktop.X, screen.Y - desktop.Y);
    }

    static Rectangle Between(Point a, Point b) =>
        Rectangle.FromLTRB(Math.Min(a.X, b.X), Math.Min(a.Y, b.Y), Math.Max(a.X, b.X), Math.Max(a.Y, b.Y));

    int EdgeAt(Point p)
    {
        int tol = SnapVisualTokens.ScaleInt(6, EffectiveDpi);
        if (!Rectangle.Inflate(area, tol, tol).Contains(p)) return 0;
        return (Math.Abs(p.X - area.Left) <= tol ? 1 : Math.Abs(p.X - area.Right) <= tol ? 2 : 0) |
               (Math.Abs(p.Y - area.Top) <= tol ? 4 : Math.Abs(p.Y - area.Bottom) <= tol ? 8 : 0);
    }

    void ChangeArea()
    {
        if (!dirty && painted == area && !down) return;
        int pad = SnapVisualTokens.ScaleInt(10, EffectiveDpi);
        damage.MakeEmpty();
        damage.Union(Rectangle.Inflate(painted, pad, pad));
        damage.Union(Rectangle.Inflate(area, pad, pad));
        var common = Rectangle.Intersect(painted, area);
        if (common.Width > pad * 2 && common.Height > pad * 2)
            damage.Exclude(Rectangle.Inflate(common, -pad, -pad));
        // Decorations also cover pixels inside the excluded intersection.
        int bleed = SnapVisualTokens.ScaleInt(18, EffectiveDpi);
        void Include(Rectangle rect)
        {
            if (!rect.IsEmpty) damage.Union(Rectangle.Inflate(rect, bleed, bleed));
        }
        Include(magnifier);
        Include(MagnifierAt(point));
        Include(bar);
        Include(subBar);
        Include(tooltipRect);
        Include(lastBadge);
        // Reserve the next badge both above and inside the top edge, including right clamp.
        int w = SnapVisualTokens.ScaleInt(240, EffectiveDpi);
        int h = SnapVisualTokens.ScaleInt(36, EffectiveDpi);
        damage.Union(new Rectangle(Math.Min(area.Left, Math.Max(0, image.Width - w)) - 8,
            area.Top - h - 4, w + 16, 2 * h + 8));
        if (dirty) pending.Union(damage);
        else (pending, damage) = (damage, pending);
        dirty = true;
        Invalidate(pending);
    }

    void UpdateCursor(Point p)
    {
        if (ending)
        {
            Cursor = Cursors.Default;
            return;
        }
        if (!selected)
        {
            Cursor = Cursors.Cross;
            return;
        }
        if (HitToolbarButton(p) != null || HitSubbarControl(p) != null)
        {
            Cursor = Cursors.Hand;
            return;
        }
        if (IsOverToolbarOrSubbar(p))
        {
            Cursor = Cursors.Default;
            return;
        }
        if (tool != "select" && area.Contains(p))
        {
            Cursor = tool == "text" ? Cursors.IBeam : Cursors.Cross;
            return;
        }
        if (HandleAt(p) >= 0) { Cursor = Cursors.Hand; return; }
        Cursor = EdgeAt(p) switch
        {
            1 or 2 => Cursors.SizeWE,
            4 or 8 => Cursors.SizeNS,
            5 or 10 => Cursors.SizeNWSE,
            6 or 9 => Cursors.SizeNESW,
            _ => !area.Contains(p)
                ? Cursors.Default
                : tool == "select" ? Cursors.SizeAll
                : tool == "text" ? Cursors.IBeam
                : Cursors.Cross
        };
    }

    void ReleaseGesture(bool closing)
    {
        if (ending) return;
        ending = closing;
        down = moved = drawing = dirty = false;
        editing = null;
        activePen = 0;
        edge = 0;
        if (IsHandleCreated && Capture) Capture = false;
        if (closing) CloseActiveMenus();
        UpdateCursor(point);
        if (closing)
        {
            Cursor = Cursors.Default;
            CleanExit = Cursor == Cursors.Default && !Capture;
        }
    }

    protected override void OnMouseCaptureChanged(EventArgs e)
    {
        base.OnMouseCaptureChanged(e);
        if (!ending && !Capture && (down || editing != null))
        {
            if (down) { area = original; selected = wasSelected; }
            ReleaseGesture(false);
            Invalidate();
        }
    }

    protected override void OnFormClosing(FormClosingEventArgs e)
    {
        base.OnFormClosing(e);
        if (!e.Cancel) ReleaseGesture(true);
    }

    protected override void OnHandleDestroyed(EventArgs e)
    {
        if (!RecreatingHandle) ReleaseGesture(true);
        base.OnHandleDestroyed(e);
    }

    protected override void OnMouseDown(MouseEventArgs e)
    {
        point = e.Location;
        if (editor != null) { EndText(e.Button == MouseButtons.Left); return; }
        if (e.Button == MouseButtons.Right)
        {
            CloseActiveMenus();
            if (AbortDraft()) return;
            if (down) ReleaseGesture(false);
            Cancel();
            return;
        }
        if (e.Button != MouseButtons.Left) return;
        if (!selected) Hover(new(e.X + desktop.X, e.Y + desktop.Y));
        if ((!selected || tool == "select") && e.Clicks >= 2 && area.Contains(e.Location) && !IsOverToolbarOrSubbar(e.Location))
        {
            int hit = HitMark(point);
            if (selected && hit >= 0 && marks[hit].Kind == "text") StartText(marks[hit].A, hit);
            else Finish("copy");
            return;
        }
        if (selected && EditDown(e.Location)) return;
        if (selected && tool != "select") return;
        if (!selected) { slots.Clear(); subSlots.Clear(); }
        anchor = e.Location;
        wasSelected = selected;
        original = area;
        down = true;
        moved = false;
        edge = selected ? EdgeAt(anchor) : 0;
        Capture = true;
    }

    protected override void OnMouseMove(MouseEventArgs e)
    {
        point = e.Location;
        if (ending || editor != null) return;
        if (EditMove(point))
        {
            if (!drawing || editing?.Widths == null) Invalidate(Rectangle.Inflate(area,12,12));
            return;
        }
        if (tool == "pixel" && !pixelRect) InvalidateBrush();
        if (!down)
        {
            if (!selected)
            {
                var prev = area;
                Hover(new(e.X + desktop.X, e.Y + desktop.Y));
                if (prev != area || dirty) ChangeArea();
                else
                {
                    if (!magnifier.IsEmpty) Invalidate(Rectangle.Inflate(magnifier, 10, 10));
                    Invalidate(Rectangle.Inflate(MagnifierAt(point), 10, 10));
                }
            }
            else
            {
                if (UpdateToolHover(point, out var prevTip, out var nextTip))
                    InvalidateToolRegion(prevTip, nextTip);
                UpdateCursor(point);
            }
            return;
        }
        int dx = e.X - anchor.X, dy = e.Y - anchor.Y;
        if (!moved && Math.Abs(dx) < threshold && Math.Abs(dy) < threshold) return;
        if (!moved)
        {
            slots.Clear();
            subSlots.Clear();
            hoverButtonKey = null;
            hoverSubKey = null;
            Cursor = edge == 0 && wasSelected && original.Contains(anchor) ? Cursors.SizeAll : Cursors.Cross;
        }
        moved = true;
        selected = true;
        if (edge != 0)
        {
            int x1 = original.Left, x2 = original.Right, y1 = original.Top, y2 = original.Bottom;
            if ((edge & 1) != 0) x1 = Math.Clamp(e.X, 0, x2 - 1);
            if ((edge & 2) != 0) x2 = Math.Clamp(e.X, x1 + 1, image.Width);
            if ((edge & 4) != 0) y1 = Math.Clamp(e.Y, 0, y2 - 1);
            if ((edge & 8) != 0) y2 = Math.Clamp(e.Y, y1 + 1, image.Height);
            area = Rectangle.FromLTRB(x1, y1, x2, y2);
        }
        else if (wasSelected && original.Contains(anchor))
            area = new(Math.Clamp(original.X + dx, 0, image.Width - original.Width), Math.Clamp(original.Y + dy, 0, image.Height - original.Height), original.Width, original.Height);
        else
            area = Rectangle.Intersect(new(Point.Empty, image.Size), Between(anchor, point));
        ChangeArea();
    }

    protected override void OnMouseUp(MouseEventArgs e)
    {
        point = e.Location;
        if (editing != null) EditMove(point);
        if (EditUp()) { UpdateCursor(point); Invalidate(); return; }
        if (!down || e.Button != MouseButtons.Left) return;
        down = false;
        if (area.Width < 1 || area.Height < 1) area = original;
        selected = true;
        ReleaseGesture(false);
        Invalidate();
    }

    Rectangle magnifier;

    Rectangle MagnifierAt(Point p)
    {
        int dpi = EffectiveDpi;
        int w = SnapVisualTokens.ScaleInt(136, dpi);
        int h = SnapVisualTokens.ScaleInt(154, dpi);
        int off = SnapVisualTokens.ScaleInt(20, dpi);
        int mx = p.X + off + w <= image.Width ? p.X + off : Math.Max(4, p.X - off - w);
        int my = p.Y + off + h <= image.Height ? p.Y + off : Math.Max(4, p.Y - off - h);
        return new(mx, my, w, h);
    }

    protected override void OnPaint(PaintEventArgs e)
    {
        var g = e.Graphics;
        if (dirty) g.SetClip(pending, CombineMode.Intersect);
        painted = area;
        dirty = false;
        PaintSurface(g, EffectiveDpi);
    }

    internal void PaintSurface(Graphics g, int dpi)
    {
        var pal = SnapVisualTokens.Current;
        g.DrawImageUnscaled(image, 0, 0);

        // 4-rectangle shade fill outside selection (faster & cleaner than ExcludeClip)
        if (area.Width > 0 && area.Height > 0)
        {
            int w = image.Width, h = image.Height;
            if (area.Top > 0) g.FillRectangle(shade, 0, 0, w, area.Top);
            if (area.Bottom < h) g.FillRectangle(shade, 0, area.Bottom, w, h - area.Bottom);
            if (area.Left > 0) g.FillRectangle(shade, 0, area.Top, area.Left, area.Height);
            if (area.Right < w) g.FillRectangle(shade, area.Right, area.Top, w - area.Right, area.Height);
        }
        else
        {
            g.FillRectangle(shade, 0, 0, image.Width, image.Height);
            return;
        }

        if (marks.Count != 0 || editing != null || tool == "pixel")
        {
            var st = g.Save();
            g.SetClip(area, CombineMode.Intersect);
            PaintMarks(g);
            PaintBrush(g);
            g.Restore(st);
        }

        // Crisp double-layer high-contrast selection frame
        g.SmoothingMode = SmoothingMode.None;
        using (var outerPen = new Pen(pal.SelectionOuter, 1f))
            g.DrawRectangle(outerPen, area.X - 1, area.Y - 1, area.Width + 1, area.Height + 1);
        using (var innerPen = new Pen(pal.SelectionInner, SnapVisualTokens.Scale(1.5f, dpi)))
            g.DrawRectangle(innerPen, area.X, area.Y, Math.Max(1, area.Width - 1), Math.Max(1, area.Height - 1));

        if (selected && !down)
        {
            DrawResizeHandles(g, dpi);
        }

        string sizeText = FullImage is { } full
            ? $"{Math.Ceiling(area.Right * (double)full.Width / image.Width) - Math.Floor(area.Left * (double)full.Width / image.Width)} × {Math.Ceiling(area.Bottom * (double)full.Height / image.Height) - Math.Floor(area.Top * (double)full.Height / image.Height)}"
            : $"{area.Width} × {area.Height}";

        DrawSizeBadge(g, sizeText, dpi);

        if (!selected || down)
        {
            magnifier = MagnifierAt(point);
            DrawMagnifierCard(g, magnifier, dpi);
        }
        else
        {
            magnifier = Rectangle.Empty;
            PaintTools(g, dpi);
        }
    }

    private void DrawResizeHandles(Graphics g, int dpi)
    {
        var pal = SnapVisualTokens.Current;
        float d = SnapVisualTokens.Scale(8f, dpi);
        float r = d / 2f;
        int mx = area.Left + area.Width / 2;
        int my = area.Top + area.Height / 2;
        Point[] pts =
        [
            new(area.Left, area.Top), new(mx, area.Top), new(area.Right, area.Top),
            new(area.Right, my), new(area.Right, area.Bottom), new(mx, area.Bottom),
            new(area.Left, area.Bottom), new(area.Left, my)
        ];

        g.SmoothingMode = SmoothingMode.AntiAlias;
        using var fill = new SolidBrush(pal.HandleFill);
        using var stroke = new Pen(pal.HandleStroke, SnapVisualTokens.Scale(1.4f, dpi));
        foreach (var pt in pts)
        {
            var rect = new RectangleF(pt.X - r, pt.Y - r, d, d);
            g.FillEllipse(fill, rect);
            g.DrawEllipse(stroke, rect);
        }
    }

    private void DrawSizeBadge(Graphics g, string text, int dpi)
    {
        var pal = SnapVisualTokens.Current;
        g.SmoothingMode = SmoothingMode.AntiAlias;
        g.TextRenderingHint = TextRenderingHint.AntiAliasGridFit;
        using var font = new Font(SnapVisualTokens.MonoFontName, SnapVisualTokens.Scale(11.5f, dpi), FontStyle.Regular, GraphicsUnit.Pixel);
        var sz = g.MeasureString(text, font);
        int bw = (int)Math.Ceiling(sz.Width) + SnapVisualTokens.ScaleInt(14, dpi);
        int bh = SnapVisualTokens.ScaleInt(24, dpi);
        int gap = SnapVisualTokens.ScaleInt(8, dpi);
        int bx = Math.Clamp(area.Left, 6, Math.Max(6, image.Width - bw - 6));
        int by = area.Top - bh - gap >= 6 ? area.Top - bh - gap : Math.Min(image.Height - bh - 6, area.Top + gap);
        var rect = new RectangleF(bx, by, bw, bh);
        lastBadge = new(bx, by, bw, bh);
        float rad = SnapVisualTokens.Scale(7f, dpi);
        using var path = SnapVisualTokens.RoundedRect(rect, rad);
        using var bg = new SolidBrush(pal.TooltipBg);
        using var pen = new Pen(pal.TooltipBorder, 1f);
        g.FillPath(bg, path);
        g.DrawPath(pen, path);
        using var fmt = new StringFormat { Alignment = StringAlignment.Center, LineAlignment = StringAlignment.Center };
        using var inkBrush = new SolidBrush(pal.TooltipInk);
        g.DrawString(text, font, inkBrush, rect, fmt);
    }

    private void DrawMagnifierCard(Graphics g, Rectangle box, int dpi)
    {
        var pal = SnapVisualTokens.Current;
        int px = Math.Clamp(point.X, 0, srcWidth - 1);
        int py = Math.Clamp(point.Y, 0, srcHeight - 1);
        Color centerColor = SamplePixel(px, py);

        float rad = SnapVisualTokens.Scale(11f, dpi);
        SnapVisualTokens.PaintSoftShadow(g, box, rad, dpi, pal);
        using var cardPath = SnapVisualTokens.RoundedRect(box, rad);
        using var cardBg = new SolidBrush(pal.SurfaceElevated);
        using var cardBorder = new Pen(pal.Border, 1f);
        g.SmoothingMode = SmoothingMode.AntiAlias;
        g.FillPath(cardBg, cardPath);
        g.DrawPath(cardBorder, cardPath);

        int pad = SnapVisualTokens.ScaleInt(6, dpi);
        int gridCells = 11;
        int cellSz = Math.Max(6, (box.Width - pad * 2) / gridCells);
        int gridW = cellSz * gridCells;
        int gx = box.X + (box.Width - gridW) / 2;
        int gy = box.Y + pad;
        var gridRect = new Rectangle(gx, gy, gridW, gridW);

        var st = g.Save();
        using var clipPath = SnapVisualTokens.RoundedRect(gridRect, SnapVisualTokens.Scale(6f, dpi));
        g.SetClip(clipPath, CombineMode.Intersect);
        g.SmoothingMode = SmoothingMode.None;
        int half = gridCells / 2;
        using (var cellBrush = new SolidBrush(Color.Black))
        {
            for (int dy = -half; dy <= half; dy++)
            {
                for (int dx = -half; dx <= half; dx++)
                {
                    cellBrush.Color = SamplePixel(px + dx, py + dy);
                    g.FillRectangle(cellBrush, gx + (dx + half) * cellSz, gy + (dy + half) * cellSz, cellSz, cellSz);
                }
            }
        }
        using var gridLine = new Pen(Color.FromArgb(40, 255, 255, 255), 1f);
        for (int i = 1; i < gridCells; i++)
        {
            g.DrawLine(gridLine, gx + i * cellSz, gy, gx + i * cellSz, gy + gridW);
            g.DrawLine(gridLine, gx, gy + i * cellSz, gx + gridW, gy + i * cellSz);
        }
        var centerCell = new Rectangle(gx + half * cellSz, gy + half * cellSz, cellSz, cellSz);
        using var cOuter = new Pen(Color.White, 2f);
        using var cInner = new Pen(pal.Accent, 1.2f);
        g.DrawRectangle(cOuter, centerCell);
        g.DrawRectangle(cInner, centerCell);
        g.Restore(st);

        int infoY = gy + gridW + SnapVisualTokens.ScaleInt(6, dpi);
        int swSz = SnapVisualTokens.ScaleInt(12, dpi);
        var swRect = new RectangleF(gx, infoY + SnapVisualTokens.ScaleInt(2, dpi), swSz, swSz);
        g.SmoothingMode = SmoothingMode.AntiAlias;
        using (var sp = SnapVisualTokens.RoundedRect(swRect, 3f))
        using (var sb = new SolidBrush(centerColor))
        using (var spen = new Pen(pal.Border, 1f))
        {
            g.FillPath(sb, sp);
            g.DrawPath(spen, sp);
        }

        g.TextRenderingHint = TextRenderingHint.AntiAliasGridFit;
        using var hexFont = new Font(SnapVisualTokens.MonoFontName, SnapVisualTokens.Scale(11f, dpi), FontStyle.Bold, GraphicsUnit.Pixel);
        using var subFont = new Font(SnapVisualTokens.MonoFontName, SnapVisualTokens.Scale(9.5f, dpi), FontStyle.Regular, GraphicsUnit.Pixel);
        using var ink1 = new SolidBrush(pal.InkPrimary);
        using var ink2 = new SolidBrush(pal.InkMuted);
        string hex = $"#{centerColor.R:X2}{centerColor.G:X2}{centerColor.B:X2}";
        g.DrawString(hex, hexFont, ink1, gx + swSz + SnapVisualTokens.ScaleInt(6, dpi), infoY);
        g.DrawString($"{px},{py} · {centerColor.R},{centerColor.G},{centerColor.B}", subFont, ink2, gx, infoY + SnapVisualTokens.ScaleInt(16, dpi));
    }

    internal Bitmap Render(bool clean = false, bool protectMasks = false)
    {
        var src = FullImage ?? image;
        double sx = (double)src.Width / image.Width, sy = (double)src.Height / image.Height;
        Rectangle clip = Rectangle.FromLTRB(
            (int)Math.Floor(area.Left * sx), (int)Math.Floor(area.Top * sy),
            Math.Min(src.Width, (int)Math.Ceiling(area.Right * sx)),
            Math.Min(src.Height, (int)Math.Ceiling(area.Bottom * sy)));
        var output = src.Clone(clip, PixelFormat.Format32bppRgb);
        if (marks.Count > 0 && (!clean || protectMasks))
        {
            using var g = Graphics.FromImage(output);
            g.TranslateTransform(-clip.X, -clip.Y);
            g.ScaleTransform((float)sx, (float)sy);
            PaintMarks(g, masksOnly: clean);
        }
        return output;
    }

    internal void Finish(string action)
    {
        if (IsDisposed || area.Width < 1 || area.Height < 1) return;
        try
        {
            CloseActiveMenus();
            using var output = Render(action == "original", protectMasks: true);
            if (action == "copy") Native.Copy(Handle, output);
            publish(output, action);
            var toastAnchor = new Point(desktop.X + area.Left + area.Width / 2, desktop.Y + area.Bottom);
            ReleaseGesture(true);
            Close();
            Native.ResetDefaultCursor();
#if !LAB
            if (action == "copy") SnapToast.ShowBrief(global::IRSnap.InterfaceLanguage.Text("已复制到剪贴板", "Copied to clipboard"), "check", toastAnchor);
#endif
        }
        catch (OperationCanceledException) { }
        catch (Exception ex) { ReleaseGesture(false); MessageBox.Show(this, ex.Message, "IR Studio"); Invalidate(); }
    }

    void Cancel()
    {
        CloseActiveMenus();
        if (!ResetTool())
        {
            ReleaseGesture(true);
            Close();
            Native.ResetDefaultCursor();
        }
        else UpdateCursor(point);
    }

    protected override void Dispose(bool disposing)
    {
        if (disposing && !IsDisposed)
        {
            CloseActiveMenus();
            ReleaseGesture(true);
            EndText(false);
            mosaic?.Dispose();
            damage.Dispose();
            pending.Dispose();
            shade.Dispose();
            tipFont?.Dispose();
            FullImage?.Dispose();
            image.Dispose();
        }
        base.Dispose(disposing);
    }

#if LAB
    internal void TestClose(string route)
    {
        Message m = default;
        if (route == "Esc") ProcessCmdKey(ref m, Keys.Escape);
        else if (route == "right") OnMouseDown(new(MouseButtons.Right, 1, 170, 180, 0));
        else if (route == "dispose") Dispose();
        else Finish(route);
    }
    public void Press(Point p, int n = 1) => OnMouseDown(new(MouseButtons.Left, n, p.X, p.Y, 0));
    public void Release(Point p) => OnMouseUp(new(MouseButtons.Left, 1, p.X, p.Y, 0));
    public void MoveTo(Point p) => OnMouseMove(new(MouseButtons.None, 0, p.X, p.Y, 0));
#endif
}
