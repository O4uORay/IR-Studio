using System.Drawing.Drawing2D;
using System.Drawing.Imaging;

namespace IRSnap;

internal sealed partial class Overlay
{
    sealed record Mark(string Kind, Point A, Point B, Color Ink, int Weight, int Alpha, string Text, IReadOnlyList<Point> Path,
        bool Filled = false, IReadOnlyList<float>? Widths = null, int Block = 12, TypeSpec? Type = null, IReadOnlyList<PointF>? Curve = null)
    {
        public Rectangle Box => Kind switch
        {
            "text" => TextBounds(this),
            "number" => new(A.X - 16, A.Y - 16, 32, 32),
            "pen" or "highlight" or "smudge" => StrokeBounds(this),
            _ => Between(A, B)
        };
        public Mark Shift(int x, int y) => this with
        {
            A = new(A.X + x, A.Y + y),
            B = new(B.X + x, B.Y + y),
            Curve = Curve?.Select(p=>new PointF(p.X+x,p.Y+y)).ToArray(),
            Path = Path.Select(p => new Point(p.X + x, p.Y + y)).ToArray()
        };
    }

    readonly List<Mark> marks = [];
    readonly Stack<Mark[]> undo = [], redo = [];
    Mark? editing;
    Point origin;
    int index = -1;
    bool drawing;
    string tool = "select";
    int weight = 4, alpha = 255;
    bool filledShape;
    Color ink = SnapVisualTokens.Swatches[0];

    Rectangle bar, subBar, tooltipRect, lastLocalMon;
    bool lastPlacedAbove;
    readonly List<(string key, Rectangle bounds)> slots = [];
    readonly List<(string key, Rectangle bounds, Action action)> subSlots = [];
    string? hoverButtonKey;
    string? hoverSubKey;
    IrFluentMenu? activeMoreMenu;

    readonly List<string> tools = ["select", "rect", "ellipse", "arrow", "pen", "highlight", "text", "number", "pixel", "blur"];

    private sealed record BarItem(string Key, string Label, bool Primary = false, bool Danger = false, bool SepAfter = false);

    private readonly BarItem[] MainBarItems =
    [
        new("select", global::IRSnap.InterfaceLanguage.Text("选择与编辑", "Select and edit")),
        new("rect", global::IRSnap.InterfaceLanguage.Text("矩形", "Rectangle")),
        new("ellipse", global::IRSnap.InterfaceLanguage.Text("圆形", "Circle")),
        new("arrow", global::IRSnap.InterfaceLanguage.Text("箭头", "Arrow")),
        new("pen", global::IRSnap.InterfaceLanguage.Text("画笔", "Ink")),
        new("text", global::IRSnap.InterfaceLanguage.Text("文字", "Text")),
        new("pixel", global::IRSnap.InterfaceLanguage.Text("马赛克", "Pixelate"), SepAfter: true),
        new("undo", global::IRSnap.InterfaceLanguage.Text("撤销", "Undo")),
        new("more", global::IRSnap.InterfaceLanguage.Text("更多工具", "More tools"), SepAfter: true),
        new("prism", global::IRSnap.InterfaceLanguage.Text("在 Prism 中继续编辑", "Edit in Prism")),
        new("pin", global::IRSnap.InterfaceLanguage.Text("贴图", "Pin")),
        new("save", global::IRSnap.InterfaceLanguage.Text("保存", "Save")),
        new("cancel", global::IRSnap.InterfaceLanguage.Text("取消", "Cancel"), Danger: true),
        new("copy", global::IRSnap.InterfaceLanguage.Text("完成复制", "Copy selection"), Primary: true)
    ];

    static string NameOf(string id) => Options.Commands.FirstOrDefault(c => c.Id == id)?.Title ?? id;

    static string ShortcutOf(string id)
    {
        var cmd = Options.Commands.FirstOrDefault(c => c.Id == id);
        if (cmd == null) return "";
        var b = Options.Current.Get(cmd);
        return b.Enabled && b.Key != Keys.None ? Bindings.Label(b.Key) : "";
    }

#if LAB
    public void TestEdit()
    {
        selected = true;
        area = new(0, 0, 600, 420);
        var p = new Point(155, 142);
        Command("rect"); EditDown(p); EditMove(new(361, 253)); EditUp();
        Command("pixel"); EditDown(new(85, 87)); EditMove(new(193, 216)); EditUp();
        Command("blur"); EditDown(new(82, 66)); EditMove(new(223, 198)); EditUp();
        Command("number"); EditDown(new(303, 227)); EditUp(); Command("undo"); Command("redo");
        if (marks.Count != 4) throw new Exception("redo");
        using var before = Render(true); using var after = Render();
        if (before.GetPixel(122, 127) == after.GetPixel(122, 127) || after.GetPixel(5, 5) != before.GetPixel(5, 5)) throw new Exception("flatten");
        after.Save("marks.png", ImageFormat.Png); before.Save("clean.png", ImageFormat.Png);
        Command("select"); EditDown(new(303, 227)); EditMove(new(308, 236)); EditUp();
        Command("remove"); if (marks.Count != 3) throw new Exception("delete");
    }
#endif

