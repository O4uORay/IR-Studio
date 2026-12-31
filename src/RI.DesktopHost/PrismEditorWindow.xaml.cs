using System.ComponentModel;
using System.IO;
using System.Text;
using System.Text.Json;
using System.Windows;
using System.Windows.Interop;
using Microsoft.Web.WebView2.Core;

namespace RI.DesktopHost;

public partial class PrismEditorWindow : Window
{
    private readonly CoreWebView2Environment _environment;
    private readonly DesktopBridge _bridge;
    private readonly WindowFullscreenController _fullscreen;
    private readonly Action<string, JsonElement> _notifyMain;
    private readonly JsonSerializerOptions _json = new(JsonSerializerDefaults.Web);
    private readonly TaskCompletionSource<bool> _ready = new(TaskCreationOptions.RunContinuationsAsynchronously);
    private EmbeddedWebPage? _page;
    private CoreWebView2? _core;
    private Action? _detachMediaRequests;
    private JsonElement? _pendingPayload;
    private readonly bool _cut;
    private readonly bool _picker;
    private readonly bool _forCreative;
    private PrismEditorWindow? _library;
    private bool _webReady;
    private bool _browserGone;
    private bool _cutInterrupted;
    private bool _started;
    private bool _closed;
    private bool _dirty;
    private bool _closingApproved;
    private bool _closeRequested;
    private bool _syncQueued;

    internal bool HasUnsavedChanges => _dirty && !_closed && !_closingApproved;

    public PrismEditorWindow(
        CoreWebView2Environment environment,
        DesktopBridge bridge,
        Action<string, JsonElement> notifyMain,
        Window anchor, bool cut = false, bool picker = false, bool forCreative = false)
    {
        InitializeComponent();
        _cut = cut;
        _picker = picker;
        _forCreative = forCreative;
        if (picker) Title = global::IRSnap.InterfaceLanguage.Text("IR 素材库", "IR library");
        if (cut) Title = "IR Cut";
        Icon = anchor.Icon;
        _environment = environment;
        _bridge = bridge;
        ApplyKnownEditorBacking();
        _notifyMain = notifyMain;
        _fullscreen = new(this);
        _fullscreen.Changed += PostWindowPresentation;
        SourceInitialized += OnSourceInitialized;
        StateChanged += (_, _) => PostWindowPresentation();
        SizeChanged += (_, _) => QueueViewportSync();
        DpiChanged += (_, _) => QueueViewportSync();
        IsVisibleChanged += (_, _) => QueueViewportSync();
        Closing += OnClosing;
        Closed += OnClosed;

        ApplyInitialPlacement(anchor);
    }

    private void ApplyInitialPlacement(Window anchor)
    {
        var saved = _cut || _picker ? null : _bridge.ReadPrismWindowBounds();
        var work = WindowFullscreenController.WorkArea(anchor);
        if (saved is { Width: >= 960, Height: >= 600 })
        {
            Width = Math.Min(work.Width, Math.Max(MinWidth, saved.Width));
            Height = Math.Min(work.Height, Math.Max(MinHeight, saved.Height));
            Left = Math.Clamp(saved.Left, work.Left, Math.Max(work.Left, work.Right - Width));
            Top = Math.Clamp(saved.Top, work.Top, Math.Max(work.Top, work.Bottom - Height));
            if (saved.Maximized) WindowState = WindowState.Maximized;
            return;
        }

        Width = Math.Round(Math.Min(Math.Max(1180, work.Width * 0.88), Math.Min(1560, work.Width)));
        Height = Math.Round(Math.Min(Math.Max(720, work.Height * 0.88), Math.Min(960, work.Height)));
        Left = Math.Round(work.Left + Math.Max(0, (work.Width - Width) * 0.5));
        Top = Math.Round(work.Top + Math.Max(0, (work.Height - Height) * 0.5));
    }

