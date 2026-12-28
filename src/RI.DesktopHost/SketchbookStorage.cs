using System.IO;
using System.Text;
using System.Text.Json;
using System.Text.RegularExpressions;
using System.Windows;
using Microsoft.Win32;
using RI.Infrastructure.Data;

namespace RI.DesktopHost;

/// <summary>
/// Per-page incremental persistence and PNG export for IR Studio Sketchbooks.
/// Stores each sketchbook page as an isolated JSON file under DataDirectory/Sketchbooks/{bookId}/{pageId}.json
/// so drawing never serializes the entire book or database.
/// </summary>
internal static class SketchbookStorage
{
    private const int MaxPageBytes = 16 * 1024 * 1024;
    private const int MaxExportPngBytes = 32 * 1024 * 1024;
    private static readonly Regex SafeIdRegex = new("^[a-zA-Z0-9_-]{8,64}$", RegexOptions.Compiled);

    private static string RootPath => Path.GetFullPath(Path.Combine(DatabaseFactory.DataDirectory, "Sketchbooks"));

    private static bool IsReparsePoint(string path)
        => (File.Exists(path) || Directory.Exists(path)) && (File.GetAttributes(path) & FileAttributes.ReparsePoint) != 0;

    private static string ValidateId(string id, string label)
    {
        if (string.IsNullOrWhiteSpace(id) || !SafeIdRegex.IsMatch(id))
            throw new ArgumentException((global::IRSnap.InterfaceLanguage.English ? $"Invalid {label} ID." : $"无效的{label}标识。"));
        return id;
    }

    private static string EnsureBookDirectory(string bookId, bool create)
    {
        var safeBook = ValidateId(bookId, global::IRSnap.InterfaceLanguage.Text("画册", "Sketchbook"));
        var root = RootPath;
        if (create) Directory.CreateDirectory(root);
        if (Directory.Exists(root) && IsReparsePoint(root))
            throw new IOException(global::IRSnap.InterfaceLanguage.Text("画册存储根目录不能是符号链接。", "Sketchbook folder cannot be a symbolic link."));

        var bookDir = Path.GetFullPath(Path.Combine(root, safeBook));
        if (!bookDir.StartsWith(root + Path.DirectorySeparatorChar, StringComparison.OrdinalIgnoreCase))
            throw new UnauthorizedAccessException(global::IRSnap.InterfaceLanguage.Text("非法画册路径。", "Invalid sketchbook path."));

        if (create) Directory.CreateDirectory(bookDir);
        if (Directory.Exists(bookDir) && IsReparsePoint(bookDir))
            throw new IOException(global::IRSnap.InterfaceLanguage.Text("画册子目录不能是符号链接。", "Sketchbook subfolder cannot be a link."));

        return bookDir;
    }

    private static string ResolvePagePath(string bookId, string pageId, bool createDir)
    {
        var bookDir = EnsureBookDirectory(bookId, createDir);
        var safePage = ValidateId(pageId, global::IRSnap.InterfaceLanguage.Text("画页", "Page"));
        var filePath = Path.GetFullPath(Path.Combine(bookDir, safePage + ".json"));
        if (!filePath.StartsWith(bookDir + Path.DirectorySeparatorChar, StringComparison.OrdinalIgnoreCase))
            throw new UnauthorizedAccessException(global::IRSnap.InterfaceLanguage.Text("非法画页路径。", "Invalid page path."));
        return filePath;
    }

    internal static object? LoadPage(string bookId, string pageId)
    {
        var path = ResolvePagePath(bookId, pageId, createDir: false);
        if (!File.Exists(path) || IsReparsePoint(path)) return null;
        var info = new FileInfo(path);
        if (info.Length is <= 0 or > MaxPageBytes)
            throw new InvalidDataException(global::IRSnap.InterfaceLanguage.Text("画页数据损坏或超过大小限制。", "Page damaged or too large."));
        var json = File.ReadAllText(path, Encoding.UTF8);
        using var doc = JsonDocument.Parse(json);
        return doc.RootElement.Clone();
    }