    void SetupTools() { Cursor = Cursors.Cross; }

    void CloseActiveMenus()
    {
        if (activeMoreMenu is { IsDisposed: false } m)
        {
            m.CloseMenu();
        }
        activeMoreMenu = null;
    }

    internal bool IsOverToolbarOrSubbar(Point p) =>
        (!bar.IsEmpty && bar.Contains(p)) || (!subBar.IsEmpty && subBar.Contains(p));

    internal string? HitToolbarButton(Point p)
    {
        foreach (var s in slots)
            if (s.bounds.Contains(p)) return s.key;
        return null;
    }

    internal string? HitSubbarControl(Point p)
    {
        foreach (var s in subSlots)
            if (s.bounds.Contains(p)) return s.key;
        return null;
    }

    internal bool UpdateToolHover(Point p, out Rectangle prevTooltip, out Rectangle nextTooltip)
    {
        prevTooltip = tooltipRect;
        nextTooltip = Rectangle.Empty;
        string? nextBar = HitToolbarButton(p);
        string? nextSub = nextBar == null ? HitSubbarControl(p) : null;
        if (nextBar != hoverButtonKey || nextSub != hoverSubKey)
        {
            hoverButtonKey = nextBar;
            hoverSubKey = nextSub;
            if (!string.IsNullOrEmpty(hoverButtonKey))
                ComputeHoverTooltip(hoverButtonKey, EffectiveDpi, out _, out nextTooltip);
            return true;
        }
        return false;
    }

    internal void InvalidateToolRegion(Rectangle prevTooltip = default, Rectangle nextTooltip = default)
    {
        int pad = SnapVisualTokens.ScaleInt(12, EffectiveDpi);
        Rectangle r = Rectangle.Empty;
        static Rectangle Combine(Rectangle acc, Rectangle add) =>
            add.IsEmpty ? acc : (acc.IsEmpty ? add : Rectangle.Union(acc, add));
        r = Combine(r, bar);
        r = Combine(r, subBar);
        r = Combine(r, tooltipRect);
        r = Combine(r, prevTooltip);
        r = Combine(r, nextTooltip);
        if (!r.IsEmpty) Invalidate(Rectangle.Intersect(ClientRectangle, Rectangle.Inflate(r, pad, pad)));
        else Invalidate();
    }

    void Remember()
    {
        if (undo.Count >= 50)
        {
            var recent = undo.Take(49).Reverse().ToArray();
            undo.Clear();
            foreach (var u in recent) undo.Push(u);
        }
        undo.Push(marks.ToArray());
        redo.Clear();
    }

    void Restore(Stack<Mark[]> from, Stack<Mark[]> to)
    {
        if (!from.TryPop(out var state)) return;
        to.Push(marks.ToArray());
        marks.Clear();
        marks.AddRange(state);
        index = -1;
    }

    bool ResetTool()
    {
        if (tool == "select" && index < 0) return false;
        tool = "select";
        index = -1;
        UpdateCursor(point);
        Invalidate();
        return true;
    }

    bool EditDown(Point p)
    {
        CloseActiveMenus();
        foreach (var entry in slots)
            if (entry.bounds.Contains(p))
            {
                Command(entry.key);
                return true;
            }
        foreach (var sub in subSlots)
            if (sub.bounds.Contains(p))
            {
                sub.action();
                Invalidate();
                return true;
            }
        if (IsOverToolbarOrSubbar(p)) return true;
        return StartMark(p);
    }

