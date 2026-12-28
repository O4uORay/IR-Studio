using System.Drawing.Drawing2D;
using System.Drawing.Imaging;
using System.Drawing.Text;
using System.Runtime.InteropServices;

namespace IRSnap;

internal sealed class Pin : Form
{
    const int WS_EX_TRANSPARENT = 0x00000020;
    const int WS_EX_TOOLWINDOW = 0x00000080;
    const int WS_EX_LAYERED = 0x00080000;
    const int GWL_EXSTYLE = -20;
    const int WM_ERASEBKGND = 0x0014;
    const int WM_GETMINMAXINFO = 0x0024;
    const uint SWP_NOSIZE = 0x0001;
    const uint SWP_NOZORDER = 0x0004;
    const uint SWP_NOREDRAW = 0x0008;
    const uint SWP_NOACTIVATE = 0x0010;
    const uint SWP_NOSENDCHANGING = 0x0400;
    const uint ULW_ALPHA = 0x00000002;
    const byte AC_SRC_OVER = 0x00;
    const byte AC_SRC_ALPHA = 0x01;
    const uint DIB_RGB_COLORS = 0;

    [StructLayout(LayoutKind.Sequential)]
    struct POINT { public int X, Y; }
    [StructLayout(LayoutKind.Sequential)]
    struct SIZE { public int cx, cy; }
    [StructLayout(LayoutKind.Sequential)]
    struct MINMAXINFO { public POINT Reserved, MaxSize, MaxPosition, MinTrackSize, MaxTrackSize; }
    [StructLayout(LayoutKind.Sequential, Pack = 1)]
    struct BLENDFUNCTION
    {
        public byte BlendOp;
        public byte BlendFlags;
        public byte SourceConstantAlpha;
        public byte AlphaFormat;
    }
    [StructLayout(LayoutKind.Sequential)]
    struct BITMAPINFOHEADER
    {
        public uint biSize;
        public int biWidth;
        public int biHeight;
        public ushort biPlanes;
        public ushort biBitCount;
        public uint biCompression;
        public uint biSizeImage;
        public int biXPelsPerMeter;
        public int biYPelsPerMeter;
        public uint biClrUsed;
        public uint biClrImportant;
    }
    [StructLayout(LayoutKind.Sequential)]
    struct BITMAPINFO
    {
        public BITMAPINFOHEADER bmiHeader;
        public uint bmiColors;
    }

    [DllImport("user32.dll")]
    static extern bool SetWindowPos(nint hWnd, nint hWndInsertAfter, int X, int Y, int cx, int cy, uint uFlags);
    [DllImport("user32.dll", SetLastError = true)]
    static extern bool UpdateLayeredWindow(nint hwnd, nint hdcDst, ref POINT pptDst, ref SIZE psize,
        nint hdcSrc, ref POINT pptSrc, uint crKey, ref BLENDFUNCTION pblend, uint dwFlags);
    [DllImport("user32.dll")]
    static extern nint GetDC(nint hWnd);
    [DllImport("user32.dll")]
    static extern int ReleaseDC(nint hWnd, nint hDC);
    [DllImport("gdi32.dll", SetLastError = true)]
    static extern nint CreateCompatibleDC(nint hdc);
    [DllImport("gdi32.dll")]
    static extern bool DeleteDC(nint hdc);
    [DllImport("gdi32.dll", SetLastError = true)]
    static extern nint CreateDIBSection(nint hdc, ref BITMAPINFO pbmi, uint iUsage, out nint ppvBits, nint hSection, uint dwOffset);
    [DllImport("gdi32.dll")]
    static extern nint SelectObject(nint hdc, nint h);
    [DllImport("gdi32.dll")]
    static extern bool DeleteObject(nint ho);

    /// <summary>
    /// Reusable 32bpp pre-multiplied DIB section for zero-flash atomic DWM submission via UpdateLayeredWindow.
    /// Avoids per-wheel large bitmap allocations and eliminates DWM white-frame gaps between resize and repaint.
    /// </summary>
    sealed class LayeredSurface : IDisposable
    {
        nint memDc;
        nint hBitmap;
        nint oldBitmap;
        int capW;
        int capH;
        bool disposed;

