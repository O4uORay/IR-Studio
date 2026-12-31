using System.IO;
using System.Text;
using System.Text.Json;
using System.Windows;
using System.Windows.Interop;
using Microsoft.Web.WebView2.Core;

namespace RI.DesktopHost;

public partial class MediaViewerWindow : Window
{
    private readonly CoreWebView2Environment _environment;
    private readonly DesktopBridge _bridge;
    private readonly WindowFullscreenController _fullscreen;
    private readonly Action<string, JsonElement> _notifyMain;
    private readonly JsonSerializerOptions _json = new(JsonSerializerDefaults.Web);
    private JsonElement _pendingPayload;
    private JsonElement? _pendingHotkeys;
    private EmbeddedWebPage? _page;
    private bool _webReady;
    private CoreWebView2? _core;
    private LocalMediaRequests.Subscription? _mediaRequests;

    public MediaViewerWindow(
        CoreWebView2Environment environment,
        DesktopBridge bridge,
        Action<string, JsonElement> notifyMain)
    {
        InitializeComponent();
        Title=IRSnap.NativeStrings.Get("IR 查看器");
        _fullscreen = new(this);
        _fullscreen.Changed += PostWindowPresentation;
        SourceInitialized += OnSourceInitialized;
        StateChanged += OnWindowStateChanged;
        SizeChanged += (_, _) => QueueViewportSync();
        DpiChanged += (_, _) => QueueViewportSync();
        IsVisibleChanged += (_, _) => QueueViewportSync();
        _environment = environment;
        _bridge = bridge;
        ViewerWebView.DefaultBackgroundColor = System.Drawing.Color.FromArgb(23,25,32);
        WindowStartupLocation = WindowStartupLocation.Manual;
        _notifyMain = notifyMain;

        Closing += OnClosing;
        Closed += OnClosed;
    }

    internal void PostAppearance(string theme, JsonElement message)
    {
        if (!_webReady || _core == null || _closed) return;
        var skin = message.TryGetProperty("skin", out var value) ? ThemePreference.SkinId(value) : _bridge.Appearance.Skin;
        var args = new { theme, skin = new ThemePreference(theme, skin).Skin };
        _core.PostWebMessageAsJson(JsonSerializer.Serialize(new { @event = "viewerEvent", action = "appearanceChanged", args }, _json));
    }

    internal void PostHotkeyBindings(JsonElement args)
    {
        if (_closed) return;
        if (!_webReady || _core is null)
        {
            _pendingHotkeys = args.Clone();
            return;
        }
        _core.PostWebMessageAsJson(JsonSerializer.Serialize(new { @event = "viewerEvent", action = "hotkeysChanged", args }, _json));
    }

    private readonly TaskCompletionSource<bool> _ready = new(TaskCreationOptions.RunContinuationsAsynchronously);
    private WebSurfaceLifetime? _surfaceLifetime;
    private Task _release = Task.CompletedTask;
    private long _revision;
    private bool _sizing;
    private bool _destroying;
    private ViewerStreams? _streams;
    private bool _started;
    internal bool HasDraft {get;private set;}
    internal bool Opening=>_opening>0;
    private int _opening;
    internal void Send(string action,object args){
        if(!_closed&&_webReady&&_core!=null)
            _core.PostWebMessageAsJson(JsonSerializer.Serialize(new{@event="viewerEvent",action,args},_json));
    }
    internal bool EnqueueAudio(JsonElement payload){
        if(!_webReady||_closed||!IsVisible||!_release.IsCompleted||!payload.TryGetProperty("audioAction",out var action))return false;
        if(action.GetString() is not ("enqueue" or "next"))return false;
        Send("audioQueue",payload);
        return true;
    }
    private bool DraftState(JsonElement args){
        HasDraft=args.GetProperty("dirty").GetBoolean();return true;
    }
    private async Task<bool> Navigate(JsonElement args){
        if(HasDraft){Send("confirmNavigation",args);return false;}
        await _bridge.NavigateViewer(this,args.GetProperty("path").GetString()!);
        return true;
    }
    internal event Action? ViewerDismissed;

