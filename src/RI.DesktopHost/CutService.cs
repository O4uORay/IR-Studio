using System.IO;
using System.Text;
using System.Text.Json;
using System.Windows;
using RI.Infrastructure.Data;
using static IRSnap.InterfaceLanguage;

namespace RI.DesktopHost;

/// <summary>One local workspace per desktop bridge. No source media or project data is written to the index.</summary>
internal sealed partial class CutService
{
    private const int ProjectLimit = 64 * 1024 * 1024;
    private static readonly Dictionary<string, string> MediaTypes = new(StringComparer.OrdinalIgnoreCase);
    private readonly SemaphoreSlim _fileGate = new(1);
    private readonly Dictionary<string, (long Size, long Stamp)> _projects = new(StringComparer.OrdinalIgnoreCase);
    private static string Autosave => Path.Combine(DatabaseFactory.DataDirectory, "Cut", "Recovery.ircut");
    private static string Ffmpeg => VideoStudioService.ResolveTools().Ffmpeg
        ?? throw new FileNotFoundException(Text("媒体组件缺失，请运行安装程序修复。", "IR Cut requires ffmpeg.exe."));

    static CutService()
    {
        foreach (var ext in ".mp4 .mov .mkv .webm .m4v .avi .3gp .3g2 .flv .wmv .ts .mts .m2ts .m2v .mpg .mpeg .vob .ogv .mxf .asf .f4v".Split()) MediaTypes.Add(ext, "video");
        foreach (var ext in ".mp3 .wav .m4a .flac .ogg .aac .opus .wma .aiff .aif .alac .ape .wv .mp2 .ac3 .eac3 .mka .caf .oga .m4b .amr".Split()) MediaTypes.Add(ext, "audio");
        foreach (var ext in ".jpg .jpeg .png .bmp .webp .avif .gif .tiff .tif .heic .heif .ico".Split()) MediaTypes.Add(ext, "image");
    }

    private static string LocalMedia(string? path)
    {
        if (string.Equals(Path.GetExtension(path), ".ncm", StringComparison.OrdinalIgnoreCase))
            throw new InvalidDataException(Text("NCM 是加密音乐，IR Cut 无法导入。请选择已获授权的普通音频文件。","Encrypted NCM music cannot be imported. Choose an authorized standard audio file."));
        if (string.IsNullOrWhiteSpace(path) || !Path.IsPathFullyQualified(path) || path.StartsWith(@"\\") ||
            path.StartsWith("//") || !MediaTypes.ContainsKey(Path.GetExtension(path)) || !File.Exists(path))
            throw new FileNotFoundException(Text("找不到本地素材或文件类型不支持。", "Missing or unsupported local media."), path);
        var full = Path.GetFullPath(path);
        if (MediaTypes[Path.GetExtension(path)] != "image")
        {
            using var file = new FileStream(full, FileMode.Open, FileAccess.Read, FileShare.ReadWrite|FileShare.Delete, 128);
            Span<byte> magic = stackalloc byte[8];
            if (file.Read(magic)==8 && magic.SequenceEqual("CTENFDAM"u8))
                throw new InvalidDataException(Text("检测到加密 NCM 文件，请选择已获授权的普通音频。","Encrypted NCM music cannot be imported."));
        }
        return full;
    }

    private static string? Optional(JsonElement args, string name) =>
        args.ValueKind == JsonValueKind.Object && args.TryGetProperty(name, out var item) ? item.GetString() : null;

    internal static string[] PickMedia(Window owner) => owner.Dispatcher.Invoke(() =>
    {
        var dialog = new Microsoft.Win32.OpenFileDialog
        {
            Title = Text("向 IR Cut 添加素材", "Add media to IR Cut"),
            Filter = Text("视频、音频和图片|", "Videos, audio and images|") + string.Join(';', MediaTypes.Keys.Select(x => "*" + x)) + Text("|所有文件|*.*","|All files|*.*"),
            Multiselect = true, CheckFileExists = true
        };
        return dialog.ShowDialog(owner) == true ? dialog.FileNames : Array.Empty<string>();
    });