        public nint Hdc => memDc;
        public int CapacityWidth => capW;
        public int CapacityHeight => capH;

        public bool EnsureCapacity(int needW, int needH, bool shrinkIfExcessive = false)
        {
            if (disposed || needW <= 0 || needH <= 0) return false;
            bool needGrow = memDc == 0 || hBitmap == 0 || needW > capW || needH > capH;
            bool needShrink = !needGrow && shrinkIfExcessive &&
                (long)capW * capH > 1024L * 1024L &&
                (long)capW * capH > (long)needW * needH * 5 / 2;
            if (!needGrow && !needShrink) return true;

            int nextW = needShrink
                ? Align64(needW)
                : Math.Min(4096, Align64(Math.Max(needW, (int)Math.Ceiling(needW * 1.25))));
            int nextH = needShrink
                ? Align64(needH)
                : Math.Min(4096, Align64(Math.Max(needH, (int)Math.Ceiling(needH * 1.25))));
            nextW = Math.Clamp(nextW, Math.Max(64, needW), 4096);
            nextH = Math.Clamp(nextH, Math.Max(64, needH), 4096);

            if (memDc == 0)
            {
                memDc = CreateCompatibleDC(0);
                if (memDc == 0) return false;
            }

            var bmi = new BITMAPINFO
            {
                bmiHeader = new BITMAPINFOHEADER
                {
                    biSize = (uint)Marshal.SizeOf<BITMAPINFOHEADER>(),
                    biWidth = nextW,
                    biHeight = -nextH, // top-down DIB
                    biPlanes = 1,
                    biBitCount = 32,
                    biCompression = 0 // BI_RGB
                }
            };
            nint newBmp = CreateDIBSection(memDc, ref bmi, DIB_RGB_COLORS, out _, 0, 0);
            if (newBmp == 0) return false;

            nint prev = SelectObject(memDc, newBmp);
            if (oldBitmap == 0)
                oldBitmap = prev;
            if (hBitmap != 0)
                DeleteObject(hBitmap);

            hBitmap = newBmp;
            capW = nextW;
            capH = nextH;
            return true;
        }

        static int Align64(int v) => ((v + 63) / 64) * 64;

        public void Dispose()
        {
            if (disposed) return;
            disposed = true;
            if (memDc != 0)
            {
                if (oldBitmap != 0)
                {
                    SelectObject(memDc, oldBitmap);
                    oldBitmap = 0;
                }
                if (hBitmap != 0)
                {
                    DeleteObject(hBitmap);
                    hBitmap = 0;
                }
                DeleteDC(memDc);
                memDc = 0;
            }
            else if (hBitmap != 0)
            {
                DeleteObject(hBitmap);
                hBitmap = 0;
            }
            capW = capH = 0;
        }
    }

    readonly Bitmap source;
    readonly string? path;
    readonly Action<string, string> send;
    readonly ImageAttributes drawAttr = new();
    readonly System.Windows.Forms.Timer hqTimer = new() { Interval = 95 };
    readonly LayeredSurface surface = new();
    Bitmap? cropped;
    Bitmap? fastSource;
    double pinOpacity = 1.0;
    int targetX, targetY, targetW, targetH;
    bool updatingPos;
    bool locked, through, folded, cropping, fastWheel;
    Point? start;
    Rectangle crop;
    double scale = 1;
    Size beforeFold;
    IrFluentMenu? activeMenu;

    Bitmap Picture => cropped ?? source;

    protected override CreateParams CreateParams
    {
        get
        {
            var cp = base.CreateParams;
            cp.ExStyle |= WS_EX_LAYERED | WS_EX_TOOLWINDOW;
            if (through) cp.ExStyle |= WS_EX_TRANSPARENT;
            return cp;
        }
    }

