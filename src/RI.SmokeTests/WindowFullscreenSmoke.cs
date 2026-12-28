using System.Runtime.InteropServices;
using System.Windows;
using System.Windows.Interop;
using System.Windows.Shell;
using RI.DesktopHost;

internal static class WindowFullscreenSmoke
{
    internal static int Run()
    {
        Exception? failure = null;
        var thread = new Thread(() =>
        {
            try
            {
                Verify(WindowState.Normal);
                Verify(WindowState.Maximized);
            }
            catch (Exception error) { failure = error; }
        });
        thread.SetApartmentState(ApartmentState.STA);
        thread.Start();
        thread.Join();
        if (failure is not null) throw new AggregateException(failure);
        return 0;
    }

    internal static void VerifyMonitor(IntPtr hwnd, bool full)
    {
        var info = new MonitorInfo { Size = Marshal.SizeOf<MonitorInfo>() };
        Ensure(GetMonitorInfo(MonitorFromWindow(hwnd, 2), ref info), "monitor geometry");
        var target = full ? info.Monitor : info.Work;
        Ensure(Bounds(hwnd).Equals(target) && Client(hwnd) == (target.Right-target.Left, target.Bottom-target.Top),
            "viewer must fill the requested monitor rectangle");
    }

    private static void Verify(WindowState state)
    {
        var window = new Window
        {
            Width = 640, Height = 380, ShowActivated = false, ShowInTaskbar = false,
            Opacity = 0, WindowStyle = WindowStyle.None, ResizeMode = ResizeMode.CanResize,
            WindowStartupLocation = WindowStartupLocation.CenterScreen
        };
        var chrome = new WindowChrome { CaptionHeight = 0, ResizeBorderThickness = new Thickness(6) };
        WindowChrome.SetWindowChrome(window, chrome);
        var fullscreen = new WindowFullscreenController(window);
        window.SourceInitialized += (_, _) => HwndSource.FromHwnd(new WindowInteropHelper(window).Handle)?.AddHook(
            (IntPtr hwnd, int message, IntPtr wParam, IntPtr lParam, ref bool handled) =>
            {
                handled = fullscreen.TryApplyMonitorBounds(hwnd, message, lParam);
                return IntPtr.Zero;
            });
        window.Show();
        try
        {
            window.WindowState = state;
            var hwnd = new WindowInteropHelper(window).Handle;
            var previous = Bounds(hwnd);
            var monitor = MonitorFromWindow(hwnd, 2);
            var info = new MonitorInfo { Size = Marshal.SizeOf<MonitorInfo>() };
            Ensure(GetMonitorInfo(monitor, ref info), "GetMonitorInfo");
            Ensure(fullscreen.SetFullscreen(true) is { Fullscreen: true, IsMaximized: true, CanResize: false }, "fullscreen bridge state");
            Ensure(window.WindowStyle == WindowStyle.None && window.ResizeMode == ResizeMode.NoResize, "borderless no-resize state");
            Ensure(!fullscreen.BeginResize("right"), "native fullscreen rejects edge resize");
            Ensure(Client(hwnd) == (info.Monitor.Right-info.Monitor.Left, info.Monitor.Bottom-info.Monitor.Top), "native client covers monitor");
            Ensure(Bounds(hwnd).Equals(info.Monitor), "fullscreen actual HWND rectangle must exactly cover rcMonitor");
            Ensure(fullscreen.SetFullscreen(true).Fullscreen && Bounds(hwnd).Equals(info.Monitor), "enter is idempotent");
            Ensure(fullscreen.SetFullscreen(false).Fullscreen == false && window.WindowState == state &&
                window.ResizeMode == ResizeMode.CanResize && ReferenceEquals(WindowChrome.GetWindowChrome(window), chrome),
                "exit restores resize, prior state and window chrome");
            Ensure(Bounds(hwnd).Equals(previous), "exit restores actual HWND rectangle");
            fullscreen.SyncDomFullscreen(true);
            Ensure(fullscreen.State.Fullscreen, "WebView2 fullscreen enters native fullscreen");
            fullscreen.SyncDomFullscreen(false);
            Ensure(!fullscreen.State.Fullscreen && window.WindowState == state, "WebView2 exit restores the prior state");
            fullscreen.SetFullscreen(true);
            fullscreen.SyncDomFullscreen(false);
            Ensure(fullscreen.State.Fullscreen, "unrelated WebView2 exit does not own explicit native fullscreen");
            fullscreen.SetFullscreen(false);
            if (state == WindowState.Normal)
            {
                fullscreen.SetWorkArea(true);
                Ensure(Client(hwnd) == (info.Work.Right-info.Work.Left, info.Work.Bottom-info.Work.Top), "window client covers work area");
                Ensure(Bounds(hwnd).Equals(info.Work), "work mode uses rcWork");
                fullscreen.SetFullscreen(true);
                Ensure(Bounds(hwnd).Equals(info.Monitor), "work to native fullscreen");
                fullscreen.SetFullscreen(false);
                Ensure(Bounds(hwnd).Equals(info.Work), "native exit restores work");
                fullscreen.SetWorkArea(false);
                Ensure(Bounds(hwnd).Equals(previous), "work exit restores normal");
                fullscreen.SetFullscreen(true);
                fullscreen.SetWorkArea(true);
                Ensure(Bounds(hwnd).Equals(info.Work), "direct native to work");
                fullscreen.SetWorkArea(false);
                Ensure(Bounds(hwnd).Equals(previous), "direct switch retained normal geometry");
                Ensure(window.ResizeMode == ResizeMode.CanResize && fullscreen.State.CanResize, "normal state restores CanResize");
                foreach (var dir in new[] { "left", "right", "top", "bottom", "topLeft", "topRight", "bottomLeft", "bottomRight" })
                    Ensure(fullscreen.BeginResize(dir), $"normal state accepts resize direction {dir}");
                var invalidRejected = false;
                try { fullscreen.BeginResize("center"); } catch (ArgumentException) { invalidRejected = true; }
                Ensure(invalidRejected, "invalid resize direction rejected");
            }
            Console.WriteLine($"WINDOW_FULLSCREEN_{state.ToString().ToUpperInvariant()}_PASS");
        }
        finally { window.Close(); }
    }

    private static void Ensure(bool condition, string message)
    {
        if (!condition) throw new InvalidOperationException(message);
    }

    [DllImport("user32.dll")] private static extern bool GetClientRect(IntPtr hwnd, out RectNative rect);

    internal static (int Width, int Height) Client(IntPtr hwnd)
    {
        Ensure(GetClientRect(hwnd, out var rect), "GetClientRect");
        return (rect.Right - rect.Left, rect.Bottom - rect.Top);
    }

    private static RectNative Bounds(IntPtr hwnd)
    {
        Ensure(GetWindowRect(hwnd, out var rect), "GetWindowRect");
        return rect;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct RectNative { public int Left, Top, Right, Bottom; }

    [StructLayout(LayoutKind.Sequential)]
    private struct MonitorInfo { public int Size; public RectNative Monitor, Work; public uint Flags; }

    [DllImport("user32.dll")] private static extern IntPtr MonitorFromWindow(IntPtr hwnd, uint flags);
    [DllImport("user32.dll", CharSet = CharSet.Auto)] [return: MarshalAs(UnmanagedType.Bool)]
    private static extern bool GetMonitorInfo(IntPtr monitor, ref MonitorInfo info);
    [DllImport("user32.dll")] [return: MarshalAs(UnmanagedType.Bool)]
    private static extern bool GetWindowRect(IntPtr hwnd, out RectNative rect);
}
