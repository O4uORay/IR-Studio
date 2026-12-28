using System.Diagnostics;
using System.Globalization;
using System.IO;
using System.Windows;
using System.Windows.Interop;

namespace RI.DesktopHost;

// A second Dispatcher still shares WPF's composition thread. Keep only the
// animated Mellow surface in a short-lived instance, without a WebView or DB.
// The anonymous input pipe carries validated appearance tokens and progress.
// Closing it (including parent termination) ends the card.
internal sealed class StartupCard
{
    private SplashWindow? _local;
    private Process? _child;
    private ThemePreference? _appearance;
    private bool _closing;
    private double _progress = .1;
    internal bool IsLocal => _local != null;
    internal bool IsClosed { get; private set; }
    internal event EventHandler? Closed;
    private IntPtr _remoteHandle;
    internal IntPtr Handle => _local == null ? _remoteHandle : new WindowInteropHelper(_local).Handle;

    private StartupCard(ThemePreference appearance) => _appearance = appearance;
    internal StartupCard(SplashWindow window) => Attach(window);
    private void Attach(SplashWindow window)
    {
        _local = window;
        window.Closed += (_, _) => Finish();
    }

    private void Finish()
    {
        if (IsClosed) return;
        IsClosed = true;
        Closed?.Invoke(this, EventArgs.Empty);
    }

    private void ShowLocal(Task<DesktopBridge.StartupSettings> settings)
    {
        var window = new SplashWindow(_appearance!);
        if (settings.IsCompletedSuccessfully) window.ApplyAppearance(settings.Result.Appearance);
        Attach(window);
        window.Show();
        window.ReportProgress(_progress);
    }

    internal static StartupCard Open(ThemePreference appearance, Task<DesktopBridge.StartupSettings> settings)
    {
        var card = new StartupCard(appearance);
        if (appearance.Skin == "mellow" && appearance.Splash is { StillAurora: false, SpeedPercent: > 0 }
            && SystemParameters.ClientAreaAnimation && Environment.ProcessPath is { } exe)
        {
            try
            {
                var start = new ProcessStartInfo(exe, "--startup-card")
                {
                    UseShellExecute = false, CreateNoWindow = true,
                    RedirectStandardInput = true, RedirectStandardOutput = true
                };
                start.Environment["IR_CARD_ISOLATED"] = App.TestRunUsesIsolatedData ? "1" : "0";
                if (Process.Start(start) is { } child)
                {
                    card._child = child;
                    card.Send(appearance.ToHint());
                    _ = card.ObserveAsync(child, settings);
                    return card;
                }
            }
            catch (Exception e) when (e is System.ComponentModel.Win32Exception or InvalidOperationException or IOException)
            {
                App.Trace("启动卡回退：" + e.GetType().Name);
            }
        }
        card.ShowLocal(settings);
        return card;
    }

    private async Task ObserveAsync(Process child, Task<DesktopBridge.StartupSettings> settings)
    {
        try
        {
            if (long.TryParse(await child.StandardOutput.ReadLineAsync(), out var handle))
                _remoteHandle = (IntPtr)handle;
            await child.WaitForExitAsync();
            if (App.TestRunUsesIsolatedData) App.Trace($"启动：卡片进程退出 {child.ExitCode}");
        }
        catch (IOException e) { App.Trace("启动卡通信：" + e.GetType().Name); }
        finally
        {
            _child = null;
            child.Dispose();
        }
        if (!_closing && _remoteHandle == IntPtr.Zero)
        {
            App.Trace("启动卡回退到本地窗口");
            try { ShowLocal(settings); } catch (Exception e) { App.Trace("本地启动卡不可用：" + e.GetType().Name); }
        }
        else Finish();
    }

    private void Send(string value)
    {
        if (_closing || IsClosed || _child == null) return;
        try { _child.StandardInput.WriteLine(value); }
        catch (IOException) { /* ObserveAsync owns exit and fallback. */ }
    }

    internal void ApplyAppearance(ThemePreference appearance)
    {
        if (_local != null) { _local.ApplyAppearance(appearance); return; }
        if (appearance == _appearance) return;
        _appearance = appearance;
        Send(appearance.ToHint());
    }

    internal void SetDark(bool dark)
    {
        if (_local != null) _local.SetDark(dark);
        else if (_appearance != null && dark != (_appearance.Effective == "dark"))
            ApplyAppearance(new ThemePreference(dark ? "dark" : "light", _appearance.Skin, _appearance.Splash));
    }

    internal void ReportProgress(double value)
    {
        _progress = value;
        if (_local != null) _local.ReportProgress(value);
        else Send(value.ToString(CultureInfo.InvariantCulture));
    }

    internal void Close()
    {
        if (_closing || IsClosed) return;
        _closing = true;
        if (_local != null) _local.Close();
        else
        {
            try { _child?.StandardInput.Close(); }
            catch (IOException) { /* Already closed. */ }
        }
    }

    internal static void RunChild()
    {
        if (!Console.IsInputRedirected || !Console.IsOutputRedirected) return;
        try
        {
            using var input = new StreamReader(Console.OpenStandardInput());
            if (input.ReadLine() is not { } first || !first.StartsWith("v3|", StringComparison.Ordinal)) return;
            App.ConfigureCardTest();
            var app = new System.Windows.Application();
            var card = new SplashWindow(ThemePreference.ParseHint(first));
            card.ContentRendered += Ready;
            void Ready(object? sender, EventArgs e)
            {
                card.ContentRendered -= Ready;
                Console.WriteLine(new WindowInteropHelper(card).Handle.ToInt64());
                Console.Out.Flush();
            }
            card.ReportProgress(.1);
            card.Loaded += (_, _) => Task.Run(() =>
            {
                try
                {
                    while (input.ReadLine() is { } line)
                    {
                        card.Dispatcher.BeginInvoke(() =>
                        {
                            if (line.StartsWith("v3|", StringComparison.Ordinal)) card.ApplyAppearance(ThemePreference.ParseHint(line));
                            else if (double.TryParse(line, CultureInfo.InvariantCulture, out var value) && double.IsFinite(value))
                                card.ReportProgress(value);
                        });
                    }
                }
                catch (IOException) { }
                finally { card.Dispatcher.BeginInvoke(() => { if (card.IsVisible) card.Close(); }); }
            });
            app.Run(card);
        }
        catch (Exception error)
        {
            if (App.TestRunUsesIsolatedData) App.Trace("启动卡异常：" + error.GetType().Name);
            Environment.ExitCode = 1;
        }
    }
}