    private readonly SemaphoreSlim _probeSlots = new(3);
    internal async Task<object> ProbeAsync(string path, Func<string, string> mediaUrl, VideoStudioService service)
    {
        path = LocalMedia(path);
        var kind = MediaTypes[Path.GetExtension(path)];
        await _probeSlots.WaitAsync();
        try
        {
            var meta = JsonSerializer.SerializeToElement(await service.ProbeAsync(path));
            var fallback = meta.GetProperty("probedBy").GetString() == "fallback";
            if (fallback && kind != "image")
                throw new FileNotFoundException(Text("无法读取音视频。请检查文件，或运行安装程序修复媒体组件。", "Check the input file or run setup to repair the media tools."));
            var width = kind == "audio" ? 0 : meta.GetProperty("width").GetInt32();
            var height = kind == "audio" ? 0 : meta.GetProperty("height").GetInt32();
            var durationSec = kind == "image" ? 0 : meta.GetProperty("durationSec").GetDouble();
            var hasAudio = kind != "image" && meta.GetProperty("hasAudio").GetBoolean();
            if ((kind == "audio" && !hasAudio) || (kind == "video" && width == 0) || (kind != "image" && durationSec <= 0))
                throw new InvalidDataException(Text("素材不含有效画面、声音或时长。", "Missing media stream or duration."));
            var stamp = Stamp(path);
            var videoCodec = Optional(meta,"videoCodec");
            var audioCodec = Optional(meta,"audioCodec");
            var pixelFormat = Optional(meta,"pixelFormat");
            return new
            {
                path, name = Path.GetFileName(path), mediaUrl = mediaUrl(path) + $"&v={stamp.Size:x}-{stamp.Stamp:x}", kind, durationSec, width, height,
                videoCodec, audioCodec, pixelFormat,
                audioChannels = meta.TryGetProperty("audioChannels", out var ch) ? ch.GetInt32() : 0,
                fps = kind == "video" ? meta.GetProperty("fps").GetDouble() : 0, hasAudio
            };
        }
        finally { _probeSlots.Release(); }
    }

    // Only an explicitly isolated, marked test process may supply a destination without a Windows picker.
    private static string? TestPath(JsonElement args, string ext)
    {
        var name = Optional(args, "testFile");
        if (name == null) return null;
        var data = DatabaseFactory.DataDirectory;
        if (!App.TestRunUsesIsolatedData || !File.Exists(Path.Combine(data, ".ir-studio-isolated-test")) ||
            name != Path.GetFileName(name) || name.IndexOfAny(Path.GetInvalidFileNameChars()) >= 0 ||
            !string.Equals(Path.GetExtension(name), ext, StringComparison.OrdinalIgnoreCase))
            throw new InvalidDataException("Invalid IR Cut test destination.");
        var dir = TestWorkspacePaths.ValidatePath(data, Path.Combine(data, "CutChecks"));
        Directory.CreateDirectory(dir);
        return TestWorkspacePaths.ValidatePath(data, Path.Combine(dir, name));
    }

    private static string? Destination(Window owner, JsonElement args, string ext)
    {
        if (TestPath(args, ext) is { } test)
        {
            if (File.Exists(test)) throw new IOException("Test output already exists.");
            return test;
        }
        var name = Optional(args, "name") ?? "IR Cut";
        name = new string(name.Where(c => !Path.GetInvalidFileNameChars().Contains(c)).Take(120).ToArray()).Trim(' ', '.');
        if (name.EndsWith(ext, StringComparison.OrdinalIgnoreCase)) name = name[..^ext.Length];
        var kind = ext switch { ".ircut" => "IR Cut", ".png" => "PNG 帧序列名称", _ => ext.TrimStart('.').ToUpperInvariant() };
        return owner.Dispatcher.Invoke(() =>
        {
            var dialog = new Microsoft.Win32.SaveFileDialog
            {
                FileName = (name.Length > 0 ? name : "IR Cut") + ext, AddExtension = true, DefaultExt = ext,
                Filter = $"{kind} (*{ext})|*{ext}", OverwritePrompt = true, CheckPathExists = true
            };
            if (dialog.ShowDialog(owner) != true) return null;
            if (!string.Equals(Path.GetExtension(dialog.FileName), ext, StringComparison.OrdinalIgnoreCase))
                throw new InvalidDataException(Text("请输入正确的扩展名 ", "Use the extension ") + ext);
            return Path.GetFullPath(dialog.FileName);
        });
    }