    void PaintMarks(Graphics g, bool masksOnly = false)
    {
        g.SmoothingMode = SmoothingMode.AntiAlias;
        g.InterpolationMode = InterpolationMode.NearestNeighbor;
        g.PixelOffsetMode = PixelOffsetMode.Half;
        for (int i = 0; i < marks.Count + (editing != null && drawing ? 1 : 0); i++)
        {
            var m = editing != null && (drawing ? i == marks.Count : i == index) ? editing : marks[i];
            if (masksOnly && m.Kind is not ("pixel" or "smudge" or "blur")) continue;
            var color = Color.FromArgb(m.Kind == "highlight" ? m.Alpha / 3 : m.Alpha, m.Ink);
            using var pen = new Pen(color, m.Kind == "highlight" ? m.Weight * 5 : m.Weight)
            {
                LineJoin = LineJoin.Round,
                StartCap = LineCap.Round,
                EndCap = LineCap.Round
            };
            using var brush = new SolidBrush(color);
            var box = m.Widths == null ? m.Box : Rectangle.Empty;
            switch (m.Kind)
            {
                case "rect":
                    if (m.Filled) g.FillRectangle(brush, box);
                    else g.DrawRectangle(pen, box);
                    break;
                case "ellipse":
                    if (box.Width > 0 && box.Height > 0)
                    {
                        if (m.Filled) g.FillEllipse(brush, box);
                        else g.DrawEllipse(pen, box);
                    }
                    break;
                case "arrow":
                    float dx = m.B.X - m.A.X, dy = m.B.Y - m.A.Y;
                    float dist = MathF.Sqrt(dx * dx + dy * dy);
                    if (dist > 0)
                    {
                        float len = Math.Min(dist, m.Weight * 5f);
                        float x = dx / dist * len, y = dy / dist * len;
                        var root = new PointF(m.B.X - x, m.B.Y - y);
                        if (len < dist) g.DrawLine(pen, m.A, root);
                        g.FillPolygon(brush, new PointF[] { m.B,
                            new(root.X - y * .4f, root.Y + x * .4f),
                            new(root.X + y * .4f, root.Y - x * .4f) });
                    }
                    break;
                case "pen":
                case "highlight":
                case "smudge":
                    PaintStroke(g, m, brush);
                    break;
                case "text":
                case "number":
                    using (var font = LabelFont(m))
                    {
                        if (m.Kind == "number")
                        {
                            g.FillEllipse(brush, box);
                            using var fmt = new StringFormat { Alignment = StringAlignment.Center, LineAlignment = StringAlignment.Center };
                            g.DrawString(m.Text, font, Brushes.White, box, fmt);
                        }
                        else
                        {
                            using var format = TextLayout(m);
                            var prior = g.TextRenderingHint;
                            g.TextRenderingHint = System.Drawing.Text.TextRenderingHint.AntiAlias;
                            g.DrawString(m.Text,font,brush,box,format);
                            g.TextRenderingHint = prior;
                        }
                    }
                    break;
                case "pixel":
                    using (var texture = MosaicTexture(m.Block)) g.FillRectangle(texture, box);
                    break;
                case "blur":
                    box = Rectangle.Intersect(box, new(Point.Empty, image.Size));
                    if (box.Width < 1 || box.Height < 1) break;
                    int k = Math.Max(6, m.Weight * 3);
                    using (var small = new Bitmap(Math.Max(1, box.Width / k), Math.Max(1, box.Height / k)))
                    {
                        using (var sg = Graphics.FromImage(small))
                        {
                            sg.InterpolationMode = InterpolationMode.HighQualityBilinear;
                            sg.DrawImage(image, new Rectangle(Point.Empty, small.Size), box, GraphicsUnit.Pixel);
                        }
                        var state = g.Save();
                        g.InterpolationMode = InterpolationMode.HighQualityBicubic;
                        g.PixelOffsetMode = PixelOffsetMode.Half;
                        using var attr = new ImageAttributes();
                        attr.SetWrapMode(WrapMode.TileFlipXY);
                        g.DrawImage(small, box, 0, 0, small.Width, small.Height, GraphicsUnit.Pixel, attr);
                        g.Restore(state);
                    }
                    break;
            }
        }
    }

    private bool ShouldShowSubbar =>
        editing == null && ((tool != "select") || (index >= 0 && index < marks.Count));

