using System.Drawing.Drawing2D;
using System.Runtime.InteropServices;

namespace IRSnap;

internal sealed record FluentMenuMusicCard(
    string Title,
    string Artist,
    bool Playing,
    Image? Cover,
    Action OnPrev,
    Action OnTogglePlay,
    Action OnNext,
    Action? OnOpenStage = null
);

internal sealed record FluentMenuOpacityStrip(
    int CurrentPercent,
    int[] Presets,
    Action<int> OnSelect
);

internal sealed record FluentMenuEntry(
    string? Label,
    string? IconId = null,
    string? Shortcut = null,
    Action? OnClick = null,
    bool IsSeparator = false,
    bool Checked = false,
    bool Danger = false,
    bool Enabled = true,
    string? Badge = null,
    FluentMenuMusicCard? MusicCard = null,
    FluentMenuOpacityStrip? OpacityStrip = null
);

/// <summary>
/// IR Studio DESIGN-04 统一轻量原生 Win11 Fluent 自绘弹出菜单。
/// 纯 WinForms + GDI+，零 WebView2 依赖，支持深浅色、高 DPI、四边任务栏定位、
/// 点击外部关闭、不抢占第三方窗口焦点（WS_EX_NOACTIVATE）以及音乐迷你控制卡。
/// </summary>
internal sealed class IrFluentMenu : Form
{
    private const int DwmwaWindowCornerPreference = 33;
    private const int DwmwcpRound = 2;
    private const int WsExNoActivate = 0x08000000;
    private const int WsExToolWindow = 0x00000080;
    private const int WsExTopMost = 0x00000008;
    private const int WmMouseActivate = 0x0021;
    private const int MaNoActivate = 3;

    [DllImport("dwmapi.dll")]
    private static extern int DwmSetWindowAttribute(nint hwnd, int attr, ref int value, int size);

    [DllImport("user32.dll")]
    private static extern short GetAsyncKeyState(int vKey);

    private readonly List<FluentMenuEntry> _entries;
    private readonly List<(int Index, Rectangle Bounds)> _hitRows = [];
    private readonly List<(string Key, Rectangle Bounds, Action Action)> _subButtons = [];
    private readonly System.Windows.Forms.Timer _outsideWatcher;
    private int _hoverRow = -1;
    private string? _hoverSub;
    private ToolTip? _musicTip;
    private bool? _playing;

    internal string? MusicTip(string? key) => key switch
        {
            "music-prev"=>NativeStrings.Get("上一首"),
            "music-play"=>NativeStrings.Get(_playing==true ? "暂停" : "播放"),
            "music-next"=>NativeStrings.Get("下一首"),
            "music-stage"=>NativeStrings.Get("打开音乐台"),
            _=>null
        };
    private void UpdateMusicTip(string? key)
    {
        var text=MusicTip(key);
        if(text==null && _musicTip==null)return;
        _musicTip??=new ToolTip {ShowAlways=true};
        _musicTip.SetToolTip(this,text??string.Empty);
    }
    private bool _prevLeftDown, _prevRightDown;
    private bool _closing;

    internal IrFluentMenu(IEnumerable<FluentMenuEntry> entries)
    {
        _entries = entries.ToList();
        FormBorderStyle = FormBorderStyle.None;
        StartPosition = FormStartPosition.Manual;
        ShowInTaskbar = false;
        TopMost = true;
        DoubleBuffered = true;
        AutoScaleMode = AutoScaleMode.None;
        KeyPreview = true;
        Padding = Padding.Empty;

        _outsideWatcher = new System.Windows.Forms.Timer { Interval = 24 };
        _outsideWatcher.Tick += CheckOutsideClick;
        _prevLeftDown = (GetAsyncKeyState(0x01) & 0x8000) != 0;
        _prevRightDown = (GetAsyncKeyState(0x02) & 0x8000) != 0;
    }

    protected override bool ShowWithoutActivation => true;