    private static (long Size, long Stamp) Stamp(string path)
    {
        var info = new FileInfo(path);
        return info.Exists ? (info.Length, info.LastWriteTimeUtc.Ticks) : (-1, 0);
    }

    private static void CheckUnchanged(string path, (long Size, long Stamp) expected)
    {
        if (Stamp(path) != expected)
            throw new IOException(Text("文件已被其他程序修改，请另存为新文件。", "The file changed externally. Save as a new file."));
    }

    private static void ValidateProject(string json)
    {
        if (Encoding.UTF8.GetByteCount(json) > ProjectLimit) throw new InvalidDataException("IR Cut project > 64 MiB");
        using var document = JsonDocument.Parse(json);
        if (document.RootElement.ValueKind != JsonValueKind.Object) throw new InvalidDataException("Invalid IR Cut project.");
    }

    private static string Temporary(string destination, string suffix) =>
        Path.Combine(Path.GetDirectoryName(destination)!, ".ir-cut-" + Guid.NewGuid().ToString("N") + suffix);

    private static void RemoveTemp(string path)
    {
        try { File.Delete(path); }
        catch (IOException) { }
        catch (UnauthorizedAccessException) { }
    }

    internal async Task<object?> ProjectAsync(Window owner, string method, JsonElement args,string? chosenProject=null)
    {
        await _fileGate.WaitAsync();
        try
        {
            if (method is "cutRecover" or "cutOpen")
            {
                var recover = method == "cutRecover";
                var target = recover ? Autosave : chosenProject ?? TestPath(args, ".ircut") ?? owner.Dispatcher.Invoke(() =>
                {
                    var dialog = new Microsoft.Win32.OpenFileDialog { Filter = "IR Cut (*.ircut)|*.ircut", CheckFileExists = true };
                    return dialog.ShowDialog(owner) == true ? dialog.FileName : null;
                });
                if (target == null || (recover && !File.Exists(target))) return null;
                if (!string.Equals(Path.GetExtension(target), ".ircut", StringComparison.OrdinalIgnoreCase))
                    throw new InvalidDataException("Expected an .ircut file.");
                var version = Stamp(target);
                if (version.Size > ProjectLimit) throw new InvalidDataException("IR Cut project > 64 MiB");
                var text = await File.ReadAllTextAsync(target);
                ValidateProject(text);
                CheckUnchanged(target, version);
                if (recover) return text;
                _projects[target] = version;
                return new { path = target, json = text };
            }

            var auto = method == "cutAutosave";
            var json = args.GetProperty("json").GetString() ?? "";
            ValidateProject(json);
            var existing = auto ? null : Optional(args, "path");
            var path = auto ? Autosave : !string.IsNullOrEmpty(existing) ? existing : Destination(owner, args, ".ircut");
            if (path == null) return null;
            var before = Stamp(path);
            if (!string.IsNullOrEmpty(existing))
            {
                if (!_projects.TryGetValue(existing, out before)) throw new InvalidOperationException(Text("请使用另存为。", "Use Save As."));
                CheckUnchanged(path, before);
            }
            if (auto) Directory.CreateDirectory(Path.GetDirectoryName(path)!);
            var temp = Temporary(path, ".tmp");
            try
            {
                await File.WriteAllTextAsync(temp, json);
                CheckUnchanged(path, before);
                File.Move(temp, path, before.Size >= 0);
            }
            finally { RemoveTemp(temp); }
            if (auto) return true;
            _projects[path] = Stamp(path);
            return path;
        }
        finally { _fileGate.Release(); }
    }
}