    void PaintTools(Graphics g, int dpi)
    {
        var p = SnapVisualTokens.Current;
        if (tool == "select" && index >= 0 && index < marks.Count)
            PaintHandles(g, editing ?? marks[index], dpi, p);

        slots.Clear();
        subSlots.Clear();
        bar = Rectangle.Empty;
        subBar = Rectangle.Empty;
        tooltipRect = Rectangle.Empty;
        if (editing != null) return;

        // Determine active monitor bounds clamped strictly to captured image bounds
        var centerScreen = new Point(desktop.X + area.X + area.Width / 2, desktop.Y + area.Y + area.Height / 2);
        var monBounds = Screen.FromPoint(centerScreen).Bounds;
        var imgRect = new Rectangle(Point.Empty, image.Size);
        var localMon = Rectangle.Intersect(
            new Rectangle(monBounds.X - desktop.X, monBounds.Y - desktop.Y, monBounds.Width, monBounds.Height),
            imgRect);
        if (localMon.Width <= 0 || localMon.Height <= 0) localMon = imgRect;

        // Toolbar geometry: 42 dip height, 32x32 dip hit targets, 18 dip crisp vector icons
        int barH = SnapVisualTokens.ScaleInt(42, dpi);
        int padX = SnapVisualTokens.ScaleInt(6, dpi);
        int btnW = SnapVisualTokens.ScaleInt(32, dpi);
        int primaryW = SnapVisualTokens.ScaleInt(40, dpi);
        int btnH = SnapVisualTokens.ScaleInt(32, dpi);
        int gap = SnapVisualTokens.ScaleInt(2, dpi);
        int sepW = SnapVisualTokens.ScaleInt(11, dpi);
        int iconSz = SnapVisualTokens.ScaleInt(18, dpi);

        // Compute ideal width & gracefully compress on ultra-narrow displays
        int sepCount = MainBarItems.Count(i => i.SepAfter);
        int idealW = padX * 2 + (MainBarItems.Length - 1) * btnW + primaryW + (MainBarItems.Length - 1) * gap + sepCount * sepW;
        int maxAllowW = Math.Max(220, localMon.Width - SnapVisualTokens.ScaleInt(16, dpi));
        if (idealW > maxAllowW)
        {
            float ratio = maxAllowW / (float)idealW;
            btnW = Math.Max(20, (int)(btnW * ratio));
            primaryW = Math.Max(24, (int)(primaryW * ratio));
            sepW = Math.Max(6, (int)(sepW * ratio));
            padX = Math.Max(3, (int)(padX * ratio));
            iconSz = Math.Max(14, (int)(iconSz * ratio));
            idealW = padX * 2 + (MainBarItems.Length - 1) * btnW + primaryW + (MainBarItems.Length - 1) * gap + sepCount * sepW;
        }

        bool showSub = ShouldShowSubbar;
        int subH = SnapVisualTokens.ScaleInt(36, dpi);
        int subGap = SnapVisualTokens.ScaleInt(6, dpi);
        int totalStackH = showSub ? barH + subGap + subH : barH;
        int margin = SnapVisualTokens.ScaleInt(8, dpi);

        // Vertical placement: prefer below selection -> flip above near bottom edge -> tuck inside near full-screen
        bool placedAbove = false;
        int barY;
        if (area.Bottom + margin + totalStackH <= localMon.Bottom - margin)
        {
            barY = area.Bottom + margin;
        }
        else if (area.Top - margin - totalStackH >= localMon.Top + margin)
        {
            barY = area.Top - margin - barH;
            placedAbove = true;
        }
        else
        {
            // Fullscreen / ultra-tall selection: tuck neatly inside bottom edge
            barY = Math.Min(area.Bottom, localMon.Bottom) - margin - barH;
            if (showSub) placedAbove = true;
        }

        // Horizontal placement: right-align to selection, clamped cleanly inside active monitor
        int barX = Math.Clamp(area.Right - idealW, localMon.Left + margin, Math.Max(localMon.Left + margin, localMon.Right - idealW - margin));
        bar = new Rectangle(barX, Math.Clamp(barY, localMon.Top + margin, Math.Max(localMon.Top + margin, localMon.Bottom - barH - margin)), idealW, barH);
        lastLocalMon = localMon;
        lastPlacedAbove = placedAbove;

        float barRad = SnapVisualTokens.Scale(10f, dpi);
        SnapVisualTokens.PaintSoftShadow(g, bar, barRad, dpi, p);

        using (var bgPath = SnapVisualTokens.RoundedRect(bar, barRad))
        using (var bgBrush = new SolidBrush(p.Surface))
        using (var borderPen = new Pen(p.Border, 1f))
        {
            g.FillPath(bgBrush, bgPath);
            g.DrawPath(borderPen, bgPath);
        }

        int cx = bar.X + padX;
        int cy = bar.Y + (barH - btnH) / 2;
        float btnRad = SnapVisualTokens.Scale(7f, dpi);

        foreach (var item in MainBarItems)
        {
            int w = item.Primary ? primaryW : btnW;
            var rect = new Rectangle(cx, cy, w, btnH);
            bool active = tool == item.Key || (item.Key == "more" && tool is "highlight" or "number" or "blur");
            bool hovered = hoverButtonKey == item.Key;
            bool disabled = item.Key == "undo" && undo.Count == 0;

            if (item.Primary)
            {
                using var bp = SnapVisualTokens.RoundedRect(rect, btnRad);
                using var bb = new SolidBrush(hovered ? p.AccentHover : p.Accent);
                g.FillPath(bb, bp);
            }
            else if (active)
            {
                using var bp = SnapVisualTokens.RoundedRect(rect, btnRad);
                using var bb = new SolidBrush(p.ActiveBg);
                g.FillPath(bb, bp);
            }
            else if (hovered && !disabled)
            {
                using var bp = SnapVisualTokens.RoundedRect(rect, btnRad);
                using var bb = new SolidBrush(item.Danger ? p.DangerHoverBg : p.HoverBg);
                g.FillPath(bb, bp);
            }

            Color ic = item.Primary
                ? p.AccentInk
                : disabled
                    ? p.InkMuted
                    : active
                        ? p.ActiveInk
                        : (item.Danger && hovered)
                            ? p.DangerInk
                            : p.InkPrimary;

            var ir = new RectangleF(rect.X + (rect.Width - iconSz) * 0.5f, rect.Y + (rect.Height - iconSz) * 0.5f, iconSz, iconSz);
            SnapVectorIcons.Draw(g, item.Key, ir, ic, item.Primary ? 2.0f : 1.72f);
            slots.Add((item.Key, rect));
            cx += w + gap;

            if (item.SepAfter)
            {
                int sx = cx + sepW / 2 - gap / 2;
                int sy1 = bar.Y + SnapVisualTokens.ScaleInt(11, dpi);
                int sy2 = bar.Bottom - SnapVisualTokens.ScaleInt(11, dpi);
                using var sp = new Pen(p.Separator, 1f);
                g.DrawLine(sp, sx, sy1, sx, sy2);
                cx += sepW;
            }
        }

        // On-demand compact attribute sub-toolbar (only when an annotation tool or mark is active)
        if (showSub)
        {
            PaintSubToolbar(g, dpi, p, localMon, placedAbove, subH, subGap, margin);
        }

        // Crisp floating hover tooltip (shows action name + live shortcut)
        if (!string.IsNullOrEmpty(hoverButtonKey))
        {
            PaintHoverTooltip(g, dpi, p, localMon, placedAbove);
        }
    }