    public Pin(Bitmap bitmap, string? path, Action<string, string> send)
    {
        source = bitmap;
        this.path = path;
        this.send = send;
        FormBorderStyle = FormBorderStyle.None;
        StartPosition = FormStartPosition.Manual;
        AutoScaleMode = AutoScaleMode.None;
        ShowInTaskbar = false;
        TopMost = true;
        Icon = Native.Icon;
        SetStyle(ControlStyles.AllPaintingInWmPaint | ControlStyles.UserPaint, true);
        SetStyle(ControlStyles.OptimizedDoubleBuffer | ControlStyles.ResizeRedraw, false);
        UpdateStyles();
        drawAttr.SetWrapMode(WrapMode.TileFlipXY);
        hqTimer.Tick += (_, _) =>
        {
            hqTimer.Stop();
            if (!IsDisposed && fastWheel)
            {
                fastWheel = false;
                CommitLayeredFrame(shrinkExcessiveSurface: true);
            }
        };
        Text = global::IRSnap.InterfaceLanguage.Text("IR Studio · 贴图", "IR Studio · Pin");
        BackColor = Color.FromArgb(255, SnapVisualTokens.Current.Surface);

        var screen = Screen.FromPoint(Cursor.Position).WorkingArea;
        double initScale = Math.Min(1, Math.Min(screen.Width * .8 / Math.Max(1, source.Width), screen.Height * .8 / Math.Max(1, source.Height)));
        var (w, h) = ComputeScaledSize(initScale, out scale);
        targetX = screen.Left + (screen.Width - w) / 2;
        targetY = screen.Top + (screen.Height - h) / 2;
        targetW = w;
        targetH = h;
        SetBounds(targetX, targetY, targetW, targetH, BoundsSpecified.All);
    }

    protected override void OnHandleCreated(EventArgs e)
    {
        base.OnHandleCreated(e);
        CommitLayeredFrame();
    }

    protected override void OnShown(EventArgs e)
    {
        base.OnShown(e);
        CommitLayeredFrame();
    }

    protected override void OnLocationChanged(EventArgs e)
    {
        base.OnLocationChanged(e);
        if (!updatingPos)
        {
            targetX = Left;
            targetY = Top;
        }
    }

    protected override void WndProc(ref Message m)
    {
        if (m.Msg == WM_ERASEBKGND)
        {
            m.Result = 1;
            return;
        }
        if (m.Msg == WM_GETMINMAXINFO && m.LParam != 0)
        {
            base.WndProc(ref m);
            var info = Marshal.PtrToStructure<MINMAXINFO>(m.LParam);
            info.MinTrackSize = new POINT { X = 24, Y = 24 };
            info.MaxTrackSize = new POINT { X = 4096, Y = 4096 };
            Marshal.StructureToPtr(info, m.LParam, false);
            m.Result = 0;
            return;
        }
        base.WndProc(ref m);
    }

    /// <summary>
    /// Atomically renders the full pin bitmap into our reusable 32bpp DIBSection and commits
    /// position, size, opacity and pixels to DWM in one UpdateLayeredWindow call (zero white frames).
    /// </summary>
    void CommitLayeredFrame(bool shrinkExcessiveSurface = false)
    {
        if (IsDisposed || !IsHandleCreated) return;
        int w = Math.Clamp(targetW, 24, 4096);
        int h = Math.Clamp(targetH, 24, 4096);
        if (!surface.EnsureCapacity(w, h, shrinkExcessiveSurface)) return;

        using (var g = Graphics.FromHdc(surface.Hdc))
        {
            RenderScene(g, new Rectangle(0, 0, w, h));
        }

        nint screenDc = GetDC(0);
        if (screenDc == 0) return;
        updatingPos = true;
        try
        {
            var ptDst = new POINT { X = targetX, Y = targetY };
            var size = new SIZE { cx = w, cy = h };
            var ptSrc = new POINT { X = 0, Y = 0 };
            var blend = new BLENDFUNCTION
            {
                BlendOp = AC_SRC_OVER,
                BlendFlags = 0,
                SourceConstantAlpha = (byte)Math.Clamp((int)Math.Round(pinOpacity * 255.0), 1, 255),
                AlphaFormat = AC_SRC_ALPHA
            };
            UpdateLayeredWindow(Handle, screenDc, ref ptDst, ref size, surface.Hdc, ref ptSrc, 0, ref blend, ULW_ALPHA);
            // Synchronize WinForms managed bounds cache without invoking SetWindowPos or GDI repaint
            UpdateBounds(targetX, targetY, w, h);
        }
        finally
        {
            updatingPos = false;
            ReleaseDC(0, screenDc);
        }
    }

