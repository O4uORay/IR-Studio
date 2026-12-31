using System.Globalization;
using System.Runtime.InteropServices;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Interop;
using System.Windows.Media;
using System.Windows.Media.Effects;
using System.Windows.Threading;
using Drawing = System.Drawing;
using Screen = System.Windows.Forms.Screen;
using Brush = System.Windows.Media.Brush;
using Brushes = System.Windows.Media.Brushes;
using Color = System.Windows.Media.Color;
using Button = System.Windows.Controls.Button;
using Point = System.Windows.Point;
using Size = System.Windows.Size;
using HorizontalAlignment = System.Windows.HorizontalAlignment;

namespace RI.DesktopHost;

// Screen coordinates are physical pixels. WPF handles the text and controls in monitor DIPs.
internal sealed class DesktopLyrics : Window
{
    private readonly LyricTimeline timeline;
    private readonly Action<Drawing.Rectangle> remember;
    private readonly LyricSurface surface = new();
    private readonly DispatcherTimer next = new(DispatcherPriority.Normal);
    private readonly Border tools, shade;
    private bool fading;
    private readonly DispatcherTimer hover = new(DispatcherPriority.Background) { Interval = TimeSpan.FromMilliseconds(65) };
    private readonly Action toggleLock;
    private Window? unlockChip;
    private readonly List<(Button Button, Func<string> Tip)> labels = new();

    internal void ApplyNativeLanguage(bool playing)
    {
        Title = IRSnap.NativeStrings.Get("IR Music · 桌面歌词");
        foreach (var (button,tip) in labels) button.ToolTip=tip();
        Playback(playing);
        if (unlockChip != null) {
            unlockChip.Title = IRSnap.NativeStrings.Get("解锁桌面歌词");
            if (unlockChip.Content is FrameworkElement chip) chip.ToolTip=unlockChip.Title;
        }
    }
    private Drawing.Rectangle chipBounds;
    private long holdUntil;
    private bool moving;
    [StructLayout(LayoutKind.Sequential)] private struct NativePoint { public int X, Y; }
    [DllImport("user32.dll")] private static extern bool GetCursorPos(out NativePoint point);
    private readonly Button play;
    private double offset {get=>timeline.Offset;set=>timeline.Offset=value;}
    private MusicTrack? current;
    private MusicOptions settings;
    private nint hwnd;
    private bool closed;
    private readonly Action hideLyrics;
    private const int ExtendedStyle = -20;
    [DllImport("user32.dll")] private static extern int GetWindowLongW(nint h,int index);
    [DllImport("user32.dll")] private static extern int SetWindowLongW(nint h,int index,int value);
    [DllImport("user32.dll")] private static extern bool SetWindowPos(nint h,nint after,int x,int y,int width,int height,uint flags);
    [DllImport("user32.dll")] private static extern bool GetWindowRect(nint h,out NativeRect rect);
    [StructLayout(LayoutKind.Sequential)] private struct NativeRect { public int Left, Top, Right, Bottom; }