    private void PaintSubToolbar(Graphics g, int dpi, SnapPalette p, Rectangle localMon, bool placedAbove, int subH, int subGap, int margin)
    {
        string activeKind = index >= 0 && index < marks.Count ? marks[index].Kind : tool;
        bool hasShapeFill = activeKind is "rect" or "ellipse";
        bool hasColor = activeKind is not ("pixel" or "blur");

        int padX = SnapVisualTokens.ScaleInt(10, dpi);
        int dotBtn = SnapVisualTokens.ScaleInt(24, dpi);
        int dotGap = SnapVisualTokens.ScaleInt(4, dpi);
        int sepW = SnapVisualTokens.ScaleInt(13, dpi);
        int swatchBtn = SnapVisualTokens.ScaleInt(22, dpi);
        int swatchGap = SnapVisualTokens.ScaleInt(5, dpi);

        // 3 size dots + optional fill toggle + 6 curated color swatches + custom picker
        int w = padX * 2 + 3 * dotBtn + 2 * dotGap;
        if (hasShapeFill) w += sepW + dotBtn;
        if (hasColor) w += sepW + SnapVisualTokens.Swatches.Length * swatchBtn + (SnapVisualTokens.Swatches.Length - 1) * swatchGap + swatchGap + dotBtn;

        bool pixelTools = activeKind is "pixel" or "smudge";
        if (activeKind == "text") w = SnapVisualTokens.ScaleInt(300,dpi);
        if (pixelTools) w = SnapVisualTokens.ScaleInt((index >= 0 ? activeKind == "pixel" : pixelRect) ? 272 : 390, dpi);
        int sx = Math.Clamp(bar.X, localMon.Left + margin, Math.Max(localMon.Left + margin, localMon.Right - w - margin));
        int sy = placedAbove ? bar.Top - subGap - subH : bar.Bottom + subGap;
        sy = Math.Clamp(sy, localMon.Top + margin, Math.Max(localMon.Top + margin, localMon.Bottom - subH - margin));
        subBar = new Rectangle(sx, sy, w, subH);

        float rad = SnapVisualTokens.Scale(9f, dpi);
        SnapVisualTokens.PaintSoftShadow(g, subBar, rad, dpi, p);
        using (var bgPath = SnapVisualTokens.RoundedRect(subBar, rad))
        using (var bgBrush = new SolidBrush(p.Surface))
        using (var borderPen = new Pen(p.Border, 1f))
        {
            g.FillPath(bgBrush, bgPath);
            g.DrawPath(borderPen, bgPath);
        }

        int cx = subBar.X + padX;
        int midY = subBar.Y + subH / 2;

        if (activeKind == "text") { PaintTypeControls(g,dpi,p); return; }
        if (pixelTools) { PaintPixelControls(g, dpi, p); return; }

        // 3 stroke/size presets
        (int val, float radiusDip, string key)[] sizes = [(2, 3.0f, "sz-s"), (4, 4.6f, "sz-m"), (8, 6.4f, "sz-l")];
        foreach (var (val, rDip, key) in sizes)
        {
            var r = new Rectangle(cx, midY - dotBtn / 2, dotBtn, dotBtn);
            bool sel = weight == val;
            bool hov = hoverSubKey == key;
            if (sel || hov)
            {
                using var hp = SnapVisualTokens.RoundedRect(r, SnapVisualTokens.Scale(6f, dpi));
                using var hb = new SolidBrush(sel ? p.ActiveBg : p.HoverBg);
                g.FillPath(hb, hp);
            }
            float rd = SnapVisualTokens.Scale(rDip, dpi);
            using var db = new SolidBrush(sel ? p.ActiveInk : p.InkSecondary);
            g.FillEllipse(db, r.X + r.Width * 0.5f - rd, r.Y + r.Height * 0.5f - rd, rd * 2f, rd * 2f);
            subSlots.Add((key, r, () => ApplyStyleChange(newWeight: val)));
            cx += dotBtn + dotGap;
        }
        cx -= dotGap;

        if (hasShapeFill)
        {
            DrawSubSep(g, cx + sepW / 2, subBar, dpi, p);
            cx += sepW;
            var r = new Rectangle(cx, midY - dotBtn / 2, dotBtn, dotBtn);
            bool hov = hoverSubKey == "toggle-fill";
            if (filledShape || hov)
            {
                using var hp = SnapVisualTokens.RoundedRect(r, SnapVisualTokens.Scale(6f, dpi));
                using var hb = new SolidBrush(filledShape ? p.ActiveBg : p.HoverBg);
                g.FillPath(hb, hp);
            }
            int isz = SnapVisualTokens.ScaleInt(15, dpi);
            SnapVectorIcons.Draw(g, filledShape ? "rect-filled" : "rect",
                new RectangleF(r.X + (r.Width - isz) * 0.5f, r.Y + (r.Height - isz) * 0.5f, isz, isz),
                filledShape ? p.ActiveInk : p.InkSecondary, 1.6f);
            subSlots.Add(("toggle-fill", r, () =>
            {
                filledShape = !filledShape;
                ApplyStyleChange(newFilled: filledShape);
            }));
            cx += dotBtn;
        }

        if (hasColor)
        {
            DrawSubSep(g, cx + sepW / 2, subBar, dpi, p);
            cx += sepW;
            for (int i = 0; i < SnapVisualTokens.Swatches.Length; i++)
            {
                var sw = SnapVisualTokens.Swatches[i];
                if (i == 5 && p.Dark) sw = Color.FromArgb(245, 247, 252); // White ink swatch in dark theme
                string key = $"color-{i}";
                var r = new Rectangle(cx, midY - swatchBtn / 2, swatchBtn, swatchBtn);
                bool sel = ink.ToArgb() == sw.ToArgb();
                float dotD = SnapVisualTokens.Scale(sel ? 14f : 12.5f, dpi);
                if (sel)
                {
                    using var ring = new Pen(p.Accent, SnapVisualTokens.Scale(1.6f, dpi));
                    g.DrawEllipse(ring, r.X + 1.5f, r.Y + 1.5f, r.Width - 3f, r.Height - 3f);
                }
                using var sb = new SolidBrush(sw);
                using var edgePen = new Pen(Color.FromArgb(55, p.Dark ? Color.White : Color.Black), 1f);
                float ox = r.X + (r.Width - dotD) * 0.5f, oy = r.Y + (r.Height - dotD) * 0.5f;
                g.FillEllipse(sb, ox, oy, dotD, dotD);
                g.DrawEllipse(edgePen, ox, oy, dotD, dotD);
                Color captured = sw;
                subSlots.Add((key, r, () => ApplyStyleChange(newInk: captured)));
                cx += swatchBtn + swatchGap;
            }

            // Custom palette dialog trigger
            var palRect = new Rectangle(cx, midY - dotBtn / 2, dotBtn, dotBtn);
            if (hoverSubKey == "color-custom")
            {
                using var hp = SnapVisualTokens.RoundedRect(palRect, SnapVisualTokens.Scale(6f, dpi));
                using var hb = new SolidBrush(p.HoverBg);
                g.FillPath(hb, hp);
            }
            int psz = SnapVisualTokens.ScaleInt(15, dpi);
            SnapVectorIcons.Draw(g, "palette",
                new RectangleF(palRect.X + (palRect.Width - psz) * 0.5f, palRect.Y + (palRect.Height - psz) * 0.5f, psz, psz),
                p.InkSecondary, 1.6f);
            subSlots.Add(("color-custom", palRect, () =>
            {
                using var d = new ColorDialog { Color = ink, FullOpen = true };
                if (d.ShowDialog(this) == DialogResult.OK) ApplyStyleChange(newInk: d.Color);
            }));
        }
    }

