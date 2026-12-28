using System.IO;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Windows;
using RI.Infrastructure.Data;

namespace RI.DesktopHost;

internal static class ImageEditorStorage
{
    private const int MaxLegacyProjectBytes = 32768;
    private const int MaxPlainProjectBytes = 2 * 1024 * 1024;
    private const int MaxProjectBytes = MaxPlainProjectBytes + 2 * 1024 * 1024; // Extra room only for one source matte
    private const int MaxPngBytes = 32 * 1024 * 1024;
    private const int MaxLutBytes = 8 * 1024 * 1024; // 8 MiB max .cube LUT
    private const int MaxPresetsFileBytes = 512 * 1024; // 512 KiB user presets store
    private static readonly object ProjectGate = new();
    private static readonly object LutGate = new();
    private static readonly object PresetGate = new();
    private static readonly byte[] PngSignature = [137, 80, 78, 71, 13, 10, 26, 10];
    private static readonly HashSet<string> AllowedEffectTypes = new(StringComparer.Ordinal)
    {
        "colorBasic", "colorWheels", "hsl", "toneCurve", "detail", "lut",
        "blur", "lens", "optics", "diffusion", "gradient", "film", "grain"
    };
    private static readonly HashSet<string> AllowedLayerKinds = new(StringComparer.Ordinal)
    {
        "base", "adjustment", "text", "solid", "image", "mark"
    };

    internal static bool Supports(string extension) =>
        extension.ToLowerInvariant() is ".png" or ".jpg" or ".jpeg" or ".bmp" or ".webp" or ".tif" or ".tiff" or ".ico";

    internal static string ReadSourceVersion(string source)
    {
        using var stream = File.Open(source, FileMode.Open, FileAccess.Read, FileShare.Read);
        if (stream.Length > 64L * 1024 * 1024) throw new IOException(global::IRSnap.InterfaceLanguage.Text("原图文件超过 64 MiB 上限。", "Source exceeds 64 MiB."));
        return Convert.ToHexString(SHA256.HashData(stream));
    }

    internal static JsonElement? Load(string source, string sourceVersion, out string projectVersion)
    {
        projectVersion = "absent";
        var project = ProjectPath(source, create: false);
        if (!File.Exists(project)) return null;

        lock (ProjectGate)
        {
            EnsureLocal(project);
            using var stream = File.OpenRead(project);
            if (stream.Length > MaxProjectBytes) throw new InvalidDataException(global::IRSnap.InterfaceLanguage.Text("图片工程文件超过大小上限。", "Project too large."));
            projectVersion = Convert.ToHexString(SHA256.HashData(stream));
            stream.Position = 0;
            using var json = ReadProject(stream);
            var root = json.RootElement;
            if (root.ValueKind != JsonValueKind.Object ||
                !root.TryGetProperty("version", out var version) || !version.TryGetInt32(out var number) || number is not (1 or 2 or 3))
                throw new InvalidDataException(global::IRSnap.InterfaceLanguage.Text("图片工程格式无效或需要新版 IR Studio。", "Invalid project or newer IR required."));
            if (number == 1 && stream.Length > 4096)
                throw new InvalidDataException(global::IRSnap.InterfaceLanguage.Text("旧版图片工程超过大小限制。", "Legacy project too large."));
            if (number == 2 && stream.Length > MaxLegacyProjectBytes)
                throw new InvalidDataException(global::IRSnap.InterfaceLanguage.Text("V2 图片工程超过大小限制。", "V2 project too large."));
            if (root.GetProperty("sourceVersion").GetString() != sourceVersion)
                throw new InvalidDataException(global::IRSnap.InterfaceLanguage.Text("原图在工程保存后发生变化。请恢复原图后重新打开工程。", "Source changed since save. Restore it and reopen the project."));
            var recipe = root.GetProperty("recipe");
            ValidateRecipe(recipe);
            ValidateGradeAndV3(recipe, number);
            return recipe.Clone();
        }
    }

