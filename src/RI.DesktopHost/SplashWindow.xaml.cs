using System.Diagnostics;
using System.IO;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Media;
using System.Windows.Media.Animation;
using System.Windows.Media.Imaging;
using System.Windows.Threading;

namespace RI.DesktopHost;

public partial class SplashWindow : Window
{
    private WriteableBitmap _gradBitmap = null!;
    private byte[] _gradPixels = [];
    private readonly Stopwatch _clock = new();
    private readonly DispatcherTimer _gradTimer;
    private bool _reducedMotion;
    private double _speed;
    private ThemePreference? _appearance;
    private SplashScene _scene = null!;
    private bool _closing;

    private bool _dark;
    private double _progress;

    // Retain the startup surface constructor used by isolated native tests.
    public SplashWindow(bool previewOnly = false, bool dark = false)
        : this(new ThemePreference(dark ? "dark" : "light", null), previewOnly) { }

    internal SplashWindow(ThemePreference appearance, bool previewOnly = false)
    {
        InitializeComponent();
        ShowActivated = previewOnly;

        // Bind exact extracted 06 Logo vector path
        var geom = Geometry.Parse(BrandLogo06.CombinedPath);
        geom.Freeze();
        LogoPathLeft.Data = geom;
        LogoPathRight.Data = geom;
        LogoPathUnified.Data = geom;


        // Prepare live four-color gradient + subtle static film grain
        GrainLayer.Source = BuildStaticGrain(520, 320);


        _gradTimer = new DispatcherTimer(DispatcherPriority.Render)
        {
            Interval = TimeSpan.FromMilliseconds(25)
        };
        ApplyAppearance(appearance);
        _gradTimer.Tick += (_, _) => DrawFrame(_clock.Elapsed.TotalSeconds * _speed);

        Loaded += (_, _) =>
        {
            _clock.Start();
            StartEntranceAnimation();

            if (previewOnly)
            {
                _ = RunPreviewPlaybackAsync();
            }
        };
        ContentRendered += (_, _) =>
        {
            if (!previewOnly) App.Trace("启动：卡片首帧");
        };
        if (!previewOnly && _frames != null)
        {
            Directory.CreateDirectory(_frames);
            CompositionTarget.Rendering += Sample;
        }
        Closed += (_, _) =>
        {
            _closing = true;
            StopAnimation();
            ProgressSweep.BeginAnimation(TranslateTransform.XProperty, null);
            CompositionTarget.Rendering -= Sample;
            if (!previewOnly)
            {
                App.Trace("启动：卡片已关闭");
                if (_frames != null)
                    File.WriteAllText(Path.Combine(_frames, "frames-metrics.json"), System.Text.Json.JsonSerializer.Serialize(_samples));
            }
        };
    }

    private static BitmapSource BuildStaticGrain(int w, int h)
    {
        var pixels = new byte[w * h * 4];
        var rng = new Random(20261218);
        for (int i = 0; i < pixels.Length; i += 4)
        {
            byte v = (byte)rng.Next(0, 256);
            pixels[i] = v;
            pixels[i + 1] = v;
            pixels[i + 2] = v;
            pixels[i + 3] = 255;
        }
        var bmp = BitmapSource.Create(w, h, 96, 96, PixelFormats.Bgra32, null, pixels, w * 4);
        bmp.Freeze();
        return bmp;
    }

    private bool FlowEnabled => IsAurora && !_reducedMotion && !_appearance!.Splash.StillAurora;

    // Keep the source clock continuous. Ignore duplicate composition callbacks
    // and avoid spending two full field calculations on a single visible frame.
    private TimeSpan? _lastRender;
    private void RenderFlow(object? sender, EventArgs args)
    {
        var time = ((RenderingEventArgs)args).RenderingTime;
        if (_lastRender.HasValue && (time - _lastRender.Value).TotalMilliseconds < 11.5) return;
        _lastRender = time;
        DrawFrame(_clock.Elapsed.TotalSeconds * _speed);
    }

    private void StopAnimation()
    {
        _gradTimer.Stop();
        CompositionTarget.Rendering -= RenderFlow;
        _lastRender = null;
    }

    private void DrawFrame(double sec)
    {
        if (_reducedMotion) return;
        if (FlowEnabled) RenderGradientFrame(sec);
        if (!IsAurora || FlowEnabled) _scene.Advance(sec);
        if (UnifiedLogoHost.Opacity < 1) UpdateLogoMorph(sec);
        else if (IsAurora && !FlowEnabled) StopAnimation();
    }

    private void RenderGradientFrame(double sec)
    {
        int width = _gradBitmap.PixelWidth, height = _gradBitmap.PixelHeight;
        if (_scene.Glass is { } glass)
            glass.Render(width, height, _gradPixels, sec);
        else
            PaintStaticBackground(width, height);
        _gradBitmap.WritePixels(new Int32Rect(0, 0, width, height), _gradPixels, width * 4, 0);
    }

