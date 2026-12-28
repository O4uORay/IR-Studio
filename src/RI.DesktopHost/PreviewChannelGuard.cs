using System.IO;
using System.Text;
using RI.Infrastructure.Data;

namespace RI.DesktopHost;

internal sealed class PreviewChannelException : Exception
{
    public PreviewChannelException(string message, Exception? inner = null)
        : base(message, inner)
    {
    }
}

internal sealed record PreviewChannelResolution(
    string DataDirectory,
    string WebViewUserDataDirectory,
    string MarkerPath,
    string? InitialCache = null);

internal static class PreviewChannelGuard
{
#if IR_OFFICIAL && (IR_PREVIEW_CHANNEL || !IR_DISTRIBUTION)
#error Conflicting release channel
#endif
#if IR_OFFICIAL
    internal const string InstalledFile = ".ir-studio-install";
    internal const string PortableFile = "IR.Portable.ini";
    internal static bool RequiresBinding => true;
#else
    internal static bool RequiresBinding => IsPreviewChannelBuild;
#endif
    internal const string MarkerFileName = ".ir-studio-preview-data";
    internal const string MarkerHeader = "IR_STUDIO_PREVIEW_DATA_V1";
    private static readonly byte[] SqliteMagic = Encoding.ASCII.GetBytes("SQLite format 3\0");

    internal static bool IsPreviewChannelBuild =>
#if IR_PREVIEW_CHANNEL
        true;
#else
        false;
#endif

    internal static PreviewChannelResolution? Resolve(
        string applicationBaseDirectory,
        bool isPreviewBuild,
        string? defaultDailyDataDirectory = null)
    {
        var binding = ReadBinding(applicationBaseDirectory, isPreviewBuild, defaultDailyDataDirectory);
        if (binding == null) return null;
        string dataDir = binding.DataDirectory, webViewDir = binding.WebViewUserDataDirectory;
        var dbPath = Path.Combine(dataDir, "ri.db");
#if IR_OFFICIAL
        bool fresh = Path.GetFileName(binding.MarkerPath) == PortableFile && !File.Exists(dbPath)
            && Directory.Exists(dataDir) && !Directory.EnumerateFileSystemEntries(dataDir).Any(p=>!Path.GetFileName(p).StartsWith(".ir-component-terms-",StringComparison.Ordinal));
        if (!fresh)
        {
#endif
        if (!File.Exists(dbPath))
        {
            throw new PreviewChannelException(
                $"独立数据库缺失：\n{dbPath}\n\n为防止静默回退日常库或覆写空白库，程序已安全停止启动。");
        }

        EnsureNotReparsePoint(dbPath, "应用数据库文件");
        ValidateSqliteHeader(dbPath);
#if IR_OFFICIAL
        }
#endif
        EnsureDirectoryWritable(dataDir, "应用数据目录");

        try
        {
            Directory.CreateDirectory(webViewDir);
            EnsureNotReparsePoint(webViewDir, "应用 WebView2 目录");
            EnsureDirectoryWritable(webViewDir, "应用 WebView2 目录");
        }
        catch (PreviewChannelException)
        {
            throw;
        }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException)
        {
            throw new PreviewChannelException(
                $"应用 WebView2 目录不可访问或无写入权限：\n{webViewDir}\n原因：{ex.Message}\n已安全停止启动。",
                ex);
        }

        return binding;
    }

    // Read-only validation: no database, WebView profile or probes before consent.
    internal static PreviewChannelResolution? ReadBinding(
        string applicationBaseDirectory,
        bool isPreviewBuild,
        string? defaultDailyDataDirectory = null)
    {
        if (string.IsNullOrWhiteSpace(applicationBaseDirectory))
            throw new PreviewChannelException("无法确定程序所在目录，应用已安全停止启动。");

        var baseDir = Path.GetFullPath(applicationBaseDirectory).TrimEnd(Path.DirectorySeparatorChar, Path.AltDirectorySeparatorChar);
#if IR_OFFICIAL
        bool setup = File.Exists(Path.Combine(baseDir, ".ir-setup.json"));
        if (setup == File.Exists(Path.Combine(baseDir, PortableFile)) ||
            setup != File.Exists(Path.Combine(baseDir, InstalledFile)))
            throw new PreviewChannelException("安装信息不完整，请修复安装或完整解压便携包。Repair installation or extract the complete portable ZIP.");
        var markerPath = Path.Combine(baseDir, setup ? InstalledFile : PortableFile);
#else
        var markerPath = Path.Combine(baseDir, MarkerFileName);
#endif
        var markerExists = File.Exists(markerPath);

#if !IR_OFFICIAL
        if (!isPreviewBuild && !markerExists)
            return null;
#endif

        if (!markerExists)
        {
            throw new PreviewChannelException(
                $"安装目录缺少隔离标记文件（{MarkerFileName}）。\n" +
                "为防止误读写其他资料库，程序已安全停止启动，未触碰任何其他资料。");
        }

        EnsureNotReparsePoint(markerPath, "程序隔离标记文件");

        string[] lines;
        try
        {
            lines = File.ReadAllLines(markerPath, Encoding.UTF8);
        }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException)
        {
            throw new PreviewChannelException(
                $"无法读取程序隔离标记文件（{MarkerFileName}）：{ex.Message}\n已安全停止启动，未回退到其他资料库。",
                ex);
        }

        var nonEmpty = lines
            .Select(line => line.Trim())
            .Where(line => line.Length > 0 && !line.StartsWith('#'))
            .ToArray();

        const string installedHeader = "IR_STUDIO_SETUP_V1";
