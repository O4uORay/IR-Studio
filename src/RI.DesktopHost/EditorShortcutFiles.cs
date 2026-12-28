using System.IO;
using System.Text;
using System.Text.Json;
using System.Text.RegularExpressions;
using RI.Infrastructure.Data;
using Window = System.Windows.Window;

namespace RI.DesktopHost;

/// <summary>
/// The profile is local to the active, already resolved IR data directory.
/// Callers cannot provide a path. User files always go through a native picker.
/// editorBindings.ts owns the action registry and conflict checks against live defaults.
/// </summary>
internal static partial class EditorShortcutFiles
{
    internal const int MaxBytes = 64 * 1024;
    private static readonly UTF8Encoding Utf8 = new(false, true);
    private static readonly SemaphoreSlim Gate = new(1, 1);
    private static string Profile => Path.Combine(DatabaseFactory.DataDirectory, "EditorShortcuts.v1.json");

    [GeneratedRegex(@"^(?:cut|prism|art)\.[A-Za-z][A-Za-z0-9]{0,47}\z", RegexOptions.CultureInvariant)]
    private static partial Regex ActionPattern();

    [GeneratedRegex(@"^(?:Ctrl\+)?(?:Alt\+)?(?:Shift\+)?(?:Key[A-Z]|Digit[0-9]|Numpad(?:[0-9]|Multiply|Divide|Add|Subtract|Decimal|Enter)|F(?:[1-9]|1[0-2])|Space|Enter|Escape|Tab|Backspace|Delete|Insert|Home|End|Arrow(?:Left|Right|Up|Down)|Page(?:Up|Down)|Bracket(?:Left|Right)|Backslash|Comma|Period|Minus|Equal|Semicolon|Quote|Slash|Backquote)\z", RegexOptions.CultureInvariant)]
    private static partial Regex KeyPattern();

    private static InvalidDataException Invalid() => new(global::IRSnap.InterfaceLanguage.Text("编辑器快捷键格式无效，请检查配置文件。", "Invalid editor shortcut file. Check the configuration."));

    internal static void Validate(string json)
    {
        if (string.IsNullOrWhiteSpace(json) || Utf8.GetByteCount(json) > MaxBytes) throw Invalid();
        using var doc = JsonDocument.Parse(json, new JsonDocumentOptions { MaxDepth = 6 });
        var root = doc.RootElement;
        if (root.ValueKind != JsonValueKind.Object || root.EnumerateObject().Count() != 2 ||
            !root.TryGetProperty("version", out var version) || version.ValueKind != JsonValueKind.Number ||
            !version.TryGetInt32(out var number) || number != 1 ||
            !root.TryGetProperty("bindings", out var bindings) || bindings.ValueKind != JsonValueKind.Object)
            throw Invalid();
        var ids = new HashSet<string>(StringComparer.Ordinal);
        var strokes = new HashSet<(string Scope, string Stroke)>();
        foreach (var entry in bindings.EnumerateObject())
        {
            if (ids.Count >= 256 || !ActionPattern().IsMatch(entry.Name) || !ids.Add(entry.Name) ||
                entry.Value.ValueKind != JsonValueKind.Array || entry.Value.GetArrayLength() != 2)
                throw Invalid();
            var scope = entry.Name[..entry.Name.IndexOf('.')];
            foreach (var item in entry.Value.EnumerateArray())
            {
                if (item.ValueKind == JsonValueKind.Null) continue;
                if (item.ValueKind != JsonValueKind.String) throw Invalid();
                var key = item.GetString()!;
                if (key is "Escape" or "Alt+F4" or "Ctrl+Alt+Delete" or "Alt+Tab" or "Ctrl+Escape" or "Ctrl+Shift+Escape" or "Alt+Escape" ||
                    !KeyPattern().IsMatch(key) || !strokes.Add((scope, key)))
                    throw Invalid();
            }
        }
    }

