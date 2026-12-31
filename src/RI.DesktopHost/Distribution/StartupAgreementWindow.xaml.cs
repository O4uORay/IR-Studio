using System.Windows;
using System.Windows.Automation;
using System.Windows.Input;
using System.Windows.Media;
using RI.DesktopHost;
using Color = System.Windows.Media.Color;
using HorizontalAlignment = System.Windows.HorizontalAlignment;

namespace IR.Distribution;

// The installer hosts the same terms panel on its own card. Only the
// standalone first-run prompt needs a window and splash branding.
internal partial class StartupAgreementWindow : Window
{
    internal ComponentAgreement Panel { get; }

    internal StartupAgreementWindow(bool english) : this(english ? "en" : "zh") { }

    internal StartupAgreementWindow(string code)
    {
        InitializeComponent();
        var palette = SplashScene.For("mellow", false);
        Cream.Color = palette.TL;
        Mint.Color = palette.TR;
        Rose.Color = palette.BL;
        Lilac.Color = palette.BR;
        Logo.Data = Geometry.Parse(BrandLogo06.CombinedPath);
        Panel = new ComponentAgreement(code, false, false, false,
            () => DialogResult = true, () => DialogResult = false);
        Body.Content = Panel;
        Panel.Children.Remove(Panel.LanguageButton);
        LanguageHost.Content = Panel.LanguageButton;
        Panel.LanguageButton.Background = SurfaceWhite(163);
        Panel.LanguageButton.Width = 104;
        Panel.LanguageButton.Height = 32;
        Panel.Decline.Background = SurfaceWhite(190);
        Panel.Agreement.HorizontalAlignment = HorizontalAlignment.Left;
        Panel.Conditions.VerticalContentAlignment = VerticalAlignment.Top;
        Panel.LanguageChanged += _ => UpdateLabels();
        UpdateLabels();

        var work = SystemParameters.WorkArea;
        var scale = Math.Min(1, Math.Min(work.Width / MinWidth, work.Height / MinHeight));
        if (scale < 1)
        {
            MinWidth *= scale;
            MinHeight *= scale;
            Surface.Margin = new Thickness(20 * scale);
            Surface.LayoutTransform = new ScaleTransform(scale, scale);
        }
        Width = Math.Min(Width, work.Width);
        Height = Math.Min(Height, work.Height);
    }

    private static SolidColorBrush SurfaceWhite(byte alpha) =>
        new(Color.FromArgb(alpha, 255, 255, 255));

    private void UpdateLabels()
    {
        Title = "IR Studio · " + AutomationProperties.GetName(Panel.Conditions);
        AutomationProperties.SetName(Dismiss, IRSnap.NativeStrings.For(Panel.LanguageCode, "关闭"));
    }

    private void DragHeader(object sender, MouseButtonEventArgs e)
    {
        if (e.LeftButton == MouseButtonState.Pressed) DragMove();
    }

    private void CloseCard(object sender, RoutedEventArgs e) => DialogResult = false;

    protected override void OnPreviewKeyDown(System.Windows.Input.KeyEventArgs e)
    {
        if (e.Key == Key.Escape)
        {
            e.Handled = true;
            DialogResult = false;
            return;
        }
        base.OnPreviewKeyDown(e);
    }
}
