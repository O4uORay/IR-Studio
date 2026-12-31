using System.IO;
using System.Text.Json;
using RI.Infrastructure.Imaging;

namespace RI.DesktopHost;

public sealed partial class DesktopBridge
{
    private async Task<object?> InvokePrismAsync(string method, JsonElement args)
    {
        switch (method)
        {
            case "prismBundle":return await ExportPrismProject(args);
            case "choosePrismBundle":{
                var picker=new Microsoft.Win32.OpenFileDialog{Filter="IR Prism|*.irprism",CheckFileExists=true};
                if(picker.ShowDialog(_window.ActiveEditorOwner())!=true)return false;
                await LaunchProject(picker.FileName);return true;
            }
            case "imageEditorOpen":
                return await Task.Run(() =>
                {
                    var source = ResolveImageEditorSource(args);
                    var sourceVersion = ImageEditorStorage.ReadSourceVersion(source);
                    var recipe = ImageEditorStorage.Load(source, sourceVersion, out var projectVersion);
                    var chainHeight = _settings.GetInt("PrismChainHeight", 0);
                    return new { url = MediaUrl(source) + "&v=" + sourceVersion, sourceVersion, projectVersion, recipe, chainHeight };
                });
            case "setPrismChainHeight":
            {
                if (!args.TryGetProperty("height", out var height) || !height.TryGetInt32(out var value)
                    || (value != 0 && (value < 114 || value > 320)))
                    throw new ArgumentOutOfRangeException("height");
                await Task.Run(() => _settings.SetInt("PrismChainHeight", value));
                return true;
            }
            case "imageEditorSave":
            {
                var source = ResolveImageEditorSource(args);
                var assetId = Long(args, "assetId");
                var savedVersion = await Task.Run(() => ImageEditorStorage.Save(
                    source,
                    RequiredString(args, "sourceVersion"), RequiredString(args, "projectVersion"), args.GetProperty("recipe")));
                NotifyPrismEvent("projectSaved", new { assetId, filePath = source, projectVersion = savedVersion });
                return savedVersion;
            }
            case "imageEditorExport":
            {
                var source = ResolveImageEditorSource(args);
                var assetId = Long(args, "assetId");
                var sibling = ImageEditorStorage.ResolveSiblingPng(source, RequiredString(args, "fileName"));
                var owner = _window.ActiveEditorOwner();
                var chooseLocation = OptionalBool(args, "chooseLocation", false);
                var destination = chooseLocation
                    ? ImageEditorStorage.PickPngDestination(owner, source, sibling)
                    : sibling;
                if (destination is null) return null;
                var quickCopy = OptionalBool(args, "quickCopy", false) && !chooseLocation;
                var written = await Task.Run(() =>
                {
                    var path = quickCopy ? MediaOutputPath.Available(Path.GetDirectoryName(destination)!,
                        Path.GetFileNameWithoutExtension(destination), ".png") : destination;
                    return ImageEditorStorage.WriteNewPng(path, RequiredString(args, "base64"));
                });
                var indexedId = quickCopy && assetId <= 0 ? null : await Task.Run(() => TryIndexExportedImage(written));
                NotifyPrismEvent("imageExported", new { assetId, exportedPath = written, exportedAssetId = indexedId });
                if (OptionalBool(args, "reportIndex", false)) return new { path = written, indexed = indexedId.HasValue };
                return written;
            }
            case "imageEditorPickLocalFile":
                return PickLocalImageForPrism(_window.ActiveEditorOwner());
            case "imageEditorSession":
                _window.SetImageEditorSession(RequiredBool(args, "open"));
                return true;
            case "imageEditorCloseReply":
                _window.ImageEditorCloseReply(RequiredBool(args, "proceed"));
                return true;
            case "imageEditorPickLut":
                return ImageEditorStorage.PickAndImportLut(_window.ActiveEditorOwner());
            case "imageEditorLoadLut":
                return await Task.Run(() => ImageEditorStorage.LoadCachedLut(RequiredString(args, "lutId")));
            case "imageEditorLoadPresets":
                return await Task.Run(ImageEditorStorage.LoadUserPresets);
            case "imageEditorSavePresets":
            {
                if (!args.TryGetProperty("presets", out var presetsEl)) throw new ArgumentException(global::IRSnap.InterfaceLanguage.Text("缺少预设列表。", "Missing presets."));
                var clonedPresets = presetsEl.Clone();
                return await Task.Run(() => ImageEditorStorage.SaveUserPresets(clonedPresets));
            }
            case "imageEditorExportPreset":
                return ImageEditorStorage.ExportPresetJson(_window.ActiveEditorOwner(), RequiredString(args, "name"), RequiredString(args, "json"));
            case "imageEditorImportPreset":
                return ImageEditorStorage.ImportPresetJson(_window.ActiveEditorOwner());
            default: throw UnknownOperation(method);
        }
    }
}