    internal void Prewarm()
    {
        if (_started) return;
        _started = true;
        // WPF attaches the HwndHost visual tree only on the first Show. Bootstrap offscreen
        // without focus or taskbar presence, then keep the initialized HWND hidden.
        var activation = ShowActivated;
        var taskbar = ShowInTaskbar;
        var opacity = Opacity;
        ShowActivated = ShowInTaskbar = false;
        Opacity = 0;
        Left = SystemParameters.VirtualScreenLeft - Width - 100;
        Top = SystemParameters.VirtualScreenTop;
        Show();
        UpdateLayout();
        Hide();
        ShowActivated = activation;
        ShowInTaskbar = taskbar;
        Opacity = opacity;
        InitializeViewer();
    }

    internal async Task PresentAsync(JsonElement payload, Window anchor)
    {
        _opening++;
        try{await PresentCore(payload,anchor);}
        finally{_opening--;}
    }

    // A hidden reusable controller can prepare its first image before Show().
    // Only the matching presentation may release the gate; old replies are ignored.
    private sealed record OpeningImage(long Revision, string Token)
    {
        internal TaskCompletionSource<string> Ready { get; } =
            new(TaskCreationOptions.RunContinuationsAsynchronously);
    }
    private OpeningImage? _openingImage;
    internal string? LastImageReveal { get; private set; }

    private bool ImageDecoded(JsonElement args)
    {
        if (_openingImage is not { } pending || pending.Revision != _revision ||
            args.ValueKind != JsonValueKind.Object ||
            !args.TryGetProperty("token", out var token) || token.GetString()!=pending.Token ||
            !args.TryGetProperty("source", out var source) || source.GetString() is not ("original" or "thumbnail"))
            return false;
        return pending.Ready.TrySetResult(source.GetString()!);
    }

    private async Task<bool> PrepareImageAsync(JsonElement payload, long revision)
    {
        var pending = new OpeningImage(revision, Guid.NewGuid().ToString("N"));
        _openingImage = pending;
        try
        {
            var message = System.Text.Json.Nodes.JsonNode.Parse(payload.GetRawText())!.AsObject();
            message["presentationToken"] = pending.Token;
            _core!.PostWebMessageAsJson(JsonSerializer.Serialize(new { @event = "viewerPayload", payload = message }, _json));
            var ready = pending.Ready.Task;
            await Task.WhenAny(ready, Task.Delay(120));
            if (_closed || _destroying || _revision != revision || _openingImage != pending) return false;
            LastImageReveal = ready.IsCompletedSuccessfully ? ready.Result : "placeholder";
            return true;
        }
        finally { if (_openingImage == pending) _openingImage = null; }
    }

    private async Task PresentCore(JsonElement payload,Window anchor)
    {
        var revision = ++_revision;
        if (_openingImage is { } superseded)
        {
            _openingImage = null;
            superseded.Ready.TrySetResult("superseded");
            if (_release.IsCompleted) _release = ReleaseAndHideAsync(superseded.Revision);
        }
        var next = payload.Clone();
        Prewarm();
        try
        {
            if (!await _ready.Task.WaitAsync(TimeSpan.FromSeconds(15))) throw new InvalidOperationException(global::IRSnap.InterfaceLanguage.Text("查看器加载失败", "Viewer failed to load"));
        }
        catch (TimeoutException)
        {
            DestroyViewer();
            throw;
        }
        await _release;
        if (_closed) throw new InvalidOperationException(global::IRSnap.InterfaceLanguage.Text("查看器已关闭", "Viewer closed"));
        if (revision != _revision) return;
        if(HasDraft)throw new InvalidOperationException(global::IRSnap.InterfaceLanguage.Text("请先保存或放弃查看器中的编辑","Keep or discard the current edits first"));
        var reopening = !IsVisible;
        LastImageReveal = null;
        _mediaRequests?.ReleaseCurrent();
        _pendingPayload = next;
        var item=next.GetProperty("asset");
        _streams?.Dispose();
        _streams=item.GetProperty("kind").GetString()=="video"?new ViewerStreams(item.GetProperty("path").GetString()!):null;
        Title=(item.TryGetProperty("name",out var name)?name.GetString():"")+"  ·  IR Studio";
        if (!IsVisible || WindowState == WindowState.Minimized) _fullscreen.SetWorkArea(false);
        if (!_fullscreen.State.Fullscreen && ResizeMode != ResizeMode.CanResize) ResizeMode = ResizeMode.CanResize;
        // Keep audio and video on their normal immediate presentation path.
        var prepare = reopening && item.GetProperty("kind").GetString()=="image";
        if (reopening)
        {
            if (WindowState == WindowState.Normal) ApplyIdealSizeFromPayload(next, anchor);
            if (prepare && !await PrepareImageAsync(next,revision)) return;
            Show();
        }
        SyncViewport();
        if (!prepare) _core!.PostWebMessageAsJson(JsonSerializer.Serialize(new { @event = "viewerPayload", payload = next }, _json));
        if (ShowActivated) Activate();
        PostWindowPresentation();
    }