    private void SaveCurrentPlacement()
    {
        try
        {
            var maximized = WindowState == WindowState.Maximized;
            var rect = WindowState == WindowState.Normal
                ? new Rect(Left, Top, Width, Height)
                : RestoreBounds;
            if (!_cut && !_picker && rect.Width >= 960 && rect.Height >= 600 &&
                double.IsFinite(rect.Left) && double.IsFinite(rect.Top))
            {
                _bridge.SavePrismWindowBounds(rect.Left, rect.Top, rect.Width, rect.Height, maximized);
            }
        }
        catch { /* ignore placement write failure */ }
    }

    internal async Task PresentAsync(JsonElement payload)
    {
        var next = payload.Clone();
        _pendingPayload = next;

        if (!_started)
        {
            _started = true;
            Show();
            InitializePrismWebView();
        }
        else
        {
            if (WindowState == WindowState.Minimized) WindowState = WindowState.Normal;
            if (!IsVisible) Show();
            Activate();
        }

        if (!await _ready.Task.WaitAsync(TimeSpan.FromSeconds(20)))
            throw new InvalidOperationException(global::IRSnap.InterfaceLanguage.Text("IR Prism 窗口初始化失败。", "Couldn’t open IR Prism."));
        if (_closed || _core is null) return;

        if (_pendingPayload is { } queued)
        {
            _pendingPayload = null;
            _core.PostWebMessageAsJson(JsonSerializer.Serialize(new
            {
                @event = "prismPayload",
                payload = queued
            }, _json));
        }

        if (WindowState == WindowState.Minimized) WindowState = WindowState.Normal;
        if (!IsVisible) Show();
        SyncViewport();
        Activate();
        PostWindowPresentation();
    }

    internal void ActivateAndRequestClose()
    {
        if (_closed) return;
        if (WindowState == WindowState.Minimized) WindowState = WindowState.Normal;
        if (!IsVisible) Show();
        Activate();
        if (_dirty && _webReady && _core is not null)
        {
            if (!_closeRequested)
            {
                _closeRequested = true;
                _core.PostWebMessageAsJson(JsonSerializer.Serialize(new { @event = "prismCloseRequested" }, _json));
            }
            return;
        }
        _closingApproved = true;
        Close();
    }

    internal void ForceCloseIfClean()
    {
        if (_closed || _dirty) return;
        _closingApproved = true;
        Close();
    }

    private async void InitializePrismWebView()
    {
        try
        {
            await PrismWebView.EnsureCoreWebView2Async(_environment);
            if (_closed) return;
            _core = PrismWebView.CoreWebView2;
            _core.Settings.AreDefaultContextMenusEnabled = false;
            _core.Settings.AreDevToolsEnabled = App.TestRunUsesIsolatedData;
            _core.Settings.IsZoomControlEnabled = false;
            _core.Settings.AreBrowserAcceleratorKeysEnabled = false;
            _detachMediaRequests = LocalMediaRequests.Attach(_core, _bridge);
            _core.WebMessageReceived += MessageReceived;
            if (_cut) _core.ProcessFailed += CutProcessFailed;
            _core.ContainsFullScreenElementChanged += OnDomFullscreenChanged;
            _core.NavigationCompleted += OnNavigationCompleted;

            // Reopening immediately after a theme click must use the last accepted write.
            var pending = _bridge.AppearanceFlush;
            if (!pending.IsCompleted)
            {
                try { await pending; }
                catch (Exception) { /* The original caller receives the storage error. */ }
                if (_closed) return;
            }
            ApplyKnownEditorBacking();
            var mode = _picker ? "cut-library" : _cut ? "cut" : "prism";
            _page = new EmbeddedWebPage(_core, EditorBootstrap(mode), pagePath: "/" + mode + ".html");
            _page.Navigate();
        }
        catch (Exception ex)
        {
            App.Trace("IR Prism 独立窗口初始化异常：" + ex.GetType().Name);
            _ready.TrySetResult(false);
            if (!_closed)
            {
                _closingApproved = true;
                Close();
            }
        }
    }

