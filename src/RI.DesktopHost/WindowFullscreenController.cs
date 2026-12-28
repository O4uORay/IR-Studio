using System.Runtime.InteropServices;
using System.Windows;
using System.Windows.Interop;
using System.Windows.Shell;

namespace RI.DesktopHost;

internal sealed record WindowPresentation(bool Fullscreen, bool IsMaximized, bool CanResize);

/// <summary>Owns the native fullscreen and titlebar drag behavior shared by both IR windows.</summary>
internal sealed class WindowFullscreenController(Window window)
{
    private const int WmGetMinMaxInfo = 0x0024;
    private const int WmNcLButtonDown = 0x00A1;
    private static readonly IntPtr HtCaption = new(2);
    private const uint MonitorDefaultToNearest = 2;
    private const uint NoSize = 0x0001;
    private const uint NoZOrder = 0x0004;
    private const uint NoActivate = 0x0010;
    private const uint FrameChanged = 0x0020;

    private PreviousWindow? _previous;
    private IntPtr _fullscreenMonitor;
    private bool _domOwnsFullscreen;

    private sealed record PreviousWindow(WindowStyle Style, ResizeMode ResizeMode, WindowState State,
        WindowChrome? Chrome, Rect RestoreBounds, NativeRect OuterBounds);

    internal bool Transitioning { get; private set; }
    internal event Action? Changed;

    internal WindowPresentation State => new(_previous is not null, window.WindowState == WindowState.Maximized,
        _previous is null && window.WindowState == WindowState.Normal && window.ResizeMode != ResizeMode.NoResize);

    private NativeRect? _beforeWork;

    private static MonitorInfo MonitorFor(IntPtr hwnd)
    {
        var info = new MonitorInfo { Size = Marshal.SizeOf<MonitorInfo>() };
        if (!GetMonitorInfo(MonitorFromWindow(hwnd, MonitorDefaultToNearest), ref info))
            throw new InvalidOperationException(global::IRSnap.InterfaceLanguage.Text("无法读取显示器边界", "Display bounds unavailable"));
        return info;
    }

    internal static Rect WorkArea(Window owner)
    {
        var hwnd = new WindowInteropHelper(owner).EnsureHandle();
        var area = MonitorFor(hwnd).Work;
        var scale = Math.Max(96u, GetDpiForWindow(hwnd)) / 96d;
        return new Rect(area.Left / scale, area.Top / scale, area.Width / scale, area.Height / scale);
    }

    internal void CenterOn(Window anchor)
    {
        var hwnd = new WindowInteropHelper(window).Handle;
        var target = new WindowInteropHelper(anchor).Handle;
        var work = MonitorFor(target).Work;
        var scale = Math.Max(96u, GetDpiForWindow(target)) / 96d;
        var width = Math.Min(work.Width, (int)Math.Round(window.Width * scale));
        var height = Math.Min(work.Height, (int)Math.Round(window.Height * scale));
        var left = work.Left + (work.Width - width) / 2;
        var top = work.Top + (work.Height - height) / 2;
        Place(hwnd, new NativeRect { Left = left, Top = top, Right = left + width, Bottom = top + height }, 0);
    }

    internal WindowPresentation SetWorkArea(bool expanded)
    {
        SetFullscreen(false);
        var hwnd = new WindowInteropHelper(window).Handle;
        if (expanded)
        {
            var work = MonitorFor(hwnd).Work;
            if (window.WindowState == WindowState.Normal && GetWindowRect(hwnd, out var original))
                _beforeWork = original;
            window.WindowState = WindowState.Maximized;
            Place(hwnd, work, FrameChanged);
        }
        else
        {
            window.WindowState = WindowState.Normal;
            if (_previous is null && window.ResizeMode != ResizeMode.CanResize)
                window.ResizeMode = ResizeMode.CanResize;
            if (_beforeWork is { } bounds) Place(hwnd, bounds, FrameChanged);
            _beforeWork = null;
        }
        Changed?.Invoke();
        return State;
    }