    private void OnClosing(object? sender, System.ComponentModel.CancelEventArgs e)
    {
        if (_destroying) return;
        e.Cancel = true;
        _ = Dispatcher.InvokeAsync(Dismiss);
    }

    internal void Dismiss()
    {
        if (_closed || _destroying || !_release.IsCompleted) return;
        if(HasDraft){Send("confirmClose",new{});return;}
        ++_revision;
        if (_openingImage is { } pending)
        {
            _openingImage = null;
            pending.Ready.TrySetResult("dismissed");
        }
        else if (!IsVisible) return;
        _release = ReleaseAndHideAsync(_revision);
    }

    private async Task ReleaseAndHideAsync(long closingRevision)
    {
        try
        {
            // ExecuteScriptAsync returns only after the synchronous unmount and decoder release.
            if (_core is null || await _core.ExecuteScriptAsync(
                "window.dispatchEvent(new Event('ir-release-viewer')); !document.querySelector('video,audio,.cs-sv-stage')")
                .WaitAsync(TimeSpan.FromSeconds(3)) != "true")
                throw new InvalidOperationException(global::IRSnap.InterfaceLanguage.Text("查看器未释放媒体", "Viewer still using media"));
            if (_closed) return;
            _mediaRequests?.ReleaseCurrent();
            _streams?.Dispose();_streams=null;
            _pendingPayload = default;
            Hide();
            _fullscreen.SetWorkArea(false);
            if (ResizeMode != ResizeMode.CanResize) ResizeMode = ResizeMode.CanResize;
            Topmost = false;
        }
        catch (Exception ex)
        {
            if (_closed) return;
            App.Trace("回收异常查看器 " + ex.GetType().Name);
            DestroyViewer();
        }
        if (_revision == closingRevision || _closed) ViewerDismissed?.Invoke();
    }

    internal void DestroyViewer()
    {
        if (_closed || _destroying) return;
        _destroying = true;
        _revision++;
        Close();
    }

    private bool _closed;

    internal bool DisplaysAsset(long assetId)
        => _pendingPayload.ValueKind == JsonValueKind.Object &&
           _pendingPayload.TryGetProperty("asset", out var asset) &&
           asset.ValueKind == JsonValueKind.Object &&
           asset.TryGetProperty("id", out var value) &&
           value.ValueKind == JsonValueKind.Number && value.TryGetInt64(out var id) && id == assetId;

    internal async Task ReleaseAssetMediaAsync(string fullPath)
    {
        try
        {
            await LocalMediaRequests.ReleaseAssetAsync(ViewerWebView.CoreWebView2, fullPath);
        }
        catch (Exception) when (_closed)
        {
            // Closing the window already disposed the media renderer.
        }
    }