    internal static void ValidatePortableRecipe(JsonElement recipe){
        ValidateRecipe(recipe);
        ValidateGradeAndV3(recipe,HasV3Fields(recipe)?3:2);
    }
    internal static void StorePortableLut(string id,byte[] bytes){
        ValidateLutId(id);
        if(bytes.Length is 0 or >MaxLutBytes||PortableArchive.Hash(bytes)!=id)throw new InvalidDataException();
        var file=LutPath(id,true);
        lock(LutGate){
            EnsureLocal(file);
            if(!File.Exists(file))WriteFile(file,bytes,false);
        }
    }

    internal static string Save(string source, string sourceVersion, string expectedProject, JsonElement recipe)
    {
        ValidateRecipe(recipe);
        var hasV3 = HasV3Fields(recipe);
        var targetVersion = hasV3 ? 3 : 2;
        ValidateGradeAndV3(recipe, targetVersion);

        using var sourceGuard = File.Open(source, FileMode.Open, FileAccess.Read, FileShare.Read);
        if (sourceGuard.Length > 64L * 1024 * 1024 || Convert.ToHexString(SHA256.HashData(sourceGuard)) != sourceVersion)
            throw new IOException(global::IRSnap.InterfaceLanguage.Text("原图在编辑期间发生变化，无法保存工程。", "Source changed during editing. Project not saved."));

        var bytes = JsonSerializer.SerializeToUtf8Bytes(new { version = targetVersion, sourceVersion, recipe });
        if (bytes.Length > MaxProjectBytes)
            throw new InvalidDataException(global::IRSnap.InterfaceLanguage.Text("图片工程超过 4 MiB 上限，请精简效果链或叠图体积。", "Project exceeds 4 MiB. Reduce effects or overlays."));

        var project = ProjectPath(source, create: true);
        lock (ProjectGate)
        {
            EnsureLocal(project);
            var old = Load(source, sourceVersion, out var currentProject);
            if (currentProject != expectedProject)
                throw new IOException(global::IRSnap.InterfaceLanguage.Text("图片工程已被其他操作修改，请重新打开后再保存。", "Project modified elsewhere. Reopen before saving."));
            if (old.HasValue)
            {
                var oldVersion = ReadExistingVersion(project);
                if (oldVersion < targetVersion)
                {
                    var suffix = $".v{oldVersion}.bak";
                    var backup = project + suffix;
                    EnsureLocal(backup);
                    if (File.Exists(backup)) backup = project + "." + Guid.NewGuid().ToString("N") + suffix;
                    WriteFile(backup, File.ReadAllBytes(project), overwrite: false);
                }
            }
            WriteFile(project, bytes, overwrite: old.HasValue);
        }
        return Convert.ToHexString(SHA256.HashData(bytes));
    }

    internal static object? PickAndImportLut(Window owner)
    {
        var dialog = new Microsoft.Win32.OpenFileDialog
        {
            Title = global::IRSnap.InterfaceLanguage.Text("选择 .cube 1D/3D LUT 调色文件", "Choose a 1D or 3D .cube LUT"),
            Filter = "Cube LUT (*.cube)|*.cube",
            CheckFileExists = true,
            Multiselect = false
        };
        if (dialog.ShowDialog(owner) != true) return null;
        return ImportLutFromPath(dialog.FileName);
    }

    internal static object ImportLutFromPath(string sourcePath)
    {
        if (string.IsNullOrWhiteSpace(sourcePath) || !File.Exists(sourcePath))
            throw new FileNotFoundException(global::IRSnap.InterfaceLanguage.Text("找不到指定的 .cube 文件。", "Missing .cube file."), sourcePath);
        if (!string.Equals(Path.GetExtension(sourcePath), ".cube", StringComparison.OrdinalIgnoreCase))
            throw new InvalidDataException(global::IRSnap.InterfaceLanguage.Text("仅支持标准 Adobe .cube 格式 LUT 文件。", "Use a standard Adobe .cube LUT."));

        EnsureLocal(sourcePath);
        var info = new FileInfo(sourcePath);
        if (info.Length <= 0 || info.Length > MaxLutBytes)
            throw new InvalidDataException(global::IRSnap.InterfaceLanguage.Text("LUT 文件为空或超过 8 MiB 上限。", "LUT empty or over 8 MiB."));

