using System.ComponentModel;
using System.Globalization;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using System.Text.Json;
using System.Windows;
using System.Windows.Interop;
using System.Windows.Media;
using System.Windows.Media.Animation;
using System.Windows.Threading;
using System.Windows.Shell;
using Microsoft.Web.WebView2.Core;
using RI.Infrastructure.Data;

namespace RI.DesktopHost;

public partial class MainWindow : Window
{
    private const int WmEraseBkgnd = 0x0014;
    private const int WmGetMinMaxInfo = 0x0024;
    private const uint WmNcHitTest = 0x0084;
    private static readonly IntPtr HtTransparent = new(-1);
    private static readonly UIntPtr ResizeSubclassId = new(0x4952_5253);
    private const int ShowNormal = 1;
    private const int ShowMinimized = 2;
    private const int ShowMaximized = 3;
    private const int RestoreToMaximized = 2;
    private const uint MonitorDefaultToNearest = 0x00000002;
    private Task<DesktopBridge.StartupSettings>? _initialSettings;
    private DesktopBridge? _bridge;
    private MusicDesktop? _music;
    private WebSurfaceLifetime? _surfaceLifetime;
    private readonly WindowFullscreenController _fullscreen;
    private readonly DispatcherTimer _startupTimeout = new() { Interval = TimeSpan.FromSeconds(15) };
    private string _startupTheme;
    private (string Mode, uint Rgb)? _frameColors;
    private bool _startupRevealed;
    private bool _closed;

    private bool _startupDark;
    private Action? _detachMediaRequests;
    private readonly JsonSerializerOptions _json = new(JsonSerializerDefaults.Web);
    private readonly SubclassProc _webViewSubclassProc;
    private readonly HashSet<IntPtr> _subclassedHwnds = new();
    private IntPtr _mainHwnd;
    private CoreWebView2Environment? _environment;
    private ThumbnailWebHost? _thumbnailHost;
    private EmbeddedWebPage? _page;
    private bool _retriedRenderer;
    private MediaViewerWindow? _viewerWindow;
    private PrismEditorWindow? _prismWindow;
    private PrismEditorWindow? _cutWindow;
    private int _captureStarted;
    private bool _rememberWindowPlacement;
    private bool _windowPlacementInitialized;
    private ThumbButtonInfo? _thumbPrev;
    private ThumbButtonInfo? _thumbPlayPause;
    private ThumbButtonInfo? _thumbNext;
    private DrawingImage? _iconPrev;
    private DrawingImage? _iconPlay;
    private DrawingImage? _iconPause;
    private DrawingImage? _iconNext;

    internal MainWindow(Task<DesktopBridge.StartupSettings> settings, SplashWindow card, string theme)
        : this(settings, new StartupCard(card), theme) { }

    internal MainWindow(Task<DesktopBridge.StartupSettings> settings, StartupCard? card, string theme)
    {
        InitializeComponent();
#if IR_PREVIEW_CHANNEL
        // Bind the preview taskbar and owner windows to the same multi-size ICO as the executable.
        Icon = System.Windows.Media.Imaging.BitmapFrame.Create(new Uri("pack://application:,,,/IR;component/Assets/Preview.ico"));
#endif
        _initialSettings = settings;
        _fullscreen = new(this);
        _fullscreen.Changed += PostWindowPresentation;
        _webViewSubclassProc = WebViewSubclassProc;
        InitTaskbarPlaybackButtons();
        var captureWidth = int.TryParse(Environment.GetEnvironmentVariable("IR_CAPTURE_WIDTH"), out var width);
        var captureHeight = int.TryParse(Environment.GetEnvironmentVariable("IR_CAPTURE_HEIGHT"), out var height);
        if (captureWidth) Width = Math.Max(MinWidth, width);
        if (captureHeight) Height = Math.Max(MinHeight, height);
        _rememberWindowPlacement = !captureWidth && !captureHeight &&
            string.IsNullOrWhiteSpace(Environment.GetEnvironmentVariable("IR_CAPTURE_PATH"));

        ShowActivated = false;
        _card = card;
        _quick=Entry.Launch!=null;
        if(_quick)ShowInTaskbar=false;
        if(card!=null)card.Closed += (_, _) =>
        {
            if (_card == null) return;
            _card = null;
            if (!_closed && !_startupRevealed) Close();
            else if (!_closed && _startupRevealed && !App.TestRunUsesIsolatedData &&
                GetForegroundWindow() == LaunchForeground &&
                string.IsNullOrWhiteSpace(Environment.GetEnvironmentVariable("IR_CAPTURE_PATH"))) Activate();
        };
        _startupTheme = theme;
        ApplyFrameTheme(theme, theme == "dark" ? 0x1C1F33u : 0xF6F2FBu);
        _startupTimeout.Tick += (_, _) =>
        {
            if (!_startupRevealed) StartupFailed(global::IRSnap.InterfaceLanguage.Text(
                "工作台长时间没有响应。请检查磁盘空间和 WebView2 运行时，退出后重试。",
                "The workspace stopped responding. Check free space and WebView2, then restart IR Studio."));
        };
        SourceInitialized += OnSourceInitialized;
        DpiChanged += (_, args) => UpdateFrameOutlineThickness(args.NewDpi);
        StateChanged += OnWindowStateChanged;
        Activated += OnWindowActivityChanged;
        Deactivated += OnWindowActivityChanged;
        Closed += OnMainWindowClosed;
        Loaded += OnLoaded;
    }

    internal void ReportImport(object payload)
    {
        if (_closed) return;
        try { WebView.CoreWebView2?.PostWebMessageAsJson(JsonSerializer.Serialize(new { @event = "folderProgress", payload }, _json)); }
        catch (InvalidOperationException) { /* Navigation or shutdown. Final result travels with the request. */ }
    }