    internal WindowPresentation SetFullscreen(bool fullscreen)
    {
        if (!fullscreen) _domOwnsFullscreen = false;
        if (fullscreen == (_previous is not null)) return State;
        var hwnd = new WindowInteropHelper(window).Handle;
        if (hwnd == IntPtr.Zero) return State;

        Transitioning = true;
        try
        {
            if (fullscreen)
            {
                _fullscreenMonitor = MonitorFromWindow(hwnd, MonitorDefaultToNearest);
                var info = new MonitorInfo { Size = Marshal.SizeOf<MonitorInfo>() };
                if (_fullscreenMonitor == IntPtr.Zero || !GetMonitorInfo(_fullscreenMonitor, ref info) ||
                    !GetWindowRect(hwnd, out var previousRect))
                    return State;

                _previous = new(window.WindowStyle, window.ResizeMode, window.WindowState,
                    WindowChrome.GetWindowChrome(window), window.RestoreBounds, previousRect);
                try
                {
                    if (window.WindowState != WindowState.Normal) window.WindowState = WindowState.Normal;
                    window.WindowStyle = WindowStyle.None;
                    window.ResizeMode = ResizeMode.NoResize;
                    WindowChrome.SetWindowChrome(window, null);
                    window.WindowState = WindowState.Maximized;
                    // WindowChrome and WPF can trim the maximize rectangle; apply physical monitor
                    // coordinates explicitly after both style and state changes have settled.
                    Place(hwnd, info.Monitor, FrameChanged);
                    MarkShellFullscreen(hwnd, true);
                }
                catch
                {
                    Restore(hwnd);
                    throw;
                }
            }
            else Restore(hwnd);

            return State;
        }
        finally
        {
            Transitioning = false;
            Changed?.Invoke();
        }
    }

    internal void SyncDomFullscreen(bool containsFullscreenElement)
    {
        if (containsFullscreenElement && _previous is null)
            _domOwnsFullscreen = SetFullscreen(true).Fullscreen;
        else if (!containsFullscreenElement && _domOwnsFullscreen)
            SetFullscreen(false);
    }

    private void Restore(IntPtr hwnd)
    {
        if (_previous is not { } previous) return;
        _previous = null;
        _fullscreenMonitor = IntPtr.Zero;
        MarkShellFullscreen(hwnd, false);
        window.WindowState = WindowState.Normal;
        window.WindowStyle = previous.Style;
        window.ResizeMode = previous.ResizeMode;
        WindowChrome.SetWindowChrome(window, previous.Chrome);
        if (previous.State == WindowState.Maximized && !previous.RestoreBounds.IsEmpty)
        {
            window.Left = previous.RestoreBounds.Left;
            window.Top = previous.RestoreBounds.Top;
            window.Width = previous.RestoreBounds.Width;
            window.Height = previous.RestoreBounds.Height;
        }
        window.WindowState = previous.State;
        if (previous.State != WindowState.Minimized) Place(hwnd, previous.OuterBounds, FrameChanged);
    }