        var bytes = File.ReadAllBytes(sourcePath);
        var text = Encoding.UTF8.GetString(bytes);
        if (!text.Contains("LUT_1D_SIZE", StringComparison.OrdinalIgnoreCase) &&
            !text.Contains("LUT_3D_SIZE", StringComparison.OrdinalIgnoreCase))
            throw new InvalidDataException(global::IRSnap.InterfaceLanguage.Text("文件缺少 LUT_1D_SIZE 或 LUT_3D_SIZE 声明，不是有效的 .cube 文件。", "Missing LUT_1D_SIZE or LUT_3D_SIZE."));

        var lutId = Convert.ToHexString(SHA256.HashData(bytes));
        var name = Path.GetFileNameWithoutExtension(sourcePath);
        var dest = LutPath(lutId, create: true);
        lock (LutGate)
        {
            EnsureLocal(dest);
            if (!File.Exists(dest))
                WriteFile(dest, bytes, overwrite: false);
        }
        return new { lutId, name, text };
    }

    internal static object? LoadCachedLut(string lutId)
    {
        ValidateLutId(lutId);
        var path = LutPath(lutId, create: false);
        lock (LutGate)
        {
            if (!File.Exists(path)) return null;
            EnsureLocal(path);
            var info = new FileInfo(path);
            if (info.Length <= 0 || info.Length > MaxLutBytes) return null;
            return new { lutId, text = File.ReadAllText(path, Encoding.UTF8) };
        }
    }

    internal static JsonElement LoadUserPresets()
    {
        var path = PresetsPath(create: false);
        lock (PresetGate)
        {
            if (!File.Exists(path))
            {
                using var empty = JsonDocument.Parse("[]");
                return empty.RootElement.Clone();
            }
            EnsureLocal(path);
            var info = new FileInfo(path);
            if (info.Length > MaxPresetsFileBytes)
                throw new InvalidDataException(global::IRSnap.InterfaceLanguage.Text("用户预设文件超过大小上限。", "Preset file too large."));
            using var doc = JsonDocument.Parse(File.ReadAllBytes(path));
            if (doc.RootElement.ValueKind != JsonValueKind.Array)
                throw new InvalidDataException(global::IRSnap.InterfaceLanguage.Text("用户预设文件格式无效。", "Invalid preset file."));
            return doc.RootElement.Clone();
        }
    }

    internal static bool SaveUserPresets(JsonElement presets)
    {
        if (presets.ValueKind != JsonValueKind.Array || presets.GetArrayLength() > 200)
            throw new InvalidDataException(global::IRSnap.InterfaceLanguage.Text("用户预设数量无效（最多 200 项）。", "Limit 200 presets."));
        var bytes = JsonSerializer.SerializeToUtf8Bytes(presets);
        if (bytes.Length > MaxPresetsFileBytes)
            throw new InvalidDataException(global::IRSnap.InterfaceLanguage.Text("用户预设总大小超过 512 KiB 上限。", "Presets exceed 512 KiB."));
        var path = PresetsPath(create: true);
        lock (PresetGate)
        {
            EnsureLocal(path);
            WriteFile(path, bytes, overwrite: File.Exists(path));
        }
        return true;
    }

    internal static string? ExportPresetJson(Window owner, string suggestedName, string jsonText)
    {
        if (Encoding.UTF8.GetByteCount(jsonText) > MaxPresetsFileBytes)
            throw new InvalidDataException(global::IRSnap.InterfaceLanguage.Text("预设文件过大。", "Preset too large."));
        var safeName = string.IsNullOrWhiteSpace(suggestedName) ? "ir-look-preset.json" : suggestedName;
        if (!safeName.EndsWith(".json", StringComparison.OrdinalIgnoreCase)) safeName += ".json";
        var dialog = new Microsoft.Win32.SaveFileDialog
        {
            Title = global::IRSnap.InterfaceLanguage.Text("导出调色预设 (.json)", "Export look (.json)"),
            DefaultExt = ".json",
            AddExtension = true,
            Filter = global::IRSnap.InterfaceLanguage.Text("IR 调色预设 (*.json)|*.json", "IR looks (*.json)|*.json"),
            FileName = Path.GetFileName(safeName)
        };
        if (dialog.ShowDialog(owner) != true) return null;
        EnsureLocal(dialog.FileName);
        WriteFile(dialog.FileName, Encoding.UTF8.GetBytes(jsonText), overwrite: File.Exists(dialog.FileName));
        return dialog.FileName;
    }