    private static void DrawSubSep(Graphics g, int x, Rectangle container, int dpi, SnapPalette p)
    {
        int pad = SnapVisualTokens.ScaleInt(9, dpi);
        using var sp = new Pen(p.Separator, 1f);
        g.DrawLine(sp, x, container.Top + pad, x, container.Bottom - pad);
    }

    private void ApplyStyleChange(Color? newInk = null, int? newWeight = null, int? newAlpha = null, bool? newFilled = null)
    {
        if (newInk.HasValue) ink = newInk.Value;
        if (newWeight.HasValue) weight = newWeight.Value;
        if (newAlpha.HasValue) alpha = newAlpha.Value;
        if (newFilled.HasValue) filledShape = newFilled.Value;
        if (index >= 0 && index < marks.Count)
        {
            Remember();
            marks[index] = marks[index] with { Ink = ink, Weight = weight, Alpha = alpha, Filled = filledShape };
        }
    }

    private bool ComputeHoverTooltip(string? key, int dpi, out string text, out Rectangle rect)
    {
        text = "";
        rect = Rectangle.Empty;
        if (string.IsNullOrEmpty(key) || bar.IsEmpty) return false;
        var item = MainBarItems.FirstOrDefault(i => i.Key == key);
        var slot = slots.FirstOrDefault(s => s.key == key);
        if (item == null || slot.bounds.IsEmpty) return false;

        var mon = lastLocalMon.IsEmpty ? new Rectangle(Point.Empty, image.Size) : lastLocalMon;
        string sc = ShortcutOf(item.Key);
        text = string.IsNullOrEmpty(sc) ? item.Label : $"{item.Label}  {sc}";
        var font = GetTipFont(dpi);
        var sz = TextRenderer.MeasureText(text, font, Size.Empty, TextFormatFlags.NoPadding | TextFormatFlags.SingleLine);
        int padX = SnapVisualTokens.ScaleInt(16, dpi);
        int padY = SnapVisualTokens.ScaleInt(10, dpi);
        int tw = sz.Width + padX;
        int th = Math.Max(SnapVisualTokens.ScaleInt(24, dpi), sz.Height + padY);
        int gap = SnapVisualTokens.ScaleInt(6, dpi);
        int edgePad = SnapVisualTokens.ScaleInt(6, dpi);

        int minX = mon.Left + edgePad;
        int maxX = Math.Max(minX, mon.Right - tw - edgePad);
        int tx = Math.Clamp(slot.bounds.X + slot.bounds.Width / 2 - tw / 2, minX, maxX);

        // Place tooltip on the opposite side of subBar when possible, falling back cleanly if clipped by monitor edge
        bool preferBelow = lastPlacedAbove || (!subBar.IsEmpty && subBar.Top < bar.Top);
        int aboveY = bar.Top - gap - th;
        int belowY = bar.Bottom + gap;
        bool fitsAbove = aboveY >= mon.Top + edgePad && (subBar.IsEmpty || aboveY + th <= subBar.Top - 2 || subBar.Top >= bar.Top);
        bool fitsBelow = belowY + th <= mon.Bottom - edgePad && (subBar.IsEmpty || belowY >= subBar.Bottom + 2 || subBar.Bottom <= bar.Bottom);

        int ty;
        if (preferBelow)
            ty = fitsBelow ? belowY : (fitsAbove ? aboveY : Math.Clamp(belowY, mon.Top + edgePad, Math.Max(mon.Top + edgePad, mon.Bottom - th - edgePad)));
        else
            ty = fitsAbove ? aboveY : (fitsBelow ? belowY : Math.Clamp(aboveY, mon.Top + edgePad, Math.Max(mon.Top + edgePad, mon.Bottom - th - edgePad)));

        rect = new Rectangle(tx, ty, tw, th);
        return true;
    }