    void MoveWindowOnly(int nx, int ny)
    {
        targetX = nx;
        targetY = ny;
        updatingPos = true;
        try
        {
            if (IsHandleCreated && !IsDisposed)
                SetWindowPos(Handle, 0, targetX, targetY, 0, 0, SWP_NOSIZE | SWP_NOZORDER | SWP_NOACTIVATE);
            else
                Location = new Point(targetX, targetY);
        }
        finally
        {
            updatingPos = false;
        }
    }

    void InvalidateFastSource()
    {
        fastSource?.Dispose();
        fastSource = null;
    }

    Bitmap GetRenderSource(int destW, int destH)
    {
        var pic = Picture;
        if (!fastWheel) return pic;
        int maxSrc = Math.Max(pic.Width, pic.Height);
        if (maxSrc <= 1600) return pic;

        // Build a single 1280px downscaled working copy once for 4K+ images so rapid wheel ticks stay ultra-fast
        if (fastSource == null)
        {
            double s = 1280.0 / maxSrc;
            int fw = Math.Max(1, (int)Math.Round(pic.Width * s));
            int fh = Math.Max(1, (int)Math.Round(pic.Height * s));
            var copy = new Bitmap(fw, fh, PixelFormat.Format32bppPArgb);
            using (var g = Graphics.FromImage(copy))
            {
                g.CompositingMode = CompositingMode.SourceCopy;
                g.CompositingQuality = CompositingQuality.HighSpeed;
                g.InterpolationMode = InterpolationMode.Bilinear;
                g.PixelOffsetMode = PixelOffsetMode.Half;
                g.DrawImage(pic, new Rectangle(0, 0, fw, fh), 0, 0, pic.Width, pic.Height, GraphicsUnit.Pixel, drawAttr);
            }
            fastSource = copy;
        }

        return destW <= fastSource.Width && destH <= fastSource.Height ? fastSource : pic;
    }

    void RenderScene(Graphics g, Rectangle rect)
    {
        var p = SnapVisualTokens.Current;
        // Fill opaque 32bpp backdrop (A=255) so UpdateLayeredWindow AC_SRC_ALPHA never drops pixels to transparent
        using (var bgBrush = new SolidBrush(Color.FromArgb(255, p.Surface)))
        {
            g.CompositingMode = CompositingMode.SourceCopy;
            g.FillRectangle(bgBrush, rect);
        }

        g.CompositingMode = CompositingMode.SourceOver;
        g.SmoothingMode = SmoothingMode.AntiAlias;
        if (folded)
        {
            using var pillPath = SnapVisualTokens.RoundedRect(new RectangleF(0.5f, 0.5f, rect.Width - 1f, rect.Height - 1f), 10f);
            using var bg = new SolidBrush(Color.FromArgb(255, p.Surface));
            using var pen = new Pen(Color.FromArgb(255, p.Border), 1f);
            g.FillPath(bg, pillPath);
            g.DrawPath(pen, pillPath);
            SnapVectorIcons.Draw(g, "pin", new RectangleF(12, (rect.Height - 16) / 2f, 16, 16), Color.FromArgb(255, p.ActiveInk), 1.7f);
            // Must use GDI+ DrawString (not GDI TextRenderer) so alpha byte stays 255 in 32bpp layered surface
            g.TextRenderingHint = TextRenderingHint.AntiAliasGridFit;
            using var font = new Font(SnapVisualTokens.UiFontName, 9f);
            using var textBrush = new SolidBrush(Color.FromArgb(255, p.InkPrimary));
            using var sf = new StringFormat { LineAlignment = StringAlignment.Center, Alignment = StringAlignment.Near, Trimming = StringTrimming.EllipsisCharacter, FormatFlags = StringFormatFlags.NoWrap };
            g.DrawString(global::IRSnap.InterfaceLanguage.Text("已收起 · 双击展开", "Collapsed · Double-click to open"), font, textBrush, new RectangleF(34, 0, Math.Max(1, rect.Width - 42), rect.Height), sf);
        }
        else
        {
            var pic = GetRenderSource(rect.Width, rect.Height);
            if (Image.IsAlphaPixelFormat(Picture.PixelFormat))
                DrawAlphaBackdrop(g, rect, p.Dark);
            g.CompositingMode = CompositingMode.SourceOver;
            g.CompositingQuality = fastWheel ? CompositingQuality.HighSpeed : CompositingQuality.HighQuality;
            g.PixelOffsetMode = fastWheel ? PixelOffsetMode.HighSpeed : PixelOffsetMode.Half;
            g.InterpolationMode = fastWheel ? InterpolationMode.Low : InterpolationMode.HighQualityBicubic;
            g.DrawImage(pic, rect, 0, 0, pic.Width, pic.Height, GraphicsUnit.Pixel, drawAttr);
            g.SmoothingMode = SmoothingMode.None;
            using var subtleBorder = new Pen(Color.FromArgb(255, p.Border), 1f);
            g.DrawRectangle(subtleBorder, 0, 0, rect.Width - 1, rect.Height - 1);
        }

        if (cropping && crop.Width > 0 && crop.Height > 0)
        {
            using var cp = new Pen(Color.FromArgb(255, p.SelectionInner), 1.8f);
            g.DrawRectangle(cp, crop);
        }
        if (locked)
        {
            using var lp = new Pen(Color.FromArgb(255, 242, 157, 46), 2f);
            g.DrawRectangle(lp, 1, 1, rect.Width - 2, rect.Height - 2);
        }
    }