    // This must stay outside the web page: even a dead renderer needs an exit.
    private void CutProcessFailed(object? sender, CoreWebView2ProcessFailedEventArgs e)
    {
        if (_closed || _closingApproved) return;
        var kind = e.ProcessFailedKind;
        App.Trace($"IR Cut WebView2 {kind} / {e.Reason}");
        if (kind is not (CoreWebView2ProcessFailedKind.RenderProcessExited or
            CoreWebView2ProcessFailedKind.RenderProcessUnresponsive or CoreWebView2ProcessFailedKind.BrowserProcessExited)) return;
        if (kind == CoreWebView2ProcessFailedKind.BrowserProcessExited) _browserGone = true;
        var waiting = kind == CoreWebView2ProcessFailedKind.RenderProcessUnresponsive && !_browserGone;
        Dispatcher.BeginInvoke(new Action(() => ShowCutRecovery(waiting)));
    }

    private void ShowCutRecovery(bool waiting)
    {
        if (_closed || _closingApproved) return;
        _closeRequested = false;
        _cutInterrupted = true;
        if (!waiting) _webReady = false;
        PrismWebView.Visibility = Visibility.Hidden;
        CutRecovery.Visibility = Visibility.Visible;
        UpdateRecoveryText(waiting);
    }

    internal void ApplyNativeLanguage()
    {
        if (_picker) Title = IRSnap.NativeStrings.Get("IR 素材库");
        _library?.ApplyNativeLanguage();
        if (CutRecovery.Visibility == Visibility.Visible)
            UpdateRecoveryText(CutWait.Visibility == Visibility.Visible);
    }

    private void UpdateRecoveryText(bool waiting)
    {
        CutWait.Content = IRSnap.NativeStrings.Get("继续等待");
        CutRecoveryTitle.Text = waiting ? IRSnap.NativeStrings.Get("IR Cut 暂时没有响应") : IRSnap.NativeStrings.Get("IR Cut 显示进程已退出");
        CutRecoveryHint.Text = _browserGone
            ? IRSnap.NativeStrings.Get("请关闭此窗口并重新启动 IR。再次进入 Cut 时，如有恢复副本，请选“恢复工程”。最后未保存的操作可能丢失。")
            : IRSnap.NativeStrings.Get("重新载入后可从最近的自动保存继续，尚未写入的改动可能丢失。") +
              (waiting ? IRSnap.NativeStrings.Get("如果正在处理较大的工程，建议先继续等待。") : "");
        CutWait.Visibility = waiting ? Visibility.Visible : Visibility.Collapsed;
        CutReload.Content = _browserGone ? IRSnap.NativeStrings.Get("关闭剪辑窗口") : IRSnap.NativeStrings.Get("重新载入剪辑窗口");
    }

    private void WaitForCut(object sender, RoutedEventArgs e)
    {
        if (_browserGone) return;
        _cutInterrupted = false;
        PostAppearance();
        CutRecovery.Visibility = Visibility.Collapsed;
        PrismWebView.Visibility = Visibility.Visible;
        QueueViewportSync();
    }

    private void RecoverCut(object sender, RoutedEventArgs e)
    {
        if (_browserGone || _page is null) { _closingApproved = true; Close(); return; }
        _webReady = false;
        _closeRequested = false;
        try
        {
            ApplyKnownEditorBacking();
            _page.ReloadCut(EditorBootstrap("cut"));
            PrismWebView.Visibility = Visibility.Visible;
            CutRecovery.Visibility = Visibility.Collapsed;
        }
        catch (Exception ex)
        {
            App.Trace("IR Cut reload failed " + ex.GetType().Name);
            _browserGone = true;
            ShowCutRecovery(false);
        }
    }

    private static bool RecordCutDiagnostic(JsonElement args)
    {
        if (args.TryGetProperty("code", out var field) && field.ValueKind == JsonValueKind.String &&
            field.GetString() is { Length: > 0 and <= 90 } code &&
            code.All(c => char.IsAsciiLetterOrDigit(c) || c == ':'))
            App.Trace("IR Cut panel " + code);
        return true;
    }

    private void OnNavigationCompleted(object? sender, CoreWebView2NavigationCompletedEventArgs e)
    {
        if (_closed) return;
        if (!e.IsSuccess)
        {
            if (_cut && _cutInterrupted) { ShowCutRecovery(false); return; }
            _ready.TrySetResult(false);
            _closingApproved = true;
            Close();
        }
    }