    internal bool TryApplyMonitorBounds(IntPtr hwnd, int message, IntPtr lParam, bool respectWorkArea = false)
    {
        if ((_previous is null && !respectWorkArea) || message != WmGetMinMaxInfo || lParam == IntPtr.Zero) return false;
        var monitor = _fullscreenMonitor != IntPtr.Zero ? _fullscreenMonitor : MonitorFromWindow(hwnd, MonitorDefaultToNearest);
        var info = new MonitorInfo { Size = Marshal.SizeOf<MonitorInfo>() };
        if (monitor == IntPtr.Zero || !GetMonitorInfo(monitor, ref info)) return false;

        var size = Marshal.PtrToStructure<MinMaxInfo>(lParam);
        var bounds = _previous is null ? info.Work : info.Monitor;
        size.MaxPosition = new() { X = bounds.Left - info.Monitor.Left, Y = bounds.Top - info.Monitor.Top };
        size.MaxSize = new() { X = bounds.Width, Y = bounds.Height };
        if (_previous is not null) size.MaxTrackSize = size.MaxSize;
        else
        {
            var scale = Math.Max(96u, GetDpiForWindow(hwnd)) / 96d;
            size.MinTrackSize = new() {
                X = Math.Min(bounds.Width, (int)Math.Ceiling(window.MinWidth * scale)),
                Y = Math.Min(bounds.Height, (int)Math.Ceiling(window.MinHeight * scale))
            };
        }
        Marshal.StructureToPtr(size, lParam, false);
        return true;
    }

    internal bool BeginDrag()
    {
        var hwnd = new WindowInteropHelper(window).Handle;
        if (hwnd == IntPtr.Zero) return false;

        // Let WebView2 leave its callback and pointer capture before the Win32 modal move loop.
        _ = window.Dispatcher.BeginInvoke(new Action(() =>
        {
            if (!window.IsLoaded || (GetAsyncKeyState(0x01) & 0x8000) == 0 || !GetCursorPos(out var cursor)) return;
            var restore = _previous is not null || window.WindowState == WindowState.Maximized;
            if (restore && GetWindowRect(hwnd, out var enlarged))
            {
                SetWorkArea(false);
                if (GetWindowRect(hwnd, out var restored))
                {
                    var anchor = Math.Clamp((double)(cursor.X - enlarged.Left) / Math.Max(1, enlarged.Width), 0.0, 1.0);
                    var dpi = Math.Max(96u, GetDpiForWindow(hwnd));
                    var titleInset = Math.Clamp(cursor.Y - enlarged.Top, 0, (int)(28 * dpi / 96));
                    SetWindowPos(hwnd, IntPtr.Zero, cursor.X - (int)(restored.Width * anchor),
                        cursor.Y - titleInset, 0, 0, NoSize | NoZOrder | NoActivate);
                }
            }
            if ((GetAsyncKeyState(0x01) & 0x8000) == 0) return;
            var position = new IntPtr(unchecked((cursor.Y << 16) | (cursor.X & 0xffff)));
            ReleaseCapture();
            SendMessage(hwnd, WmNcLButtonDown, HtCaption, position);
        }));
        return true;
    }

    internal bool BeginResize(string direction)
    {
        var hitTest = direction switch
        {
            "left" => 10,                        // HTLEFT
            "right" => 11,                       // HTRIGHT
            "top" => 12,                         // HTTOP
            "topLeft" or "top-left" => 13,       // HTTOPLEFT
            "topRight" or "top-right" => 14,     // HTTOPRIGHT
            "bottom" => 15,                      // HTBOTTOM
            "bottomLeft" or "bottom-left" => 16, // HTBOTTOMLEFT
            "bottomRight" or "bottom-right" => 17,// HTBOTTOMRIGHT
            _ => throw new ArgumentException(global::IRSnap.InterfaceLanguage.Text("无效的窗口缩放方向", "Invalid resize direction"), nameof(direction))
        };
        if (_previous is not null || window.WindowState != WindowState.Normal || window.ResizeMode == ResizeMode.NoResize)
            return false;

        var hwnd = new WindowInteropHelper(window).Handle;
        if (hwnd == IntPtr.Zero) return false;

        // Leave WebMessageReceived before entering the Win32 modal resize loop.
        _ = window.Dispatcher.BeginInvoke(new Action(() =>
        {
            if (!window.IsLoaded || _previous is not null || window.WindowState != WindowState.Normal ||
                window.ResizeMode == ResizeMode.NoResize || (GetAsyncKeyState(0x01) & 0x8000) == 0 ||
                !GetCursorPos(out var cursor))
                return;
            var position = new IntPtr(unchecked((cursor.Y << 16) | (cursor.X & 0xffff)));
            ReleaseCapture();
            SendMessage(hwnd, WmNcLButtonDown, new IntPtr(hitTest), position);
        }));
        return true;
    }