    static readonly TextureBrush LightCheckerBrush = CreateCheckerBrush(false);
    static readonly TextureBrush DarkCheckerBrush = CreateCheckerBrush(true);

    static TextureBrush CreateCheckerBrush(bool dark)
    {
        const int tile = 10;
        var tileBmp = new Bitmap(tile * 2, tile * 2, PixelFormat.Format32bppPArgb);
        using (var g = Graphics.FromImage(tileBmp))
        {
            Color c1 = dark ? Color.FromArgb(255, 34, 37, 46) : Color.FromArgb(255, 242, 244, 248);
            Color c2 = dark ? Color.FromArgb(255, 44, 48, 60) : Color.FromArgb(255, 226, 230, 238);
            using var b1 = new SolidBrush(c1);
            using var b2 = new SolidBrush(c2);
            g.FillRectangle(b1, 0, 0, tile * 2, tile * 2);
            g.FillRectangle(b2, tile, 0, tile, tile);
            g.FillRectangle(b2, 0, tile, tile, tile);
        }
        return new TextureBrush(tileBmp, WrapMode.Tile);
    }

    static void DrawAlphaBackdrop(Graphics g, Rectangle rect, bool dark)
    {
        g.FillRectangle(dark ? DarkCheckerBrush : LightCheckerBrush, rect);
    }