    private void PaintHoverTooltip(Graphics g, int dpi, SnapPalette p, Rectangle localMon, bool placedAbove)
    {
        lastLocalMon = localMon;
        lastPlacedAbove = placedAbove;
        if (!ComputeHoverTooltip(hoverButtonKey, dpi, out var text, out var rect))
        {
            tooltipRect = Rectangle.Empty;
            return;
        }
        tooltipRect = rect;
        var font = GetTipFont(dpi);
        g.SmoothingMode = SmoothingMode.AntiAlias;
        using var path = SnapVisualTokens.RoundedRect(tooltipRect, SnapVisualTokens.Scale(6f, dpi));
        using var bg = new SolidBrush(p.TooltipBg);
        using var border = new Pen(p.TooltipBorder, 1f);
        g.FillPath(bg, path);
        g.DrawPath(border, path);
        TextRenderer.DrawText(g, text, font, tooltipRect, p.TooltipInk,
            TextFormatFlags.HorizontalCenter | TextFormatFlags.VerticalCenter | TextFormatFlags.NoPadding | TextFormatFlags.SingleLine);
    }

    void ShowMoreMenu()
    {
        CloseActiveMenus();
        var moreSlot = slots.FirstOrDefault(s => s.key == "more");
        var anchorPt = moreSlot.bounds.IsEmpty
            ? new Point(desktop.X + bar.X + bar.Width / 2, desktop.Y + bar.Y)
            : new Point(desktop.X + moreSlot.bounds.X, desktop.Y + moreSlot.bounds.Bottom + 6);

        var entries = new List<FluentMenuEntry>
        {
            new(global::IRSnap.InterfaceLanguage.Text("荧光笔", "Highlighter"), "highlight", ShortcutOf("highlight"), () => Command("highlight"), Checked: tool == "highlight"),
            new(global::IRSnap.InterfaceLanguage.Text("序号标注", "Number label"), "number", ShortcutOf("number"), () => Command("number"), Checked: tool == "number"),
            new(global::IRSnap.InterfaceLanguage.Text("高斯模糊", "Gaussian blur"), "blur", ShortcutOf("blur"), () => Command("blur"), Checked: tool == "blur"),
            new(null, IsSeparator: true),
            new(global::IRSnap.InterfaceLanguage.Text("重做", "Redo"), "redo", ShortcutOf("redo"), () => Command("redo"), Enabled: redo.Count > 0),
            new(global::IRSnap.InterfaceLanguage.Text("删除选中标注", "Delete markup"), "remove", ShortcutOf("remove"), () => Command("remove"), Enabled: index >= 0, Danger: true),
            new(null, IsSeparator: true),
            new(global::IRSnap.InterfaceLanguage.Text("选择全屏", "Select screen"), "whole", ShortcutOf("whole"), () => Command("whole")),
            new(global::IRSnap.InterfaceLanguage.Text("保存无标注图（保留遮挡）", "Save without markup, keeping masks"), "save", ShortcutOf("original"), () => Command("original")),
            new(global::IRSnap.InterfaceLanguage.Text("保存并加入 IR 素材库", "Save to IR library"), "library", ShortcutOf("library"), () => Command("library")),
            new(global::IRSnap.InterfaceLanguage.Text("在 Prism 中继续编辑", "Edit in Prism"), "prism", "", () => Command("prism")),
            new(global::IRSnap.InterfaceLanguage.Text("发送到格式工坊", "Send to Forge"), "forge", ShortcutOf("forge"), () => Command("forge"))
        };

        activeMoreMenu = new IrFluentMenu(entries);
        activeMoreMenu.FormClosed += (_, _) => activeMoreMenu = null;
        activeMoreMenu.ShowAt(anchorPt);
    }