#if IR_OFFICIAL
        bool installed = setup && nonEmpty.Length == 4 && nonEmpty[0] == installedHeader;
        if (setup ? !installed : !nonEmpty.SequenceEqual(new[]{"IR_PORTABLE_V1","DATA_DIR=Data",@"WEBVIEW_DIR=Data\WebView2Profile"}))
#else
        bool installed = isPreviewBuild && nonEmpty.Length == 4 && nonEmpty[0] == installedHeader;
        if (!installed && (nonEmpty.Length < 2 || !string.Equals(nonEmpty[0], MarkerHeader, StringComparison.Ordinal)))
#endif
        {
            throw new PreviewChannelException(
                $"程序隔离标记文件（{MarkerFileName}）格式损坏或版本不匹配。\n" +
                "为防止误读写其他资料库，程序已安全停止启动。");
        }

        var map = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
        for (var i = 1; i < nonEmpty.Length; i++)
        {
            var idx = nonEmpty[i].IndexOf('=');
            if (idx <= 0 || idx == nonEmpty[i].Length - 1)
            {
                throw new PreviewChannelException(
                    $"程序隔离标记文件（{MarkerFileName}）包含非法配置行。\n" +
                    "为防止误读写其他资料库，程序已安全停止启动。");
            }
            map[nonEmpty[i][..idx].Trim()] = nonEmpty[i][(idx + 1)..].Trim();
        }

        string? customCache = null;
        string dataDir, webViewDir;
        if (installed)
        {
            // Only an installer-created, paired profile can use an external directory.
            // The existing portable marker still requires relative, in-tree paths.
            try
            {
                if (!map.TryGetValue("PROFILE",out var profile) || !Guid.TryParseExact(profile,"N",out _) ||
                    !map.TryGetValue("DATA",out var data) || !map.TryGetValue("CACHE",out var cache))
                    throw new InvalidDataException();
                dataDir=InstalledPath(data);
                webViewDir=Path.Combine(dataDir,"WebView2Profile");
                var cacheDir=InstalledPath(cache);
                if (IsSameOrInside(cacheDir,dataDir) || IsSameOrInside(dataDir,cacheDir) ||
                    IsSameOrInside(baseDir,dataDir) || IsSameOrInside(baseDir,cacheDir))
                    throw new InvalidDataException();
                var owner=Path.Combine(dataDir,".ir-studio-owner");
                EnsureNotReparsePoint(owner,"资料绑定");
                if (new FileInfo(owner).Length>2048 ||
                    !File.ReadAllText(owner).Equals(profile+"\n"+baseDir,StringComparison.OrdinalIgnoreCase))
                    throw new InvalidDataException();
                if (!cacheDir.Equals(Path.Combine(baseDir,"Cache"),StringComparison.OrdinalIgnoreCase))
                    customCache=cacheDir;
            }
            catch (Exception ex) when (ex is IOException or UnauthorizedAccessException or InvalidDataException or ArgumentException or NotSupportedException)
            {
                throw new PreviewChannelException("安装资料目录不可用或与本机安装不匹配。请检查磁盘位置。\nThe installed data folder is unavailable or does not match this installation.",ex);
            }
        }
        else if (!map.TryGetValue("DATA_DIR", out var relDataDir) || !map.TryGetValue("WEBVIEW_DIR", out var relWebViewDir))
        {
            throw new PreviewChannelException(
                $"程序隔离标记文件（{MarkerFileName}）缺少 DATA_DIR 或 WEBVIEW_DIR 配置。\n" +
                "为防止误读写其他资料库，程序已安全停止启动。");
        }

        else
        {
            dataDir = ResolveSafeChildDirectory(baseDir, relDataDir, "应用数据目录");
            webViewDir = ResolveSafeChildDirectory(baseDir, relWebViewDir, "应用 WebView2 目录");
        }

        var dailyDir = Path.GetFullPath(
            string.IsNullOrWhiteSpace(defaultDailyDataDirectory)
                ? DataDirectoryManager.GetDefaultDataDirectory()
                : defaultDailyDataDirectory)
            .TrimEnd(Path.DirectorySeparatorChar, Path.AltDirectorySeparatorChar);

        if (IsSameOrInside(dataDir, dailyDir) || IsSameOrInside(dailyDir, dataDir))
        {
            throw new PreviewChannelException(
                "应用数据目录与系统其他资料库目录重叠。\n为保护其他资料，程序已安全停止启动。");
        }