    private void ApplyIdealSizeFromPayload(JsonElement payload, Window anchor)
    {
        var work = WindowFullscreenController.WorkArea(anchor);
        var maxW = Math.Max(520, work.Width * 0.82);
        var maxH = Math.Max(400, work.Height * 0.82);

        string kind = "image";
        double mediaW = 0;
        double mediaH = 0;
        if (payload.ValueKind == JsonValueKind.Object && payload.TryGetProperty("asset", out var asset) && asset.ValueKind == JsonValueKind.Object)
        {
            if (asset.TryGetProperty("kind", out var k) && k.ValueKind == JsonValueKind.String)
                kind = k.GetString() ?? "image";
            if (asset.TryGetProperty("width", out var w) && w.ValueKind == JsonValueKind.Number && w.TryGetDouble(out var wv))
                mediaW = wv;
            if (asset.TryGetProperty("height", out var h) && h.ValueKind == JsonValueKind.Number && h.TryGetDouble(out var hv))
                mediaH = hv;
        }

        double targetW;
        double targetH;
        if (kind == "audio")
        {
            targetW = 470;
            targetH = 620;
        }
        else if (_bridge.ReadViewerSize() is { } remembered)
        {
            targetW = Math.Clamp(remembered.Width, MinWidth, Math.Max(MinWidth, work.Width));
            targetH = Math.Clamp(remembered.Height, MinHeight, Math.Max(MinHeight, work.Height));
        }
        else if (mediaW > 0 && mediaH > 0)
        {
            var ratio = mediaW / mediaH;
            targetW = Math.Min(maxW, Math.Max(560, mediaW));
            targetH = targetW / ratio;
            if (targetH > maxH)
            {
                targetH = maxH;
                targetW = targetH * ratio;
            }
            if (targetW < 460) targetW = 460;
            if (targetH < 340) targetH = 340;
        }
        else
        {
            targetW = Math.Min(maxW, 1080);
            targetH = Math.Min(maxH, 700);
        }

        Width = Math.Round(targetW);
        Height = Math.Round(targetH);
        _fullscreen.CenterOn(anchor);
    }

    private async void InitializeViewer()
    {
        try
        {
            await ViewerWebView.EnsureCoreWebView2Async(_environment);
            if (_closed) return;
            _core = ViewerWebView.CoreWebView2;
            _surfaceLifetime = new WebSurfaceLifetime(this, _core);
            _core.Settings.AreDefaultContextMenusEnabled = false;
            _core.Settings.AreDevToolsEnabled = App.TestRunUsesIsolatedData;
            _core.Settings.IsZoomControlEnabled = false;
            _core.Settings.AreBrowserAcceleratorKeysEnabled = false;
            _mediaRequests = new LocalMediaRequests.Subscription(_core, _bridge);
            _core.WebMessageReceived += MessageReceived;
            _core.ContainsFullScreenElementChanged += OnDomFullscreenChanged;
            _core.NavigationCompleted += OnNavigationCompleted;

            _page = new EmbeddedWebPage(_core, _bridge.Appearance.Bootstrap + "window.__IR_WINDOW_MODE__='viewer';",viewer:true);
            _page.Navigate();
        }
        catch
        {
            if (!_closed) DestroyViewer();
        }
    }

    private void OnNavigationCompleted(object? sender, CoreWebView2NavigationCompletedEventArgs e)
    {
        if (_closed) return;
        if (!e.IsSuccess) DestroyViewer();
    }

    private bool Ready()
    {
        _webReady = true;
        _ready.TrySetResult(true);
        PostWindowPresentation();
        if (_pendingHotkeys is not { } hotkeys) return true;
        _pendingHotkeys = null;
        PostHotkeyBindings(hotkeys);
        return true;
    }

    private void OnSourceInitialized(object? sender, EventArgs e)
    {
        var hwnd = new WindowInteropHelper(this).Handle;
        HwndSource.FromHwnd(hwnd)?.AddHook(WindowMessageHook);
    }

    private const int WmExitSizeMove = 0x0232;

