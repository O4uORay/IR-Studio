using System.IO;
using System.Windows;
using RI.Infrastructure.Data;

namespace RI.DesktopHost;

public partial class App : System.Windows.Application
{
    protected override async void OnStartup(StartupEventArgs e)
    {
        base.OnStartup(e);
        StartupCard? card = null;
        string? isolatedDirectory;
        PreviewChannelResolution? previewResolution = null;
        try
        {
#if IR_DISTRIBUTION
            isolatedDirectory = null;
#else
            isolatedDirectory = GetIsolatedTestDirectory(e.Args);
#endif
            if (isolatedDirectory is null && (PreviewChannelGuard.IsPreviewChannelBuild || string.IsNullOrWhiteSpace(Environment.GetEnvironmentVariable("RI_DATA_DIR"))))
            {
                if (!TryResolvePreviewData(out previewResolution))
                {
                    Shutdown(3);
                    return;
                }
            }
            var capturePath = Environment.GetEnvironmentVariable("IR_CAPTURE_PATH");
            if (!string.IsNullOrWhiteSpace(capturePath))
            {
                var captureRoot = isolatedDirectory ?? previewResolution?.DataDirectory;
                if (captureRoot is null)
                    throw new ArgumentException("Window capture requires --isolated-test-data.");
                Environment.SetEnvironmentVariable("IR_CAPTURE_PATH", TestWorkspacePaths.ValidatePath(captureRoot, capturePath));
            }
#if !IR_DISTRIBUTION
            TestRunUsesIsolatedData = isolatedDirectory is not null;
#endif
            if (!TestRunUsesIsolatedData)
                RI.Infrastructure.Imaging.MediaCacheSettings.ConfigureApplication(
                    AppContext.BaseDirectory, Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), previewResolution?.InitialCache);
            if (isolatedDirectory is not null)
            {
                var profile = TestWorkspacePaths.ValidatePath(isolatedDirectory, Path.Combine(isolatedDirectory, "webview2-test-profile"));
                Environment.SetEnvironmentVariable("IR_WEBVIEW_USER_DATA", profile);
                Environment.SetEnvironmentVariable("TEMP", isolatedDirectory);
                Environment.SetEnvironmentVariable("TMP", isolatedDirectory);
            }
            else if (previewResolution is not null)
            {
                Environment.SetEnvironmentVariable("RI_DATA_DIR", previewResolution.DataDirectory);
                Environment.SetEnvironmentVariable("IR_WEBVIEW_USER_DATA", previewResolution.WebViewUserDataDirectory);
            }
        }
        catch (Exception ex) when (ex is ArgumentException or IOException or UnauthorizedAccessException)
        {
            Shutdown(2);
            return;
        }
        try
        {
            if (isolatedDirectory is null && previewResolution is null)
            {
                if (!ConfigureDataDirectory()) return;
            }
            else
            {
                var targetDir = isolatedDirectory ?? previewResolution!.DataDirectory;
                Environment.SetEnvironmentVariable("RI_DATA_DIR", targetDir);
                if (!string.Equals(DatabaseFactory.DataDirectory, targetDir, StringComparison.OrdinalIgnoreCase))
                {
                    Shutdown(isolatedDirectory is not null ? 2 : 3);
                    return;
                }
            }
            IRSnap.InterfaceLanguage.Initialize(DatabaseFactory.DataDirectory);
            LocalDiagnostics.Begin(DatabaseFactory.DataDirectory);
            Trace("启动：初始化数据库");
            var databaseReady = Task.Run(DatabaseFactory.Initialize);
            var settings = DesktopBridge.PreloadUiSettings(databaseReady);
            _ = RI.DesktopHost.MainWindow.LaunchForeground;
            var appearance = ThemePreference.ReadHint();
            if (settings.IsCompletedSuccessfully) appearance = settings.Result.Appearance;
            var theme = appearance.Effective;
            if(Entry.Launch==null)card = StartupCard.Open(appearance, settings);
            if (card?.IsLocal==true) await System.Windows.Threading.Dispatcher.Yield(System.Windows.Threading.DispatcherPriority.Background);
            if (card?.IsClosed==true || Dispatcher.HasShutdownStarted) { card?.Close(); return; }
            Trace("启动：创建主窗口");
            var window = new MainWindow(settings, card, theme);
            MainWindow = window;
            new System.Windows.Interop.WindowInteropHelper(window).EnsureHandle();
            window.Show();
            Trace("启动：主窗口已显示（后台布局）");
        }
        catch (Exception ex)
        {
            LocalDiagnostics.StartupFailure(ex);
            Trace("启动失败：" + ex.GetType().Name);
            var message = ex is DataSafetyException
                ? (global::IRSnap.InterfaceLanguage.English ? $"IR stopped to protect existing data.\n\n{ex.Message}\n\nYour database is safe. Check data and backup folders." : $"IR 为保护现有数据，已停止启动。\n\n{ex.Message}\n\n原数据库不会被自动覆盖。请检查数据目录和备份目录后重试。")
                : (global::IRSnap.InterfaceLanguage.English ? $"IR startup failed.\n\n{ex.Message}\n\nSee the startup log for details." : $"IR 启动失败。\n\n{ex.Message}\n\n详细信息已写入启动日志。");
            card?.Close();
            if (!TestRunUsesIsolatedData) System.Windows.MessageBox.Show(message, global::IRSnap.InterfaceLanguage.Text("IR 启动失败", "IR startup failed"), MessageBoxButton.OK, MessageBoxImage.Error);
            Shutdown(-1);
        }
    }