    internal DesktopLyrics(LyricTimeline source, MusicOptions initial, Action<string> media, Action lockLyrics,
        Action hide, Action<Drawing.Rectangle> save)
    {
        timeline = source;
        settings = initial;
        remember = save;
        hideLyrics = hide;
        toggleLock = lockLyrics;
        Title = global::IRSnap.InterfaceLanguage.Text("IR Music · 桌面歌词", "IR Music · Desktop lyrics");
        WindowStyle = WindowStyle.None;
        ResizeMode = ResizeMode.CanResize;
        AllowsTransparency = true;
        Background = new SolidColorBrush(Color.FromArgb(1,0,0,0));
        Topmost = true;
        ShowActivated = false;
        ShowInTaskbar = false;
        Width = 820; Height = 178; MinWidth = 320; MinHeight = 108;
        var root = new Grid();
        surface.Margin = new Thickness(16,42,16,14);
        root.Children.Add(surface);
        var strip = new StackPanel { Orientation = System.Windows.Controls.Orientation.Horizontal };
        shade = new Border {
            Background = new SolidColorBrush(Color.FromArgb(100,0,0,0)), CornerRadius = new CornerRadius(6),
            Visibility = Visibility.Hidden, IsHitTestVisible = false
        };
        root.Children.Insert(0,shade);
        tools = new Border {
            HorizontalAlignment = HorizontalAlignment.Center, VerticalAlignment = VerticalAlignment.Top,
            Margin = new Thickness(0,9,0,0), Child = strip, Visibility = Visibility.Hidden
        };
        var template = (ControlTemplate)System.Windows.Markup.XamlReader.Parse("""
            <ControlTemplate xmlns="http://schemas.microsoft.com/winfx/2006/xaml/presentation"
                xmlns:x="http://schemas.microsoft.com/winfx/2006/xaml" TargetType="Button">
              <Border x:Name="chip" Background="Transparent" CornerRadius="10" Padding="{TemplateBinding Padding}">
                <ContentPresenter HorizontalAlignment="Center" VerticalAlignment="Center"/>
              </Border>
              <ControlTemplate.Triggers>
                <Trigger Property="IsMouseOver" Value="True">
                  <Setter TargetName="chip" Property="Background" Value="#32FFFFFF"/>
                  <Setter Property="Foreground" Value="#FFFFFFFF"/>
                </Trigger>
                <Trigger Property="IsPressed" Value="True">
                  <Setter TargetName="chip" Property="Background" Value="#55FFFFFF"/>
                </Trigger>
              </ControlTemplate.Triggers>
            </ControlTemplate>
            """);
        Button Add(string label,Func<string> tip,Action action)
        {
            var btn = new Button { Template = template, Content = label, ToolTip = tip(), Focusable = false,
                Width = 32, Height = 30, FontSize = label.Length == 1 ? 16 : 12,
                FontFamily = new System.Windows.Media.FontFamily(label.Length == 1 ? "Segoe MDL2 Assets" : "Segoe UI"),
                Foreground = Brushes.White, Cursor = System.Windows.Input.Cursors.Hand };
            btn.Click += (_,_) => { if (!settings.Locked) action(); };
            labels.Add((btn,tip));
            strip.Children.Add(btn);
            return btn;
        }
        void Shift(double seconds) { offset = Math.Clamp(offset+seconds,-30,30); Refresh(); }
        Add("\uE8D6",()=>global::IRSnap.InterfaceLanguage.Text("打开音乐台", "Open turntable"),()=>media("stage"));
        Add("−0.5",()=>global::IRSnap.InterfaceLanguage.Text("歌词提前半秒", "Lyrics 0.5 s earlier"),()=>Shift(.5));
        Add("+0.5",()=>global::IRSnap.InterfaceLanguage.Text("歌词延后半秒", "Lyrics 0.5 s later"),()=>Shift(-.5));
        Add("\uE892",()=>global::IRSnap.InterfaceLanguage.Text("上一首", "Previous track"),()=>media("prev"));
        play = Add("\uE768",()=>global::IRSnap.InterfaceLanguage.Text("播放", "Play"),()=>media("toggle"));
        Add("\uE893",()=>global::IRSnap.InterfaceLanguage.Text("下一首", "Next track"),()=>media("next"));
        Add("\uE713",()=>global::IRSnap.InterfaceLanguage.Text("歌词设置", "Lyric settings"),()=>media("settings"));
        Add("\uE72E",()=>global::IRSnap.InterfaceLanguage.Text("锁定并穿透，悬停歌词或右键托盘图标解锁", "Lock and pass clicks through. Hover over the lyrics or right-click the tray icon to unlock."),lockLyrics);
        Add("\uE711",()=>global::IRSnap.InterfaceLanguage.Text("隐藏桌面歌词", "Hide desktop lyrics"),hide);
        tools.IsVisibleChanged += (_,_) => shade.Visibility = tools.Visibility;
        root.Children.Add(tools);
        Content = root;
        // WPF raises MouseLeave on entry into a native resize border.
        // Decide visibility from the full HWND, not its client area.
        MouseEnter += (_,_) => ShowTools();
        MouseLeave += (_,_) => PollHover();
        hover.Tick += (_,_) => PollHover();
        IsVisibleChanged += (_,_) => {
            if (!IsVisible) StopHover();
            else if (settings.Locked) hover.Start();
        };
        MouseLeftButtonDown += (_,e) => {
            if (settings.Locked || tools.IsMouseOver || e.LeftButton != System.Windows.Input.MouseButtonState.Pressed) return;
            moving = true;
            ShowTools();
            try { DragMove(); }
            finally { moving = false; PollHover(); }
        };
        next.Tick += (_,_) => Refresh();
        SourceInitialized += (_,_) => {
            hwnd = new WindowInteropHelper(this).Handle;
            HwndSource.FromHwnd(hwnd)?.AddHook(Hook);
            RestoreBoundsOnScreen(initial.Bounds);
            Configure(initial);
        };
        DpiChanged += (_,_) => surface.InvalidateVisual();
        Closed += (_,_) => {
            closed = true;
            next.Stop();
            hover.Stop();
            // Owned windows close with the lyric window.
            unlockChip = null;
            HwndSource.FromHwnd(hwnd)?.RemoveHook(Hook);
        };
    }