    internal static object SavePage(string bookId, string pageId, JsonElement payload)
    {
        if (payload.ValueKind != JsonValueKind.Object)
            throw new ArgumentException(global::IRSnap.InterfaceLanguage.Text("画页数据必须是对象。", "Expected a page object."));
        var json = JsonSerializer.Serialize(payload);
        var bytes = Encoding.UTF8.GetBytes(json);
        if (bytes.Length > MaxPageBytes)
            throw new InvalidDataException(global::IRSnap.InterfaceLanguage.Text("单页笔迹数据超过 16 MiB 上限。", "Ink exceeds 16 MiB per page."));

        var path = ResolvePagePath(bookId, pageId, createDir: true);
        if (IsReparsePoint(path)) throw new IOException(global::IRSnap.InterfaceLanguage.Text("画页文件不能是符号链接。", "Page file cannot be a link."));
        var tempPath = path + "." + Guid.NewGuid().ToString("N") + ".tmp";
        try
        {
            File.WriteAllBytes(tempPath, bytes);
            File.Move(tempPath, path, overwrite: true);
        }
        finally
        {
            if (File.Exists(tempPath))
            {
                try { File.Delete(tempPath); } catch { }
            }
        }
        return new { saved = true, bytes = bytes.Length };
    }

    internal static bool DeletePage(string bookId, string pageId)
    {
        var path = ResolvePagePath(bookId, pageId, createDir: false);
        if (!File.Exists(path) || IsReparsePoint(path)) return false;
        File.Delete(path);
        return true;
    }

    internal static bool DeleteBook(string bookId)
    {
        var bookDir = EnsureBookDirectory(bookId, create: false);
        if (!Directory.Exists(bookDir) || IsReparsePoint(bookDir)) return false;
        Directory.Delete(bookDir, recursive: true);
        return true;
    }

    internal static object? ExportPng(Window owner, string suggestedTitle, int pageNumber, string base64Png)
    {
        if (string.IsNullOrWhiteSpace(base64Png) || base64Png.Length > (MaxExportPngBytes + 2) / 3 * 4)
            throw new InvalidDataException(global::IRSnap.InterfaceLanguage.Text("导出图片数据无效或超过大小上限。", "Invalid or oversized export."));

        var bytes = Convert.FromBase64String(base64Png);
        if (bytes.Length < 12 || bytes[0] != 137 || bytes[1] != 80 || bytes[2] != 78 || bytes[3] != 71)
            throw new InvalidDataException(global::IRSnap.InterfaceLanguage.Text("导出内容不是有效的 PNG 图片。", "Invalid PNG."));

        var defaultTitle = global::IRSnap.InterfaceLanguage.Text("画册", "Sketchbook");
        var cleanTitle = Regex.Replace(suggestedTitle ?? defaultTitle, @"[\\/:*?""<>|]+", "_").Trim();
        if (string.IsNullOrWhiteSpace(cleanTitle)) cleanTitle = defaultTitle;
        var fileName = global::IRSnap.InterfaceLanguage.English
            ? $"{cleanTitle}-page-{Math.Max(1, pageNumber)}.png"
            : $"{cleanTitle}-第{Math.Max(1, pageNumber)}页.png";

        var dialog = new Microsoft.Win32.SaveFileDialog
        {
            Title = global::IRSnap.InterfaceLanguage.Text("导出画页为 PNG", "Export page as PNG"),
            Filter = global::IRSnap.InterfaceLanguage.Text("PNG 图片 (*.png)|*.png", "PNG image (*.png)|*.png"),
            DefaultExt = ".png",
            AddExtension = true,
            FileName = fileName,
            OverwritePrompt = true
        };
        if (dialog.ShowDialog(owner) != true) return new { canceled = true };

        var target = dialog.FileName;
        var temp = target + "." + Guid.NewGuid().ToString("N") + ".tmp";
        try
        {
            File.WriteAllBytes(temp, bytes);
            File.Move(temp, target, overwrite: true);
        }
        finally
        {
            if (File.Exists(temp))
            {
                try { File.Delete(temp); } catch { }
            }
        }
        return new { canceled = false, path = target, bytes = bytes.Length };
    }
}