    // The other skins keep the original four-colour backdrop and animated artwork.
    private void PaintStaticBackground(int width, int height)
    {
        var (tl, tr, bl, br, _, _) = _scene.Colors;
        static double Weight(double dx, double dy)
        {
            var distance = dx * dx + dy * dy + .26;
            return 1 / (distance * distance);
        }
        var right = .88 + .07 * Math.Cos(1.1);
        var top = .14 + .08 * Math.Sin(.7);
        var left = .20 + .09 * Math.Sin(2.3);
        var bottom = .88 + .06 * Math.Cos(1.9);
        var violetX = .88 + .07 * Math.Cos(3.4);
        var violetY = .88 + .07 * Math.Sin(2.8);
        int index = 0;
        for (int y = 0; y < height; y++)
        {
            double v = (y + .5) / height;
            for (int x = 0; x < width; x++)
            {
                double u = (x + .5) / width;
                var a = Weight(u - .12, v - (.12 + .07));
                var b = Weight(u - right, v - top);
                var c = Weight(u - left, v - bottom);
                var d = Weight(u - violetX, v - violetY);
                var inv = 1 / (a + b + c + d);
                _gradPixels[index++] = (byte)((tl.B * a + tr.B * b + bl.B * c + br.B * d) * inv);
                _gradPixels[index++] = (byte)((tl.G * a + tr.G * b + bl.G * c + br.G * d) * inv);
                _gradPixels[index++] = (byte)((tl.R * a + tr.R * b + bl.R * c + br.R * d) * inv);
                _gradPixels[index++] = 255;
            }
        }
    }

    private static double EaseOutCubic(double t)
    {
        t = Math.Clamp(t, 0, 1);
        double inv = 1.0 - t;
        return 1.0 - inv * inv * inv;
    }

    private void UpdateLogoMorph(double sec)
    {
        if (_reducedMotion) return;

        // Keep the card visible throughout the logo reveal.
        RootCardHost.Opacity = 1;

        // Form the left ear early, even on a fast warm start.
        double pLeft = EaseOutCubic((sec + .035) / .235);
        LeftWingHost.Opacity = pLeft > 0 ? Math.Min(1.0, pLeft * 1.4) : 0;
        LeftWingTranslate.X = -4.0 * (1.0 - pLeft);
        LeftWingTranslate.Y = 6.5 * (1.0 - pLeft);
        double hLeft = 70.2 * pLeft;
        LeftWingClip.Rect = new Rect(0, 70.2 - hLeft, 41.0, hLeft);

        // Sweep in the arch and leg of the R.
        double pRight = EaseOutCubic((sec - .055) / .285);
        RightWingHost.Opacity = pRight > 0 ? Math.Min(1.0, pRight * 1.4) : 0;
        RightWingTranslate.X = 5.5 * (1.0 - pRight);
        RightWingTranslate.Y = -3.0 * (1.0 - pRight);
        double wRight = 38.2 * pRight;
        RightWingClip.Rect = new Rect(78.0 - wRight, 0, wRight, 70.2);

        // Resolve a single vector to avoid a seam through the cat.
        double pUnify = EaseOutCubic((sec - .315) / .105);
        UnifiedLogoHost.Opacity = pUnify;
        if (pUnify >= 0.98)
        {
            LeftWingHost.Opacity = 0;
            RightWingHost.Opacity = 0;
        }
        double scale = 0.985 + 0.015 * EaseOutCubic((sec - .195) / .22);
        LogoBreathScale.ScaleX = scale;
        LogoBreathScale.ScaleY = scale;

        // The rail follows the first logo stroke.
        ProgressHost.Opacity = EaseOutCubic((sec - .095) / .19);

    }

    private void StartEntranceAnimation()
    {
        StopAnimation();
        ProgressSweep.BeginAnimation(TranslateTransform.XProperty, null);
        ProgressGlow.Visibility = _reducedMotion ? Visibility.Collapsed : Visibility.Visible;
        if (_reducedMotion)
        {
            RootCardHost.Opacity = 1;
            LeftWingHost.Opacity = RightWingHost.Opacity = 0;
            ProgressScale.BeginAnimation(ScaleTransform.ScaleXProperty, null);
            ProgressScale.ScaleX = Math.Max(_progress, .08);
            UnifiedLogoHost.Opacity = 1;
            LogoBreathScale.ScaleX = 1;
            LogoBreathScale.ScaleY = 1;
            ProgressHost.Opacity = 1;
            return;
        }

        if (UnifiedLogoHost.Opacity < 1) UpdateLogoMorph(_clock.Elapsed.TotalSeconds * _speed);
        if (FlowEnabled) CompositionTarget.Rendering += RenderFlow;
        else _gradTimer.Start();
        ProgressSweep.BeginAnimation(TranslateTransform.XProperty, new DoubleAnimation(-52, 180, TimeSpan.FromMilliseconds(1450 / _speed))
        { RepeatBehavior = RepeatBehavior.Forever });

    }