    private void FadeTools(bool fade)
    {
        if (fading == fade) return;
        fading = fade;
        var animation = fade ? new System.Windows.Media.Animation.DoubleAnimation(0,TimeSpan.FromMilliseconds(115)) : null;
        tools.BeginAnimation(OpacityProperty,animation);
        shade.BeginAnimation(OpacityProperty,animation);
    }

    private void ShowTools()
    {
        if (settings.Locked || closed || !IsVisible) return;
        tools.Visibility = Visibility.Visible;
        FadeTools(false);
        holdUntil = Environment.TickCount64 + 130;
        hover.Start();
    }

    private void StopHover()
    {
        moving = false;
        holdUntil = 0;
        hover.Stop();
        FadeTools(false);
        tools.Visibility = Visibility.Hidden;
        if (unlockChip?.IsVisible == true) unlockChip.Hide();
    }

    private void PollHover()
    {
        if (closed || !IsVisible || hwnd == 0) return;
        bool inside = GetCursorPos(out var p) && CurrentBounds().Contains(p.X,p.Y);
        UpdateHover(inside,Environment.TickCount64);
    }

    // A locked, WS_EX_TRANSPARENT owner cannot receive even a child button's
    // clicks. Keep the entire owner transparent and expose only this small,
    // independent no-activate HWND in its existing top control strip.
    internal void UpdateHover(bool inside,long now)
    {
        if (closed || !IsVisible || hwnd == 0) return;
        bool active = inside || (!settings.Locked && (moving || IsMouseCaptureWithin));
        if (active) holdUntil = now + 130;
        if (!active && now >= holdUntil)
        {
            if (!settings.Locked && tools.IsVisible && now < holdUntil + 180)
            {
                FadeTools(true);
                return;
            }
            tools.Visibility = Visibility.Hidden;
            if (unlockChip?.IsVisible == true) unlockChip.Hide();
            if (!settings.Locked) hover.Stop();
            return;
        }
        if (!settings.Locked)
        {
            FadeTools(false);
            tools.Visibility = Visibility.Visible;
            hover.Start();
            return;
        }
        if (unlockChip == null) unlockChip = CreateUnlockChip();
        var target = UnlockBounds(CurrentBounds(),VisualTreeHelper.GetDpi(this).DpiScaleX);
        if (target == chipBounds && unlockChip.IsVisible) return;
        var handle = new WindowInteropHelper(unlockChip).EnsureHandle();
        const uint noActivateOrReorder = 0x14;
        SetWindowPos(handle,0,target.Left,target.Top,target.Width,target.Height,noActivateOrReorder);
        if (!unlockChip.IsVisible) unlockChip.Show();
        chipBounds = target;
    }

    internal static Drawing.Rectangle UnlockBounds(Drawing.Rectangle owner, double scale)
    {
        int width = (int)Math.Round(36*scale);
        return new(owner.Left+(owner.Width-width)/2,owner.Top+(int)Math.Round(7*scale),
            width,(int)Math.Round(30*scale));
    }

    private Window CreateUnlockChip()
    {
        var label = global::IRSnap.InterfaceLanguage.Text("解锁桌面歌词", "Unlock desktop lyrics");
        var button = new Button {
            Template = play.Template, Content = "\uE72E",
            FontFamily = new System.Windows.Media.FontFamily("Segoe MDL2 Assets"),
            FontSize = 15, Focusable = false, Foreground = Brushes.White,
            Cursor = System.Windows.Input.Cursors.Hand
        };
        System.Windows.Automation.AutomationProperties.SetName(button,label);
        var chip = new Window {
            Owner = this, Title = label, Width = 36, Height = 30,
            WindowStyle = WindowStyle.None, ResizeMode = ResizeMode.NoResize,
            AllowsTransparency = true, Background = Brushes.Transparent,
            ShowActivated = false, ShowInTaskbar = false, Topmost = true, Focusable = false,
            Content = new Border { Background = new SolidColorBrush(Color.FromArgb(228,32,34,40)),
                CornerRadius = new CornerRadius(9), Child = button }
        };
        chip.SourceInitialized += (_,_) => {
            var handle = new WindowInteropHelper(chip).Handle;
            SetWindowLongW(handle,ExtendedStyle,GetWindowLongW(handle,ExtendedStyle) | 0x08000080);
            HwndSource.FromHwnd(handle)?.AddHook(ChipHook);
        };
        button.Click += (_,_) => {
            if (!closed && settings.Locked) toggleLock();
        };
        return chip;
    }