    internal List<FluentMenuEntry> BuildPinMenuEntries()
    {
        string Sc(string id)
        {
            var cmd = Options.Commands.FirstOrDefault(c => c.Id == id);
            if (cmd == null) return "";
            var b = Options.Current.Get(cmd);
            return b.Enabled && b.Key != Keys.None ? Bindings.Label(b.Key) : "";
        }

        var items = new List<FluentMenuEntry>
        {
            new(null, OpacityStrip: new FluentMenuOpacityStrip(
                CurrentPercent: (int)Math.Round(pinOpacity * 100),
                Presets: [20, 40, 60, 80, 100],
                OnSelect: pct => { pinOpacity = Math.Clamp(pct / 100d, 0.1, 1.0); CommitLayeredFrame(); })),
            new(null, IsSeparator: true),
            new(global::IRSnap.InterfaceLanguage.Text("复制图片", "Copy image"), "copy-doc", Sc("pinCopy"), () => Act("pinCopy")),
            new(global::IRSnap.InterfaceLanguage.Text("另存为…", "Save as…"), "save", Sc("pinSave"), () => Act("pinSave")),
            new(null, IsSeparator: true),
            new(global::IRSnap.InterfaceLanguage.Text("顺时针旋转 90°", "Rotate right 90°"), "rotate", Sc("rotate"), () => Act("rotate")),
            new(global::IRSnap.InterfaceLanguage.Text("水平翻转", "Flip horizontal"), "flip", Sc("flip"), () => Act("flip")),
            new(cropping ? global::IRSnap.InterfaceLanguage.Text("取消裁剪", "Cancel crop") : global::IRSnap.InterfaceLanguage.Text("裁剪选区", "Crop selection"), "crop", Sc("crop"), () => Act("crop"), Checked: cropping),
            new(global::IRSnap.InterfaceLanguage.Text("恢复完整图片", "Restore full image"), "whole", "", () => Act("uncrop"), Enabled: cropped != null),
            new(global::IRSnap.InterfaceLanguage.Text("恢复实际大小", "Actual size"), "whole", Sc("reset"), () => Act("reset")),
            new(folded ? global::IRSnap.InterfaceLanguage.Text("展开贴图", "Expand pin") : global::IRSnap.InterfaceLanguage.Text("收起为胶囊", "Collapse pin"), "eye", Sc("fold"), () => Act("fold")),
            new(null, IsSeparator: true),
            new(locked ? global::IRSnap.InterfaceLanguage.Text("解锁位置", "Unlock position") : global::IRSnap.InterfaceLanguage.Text("锁定位置", "Lock position"), "lock", Sc("lock"), () => Act("lock"), Checked: locked),
            new(through ? global::IRSnap.InterfaceLanguage.Text("取消鼠标穿透", "Accept clicks") : global::IRSnap.InterfaceLanguage.Text("鼠标穿透", "Click through"), "through", Sc("through"), () => Act("through"), Checked: through)
        };

        if (path != null)
        {
            items.Add(new(global::IRSnap.InterfaceLanguage.Text("在 IR Studio 中定位", "Reveal in IR Studio"), "locate", Sc("locate"), () => Act("locate")));
        }

        items.Add(new(null, IsSeparator: true));
        items.Add(new(global::IRSnap.InterfaceLanguage.Text("关闭贴图", "Close pin"), "cancel", Sc("close"), () => Act("close"), Danger: true));
        return items;
    }

    private void ShowPinContextMenu(Point screenPt)
    {
        if (activeMenu is { IsDisposed: false }) activeMenu.CloseMenu();
        activeMenu = new IrFluentMenu(BuildPinMenuEntries());
        activeMenu.FormClosed += (_, _) => activeMenu = null;
        activeMenu.ShowAt(screenPt);
    }

    internal void Recover()
    {
        through = false;
        if (IsHandleCreated)
            Native.SetWindowLongW(Handle, GWL_EXSTYLE, (Native.GetWindowLongW(Handle, GWL_EXSTYLE) | WS_EX_LAYERED) & ~WS_EX_TRANSPARENT);
        pinOpacity = 1.0;
        locked = false;
        Show();
        Reposition();
        CommitLayeredFrame();
    }

    public void Reposition()
    {
        var cur = new Rectangle(targetX, targetY, Math.Max(1, targetW), Math.Max(1, targetH));
        var m = Screen.FromRectangle(cur).WorkingArea;
        int nx = ClampAxis(targetX, m.Left - Math.Max(0, targetW - 60), m.Right - Math.Min(60, targetW));
        int ny = ClampAxis(targetY, m.Top - Math.Max(0, targetH - 50), m.Bottom - Math.Min(50, targetH));
        if (nx != targetX || ny != targetY)
            MoveWindowOnly(nx, ny);
    }

    static int ClampAxis(int v, int min, int max) => max < min ? min : Math.Clamp(v, min, max);

    (int W, int H) ComputeScaledSize(double factor, out double clampedScale)
    {
        int pw = Math.Max(1, Picture.Width);
        int ph = Math.Max(1, Picture.Height);
        var curBounds = targetW > 0 && targetH > 0
            ? new Rectangle(targetX, targetY, targetW, targetH)
            : new Rectangle(Cursor.Position, new Size(1, 1));
        var mon = Screen.FromRectangle(curBounds).WorkingArea;
        int maxEdge = Math.Min(3072, Math.Max(1200, (int)Math.Round(Math.Max(mon.Width, mon.Height) * 1.6)));
        double minScale = Math.Max(0.025, 36d / Math.Max(1, Math.Min(pw, ph)));
        double maxScale = Math.Min(16d, (double)maxEdge / Math.Max(pw, ph));
        clampedScale = Math.Clamp(factor, minScale, Math.Max(minScale, maxScale));
        int w = Math.Max(24, (int)Math.Round(pw * clampedScale));
        int h = Math.Max(24, (int)Math.Round(ph * clampedScale));
        return (w, h);
    }