    public void ReportProgress(double progress)
    {
        if (_closing) return;
        var clamped = _progress = Math.Clamp(progress, Math.Max(.06, _progress), 1.0);
        Dispatcher.BeginInvoke(() =>
        {
            if (_closing) return;
            if (_reducedMotion)
            {
                ProgressScale.ScaleX = clamped;
                return;
            }
            ProgressScale.BeginAnimation(ScaleTransform.ScaleXProperty, new DoubleAnimation(clamped, TimeSpan.FromMilliseconds(220 / _speed))
            { EasingFunction = new CubicEase { EasingMode = EasingMode.EaseOut } });
        });
    }

    public void DismissGracefully()
    {
        if (_closing) return;
        _closing = true;
        Dispatcher.BeginInvoke(() =>
        {
            if (!IsLoaded) { Close(); return; }
            if (_reducedMotion)
            {
                StopAnimation();
                Close();
                return;
            }
            ProgressScale.BeginAnimation(ScaleTransform.ScaleXProperty, new DoubleAnimation(1.0, TimeSpan.FromMilliseconds(120)));
            var fadeOut = new DoubleAnimation(RootCardHost.Opacity, 0, TimeSpan.FromMilliseconds(200))
            { EasingFunction = new CubicEase { EasingMode = EasingMode.EaseIn } };
            fadeOut.Completed += (_, _) =>
            {
                StopAnimation();
                Close();
            };
            RootCardHost.BeginAnimation(OpacityProperty, fadeOut);
        });
    }

    private async Task RunPreviewPlaybackAsync()
    {
        ReportProgress(0.24);
        await Task.Delay(320);
        ReportProgress(0.58);
        await Task.Delay(420);
        ReportProgress(0.88);
        await Task.Delay(480);
        ReportProgress(1.0);
        await Task.Delay(460);
        DismissGracefully();
    }

    // Isolated tests only. Record the actual WPF visual, not the user's screen.
    private readonly List<object> _samples = new();
    private readonly string? _frames = App.TestRunUsesIsolatedData
        ? Environment.GetEnvironmentVariable("IR_STARTUP_FRAME_DIR") : null;
    private void Sample(object? sender, EventArgs e)
    {
        if (_frames == null || _closing && RootCardHost.Opacity == 0 || _samples.Count >= 320 || !IsLoaded) return;
        var frame = new RenderTargetBitmap(282, 182, 48, 48, PixelFormats.Pbgra32);
        frame.Render(this);
        string file = $"card-{_samples.Count:D3}.png";
        _samples.Add(new
        {
            file,
            at = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds(),
            theme = _dark ? "dark" : "light",
            skin = _appearance?.Skin,
            reduced = _reducedMotion,
            progress = ProgressScale.ScaleX,
            opacity = RootCardHost.Opacity,
            left = Left,
            top = Top
        });
        var enc = new PngBitmapEncoder();
        enc.Frames.Add(BitmapFrame.Create(frame));
        using var stream = File.Create(Path.Combine(_frames, file));
        enc.Save(stream);
    }

    private bool IsAurora => _appearance?.Skin == "mellow";

    internal void SetDark(bool dark)
    {
        if (_appearance is not null && dark != _dark)
            ApplyAppearance(new ThemePreference(dark ? "dark" : "light", _appearance.Skin, _appearance.Splash));
    }

    internal void ApplyAppearance(ThemePreference appearance)
    {
        if (_closing || _appearance == appearance) return;
        _appearance = appearance;
        _dark = appearance.Effective == "dark";
        _speed = appearance.Splash.SpeedPercent / 100d;
        _reducedMotion = !SystemParameters.ClientAreaAnimation || _speed == 0;
        _scene = new SplashScene(appearance.Skin, _dark, appearance.Splash.DecorOff, DetailLayer, FlowEnabled);
        ArtworkLayer.Source = _scene.Artwork;
        // Keep the soft field at half the prototype resolution; the fixed
        // glass highlights and logo are still native vector paths at any DPI.
        int width = IsAurora ? 156 : 84;
        int height = IsAurora ? 96 : 52;
        if (_gradBitmap == null || _gradBitmap.PixelWidth != width)
        {
            _gradBitmap = new WriteableBitmap(width, height, 96, 96, PixelFormats.Bgra32, null);
            _gradPixels = new byte[width * height * 4];
            GradientLayer.Source = _gradBitmap;
        }
        GrainLayer.Opacity = IsAurora ? .021 : .028;
        var ink = new SolidColorBrush(_scene.Colors.Ink);
        ink.Freeze();
        LogoPathLeft.Fill = LogoPathRight.Fill = LogoPathUnified.Fill = ink;
        ProgressFill.Background = new SolidColorBrush(_scene.Colors.Accent);
        ProgressTrack.Background = new SolidColorBrush(_scene.Colors.Ink) { Opacity = .16 };
        RenderGradientFrame(0);
        if (IsLoaded) StartEntranceAnimation();
    }
}