    internal void RefreshLibraryPicker()
    {
        if (_library is not { _closed: false, _webReady: true } picker) return;
        picker._core?.PostWebMessageAsJson("{\"event\":\"libraryIndexChanged\"}");
    }

    internal void SendLibrary(JsonElement args)
    {
        if (!_closed && !_picker && _webReady)
            _core?.PostWebMessageAsJson(JsonSerializer.Serialize(new { @event = "prismPayload", payload = args }, _json));
    }

    private async Task<bool> OpenLibraryAsync()
    {
        if (_library == null)
        {
            var picker = new PrismEditorWindow(_environment, _bridge, _notifyMain, this, picker: true, forCreative: !_cut) { Owner = this };
            picker.Closed += (_, _) => { if (_library == picker) _library = null; };
            _library = picker;
        }
        await _library.PresentAsync(JsonSerializer.SerializeToElement(new { select = true }));
        return true;
    }

    private bool ConfirmLibrary(JsonElement args)
    {
        var ids = args.GetProperty("ids");
        if (ids.ValueKind != JsonValueKind.Array || ids.GetArrayLength() == 0 || ids.EnumerateArray().Any(x => !x.TryGetInt64(out _)))
            throw new InvalidOperationException(global::IRSnap.InterfaceLanguage.Text("请选择有效的素材", "Select valid media"));
        _notifyMain(_forCreative ? "creativeLibraryConfirm" : "cutLibraryConfirm", args.Clone());
        Dispatcher.BeginInvoke(new Action(Close));
        return true;
    }

    private bool HandleReady()
    {
        _webReady = true;
        _cutInterrupted = false;
        _ready.TrySetResult(true);
        PostAppearance();
        PostWindowPresentation();
        if (_pendingPayload is { } queued && _core is not null)
        {
            _pendingPayload = null;
            _core.PostWebMessageAsJson(JsonSerializer.Serialize(new
            {
                @event = "prismPayload",
                payload = queued
            }, _json));
        }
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
        if (message == WmExitSizeMove)
        {
            QueueViewportSync();
            SaveCurrentPlacement();
        }
        handled = _fullscreen.TryApplyMonitorBounds(hwnd, message, lParam, respectWorkArea: true);
        return IntPtr.Zero;
    }

    private void OnDomFullscreenChanged(object? sender, object args)
    {
        if (!_closed && sender is CoreWebView2 core) _fullscreen.SyncDomFullscreen(core.ContainsFullScreenElement);
    }

    private void SyncViewport()
    {
        if (_closed || _cutInterrupted || _browserGone || !IsVisible || _core is null || WindowState == WindowState.Minimized) return;
        UpdateLayout();
        PrismWebView.UpdateWindowPos();
    }

    private void QueueViewportSync()
    {
        if (_syncQueued || !IsVisible || _core is null || _closed) return;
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
        if (_closed || _cutInterrupted || _browserGone || !_webReady || _fullscreen.Transitioning) return;
        var state = _fullscreen.State;
        _core?.PostWebMessageAsJson(JsonSerializer.Serialize(new
        {
            @event = "windowStateChanged",
            state.CanResize,
            state.Fullscreen,
            state.IsMaximized
        }, _json));
    }

    private void OnClosing(object? sender, CancelEventArgs e)
    {
        if (_closingApproved || _closed) return;
        if (_dirty && _webReady && _core is not null)
        {
            e.Cancel = true;
            if (!_closeRequested)
            {
                _closeRequested = true;
                try
                {
                    _core.PostWebMessageAsJson(JsonSerializer.Serialize(new { @event = "prismCloseRequested" }, _json));
                }
                catch
                {
                    _closeRequested = false;
                }
            }
            return;
        }
        SaveCurrentPlacement();
    }

