using System.IO;
using System.Runtime.InteropServices;
using System.Text.Json;
using System.Windows;
using System.Windows.Threading;
using Microsoft.Web.WebView2.Core;

namespace RI.DesktopHost;

public partial class MainWindow
{
    private StartupCard? _card;
    [DllImport("user32")] private static extern bool SetWindowPos(IntPtr hwnd, IntPtr after, int x, int y, int w, int h, uint flags);
    private bool _checkingFrame;
    private bool _regionHidden;
    internal static IntPtr LaunchForeground { get; } = GetForegroundWindow();
    [DllImport("user32")] private static extern IntPtr GetForegroundWindow();
    [DllImport("dwmapi")] private static extern int DwmSetWindowAttribute(IntPtr hwnd, int attr, ref int value, int size);
    [DllImport("user32")] private static extern int SetWindowRgn(IntPtr hwnd, IntPtr region, bool redraw);
    [DllImport("gdi32")] private static extern IntPtr CreateRectRgn(int x1, int y1, int x2, int y2);

    // Keep normal layout and a visible WebView child HWND, but withhold the whole top-level surface.
    private void PrepareSurface()
    {
        int cloak = 1;
        if (DwmSetWindowAttribute(_mainHwnd, 13, ref cloak, sizeof(int)) == 0) return;
        var empty = CreateRectRgn(0, 0, 0, 0);
        if (empty == IntPtr.Zero || SetWindowRgn(_mainHwnd, empty, false) == 0)
        {
            if (empty != IntPtr.Zero) DeleteObject(empty);
            throw new InvalidOperationException(global::IRSnap.InterfaceLanguage.Text("无法安全准备主窗口。", "Main window unavailable."));
        }
        _regionHidden = true;
    }

    private double _lastStartupStep;
    private void StartupStep(string _, double progress)
    {
        if (_startupTimeout.IsEnabled && !_startupRevealed && progress > _lastStartupStep)
        {
            _lastStartupStep=progress;
            _startupTimeout.Stop();
            _startupTimeout.Start();
        }
        // A slow preload may complete after the card opens. Apply skin and motion as well as tone.
        if (_bridge != null) _card?.ApplyAppearance(_bridge.Appearance);
        _card?.ReportProgress(progress);
    }

    private void CloseCard()
    {
        var card = _card;
        _card = null;
        card?.Close();
    }

    private void StartupFailed(string message, Exception? error=null)
    {
        if (_closed) return;
        _startupTimeout.Stop();
        LocalDiagnostics.StartupFailure(error);
        App.Trace("界面启动失败");
        CloseCard();
        if (!App.TestRunUsesIsolatedData && string.IsNullOrWhiteSpace(Environment.GetEnvironmentVariable("IR_CAPTURE_PATH")))
            System.Windows.MessageBox.Show(message, "IR Studio", MessageBoxButton.OK, MessageBoxImage.Error);
        Close();
    }

    private bool HasRenderedContent(Stream jpeg, double width, double height)
    {
        jpeg.Position = 0;
        using var image = new System.Drawing.Bitmap(jpeg);
        if (Math.Abs(image.Width-width)>4 || Math.Abs(image.Height-height)>4) return false;
        // Uniform light and dark surfaces both fail. No images, thumbnails or specific palette required.
        var first = image.GetPixel(4, 4);
        int different = 0;
        var background = WebView.DefaultBackgroundColor;
        bool left = false, right = false;
        for (int y = 3; y < image.Height; y += Math.Max(1, image.Height / 80))
        for (int x = 3; x < image.Width; x += Math.Max(1, image.Width / 120))
        {
            var p = image.GetPixel(x, y);
            if (Math.Abs(first.R-p.R)+Math.Abs(first.G-p.G)+Math.Abs(first.B-p.B)>48) different++;
            // Do not expose a strip of the unpainted WebView surface, even if the other side is ready.
            if (Math.Abs(background.R-p.R)+Math.Abs(background.G-p.G)+Math.Abs(background.B-p.B)>12)
            {
                left |= x < image.Width/4;
                right |= x > image.Width*3/4;
            }
            if (left && right && different>=16) return true;
        }
        return false;
    }