    private static void Place(IntPtr hwnd, NativeRect rect, uint flags)
    {
        if (!SetWindowPos(hwnd, IntPtr.Zero, rect.Left, rect.Top, rect.Width, rect.Height, flags | NoZOrder | NoActivate))
            throw new System.ComponentModel.Win32Exception(Marshal.GetLastPInvokeError());
    }

    private static void MarkShellFullscreen(IntPtr hwnd, bool fullscreen)
    {
        // Tell the Windows shell to place the taskbar below this fullscreen window.
        object? taskbar = null;
        try
        {
            taskbar = new TaskbarList();
            var list = (ITaskbarList2)taskbar;
            if (list.HrInit() >= 0) list.MarkFullscreenWindow(hwnd, fullscreen);
        }
        catch (COMException) { }
        finally
        {
            if (taskbar is not null) Marshal.ReleaseComObject(taskbar);
        }
    }

    [ComImport, Guid("56FDF344-FD6D-11D0-958A-006097C9A090")]
    private class TaskbarList { }

    [ComImport, Guid("602D4995-B13A-429B-A66E-1935E44F4317"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    private interface ITaskbarList2
    {
        [PreserveSig] int HrInit();
        [PreserveSig] int AddTab(IntPtr hwnd);
        [PreserveSig] int DeleteTab(IntPtr hwnd);
        [PreserveSig] int ActivateTab(IntPtr hwnd);
        [PreserveSig] int SetActiveAlt(IntPtr hwnd);
        [PreserveSig] int MarkFullscreenWindow(IntPtr hwnd, [MarshalAs(UnmanagedType.Bool)] bool fullscreen);
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct NativePoint { public int X, Y; }

    [StructLayout(LayoutKind.Sequential)]
    private struct NativeRect
    {
        public int Left, Top, Right, Bottom;
        public readonly int Width => Right - Left;
        public readonly int Height => Bottom - Top;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct MinMaxInfo { public NativePoint Reserved, MaxSize, MaxPosition, MinTrackSize, MaxTrackSize; }

    [StructLayout(LayoutKind.Sequential)]
    private struct MonitorInfo { public int Size; public NativeRect Monitor, Work; public uint Flags; }

    [DllImport("user32.dll")] private static extern IntPtr MonitorFromWindow(IntPtr hwnd, uint flags);
    [DllImport("user32.dll", CharSet = CharSet.Auto)] [return: MarshalAs(UnmanagedType.Bool)]
    private static extern bool GetMonitorInfo(IntPtr monitor, ref MonitorInfo info);
    [DllImport("user32.dll")] [return: MarshalAs(UnmanagedType.Bool)]
    private static extern bool GetWindowRect(IntPtr hwnd, out NativeRect rect);
    [DllImport("user32.dll", SetLastError = true)] [return: MarshalAs(UnmanagedType.Bool)]
    private static extern bool SetWindowPos(IntPtr hwnd, IntPtr insertAfter, int x, int y, int width, int height, uint flags);
    [DllImport("user32.dll")] [return: MarshalAs(UnmanagedType.Bool)]
    private static extern bool GetCursorPos(out NativePoint point);
    [DllImport("user32.dll")] private static extern uint GetDpiForWindow(IntPtr hwnd);
    [DllImport("user32.dll")] private static extern short GetAsyncKeyState(int virtualKey);
    [DllImport("user32.dll")] [return: MarshalAs(UnmanagedType.Bool)] private static extern bool ReleaseCapture();
    [DllImport("user32.dll")] private static extern IntPtr SendMessage(IntPtr hwnd, int message, IntPtr wParam, IntPtr lParam);
}