    private static (long Size, long Modified) Stamp(string path)
    {
        var f = new FileInfo(path);
        if (f.LinkTarget != null || (f.Exists && (f.Attributes & FileAttributes.ReparsePoint) != 0))
            throw new IOException(global::IRSnap.InterfaceLanguage.Text("不支持链接形式的快捷键文件。", "Shortcut files cannot be links."));
        return f.Exists ? (f.Length, f.LastWriteTimeUtc.Ticks) : (-1, 0);
    }

    internal static async Task<string> ReadAsync(string path)
    {
        var before = Stamp(path);
        if (before.Size is <= 0 or > MaxBytes) throw Invalid();
        await using var stream = new FileStream(path, FileMode.Open, FileAccess.Read, FileShare.Read, 4096, true);
        if (stream.Length != before.Size) throw Invalid();
        var bytes = new byte[before.Size];
        await stream.ReadExactlyAsync(bytes);
        var json = Utf8.GetString(bytes).TrimStart('\uFEFF');
        Validate(json);
        return json;
    }

    internal static async Task WriteAsync(string path, string json)
    {
        Validate(json);
        var before = Stamp(path);
        var temp = Path.Combine(Path.GetDirectoryName(path)!, ".ir-keys-" + Guid.NewGuid().ToString("N") + ".tmp");
        var created = false;
        try
        {
            await using (var file = new FileStream(temp, FileMode.CreateNew, FileAccess.Write, FileShare.None, 4096, true))
            {
                created = true;
                await file.WriteAsync(Utf8.GetBytes(json));
                await file.FlushAsync();
                file.Flush(flushToDisk: true);
            }
            if (Stamp(path) != before) throw new IOException(global::IRSnap.InterfaceLanguage.Text("文件已被其他程序修改，未覆盖。", "Another application changed the file. Nothing overwritten."));
            File.Move(temp, path, overwrite: before.Size >= 0);
            created = false;
        }
        finally
        {
            if (created && File.Exists(temp)) File.Delete(temp);
        }
    }

    private static string? Choose(Window owner, bool save)
    {
        Microsoft.Win32.FileDialog dialog = save
            ? new Microsoft.Win32.SaveFileDialog { Title = global::IRSnap.InterfaceLanguage.Text("导出编辑器快捷键", "Export editor shortcuts"), FileName = "IR-editor-shortcuts.json", OverwritePrompt = true }
            : new Microsoft.Win32.OpenFileDialog { Title = global::IRSnap.InterfaceLanguage.Text("导入编辑器快捷键", "Import editor shortcuts"), CheckFileExists = true, Multiselect = false };
        dialog.Filter = global::IRSnap.InterfaceLanguage.Text("IR Studio · 快捷键 (*.json)|*.json", "IR Studio · Shortcuts (*.json)|*.json");
        dialog.DefaultExt = ".json";
        dialog.AddExtension = true;
        if (dialog.ShowDialog(owner) != true) return null;
        var path = Path.GetFullPath(dialog.FileName);
        if (!string.Equals(Path.GetExtension(path), ".json", StringComparison.OrdinalIgnoreCase)) throw Invalid();
        if (save && string.Equals(path, Profile, StringComparison.OrdinalIgnoreCase))
            throw new IOException(global::IRSnap.InterfaceLanguage.Text("请选择其他位置，勿覆盖编辑器当前配置。", "Choose a different location to protect active shortcuts."));
        return path;
    }

    internal static async Task<object?> InvokeAsync(Window owner, string method, JsonElement args)
    {
        if (method is "editorShortcutsImport" or "editorShortcutsExport")
        {
            var export = method == "editorShortcutsExport";
            var path = await owner.Dispatcher.InvokeAsync(() => Choose(owner, export));
            if (path == null) return null;
            if (!export) return await ReadAsync(path);
            await WriteAsync(path, args.GetProperty("json").GetString() ?? "");
            return path;
        }

        await Gate.WaitAsync();
        try
        {
            if (method == "editorShortcutsLoad")
                return File.Exists(Profile) ? await ReadAsync(Profile) : null;
            if (method != "editorShortcutsSave") throw new ArgumentOutOfRangeException(nameof(method));
            await WriteAsync(Profile, args.GetProperty("json").GetString() ?? "");
            return true;
        }
        finally { Gate.Release(); }
    }
}