    private void OnMainWindowClosed(object? sender, EventArgs e)
    {
        _closed = true;
        updater?.Dispose();
        _surfaceLifetime?.Dispose();
        _surfaceLifetime = null;
        _startWorkspace.TrySetResult();
        _journalVoice?.Stop();
        _assistant?.Dispose();
        _widgets?.Dispose();
        _widgets = null;
        _music?.Dispose();
        _music = null;
        DisposeNativeMediaControls();
        _bridge?.StopBackgroundWork();
        _startupTimeout.Stop();
        CloseCard();
        _detachMediaRequests?.Invoke();
        RemoveWebViewResizeSubclass();
        _quickTray?.Dispose();
        _embeddedStreams?.Dispose();
        foreach(var viewer in LiveViewers.ToArray())viewer.DestroyViewer();
        _viewerWindow = null;
        _cutWindow?.ForceCloseIfClean();
        _cutWindow = null;
        _prismWindow?.ForceCloseIfClean();
        _prismWindow = null;
        _fullscreen.Changed -= PostWindowPresentation;
        if (WebView.CoreWebView2 is { } core)
        {
            core.ContainsFullScreenElementChanged -= OnDomFullscreenChanged;
            core.WebMessageReceived -= MessageReceived;
        }
        WebView.Dispose();
    }

    internal Window CutOwner() => _cutWindow is { IsVisible: true } cut ? cut : this;

    internal async Task<bool> OpenCutWindow(JsonElement payload)
    {
        if (_environment is null || _closed || _bridge is null) throw new InvalidOperationException(global::IRSnap.InterfaceLanguage.Text("IR Cut 窗口尚未就绪", "IR Cut window is not ready."));
        if (_cutWindow is null)
        {
            var cut = new PrismEditorWindow(_environment, _bridge, NotifyMainFromPrism, this, cut: true);
            _cutWindow = cut;
            cut.Closed += (_, _) => { if (ReferenceEquals(_cutWindow, cut)) _cutWindow = null; CloseQuickIfIdle(); };
        }
        await _cutWindow.PresentAsync(payload);
        return true;
    }

    private void RefreshLibraryPickers()
    {
        if (_closed) return;
        _cutWindow?.RefreshLibraryPicker();
        _prismWindow?.RefreshLibraryPicker();
    }

    private bool SendCutLibrary(JsonElement args)
    {
        if (args.TryGetProperty("creativePaths", out _)) _prismWindow?.SendLibrary(args);
        else _cutWindow?.SendLibrary(args);
        return true;
    }

    internal Window ActiveEditorOwner() => LiveViewers.FirstOrDefault(v=>v.IsActive) is {} viewer ? viewer : _cutWindow is { IsActive: true } cut ? cut : _prismWindow is { IsVisible: true } prism ? prism : this;

    public async Task OpenPrismWindow(JsonElement payload)
    {
        if (_environment is null || _closed || _bridge is null)
            throw new InvalidOperationException(global::IRSnap.InterfaceLanguage.Text("IR Prism 窗口尚未就绪", "IR Prism not ready"));
        if (_prismWindow is null)
        {
            var prism = new PrismEditorWindow(_environment, _bridge, NotifyMainFromPrism, this);
            _prismWindow = prism;
            prism.Closed += (_, _) =>
            {
                if (ReferenceEquals(_prismWindow, prism)) _prismWindow = null; CloseQuickIfIdle();
            };
        }
        await _prismWindow.PresentAsync(payload);
    }

    public void ClosePrismWindow() => _prismWindow?.ActivateAndRequestClose();

    internal void NotifyMainFromPrism(string action, JsonElement args)
    {
        Dispatcher.BeginInvoke(new Action(() =>
        {
            if (_closed) return;
            WebView.CoreWebView2?.PostWebMessageAsJson(JsonSerializer.Serialize(new
            {
                @event = "prismEvent",
                action,
                args
            }, _json));
        }));
    }

    internal async Task ReleaseAssetMediaAsync(long assetId, string fullPath)
    {
        foreach(var viewer in LiveViewers.ToArray()){
            await viewer.ReleaseAssetMediaAsync(fullPath);
            if(viewer.DisplaysAsset(assetId))viewer.Dismiss();
        }
        await LocalMediaRequests.ReleaseAssetAsync(WebView.CoreWebView2, fullPath);
    }

    private void NotifyMainFromViewer(string action, JsonElement args)
    {
        Dispatcher.BeginInvoke(new Action(() =>
        {
            if (_closed) return;
            WebView.CoreWebView2?.PostWebMessageAsJson(JsonSerializer.Serialize(new
            {
                @event = "viewerEvent",
                action,
                args
            }, _json));
        }));
    }

    private void InitTaskbarPlaybackButtons()
    {
        _iconPrev = BuildThumbIcon("M3,3 L5,3 L5,13 L3,13 Z M13,3 L6,8 L13,13 Z");
        _iconPlay = BuildThumbIcon("M4,2.5 L13.5,8 L4,13.5 Z");
        _iconPause = BuildThumbIcon("M3.5,3 L6.5,3 L6.5,13 L3.5,13 Z M9.5,3 L12.5,3 L12.5,13 L9.5,13 Z");
        _iconNext = BuildThumbIcon("M3,3 L10,8 L3,13 Z M11,3 L13,3 L13,13 L11,13 Z");

        _thumbPrev = new ThumbButtonInfo { Description = global::IRSnap.InterfaceLanguage.Text("上一首", "Previous track"), ImageSource = _iconPrev, IsEnabled = false };
        _thumbPlayPause = new ThumbButtonInfo { Description = global::IRSnap.InterfaceLanguage.Text("播放 / 暂停", "Play / pause"), ImageSource = _iconPlay, IsEnabled = false };
        _thumbNext = new ThumbButtonInfo { Description = global::IRSnap.InterfaceLanguage.Text("下一首", "Next track"), ImageSource = _iconNext, IsEnabled = false };

        _thumbPrev.Click += (_, _) => SendTaskbarCommand("prev");
        _thumbPlayPause.Click += (_, _) => SendTaskbarCommand("toggle");
        _thumbNext.Click += (_, _) => SendTaskbarCommand("next");

        TaskbarItemInfo = new TaskbarItemInfo
        {
            ThumbButtonInfos = new ThumbButtonInfoCollection { _thumbPrev, _thumbPlayPause, _thumbNext }
        };
    }