    private void OnClosed(object? sender, EventArgs e)
    {
        _closed = true;
        _webReady = false;
        _dirty = false;
        _closeRequested = false;
        SaveCurrentPlacement();
        Closing -= OnClosing;
        Closed -= OnClosed;
        _fullscreen.Changed -= PostWindowPresentation;
        _ready.TrySetResult(false);
        try
        {
            if (_core is not null)
            {
                _core.WebMessageReceived -= MessageReceived;
                if (_cut) _core.ProcessFailed -= CutProcessFailed;
                _core.ContainsFullScreenElementChanged -= OnDomFullscreenChanged;
                _core.NavigationCompleted -= OnNavigationCompleted;
            }
        }
        finally
        {
            try { _detachMediaRequests?.Invoke(); }
            finally
            {
                _detachMediaRequests = null;
                _page = null;
                _core = null;
                PrismWebView.Dispose();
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
                "windowGetState" => _fullscreen.State,
                "setWindowFullscreen" => _fullscreen.SetFullscreen(ReadFullscreenArgument(args)),
                "windowMinimize" => HandleMinimize(),
                "windowMaximize" => HandleMaximize(),
                "windowClose" => HandleWindowCloseRequest(),
                "creativeLibraryOpen" when !_cut && !_picker => await OpenLibraryAsync(),
                "cutLibraryOpen" when _cut => await OpenLibraryAsync(),
                "cutLibraryConfirm" when _picker => ConfirmLibrary(args),
                "cutDrop" when _cut => e.AdditionalObjects.OfType<CoreWebView2File>().Select(file => file.Path).ToArray(),
                "cutDiagnostic" when _cut => RecordCutDiagnostic(args),
                "syncEditorFrame" => SyncEditorFrame(args),
                "saveUiSettings" => await SaveEditorSettings(args),
                "prismReady" => HandleReady(),
                "prismSetDirty" => HandleSetDirty(args),
                "prismConfirmClose" => HandleConfirmClose(args),
                "prismSetTitle" => HandleSetTitle(args),
                "prismNotifyMain" => HandleNotifyMain(args),
                _ => await _bridge.InvokeAsync(method, args)
            };

            if (_closed) return;
            PrismWebView.CoreWebView2?.PostWebMessageAsJson(JsonSerializer.Serialize(new { id, result }, _json));
        }
        catch (Exception ex)
        {
            if (!_closed)
            {
                PrismWebView.CoreWebView2?.PostWebMessageAsJson(JsonSerializer.Serialize(new { id, error = ex.Message }, _json));
            }
        }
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

    private bool HandleWindowCloseRequest()
    {
        Close();
        return true;
    }

    private bool HandleSetDirty(JsonElement args)
    {
        if (args.ValueKind == JsonValueKind.Object && args.TryGetProperty("dirty", out var prop) &&
            prop.ValueKind is JsonValueKind.True or JsonValueKind.False)
        {
            _dirty = prop.GetBoolean();
            if (!_dirty) _closeRequested = false;
        }
        return true;
    }

    private bool HandleConfirmClose(JsonElement args)
    {
        var proceed = args.ValueKind == JsonValueKind.Object && args.TryGetProperty("proceed", out var prop) &&
            prop.ValueKind == JsonValueKind.True;
        _closeRequested = false;
        if (!proceed) return true;
        _dirty = false;
        _closingApproved = true;
        SaveCurrentPlacement();
        Dispatcher.BeginInvoke(new Action(Close));
        return true;
    }

    private bool HandleSetTitle(JsonElement args)
    {
        if (args.ValueKind == JsonValueKind.Object && args.TryGetProperty("title", out var prop) &&
            prop.ValueKind == JsonValueKind.String && !string.IsNullOrWhiteSpace(prop.GetString()))
        {
            Title = prop.GetString()!;
        }
        return true;
    }

    private bool HandleNotifyMain(JsonElement args)
    {
        if (args.ValueKind == JsonValueKind.Object && args.TryGetProperty("action", out var act) &&
            act.ValueKind == JsonValueKind.String && !string.IsNullOrWhiteSpace(act.GetString()))
        {
            _notifyMain(act.GetString()!, args.Clone());
        }
        return true;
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
}
