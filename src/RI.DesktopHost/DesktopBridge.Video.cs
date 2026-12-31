using System.IO;
using System.Text.Json;
using RI.Infrastructure.Imaging;

namespace RI.DesktopHost;

public sealed partial class DesktopBridge
{
    private readonly Lazy<CutService> _cut = new(() => new CutService());
    private readonly VideoStudioService _videoStudio = new();

    private async Task<object?> InvokeVideoAsync(string method, JsonElement args)
    {
        switch (method)
        {
            case "cutLayoutLoad":
            {
                var raw = _settings.Get("CutPanelLayout");
                if (string.IsNullOrEmpty(raw)) return null;
                return JsonSerializer.Deserialize<JsonElement>(raw);
            }
            case "cutLayoutSave":
            {
                var layout = new { bin = args.GetProperty("bin").GetBoolean(), panel = args.GetProperty("panel").GetBoolean(),
                    curve = args.GetProperty("curve").GetBoolean(),
                    left = Math.Clamp(args.GetProperty("left").GetInt32(),206,520),
                    right = Math.Clamp(args.GetProperty("right").GetInt32(),206,520),
                    curveWidth = Math.Clamp(args.GetProperty("curveWidth").GetInt32(),155,360) };
                await Task.Run(() => _settings.Set("CutPanelLayout", JsonSerializer.Serialize(layout)));
                return true;
            }
            case "cutTimelineHeight":
                return await Task.Run(() => _settings.GetInt("CutTimelineHeight", 0));
            case "setCutTimelineHeight":
            {
                var pixels = args.GetProperty("height").GetInt32();
                if (pixels is < 155 or > 8192) throw new ArgumentOutOfRangeException("height");
                await Task.Run(() => _settings.SetInt("CutTimelineHeight", pixels));
                return true;
            }
            case "cutFrameSave":
            case "cutFramePrism":
            {
                var toPrism = method == "cutFramePrism";
                var add = !toPrism && OptionalBool(args, "library", false);
                var output = await _window.Dispatcher.InvokeAsync(() =>
                {
                    var name = Path.GetFileNameWithoutExtension(RequiredString(args, "name"));
                    foreach (var bad in Path.GetInvalidFileNameChars()) name = name.Replace(bad, '_');
                    name = name.Trim().TrimEnd('.');
                    if (name.Length == 0 || name.Length > 112) name = "IR Cut";
                    if (toPrism)
                    {
                        var dir = Path.Combine(RI.Infrastructure.Data.DatabaseFactory.DataDirectory, "CreativeFrames");
                        Directory.CreateDirectory(dir);
                        return Path.Combine(dir, name + "-" + Guid.NewGuid().ToString("N")[..10] + ".png");
                    }
                    var save = new Microsoft.Win32.SaveFileDialog {
                        Filter = "PNG|*.png", AddExtension = true, DefaultExt = ".png", FileName = name + ".png",
                        Title = add ? global::IRSnap.InterfaceLanguage.Text("在已加入 IR 的素材文件夹中保存当前帧", "Save frame in a folder already added to IR") : global::IRSnap.InterfaceLanguage.Text("保存当前帧", "Save current frame")
                    };
                    if (add)
                    {
                        var root = _library.GetFolders().FirstOrDefault(f => f.IsEnabled && Directory.Exists(f.Path));
                        if (root is null) throw new InvalidOperationException(global::IRSnap.InterfaceLanguage.Text("请先在 IR 中添加素材文件夹", "Add a media folder to IR first."));
                        save.InitialDirectory = root.Path;
                    }
                    return save.ShowDialog(_window.CutOwner()) == true ? save.FileName : null;
                });
                if (output is null) return null;
                var path = await Task.Run(() => ImageEditorStorage.WriteNewPng(output, RequiredString(args, "base64")));
                if (toPrism)
                {
                    var asset = LocalPrismAsset(path);
                    await _window.Dispatcher.InvokeAsync(()=>_window.OpenPrismWindow(JsonSerializer.SerializeToElement(new {asset}))).Task.Unwrap();
                    return true;
                }
                var indexed = add && (await Task.Run(() => TryIndexExportedImage(path))).HasValue;
                return new { path, indexed };
            }
            case "cutProxy": return await _cut.Value.ProxyAsync(args, p => MediaUrl(p));
            case "cutProxyCancel": return _cut.Value.CancelProxy(RequiredString(args,"requestId"));
            case "cutProxyStatus": return _cut.Value.ProxyStatus();
            case "cutProxyClear": return _cut.Value.ClearProxies();
            case "cutPickMedia": return CutService.PickMedia(_window.CutOwner());
            case "cutProbe": return await _cut.Value.ProbeAsync(RequiredString(args, "path"), path => MediaUrl(path), _videoStudio);
            case "cutPeaks":
                return await _cut.Value.PeaksAsync(RequiredString(args, "path"),
                    args.TryGetProperty("waveChannels", out var waveChannels) ? waveChannels.GetInt32() : 0);
            case "cutSave":
            case "cutOpen":
            case "cutAutosave":
            case "cutRecover": return await _cut.Value.ProjectAsync(_window.CutOwner(), method, args);
            case "cutBegin":
            case "cutFrame":
            case "cutFinish":
            case "cutCancel": return await _cut.Value.ExportAsync(method == "cutBegin" ? _window.CutOwner() : _window, method, args);
            case "videoStudioStatus": return await _videoStudio.GetStatusAsync();
            case "videoStudioPickMedia": return _videoStudio.PickMedia(_window, p => MediaUrl(p));
            case "videoStudioProbe":
            {
                var path = args.TryGetProperty("assetId", out var aid) && aid.TryGetInt64(out var id)
                    ? (_library.GetImageById(id)?.Path ?? "")
                    : args.GetProperty("path").GetString() ?? "";
                return await _videoStudio.ProbeAsync(path, p => MediaUrl(p));
            }
            case "videoStudioPickSrt": return _videoStudio.PickSrt(_window.CutOwner());
            case "videoStudioSaveSrt": return _videoStudio.SaveSrt(
                _window.CutOwner(),
                args.TryGetProperty("name", out var nEl) ? nEl.GetString() ?? "subtitles.srt" : "subtitles.srt",
                args.TryGetProperty("content", out var cEl) ? cEl.GetString() ?? "" : "");
            case "videoStudioExport": return await _videoStudio.ExportAsync(_window, args);
            case "videoStudioCancelExport": _videoStudio.CancelExport(); return true;
            default: throw UnknownOperation(method);
        }
    }
}
