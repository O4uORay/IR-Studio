using System.Runtime.InteropServices;
using System.Text;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Input;
using System.Windows.Media;
using System.Windows.Media.Imaging;
using System.Windows.Threading;
using IR.Distribution;

internal static class AgreementCardSmoke
{
    [DllImport("user32.dll")] private static extern nint GetThreadDesktop(uint thread);
    [DllImport("kernel32.dll")] private static extern uint GetCurrentThreadId();
    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    private static extern bool GetUserObjectInformationW(nint handle, int index, StringBuilder name, int length, out int needed);

    internal static int Run()
    {
        Exception? failure = null;
        var thread = new Thread(() =>
        {
            try
            {
                var desktop = new StringBuilder(256);
                Check(GetUserObjectInformationW(GetThreadDesktop(GetCurrentThreadId()), 2, desktop, desktop.Capacity * 2, out _)
                    && desktop.ToString().StartsWith("IRCard", StringComparison.Ordinal), "private IRCard desktop required");
                var output = Environment.GetEnvironmentVariable("IR_CARD_TEST_OUT");
                if (string.IsNullOrWhiteSpace(output) || !Path.IsPathFullyQualified(output))
                    throw new InvalidOperationException("IR_CARD_TEST_OUT must be an absolute directory.");
                Directory.CreateDirectory(output);
                Console.WriteLine($"AGREEMENT_DESKTOP={desktop}");

                // Exercise only the dialog. The startup entry point owns all receipt I/O.
                Verify(output, false, Exit.Decline);
                Verify(output, true, Exit.Escape);
                Verify(output, false, Exit.Continue);
            }
            catch (Exception ex) { failure = ex; }
        });
        thread.SetApartmentState(ApartmentState.STA);
        thread.Start();
        thread.Join();
        if (failure is not null) throw new AggregateException(failure);
        Console.WriteLine("AGREEMENT_CARD=PASS");
        return 0;
    }

    private enum Exit { Decline, Escape, Continue }

    private static void Verify(string output, bool english, Exit exit)
    {
        var window = new StartupAgreementWindow(english);
        var panel = window.Panel;
        Exception? failure = null;
        bool exercised = false;

        async Task CheckPanel(bool expectedEnglish, string? capture)
        {
            await Dispatcher.Yield(DispatcherPriority.ApplicationIdle);
            window.UpdateLayout();
            Check(panel.English == expectedEnglish, "language");
            Check(panel.Agreement.IsChecked == false && !panel.Continue.IsEnabled, "consent must be explicit");
            var body = panel.Conditions;
            Check(body.IsReadOnly && body.Text.ReplaceLineEndings("\n") ==
                WindowsComponentTerms.Display(expectedEnglish).ReplaceLineEndings("\n"), "complete component terms");
            Check(body.ViewportHeight > 0 && body.ExtentHeight > body.ViewportHeight, "scrollable text");
            foreach (var element in new FrameworkElement[] { body, panel.LanguageButton, panel.Agreement, panel.Decline, panel.Continue })
            {
                var box = element.TransformToAncestor(window).TransformBounds(new Rect(element.RenderSize));
                Check(element.IsVisible && box.Width > 0 && box.Height > 0 && box.Left >= -1 && box.Top >= -1 &&
                    box.Right <= window.ActualWidth + 1 && box.Bottom <= window.ActualHeight + 1, "control clipped: " + element.GetType().Name);
            }
            if (capture is null) return;
            Capture(window, Path.Combine(output, capture));
            body.ScrollToEnd();
            await Dispatcher.Yield(DispatcherPriority.ApplicationIdle);
            Check(body.VerticalOffset > 0 && body.VerticalOffset + body.ViewportHeight >= body.ExtentHeight - 2,
                "end of terms unreachable");
            body.ScrollToHome();
            await Dispatcher.Yield(DispatcherPriority.ApplicationIdle);
            Check(body.VerticalOffset < 1, "return to beginning");
        }

        window.Dispatcher.BeginInvoke(DispatcherPriority.ApplicationIdle, new Action(async () =>
        {
            try
            {
                await CheckPanel(english, exit == Exit.Continue ? null : english ? "en.png" : "zh.png");
                if (exit != Exit.Continue)
                {
                    panel.Agreement.IsChecked = true;
                    Check(panel.Continue.IsEnabled, "checked");
                    panel.SelectLanguage(english ? "zh" : "en");
                    window.Width = window.MinWidth;
                    window.Height = window.MinHeight;
                    await CheckPanel(!english, english ? "narrow-zh.png" : "narrow.png");
                }
                if (exit == Exit.Escape)
                {
                    var source = PresentationSource.FromVisual(window) ?? throw new InvalidOperationException("No HWND");
                    var escape = new KeyEventArgs(Keyboard.PrimaryDevice, source, Environment.TickCount, Key.Escape)
                        { RoutedEvent = Keyboard.PreviewKeyDownEvent };
                    panel.Conditions.RaiseEvent(escape);
                }
                else if (exit == Exit.Decline) Click(panel.Decline);
                else
                {
                    panel.Agreement.IsChecked = true;
                    panel.Agreement.IsChecked = false;
                    Check(!panel.Continue.IsEnabled, "unchecked");
                    panel.Agreement.IsChecked = true;
                    Click(panel.Continue);
                }
                Check(!window.IsVisible, "dialog did not close");
                exercised = true;
            }
            catch (Exception ex)
            {
                failure = ex;
                if (window.IsVisible) window.Close();
            }
        }));
        bool? accepted = window.ShowDialog();
        if (failure is not null) throw new InvalidOperationException($"Failed in {exit}", failure);
        Check(exercised && accepted == (exit == Exit.Continue), "unexpected dialog result: " + exit);
        Console.WriteLine($"AGREEMENT_ACTION={exit} RESULT={accepted}");
    }

    private static void Click(Button button)
    {
        Check(button.IsEnabled && button.IsVisible, "button unavailable");
        button.RaiseEvent(new RoutedEventArgs(Button.ClickEvent, button));
    }

    internal static void Capture(Window window, string file)
    {
        var dpi = VisualTreeHelper.GetDpi(window);
        var bitmap = new RenderTargetBitmap((int)Math.Ceiling(window.ActualWidth * dpi.DpiScaleX),
            (int)Math.Ceiling(window.ActualHeight * dpi.DpiScaleY), dpi.PixelsPerInchX, dpi.PixelsPerInchY, PixelFormats.Pbgra32);
        bitmap.Render(window);
        var encoder = new PngBitmapEncoder();
        encoder.Frames.Add(BitmapFrame.Create(bitmap));
        using var stream = new FileStream(file, FileMode.CreateNew, FileAccess.Write, FileShare.None);
        encoder.Save(stream);
        Console.WriteLine($"AGREEMENT_RENDER={Path.GetFileName(file)} {bitmap.PixelWidth}x{bitmap.PixelHeight}");
    }

    private static void Check(bool ok, string reason)
    {
        if (!ok) throw new InvalidOperationException("Agreement card: " + reason);
    }
}