    protected override CreateParams CreateParams
    {
        get
        {
            var cp = base.CreateParams;
            cp.ExStyle |= WsExNoActivate | WsExToolWindow | WsExTopMost;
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

    protected override void WndProc(ref Message m)
    {
        if (m.Msg == WmMouseActivate)
        {
            m.Result = (nint)MaNoActivate;
            return;
        }
        base.WndProc(ref m);
    }

    internal void ShowAt(Point screenAnchor)
    {
        var screen = Screen.FromPoint(screenAnchor);
        int dpi = DeviceDpi;
        var size = MeasureLayout(dpi);
        Size = size;

        // Smart 4-edge positioning within monitor working area (works for bottom/top/left/right taskbars)
        var wa = screen.WorkingArea;
        int margin = SnapVisualTokens.ScaleInt(8, dpi);
        int x = screenAnchor.X;
        int y = screenAnchor.Y;

        if (x + size.Width > wa.Right - margin) x = screenAnchor.X - size.Width;
        if (y + size.Height > wa.Bottom - margin) y = screenAnchor.Y - size.Height;
        x = Math.Clamp(x, wa.Left + margin, Math.Max(wa.Left + margin, wa.Right - size.Width - margin));
        y = Math.Clamp(y, wa.Top + margin, Math.Max(wa.Top + margin, wa.Bottom - size.Height - margin));

        Location = new Point(x, y);
        ApplyClipRegion(dpi);
        Show();
        _outsideWatcher.Start();
    }

    internal Bitmap RenderPreviewBitmap(int dpi = 96)
    {
        var size = MeasureLayout(dpi);
        var bmp = new Bitmap(size.Width, size.Height, System.Drawing.Imaging.PixelFormat.Format32bppArgb);
        using var g = Graphics.FromImage(bmp);
        g.Clear(Color.Transparent);
        PaintMenu(g, new Rectangle(Point.Empty, size), dpi);
        return bmp;
    }

    private void ApplyClipRegion(int dpi)
    {
        float rad = SnapVisualTokens.Scale(10f, dpi);
        using var path = SnapVisualTokens.RoundedRect(new RectangleF(0, 0, Width, Height), rad);
        Region?.Dispose();
        Region = new Region(path);
    }

    private static Font MakeFont(string family, float dipSize, int dpi, FontStyle style = FontStyle.Regular) =>
        new(family, SnapVisualTokens.Scale(dipSize, dpi), style, GraphicsUnit.Pixel);

    private static float MeasureTextWidth(Graphics g, string text, Font font)
    {
        using var sf = new StringFormat(StringFormat.GenericTypographic) { FormatFlags = StringFormatFlags.MeasureTrailingSpaces };
        return g.MeasureString(text, font, int.MaxValue, sf).Width;
    }

    private static void DrawCrispText(Graphics g, string text, Font font, RectangleF rect, Color color, StringAlignment align = StringAlignment.Near)
    {
        using var brush = new SolidBrush(color);
        using var sf = new StringFormat(StringFormat.GenericTypographic)
        {
            Alignment = align,
            LineAlignment = StringAlignment.Center,
            Trimming = StringTrimming.EllipsisCharacter,
            FormatFlags = StringFormatFlags.NoWrap
        };
        g.DrawString(text, font, brush, rect, sf);
    }

    private Size MeasureLayout(int dpi)
    {
        int pad = SnapVisualTokens.ScaleInt(6, dpi);
        int minW = SnapVisualTokens.ScaleInt(236, dpi);
        int maxW = SnapVisualTokens.ScaleInt(296, dpi);
        int rowH = SnapVisualTokens.ScaleInt(34, dpi);
        int sepH = SnapVisualTokens.ScaleInt(9, dpi);
        int musicH = SnapVisualTokens.ScaleInt(64, dpi);
        int opacityH = SnapVisualTokens.ScaleInt(54, dpi);

        int width = minW;
        using var tmp = new Bitmap(1, 1);
        using var g = Graphics.FromImage(tmp);
        using var font = MakeFont(SnapVisualTokens.UiFontName, 12.6f, dpi);
        using var keyFont = MakeFont(SnapVisualTokens.MonoFontName, 11.2f, dpi);
        foreach (var e in _entries)
        {
            if (e.IsSeparator) continue;
            if (e.MusicCard != null) { width = Math.Max(width, SnapVisualTokens.ScaleInt(276, dpi)); continue; }
            if (e.OpacityStrip != null) { width = Math.Max(width, SnapVisualTokens.ScaleInt(250, dpi)); continue; }
            int labelW = (int)Math.Ceiling(MeasureTextWidth(g, e.Label ?? "", font));
            int keyW = string.IsNullOrEmpty(e.Shortcut) ? 0 : (int)Math.Ceiling(MeasureTextWidth(g, e.Shortcut, keyFont)) + SnapVisualTokens.ScaleInt(22, dpi);
            int badgeW = string.IsNullOrEmpty(e.Badge) ? 0 : (int)Math.Ceiling(MeasureTextWidth(g, e.Badge, keyFont)) + SnapVisualTokens.ScaleInt(18, dpi);
            int rowNeed = pad * 2 + SnapVisualTokens.ScaleInt(46, dpi) + labelW + keyW + badgeW + SnapVisualTokens.ScaleInt(18, dpi);
            width = Math.Max(width, Math.Min(maxW, rowNeed));
        }

        _hitRows.Clear();
        _subButtons.Clear();
        int y = pad;
        for (int i = 0; i < _entries.Count; i++)
        {
            var e = _entries[i];
            if (e.IsSeparator)
            {
                y += sepH;
                continue;
            }
            if (e.MusicCard is { } mc)
            {
                _playing ??= mc.Playing;
                var r = new Rectangle(pad, y, width - pad * 2, musicH);
                _hitRows.Add((i, r));
                int btnSz = SnapVisualTokens.ScaleInt(26, dpi);
                int btnGap = SnapVisualTokens.ScaleInt(3, dpi);
                int rightX = r.Right - SnapVisualTokens.ScaleInt(8, dpi);
                int by = r.Y + (r.Height - btnSz) / 2;
                var nextRect = new Rectangle(rightX - btnSz, by, btnSz, btnSz);
                var playRect = new Rectangle(nextRect.Left - btnGap - btnSz, by, btnSz, btnSz);
                var prevRect = new Rectangle(playRect.Left - btnGap - btnSz, by, btnSz, btnSz);
                _subButtons.Add(("music-prev", prevRect, mc.OnPrev));
                _subButtons.Add(("music-play", playRect, mc.OnTogglePlay));
                _subButtons.Add(("music-next", nextRect, mc.OnNext));
                if (mc.OnOpenStage != null)
                {
                    var infoRect = new Rectangle(r.X + SnapVisualTokens.ScaleInt(4, dpi), r.Y + SnapVisualTokens.ScaleInt(4, dpi), prevRect.Left - r.X - SnapVisualTokens.ScaleInt(8, dpi), r.Height - SnapVisualTokens.ScaleInt(8, dpi));
                    _subButtons.Add(("music-stage", infoRect, () => { mc.OnOpenStage(); CloseMenu(); }));
                }
                y += musicH + SnapVisualTokens.ScaleInt(4, dpi);
                continue;
            }
            if (e.OpacityStrip is { } op)
            {
                var r = new Rectangle(pad, y, width - pad * 2, opacityH);
                _hitRows.Add((i, r));
                int pillY = r.Y + SnapVisualTokens.ScaleInt(24, dpi);
                int pillH = SnapVisualTokens.ScaleInt(24, dpi);
                int innerX = r.X + SnapVisualTokens.ScaleInt(8, dpi);
                int innerW = r.Width - SnapVisualTokens.ScaleInt(16, dpi);
                int count = op.Presets.Length;
                int gap = SnapVisualTokens.ScaleInt(4, dpi);
                int pillW = Math.Max(20, (innerW - gap * (count - 1)) / Math.Max(1, count));
                for (int k = 0; k < count; k++)
                {
                    int pct = op.Presets[k];
                    var pr = new Rectangle(innerX + k * (pillW + gap), pillY, pillW, pillH);
                    _subButtons.Add(($"opacity-{pct}", pr, () => { op.OnSelect(pct); CloseMenu(); }));
                }
                y += opacityH + SnapVisualTokens.ScaleInt(2, dpi);
                continue;
            }
            var rowRect = new Rectangle(pad, y, width - pad * 2, rowH);
            _hitRows.Add((i, rowRect));
            y += rowH;
        }
        return new Size(width, y + pad);
    }

    protected override void OnPaint(PaintEventArgs e)
    {
        PaintMenu(e.Graphics, ClientRectangle, DeviceDpi);
    }

    private void PaintMenu(Graphics g, Rectangle bounds, int dpi)
    {
        var p = SnapVisualTokens.Current;
        g.SmoothingMode = SmoothingMode.AntiAlias;
        g.TextRenderingHint = System.Drawing.Text.TextRenderingHint.AntiAliasGridFit;

        float rad = SnapVisualTokens.Scale(10f, dpi);
        var panelRect = new RectangleF(bounds.X + 0.5f, bounds.Y + 0.5f, bounds.Width - 1f, bounds.Height - 1f);
        using (var bgPath = SnapVisualTokens.RoundedRect(panelRect, rad))
        using (var bgBrush = new SolidBrush(p.Surface))
        using (var borderPen = new Pen(p.Border, 1f))
        {
            g.FillPath(bgBrush, bgPath);
            g.DrawPath(borderPen, bgPath);
        }

        using var labelFont = MakeFont(SnapVisualTokens.UiFontName, 12.6f, dpi, FontStyle.Regular);
        using var boldFont = MakeFont(SnapVisualTokens.UiFontName, 12.4f, dpi, FontStyle.Bold);
        using var subFont = MakeFont(SnapVisualTokens.UiFontName, 11.0f, dpi, FontStyle.Regular);
        using var keyFont = MakeFont(SnapVisualTokens.MonoFontName, 11.0f, dpi, FontStyle.Regular);

        int pad = SnapVisualTokens.ScaleInt(6, dpi);
        int iconSz = SnapVisualTokens.ScaleInt(16, dpi);
        float itemRad = SnapVisualTokens.Scale(6.5f, dpi);

        // Draw separators
        int yCursor = pad;
        for (int i = 0; i < _entries.Count; i++)
        {
            var e = _entries[i];
            if (e.IsSeparator)
            {
                int sy = yCursor + SnapVisualTokens.ScaleInt(4, dpi);
                using var sp = new Pen(p.Separator, 1f);
                g.DrawLine(sp, bounds.X + SnapVisualTokens.ScaleInt(12, dpi), sy, bounds.Right - SnapVisualTokens.ScaleInt(12, dpi), sy);
                yCursor += SnapVisualTokens.ScaleInt(9, dpi);
                continue;
            }
            var hit = _hitRows.FirstOrDefault(h => h.Index == i);
            var r = hit.Bounds;
            if (e.MusicCard is { } mc)
            {
                yCursor = r.Bottom + SnapVisualTokens.ScaleInt(4, dpi);
                PaintMusicCard(g, r, mc, p, dpi, boldFont, subFont);
                continue;
            }
            if (e.OpacityStrip is { } op)
            {
                yCursor = r.Bottom + SnapVisualTokens.ScaleInt(2, dpi);
                PaintOpacityStrip(g, r, op, p, dpi, subFont, keyFont);
                continue;
            }
            yCursor = r.Bottom;

            bool hovered = _hoverRow == i && e.Enabled;
            if (hovered)
            {
                using var hp = SnapVisualTokens.RoundedRect(r, itemRad);
                using var hb = new SolidBrush(e.Danger ? p.DangerHoverBg : p.HoverBg);
                g.FillPath(hb, hp);
            }

            Color fg = !e.Enabled ? p.InkMuted : e.Danger ? p.DangerInk : p.InkPrimary;
            Color iconColor = !e.Enabled ? p.InkMuted : e.Danger ? p.DangerInk : e.Checked ? p.ActiveInk : p.InkSecondary;

            int ix = r.X + SnapVisualTokens.ScaleInt(10, dpi);
            int iy = r.Y + (r.Height - iconSz) / 2;
            if (e.Checked)
            {
                SnapVectorIcons.Draw(g, "check", new RectangleF(ix, iy, iconSz, iconSz), p.ActiveInk, 1.9f);
            }
            else if (!string.IsNullOrEmpty(e.IconId))
            {
                SnapVectorIcons.Draw(g, e.IconId, new RectangleF(ix, iy, iconSz, iconSz), iconColor, 1.65f);
            }

            int textX = ix + iconSz + SnapVisualTokens.ScaleInt(10, dpi);
            int rightLimit = r.Right - SnapVisualTokens.ScaleInt(10, dpi);

            if (!string.IsNullOrEmpty(e.Shortcut))
            {
                int kw = (int)Math.Ceiling(MeasureTextWidth(g, e.Shortcut, keyFont)) + 2;
                var kRect = new RectangleF(rightLimit - kw, r.Y, kw, r.Height);
                DrawCrispText(g, e.Shortcut, keyFont, kRect, p.InkMuted, StringAlignment.Far);
                rightLimit = (int)kRect.Left - SnapVisualTokens.ScaleInt(8, dpi);
            }
            if (!string.IsNullOrEmpty(e.Badge))
            {
                int bw = (int)Math.Ceiling(MeasureTextWidth(g, e.Badge, keyFont)) + SnapVisualTokens.ScaleInt(11, dpi);
                int bh = SnapVisualTokens.ScaleInt(18, dpi);
                var bRect = new RectangleF(rightLimit - bw, r.Y + (r.Height - bh) * 0.5f, bw, bh);
                using var bp = SnapVisualTokens.RoundedRect(bRect, bh * 0.5f);
                using var bb = new SolidBrush(p.ActiveBg);
                g.FillPath(bb, bp);
                DrawCrispText(g, e.Badge, keyFont, bRect, p.ActiveInk, StringAlignment.Center);
                rightLimit = (int)bRect.Left - SnapVisualTokens.ScaleInt(6, dpi);
            }

            var tRect = new RectangleF(textX, r.Y, Math.Max(20, rightLimit - textX), r.Height);
            DrawCrispText(g, e.Label ?? "", labelFont, tRect, fg, StringAlignment.Near);
        }
    }

    private void PaintMusicCard(Graphics g, Rectangle r, FluentMenuMusicCard mc, SnapPalette p, int dpi, Font boldFont, Font subFont)
    {
        float rad = SnapVisualTokens.Scale(8f, dpi);
        using (var cp = SnapVisualTokens.RoundedRect(r, rad))
        using (var cb = new SolidBrush(p.SurfaceSubtle))
        using (var pen = new Pen(p.BorderSubtle, 1f))
        {
            g.FillPath(cb, cp);
            g.DrawPath(pen, cp);
        }

        // Cover thumbnail (38x38 dip)
        int covSz = SnapVisualTokens.ScaleInt(38, dpi);
        var covRect = new Rectangle(r.X + SnapVisualTokens.ScaleInt(10, dpi), r.Y + (r.Height - covSz) / 2, covSz, covSz);
        using (var clipPath = SnapVisualTokens.RoundedRect(covRect, SnapVisualTokens.Scale(7f, dpi)))
        {
            var st = g.Save();
            g.SetClip(clipPath);
            if (mc.Cover != null)
            {
                g.InterpolationMode = InterpolationMode.HighQualityBicubic;
                g.DrawImage(mc.Cover, covRect);
            }
            else
            {
                using var lg = new LinearGradientBrush(covRect, p.Accent, Color.FromArgb(255, 168, 128, 245), 135f);
                g.FillRectangle(lg, covRect);
                int mIcon = SnapVisualTokens.ScaleInt(18, dpi);
                SnapVectorIcons.Draw(g, "music", new RectangleF(covRect.X + (covSz - mIcon) / 2f, covRect.Y + (covSz - mIcon) / 2f, mIcon, mIcon), Color.White, 1.8f);
            }
            g.Restore(st);
        }

        var prevBtn = _subButtons.First(b => b.Key == "music-prev").Bounds;
        var playBtn = _subButtons.First(b => b.Key == "music-play").Bounds;
        var nextBtn = _subButtons.First(b => b.Key == "music-next").Bounds;

        int textLeft = covRect.Right + SnapVisualTokens.ScaleInt(9, dpi);
        int textW = Math.Max(30, prevBtn.Left - textLeft - SnapVisualTokens.ScaleInt(6, dpi));
        var titleRect = new RectangleF(textLeft, r.Y + SnapVisualTokens.ScaleInt(13, dpi), textW, SnapVisualTokens.ScaleInt(19, dpi));
        var artistRect = new RectangleF(textLeft, titleRect.Bottom + SnapVisualTokens.ScaleInt(1, dpi), textW, SnapVisualTokens.ScaleInt(16, dpi));

        DrawCrispText(g, string.IsNullOrWhiteSpace(mc.Title) ? global::IRSnap.InterfaceLanguage.Text("正在播放", "Now playing") : mc.Title, boldFont, titleRect, p.InkPrimary, StringAlignment.Near);
        DrawCrispText(g, string.IsNullOrWhiteSpace(mc.Artist) ? global::IRSnap.InterfaceLanguage.Text("IR Studio 音乐台", "IR Studio Music") : mc.Artist, subFont, artistRect, p.InkSecondary, StringAlignment.Near);

        DrawMiniButton(g, prevBtn, "prev", _hoverSub == "music-prev", false, p, dpi);
        DrawMiniButton(g, playBtn, (_playing ?? mc.Playing) ? "pause" : "play", _hoverSub == "music-play", true, p, dpi);
        DrawMiniButton(g, nextBtn, "next", _hoverSub == "music-next", false, p, dpi);
    }

    private static void DrawMiniButton(Graphics g, Rectangle r, string iconId, bool hovered, bool primary, SnapPalette p, int dpi)
    {
        if (primary)
        {
            using var b = new SolidBrush(hovered ? p.AccentHover : p.Accent);
            g.FillEllipse(b, r);
        }
        else if (hovered)
        {
            using var b = new SolidBrush(p.HoverBg);
            g.FillEllipse(b, r);
        }
        int sz = SnapVisualTokens.ScaleInt(13, dpi);
        var ir = new RectangleF(r.X + (r.Width - sz) / 2f, r.Y + (r.Height - sz) / 2f, sz, sz);
        SnapVectorIcons.Draw(g, iconId, ir, primary ? p.AccentInk : p.InkPrimary, 1.7f);
    }

    private void PaintOpacityStrip(Graphics g, Rectangle r, FluentMenuOpacityStrip op, SnapPalette p, int dpi, Font subFont, Font keyFont)
    {
        var headRect = new RectangleF(r.X + SnapVisualTokens.ScaleInt(10, dpi), r.Y + SnapVisualTokens.ScaleInt(4, dpi), r.Width - SnapVisualTokens.ScaleInt(20, dpi), SnapVisualTokens.ScaleInt(18, dpi));
        DrawCrispText(g, global::IRSnap.InterfaceLanguage.Text("不透明度", "Opacity"), subFont, headRect, p.InkSecondary, StringAlignment.Near);
        DrawCrispText(g, $"{op.CurrentPercent}%", keyFont, headRect, p.ActiveInk, StringAlignment.Far);

        foreach (var pct in op.Presets)
        {
            string key = $"opacity-{pct}";
            var pr = _subButtons.First(b => b.Key == key).Bounds;
            bool active = Math.Abs(op.CurrentPercent - pct) <= 6;
            bool hov = _hoverSub == key;
            using var pp = SnapVisualTokens.RoundedRect(pr, SnapVisualTokens.Scale(6f, dpi));
            using var pb = new SolidBrush(active ? p.Accent : hov ? p.HoverBg : p.SurfaceSubtle);
            g.FillPath(pb, pp);
            DrawCrispText(g, $"{pct}%", keyFont, pr, active ? p.AccentInk : p.InkPrimary, StringAlignment.Center);
        }
    }

    protected override void OnMouseMove(MouseEventArgs e)
    {
        string? nextSub = null;
        foreach (var s in _subButtons)
            if (s.Bounds.Contains(e.Location)) { nextSub = s.Key; break; }

        int nextRow = -1;
        if (nextSub == null)
        {
            foreach (var h in _hitRows)
                if (h.Bounds.Contains(e.Location) && _entries[h.Index].MusicCard == null && _entries[h.Index].OpacityStrip == null)
                { nextRow = h.Index; break; }
        }

        Cursor = (nextSub != null || (nextRow >= 0 && _entries[nextRow].Enabled)) ? Cursors.Hand : Cursors.Default;
        if (nextRow != _hoverRow || nextSub != _hoverSub)
        {
            _hoverRow = nextRow;
            _hoverSub = nextSub;
            UpdateMusicTip(nextSub);
            Invalidate();
        }
    }

    protected override void OnMouseLeave(EventArgs e)
    {
        if (_hoverRow != -1 || _hoverSub != null)
        {
            _hoverRow = -1;
            _hoverSub = null;
            UpdateMusicTip(null);
            Invalidate();
        }
    }

    protected override void OnMouseUp(MouseEventArgs e)
    {
        if (e.Button != MouseButtons.Left) return;
        foreach (var s in _subButtons)
        {
            if (s.Bounds.Contains(e.Location))
            {
                s.Action();
                if(s.Key=="music-play"){
                    _playing=!(_playing??false);
                    UpdateMusicTip(s.Key);
                }
                // Keep menu open on music prev/play/next so user can tap multiple times seamlessly
                if (s.Key.StartsWith("music-", StringComparison.Ordinal) && s.Key != "music-stage") Invalidate();
                return;
            }
        }
        foreach (var h in _hitRows)
        {
            if (h.Bounds.Contains(e.Location))
            {
                var entry = _entries[h.Index];
                if (entry.Enabled && entry.OnClick != null)
                {
                    CloseMenu();
                    entry.OnClick();
                }
                return;
            }
        }
    }

    protected override void OnKeyDown(KeyEventArgs e)
    {
        if (e.KeyCode == Keys.Escape) CloseMenu();
    }

    private void CheckOutsideClick(object? sender, EventArgs e)
    {
        if (_closing || IsDisposed) return;
        bool left = (GetAsyncKeyState(0x01) & 0x8000) != 0;
        bool right = (GetAsyncKeyState(0x02) & 0x8000) != 0;
        bool justPressed = (left && !_prevLeftDown) || (right && !_prevRightDown);
        _prevLeftDown = left;
        _prevRightDown = right;
        if (justPressed && !Bounds.Contains(Cursor.Position))
        {
            CloseMenu();
        }
    }

    internal void CloseMenu()
    {
        if (_closing) return;
        _closing = true;
        _outsideWatcher.Stop();
        Close();
    }

    protected override void Dispose(bool disposing)
    {
        if (disposing)
        {
            _outsideWatcher.Stop();
            _musicTip?.Dispose();
            _outsideWatcher.Dispose();
        }
        base.Dispose(disposing);
    }
}
