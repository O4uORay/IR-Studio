using System.IO;
using System.Text;
using RI.DesktopHost;

internal static class PreviewChannelGuardSmoke
{
    public static int Run()
    {
        using var run = TestRunDirectory.Create("preview-guard");
        var root = run.Root;
        var fakeDaily = Path.Combine(root, "fake-daily-data");
        Directory.CreateDirectory(fakeDaily);

        // 1. Release build without marker -> returns null (normal daily data flow untouched)
        var releaseDir = Path.Combine(root, "release-app");
        Directory.CreateDirectory(releaseDir);
        var relRes = PreviewChannelGuard.Resolve(releaseDir, isPreviewBuild: false, fakeDaily);
        if (relRes is not null) throw new InvalidOperationException("Release build without marker should return null.");

        // 2. Preview build missing marker -> must fail safe, never fallback to daily
        ExpectFail(() => PreviewChannelGuard.Resolve(releaseDir, isPreviewBuild: true, fakeDaily), "缺少隔离标记文件");

        // 3. Corrupt marker -> must fail safe
        var previewDir = Path.Combine(root, "preview-app");
        Directory.CreateDirectory(previewDir);
        var markerPath = Path.Combine(previewDir, PreviewChannelGuard.MarkerFileName);
        File.WriteAllText(markerPath, "BROKEN_MARKER\n", Encoding.UTF8);
        ExpectFail(() => PreviewChannelGuard.Resolve(previewDir, isPreviewBuild: true, fakeDaily), "格式损坏");
        ExpectFail(() => PreviewChannelGuard.Resolve(previewDir, isPreviewBuild: false, fakeDaily), "格式损坏");

        // 4. Escaping relative path -> must fail safe
        File.WriteAllText(markerPath, $"{PreviewChannelGuard.MarkerHeader}\nDATA_DIR=..\\fake-daily-data\nWEBVIEW_DIR=PreviewData\\WebView2Profile\n", Encoding.UTF8);
        ExpectFail(() => PreviewChannelGuard.Resolve(previewDir, isPreviewBuild: true, fakeDaily), "越界");

        // 5. Missing PreviewData / ri.db -> must fail safe (never create blank db or fallback)
        File.WriteAllText(markerPath, $"{PreviewChannelGuard.MarkerHeader}\nDATA_DIR=PreviewData\nWEBVIEW_DIR=PreviewData\\WebView2Profile\n", Encoding.UTF8);
        ExpectFail(() => PreviewChannelGuard.Resolve(previewDir, isPreviewBuild: true, fakeDaily), "数据目录不存在");

        var previewData = Path.Combine(previewDir, "PreviewData");
        Directory.CreateDirectory(previewData);
        ExpectFail(() => PreviewChannelGuard.Resolve(previewDir, isPreviewBuild: true, fakeDaily), "数据库缺失");

        // 6. Corrupt SQLite header -> must fail safe
        var dbPath = Path.Combine(previewData, "ri.db");
        File.WriteAllText(dbPath, "not-a-sqlite-file", Encoding.UTF8);
        ExpectFail(() => PreviewChannelGuard.Resolve(previewDir, isPreviewBuild: true, fakeDaily), "文件头损坏");

        // 7. Valid marker + valid SQLite header -> resolves cleanly inside previewDir
        var validHeader = new byte[100];
        Encoding.ASCII.GetBytes("SQLite format 3\0").CopyTo(validHeader, 0);
        File.WriteAllBytes(dbPath, validHeader);
        var ok = PreviewChannelGuard.Resolve(previewDir, isPreviewBuild: true, fakeDaily)
            ?? throw new InvalidOperationException("Valid preview channel should resolve.");
        if (!string.Equals(ok.DataDirectory, previewData, StringComparison.OrdinalIgnoreCase))
            throw new InvalidOperationException($"Unexpected DataDirectory: {ok.DataDirectory}");
        var expectedWebView = Path.Combine(previewData, "WebView2Profile");
        if (!string.Equals(ok.WebViewUserDataDirectory, expectedWebView, StringComparison.OrdinalIgnoreCase))
            throw new InvalidOperationException($"Unexpected WebViewUserDataDirectory: {ok.WebViewUserDataDirectory}");
        if (!Directory.Exists(expectedWebView))
            throw new InvalidOperationException("WebViewUserDataDirectory was not created.");

        // 8. Overlap with daily directory -> must fail safe
        ExpectFail(() => PreviewChannelGuard.Resolve(previewDir, isPreviewBuild: true, previewData), "重叠");

        Console.WriteLine("PREVIEW_CHANNEL_GUARD_SMOKE=PASS");
        return 0;
    }

    private static void ExpectFail(Action action, string expectedKeyword)
    {
        try
        {
            action();
        }
        catch (PreviewChannelException ex) when (ex.Message.Contains(expectedKeyword, StringComparison.Ordinal))
        {
            return;
        }
        catch (PreviewChannelException ex)
        {
            throw new InvalidOperationException($"Expected error containing '{expectedKeyword}', got: {ex.Message}");
        }
        throw new InvalidOperationException($"Expected PreviewChannelException containing '{expectedKeyword}', but succeeded.");
    }
}