    private IntPtr WindowMessageHook(IntPtr hwnd, int message, IntPtr wParam, IntPtr lParam, ref bool handled)
    {
        // Only interactive WM_SIZING, never maximize, moving, DPI or a tool drawer.
        if (message == 0x0214) _sizing = true;
        if (message == WmExitSizeMove)
        {
            if (_sizing && IsVisible && WindowState == WindowState.Normal && !_fullscreen.State.Fullscreen &&
                _pendingPayload.ValueKind == JsonValueKind.Object &&
                _pendingPayload.GetProperty("asset").GetProperty("kind").GetString() is "image" or "video")
                _bridge.RememberViewerSize(ActualWidth, ActualHeight);
            _sizing = false;
            QueueViewportSync();
        }
        handled = _fullscreen.TryApplyMonitorBounds(hwnd, message, lParam);
        return IntPtr.Zero;
    }

    private void OnDomFullscreenChanged(object? sender, object args)
    {
        if (!_closed && sender is CoreWebView2 core) _fullscreen.SyncDomFullscreen(core.ContainsFullScreenElement);
    }

    private void OnWindowStateChanged(object? sender, EventArgs args) => PostWindowPresentation();

    private bool _syncQueued;

    private void SyncViewport()
    {
        if (_closed || _destroying || !IsVisible || _core is null || WindowState == WindowState.Minimized) return;
        UpdateLayout();
        // HwndHost maps the stretched control to physical pixels using the current DPI.
        ViewerWebView.UpdateWindowPos();
    }

    private void QueueViewportSync()
    {
        if (_syncQueued || !IsVisible || _core is null || _closed || _destroying) return;
        _syncQueued = true;
        Dispatcher.InvokeAsync(() =>
        {
            _syncQueued = false;
            SyncViewport();
        }, System.Windows.Threading.DispatcherPriority.Loaded);
    }

    private void PostWindowPresentation()
    {
        QueueViewportSync();
        if (_closed || !_webReady || _fullscreen.Transitioning) return;
        var state = _fullscreen.State;
        _core?.PostWebMessageAsJson(JsonSerializer.Serialize(new
        {
            @event = "windowStateChanged",
            state.CanResize,
            state.Fullscreen,
            state.IsMaximized
        }, _json));
    }

    private void OnClosed(object? sender, EventArgs e)
    {
        _closed = true;
        _surfaceLifetime?.Dispose();
        _surfaceLifetime = null;
        _streams?.Dispose();_streams=null;
        _webReady = false;
        Closing -= OnClosing;
        _ready.TrySetResult(false);
        _openingImage?.Ready.TrySetResult("closed");
        _openingImage = null;
        Closed -= OnClosed;
        _fullscreen.Changed -= PostWindowPresentation;
        try
        {
            if (_core is not null)
            {
                _core.WebMessageReceived -= MessageReceived;
                _core.ContainsFullScreenElementChanged -= OnDomFullscreenChanged;
                _core.NavigationCompleted -= OnNavigationCompleted;
            }
        }
        finally
        {
            try { _mediaRequests?.Dispose(); }
            finally
            {
                _mediaRequests = null;
                _page = null;
                _core = null;
                ViewerWebView.Dispose();
            }
        }
    }