    private static DrawingImage BuildThumbIcon(string pathData)
    {
        var geom = Geometry.Parse(pathData);
        var drawing = new GeometryDrawing(System.Windows.Media.Brushes.White, null, geom);
        var group = new DrawingGroup();
        group.Children.Add(new GeometryDrawing(System.Windows.Media.Brushes.Transparent, null, new RectangleGeometry(new Rect(0, 0, 16, 16))));
        group.Children.Add(drawing);
        var img = new DrawingImage(group);
        img.Freeze();
        return img;
    }

    internal void SendTaskbarCommand(string command)
    {
        if(SendOwnedCommand(new{command}))return;
        WebView.CoreWebView2?.PostWebMessageAsJson(JsonSerializer.Serialize(new
        {
            @event = "taskbarMediaCommand",
            command
        }, _json));
    }

    public void UpdateTaskbarPlayback(bool hasAudio, bool playing, string? title,bool fromStage=false)
    {
        Dispatcher.Invoke(() =>
        {
            if(!fromStage){
                lastLibraryHasTrack=hasAudio;lastLibraryTitle=title;
                if(musicOwner!=null){
                    if(!playing)return;
                    ReleaseStage(musicOwner,true);
                }
            }
            _music?.Playback(hasAudio, playing);
            if (_thumbPrev is null || _thumbPlayPause is null || _thumbNext is null) return;
            _thumbPrev.IsEnabled = hasAudio;
            _thumbPlayPause.IsEnabled = hasAudio;
            _thumbNext.IsEnabled = hasAudio;
            _thumbPlayPause.ImageSource = playing ? _iconPause : _iconPlay;
            _thumbPlayPause.Description = playing ? global::IRSnap.InterfaceLanguage.Text("暂停", "Pause") : global::IRSnap.InterfaceLanguage.Text("播放", "Play");
            if (TaskbarItemInfo is not null)
            {
                TaskbarItemInfo.Description = hasAudio && !string.IsNullOrWhiteSpace(title)
                    ? $"IR · {title}"
                    : "IR";
            }
        });
    }

    private void OnSourceInitialized(object? sender, EventArgs e)
    {
        var handle = new WindowInteropHelper(this).Handle;
        _mainHwnd = handle;
        PrepareSurface();
        HwndSource.FromHwnd(handle)?.AddHook(WindowMessageHook);
        StartNativeMediaControls(handle);
        if (SetWindowSubclass(handle, _webViewSubclassProc, ResizeSubclassId, UIntPtr.Zero))
            _subclassedHwnds.Add(handle);
        UpdateFrameOutlineThickness(VisualTreeHelper.GetDpi(this));
    }

    private void UpdateFrameOutlineThickness(DpiScale dpi)
    {
        FrameOutline.BorderThickness = new Thickness(
            1 / dpi.DpiScaleX, 1 / dpi.DpiScaleY, 1 / dpi.DpiScaleX, 1 / dpi.DpiScaleY);
    }

    private bool SyncWindowFrame(JsonElement args)
    {
        if (args.ValueKind != JsonValueKind.Object ||
            !args.TryGetProperty("theme", out var theme) || theme.ValueKind != JsonValueKind.String ||
            !args.TryGetProperty("background", out var background) || background.ValueKind != JsonValueKind.String)
            return false;

        var mode = theme.GetString();
        var hex = background.GetString();
        if (mode is not ("light" or "dark") || hex is not { Length: 7 } || hex[0] != '#' ||
            !uint.TryParse(hex.AsSpan(1), NumberStyles.AllowHexSpecifier, CultureInfo.InvariantCulture, out var rgb))
            return false;

        ApplyFrameTheme(mode, rgb);
        foreach(var viewer in LiveViewers)viewer.PostAppearance(mode,args);
        return true;
    }

    private void ApplyFrameTheme(string mode, uint rgb)
    {
        if (_frameColors == (mode, rgb)) return;
        _frameColors = (mode, rgb);
        bool dark = string.Equals(mode, "dark", StringComparison.OrdinalIgnoreCase);
        IRSnap.SnapVisualTokens.IsDark = dark;
        _bridge?.SyncSnapTheme(mode);

        WebView.DefaultBackgroundColor = System.Drawing.Color.FromArgb((int)(0xff000000u | rgb));
        Background = new SolidColorBrush(System.Windows.Media.Color.FromRgb(
            (byte)(rgb >> 16), (byte)(rgb >> 8), (byte)rgb));
        FrameOutline.BorderBrush = new SolidColorBrush(dark
            ? System.Windows.Media.Color.FromArgb(0x26, 0xff, 0xff, 0xff)
            : System.Windows.Media.Color.FromArgb(0x22, 0, 0, 0));

        _startupDark = dark;
        if (!_startupRevealed) _card?.SetDark(dark);
    }

