using System.Runtime.InteropServices;
using System.Text.Json;
using System.Windows;

namespace RI.DesktopHost;

public partial class MainWindow
{
    private GlobalHotkeyManager? _globalHotkeys;
    private NativeSystemMediaSession? _systemMedia;
    private JsonElement? _viewerHotkeyBindings;

    private void StartNativeMediaControls(IntPtr window)
    {
        if (App.TestRunUsesIsolatedData && Environment.GetEnvironmentVariable("IR_SUPPRESS_SYSTEM_MEDIA") == "1") return;
        if (IRSnap.Bindings.GlobalHotkeysAllowed && !App.TestRunUsesIsolatedData)
            _globalHotkeys = new GlobalHotkeyManager(window);
        try
        {
            _systemMedia = NativeSystemMediaSession.Create(window, command =>
            {
                _ = Dispatcher.BeginInvoke(new Action(() =>
                {
                    if (!_closed) SendTaskbarCommand(command);
                }));
            });
        }
        catch (Exception error) when (error is COMException or UnauthorizedAccessException)
        {
            App.Trace($"SMTC 不可用：{error.GetType().Name}");
        }
    }

    private void DisposeNativeMediaControls()
    {
        _globalHotkeys?.Dispose();
        _globalHotkeys = null;
        _systemMedia?.Dispose();
        _systemMedia = null;
    }

    private bool HandleGlobalHotkey(int message, IntPtr wParam, IntPtr lParam)
    {
        if (_globalHotkeys is null || !_globalHotkeys.TryResolveMessage(message, wParam.ToInt32(), lParam.ToInt64(), out var action))
            return false;
        if (action == "global.toggleWindow")
        {
            if (_music?.InTray == true) _music.Restore();
            else if (WindowState == WindowState.Minimized)
            {
                var placement = new NativeWindowPlacement { Length = Marshal.SizeOf<NativeWindowPlacement>() };
                WindowState = GetWindowPlacement(_mainHwnd, ref placement) && (placement.Flags & RestoreToMaximized) != 0
                    ? WindowState.Maximized : WindowState.Normal;
                Activate();
            }
            else if (IsActive) WindowState = WindowState.Minimized;
            else Activate();
        }
        else
        {
            var command = action switch
            {
                "global.playPause" => "toggle",
                "global.previous" => "prev",
                "global.next" => "next",
                _ => null
            };
            if (command is not null) SendTaskbarCommand(command);
        }
        return true;
    }

    private object SyncGlobalHotkeys(JsonElement args) =>
        _globalHotkeys?.Apply(args) ?? new Dictionary<string, GlobalHotkeyManager.Registration>();

    private bool SyncViewerHotkeys(JsonElement args)
    {
        if (args.ValueKind != JsonValueKind.Object ||
            !args.TryGetProperty("bindings", out var bindings) || bindings.ValueKind != JsonValueKind.Object)
            return false;
        _viewerHotkeyBindings = args.Clone();
        foreach(var viewer in LiveViewers)viewer.PostHotkeyBindings(args);
        return true;
    }

    private bool SyncSystemMedia(JsonElement args)
    {
        if (_systemMedia is null || args.ValueKind != JsonValueKind.Object) return false;
        var state = Read("state", 12);
        if (state is not ("playing" or "paused" or "stopped")) return false;
        try
        {
            _systemMedia.Update(Read("title", 1024), Read("artist", 1024), Read("album", 1024), state);
            return true;
        }
        catch (COMException error)
        {
            App.Trace($"SMTC 同步失败：{error.GetType().Name}");
            return false;
        }

        string Read(string field, int maxLength)
        {
            if (!args.TryGetProperty(field, out var item) || item.ValueKind != JsonValueKind.String) return "";
            var value = item.GetString() ?? "";
            return value.Length <= maxLength ? value : value[..maxLength];
        }
    }

    private string ConfigureBrowserMediaHandling(string browserArgs)
    {
        // Keep the production gallery on the hardware-accelerated classic
        // raster path. Cold Graphite shader compilation can stall the first
        // card selection. Respect explicit browser flags and the preview opt-in.
        if ((!PreviewChannelGuard.IsPreviewChannelBuild ||
             System.IO.File.Exists(System.IO.Path.Combine(AppContext.BaseDirectory, "IR.ClassicGpu"))) &&
            !browserArgs.Contains("SkiaGraphite", StringComparison.OrdinalIgnoreCase))
            browserArgs = DisableBrowserFeature(browserArgs, "SkiaGraphite");
        if (_systemMedia is null) return browserArgs;
        // Chromium must not advertise a second platform session while the native one is installed.
        return DisableBrowserFeature(browserArgs, "HardwareMediaKeyHandling");
    }

    private static string DisableBrowserFeature(string browserArgs, string feature)
    {
        const string prefix = "--disable-features=";
        var index = browserArgs.IndexOf(prefix, StringComparison.Ordinal);
        if (index < 0) return $"{browserArgs} {prefix}{feature}";
        var start = index + prefix.Length;
        var quoted = start < browserArgs.Length && browserArgs[start] == '"';
        if (quoted) start++;
        var end = start;
        while (end < browserArgs.Length && (quoted ? browserArgs[end] != '"' : !char.IsWhiteSpace(browserArgs[end])))
            end++;
        if (browserArgs[start..end].Split(',').Contains(feature, StringComparer.Ordinal)) return browserArgs;
        return browserArgs.Insert(end, end == start ? feature : $",{feature}");
    }
}