    internal static string? ImportPresetJson(Window owner)
    {
        var dialog = new Microsoft.Win32.OpenFileDialog
        {
            Title = global::IRSnap.InterfaceLanguage.Text("导入调色预设 (.json)", "Import look (.json)"),
            Filter = global::IRSnap.InterfaceLanguage.Text("IR 调色预设 (*.json)|*.json", "IR looks (*.json)|*.json"),
            CheckFileExists = true,
            Multiselect = false
        };
        if (dialog.ShowDialog(owner) != true) return null;
        EnsureLocal(dialog.FileName);
        var info = new FileInfo(dialog.FileName);
        if (info.Length <= 0 || info.Length > MaxPresetsFileBytes)
            throw new InvalidDataException(global::IRSnap.InterfaceLanguage.Text("预设文件为空或超过 512 KiB 上限。", "Preset empty or over 512 KiB."));
        return File.ReadAllText(dialog.FileName, Encoding.UTF8);
    }

    internal static string ResolveSiblingPng(string source, string name)
    {
        if (string.IsNullOrWhiteSpace(name) || name.Length > 240 || name != name.Trim() ||
            name.IndexOfAny(Path.GetInvalidFileNameChars()) >= 0 ||
            !string.Equals(Path.GetExtension(name), ".png", StringComparison.OrdinalIgnoreCase))
            throw new InvalidDataException(global::IRSnap.InterfaceLanguage.Text("请输入有效的 PNG 文件名，文件名不能包含路径。", "Enter a PNG file name without a path."));
        var stem = name.Split('.')[0].TrimEnd();
        if (stem.Length == 0 || stem.ToUpperInvariant() is "CON" or "PRN" or "AUX" or "NUL" or "CONIN$" or "CONOUT$" ||
            System.Text.RegularExpressions.Regex.IsMatch(stem, "^(COM|LPT)[0-9¹²³]$", System.Text.RegularExpressions.RegexOptions.IgnoreCase))
            throw new InvalidDataException(global::IRSnap.InterfaceLanguage.Text("请输入有效的 PNG 文件名。", "Invalid PNG file name."));
        return Path.Combine(Path.GetDirectoryName(source)!, name);
    }

    internal static string? PickPngDestination(Window owner, string source, string filename)
    {
        var dialog = new Microsoft.Win32.SaveFileDialog
        {
            Title = global::IRSnap.InterfaceLanguage.Text("将编辑后的图片另存为 PNG", "Save as PNG"),
            DefaultExt = ".png",
            AddExtension = true,
            Filter = global::IRSnap.InterfaceLanguage.Text("PNG 图片 (*.png)|*.png", "PNG image (*.png)|*.png"),
            FileName = Path.GetFileName(filename),
            InitialDirectory = Path.GetDirectoryName(source),
            OverwritePrompt = false
        };
        return dialog.ShowDialog(owner) == true ? dialog.FileName : null;
    }

    internal static string WriteNewPng(string destination, string encoded)
    {
        if (!string.Equals(Path.GetExtension(destination), ".png", StringComparison.OrdinalIgnoreCase))
            throw new InvalidDataException(global::IRSnap.InterfaceLanguage.Text("请使用 .png 扩展名另存。", "Use the .png extension."));
        if (File.Exists(destination) || Directory.Exists(destination))
            throw new IOException(global::IRSnap.InterfaceLanguage.Text("该位置已有同名文件，请换一个文件名。", "File already exists. Choose another name."));
        if (encoded.Length > ((MaxPngBytes + 2) / 3) * 4)
            throw new InvalidDataException(global::IRSnap.InterfaceLanguage.Text("导出图片超过 32 MiB 上限。", "Export exceeds 32 MiB."));

        var bytes = Convert.FromBase64String(encoded);
        if (bytes.Length > MaxPngBytes || !bytes.AsSpan().StartsWith(PngSignature))
            throw new InvalidDataException(global::IRSnap.InterfaceLanguage.Text("导出图片无效或超过 32 MiB 上限。", "Invalid export or over 32 MiB."));
        WriteFile(destination, bytes, overwrite: false);
        return destination;
    }