    private async Task<bool> RevealStartupWindow()
    {
        if (_checkingFrame || _startupRevealed || _closed) return false;
        _checkingFrame = true;
        try
        {
            LocalDiagnostics.ReactReady();
            App.Trace("启动：工作台逻辑就绪");
            StartupStep(global::IRSnap.InterfaceLanguage.Text("核对画面", "Checking display"), .95);
            var core = WebView.CoreWebView2;
            bool firstProbe = true;
            while (!_closed)
            {
                var area = WebView.RenderSize;
                var state = await core.ExecuteScriptAsync("""
                    (() => {
                      const el = document.querySelector('.cs-shell'), r = el?.getBoundingClientRect()
                      const theme = document.documentElement.dataset.theme
                      return [innerWidth,innerHeight,devicePixelRatio,theme,
                        !!r && r.width >= innerWidth-2 && r.height >= innerHeight-2 &&
                        !!el.querySelector('.cs-workspace .cs-stage') &&
                        el.querySelector('.cs-stage').getBoundingClientRect().width>0]
                    })()
                    """);
                if (_closed) return false;
                if (firstProbe && App.TestRunUsesIsolatedData) App.Trace($"启动：画面检查 {state} {area}");
                firstProbe = false;
                using var json = JsonDocument.Parse(state);
                var s = json.RootElement;
                var dpi = System.Windows.Media.VisualTreeHelper.GetDpi(this);
                if (s.ValueKind == JsonValueKind.Array && s[4].GetBoolean() &&
                    s[3].GetString() == _bridge!.Appearance.Effective &&
                    Math.Abs(s[0].GetDouble()*s[2].GetDouble()-area.Width*dpi.DpiScaleX) < 4 &&
                    Math.Abs(s[1].GetDouble()*s[2].GetDouble()-area.Height*dpi.DpiScaleY) < 4)
                {
                    using var jpeg = new MemoryStream();
                    await core.CapturePreviewAsync(CoreWebView2CapturePreviewImageFormat.Jpeg, jpeg);
                    if (App.TestRunUsesIsolatedData) App.Trace("启动：工作台采样");
                    if (_closed) return false;
                    if (area == WebView.RenderSize && HasRenderedContent(jpeg,area.Width*dpi.DpiScaleX,area.Height*dpi.DpiScaleY))
                    {
                        App.Trace("启动：首屏呈现");
                        if (App.TestRunUsesIsolatedData && Environment.GetEnvironmentVariable("IR_STARTUP_FRAME_DIR") is { } path)
                            File.WriteAllBytes(Path.Combine(path, "main.jpg"), jpeg.ToArray());
                        break;
                    }
                }
                // A later dispatcher turn retries the failed surface check. No playback minimum.
                // Recheck at most once per display frame, not in a tight JS/IPC loop.
                await Task.Delay(16);
            }
            if (_closed) return false;
            // Remain below the card and any applications the user has switched to.
            if (_card is { Handle: not 0 } card)
                SetWindowPos(_mainHwnd, card.Handle,
                    0,0,0,0,0x0013);
            int cloak = 0;
            if (_regionHidden ? SetWindowRgn(_mainHwnd, IntPtr.Zero, true) == 0 :
                DwmSetWindowAttribute(_mainHwnd, 13, ref cloak, sizeof(int)) != 0)
                throw new InvalidOperationException(global::IRSnap.InterfaceLanguage.Text("无法显示工作台。", "Can’t show workspace."));
            _startupTimeout.Stop();
            _startupRevealed = true;
            LocalDiagnostics.FrameReady();
            App.Trace("启动：主窗口解除隐藏");
            // Signal close in this dispatcher turn. Keep the Closed handler for guarded focus transfer.
            _card?.Close();
            App.Trace("启动：品牌动效自然衔接画廊");
            _music ??= new MusicDesktop(this);
            _ = WarmViewerAfterHandoffAsync();
            return true;
        }
        catch (Exception ex)
        {
            if (!_closed) StartupFailed(ex.Message,ex);
            return false;
        }
        finally { _checkingFrame = false; }
    }
}