    void Command(string id)
    {
        if (id == "cancel")
        {
            CloseActiveMenus();
            if (AbortDraft()) return;
            ReleaseGesture(true);
            Close();
            Native.ResetDefaultCursor();
            return;
        }
        if (down || editing != null) return;
        if (tools.Contains(id))
        {
            selected = true;
            // Clicking the currently active drawing tool toggles back to free selection/move mode
            tool = tool == id && id != "select" ? "select" : id;
            index = -1;
            UpdateCursor(point);
        }
        else switch (id)
        {
            case "cancel":
                Capture = false;
                Cursor = Cursors.Default;
                Native.ResetDefaultCursor();
                Close();
                return;
            case "more":
                ShowMoreMenu();
                return;
            case "whole":
                selected = true;
                area = new(Point.Empty, image.Size);
                break;
            case "target":
                child = !child;
                selected = false;
                slots.Clear();
                subSlots.Clear();
                Hover(new(point.X + desktop.X, point.Y + desktop.Y));
                break;
            case "undo":
                Restore(undo, redo);
                break;
            case "redo":
                Restore(redo, undo);
                break;
            case "remove":
                if (index >= 0) { Remember(); marks.RemoveAt(index); index = -1; }
                break;
            case "hex":
            case "rgb":
                var c = FastPixel(point.X, point.Y);
                string hex = $"#{c.R:X2}{c.G:X2}{c.B:X2}";
                string text = id == "hex" ? hex : $"rgb({c.R}, {c.G}, {c.B})";
                var opts = Options.Current;
#if !LAB
                try { Clipboard.SetText(text); }
                catch { MessageBox.Show(this, global::IRSnap.InterfaceLanguage.Text("剪贴板忙，请重试", "Clipboard busy. Retry."), "IR Studio"); return; }
#endif
                opts.Colors.Remove(c.ToArgb());
                opts.Colors.Insert(0, c.ToArgb());
                opts.Colors = opts.Colors.Take(12).ToList();
                var pt = new Point(desktop.X + point.X, desktop.Y + point.Y);
                Capture = false;
                Cursor = Cursors.Default;
                Native.ResetDefaultCursor();
                Close();
                SnapToast.ShowBrief((global::IRSnap.InterfaceLanguage.English ? $"Copied {text}" : $"已复制色值 {text}"), "palette", pt);
                return;
            default:
                Finish(id);
                return;
        }
        Invalidate();
    }

    protected override bool ProcessCmdKey(ref Message msg, Keys key)
    {
        if (editor != null)
        {
            if (key == Keys.Escape || key == (Keys.Control | Keys.Enter))
            {
                EndText(key != Keys.Escape);
                return true;
            }
            return base.ProcessCmdKey(ref msg, key);
        }
        if (key == Keys.Escape && AbortDraft()) return true;
        if (Options.Current.Match("截图", key) is string id)
        {
            Command(id);
            return true;
        }
        return base.ProcessCmdKey(ref msg, key);
    }
}

internal static class Theme
{
    internal static bool Dark => SnapVisualTokens.IsDark;
}