    private async void MessageReceived(object? sender, CoreWebView2WebMessageReceivedEventArgs e)
    {
        if (_page?.Accepts(e) != true) return;
        string id = "unknown";
        try
        {
            using var doc = JsonDocument.Parse(e.WebMessageAsJson);
            var root = doc.RootElement;
            id = root.GetProperty("id").GetString() ?? id;
            var method = root.GetProperty("method").GetString() ?? "";
            var args = root.TryGetProperty("args", out var value) ? value.Clone() : default;

            object? result = method switch
            {
                "startWindowDrag" or "windowDrag" => _fullscreen.BeginDrag(),
                "beginWindowResize" or "windowResize" => _fullscreen.BeginResize(ReadDirectionArgument(args)),
                "getUiSettings" => await _bridge.ReadViewerSettingsAsync(),
                "viewerImageExport" => await _bridge.SaveViewedImage(this,args),
                "viewerReady" => Ready(),
                "viewerImageDecoded" => ImageDecoded(args),
                "audioInfo"=>await Task.Run(()=>_bridge.LocalTrack(_pendingPayload.GetProperty("asset").GetProperty("path").GetString()!)),
                "stagePlayback" or "stageStatus" or "stageFocus" or "musicDesktop" or "desktopWidgets"=>_bridge.StageRequest(this,method,args),
                "stageMini"=>MiniAudio(args.GetProperty("mini").GetBoolean()),
                "videoOutput" when _streams!=null=>_streams.Output(args),
                "viewerStreams" when _streams!=null=>await _streams.Request(this,args),
                "viewerDirty" => DraftState(args),
                "openLocalMedia" => await Navigate(args),
                "viewerWorkArea" => _fullscreen.SetWorkArea(ReadFullscreenArgument(args)),
                "windowGetState"  => _fullscreen.State,
                "setWindowFullscreen" => _fullscreen.SetFullscreen(ReadFullscreenArgument(args)),
                "windowMinimize" => HandleMinimize(),
                "windowMaximize" => HandleMaximize(),
                "windowClose" => HandleClose(),
                "viewerToggleTopmost" => HandleToggleTopmost(),
                "viewerEnsureWidth" => HandleEnsureWidth(args),
                "viewerAction" => HandleViewerAction(args),
                _ => await _bridge.InvokeAsync(method, args)
            };

            if (_closed) return;
            ViewerWebView.CoreWebView2?.PostWebMessageAsJson(JsonSerializer.Serialize(new { id, result }, _json));
        }
        catch (Exception ex)
        {
            if (!_closed) ViewerWebView.CoreWebView2?.PostWebMessageAsJson(JsonSerializer.Serialize(new { id, error = ex.Message }, _json));
        }
    }

    private static string ReadDirectionArgument(JsonElement args)
    {
        if (args.ValueKind != JsonValueKind.Object || !args.TryGetProperty("direction", out var value) ||
            value.ValueKind != JsonValueKind.String || string.IsNullOrWhiteSpace(value.GetString()))
            throw new ArgumentException(global::IRSnap.InterfaceLanguage.Text("缺少有效的窗口缩放方向参数。", "Missing resize direction."));
        return value.GetString()!;
    }

    private static bool ReadFullscreenArgument(JsonElement args)
    {
        if (args.ValueKind != JsonValueKind.Object || !args.TryGetProperty("fullscreen", out var value) ||
            value.ValueKind is not (JsonValueKind.True or JsonValueKind.False))
            throw new ArgumentException(global::IRSnap.InterfaceLanguage.Text("全屏参数必须是布尔值。", "Expected full-screen flag."));
        return value.GetBoolean();
    }

    private bool HandleEnsureWidth(JsonElement args)
    {
        if (WindowState != WindowState.Normal) return false;
        double minW = 860;
        if (args.ValueKind == JsonValueKind.Object && args.TryGetProperty("minWidth", out var prop)
            && prop.ValueKind == JsonValueKind.Number && prop.TryGetDouble(out var v) && double.IsFinite(v))
            minW = v;
        var work = WindowFullscreenController.WorkArea(this);
        var target = Math.Min(work.Width * 0.92, minW);
        if (Width < target)
        {
            var delta = target - Width;
            Width = Math.Round(target);
            Left = Math.Round(Math.Max(work.Left, Math.Min(work.Right - Width, Left - delta * 0.5)));
        }
        return true;
    }

    private bool HandleMinimize()
    {
        _fullscreen.SetFullscreen(false);
        WindowState = WindowState.Minimized;
        return true;
    }

    private bool HandleMaximize()
    {
        if (_fullscreen.State.Fullscreen) return !_fullscreen.SetFullscreen(false).Fullscreen;
        WindowState = WindowState == WindowState.Maximized ? WindowState.Normal : WindowState.Maximized;
        return true;
    }

    private bool HandleClose()
    {
        Dismiss();
        return true;
    }

    private bool HandleToggleTopmost()
    {
        Topmost = !Topmost;
        return Topmost;
    }

    private bool HandleViewerAction(JsonElement args)
    {
        if (args.ValueKind == JsonValueKind.Object && args.TryGetProperty("action", out var act) && act.ValueKind == JsonValueKind.String)
        {
            _notifyMain(act.GetString()!, args.Clone());
        }
        return true;
    }
}