    private IntPtr WindowMessageHook(IntPtr hwnd, int message, IntPtr wParam, IntPtr lParam, ref bool handled)
    {
        // WM_SYSCOMMAND / SC_CLOSE comes from the system menu and Alt+F4.
        // Programmatic Close() already passed its own save guard.
        if (message == 0x0112 && (wParam.ToInt64() & 0xFFF0) == 0xF060 &&
            _startupRevealed && _music != null && WebView.CoreWebView2 != null && IsVisible)
        {
            handled = true;
            _music.RequestClose(quit: false);
            return IntPtr.Zero;
        }
        if (message == WmEraseBkgnd && !_startupRevealed && wParam != IntPtr.Zero)
        {
            if (GetClientRect(hwnd, out var rc))
            {
                // Paint native client background in exact theme hue (COLORREF 0x00BBGGRR) so Win32 never erases to black before Frame 0
                uint colorRef = _startupDark ? 0x00331F1Cu : 0x00FBF2F6u;
                var brush = CreateSolidBrush(colorRef);
                if (brush != IntPtr.Zero)
                {
                    try { FillRect(wParam, ref rc, brush); }
                    finally { DeleteObject(brush); }
                }
                handled = true;
                return new IntPtr(1);
            }
        }
        if (message == GlobalHotkeyManager.MessageId)
        {
            handled = HandleGlobalHotkey(message, wParam, lParam);
            return IntPtr.Zero;
        }
        if (_fullscreen.TryApplyMonitorBounds(hwnd, message, lParam))
        {
            handled = true;
            return IntPtr.Zero;
        }
        if (message != WmGetMinMaxInfo) return IntPtr.Zero;

        var monitor = MonitorFromWindow(hwnd, MonitorDefaultToNearest);
        if (monitor == IntPtr.Zero) return IntPtr.Zero;

        var monitorInfo = new MonitorInfo { Size = Marshal.SizeOf<MonitorInfo>() };
        if (!GetMonitorInfo(monitor, ref monitorInfo)) return IntPtr.Zero;

        var minMaxInfo = Marshal.PtrToStructure<MinMaxInfo>(lParam);
        minMaxInfo.MaxPosition.X = monitorInfo.WorkArea.Left - monitorInfo.MonitorArea.Left;
        minMaxInfo.MaxPosition.Y = monitorInfo.WorkArea.Top - monitorInfo.MonitorArea.Top;
        minMaxInfo.MaxSize.X = monitorInfo.WorkArea.Right - monitorInfo.WorkArea.Left;
        minMaxInfo.MaxSize.Y = monitorInfo.WorkArea.Bottom - monitorInfo.WorkArea.Top;

        var dpi = VisualTreeHelper.GetDpi(this);
        minMaxInfo.MinTrackSize.X = (int)Math.Ceiling(MinWidth * dpi.DpiScaleX);
        minMaxInfo.MinTrackSize.Y = (int)Math.Ceiling(MinHeight * dpi.DpiScaleY);

        Marshal.StructureToPtr(minMaxInfo, lParam, false);
        handled = true;
        return IntPtr.Zero;
    }

    private static string WindowPlacementPath =>
        Path.Combine(DatabaseFactory.DataDirectory, "main-window-placement.json");