    void Zoom(double factor, Point? clientAnchor = null)
    {
        int oldW = Math.Max(1, targetW > 0 ? targetW : Width);
        int oldH = Math.Max(1, targetH > 0 ? targetH : Height);
        var (newW, newH) = ComputeScaledSize(factor, out double nextScale);
        scale = nextScale;

        int newX = targetX;
        int newY = targetY;
        if (clientAnchor is Point a)
        {
            double rx = Math.Clamp(a.X / (double)oldW, 0, 1);
            double ry = Math.Clamp(a.Y / (double)oldH, 0, 1);
            int screenAnchorX = targetX + a.X;
            int screenAnchorY = targetY + a.Y;
            newX = (int)Math.Round(screenAnchorX - newW * rx);
            newY = (int)Math.Round(screenAnchorY - newH * ry);
        }

        var proposed = new Rectangle(newX, newY, newW, newH);
        var m = Screen.FromRectangle(proposed).WorkingArea;
        int keepW = Math.Min(80, newW);
        int keepH = Math.Min(80, newH);
        newX = ClampAxis(newX, m.Left - Math.Max(0, newW - keepW), m.Right - keepW);
        newY = ClampAxis(newY, m.Top - Math.Max(0, newH - keepH), m.Bottom - keepH);

        targetX = newX;
        targetY = newY;
        targetW = newW;
        targetH = newH;
        if (IsHandleCreated)
            CommitLayeredFrame();
        else
            SetBounds(targetX, targetY, targetW, targetH, BoundsSpecified.All);
    }

    internal void Act(string id)
    {
        try
        {
            switch (id)
            {
                case "pinCopy":
                    Native.Copy(Handle, Picture);
                    SnapToast.ShowBrief(global::IRSnap.InterfaceLanguage.Text("贴图已复制到剪贴板", "Pin copied"), "check", new Point(targetX + targetW / 2, targetY + targetH));
                    break;
                case "pinSave":
                    Files.SaveAs(this, Picture);
                    break;
                case "lock":
                    locked = !locked;
                    break;
                case "through":
                    if (through) { Recover(); return; }
                    through = true;
                    pinOpacity = Math.Min(pinOpacity, 0.99);
                    if (IsHandleCreated)
                        Native.SetWindowLongW(Handle, GWL_EXSTYLE, Native.GetWindowLongW(Handle, GWL_EXSTYLE) | WS_EX_LAYERED | WS_EX_TRANSPARENT);
                    break;
                case "rotate":
                    Picture.RotateFlip(RotateFlipType.Rotate90FlipNone);
                    if (cropped != null) source.RotateFlip(RotateFlipType.Rotate90FlipNone);
                    InvalidateFastSource();
                    folded = false;
                    Zoom(scale);
                    return;
                case "flip":
                    Picture.RotateFlip(RotateFlipType.RotateNoneFlipX);
                    if (cropped != null) source.RotateFlip(RotateFlipType.RotateNoneFlipX);
                    InvalidateFastSource();
                    break;
                case "uncrop":
                    // source follows orientation, never crop. Keep only the current crop.
                    if (cropped == null) return;
                    hqTimer.Stop();
                    fastWheel = cropping = folded = false;
                    crop = default;
                    Cursor = Cursors.Default;
                    InvalidateFastSource();
                    cropped.Dispose();
                    cropped = null;
                    Zoom(scale);
                    return;
                case "reset":
                    folded = false;
                    pinOpacity = 1.0;
                    fastWheel = false;
                    hqTimer.Stop();
                    Zoom(1);
                    return;
                case "fold":
                    if (!folded)
                    {
                        beforeFold = new Size(targetW, targetH);
                        targetW = 164;
                        targetH = 40;
                    }
                    else
                    {
                        targetW = Math.Max(24, beforeFold.Width);
                        targetH = Math.Max(24, beforeFold.Height);
                    }
                    folded = !folded;
                    break;
                case "crop":
                    if (!folded)
                    {
                        cropping = !cropping;
                        crop = default;
                        Cursor = cropping ? Cursors.Cross : Cursors.Default;
                    }
                    break;
                case "locate":
                    if (path != null && File.Exists(path)) send("locate", path);
                    else throw new IOException(global::IRSnap.InterfaceLanguage.Text("原素材已移动或不可用", "Source moved or missing"));
                    break;
                case "close":
                    Close();
                    return;
            }
            Reposition();
            CommitLayeredFrame();
        }
        catch (OperationCanceledException) { }
        catch (Exception e) { MessageBox.Show(this, e.Message, "IR Studio"); }
    }