    private static string ProjectPath(string source, bool create)
    {
        var directory = Path.Combine(DatabaseFactory.DataDirectory, "ImageEdits");
        EnsureLocal(directory);
        if (create) Directory.CreateDirectory(directory);
        var key = Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(source.ToUpperInvariant())));
        return Path.Combine(directory, key + ".json");
    }

    internal static string LutPath(string lutId, bool create)
    {
        var directory = Path.Combine(DatabaseFactory.DataDirectory, "ImageEdits", "Luts");
        EnsureLocal(directory);
        if (create) Directory.CreateDirectory(directory);
        return Path.Combine(directory, lutId + ".cube");
    }

    private static string PresetsPath(bool create)
    {
        var directory = Path.Combine(DatabaseFactory.DataDirectory, "ImageEdits");
        EnsureLocal(directory);
        if (create) Directory.CreateDirectory(directory);
        return Path.Combine(directory, "user-presets.json");
    }

    private static void ValidateLutId(string lutId)
    {
        if (string.IsNullOrEmpty(lutId) || lutId.Length != 64 || !lutId.All(c => (c >= '0' && c <= '9') || (c >= 'A' && c <= 'F') || (c >= 'a' && c <= 'f')))
            throw new InvalidDataException(global::IRSnap.InterfaceLanguage.Text("无效的 LUT 标识。", "Invalid LUT ID."));
    }

    private static int ReadExistingVersion(string projectPath)
    {
        try
        {
            using var doc = JsonDocument.Parse(File.ReadAllBytes(projectPath));
            return doc.RootElement.TryGetProperty("version", out var v) && v.TryGetInt32(out var n) ? n : 1;
        }
        catch { return 1; }
    }

    private static bool HasV3Fields(JsonElement recipe)
    {
        if (recipe.TryGetProperty("straighten", out var st) && st.ValueKind == JsonValueKind.Number && Math.Abs(st.GetDouble()) > 1e-4)
            return true;
        if (recipe.TryGetProperty("cropRect", out var cr) && cr.ValueKind == JsonValueKind.Object)
            return true;
        if (recipe.TryGetProperty("effects", out var ef) && ef.ValueKind == JsonValueKind.Array && ef.GetArrayLength() > 0)
            return true;
        if (recipe.TryGetProperty("person", out var matte) && matte.ValueKind == JsonValueKind.Object) return true;
        if (recipe.TryGetProperty("layers", out var ly) && ly.ValueKind == JsonValueKind.Array && ly.GetArrayLength() > 0)
            return true;
        return false;
    }

    private static void EnsureLocal(string path)
    {
        if ((Directory.Exists(path) || File.Exists(path)) &&
            (File.GetAttributes(path) & FileAttributes.ReparsePoint) != 0)
            throw new IOException(global::IRSnap.InterfaceLanguage.Text("图片工程存储路径不能是符号链接。", "Project path cannot be a symbolic link."));
    }

    private static JsonDocument ReadProject(Stream stream)
    {
        try { return JsonDocument.Parse(stream); }
        catch (JsonException ex) { throw new InvalidDataException(global::IRSnap.InterfaceLanguage.Text("图片工程已损坏，请从备份恢复。", "Project damaged. Restore a backup."), ex); }
    }

    private static void ValidateGradeObject(JsonElement grade)
    {
        static InvalidDataException Invalid() => new(global::IRSnap.InterfaceLanguage.Text("调色参数无效或工程已损坏。", "Invalid grade or damaged project."));
        static int ByteValue(JsonElement item)
        {
            if (item.ValueKind != JsonValueKind.Number || !item.TryGetInt32(out int n) || n < 0 || n > 255)
                throw Invalid();
            return n;
        }
        if (grade.ValueKind != JsonValueKind.Object || grade.EnumerateObject().Count() != 2 ||
            !grade.TryGetProperty("levels", out var levels) || !grade.TryGetProperty("curves", out var curves))
            throw Invalid();
        if (levels.ValueKind != JsonValueKind.Array || curves.ValueKind != JsonValueKind.Array ||
            levels.GetArrayLength() != 4 || curves.GetArrayLength() != 4) throw Invalid();
        foreach (var v in levels.EnumerateArray())
        {
            if (v.ValueKind != JsonValueKind.Array || v.GetArrayLength() != 5 ||
                ByteValue(v[0]) >= ByteValue(v[2]) || ByteValue(v[3]) > ByteValue(v[4]) ||
                v[1].ValueKind != JsonValueKind.Number || !v[1].TryGetDouble(out var gamma) ||
                !double.IsFinite(gamma) || gamma < .1 || gamma > 10) throw Invalid();
        }
        foreach (var curve in curves.EnumerateArray())
        {
            if (curve.ValueKind != JsonValueKind.Array || curve.GetArrayLength() is < 2 or > 256) throw Invalid();
            var previous = -1;
            foreach (var point in curve.EnumerateArray())
            {
                if (point.ValueKind != JsonValueKind.Array || point.GetArrayLength() != 2) throw Invalid();
                var x = ByteValue(point[0]);
                _ = ByteValue(point[1]);
                if (x <= previous || (previous == -1 && x != 0)) throw Invalid();
                previous = x;
            }
            if (previous != 255) throw Invalid();
        }
    }

    private static void ValidateGradeAndV3(JsonElement recipe, int version)
    {
        static InvalidDataException Invalid() => new(global::IRSnap.InterfaceLanguage.Text("调色参数无效或工程已损坏。", "Invalid grade or damaged project."));
        if (version == 1)
        {
            if (recipe.TryGetProperty("grade", out _) || recipe.TryGetProperty("effects", out _) ||
                recipe.TryGetProperty("cropRect", out _) || recipe.TryGetProperty("straighten", out _))
                throw Invalid();
            return;
        }

        if (version == 2)
        {
            var allowedV2 = new HashSet<string>(StringComparer.Ordinal)
                { "left", "right", "top", "bottom", "angle", "flipX", "flipY", "brightness", "contrast", "saturation", "grade", "straighten", "effects", "cropRect" };
            foreach (var prop in recipe.EnumerateObject())
                if (!allowedV2.Contains(prop.Name)) throw Invalid();
            if (!recipe.TryGetProperty("grade", out var gradeV2)) throw Invalid();
            ValidateGradeObject(gradeV2);
            return;
        }

        // Version 3: strict validation of grade + straighten + cropRect + effects chain + non-destructive creative layers
        var allowedV3 = new HashSet<string>(StringComparer.Ordinal)
            { "left", "right", "top", "bottom", "angle", "flipX", "flipY", "brightness", "contrast", "saturation", "grade", "straighten", "cropRect", "effects", "layers", "person" };
        foreach (var prop in recipe.EnumerateObject())
            if (!allowedV3.Contains(prop.Name)) throw Invalid();

        if (recipe.TryGetProperty("person", out var matte) && matte.ValueKind != JsonValueKind.Null)
        {
            if (matte.ValueKind != JsonValueKind.Object ||
                !matte.TryGetProperty("maskUrl", out var mask) || mask.ValueKind != JsonValueKind.String ||
                mask.GetString() is not { Length: <= 2000000 } url ||
                !url.StartsWith("data:image/png;base64,iVBORw0KGgo", StringComparison.Ordinal) ||
                !matte.TryGetProperty("enabled", out var active) || active.ValueKind is not (JsonValueKind.True or JsonValueKind.False) ||
                !matte.TryGetProperty("edge", out var edge) || !edge.TryGetDouble(out var bias) || Math.Abs(bias)>60 ||
                !matte.TryGetProperty("softness", out var softness) || !softness.TryGetDouble(out var feather) || feather is <0 or >12)
                throw Invalid();
        }

        if (recipe.TryGetProperty("grade", out var grade) && grade.ValueKind != JsonValueKind.Null)
            ValidateGradeObject(grade);

        if (recipe.TryGetProperty("straighten", out var st) && st.ValueKind != JsonValueKind.Null)
        {
            if (st.ValueKind != JsonValueKind.Number || !st.TryGetDouble(out var deg) || !double.IsFinite(deg) || deg < -45 || deg > 45)
                throw new InvalidDataException(global::IRSnap.InterfaceLanguage.Text("旋转拉直角度超出范围（-45° 至 45°）。", "Straightening limited to ±45°."));
        }

        if (recipe.TryGetProperty("cropRect", out var cr) && cr.ValueKind != JsonValueKind.Null)
        {
            if (cr.ValueKind != JsonValueKind.Object) throw Invalid();
            int ReadNonNeg(string k, int minVal)
            {
                if (!cr.TryGetProperty(k, out var el) || el.ValueKind != JsonValueKind.Number ||
                    !el.TryGetInt32(out var val) || val < minVal || val > 8192)
                    throw new InvalidDataException(global::IRSnap.InterfaceLanguage.Text("精确像素裁剪坐标无效。", "Invalid pixel crop."));
                return val;
            }
            _ = ReadNonNeg("x", 0);
            _ = ReadNonNeg("y", 0);
            _ = ReadNonNeg("width", 1);
            _ = ReadNonNeg("height", 1);
        }

        void ValidateEffectsArray(JsonElement ef)
        {
            if (ef.ValueKind != JsonValueKind.Array || ef.GetArrayLength() > 48)
                throw new InvalidDataException(global::IRSnap.InterfaceLanguage.Text("效果链节点数量超出上限（最多 48 个）。", "Maximum 48 effects."));
            foreach (var node in ef.EnumerateArray())
            {
                if (node.ValueKind != JsonValueKind.Object) throw Invalid();
                if (!node.TryGetProperty("id", out var idEl) || idEl.ValueKind != JsonValueKind.String || string.IsNullOrEmpty(idEl.GetString()) || idEl.GetString()!.Length > 96)
                    throw Invalid();
                if (!node.TryGetProperty("type", out var typeEl) || typeEl.ValueKind != JsonValueKind.String || !AllowedEffectTypes.Contains(typeEl.GetString()!))
                    throw Invalid();
                if (!node.TryGetProperty("name", out var nameEl) || nameEl.ValueKind != JsonValueKind.String || nameEl.GetString()!.Length > 64)
                    throw Invalid();
                if (!node.TryGetProperty("enabled", out var enEl) || enEl.ValueKind is not (JsonValueKind.True or JsonValueKind.False))
                    throw Invalid();
                if (!node.TryGetProperty("strength", out var strEl) || strEl.ValueKind != JsonValueKind.Number ||
                    !strEl.TryGetDouble(out var s) || !double.IsFinite(s) || s < 0 || s > 100)
                    throw Invalid();
                if (!node.TryGetProperty("params", out var paramsEl) || paramsEl.ValueKind != JsonValueKind.Object)
                    throw Invalid();
                if (typeEl.GetString() == "toneCurve")
                {
                    if (!paramsEl.TryGetProperty("grade", out var ng)) throw Invalid();
                    ValidateGradeObject(ng);
                }
                ValidateFiniteNumbers(paramsEl);
            }
        }

        if (recipe.TryGetProperty("effects", out var efMain) && efMain.ValueKind != JsonValueKind.Null)
            ValidateEffectsArray(efMain);

        if (recipe.TryGetProperty("layers", out var lyArr) && lyArr.ValueKind != JsonValueKind.Null)
        {
            if (lyArr.ValueKind != JsonValueKind.Array || lyArr.GetArrayLength() > 32)
                throw new InvalidDataException(global::IRSnap.InterfaceLanguage.Text("图层数量超出上限（最多 32 层）。", "Maximum 32 layers."));
            foreach (var lyr in lyArr.EnumerateArray())
            {
                if (lyr.ValueKind != JsonValueKind.Object) throw Invalid();
                if (!lyr.TryGetProperty("id", out var lid) || lid.ValueKind != JsonValueKind.String || string.IsNullOrEmpty(lid.GetString()) || lid.GetString()!.Length > 96)
                    throw Invalid();
                if (!lyr.TryGetProperty("kind", out var lkind) || lkind.ValueKind != JsonValueKind.String || !AllowedLayerKinds.Contains(lkind.GetString()!))
                    throw Invalid();
                if(lkind.GetString()=="mark"&&(!lyr.TryGetProperty("mark",out var mark)||
                    mark.ValueKind!=JsonValueKind.Object||!mark.TryGetProperty("points",out var points)||
                    points.ValueKind!=JsonValueKind.Array||points.GetArrayLength() is <2 or >4096||
                    !mark.TryGetProperty("type",out var markType)||markType.GetString() is not
                       ("arrow" or "rect" or "ellipse" or "line" or "lens" or "ink" or "highlight" or "mosaic" or "blur" or "number" or "spot")))throw Invalid();
                if (!lyr.TryGetProperty("opacity", out var lop) || lop.ValueKind != JsonValueKind.Number || !lop.TryGetDouble(out var opVal) || !double.IsFinite(opVal) || opVal < 0 || opVal > 100)
                    throw Invalid();
                if (lyr.TryGetProperty("text", out var textStyle) && textStyle.ValueKind == JsonValueKind.Object &&
                    textStyle.TryGetProperty("fontWeight", out var textWeight) &&
                    (textWeight.ValueKind != JsonValueKind.Number || !textWeight.TryGetInt32(out var weightValue) || weightValue is < 1 or > 1000))
                    throw Invalid();
                if (lyr.TryGetProperty("effects", out var lyrEf) && lyrEf.ValueKind != JsonValueKind.Null)
                    ValidateEffectsArray(lyrEf);
                ValidateFiniteNumbers(lyr);
            }
        }
    }

    private static void ValidateFiniteNumbers(JsonElement el)
    {
        switch (el.ValueKind)
        {
            case JsonValueKind.Number:
                if (!el.TryGetDouble(out var d) || !double.IsFinite(d))
                    throw new InvalidDataException(global::IRSnap.InterfaceLanguage.Text("效果链包含非法数值。", "Invalid effect values."));
                break;
            case JsonValueKind.Object:
                foreach (var p in el.EnumerateObject()) ValidateFiniteNumbers(p.Value);
                break;
            case JsonValueKind.Array:
                foreach (var item in el.EnumerateArray()) ValidateFiniteNumbers(item);
                break;
        }
    }

    private static void ValidateRecipe(JsonElement recipe)
    {
        if (recipe.ValueKind != JsonValueKind.Object || recipe.GetRawText().Length > MaxProjectBytes - 1024)
            throw new InvalidDataException(global::IRSnap.InterfaceLanguage.Text("图片工程参数无效。", "Invalid project settings."));

        var matteBudget = recipe.TryGetProperty("person", out var subject) && subject.ValueKind == JsonValueKind.Object
            ? Math.Min(2 * 1024 * 1024, subject.GetRawText().Length + 12) : 0;
        if (recipe.GetRawText().Length - matteBudget > MaxPlainProjectBytes - 1024)
            throw new InvalidDataException(global::IRSnap.InterfaceLanguage.Text("图片工程基础参数超过 2 MiB 上限", "Image project settings exceed 2 MiB."));

        int ReadInt(string key, int min, int max)
        {
            if (!recipe.TryGetProperty(key, out var value) || value.ValueKind != JsonValueKind.Number ||
                !value.TryGetInt32(out var number) || number < min || number > max)
                throw new InvalidDataException(global::IRSnap.InterfaceLanguage.Text("图片工程参数超出范围。", "Project value out of range."));
            return number;
        }

        _ = ReadInt("angle", 0, 3);
        foreach (var flip in new[] { "flipX", "flipY" })
            if (!recipe.TryGetProperty(flip, out var value) ||
                value.ValueKind is not (JsonValueKind.True or JsonValueKind.False))
                throw new InvalidDataException(global::IRSnap.InterfaceLanguage.Text("图片工程翻转参数无效。", "Invalid flip settings."));
        foreach (var tone in new[] { "brightness", "contrast", "saturation" }) _ = ReadInt(tone, -100, 100);
        if (ReadInt("left", 0, 90) + ReadInt("right", 0, 90) > 90 ||
            ReadInt("top", 0, 90) + ReadInt("bottom", 0, 90) > 90)
            throw new InvalidDataException(global::IRSnap.InterfaceLanguage.Text("图片工程裁边范围无效。", "Invalid crop bounds."));
    }

    private static void WriteFile(string path, byte[] bytes, bool overwrite)
    {
        var temporary = path + "." + Guid.NewGuid().ToString("N") + ".tmp";
        try
        {
            using (var stream = new FileStream(temporary, FileMode.CreateNew, FileAccess.Write))
            {
                stream.Write(bytes);
                stream.Flush(flushToDisk: true);
            }
            File.Move(temporary, path, overwrite);
        }
        finally
        {
            if (File.Exists(temporary)) File.Delete(temporary);
        }
    }
}