#if IR_DISTRIBUTION
    internal static void ConfigureCardTest() { }
    internal static bool TestRunUsesIsolatedData => false;
#else
    internal static void ConfigureCardTest()
    {
        if (Environment.GetEnvironmentVariable("IR_CARD_ISOLATED") != "1") return;
        var path = Environment.GetEnvironmentVariable("RI_DATA_DIR");
        if (path != null) TestRunUsesIsolatedData = GetIsolatedTestDirectory(["--isolated-test-data", path]) != null;
    }

    internal static bool TestRunUsesIsolatedData { get; private set; }
#endif

    internal static bool TryResolvePreviewData(out PreviewChannelResolution? resolution)
    {
        try
        {
            resolution = PreviewChannelGuard.Resolve(AppContext.BaseDirectory, PreviewChannelGuard.IsPreviewChannelBuild);
            return true;
        }
        catch (PreviewChannelException ex)
        {
            if (Environment.GetEnvironmentVariable("IR_PREVIEW_FAIL_SILENT") != "1")
                System.Windows.MessageBox.Show(ex.Message, global::IRSnap.InterfaceLanguage.Text("IR Studio 数据保护", "IR Studio data protection"), MessageBoxButton.OK, MessageBoxImage.Error);
            resolution = null;
            Environment.ExitCode = 3;
            return false;
        }
    }

#if !IR_DISTRIBUTION
    private static string? GetIsolatedTestDirectory(string[] args)
    {
        if (!args.Contains("--isolated-test-data", StringComparer.Ordinal)) return null;
        if (args.Length != 2 || args[0] != "--isolated-test-data" || !Path.IsPathFullyQualified(args[1]))
            throw new ArgumentException("Invalid isolated test data argument.");

        return TestWorkspacePaths.ValidateSeededDataDirectory(args[1]);
    }

#endif
    private bool ConfigureDataDirectory()
    {
        var resolution = DataDirectoryManager.Resolve(
            AppContext.BaseDirectory,
            Environment.GetEnvironmentVariable("RI_DATA_DIR"));

        if (resolution.UsesEnvironmentOverride || resolution.LegacyDataDirectories.Count == 0)
        {
            Environment.SetEnvironmentVariable("RI_DATA_DIR", resolution.DataDirectory);
            return true;
        }

        var source = resolution.LegacyDataDirectories[0];
        var extraCandidates = resolution.LegacyDataDirectories.Count > 1
            ? $"\n\n另外还检测到：\n{string.Join("\n", resolution.LegacyDataDirectories.Skip(1))}\n本次不会处理这些目录。"
            : "";
        var answer = System.Windows.MessageBox.Show(
            $"检测到旧版 IR Studio 数据库：\n{source}\n\n新版本将使用独立数据目录：\n{resolution.DataDirectory}\n\n" +
            "选择“是”：复制并校验旧数据；旧目录和旧数据库保持不变。\n" +
            "选择“否”：本次继续使用旧数据目录，不执行迁移；下次启动仍会询问。\n" +
            "选择“取消”：退出，不创建或修改数据库。\n\n" +
            global::IRSnap.InterfaceLanguage.Text("迁移前请确认其他 IR 窗口已关闭。", "Close other IR windows before migration.") + extraCandidates,
            global::IRSnap.InterfaceLanguage.Text("IR 数据迁移", "IR data migration"),
            MessageBoxButton.YesNoCancel,
            MessageBoxImage.Warning);

        if (answer == MessageBoxResult.Cancel)
        {
            Shutdown(0);
            return false;
        }

        if (answer == MessageBoxResult.No)
        {
            Environment.SetEnvironmentVariable("RI_DATA_DIR", source);
            return true;
        }

        if (answer == MessageBoxResult.Yes)
        {
            var result = DataDirectoryManager.MigrateLegacyData(source, resolution.DataDirectory);
            System.Windows.MessageBox.Show(
                (global::IRSnap.InterfaceLanguage.English ? $"Data copied and verified.\n\nNew folder\n{result.DestinationDataDirectory}\n\n" : $"旧数据已复制并通过完整性校验。\n\n新数据目录：\n{result.DestinationDataDirectory}\n\n") +
                (global::IRSnap.InterfaceLanguage.English ? $"Backup\n{result.SafetyBackupDirectory}\n\nOriginal folder kept." : $"迁移安全备份：\n{result.SafetyBackupDirectory}\n\n旧数据目录保持不变。"),
                global::IRSnap.InterfaceLanguage.Text("IR 数据迁移完成", "Migration complete"),
                MessageBoxButton.OK,
                MessageBoxImage.Information);
        }

        Environment.SetEnvironmentVariable("RI_DATA_DIR", resolution.DataDirectory);
        return true;
    }

    protected override void OnExit(ExitEventArgs e)
    {
        LocalDiagnostics.End();
        base.OnExit(e);
    }

    internal static void Trace(string message)
    {
        try
        {
            var directory = Environment.GetEnvironmentVariable("RI_DATA_DIR");
            if (string.IsNullOrWhiteSpace(directory)) directory = DataDirectoryManager.GetDefaultDataDirectory();
            Directory.CreateDirectory(directory);
            File.AppendAllText(Path.Combine(directory, "webview2-startup.log"), $"[{DateTime.Now:O}] {message}{Environment.NewLine}");
        }
        catch { }
    }
}