    private void RestoreWindowPlacement()
    {
        if (_windowPlacementInitialized) return;
        _windowPlacementInitialized = true;
        if (!_rememberWindowPlacement) return;

        try
        {
            var path = WindowPlacementPath;
            if (!File.Exists(path)) return;
            var saved = JsonSerializer.Deserialize<SavedWindowPlacement>(File.ReadAllText(path), _json);
            if (saved is null || (long)saved.Right - saved.Left is < 1 or > 32768 ||
                                 (long)saved.Bottom - saved.Top is < 1 or > 32768) return;

            // WINDOWPLACEMENT uses workspace coordinates. Windows relocates an off-screen
            // restored rectangle if the saved monitor is no longer connected.
            var placement = new NativeWindowPlacement
            {
                Length = Marshal.SizeOf<NativeWindowPlacement>(),
                ShowCommand = saved.Maximized ? ShowMaximized : 4, // SW_SHOWNOACTIVATE during startup
                NormalPosition = new NativeRect
                {
                    Left = saved.Left, Top = saved.Top, Right = saved.Right, Bottom = saved.Bottom
                }
            };
            SetWindowPlacement(new WindowInteropHelper(this).Handle, ref placement);
        }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException or JsonException)
        {
            // A missing or unreadable preference leaves the default centered bounds.
        }
    }

    internal bool DeferredClosePending => _artWaiting || _waitingForAppearance || _imageEditorCloseRequested;
    private bool _artSession, _artWaiting;
    internal void ArtSession(bool open)
    {
        _artSession=open;
        if(!open)_artWaiting=false;
    }
    private async Task ResetArtWaitAsync()
    {
        await Task.Delay(15000);
        if (!_artWaiting) return;
        _artWaiting=false;
        _music?.CancelDeferredExit();
    }
    internal void ArtCloseAck(bool saved)
    {
        if(!_artWaiting)return;
        _artWaiting=false;
        if(!saved){_music?.CancelDeferredExit();return;}
        _artSession=false;
        Dispatcher.BeginInvoke(new Action(Close));
    }
    private bool _imageEditorOpen;
    private bool _imageEditorCloseRequested;

    internal void SetImageEditorSession(bool open)
    {
        _imageEditorOpen = open;
        if (!open) _imageEditorCloseRequested = false;
    }

    internal void ImageEditorCloseReply(bool proceed)
    {
        if (!_imageEditorCloseRequested) return;
        _imageEditorCloseRequested = false;
        if (!proceed) { _music?.CancelDeferredExit(); return; }
        _imageEditorOpen = false;
        Dispatcher.BeginInvoke(new Action(Close));
    }

    protected override void OnClosing(CancelEventArgs e)
    {
        base.OnClosing(e);
        if (e.Cancel) return;
        if (_embeddedDirty && WebView.CoreWebView2 is { } embedded)
        {
            e.Cancel=true;
            embedded.PostWebMessageAsJson("{\"event\":\"viewerEvent\",\"action\":\"confirmClose\",\"args\":{}}");
            return;
        }
        if (LiveViewers.FirstOrDefault(v=>v.HasDraft) is {} dirtyViewer)
        {
            e.Cancel=true;dirtyViewer.Activate();dirtyViewer.Dismiss();return;
        }
        if (_cutWindow is { HasUnsavedChanges: true } cut)
        {
            e.Cancel = true;
            cut.ActivateAndRequestClose();
            return;
        }
        if (_prismWindow is { HasUnsavedChanges: true } prismWithUnsaved)
        {
            e.Cancel = true;
            prismWithUnsaved.ActivateAndRequestClose();
            return;
        }
        if (_imageEditorOpen && WebView.CoreWebView2 is { } editorCore)
        {
            e.Cancel = true;
            if (!_imageEditorCloseRequested)
            {
                _imageEditorCloseRequested = true;
                try { editorCore.PostWebMessageAsString("ir-image-editor-close"); }
                catch { _imageEditorCloseRequested = false; }
            }
            return;
        }
        if (!updateExit && _startupRevealed && _music?.ShouldHide == true && IsVisible)
        {
            e.Cancel = true;
            _music.HideHost();
            return;
        }
        if (_widgets?.HasDraft==true)
        {
            e.Cancel=true;
            _widgets.RevealDrafts();
            return;
        }
        if (_artSession && WebView.CoreWebView2 is { } core)
        {
            e.Cancel=true;
            if (!_artWaiting)
            {
                _artWaiting=true;
                try
                {
                    core.PostWebMessageAsString("ir-art-flush");
                    _ = ResetArtWaitAsync();
                }
                catch { _artWaiting=false; }
            }
            return;
        }
        if (_bridge?.AppearanceFlush is { IsCompleted: false } pending)
        {
            e.Cancel = true;
            _ = CloseAfterAppearanceAsync(pending);
            return;
        }
        DisposeNativeMediaControls();
        _fullscreen.SetFullscreen(false);
        if (_rememberWindowPlacement && _windowPlacementInitialized)
            SaveWindowPlacement();
    }

    private bool _waitingForAppearance;
    private async Task CloseAfterAppearanceAsync(Task pending)
    {
        if (_waitingForAppearance) return;
        _waitingForAppearance = true;
        try { await Task.Yield(); await pending; }
        catch { _music?.CancelDeferredExit(); App.Trace("退出前外观保存失败"); return; }
        finally { _waitingForAppearance = false; }
        if (!_closed) Close();
    }

    private void SaveWindowPlacement()
    {
        var placement = new NativeWindowPlacement { Length = Marshal.SizeOf<NativeWindowPlacement>() };
        if (!GetWindowPlacement(new WindowInteropHelper(this).Handle, ref placement)) return;

        var normal = placement.NormalPosition;
        var maximized = placement.ShowCommand == ShowMaximized ||
            (placement.ShowCommand == ShowMinimized && (placement.Flags & RestoreToMaximized) != 0);
        var saved = new SavedWindowPlacement(normal.Left, normal.Top, normal.Right, normal.Bottom, maximized);
        var path = WindowPlacementPath;
        var temporary = path + "." + Guid.NewGuid().ToString("N") + ".tmp";
        try
        {
            File.WriteAllText(temporary, JsonSerializer.Serialize(saved, _json));
            File.Move(temporary, path, overwrite: true);
        }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException)
        {
            try { File.Delete(temporary); }
            catch (Exception cleanup) when (cleanup is IOException or UnauthorizedAccessException) { }
        }
    }

    private sealed record SavedWindowPlacement(int Left, int Top, int Right, int Bottom, bool Maximized);

    internal WindowPresentation WindowPresentation => _fullscreen.State;

    internal WindowPresentation SetWindowFullscreen(bool fullscreen) => _fullscreen.SetFullscreen(fullscreen);

    internal bool BeginNativeWindowDrag() => _fullscreen.BeginDrag();

    private void OnDomFullscreenChanged(object? sender, object args)
    {
        if (!_closed && sender is CoreWebView2 core) _fullscreen.SyncDomFullscreen(core.ContainsFullScreenElement);
    }

    private void OnWindowStateChanged(object? sender, EventArgs e)
    {
        if (!_fullscreen.Transitioning) PostWindowPresentation();
        NotifyWindowActivity();
    }

    private void PostWindowPresentation()
    {
        if (_closed || _fullscreen.Transitioning) return;
        var state = _fullscreen.State;
        WebView.CoreWebView2?.PostWebMessageAsJson(JsonSerializer.Serialize(new
        {
            @event = "windowStateChanged",
            state.CanResize,
            state.Fullscreen,
            state.IsMaximized
        }, _json));
    }

    private void OnWindowActivityChanged(object? sender, EventArgs e)
    {
        NotifyWindowActivity();
    }

    private void NotifyWindowActivity()
    {
        WebView.CoreWebView2?.PostWebMessageAsJson(JsonSerializer.Serialize(new
        {
            @event = "windowActivityChanged",
            active = IsActive && IsVisible && WindowState != System.Windows.WindowState.Minimized
        }, _json));
    }

    [DllImport("user32.dll")]
    [return: MarshalAs(UnmanagedType.Bool)]
    private static extern bool GetWindowPlacement(IntPtr hwnd, ref NativeWindowPlacement placement);

    [DllImport("user32.dll")]
    [return: MarshalAs(UnmanagedType.Bool)]
    private static extern bool SetWindowPlacement(IntPtr hwnd, ref NativeWindowPlacement placement);

    [DllImport("user32.dll")]
    private static extern IntPtr MonitorFromWindow(IntPtr windowHandle, uint flags);

    [DllImport("user32.dll", CharSet = CharSet.Auto)]
    [return: MarshalAs(UnmanagedType.Bool)]
    private static extern bool GetMonitorInfo(IntPtr monitorHandle, ref MonitorInfo monitorInfo);

    [DllImport("user32.dll")]
    [return: MarshalAs(UnmanagedType.Bool)]
    private static extern bool GetWindowRect(IntPtr hwnd, out NativeRect rect);

    [DllImport("user32.dll")]
    [return: MarshalAs(UnmanagedType.Bool)]
    private static extern bool GetClientRect(IntPtr hwnd, out NativeRect rect);

    [DllImport("user32.dll")]
    private static extern int FillRect(IntPtr hdc, ref NativeRect lprc, IntPtr hbr);

    [DllImport("gdi32.dll")]
    private static extern IntPtr CreateSolidBrush(uint crColor);

    [DllImport("gdi32.dll")]
    [return: MarshalAs(UnmanagedType.Bool)]
    private static extern bool DeleteObject(IntPtr hObject);

    private delegate bool EnumWindowsProc(IntPtr hwnd, IntPtr lParam);

    [DllImport("user32.dll")]
    [return: MarshalAs(UnmanagedType.Bool)]
    private static extern bool EnumChildWindows(IntPtr parentHandle, EnumWindowsProc callback, IntPtr lParam);

    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    private static extern int GetClassName(IntPtr hwnd, StringBuilder className, int maxCount);

    private delegate IntPtr SubclassProc(IntPtr hwnd, uint msg, IntPtr wParam, IntPtr lParam, UIntPtr subclassId, UIntPtr refData);

    [DllImport("comctl32.dll", SetLastError = true)]
    [return: MarshalAs(UnmanagedType.Bool)]
    private static extern bool SetWindowSubclass(IntPtr hwnd, SubclassProc proc, UIntPtr subclassId, UIntPtr refData);

    [DllImport("comctl32.dll", SetLastError = true)]
    [return: MarshalAs(UnmanagedType.Bool)]
    private static extern bool RemoveWindowSubclass(IntPtr hwnd, SubclassProc proc, UIntPtr subclassId);

    [DllImport("comctl32.dll")]
    private static extern IntPtr DefSubclassProc(IntPtr hwnd, uint msg, IntPtr wParam, IntPtr lParam);

    private void InstallWebViewResizeSubclass()
    {
        var hostHwnd = WebView.Handle;
        if (hostHwnd == IntPtr.Zero) return;

        void TryAttach(IntPtr target)
        {
            if (target == IntPtr.Zero || _subclassedHwnds.Contains(target)) return;
            if (SetWindowSubclass(target, _webViewSubclassProc, ResizeSubclassId, UIntPtr.Zero))
                _subclassedHwnds.Add(target);
        }

        TryAttach(hostHwnd);
        var cls = new StringBuilder(64);
        EnumChildWindows(hostHwnd, (child, _) =>
        {
            cls.Clear();
            var len = GetClassName(child, cls, cls.Capacity);
            var name = len > 0 ? cls.ToString() : string.Empty;
            if (name.StartsWith("Chrome_WidgetWin_", StringComparison.OrdinalIgnoreCase) ||
                name.Contains("WebView", StringComparison.OrdinalIgnoreCase))
            {
                TryAttach(child);
            }
            return true;
        }, IntPtr.Zero);
    }

    private void RemoveWebViewResizeSubclass()
    {
        foreach (var hwnd in _subclassedHwnds)
        {
            try { RemoveWindowSubclass(hwnd, _webViewSubclassProc, ResizeSubclassId); } catch { }
        }
        _subclassedHwnds.Clear();
    }

    private IntPtr WebViewSubclassProc(IntPtr hwnd, uint msg, IntPtr wParam, IntPtr lParam, UIntPtr subclassId, UIntPtr refData)
    {
        if (msg == WmNcHitTest && WindowState == WindowState.Normal && _mainHwnd != IntPtr.Zero &&
            GetWindowRect(_mainHwnd, out var rect))
        {
            var hit = GetResizeHit(lParam, rect, VisualTreeHelper.GetDpi(this));
            if (hit != 0)
                return hwnd == _mainHwnd ? new IntPtr(hit) : HtTransparent;
        }
        return DefSubclassProc(hwnd, msg, wParam, lParam);
    }

    private static int GetResizeHit(IntPtr lParam, NativeRect rect, DpiScale dpi)
    {
        var raw = lParam.ToInt64();
        var x = (short)(raw & 0xFFFF);
        var y = (short)((raw >> 16) & 0xFFFF);
        if (x < rect.Left || x >= rect.Right || y < rect.Top || y >= rect.Bottom) return 0;

        var fromLeft = x - rect.Left;
        var fromRight = rect.Right - x - 1;
        var cornerX = (int)Math.Ceiling(8 * dpi.DpiScaleX);
        var vertical = (int)Math.Ceiling(8 * dpi.DpiScaleY);
        var side = (int)Math.Ceiling(5 * dpi.DpiScaleX);
        if (y - rect.Top < vertical)
            return fromLeft < cornerX ? 13 : fromRight < cornerX ? 14 : 12;
        if (rect.Bottom - y - 1 < vertical)
            return fromLeft < cornerX ? 16 : fromRight < cornerX ? 17 : 15;
        return fromLeft < side ? 10 : fromRight < side ? 11 : 0;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct NativePoint
    {
        public int X;
        public int Y;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct MinMaxInfo
    {
        public NativePoint Reserved;
        public NativePoint MaxSize;
        public NativePoint MaxPosition;
        public NativePoint MinTrackSize;
        public NativePoint MaxTrackSize;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct NativeRect
    {
        public int Left;
        public int Top;
        public int Right;
        public int Bottom;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct NativeWindowPlacement
    {
        public int Length;
        public int Flags;
        public int ShowCommand;
        public NativePoint MinPosition;
        public NativePoint MaxPosition;
        public NativeRect NormalPosition;
    }

    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Auto)]
    private struct MonitorInfo
    {
        public int Size;
        public NativeRect MonitorArea;
        public NativeRect WorkArea;
        public uint Flags;
    }

    private async void OnLoaded(object sender, RoutedEventArgs e)
    {
        try
        {
            if (_initialSettings == null) return;
            var settings = _initialSettings;
            _initialSettings = null;
            _startupTimeout.Start();
            StartupStep(global::IRSnap.InterfaceLanguage.Text("正在启动渲染引擎", "Starting renderer"), 0.18);
            RestoreWindowPlacement();
            App.Trace("界面：并行初始化数据库与 WebView2");
            var userData = Environment.GetEnvironmentVariable("IR_WEBVIEW_USER_DATA");
            if (string.IsNullOrWhiteSpace(userData))
                userData = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "IR Studio", "WebView2");
            Directory.CreateDirectory(userData);
            var extraBrowserArgs = Environment.GetEnvironmentVariable("WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS") ?? "";
            var browserArgs = extraBrowserArgs.Contains("--autoplay-policy=", StringComparison.OrdinalIgnoreCase)
                ? extraBrowserArgs
                : string.IsNullOrWhiteSpace(extraBrowserArgs)
                    ? "--autoplay-policy=no-user-gesture-required"
                    : extraBrowserArgs + " --autoplay-policy=no-user-gesture-required";
            var envOptions = new CoreWebView2EnvironmentOptions(ConfigureBrowserMediaHandling(browserArgs));
            var envTask = CoreWebView2Environment.CreateAsync(userDataFolder: userData, options: envOptions);

            // Give the independent card a render opportunity before controller creation.
            await Dispatcher.Yield(DispatcherPriority.Render);
            if (_closed) return;

            // Wait for database backup & schema check asynchronously while Frame 0 brand animation runs freely
            var startup = await settings;
            if (_closed) return;
            _bridge = new DesktopBridge(this);
            _bridge.LoadAppearance(startup);
            if (_closed) return;
            var dbTheme = _bridge.GetTheme();
            if (!string.Equals(dbTheme, _startupTheme, StringComparison.OrdinalIgnoreCase))
            {
                _startupTheme = dbTheme;
                ApplyFrameTheme(_startupTheme, _startupTheme == "dark" ? 0x1C1F33u : 0xF6F2FBu);
            }
            if(!_quick)_bridge.StartStartupWarmup(_json);
            StartupStep(global::IRSnap.InterfaceLanguage.Text("正在连接渲染内核", "Connecting renderer"), 0.34);

            CoreWebView2Environment environment;
            try
            {
                environment = await envTask;
            }
            catch (ArgumentException ex)
            {
                // Fallback if an external process shares the profile with different browser arguments
                App.Trace($"界面：WebView2 环境参数冲突，回退默认参数重试：{ex.GetType().Name}");
                environment = await CoreWebView2Environment.CreateAsync(userDataFolder: userData);
            }
            if (_closed) return;
            _environment = environment;
            LocalDiagnostics.RendererReady(environment.BrowserVersionString);
            App.Trace("界面：WebView2 环境已创建");
            if(_quick&&Entry.Launch is {} launch){
                _startupTimeout.Stop();
                _bridge.ConnectSnap(true);
                await ReceiveFile(launch.Action,launch.Path!);
                if(_closed)return;
                await _startWorkspace.Task;
                if(_closed)return;
                _quick=false;
                _quickTray?.Dispose();_quickTray=null;
                ShowInTaskbar=true;
                _startupTimeout.Start();
                _bridge.StartStartupWarmup(_json);
            }
            await WebView.EnsureCoreWebView2Async(environment);
            if (_closed) return;
            _surfaceLifetime = new WebSurfaceLifetime(this, WebView.CoreWebView2, () =>
            {
                if (!LiveViewers.Any(v => v.IsVisible || v.Opening || v.HasDraft) &&
                    _cutWindow?.IsVisible != true && _prismWindow?.IsVisible != true)
                    LocalMediaRequests.TrimHiddenCaches();
            });
            InstallWebViewResizeSubclass();
            App.Trace("界面：WebView2 控件已就绪");
            WebView.CoreWebView2.Settings.AreDefaultContextMenusEnabled = false;
            WebView.CoreWebView2.Settings.AreDevToolsEnabled = App.TestRunUsesIsolatedData;
            WebView.CoreWebView2.Settings.IsZoomControlEnabled = false;
            WebView.CoreWebView2.Settings.AreBrowserAcceleratorKeysEnabled = false;
            WebView.CoreWebView2.ProcessFailed += (_, pf) =>
            {
                if (!_closed) LocalDiagnostics.RendererFault(pf.ProcessFailedKind);
                App.Trace($"WebView2 进程异常：{pf.ProcessFailedKind} / {pf.Reason}");
                if (pf.ProcessFailedKind == CoreWebView2ProcessFailedKind.RenderProcessExited) { _embeddedDirty=false;_embeddedStreams?.Dispose();_embeddedStreams=null; }
                if (!_closed && !_retriedRenderer && pf.ProcessFailedKind == CoreWebView2ProcessFailedKind.RenderProcessExited && _page is { } page)
                {
                    _retriedRenderer = true;
                    Dispatcher.BeginInvoke(new Action(() =>
                    {
                        if (_closed) return;
                        try { page.Navigate(); App.Trace("界面：渲染进程退出，已重新导航"); }
                        catch (Exception ex) { App.Trace("界面：恢复失败 " + ex.GetType().Name); }
                    }), DispatcherPriority.ContextIdle);
                }
                if (!_closed && pf.ProcessFailedKind == CoreWebView2ProcessFailedKind.BrowserProcessExited)
                {
                    _detachMediaRequests?.Invoke();
                    _detachMediaRequests = null;
                }
            };
            _detachMediaRequests = LocalMediaRequests.Attach(WebView.CoreWebView2, _bridge);
            _thumbnailHost = new ThumbnailWebHost(WebView.CoreWebView2);
            _thumbnailHost.Refresh();
            WebView.CoreWebView2.WebMessageReceived += MessageReceived;
            WebView.CoreWebView2.ContainsFullScreenElementChanged += OnDomFullscreenChanged;
            _bridge.ConnectSnap();
            _bridge.StartLibraryWatcher(() => Dispatcher.BeginInvoke(new Action(() =>
            {
                if (!_closed) WebView.CoreWebView2?.PostWebMessageAsJson("{\"event\":\"libraryIndexChanged\"}");
                RefreshLibraryPickers();
            })));
            _bridge.StartNotebookAlarmDaemon(alarm => Dispatcher.BeginInvoke(new Action(() =>
            {
                if (_closed) return;
                try
                {
                    var web = WebView.CoreWebView2 ?? throw new InvalidOperationException();
                    web.PostWebMessageAsJson(JsonSerializer.Serialize(new
                    {
                    @event = "notebookAlarmTriggered",
                    alarmKey = alarm.AlarmKey,
                    noteId = alarm.NoteId,
                    categoryId = alarm.CategoryId,
                    todoId = alarm.TodoId,
                    title = alarm.Title,
                    detail = alarm.Detail,
                    triggerAt = alarm.TriggerAt
                    }, _json));
                }
                catch (Exception ex) when (ex is InvalidOperationException or System.Runtime.InteropServices.COMException)
                {
                    // Avoid exposing notebook titles on the lock screen.
                    _music?.NotifyReminder();
                }
                if (!IsActive || WindowState == System.Windows.WindowState.Minimized)
                {
                    FlashTaskbarGentle();
                }
            })));
            WebView.CoreWebView2.NavigationCompleted += CaptureWhenRequested;
            var captureView = Environment.GetEnvironmentVariable("IR_CAPTURE_VIEW");
            var initialView = JsonSerializer.Serialize(captureView, _json);
            _page = new EmbeddedWebPage(WebView.CoreWebView2, $"{_bridge.Appearance.Bootstrap}window.__IR_INITIAL_VIEW={initialView};");
            StartupStep(global::IRSnap.InterfaceLanguage.Text("正在加载工作台", "Loading workspace"), 0.48);
            _page.Navigate();
            App.Trace("界面：React 页面开始导航");
            if (!string.IsNullOrWhiteSpace(Environment.GetEnvironmentVariable("IR_CAPTURE_PATH")))
                _ = CaptureRequested(6000);
        }
        catch (Exception ex)
        {
            if (_closed) return;
            App.Trace("界面启动失败：" + ex.GetType().Name);
            var msg = ex is DataSafetyException
                ? (global::IRSnap.NativeStrings.Format("IR Studio 为保护现有数据已停止启动：{0}", ex.Message))
                : (global::IRSnap.NativeStrings.Format("IR Studio 启动失败：{0}", ex.Message));
            StartupFailed(msg,ex);
        }
    }

    private async void CaptureWhenRequested(object? sender, CoreWebView2NavigationCompletedEventArgs e)
    {
        if (!e.IsSuccess && !_startupRevealed && !_closed) { StartupFailed(global::IRSnap.InterfaceLanguage.Text("工作台导航失败：", "Navigation failed · ") + e.WebErrorStatus); return; }
        InstallWebViewResizeSubclass();
        App.Trace($"界面：导航完成，成功={e.IsSuccess}，状态={e.WebErrorStatus}");
        await Task.CompletedTask;
    }

    private async Task CaptureRequested(int delayMilliseconds)
    {
        if (Interlocked.Exchange(ref _captureStarted, 1) != 0) return;
        var output = Environment.GetEnvironmentVariable("IR_CAPTURE_PATH");
        if (string.IsNullOrWhiteSpace(output)) return;
        try
        {
            App.Trace($"截图：等待界面稳定，目标={output}");
            await Task.Delay(delayMilliseconds);
            var probe = await WebView.CoreWebView2.ExecuteScriptAsync("JSON.stringify({href:location.href,webview:!!window.chrome?.webview,cards:document.querySelectorAll('.asset-card').length,body:document.body.innerText.slice(0,120)})");
            App.Trace("截图：页面探针=" + probe);
            if (Environment.GetEnvironmentVariable("IR_CAPTURE_SELECT_FIRST") == "1")
            {
                var select = WebView.CoreWebView2.ExecuteScriptAsync("document.querySelector('.asset-card')?.click()");
                await Task.WhenAny(select, Task.Delay(1800));
                await Task.Delay(900);
            }
            var directory = Path.GetDirectoryName(output);
            if (!string.IsNullOrWhiteSpace(directory)) Directory.CreateDirectory(directory);
            await using var stream = new FileStream(output, FileMode.Create, FileAccess.Write, FileShare.Read);
            await WebView.CoreWebView2.CapturePreviewAsync(CoreWebView2CapturePreviewImageFormat.Png, stream);
            App.Trace("截图：已保存 " + output);
        }
        catch (Exception ex)
        {
            try { File.AppendAllText(Path.Combine(RI.Infrastructure.Data.DatabaseFactory.DataDirectory, "capture.log"), $"[{DateTime.Now:O}] {ex}\n"); } catch { }
        }
        finally
        {
            if (Environment.GetEnvironmentVariable("IR_CAPTURE_EXIT") == "1") Close();
        }
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct FlashWindowInfo
    {
        public uint cbSize;
        public IntPtr hwnd;
        public uint dwFlags;
        public uint uCount;
        public uint dwTimeout;
    }

    [DllImport("user32.dll")]
    [return: MarshalAs(UnmanagedType.Bool)]
    private static extern bool FlashWindowEx(ref FlashWindowInfo pwfi);

    private void FlashTaskbarGentle()
    {
        try
        {
            var hwnd = new WindowInteropHelper(this).Handle;
            if (hwnd == IntPtr.Zero) return;
            var info = new FlashWindowInfo
            {
                cbSize = (uint)Marshal.SizeOf<FlashWindowInfo>(),
                hwnd = hwnd,
                dwFlags = 0x00000003 | 0x0000000C, // FLASHW_ALL | FLASHW_TIMERNOFG
                uCount = 3,
                dwTimeout = 0
            };
            FlashWindowEx(ref info);
        }
        catch { /* Ignore Win32 flash failure */ }
    }
}