    protected override void OnPaint(PaintEventArgs e)
    {
        // Layered window content is committed atomically via UpdateLayeredWindow; never paint GDI redirect surface.
    }

    protected override void OnMouseDown(MouseEventArgs e)
    {
        if (e.Button == MouseButtons.Right)
        {
            ShowPinContextMenu(new Point(targetX + e.X, targetY + e.Y));
            return;
        }
        if (e.Button != MouseButtons.Left) return;
        if (e.Clicks > 1) { Act("fold"); return; }
        if (locked && !cropping) return;
        start = e.Location;
        Capture = true;
    }

    protected override void OnMouseMove(MouseEventArgs e)
    {
        if (start is not Point a) return;
        if (!cropping)
        {
            MoveWindowOnly(targetX + (e.X - a.X), targetY + (e.Y - a.Y));
            return;
        }
        crop = Rectangle.Intersect(new Rectangle(0, 0, targetW, targetH),
            Rectangle.FromLTRB(Math.Min(a.X, e.X), Math.Min(a.Y, e.Y), Math.Max(a.X, e.X), Math.Max(a.Y, e.Y)));
        CommitLayeredFrame();
    }

    protected override void OnMouseUp(MouseEventArgs e)
    {
        if (start == null) return;
        start = null;
        Capture = false;
        if (!cropping) return;
        if (crop.Width > 3 && crop.Height > 3)
        {
            var rect = Rectangle.Intersect(
                new(Point.Empty, Picture.Size),
                new Rectangle((int)(crop.X / scale), (int)(crop.Y / scale), (int)(crop.Width / scale), (int)(crop.Height / scale)));
            if (rect.Width > 0 && rect.Height > 0)
            {
                var next = Picture.Clone(rect, PixelFormat.Format32bppArgb);
                cropped?.Dispose();
                cropped = next;
                InvalidateFastSource();
                targetX += crop.X;
                targetY += crop.Y;
                cropping = false;
                Cursor = Cursors.Default;
                Zoom(scale);
                return;
            }
        }
        cropping = false;
        Cursor = Cursors.Default;
        CommitLayeredFrame();
    }

    protected override void OnMouseWheel(MouseEventArgs e)
    {
        if (locked || folded || e.Delta == 0) return;
        if (ModifierKeys.HasFlag(Keys.Control))
        {
            pinOpacity = Math.Clamp(pinOpacity + Math.Sign(e.Delta) * .08, .1, 1.0);
            CommitLayeredFrame();
            return;
        }
        fastWheel = true;
        hqTimer.Stop();
        hqTimer.Start();
        double steps = e.Delta / 120.0;
        double factor = Math.Pow(1.12, steps);
        Zoom(scale * factor, e.Location);
    }

    protected override bool ProcessCmdKey(ref Message m, Keys key)
    {
        if (Options.Current.Match("贴图", key) is string id)
        {
            Act(id);
            return true;
        }
        return base.ProcessCmdKey(ref m, key);
    }

    protected override void Dispose(bool disposing)
    {
        if (disposing)
        {
            hqTimer.Stop();
            hqTimer.Dispose();
            surface.Dispose();
            fastSource?.Dispose();
            fastSource = null;
            drawAttr.Dispose();
            if (activeMenu is { IsDisposed: false }) activeMenu.CloseMenu();
            cropped?.Dispose();
            source.Dispose();
        }
        base.Dispose(disposing);
    }
}