#if IR_OFFICIAL
        if (!installed && !Directory.Exists(dataDir))
            return new PreviewChannelResolution(dataDir, webViewDir, markerPath);
#endif
        if (!Directory.Exists(dataDir))
        {
            throw new PreviewChannelException(
                $"独立数据目录不存在：\n{dataDir}\n\n为防止回退到其他资料库或生成空白库，程序已安全停止启动。");
        }

        EnsureNotReparsePoint(dataDir, "应用数据目录");

        return new PreviewChannelResolution(dataDir, webViewDir, markerPath, customCache);
    }

    private static string InstalledPath(string value)
    {
        if (!Path.IsPathFullyQualified(value) || value.StartsWith('\\') || value.StartsWith('/') ||
            value.Length < 4 || value[1]!=':' || value.AsSpan(2).Contains(':') ||
            !Path.GetFullPath(value).Equals(value,StringComparison.OrdinalIgnoreCase))
            throw new InvalidDataException();
        for (var parent = new DirectoryInfo(value); parent != null; parent=parent.Parent)
            if (parent.Exists) EnsureNotReparsePoint(parent.FullName, "安装目录");
        return value;
    }

    private static string ResolveSafeChildDirectory(string baseDir, string relativePath, string label)
    {
        if (string.IsNullOrWhiteSpace(relativePath) || Path.IsPathRooted(relativePath))
            throw new PreviewChannelException($"{label}必须使用相对路径，不能指向外部位置。");

        var combined = Path.GetFullPath(Path.Combine(baseDir, relativePath))
            .TrimEnd(Path.DirectorySeparatorChar, Path.AltDirectorySeparatorChar);
        var basePrefix = baseDir + Path.DirectorySeparatorChar;
        if (!combined.StartsWith(basePrefix, StringComparison.OrdinalIgnoreCase))
            throw new PreviewChannelException($"{label}越界脱离应用程序目录，已拒绝启动。");

        return combined;
    }

    private static bool IsSameOrInside(string candidate, string root)
    {
        if (string.Equals(candidate, root, StringComparison.OrdinalIgnoreCase))
            return true;
        return candidate.StartsWith(root + Path.DirectorySeparatorChar, StringComparison.OrdinalIgnoreCase);
    }

    private static void EnsureNotReparsePoint(string path, string label)
    {
        var attrs = File.GetAttributes(path);
        if ((attrs & FileAttributes.ReparsePoint) != 0)
            throw new PreviewChannelException($"{label}不允许为符号链接或重解析点：\n{path}");
    }

    private static void ValidateSqliteHeader(string dbPath)
    {
        try
        {
            using var fs = new FileStream(dbPath, FileMode.Open, FileAccess.Read, FileShare.ReadWrite);
            if (fs.Length < SqliteMagic.Length)
                throw new PreviewChannelException($"应用数据库文件异常或为空：\n{dbPath}");
            var header = new byte[SqliteMagic.Length];
            var read = fs.Read(header, 0, header.Length);
            if (read != SqliteMagic.Length || !header.AsSpan().SequenceEqual(SqliteMagic))
                throw new PreviewChannelException($"应用数据库文件头损坏，并非有效 SQLite 数据库：\n{dbPath}");
        }
        catch (PreviewChannelException)
        {
            throw;
        }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException)
        {
            throw new PreviewChannelException(
                $"无法读取应用数据库文件：\n{dbPath}\n原因：{ex.Message}\n已安全停止启动。",
                ex);
        }
    }

    private static void EnsureDirectoryWritable(string dir, string label)
    {
        var probe = Path.Combine(dir, $".ir-write-probe-{Environment.ProcessId}-{Guid.NewGuid():N}.tmp");
        try
        {
            using (var fs = new FileStream(probe, FileMode.CreateNew, FileAccess.Write, FileShare.None))
            {
                fs.WriteByte(0x49);
            }
            File.Delete(probe);
        }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException)
        {
            try { if (File.Exists(probe)) File.Delete(probe); } catch { }
            throw new PreviewChannelException(
                $"{label}缺少写入权限：\n{dir}\n原因：{ex.Message}\n已安全停止启动，未回退到其他资料库。",
                ex);
        }
    }
}