    private static nint ChipHook(nint window,int message,nint wp,nint lp,ref bool handled)
    {
        if (message != 0x21) return 0;
        handled = true;
        return 3; // MA_NOACTIVATE
    }

    internal static Drawing.Rectangle Fit(Drawing.Rectangle wanted, Drawing.Rectangle area, double scale)
    {
        int w = Math.Min(area.Width,Math.Max((int)(320*scale),wanted.IsEmpty ? (int)(820*scale) : wanted.Width));
        int h = Math.Min(area.Height,Math.Max((int)(108*scale),wanted.IsEmpty ? (int)(178*scale) : wanted.Height));
        return new Drawing.Rectangle(
            wanted.IsEmpty ? area.X+(area.Width-w)/2 : Math.Clamp(wanted.X,area.Left,area.Right-w),
            wanted.IsEmpty ? Math.Max(area.Top,area.Bottom-h-(int)(60*scale)) : Math.Clamp(wanted.Y,area.Top,area.Bottom-h),w,h);
    }
    private void RestoreBoundsOnScreen(Drawing.Rectangle bounds)
    {
        var screen = bounds.IsEmpty ? Screen.PrimaryScreen! : Screen.FromRectangle(bounds);
        var fit = Fit(bounds,screen.WorkingArea,VisualTreeHelper.GetDpi(this).DpiScaleX);
        SetWindowPos(hwnd,0,fit.X,fit.Y,fit.Width,fit.Height,0x14);
    }
    private Drawing.Rectangle CurrentBounds()
    {
        GetWindowRect(hwnd,out var r);
        return Drawing.Rectangle.FromLTRB(r.Left,r.Top,r.Right,r.Bottom);
    }
    internal static int Edge(double x,double y,double width,double height)
    {
        if (y < 6) return x < 10 ? 13 : x >= width-10 ? 14 : 12;
        if (y >= height-6) return x < 10 ? 16 : x >= width-10 ? 17 : 15;
        return x < 6 ? 10 : x >= width-6 ? 11 : 1;
    }
    private nint Hook(nint window,int message,nint wp,nint lp,ref bool handled)
    {
        if (message == 0x84)
        {
            handled = true;
            if (settings.Locked) return -1;
            var p = PointFromScreen(new Point((short)(long)lp,(short)((long)lp >> 16)));
            return Edge(p.X,p.Y,ActualWidth,ActualHeight);
        }
        if (message == 0x21) { handled = true; return 3; } // MA_NOACTIVATE
        if (message == 0xa0) ShowTools(); // WM_NCMOUSEMOVE, including corners
        if (message == 0x231 && !settings.Locked) { moving = true; ShowTools(); }
        if (message == 0x232)
        {
            moving = false;
            remember(CurrentBounds());
            PollHover();
        }
        if (message == 0x7e || (message == 0x1a && wp == 47))
            Dispatcher.BeginInvoke(new Action(()=> { if (!closed) RestoreBoundsOnScreen(CurrentBounds()); }));
        if (settings.Locked && message == 0x112 && ((int)wp & 0xfff0) is 0xf000 or 0xf010)
        {
            handled = true;
            return 0;
        }
        if (message == 0x112 && ((int)wp & 0xfff0) == 0xf060)
        {
            handled = true;
            Dispatcher.BeginInvoke(hideLyrics);
        }
        return 0;
    }
    internal void Configure(MusicOptions options)
    {
        settings = options;
        var style = GetWindowLongW(hwnd,ExtendedStyle) | 0x08000080;
        SetWindowLongW(hwnd,ExtendedStyle,settings.Locked ? style | 0x20 : style & ~0x20);
        IsHitTestVisible = !settings.Locked;
        if (settings.Locked)
        {
            moving = false;
            tools.Visibility = Visibility.Hidden;
            if (IsMouseCaptureWithin) System.Windows.Input.Mouse.Capture(null);
            if (IsVisible) hover.Start();
        }
        else if (unlockChip?.IsVisible == true)
        {
            unlockChip.Hide();
            ShowTools();
        }
        surface.Opacity = settings.Opacity / 100.0;
        surface.Effect = settings.Shadow == 0 ? null : new DropShadowEffect {
            ShadowDepth = 2, BlurRadius = settings.Shadow, Opacity = .85, Color = Colors.Black };
        Refresh();
    }
    internal void Playback(bool playing)
    {
        play.Content = playing ? "\uE769" : "\uE768";
        play.ToolTip = playing ? global::IRSnap.InterfaceLanguage.Text("暂停", "Pause") : global::IRSnap.InterfaceLanguage.Text("播放", "Play");
    }
    internal void Refresh()
    {
        next.Stop();
        if (current != timeline.Track) { offset = 0; current = timeline.Track; }
        var line = timeline.Resolve(settings.Lines,timeline.Position + offset);
        surface.Set(settings,line.Main,line.Sub,line.Highlight);
        if (!closed && double.IsFinite(line.Delay))
        {
            next.Interval = TimeSpan.FromMilliseconds(Math.Clamp(Math.Ceiling(line.Delay*1000),12,3600000));
            next.Start();
        }
    }
}

internal sealed class LyricSurface : FrameworkElement
{
    private MusicOptions style = new();
    private string main = "", sub = "";
    private int highlight;
    internal void Set(MusicOptions options,string primary,string secondary,int active)
    {
        if (style == options && main == primary && sub == secondary && highlight == active) return;
        (style,main,sub,highlight) = (options,primary,secondary,active);
        InvalidateVisual();
    }
    internal static Typeface LyricTypeface(string font,int weight)
    {
        // Resolve the old family on read only, including the widget fallback stack.
        var primary = font.Split(',')[0].Trim();
        var family = primary is "Source Han Sans VF" or "Source Han Sans SC VF" or "SourceHanSansSC-VF" or "思源黑体 简体 VF"
            ? new System.Windows.Media.FontFamily(new Uri("pack://application:,,,/IR;component/Assets/Fonts/"),"./#Source Han Sans VF")
            : new System.Windows.Media.FontFamily(font);
        return new Typeface(family,FontStyles.Normal,FontWeight.FromOpenTypeWeight(weight),FontStretches.Normal);
    }
    protected override void OnRender(DrawingContext dc)
    {
        if (ActualWidth < 12 || ActualHeight < 8) return;
        var face = LyricTypeface(style.Font,style.Weight);
        var dpi = VisualTreeHelper.GetDpi(this).PixelsPerDip;
        static Color Parse(string value) => (Color)System.Windows.Media.ColorConverter.ConvertFromString(value);
        static Brush Fade(string top,string bottom) => new LinearGradientBrush(Parse(top),Parse(bottom),90);
        System.Windows.Media.Pen Stroke(string hex) => new(new SolidColorBrush(Parse(hex)),style.Outline*2) { LineJoin = PenLineJoin.Round };
        var played = Fade(style.Start,style.End);
        var waiting = Fade(style.PendingTop,style.PendingBottom);
        FormattedText Format(string text,double size) => new(text,CultureInfo.CurrentUICulture,System.Windows.FlowDirection.LeftToRight,face,size,Brushes.White,dpi);
        var top = Format(main,style.Size);
        var bottom = sub.Length == 0 ? null : Format(sub,style.Size*style.SubScale/100.0);
        double height = top.Height + (bottom is null ? 0 : bottom.Height + style.Gap);
        double zoom = Math.Min(1,Math.Min((ActualWidth-10)/Math.Max(1,Math.Max(top.Width,bottom?.Width ?? 0)),ActualHeight/height));
        dc.PushTransform(new TranslateTransform(5,(ActualHeight-height*zoom)/2));
        dc.PushTransform(new ScaleTransform(zoom,zoom));
        void Draw(FormattedText text,double y,bool primary)
        {
            var extra = (ActualWidth-10)/zoom-text.Width;
            var origin = new Point(style.Align == "left" ? 0 : style.Align == "right" ? extra : extra/2,y);
            var shape = text.BuildGeometry(origin);
            void Paint(bool active)
            {
                if (style.Outline > 0) dc.DrawGeometry(null,Stroke(active ? style.Stroke : style.PendingStroke),shape);
                dc.DrawGeometry(active ? played : waiting,null,shape);
            }
            if (!primary) { Paint(style.Lines != "two"); return; }
            if (highlight < 0 || highlight >= main.Length) { Paint(true); return; }
            Paint(false);
            if (highlight > 0 && text.BuildHighlightGeometry(origin,0,highlight) is { } clip)
            {
                var region = clip.Bounds;
                region.Inflate(0,style.Outline+2);
                region.X -= style.Outline+2;
                region.Width += style.Outline+2;
                dc.PushClip(new RectangleGeometry(region));
                Paint(true);
                dc.Pop();
            }
        }
        Draw(top,0,true);
        if (bottom != null) Draw(bottom,top.Height+style.Gap,false);
        dc.Pop(); dc.Pop();
    }
}
