using System.Collections.Concurrent;
using System.Diagnostics;
using System.Globalization;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using System.Text.Json;
using System.Windows;
using System.Windows.Interop;
using System.Windows.Media.Imaging;
using Microsoft.Win32;
using RI.Core.Entities;
using RI.Infrastructure.Data;
using RI.Infrastructure.Imaging;
using RI.Infrastructure.Scanning;

namespace RI.DesktopHost;

public sealed partial class DesktopBridge
{
    private const int WmNcLButtonDown = 0x00A1;

    [DllImport("user32.dll")]
    private static extern bool ReleaseCapture();

    [DllImport("user32.dll")]
    private static extern IntPtr SendMessage(IntPtr hWnd, int message, IntPtr wParam, IntPtr lParam);

    [DllImport("user32.dll")]
    private static extern short GetAsyncKeyState(int virtualKey);

    [DllImport("user32.dll")]
    [return: MarshalAs(UnmanagedType.Bool)]
    private static extern bool GetCursorPos(out ScreenPoint point);

    [DllImport("user32.dll")]
    [return: MarshalAs(UnmanagedType.Bool)]
    private static extern bool AllowSetForegroundWindow(int processId);

    [DllImport("shell32.dll", CharSet = CharSet.Unicode)]
    private static extern IntPtr ILCreateFromPathW(string path);

    [DllImport("shell32.dll")]
    private static extern void ILFree(IntPtr pidl);

    [DllImport("shell32.dll")]
    private static extern int SHOpenFolderAndSelectItems(IntPtr pidlFolder, uint count, IntPtr[]? apidl, uint flags);

    [DllImport("shell32.dll", CharSet = CharSet.Unicode)]
    private static extern int SHFileOperationW(ref ShFileOpStruct fileOp);

    private const uint FoDelete = 0x0003;
    private const ushort FofSilent = 0x0004;
    private const ushort FofNoConfirmation = 0x0010;
    private const ushort FofAllowUndo = 0x0040;
    private const ushort FofNoErrorUi = 0x0400;

    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    private struct ShFileOpStruct
    {
        public IntPtr hwnd;
        public uint wFunc;
        public string pFrom;
        public string? pTo;
        public ushort fFlags;
        [MarshalAs(UnmanagedType.Bool)]
        public bool fAnyOperationsAborted;
        public IntPtr hNameMappings;
        public string? lpszProgressTitle;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct ScreenPoint
    {
        public int X;
        public int Y;
    }

    private readonly MainWindow _window;
    private readonly ConcurrentDictionary<string, byte> _recyclingPaths = new(StringComparer.OrdinalIgnoreCase);
    private readonly ConcurrentDictionary<string, byte> _allowedNotebookRefImages = new(StringComparer.OrdinalIgnoreCase);
    private int _notebookRefImagesLoaded;

    internal bool IsRecycling(string path) => _recyclingPaths.ContainsKey(path);

    private readonly LibraryRepository _library = new();
    private readonly StudioRepository _studio = new();
    private readonly WorkspaceRepository _workspace = new();
    private readonly SettingsStore _settings = new();
    private readonly ImageScanner _scanner = new();
    private readonly WicThumbnailService _thumbnails = new();
    internal ThumbnailRequestRegistry ThumbnailRequests { get; } = new();

    internal string? GetThumbnailCacheKey(string path, int size) => _thumbnails.GetCacheKey(path, size);

    internal Dictionary<string, string> GetCachedWebThumbnails(string[] sources, WebThumbnailCache cache)
    {
        var hits = new Dictionary<string, string>(StringComparer.Ordinal);
        foreach (var source in sources)
        {
            if (!LocalMediaRequests.TryGetViewportThumbnail(source, out var path, out var size) || IsRecycling(path)) continue;
            if (_thumbnails.GetCachedWebThumbnail(path, size, cache) is { } fileName)
                hits[source] = fileName;
        }
        return hits;
    }
    internal string? StoreVideoPoster(long assetId, string revision, int size, string encoded, WebThumbnailCache cache)
    {
        if (size is not (640 or 800) || encoded.Length is < 8 or > 1024 * 1024 ||
            !long.TryParse(revision, System.Globalization.NumberStyles.None,
                System.Globalization.CultureInfo.InvariantCulture, out var modified)) return null;
        var item = _library.GetImageById(assetId);
        if (item is null || Kind(item.Extension) != "video" || item.ModifiedAt != modified || IsRecycling(item.Path)) return null;
        byte[] jpeg;
        try { jpeg = Convert.FromBase64String(encoded); }
        catch (FormatException) { return null; }
        return _thumbnails.StoreVideoPoster(item.Path, item.ModifiedAt, item.SizeBytes, jpeg, size, cache);
    }

    private readonly ComfyMetadataParser _metadata = new();
    private readonly ComfyMetadataAnalyzer _comfyAnalyzer = new();
    private int _rescanRunning;
    private readonly object _indexGate = new();
    private readonly object _uiSettingsGate = new();
    private readonly SemaphoreSlim _uiSettingsWriteLock = new(1, 1);
    private readonly List<List<(string Name, JsonElement Value)>> _pendingUiPatches = new();
    private LibraryIndexWatcher? _indexWatcher;
    private NotebookAlarmService? _notebookAlarmService;
    private Action? _notifyLibraryChanged;
    private readonly VideoMediaExportService _videoExport;
    private readonly LyricsFetchService _lyricsFetch;
    private readonly ConcurrentDictionary<Guid, CancellationTokenSource> _lyricsRequests = new();
    private Task<(object Value, string Json)>? _startupSnapshot;
    private Task<Dictionary<string, JsonElement>>? _startupSettings;

    public DesktopBridge(MainWindow window) : this(window, new LyricsFetchService()) { }

    internal DesktopBridge(MainWindow window, LyricsFetchService lyricsFetch)
    {
        _window = window;
        if (window != null) window.Closed += (_, _) => { _cut.Shutdown(); PersonCutout.Shutdown(); Forge.Cancel(); };
        _lyricsFetch = lyricsFetch;
        _videoExport = new VideoMediaExportService(
            _library,
            (filePath, folderId) =>
            {
                lock (_indexGate)
                {
                    var id = IndexFile(DescribeFile(filePath), folderId);
                    Interlocked.Exchange(ref _startupSnapshot, null);
                    return id;
                }
            },
            MediaUrl,
            Dimensions,
            () => _notifyLibraryChanged?.Invoke());
        RestoreLegacyFolderState();
    }

    private void RestoreLegacyFolderState()
    {
        const string migrationKey = "WebViewFolderStateMigrationV1";
        if (_settings.Get(migrationKey) == "complete") return;

        var restored = 0;
        foreach (var folder in _library.GetFolders())
        {
            if (folder.IsEnabled || !Directory.Exists(folder.Path)) continue;
            _library.SetFolderEnabled(folder.Id, true);
            restored++;
        }

        _settings.Set(migrationKey, "complete");
        App.Trace($"素材目录状态迁移：恢复 {restored} 个仍然存在的目录");
    }
    internal Task<(object Value, string Json)>? TakeStartupSnapshot() =>
        Interlocked.Exchange(ref _startupSnapshot, null);

    internal void StartStartupWarmup(JsonSerializerOptions json)
    {
        _startupSnapshot = Task.Run(() =>
        {
            var watch = Stopwatch.StartNew();
            try
            {
                var value = GetSnapshot();
                return (value, JsonSerializer.Serialize(value, json));
            }
            finally { App.Trace($"启动：素材快照预热 {watch.ElapsedMilliseconds} ms"); }
        });
    }

    internal string GetTheme() => Appearance.Effective;

    internal string? GetCachedThumbnail(string path, int size) => _thumbnails.GetCachedThumbnail(path, size);

    internal bool HasRecentThumbnailDecodeFailure(string path, int size) => _thumbnails.HasRecentDecodeFailure(path, size);

    public string? GetThumbnail(string path, int size, bool verify = false, CancellationToken cancellation = default)
    {
        var kind = Kind(Path.GetExtension(path));
        if (kind == "video" && VideoCompatibility.TryCreatePoster(path, size, _thumbnails, cancellation) is { } poster)
            return poster;
        return kind is "video" or "audio"
            ? _thumbnails.GetOrCreateMediaThumbnail(path, size, verify, cancellation)
            : _thumbnails.GetOrCreateThumbnail(path, size, verify, cancellation);
    }

    private readonly PhoneImportService _phoneImport = new(Dimensions);
    private readonly SemaphoreSlim _syncGate = new(1);
    private readonly SemaphoreSlim _videoMetaGate = new(2, 2);
    private IrSyncServer? _sync;

    private async Task<bool> ExportIrSyncApk()
    {
        var dialog = new Microsoft.Win32.SaveFileDialog
        {
            Title = global::IRSnap.InterfaceLanguage.Text("导出 IR Sync 安装包", "Export IR Sync installer"),
            FileName = IrSyncServer.ApkFileName,
            DefaultExt = ".apk",
            Filter = global::IRSnap.InterfaceLanguage.Text("Android 安装包 (*.apk)|*.apk", "Android package (*.apk)|*.apk")
        };
        if (dialog.ShowDialog(_window) != true) return false;
        using var apk = IrSyncServer.OpenApk();
        await using var output = new FileStream(dialog.FileName, FileMode.Create, FileAccess.Write, FileShare.None);
        await apk.CopyToAsync(output);
        return true;
    }

    private async Task<IrSyncConnection> StartIrSync(string sessionId)
    {
        await _syncGate.WaitAsync();
        try
        {
            if (_sync is not null) await _sync.DisposeAsync();
            _sync = null;
            // Keep isolated UI tests on loopback, never on the user's LAN.
            var server = await IrSyncServer.Start(_phoneImport, sessionId,
                App.TestRunUsesIsolatedData ? System.Net.IPAddress.Loopback : null);
            _sync = server;
            return server.Connection;
        }
        finally { _syncGate.Release(); }
    }

    internal async Task<IrSyncStatus?> StopIrSync(string? sessionId)
    {
        await _syncGate.WaitAsync();
        try
        {
            var server = _sync;
            if (server is null || sessionId is not null && server.Id != sessionId) return null;
            _sync = null;
            await server.DisposeAsync();
            return server.Status;
        }
        finally { _syncGate.Release(); }
    }

    internal void StopPhoneImport()
    {
        _phoneImport.CancelWireless();
        _phoneImport.Cancel();
        _ = StopIrSync(null);
    }

    internal readonly ImageForge Forge = new();
    private readonly DedupeSession _dedupe = new();
    private readonly VideoStudioService _videoStudio = new();
    private readonly CutService _cut = new();

    public async Task<object?> InvokeAsync(string method, JsonElement args)
    {
        switch (method)
        {
            case "snapAction": return await SnapAction(args);
            case "snapForge": return JoinSnapForge(args);
            case "snapGetConfig": return await SnapGetConfigAsync();
            case "snapSaveConfig": return await SnapSaveConfigAsync(args);
            case "snapPickFolder": return await SnapPickFolderAsync();
            case "snapRun": return await SnapRunAsync(args);
            case "previewSplash":
            {
                await _window.Dispatcher.InvokeAsync(() =>
                {
                    var preview = new SplashWindow(Appearance, previewOnly: true) { Owner = _window };
                    preview.Show();
                });
                return true;
            }
            case "forgeFiles": return Forge.PickFiles(_window);
            case "forgeInit": return await Forge.Init();
            case "forgeFolder": return Forge.Pick(_window);
            case "forgeOpen": return Forge.Open(args);
            case "forgeProbe": return await Forge.Init(false);
            case "forgeCancel": return Forge.Cancel();
            case "forgeItem": return await Forge.Run(args);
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
            case "localDiagnostics": return await LocalDiagnostics.RequestAsync(args);
            case "cutoutRun":
                return await PersonCutout.RunAsync(RequiredString(args, "path"), RequiredString(args, "requestId"));
            case "cutoutCancel":
                return PersonCutout.Cancel(RequiredString(args, "requestId"));
            case "cutoutImage":
                return MediaUrl(ResolveImageEditorSource(args));
            case "cutoutCopy":
            {
                var payload = RequiredString(args, "base64");
                if (payload.Length > 48 * 1024 * 1024) throw new InvalidDataException(global::IRSnap.InterfaceLanguage.Text("图片过大", "Image too large"));
                var bytes = Convert.FromBase64String(payload);
                var frame = await Task.Run(() => {
                    using var stream = new MemoryStream(bytes, writable: false);
                    var png = new PngBitmapDecoder(stream, BitmapCreateOptions.PreservePixelFormat, BitmapCacheOption.OnLoad);
                    var bmp = png.Frames[0];
                    bmp.Freeze();
                    return bmp;
                });
                await _window.Dispatcher.InvokeAsync(() => {
                    using var source = new MemoryStream(bytes, writable:false);
                    var obj = new System.Windows.DataObject();
                    obj.SetImage(frame);
                    obj.SetData("PNG", source, false);
                    System.Windows.Clipboard.SetDataObject(obj, true);
                });
                return true;
            }
            case "editorShortcutsLoad":
            case "editorShortcutsSave":
            case "editorShortcutsImport":
            case "editorShortcutsExport":
                return await EditorShortcutFiles.InvokeAsync(_window.ActiveEditorOwner(), method, args);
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
            case "creativePickImages":
            case "creativeStoreImage":
            case "creativeClipboardCurrent":
            case "creativeReadClipboard":
            case "creativeWriteClipboard":
            case "creativeReadImage":
            case "creativeSaveClipboardPng":
                return await CreativeResources.InvokeAsync(_window.ActiveEditorOwner(),method,args);
            case "cutProxy": return await _cut.ProxyAsync(args, p => MediaUrl(p));
            case "cutProxyCancel": return _cut.CancelProxy(RequiredString(args,"requestId"));
            case "cutProxyStatus": return _cut.ProxyStatus();
            case "cutProxyClear": return _cut.ClearProxies();
            case "cutPickMedia": return CutService.PickMedia(_window.CutOwner());
            case "cutProbe": return await _cut.ProbeAsync(RequiredString(args, "path"), path => MediaUrl(path), _videoStudio);
            case "cutPeaks":
                return await _cut.PeaksAsync(RequiredString(args, "path"),
                    args.TryGetProperty("waveChannels", out var waveChannels) ? waveChannels.GetInt32() : 0);
            case "cutSave":
            case "cutOpen":
            case "cutAutosave":
            case "cutRecover": return await _cut.ProjectAsync(_window.CutOwner(), method, args);
            case "cutBegin":
            case "cutFrame":
            case "cutFinish":
            case "cutCancel": return await _cut.ExportAsync(method == "cutBegin" ? _window.CutOwner() : _window, method, args);
            case "mediaAvailable": return await Task.Run(()=>VideoStudioService.ResolveTools().Ffprobe!=null);
            case "mediaComponent":
                return await ManageMediaTools(args);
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
            case "dedupeRun": return await _dedupe.Run(args);
            case "dedupeProgress": return _dedupe.Progress();
            case "dedupeCancel": _dedupe.Cancel(); return true;
            case "dedupePrune": return _dedupe.Prune(args);
            case "dedupePage": return _dedupe.Page(args, MediaUrl);
            case "getUiSettings": return await (Interlocked.Exchange(ref _startupSettings, null) ?? Task.Run(ReadUiSettings));
            case "saveUiSettings":
            {
                var cloned = args.Clone();
                if (cloned.ValueKind == JsonValueKind.Object &&
                    (cloned.TryGetProperty("geminiSkinV1", out _) || cloned.TryGetProperty("mellowConfigV1", out _) ||
                    cloned.TryGetProperty("accentThemeV1", out _) || cloned.TryGetProperty("motion", out _)))
                    await QueueAppearance(null, cloned);
                else await SaveUiSettingsAsync(cloned);
                return true;
            }
            case "pickBackgroundMedia": return PickBackgroundMedia();
            case "pickCoverImage": return PickCoverImage();
            case "pickAlarmSound": return PickAlarmSound();
            case "resolveAlarmSound": return await Task.Run(() => ResolveAlarmSound(args));
            case "portableExport": case "portableOpen": case "portableCommit": case "portableCancel":
                return await PortableAsync(method,args);
            case "saveBookImage": return await Task.Run(() => NotebookImages.Save(RequiredString(args,"name"),RequiredString(args,"base64")));
            case "prismBundle":return await ExportPrismProject(args);
            case "choosePrismBundle":{
                var picker=new Microsoft.Win32.OpenFileDialog{Filter="IR Prism|*.irprism",CheckFileExists=true};
                if(picker.ShowDialog(_window.ActiveEditorOwner())!=true)return false;
                await LaunchProject(picker.FileName);return true;
            }
            case "testOpenProject" when App.TestRunUsesIsolatedData:await LaunchProject(RequiredString(args,"path"));return true;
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
                var destination = OptionalBool(args, "chooseLocation", false)
                    ? ImageEditorStorage.PickPngDestination(owner, source, sibling)
                    : sibling;
                if (destination is null) return null;
                var quickCopy = OptionalBool(args, "quickCopy", false) && !OptionalBool(args, "chooseLocation", false);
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
            case "artSession": _window.ArtSession(args.GetProperty("open").GetBoolean());return true;
            case "artCloseAck": _window.ArtCloseAck(args.GetProperty("saved").GetBoolean());return true;
            case "artBrushChoose": return ArtBrushLibrary.Choose(_window);
            case "artBrushList": return await Task.Run(ArtBrushLibrary.List);
            case "artBrushMask": return await Task.Run(()=>ArtBrushLibrary.Mask(RequiredString(args,"key")));
            case "sketchbookLoadPage": return await Task.Run(() => SketchbookStorage.LoadPage(RequiredString(args, "bookId"), RequiredString(args, "pageId")));
            case "sketchbookSavePage":
            {
                var sbBookId = RequiredString(args, "bookId");
                var sbPageId = RequiredString(args, "pageId");
                if (!args.TryGetProperty("payload", out var sbPayload)) throw new ArgumentException(global::IRSnap.InterfaceLanguage.Text("缺少画页数据。", "Missing page data."));
                var clonedPayload = sbPayload.Clone();
                return await Task.Run(() => SketchbookStorage.SavePage(sbBookId, sbPageId, clonedPayload));
            }
            case "sketchbookDeletePage": return await Task.Run(() => SketchbookStorage.DeletePage(RequiredString(args, "bookId"), RequiredString(args, "pageId")));
            case "sketchbookDeleteBook": return await Task.Run(() => SketchbookStorage.DeleteBook(RequiredString(args, "bookId")));
            case "sketchbookExportPng": return SketchbookStorage.ExportPng(_window, String(args, "title") ?? global::IRSnap.InterfaceLanguage.Text("画册", "Sketchbook"), args.TryGetProperty("pageNumber", out var pnEl) && pnEl.TryGetInt32(out var pnVal) ? pnVal : 1, RequiredString(args, "base64"));
            case "pickNotebookRefImages": return PickNotebookRefImages();
            case "resolveNotebookRefImage": return await Task.Run(() => ResolveNotebookRefImage(args));
            case "journalRead": return await Task.Run(() => JournalData.Read(args));
            case "journalWrite": return await Task.Run(() => JournalData.Write(args));
            case "journalClaim": return await Task.Run(() => JournalData.Claim(args));
            case "syncNotebookAlarms": return SyncNotebookAlarms(args);
            case "getSystemFonts":
                return (await FontCatalog.ListAsync()).Select(f => f.Family).ToArray();
            case "editorFontCatalog":
                return await FontCatalog.ListAsync(args.ValueKind == JsonValueKind.Object && OptionalBool(args,"refresh",false));
            case "editorFontPreferences":
                return await Task.Run(() => UpdateFontChoices(args));
            case "saveVideoFrame": return SaveVideoFrame(args);
            case "captureVideoScreenshot":
            {
                var shotAssetId = Long(args, "assetId");
                var shotDataUrl = RequiredString(args, "dataUrl");
                var shotTimeSec = Double(args, "timeSec", 0);
                var shotOutputDir = String(args, "outputDir");
                return await Task.Run(() => _videoExport.SaveScreenshotAsync(shotAssetId, shotDataUrl, shotTimeSec, shotOutputDir,String(args,"externalPath")));
            }
            case "exportVideoGif":
            {
                var exportId = String(args, "exportId") ?? "";
                var gifAssetId = Long(args, "assetId");
                var startSec = Double(args, "startSec", 0);
                var endSec = Double(args, "endSec", 0);
                var outputDir = String(args, "outputDir");
                var maxWidth = (int)Long(args, "maxWidth");
                var fps = (int)Long(args, "fps");
                return await Task.Run(() => _videoExport.ExportGifAsync(exportId, gifAssetId, startSec, endSec, outputDir, maxWidth, fps,String(args,"externalPath")));
            }
            case "cancelVideoGifExport":
                return _videoExport.CancelGifExport(RequiredString(args, "exportId"));
            case "pickGifOutputDirectory":
                return PickExportDirectory(global::IRSnap.InterfaceLanguage.Text("选择导出 GIF 保存目录", "Choose GIF folder"));
            case "pickScreenshotOutputDirectory":
                return PickExportDirectory(global::IRSnap.InterfaceLanguage.Text("选择视频截图保存目录", "Choose frame folder"));
            case "getExportDefaults":
                return new
                {
                    screenshotDir = VideoMediaExportService.DefaultScreenshotsDirectory,
                    gifDir = VideoMediaExportService.DefaultGifDirectory
                };
            case "setTaskbarPlayback":
                _window.UpdateTaskbarPlayback(
                    OptionalBool(args, "hasAudio", false),
                    OptionalBool(args, "playing", false),
                    String(args, "title"));
                return true;
            case "openMediaViewer":
                await _window.OpenMediaViewer(args);
                return true;
            case "closeMediaViewer":
                _window.CloseMediaViewer();
                return true;
            case "openPrismWindow":
                await _window.OpenPrismWindow(args);
                return true;
            case "closePrismWindow":
                _window.ClosePrismWindow();
                return true;
            case "renameWorkspaceNode":
            {
                var nodeId = RequiredPositiveLong(args, "workspaceNodeId");
                var newName = RequiredString(args, "name");
                await Task.Run(() => _workspace.Rename(nodeId, newName));
                return true;
            }
            case "refreshSnapshot": return await Task.Run(RefreshSnapshot);
            case "calibrateGalleryTimes":
                return await Task.Run(() => GalleryAssetTimes.Calibrate(args.GetProperty("ids").EnumerateArray()
                    .Take(256).Select(item => item.GetInt64()).Where(id => id > 0).Distinct().ToArray()));
            case "videoCardMetadata": return await Task.Run(async () =>
            {
                await _videoMetaGate.WaitAsync().ConfigureAwait(false);
                try
                {
                    var item = _library.GetImageById(args.GetProperty("id").GetInt64());
                    return item is not null && Kind(item.Extension) == "video" && !IsRecycling(item.Path)
                        ? VideoCardMetadata.Read(item.Path) : null;
                }
                finally { _videoMetaGate.Release(); }
            });
            case "irSyncExportApk": return await ExportIrSyncApk();
            case "irSyncStart": return await StartIrSync(RequiredString(args, "sessionId"));
            case "irSyncStatus": return _sync is { } sync && sync.Id == RequiredString(args, "sessionId") ? sync.Status : null;
            case "irSyncStop": return await StopIrSync(RequiredString(args, "sessionId"));
            case "phoneSettings": return await Task.Run(_phoneImport.Settings);
            case "phoneWirelessPair": return await Task.Run(() => _phoneImport.PairWireless(
                RequiredString(args, "endpoint"), RequiredString(args, "code")));
            case "phoneWirelessDiscover": return await Task.Run(_phoneImport.DiscoverWireless);
            case "phoneWirelessConnect": return await Task.Run(() => _phoneImport.ConnectWireless(
                OptionalBool(args, "reconnect", false) ? null : RequiredString(args, "endpoint")));
            case "phoneWirelessLink": return await Task.Run(() => _phoneImport.LinkWireless(
                RequiredString(args, "deviceId"), RequiredString(args, "legacyId")));
            case "phoneWirelessCancel": _phoneImport.CancelWireless(); return true;
            case "phoneDevices": return await _phoneImport.Devices(RequiredString(args, "mode"));
            case "phoneScan":
                _phoneImport.StartScan(new PhoneScanOptions(RequiredString(args, "mode"), RequiredString(args, "deviceId"),
                    RequiredString(args, "deviceName"), OptionalBool(args, "downloads", false)));
                return _phoneImport.Current;
            case "phoneImport": _phoneImport.StartImport(StringArray(args, "albums")); return _phoneImport.Current;
            case "phoneAlbumPreview": return await _phoneImport.GetAlbumPreviewsAsync(
                RequiredString(args, "albumPath"),
                (int)Math.Clamp(Long(args, "limit") is > 0 and var lim ? lim : 3, 1, 3));
            case "phonePreviewCancel": _phoneImport.CancelPreviews(); return true;
            case "phoneRemoveAlbum": return await Task.Run(() => _phoneImport.RemoveAlbum(
                RequiredString(args, "key"), OptionalBool(args, "deleteCopies", false)));
            case "phoneProgress": return _phoneImport.Current;
            case "phoneCancel": _phoneImport.Cancel(); return _phoneImport.Current;
            case "phoneChooseAdb":
            {
                var dialog = new Microsoft.Win32.OpenFileDialog { Title = global::IRSnap.InterfaceLanguage.Text("选择本机 adb.exe", "Choose adb.exe"), Filter = global::IRSnap.InterfaceLanguage.Text("Android 调试桥|adb.exe", "Android Debug Bridge|adb.exe") };
                return dialog.ShowDialog(_window) == true ? await Task.Run(() => _phoneImport.SetAdbPath(dialog.FileName)) : null;
            }
            case "phoneResetAdb": return await Task.Run(() => _phoneImport.SetAdbPath(""));
            case "phoneChooseDestination":
            {
                var dialog = new Microsoft.Win32.OpenFolderDialog { Title = global::IRSnap.InterfaceLanguage.Text("选择导入位置（将在该位置新建 Phone）", "Choose import location for Phone") };
                return dialog.ShowDialog(_window) == true ? await Task.Run(() => _phoneImport.SetDestination(dialog.FolderName)) : null;
            }
            case "mediaCacheStatus": return await Task.Run(() => MediaCacheSettings.Inspect(false));
            case "mediaCacheReset": return await Task.Run(MediaCacheSettings.Reset);
            case "mediaCacheClear": return await Task.Run(() => MediaCacheSettings.Inspect(true));
            case "mediaCacheChoose":
            {
                var dialog = new Microsoft.Win32.OpenFolderDialog { Title = global::IRSnap.InterfaceLanguage.Text("选择缓存位置（将在该位置新建 IR-Cache）", "Choose location for IR-Cache") };
                return dialog.ShowDialog(_window) == true ? await Task.Run(() => MediaCacheSettings.Choose(dialog.FolderName)) : null;
            }
            // Discovery is read-only. No generic dispatch, path or SQL parameter.
            case "localCapabilities": return new {
                schema=1, version=typeof(DesktopBridge).Assembly.GetName().Version?.ToString(),
                transport="in-process", externalServer=_window.McpRunning,
                galleryMcp=new {available=true,transport="streamable-http",approval="local",tools=new[]{"ir_status","ir_search","ir_inspect","ir_preview","ir_albums","ir_organize"}},
                queries=new[]{"snapshot","search","mediaInfo","notebook","shelf","phoneStatus","musicOptions"},
                previews=new[]{"authorizedCanvas","sketchLayers","imageEdit","cutFrame"},
                edits=new[]{"annotations","cutBatch"}, maxPage=100, maxPreviewEdge=2048,
                unavailable=new[]{"externalTransfer","automaticRecognition","unattendedFileWrites"}
            };
            case "getSnapshot":
                return TakeStartupSnapshot() is { } pending ? (await pending).Value : await Task.Run(GetSnapshot);
            case "searchAssets": return await Task.Run(() => _library.SearchAssetIds(String(args, "query") ?? ""));
            case "setAssetColor": return await Task.Run(() => _library.SetAssetColor(
                RequiredPositiveLong(args, "assetId"), RequiredString(args, "color")));
            case "getAsset": return await Task.Run(() => GetAsset(RequiredString(args, "path")));
            case "resolveAudioLyrics": return await ResolveAudioLyricsAsync(args);
            case "cancelAudioLyrics": return CancelAudioLyrics(ReadLyricsRequestId(args));
            case "testSnapToPrism" when App.TestRunUsesIsolatedData:{
                var key=IRSnap.Overlay.SyntheticPrismCapture();
                await EditSnap(key);return IRSnap.PrismCapture.Read(key).path;
            }
            case "viewerMetadata":return await Task.Run(()=>ViewerMetadata(RequiredString(args,"path")));
            case "cutFromViewer":{
                var path=RequiredString(args,"path");
                if(!AcceptLocal(path)||ExternalKind(path) is not ("video" or "audio"))throw new ArgumentException();
                var start=args.GetProperty("start").GetDouble();var end=args.GetProperty("end").GetDouble();
                if(!double.IsFinite(start+end)||start<0||end<=start)throw new ArgumentException();
                return await _window.OpenCutWindow(JsonSerializer.SerializeToElement(new{paths=new[]{path},placement="append",range=new{start,end}}));
            }
            case "imageToCut":return await SendImageToCut(args);
            case "viewerImageExport":return await SaveViewedImage(_window.ActiveEditorOwner(),args);
            case "viewerFileAction":{
                var file=RequiredString(args,"path");
                if(!AcceptLocal(file))throw new IOException(global::IRSnap.InterfaceLanguage.Text("文件无法访问","File unavailable"));
                if(RequiredString(args,"action")=="reveal")RevealPath(Path.GetFullPath(file));
                else if(RequiredString(args,"action")=="openWith")Process.Start(new ProcessStartInfo(file){UseShellExecute=true,Verb="openas"});
                else throw new ArgumentException();
                return true;
            }
            case "mediaOpenPolicy":return OpenBehavior(args);
            case "collectViewed":return await CollectViewed(RequiredString(args,"path"));
            case "externalSiblings":
                return await Task.Run(()=>Siblings(RequiredString(args,"path")));
            case "openLocalMedia":
                await ViewLocal(RequiredString(args,"path"));return true;
            case "editLocalMedia":
                await EditLocal([RequiredString(args,"path")],args.TryGetProperty("seconds",out var atTime)?Math.Max(0,atTime.GetDouble()):0,
                    OptionalBool(args,"cut",false),args.TryGetProperty("handoff",out var draft)?draft.Clone():null);return true;
            case "detectVideoSubtitle":
                if(args.TryGetProperty("assetId",out var subtitleId)&&subtitleId.GetInt64()<0 && String(args,"path") is {} localVideo && AcceptLocal(localVideo))
                    return await Task.Run(()=>VideoSubtitleDiscovery.Read(localVideo));
                return await Task.Run(() =>
                {
                    var asset = _library.GetImageById(RequiredPositiveLong(args, "assetId"), availableOnly: true);
                    return asset is not null && Kind(asset.Extension) == "video" && !IsRecycling(asset.Path) && File.Exists(asset.Path)
                        ? VideoSubtitleDiscovery.Read(asset.Path)
                        : null;
                });
            case "getAudioLyrics": return await Task.Run(() => GetAudioLyrics(RequiredPositiveLong(args, "assetId")));
            case "saveAudioLyrics": return await Task.Run(() => SaveAudioLyrics(
                RequiredPositiveLong(args, "assetId"), String(args, "text") ?? ""));
            case "getAudioMetadataBatch": return await Task.Run(() => GetAudioMetadataBatch(args));
            case "resetAudioCover": return await Task.Run(() =>
            {
                var id = RequiredPositiveLong(args, "assetId");
                var previous = _library.GetAudioMetadataOverrides([id]).GetValueOrDefault(id);
                if (previous?.CoverPath is null) return true;
                if (!_library.SetAudioMetadataOverride(id, previous with { CoverPath = null }))
                    throw new InvalidOperationException(global::IRSnap.InterfaceLanguage.Text("封面恢复失败。", "Couldn’t restore cover."));
                Interlocked.Exchange(ref _startupSnapshot, null);
                return true;
            });
            case "updateAudioMetadata": return await Task.Run(() => UpdateAudioMetadata(args));
            case "beginExternalFileDrag": return BeginExternalFileDrag(args.TryGetProperty("ids",out var dragIds)
                ? dragIds.EnumerateArray().Select(i=>i.GetInt64()).Distinct().ToArray() : [RequiredPositiveLong(args,"assetId")]);
            case "openAssetDefault": return OpenAssetDefault(RequiredPositiveLong(args, "assetId"));
            case "openAssetWith": return OpenAssetWith(RequiredPositiveLong(args, "assetId"));
            case "recordView":
            {
                var viewPath = RequiredString(args, "path");
                return new { lastViewedAt = await Task.Run(() => _library.RecordView(viewPath)) };
            }
            case "getComfyAnalysis": return await Task.Run(() => GetComfyAnalysis(RequiredString(args, "path")));
            case "toggleFavorite":
            {
                var favPath = RequiredString(args, "path");
                var favVal = RequiredBool(args, "favorite");
                await Task.Run(() => _library.SetFavorite(favPath, favVal));
                return true;
            }
            case "setTags":
            {
                var tagPath = RequiredString(args, "path");
                var tags = StringArray(args, "tags");
                await Task.Run(() => _studio.SetTags(tagPath, tags));
                return true;
            }
            case "trashAsset":
            {
                var hidePath = RequiredString(args, "path");
                await Task.Run(() => _library.HideImage(hidePath));
                return true;
            }
            case "restoreAsset":
            {
                var restorePath = RequiredString(args, "path");
                await Task.Run(() => _library.UnhideImage(restorePath));
                return true;
            }
            case "deleteAssetFile": return await DeleteAssetFileAsync(RequiredPositiveLong(args, "assetId"), OptionalBool(args, "permanent", false));
            case "checkStableRelease": return await ReleaseChecks.Check();
            case "releaseInfo": return ReleaseIdentity.Read();
            case "openReleasePage": return ReleaseIdentity.Open(RequiredString(args, "page"));
            case "copyText": System.Windows.Clipboard.SetText(String(args,"text") ?? ""); return true;
            case "copyAssetImage": return await CopyAssetImageAsync(RequiredPositiveLong(args, "assetId"));
            case "revealAsset": RevealAsset(RequiredPositiveLong(args,"assetId")); return true;
            case "openRegisteredFolder": OpenRegisteredFolder(RequiredPositiveLong(args,"workspaceNodeId")); return true;
            case "previewPage": return await Task.Run(()=>PreviewPage(args));
            case "discardPreview": if(_selection?.Id==String(args,"id"))_selection=null; return true;
            case "editSelection": return await EditSelection(args);
            case "confirmImport": return await ConfirmImport(args);
            case "cancelFolderImport": return CancelImport(RequiredString(args, "id"));
            case "folderImportStatus": return Volatile.Read(ref _importStatus);
            case "removeLibraryFolder": return await Task.Run(() => RemoveLibraryFolder(RequiredPositiveLong(args,"workspaceNodeId")));
            case "deleteWorkspaceCollection": return await Task.Run(() => DeleteWorkspaceCollection(RequiredPositiveLong(args,"workspaceNodeId")));
            case "rescanLibrary": return await Task.Run(() => { lock (_indexGate) return RescanLibrary(); });
            case "addModelFolder": return await Task.Run(AddModelFolder);
            case "importWorkflow": return ImportWorkflow();
            case "saveSelectedWorkflow":
            {
                var wfPath = RequiredString(args, "path");
                await Task.Run(() => SaveSelectedWorkflow(wfPath));
                return true;
            }
            case "createCollection":
            {
                var colName = RequiredString(args, "name");
                var parentId = NullableLong(args, "parentId");
                var icon = String(args, "icon") ?? "folder";
                var color = String(args, "color") ?? "#a984d8";
                return await Task.Run(() => _workspace.Create(colName, parentId, icon, color));
            }
            case "createPromptGroup":
            {
                var pgName = RequiredString(args, "name");
                var pgParent = NullableLong(args, "parentId");
                return await Task.Run(() => _studio.AddPromptGroup(pgName, pgParent));
            }
            case "pickPromptImage": return PickPromptImage();
            case "savePrompt":
            {
                var clonedPrompt = args.Clone();
                return await Task.Run(() => SavePrompt(clonedPrompt));
            }
            case "deletePrompt":
            {
                var promptId = Long(args, "id");
                await Task.Run(() => _studio.DeletePrompt(promptId));
                return true;
            }
            case "setComfyMembership":
            {
                var cmPath = RequiredString(args, "path");
                var cmIncluded = RequiredBool(args, "included");
                await Task.Run(() => _workspace.SetComfyAssetMembership(cmPath, cmIncluded));
                return true;
            }
            case "backupDatabase": return await Task.Run(BackupDatabase);
            case "setTheme":
            {
                var themeMode = RequiredString(args, "theme");
                if (themeMode is not ("light" or "dark" or "system")) throw new ArgumentException(global::IRSnap.InterfaceLanguage.Text("无效的主题模式", "Invalid appearance mode"));
                await QueueAppearance(themeMode, null);
                return true;
            }
            case "setUiPreferences":
            {
                var clonedPrefs = args.Clone();
                await Task.Run(() => SaveUiPreferences(clonedPrefs));
                return true;
            }
            case "windowMinimize":
                _window.SetWindowFullscreen(false);
                _window.WindowState = WindowState.Minimized;
                return true;
            case "windowMaximize":
                if (_window.WindowPresentation.Fullscreen) return !_window.SetWindowFullscreen(false).Fullscreen;
                _window.WindowState = _window.WindowState == WindowState.Maximized ? WindowState.Normal : WindowState.Maximized;
                return true;
            case "windowClose": _window.Close(); return true;
            case "windowGetState": return _window.WindowPresentation;
            case "setWindowFullscreen": return _window.SetWindowFullscreen(RequiredBool(args, "fullscreen"));
            case "beginWindowResize":
            case "windowResize": return BeginWindowResize(RequiredString(args, "direction"));
            case "startWindowDrag":
            case "windowDrag": return _window.BeginNativeWindowDrag();
            default: throw new InvalidOperationException((global::IRSnap.InterfaceLanguage.English ? $"Unknown operation · {method}" : $"未知操作：{method}"));
        }
    }

    private bool BeginWindowResize(string direction)
    {
        // Only the host maps the eight public directions to Win32 hit-test codes.
        var hitTest = direction switch
        {
            "left" => 10,                        // HTLEFT
            "right" => 11,                       // HTRIGHT
            "top" => 12,                         // HTTOP
            "topLeft" or "top-left" => 13,       // HTTOPLEFT
            "topRight" or "top-right" => 14,     // HTTOPRIGHT
            "bottom" => 15,                      // HTBOTTOM
            "bottomLeft" or "bottom-left" => 16, // HTBOTTOMLEFT
            "bottomRight" or "bottom-right" => 17,// HTBOTTOMRIGHT
            _ => throw new ArgumentException(global::IRSnap.InterfaceLanguage.Text("无效的窗口缩放方向", "Invalid resize direction"), nameof(direction))
        };
        if (_window.WindowState != WindowState.Normal) return false;

        // Native sizing runs a modal message loop. Leave WebMessageReceived first.
        _window.Dispatcher.BeginInvoke(new Action(() =>
        {
            // The button may have been released or the window maximized while queued.
            if (_window.WindowState != WindowState.Normal || (GetAsyncKeyState(0x01) & 0x8000) == 0) return;
            var handle = new WindowInteropHelper(_window).Handle;
            if (handle == IntPtr.Zero || !GetCursorPos(out var point)) return;
            var position = new IntPtr(unchecked((point.Y << 16) | (point.X & 0xffff)));
            ReleaseCapture();
            SendMessage(handle, WmNcLButtonDown, new IntPtr(hitTest), position);
        }));
        return true;
    }

    internal void StartLibraryWatcher(Action notify)
    {
        _notifyLibraryChanged = notify;
        _indexWatcher = new LibraryIndexWatcher(paths =>
        {
            bool changed;
            lock (_indexGate)
            {
                changed = MissingLibraryIndex.Prune(paths);
                if (changed) Interlocked.Exchange(ref _startupSnapshot, null);
                UpdateLibraryWatcherRoots();
            }
            if (changed) notify();
        });
        _ = Task.Run(() =>
        {
            try { UpdateLibraryWatcherRoots(); }
            catch (Exception ex) { App.Trace($"启动文件监控失败：{ex.GetType().Name}"); }
        });
    }

    internal void StopLibraryWatcher() => Interlocked.Exchange(ref _indexWatcher, null)?.Dispose();

    internal void StartNotebookAlarmDaemon(Action<NotebookAlarmItem> onTriggered)
    {
        var previous = Interlocked.Exchange(ref _notebookAlarmService, new NotebookAlarmService(onTriggered));
        previous?.Dispose();
    }

    internal void StopNotebookAlarmDaemon() => Interlocked.Exchange(ref _notebookAlarmService, null)?.Dispose();

    private object SyncNotebookAlarms(JsonElement args)
    {
        var items = NotebookAlarmService.ParseSchedule(args);
        _notebookAlarmService?.UpdateSchedule(items);
        return new { count = items.Count };
    }

    private void UpdateLibraryWatcherRoots() => _indexWatcher?.Update(_library.GetFolders().Select(folder => folder.Path));

    private object RefreshSnapshot()
    {
        lock (_indexGate)
        {
            MissingLibraryIndex.Prune(null);
            Interlocked.Exchange(ref _startupSnapshot, null);
            return GetSnapshot();
        }
    }

    private object GetSnapshot()
    {
        var folders = _library.GetFolders();
        _indexWatcher?.Update(folders.Select(folder => folder.Path));
        var visible = _library.GetImagesByFolders(folders.Where(f => f.IsEnabled).Select(f => f.Id).ToArray());
        var hidden = _library.GetHiddenImages();
        var all = visible.Concat(hidden).ToArray();
        var hiddenPaths = hidden.Select(item => item.Path).ToHashSet(StringComparer.OrdinalIgnoreCase);
        var (aiPaths, taggedIds) = _studio.GetGalleryFlags();
        var phoneFolderIds = PhoneImportStore.ReadFolderIds();
        var imports = PhoneImportStore.ReadIndexedAssets();
        var times = GalleryAssetTimes.Load();
        var audioOverrides = _library.GetAudioMetadataOverrides();
        var albumKeys = new Dictionary<(string Device, string RemoteFolder), string>();
        string AlbumKey(PhoneIndexedAsset import)
        {
            var group = (import.Device, import.RemoteFolder);
            if (!albumKeys.TryGetValue(group, out var key)) albumKeys[group] = key = import.AlbumKey;
            return key;
        }
        var mapped = all.Select(item =>
        {
            var import = imports.GetValueOrDefault(item.Id);
            return MapAsset(item, hiddenPaths.Contains(item.Path), aiPaths.Contains(item.Path),
                times.GetValueOrDefault(item.Id), import is null ? null : AlbumKey(import),
                audioOverrides.GetValueOrDefault(item.Id));
        }).ToArray();
        var indexedPaths = all.Select(item => item.Path).Distinct(StringComparer.OrdinalIgnoreCase)
            .ToDictionary(path => path, path => path, StringComparer.OrdinalIgnoreCase);
        var recentViews = _library.GetLatestViews()
            .Where(view => indexedPaths.ContainsKey(view.Path))
            .Select(view => new { path = indexedPaths[view.Path], lastViewedAt = view.ViewedAt })
            .ToArray();
        var prompts = _studio.GetPrompts().Select(p => new
        {
            p.Id, p.Title, p.Prompt, p.NegativePrompt, p.Note, p.GroupId, p.GroupName, p.ImagePath,
            imageUrl = File.Exists(p.ImagePath) ? MediaUrl(p.ImagePath!, 480) : null,
            visibility = p.Visibility
        }).ToArray();
        var folderPathMap = folders.ToDictionary(f => f.Id, f => Path.GetFullPath(f.Path));
        var workspaceNodes = _workspace.GetNodes();
        var subfolders = BuildSubfolderTree(
            workspaceNodes.Where(node => node.LinkedFolderId is not long id || !phoneFolderIds.Contains(id)).ToArray(),
            folderPathMap, visible);
        var deviceNodes = workspaceNodes.Where(node => node.LinkedFolderId is not null)
            .ToDictionary(node => node.LinkedFolderId!.Value);
        var phoneAlbums = visible.Where(item => imports.ContainsKey(item.Id))
            .GroupBy(item => AlbumKey(imports[item.Id]))
            .Select(group =>
            {
                var representative = group.OrderBy(item => item.FolderId).First();
                var remotePath = imports[representative.Id].RemoteFolder;
                var node = deviceNodes[representative.FolderId];
                var count = group.Count();
                return new
                {
                    id = group.Key, path = "phone:" + group.Key, remotePath,
                    name = remotePath[(remotePath.LastIndexOf('/') + 1)..],
                    workspaceNodeId = node.Id, representative.FolderId, parentPath = (string?)null,
                    directCount = count, totalCount = count
                };
            })
            .OrderBy(album => album.name, StringComparer.OrdinalIgnoreCase)
            .ThenBy(album => album.remotePath, StringComparer.Ordinal)
            .ToArray();
        return new
        {
            assets = mapped,
            phoneFolderIds,
            folders = workspaceNodes.Select(n => new
            {
                n.Id,
                n.Name,
                n.ParentId,
                n.Icon,
                n.Color,
                n.LinkedFolderId,
                n.Count,
                rootPath = n.LinkedFolderId is long fid && folderPathMap.TryGetValue(fid, out var rp) ? rp : null
            }).ToArray(),
            subfolders = subfolders.Concat(phoneAlbums.Cast<object>()).ToArray(),
            promptGroups = _studio.GetPromptGroups(), prompts,
            models = _studio.GetModelAssets().Select(m => new { m.Id,m.Path,m.Name,m.Kind,m.SizeBytes,m.BaseModel,m.TriggerWords,m.Category }).ToArray(),
            workflows = _studio.GetWorkflows().Select(w => new { name = w.Name, json = w.Json }).ToArray(),
            comfyAssetPaths = _workspace.GetComfyAssetPaths().ToArray(),
            recentAssetPaths = recentViews.Take(200).Select(view => view.path).ToArray(),
            recentViews,
            counts = new
            {
                all = visible.Count, image = visible.Count(i => Kind(i.Extension) == "image"), video = visible.Count(i => Kind(i.Extension) == "video"),
                audio = visible.Count(i => Kind(i.Extension) == "audio"), favorite = visible.Count(i => i.Favorite == 1), trash = hidden.Count,
                untagged = visible.Count(i => !taggedIds.Contains(i.Id))
            },
            theme = GetTheme(),
            uiPreferences = new
            {
                leftSidebarWidth = Math.Clamp(_settings.GetInt("UiLeftSidebarWidth", 282), 220, 420),
                rightInspectorWidth = Math.Clamp(_settings.GetInt("UiRightInspectorWidth", 360), 300, 520),
                thumbnailSize = Math.Clamp(_settings.GetInt("UiThumbnailSize", 170), 150, 270)
            }
        };
    }

    private void SaveUiPreferences(JsonElement args)
    {
        if (args.ValueKind != JsonValueKind.Object) return;
        if (args.TryGetProperty("leftSidebarWidth", out var left) && left.TryGetInt32(out var leftValue))
            _settings.SetInt("UiLeftSidebarWidth", Math.Clamp(leftValue, 220, 420));
        if (args.TryGetProperty("rightInspectorWidth", out var right) && right.TryGetInt32(out var rightValue))
            _settings.SetInt("UiRightInspectorWidth", Math.Clamp(rightValue, 300, 520));
        if (args.TryGetProperty("thumbnailSize", out var thumbnail) && thumbnail.TryGetInt32(out var thumbnailValue))
            _settings.SetInt("UiThumbnailSize", Math.Clamp(thumbnailValue, 150, 270));
    }

    private (ImageItem, bool) ResolveGalleryAsset(string path)
    {
        if (_library.FindGalleryAsset(path) is { } hit) return hit;
        // Compatibility for callers using different casing, including Unicode paths.
        var folders = _library.GetFolders();
        var hiddenItems = _library.GetHiddenImages();
        var item = _library.GetImagesByFolders(folders.Select(f => f.Id).ToArray()).Concat(hiddenItems).FirstOrDefault(i => i.Path.Equals(path, StringComparison.OrdinalIgnoreCase))
            ?? throw new FileNotFoundException(global::IRSnap.InterfaceLanguage.Text("索引中找不到该素材", "Asset missing from index"), path);
        return (item, hiddenItems.Any(h => h.Path.Equals(item.Path, StringComparison.OrdinalIgnoreCase)));
    }

    private object GetAsset(string path)
    {
        var (item, hidden) = ResolveGalleryAsset(path);
        var meta = _studio.GetMetadata(path);
        var hasAi = HasAi(meta);
        var time = GalleryAssetTimes.GetOrCalibrate(item.Id, item.Path, item.ModifiedAt, item.SizeBytes);
        var itemKind = Kind(item.Extension);
        var audioMeta = itemKind == "audio" ? ReadEffectiveAudioMetadata(item) : null;
        return new
        {
            item.Id, path = item.Path, name = item.DisplayName ?? item.FileName, extension = item.Extension, item.SizeBytes, item.Width, item.Height,
            item.FolderId, favorite = item.Favorite == 1, hidden, item.Note, kind = itemKind,
            artist = audioMeta?.Artist, album = audioMeta?.Album, audioTitle = audioMeta?.Title, durationSec = audioMeta?.DurationSec,
            thumbUrl = MediaUrl(item.Path, 520, item.ModifiedAt), previewUrl = MediaUrl(item.Path), modifiedAt = item.ModifiedAt, indexedAt = item.IndexedAt, captureSortAt = time?.CaptureSortAt, exifTakenAt = time?.ExifTakenAt, hasAi,
            color = _library.GetAssetColor(item.Id), tags = _studio.GetTags(path), prompt = meta?.Prompt, negativePrompt = meta?.NegativePrompt, workflowJson = meta?.WorkflowJson,
            model = meta?.Model, loras = meta?.Loras, vae = meta?.Vae, sampler = meta?.Sampler, scheduler = meta?.Scheduler,
            denoise = meta?.Denoise, seed = meta?.Seed, steps = meta?.Steps, cfg = meta?.Cfg, aiWidth = meta?.Width, aiHeight = meta?.Height,
            parseStatus = meta?.ParseStatus
        };
    }

    private ComfyWorkflowAnalysisDto GetComfyAnalysis(string path)
    {
        var rawJson = _studio.GetMetadata(path)?.RawJson;
        return ComfyWorkflowAnalysisDto.From(_comfyAnalyzer.Analyze(rawJson));
    }

    private object MapAsset(ImageItem item, bool hidden, bool hasAi, GalleryAssetTime? time, string? phoneAlbumKey,
        AudioMetadataOverride? audioOverride)
    {
        if (time is not null && (time.ModifiedAt != item.ModifiedAt || time.SizeBytes != item.SizeBytes)) time = null;
        var itemKind = Kind(item.Extension);
        var cachedAudio = itemKind == "audio"
            ? MergeAudioMetadata(item.Path, AudioMetadataReader.TryGetCached(item.Path, item.SizeBytes, item.ModifiedAt), audioOverride)
            : null;
        return new
        {
            item.Id, path = item.Path, name = item.DisplayName ?? item.FileName, extension = item.Extension, item.SizeBytes, item.Width, item.Height,
            item.FolderId, favorite = item.Favorite == 1, hidden, item.Note, kind = itemKind, thumbUrl = MediaUrl(item.Path, 420, item.ModifiedAt),
            artist = cachedAudio?.Artist, album = cachedAudio?.Album, audioTitle = cachedAudio?.Title, durationSec = cachedAudio?.DurationSec,
            modifiedAt = item.ModifiedAt, indexedAt = item.IndexedAt, exifTakenAt = time?.ExifTakenAt,
            captureSortAt = time is null ? GalleryAssetTimes.FromFileTicks(item.ModifiedAt) : time.CaptureSortAt,
            timeCalibrated = time is not null, hasAi, phoneAlbumKey
        };
    }

    private object RescanLibrary()
    {
        if (Interlocked.CompareExchange(ref _rescanRunning, 1, 0) != 0)
            throw new InvalidOperationException(global::IRSnap.InterfaceLanguage.Text("重新扫描正在进行中", "Rescan in progress"));

        try
        {
            var added = 0; var updated = 0; var removed = 0; var skipped = 0; var failed = 0;
            var foldersScanned = 0; var foldersFailed = 0;
            var folders = _library.GetFolders();
            var roots = new List<(LibraryFolder Folder, string Path)>();

            foreach (var folder in folders)
            {
                try { roots.Add((folder, Path.TrimEndingDirectorySeparator(Path.GetFullPath(folder.Path)))); }
                catch (Exception ex) when (ex is ArgumentException or NotSupportedException or IOException)
                {
                    if (folder.IsEnabled) { failed++; foldersFailed++; App.Trace($"重新扫描目录失败：{ex.GetType().Name}"); }
                }
            }

            var indexedByPath = new Dictionary<string, ImageItem>(StringComparer.OrdinalIgnoreCase);
            foreach (var folder in folders)
            foreach (var item in _library.GetImagesByFolder(folder.Id))
            {
                try { indexedByPath[Path.GetFullPath(item.Path)] = item; }
                catch (Exception ex) when (ex is ArgumentException or NotSupportedException or IOException)
                {
                    failed++;
                    App.Trace($"重新扫描索引路径无效：{ex.GetType().Name}");
                }
            }

            // Managed Phone roots can contain retained local copies after removing an album.
            // Keep ownership for nested roots but only the import pipeline may add their files.
            var phoneRoots = PhoneImportStore.ReadFolderIds();
            MissingLibraryIndex.Prune(roots.Where(root => phoneRoots.Contains(root.Folder.Id)).Select(root => root.Path).ToArray());
            foreach (var root in roots.Where(candidate => candidate.Folder.IsEnabled && !phoneRoots.Contains(candidate.Folder.Id))
                .OrderByDescending(candidate => candidate.Path.Length))
            {
                var scope=Scope(root.Folder.Id);
                if(scope=="files"){foldersScanned++;continue;}
                if (!_scanner.TryFindImages(root.Path, scope!="direct", out var paths))
                {
                    failed++; foldersFailed++;
                    App.Trace("重新扫描目录失败");
                    continue;
                }

                try
                {
                    var diskFiles = new Dictionary<string, ScannedFile>(StringComparer.OrdinalIgnoreCase);
                    foreach (var path in paths)
                    {
                        var file = DescribeFile(path);
                        if (OwningFolderId(file.Path, roots) == root.Folder.Id) diskFiles[file.Path] = file;
                    }

                    foreach (var file in diskFiles.Values)
                    {
                        if (!indexedByPath.TryGetValue(file.Path, out var indexed))
                        {
                            var id = IndexFile(file, root.Folder.Id);
                            indexedByPath[file.Path] = IndexedItem(id, file, root.Folder.Id);
                            added++;
                        }
                        else if (indexed.SizeBytes != file.SizeBytes || indexed.ModifiedAt != file.ModifiedAt || indexed.FolderId != root.Folder.Id)
                        {
                            var id = IndexFile(file with { Path = indexed.Path }, root.Folder.Id);
                            indexedByPath[file.Path] = IndexedItem(id, file with { Path = indexed.Path }, root.Folder.Id);
                            updated++;
                        }
                        else skipped++;
                    }

                    var missing = indexedByPath
                        .Where(pair => (scope!="direct"||string.Equals(Path.GetDirectoryName(pair.Key),root.Path,StringComparison.OrdinalIgnoreCase)) &&
                            OwningFolderId(pair.Key, roots) == root.Folder.Id && !diskFiles.ContainsKey(pair.Key))
                        .Select(pair => pair.Key)
                        .ToArray();
                    foreach (var path in missing)
                    {
                        _library.DeleteImageByPath(indexedByPath[path].Path);
                        indexedByPath.Remove(path);
                        removed++;
                    }
                    foldersScanned++;
                }
                catch (Exception ex)
                {
                    failed++; foldersFailed++;
                    App.Trace($"重新扫描目录失败：{ex.GetType().Name}");
                }
            }

            return new { added, updated, removed, skipped, failed, foldersScanned, foldersFailed, snapshot = GetSnapshot() };
        }
        finally { Volatile.Write(ref _rescanRunning, 0); }
    }

    private sealed record ScannedFile(string Path, string Name, string Extension, long SizeBytes, long ModifiedAt);

    private static ScannedFile DescribeFile(string path)
    {
        var fullPath = Path.GetFullPath(path);
        var info = new FileInfo(fullPath);
        if (!info.Exists) throw new FileNotFoundException(global::IRSnap.InterfaceLanguage.Text("素材文件不存在", "Missing asset file"), fullPath);
        return new ScannedFile(fullPath, info.Name, info.Extension.ToLowerInvariant(), info.Length, info.LastWriteTimeUtc.Ticks);
    }

    private static ImageItem DescribeImage(ScannedFile file, long folderId)
    {
        var (width, height) = Dimensions(file.Path);
        return new ImageItem { Path = file.Path, FileName = file.Name, Extension = file.Extension, SizeBytes = file.SizeBytes, ModifiedAt = file.ModifiedAt, Width = width, Height = height, FolderId = folderId, IndexedAt = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds() };
    }

    private bool FinishIndex(ScannedFile file, long id)
    {
        var ok = Kind(file.Extension) != "image" || _thumbnails.GetOrCreateThumbnail(file.Path, 420) != null;
        if (file.Extension.Equals(".png", StringComparison.OrdinalIgnoreCase)) _studio.SaveMetadata(_metadata.Parse(file.Path, id));
        return ok;
    }

    private long IndexFile(ScannedFile file, long folderId)
    {
        var id = _library.UpsertImage(DescribeImage(file, folderId));
        FinishIndex(file, id);
        return id;
    }

    private static ImageItem IndexedItem(long id, ScannedFile file, long folderId) => new()
    {
        Id = id, Path = file.Path, FileName = file.Name, Extension = file.Extension,
        SizeBytes = file.SizeBytes, ModifiedAt = file.ModifiedAt, FolderId = folderId,
        IndexedAt = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds(),
    };

    private static long? OwningFolderId(string path, IReadOnlyList<(LibraryFolder Folder, string Path)> roots)
    {
        long? owner = null; var longest = -1;
        foreach (var root in roots)
        {
            var prefix = Path.EndsInDirectorySeparator(root.Path) ? root.Path : root.Path + Path.DirectorySeparatorChar;
            if (path.StartsWith(prefix, StringComparison.OrdinalIgnoreCase) && root.Path.Length > longest)
            {
                owner = root.Folder.Id;
                longest = root.Path.Length;
            }
        }
        return owner;
    }

    private object RemoveLibraryFolder(long workspaceNodeId)
    {
        if (Interlocked.CompareExchange(ref _rescanRunning, 1, 0) != 0)
            throw new InvalidOperationException(global::IRSnap.InterfaceLanguage.Text("请等待扫描或导入结束", "Wait for scanning or import to finish"));
        try { return RemoveRegisteredFolder(workspaceNodeId); }
        finally { Volatile.Write(ref _rescanRunning, 0); }
    }

    private object RemoveRegisteredFolder(long workspaceNodeId)
    {
        if (workspaceNodeId <= 0) throw new ArgumentException(global::IRSnap.InterfaceLanguage.Text("缺少有效的素材文件夹节点 ID", "Missing valid folder ID"));
        var node = _workspace.GetNodes().SingleOrDefault(candidate => candidate.Id == workspaceNodeId)
            ?? throw new InvalidOperationException(global::IRSnap.InterfaceLanguage.Text("找不到要移除的素材文件夹节点", "Folder not found"));
        if (node.LinkedFolderId is not long folderId) throw new InvalidOperationException(global::IRSnap.InterfaceLanguage.Text("只能移除已登记的素材根目录", "Choose a registered root folder"));
        if (!_library.GetFolders().Any(folder => folder.Id == folderId)) throw new InvalidOperationException(global::IRSnap.InterfaceLanguage.Text("素材文件夹登记已不存在", "Folder no longer registered"));

        _library.RemoveFolder(folderId);
        return GetSnapshot();
    }

    private object DeleteWorkspaceCollection(long workspaceNodeId)
    {
        if (workspaceNodeId <= 0) throw new ArgumentException(global::IRSnap.InterfaceLanguage.Text("缺少有效的集合节点 ID", "Missing collection ID"));
        var nodes = _workspace.GetNodes();
        var node = nodes.SingleOrDefault(candidate => candidate.Id == workspaceNodeId)
            ?? throw new InvalidOperationException(global::IRSnap.InterfaceLanguage.Text("找不到要删除的集合节点", "Collection missing"));
        if (node.LinkedFolderId is not null) throw new InvalidOperationException(global::IRSnap.InterfaceLanguage.Text("只能删除虚拟集合", "Only virtual collections can be deleted"));
        if (nodes.Any(candidate => candidate.ParentId == workspaceNodeId))
            throw new InvalidOperationException(global::IRSnap.InterfaceLanguage.Text("此集合仍包含子项，请先移除或移动子项后再删除。", "Move or remove children first."));

        if (!_workspace.DeleteCollection(workspaceNodeId))
            throw new InvalidOperationException(global::IRSnap.InterfaceLanguage.Text("集合状态已变化，请刷新后重试", "Collection changed. Refresh and retry."));
        return GetSnapshot();
    }

    private object AddModelFolder()
    {
        using var dialog = new System.Windows.Forms.FolderBrowserDialog { Description = global::IRSnap.InterfaceLanguage.Text("选择 ComfyUI 模型目录", "Choose ComfyUI model folder"), UseDescriptionForTitle = true, ShowNewFolderButton = false };
        if (dialog.ShowDialog() != System.Windows.Forms.DialogResult.OK) return new { count = 0 };
        return new { count = _studio.ScanModelDirectory(dialog.SelectedPath) };
    }

    private object ImportWorkflow()
    {
        var dialog = new Microsoft.Win32.OpenFileDialog { Title = global::IRSnap.InterfaceLanguage.Text("导入 ComfyUI 工作流", "Import ComfyUI workflow"), Filter = global::IRSnap.InterfaceLanguage.Text("工作流 JSON|*.json|所有文件|*.*", "Workflow JSON|*.json|All files|*.*"), Multiselect = false };
        if (dialog.ShowDialog(_window) != true) return false;
        var json = File.ReadAllText(dialog.FileName); using var _ = JsonDocument.Parse(json);
        _studio.SaveWorkflow(Path.GetFileNameWithoutExtension(dialog.FileName), json, true); return true;
    }

    private void SaveSelectedWorkflow(string path)
    {
        var meta = _studio.GetMetadata(path); if (string.IsNullOrWhiteSpace(meta?.WorkflowJson)) throw new InvalidOperationException(global::IRSnap.InterfaceLanguage.Text("这项素材没有可保存的工作流", "No workflow available"));
        _studio.SaveWorkflow(Path.GetFileNameWithoutExtension(path), meta.WorkflowJson, true);
    }

    private long SavePrompt(JsonElement args)
    {
        return _studio.SavePrompt(new PromptRecord
        {
            Id = Long(args,"id"), Title = RequiredString(args,"title"), Prompt = String(args,"prompt") ?? "", NegativePrompt = String(args,"negativePrompt") ?? "",
            GroupId = NullableLong(args,"groupId"), ImagePath = String(args,"imagePath"), Visibility = String(args,"visibility") ?? "private", Note = ""
        });
    }

    private const string UiSettingsKey = "CanvasUiSettingsV1";
    private const string BackgroundImages = "*.png;*.jpg;*.jpeg;*.webp;*.gif;*.bmp";
    private const string BackgroundVideos = "*.mp4;*.webm;*.mov";

    // Viewer sessions never consume the full gallery layout or notebook.
    internal Task<Dictionary<string, JsonElement>> ReadViewerSettingsAsync() => Task.Run(() =>
    {
        var fields = ReadUiSettings();
        var result = new Dictionary<string, JsonElement>();
        foreach (var key in new[] { "hotkeysV1", "accentThemeV1", "geminiSkinV1", "mellowConfigV1", "addFlowV1", "mediaPlayer", "videoPlayback", "viewerPreferences" })
            if (fields.TryGetValue(key, out var field)) result[key] = field;
        return result;
    });

    internal sealed record StartupSettings(string? Mode, string? Skin, Task<Dictionary<string, JsonElement>> Fields, SplashSettings? Splash = null)
    {
        internal ThemePreference Appearance { get; } = new(Mode, Skin, Splash);
    }

    internal static Task<StartupSettings> PreloadUiSettings(Task databaseReady) =>
        Task.Run(async () =>
        {
            await databaseReady.ConfigureAwait(false);
            var store = new SettingsStore();
            var mode = store.Get("ThemeModeV2");
            try
            {
                var fields = ReadUiSettings(store);
                var skin = fields.TryGetValue("geminiSkinV1", out var value) ? ThemePreference.SkinId(value) : null;
                fields.TryGetValue("motion", out var motion);
                fields.TryGetValue("mellowConfigV1", out var mellow);
                return new StartupSettings(mode, skin, Task.FromResult(fields), new SplashSettings().Apply(value, motion, mellow));
            }
            catch (InvalidOperationException ex)
            {
                App.Trace("外观设置损坏，保留原数据");
                return new StartupSettings(mode, null, Task.FromException<Dictionary<string, JsonElement>>(ex));
            }
        });

    private Dictionary<string, JsonElement> ReadUiSettings() => ReadUiSettings(_settings);

    private static Dictionary<string, JsonElement> ReadUiSettings(SettingsStore settings)
    {
        var json = settings.Get(UiSettingsKey);
        if (json is null) return new(StringComparer.Ordinal);
        try
        {
            return JsonSerializer.Deserialize<Dictionary<string, JsonElement>>(json)
                ?? throw new JsonException("Expected a settings object.");
        }
        catch (JsonException ex)
        {
            throw new InvalidOperationException(global::IRSnap.InterfaceLanguage.Text("界面设置 JSON 已损坏，原始设置已保留。", "UI settings damaged. Original data kept."), ex);
        }
    }

    private async Task SaveUiSettingsAsync(JsonElement patch)
    {
        if (patch.ValueKind != JsonValueKind.Object) throw new ArgumentException(global::IRSnap.InterfaceLanguage.Text("界面设置必须是对象。", "Expected a settings object."));
        var validated = new List<(string Name, JsonElement Value)>();
        foreach (var section in patch.EnumerateObject())
        {
            if (section.Name is not ("background" or "layout" or "folders" or "privacy" or "cardSizes" or "sidebar" or "typography" or "audioCovers" or "mediaDims" or "motion" or "bentoLayoutsV2" or "focalPoints" or "assetNotes" or "imageCharactersV1" or "cardFitModes" or "phoneAlbumOrderV1" or "categoryAlbumsV1" or "mediaCategoryTreeV1" or "mediaPlayer" or "videoPlayback" or "viewerPreferences" or "cardDisplay" or "notebookV1" or "bookshelfV1" or "bookPositionsV1" or "bookSoundV1" or "bookInkV1" or "hotkeysV1" or "accentThemeV1" or "geminiSkinV1" or "mellowConfigV1" or "addFlowV1")
                || section.Value.ValueKind != JsonValueKind.Object)
                throw new ArgumentException(global::IRSnap.InterfaceLanguage.Text("未知或无效的界面设置分组。", "Unknown or invalid settings section."));
            validated.Add((section.Name, section.Value.Clone()));
        }

        await Task.Run(async () =>
        {
            lock (_uiSettingsGate)
            {
                _pendingUiPatches.Add(validated);
            }

            // Coalescing single-flight disk flush: concurrent patches drain together into one SQLite write
            await _uiSettingsWriteLock.WaitAsync().ConfigureAwait(false);
            try
            {
                List<List<(string Name, JsonElement Value)>> batch;
                lock (_uiSettingsGate)
                {
                    if (_pendingUiPatches.Count == 0) return;
                    batch = new List<List<(string Name, JsonElement Value)>>(_pendingUiPatches);
                    _pendingUiPatches.Clear();
                }

                var settings = ReadUiSettings();
                var changed = false;
                foreach (var item in batch)
                {
                    foreach (var (name, value) in item)
                    {
                        settings.TryGetValue(name, out var original);
                        // These groups contain preferences, so retain properties older or newer builds own.
                        if (name is "layout" or "folders" or "background" or "privacy" or "sidebar" or "typography" or "motion" or "mediaPlayer" or "videoPlayback" or "viewerPreferences" or "cardDisplay"
                            && settings.TryGetValue(name, out var previous) && previous.ValueKind == JsonValueKind.Object)
                        {
                            var fields = new Dictionary<string, JsonElement>(StringComparer.Ordinal);
                            foreach (var field in previous.EnumerateObject()) fields[field.Name] = field.Value;
                            foreach (var field in value.EnumerateObject()) fields[field.Name] = field.Value;
                            settings[name] = JsonSerializer.SerializeToElement(fields);
                        }
                        else
                        {
                            settings[name] = value;
                            if (name == "notebookV1")
                            {
                                RegisterNotebookRefImagesFromElement(value);
                            }
                        }
                        changed |= original.ValueKind == JsonValueKind.Undefined || !JsonElement.DeepEquals(original, settings[name]);
                    }
                }
                if (changed) _settings.Set(UiSettingsKey, JsonSerializer.Serialize(settings));
            }
            finally
            {
                _uiSettingsWriteLock.Release();
            }
        }).ConfigureAwait(false);
    }

    private object? PickBackgroundMedia()
    {
        var dialog = new Microsoft.Win32.OpenFileDialog
        {
            Title = global::IRSnap.InterfaceLanguage.Text("选择背景图片或视频", "Choose background image or video"),
            Filter = (global::IRSnap.InterfaceLanguage.English ? $"Images and videos|{BackgroundImages};{BackgroundVideos}|Images|{BackgroundImages}|Videos|{BackgroundVideos}" : $"图片与视频|{BackgroundImages};{BackgroundVideos}|图片|{BackgroundImages}|视频|{BackgroundVideos}"),
            CheckFileExists = true,
            Multiselect = false
        };
        if (dialog.ShowDialog(_window) != true) return null;
        return DescribeBackgroundMedia(dialog.FileName);
    }

    private static object DescribeBackgroundMedia(string path)
    {
        var ext = Path.GetExtension(path).ToLowerInvariant();
        var mediaType = ext switch
        {
            ".png" or ".jpg" or ".jpeg" or ".webp" or ".gif" or ".bmp" => "image",
            ".mp4" or ".webm" or ".mov" => "video",
            _ => throw new ArgumentException(global::IRSnap.InterfaceLanguage.Text("不支持此背景媒体格式。", "Unsupported background media."))
        };
        return new { path, name = Path.GetFileName(path), url = MediaUrl(path), mediaType };
    }

    private object? PickPromptImage()
    {
        var dialog = new Microsoft.Win32.OpenFileDialog { Title = global::IRSnap.InterfaceLanguage.Text("选择提示词参考图片", "Choose prompt reference"), Filter = global::IRSnap.InterfaceLanguage.Text("图片|*.png;*.jpg;*.jpeg;*.webp;*.gif;*.bmp|所有文件|*.*", "Images|*.png;*.jpg;*.jpeg;*.webp;*.gif;*.bmp|All files|*.*"), Multiselect = false };
        if (dialog.ShowDialog(_window) != true) return null;
        return new { path = dialog.FileName, url = MediaUrl(dialog.FileName, 640) };
    }

    private object? PickCoverImage()
    {
        var dialog = new Microsoft.Win32.OpenFileDialog
        {
            Title = global::IRSnap.InterfaceLanguage.Text("选择音频封面图片", "Choose cover image"),
            Filter = (global::IRSnap.InterfaceLanguage.English ? $"Images|{BackgroundImages}|All files|*.*" : $"图片|{BackgroundImages}|所有文件|*.*"),
            CheckFileExists = true,
            Multiselect = false
        };
        if (dialog.ShowDialog(_window) != true) return null;
        return new { path = dialog.FileName, name = Path.GetFileName(dialog.FileName), url = MediaUrl(dialog.FileName) };
    }

    private static bool IsAllowedAlarmSoundExtension(string ext) =>
        ext.Equals(".mp3", StringComparison.OrdinalIgnoreCase)
        || ext.Equals(".wav", StringComparison.OrdinalIgnoreCase)
        || ext.Equals(".flac", StringComparison.OrdinalIgnoreCase)
        || ext.Equals(".ogg", StringComparison.OrdinalIgnoreCase);

    private object? PickAlarmSound()
    {
        var dialog = new Microsoft.Win32.OpenFileDialog
        {
            Title = global::IRSnap.InterfaceLanguage.Text("选择自定义闹钟提示音", "Choose alarm sound"),
            Filter = global::IRSnap.InterfaceLanguage.Text("音频文件|*.mp3;*.wav;*.flac;*.ogg", "Audio|*.mp3;*.wav;*.flac;*.ogg"),
            CheckFileExists = true,
            Multiselect = false
        };
        if (dialog.ShowDialog(_window) != true) return null;
        var fullPath = Path.GetFullPath(dialog.FileName);
        var ext = Path.GetExtension(fullPath);
        if (!IsAllowedAlarmSoundExtension(ext))
            throw new ArgumentException(global::IRSnap.InterfaceLanguage.Text("仅支持 MP3 / WAV / FLAC / OGG 格式的本地音频文件。", "Use local MP3, WAV, FLAC or OGG files."));
        return new { path = fullPath, name = Path.GetFileName(fullPath), url = MediaUrl(fullPath) };
    }

    private static object ResolveAlarmSound(JsonElement args)
    {
        var rawPath = String(args, "path");
        if (string.IsNullOrWhiteSpace(rawPath))
            return new { valid = false };
        try
        {
            var fullPath = Path.GetFullPath(rawPath.Trim());
            var ext = Path.GetExtension(fullPath);
            if (!IsAllowedAlarmSoundExtension(ext) || !File.Exists(fullPath))
                return new { valid = false };
            return new { valid = true, path = fullPath, name = Path.GetFileName(fullPath), url = MediaUrl(fullPath) };
        }
        catch
        {
            return new { valid = false };
        }
    }

    private const string NotebookRefImagesFilter = "*.png;*.jpg;*.jpeg;*.webp;*.gif;*.bmp;*.avif";

    private static bool IsAllowedNotebookRefImageExtension(string ext) =>
        ext.Equals(".png", StringComparison.OrdinalIgnoreCase)
        || ext.Equals(".jpg", StringComparison.OrdinalIgnoreCase)
        || ext.Equals(".jpeg", StringComparison.OrdinalIgnoreCase)
        || ext.Equals(".webp", StringComparison.OrdinalIgnoreCase)
        || ext.Equals(".gif", StringComparison.OrdinalIgnoreCase)
        || ext.Equals(".bmp", StringComparison.OrdinalIgnoreCase)
        || ext.Equals(".avif", StringComparison.OrdinalIgnoreCase);

    private static bool TryNormalizeSafeExternalImagePath(string? rawPath, out string fullPath)
    {
        fullPath = "";
        if (string.IsNullOrWhiteSpace(rawPath)) return false;
        var trimmed = rawPath.Trim();
        if (trimmed.Contains('\0')) return false;
        foreach (var segment in trimmed.Split(['/', '\\'], StringSplitOptions.RemoveEmptyEntries))
        {
            if (segment == "..") return false;
        }
        if (!Path.IsPathRooted(trimmed)) return false;
        try
        {
            var resolved = Path.GetFullPath(trimmed);
            if (!IsAllowedNotebookRefImageExtension(Path.GetExtension(resolved))) return false;
            fullPath = resolved;
            return true;
        }
        catch
        {
            return false;
        }
    }

    private void RegisterNotebookRefImagesFromElement(JsonElement notebookSection)
    {
        if (notebookSection.ValueKind != JsonValueKind.Object) return;
        if (!notebookSection.TryGetProperty("notes", out var notesEl) || notesEl.ValueKind != JsonValueKind.Array) return;
        foreach (var note in notesEl.EnumerateArray())
        {
            if (note.ValueKind != JsonValueKind.Object) continue;
            if (!note.TryGetProperty("images", out var imagesEl) || imagesEl.ValueKind != JsonValueKind.Array) continue;
            foreach (var img in imagesEl.EnumerateArray())
            {
                if (img.ValueKind != JsonValueKind.Object) continue;
                var isExternal = img.TryGetProperty("external", out var extEl) && extEl.ValueKind == JsonValueKind.True;
                var hasAssetId = img.TryGetProperty("assetId", out var idEl) && idEl.TryGetInt64(out var aid) && aid > 0;
                if (!isExternal && hasAssetId) continue;
                if (img.TryGetProperty("path", out var pathEl) && pathEl.ValueKind == JsonValueKind.String
                    && TryNormalizeSafeExternalImagePath(pathEl.GetString(), out var normalized))
                {
                    _allowedNotebookRefImages[normalized] = 1;
                }
            }
        }
    }

    private void EnsureNotebookRefImagesLoaded()
    {
        if (Interlocked.CompareExchange(ref _notebookRefImagesLoaded, 1, 0) != 0) return;
        try
        {
            var settings = ReadUiSettings();
            if (settings.TryGetValue("notebookV1", out var notebookSection))
            {
                RegisterNotebookRefImagesFromElement(notebookSection);
            }
        }
        catch
        {
            // Keep startup resilient if settings have not been created yet.
        }
    }

    internal bool IsAllowedNotebookRefImage(string rawPath)
    {
        EnsureNotebookRefImagesLoaded();
        if (!TryNormalizeSafeExternalImagePath(rawPath, out var normalized)) return false;
        return _allowedNotebookRefImages.ContainsKey(normalized) && File.Exists(normalized);
    }

    private static string NotebookRefMediaUrl(string fullPath, int? thumb = null)
    {
        var baseUrl = MediaUrl(fullPath, thumb);
        return $"{baseUrl}&nbref=1";
    }

    private object[] PickNotebookRefImages()
    {
        var dialog = new Microsoft.Win32.OpenFileDialog
        {
            Title = global::IRSnap.InterfaceLanguage.Text("从电脑选择笔记本参考图片（不会导入主图库）", "Choose local references without importing"),
            Filter = (global::IRSnap.InterfaceLanguage.English ? $"Images|{NotebookRefImagesFilter}" : $"图片文件|{NotebookRefImagesFilter}"),
            CheckFileExists = true,
            Multiselect = true
        };
        if (dialog.ShowDialog(_window) != true || dialog.FileNames.Length == 0)
            return Array.Empty<object>();

        var picked = new List<object>(dialog.FileNames.Length);
        foreach (var raw in dialog.FileNames)
        {
            if (!TryNormalizeSafeExternalImagePath(raw, out var fullPath) || !File.Exists(fullPath)) continue;
            _allowedNotebookRefImages[fullPath] = 1;
            picked.Add(new
            {
                path = fullPath,
                name = Path.GetFileName(fullPath),
                url = NotebookRefMediaUrl(fullPath),
                thumbUrl = NotebookRefMediaUrl(fullPath, 420)
            });
        }
        return picked.ToArray();
    }

    private object ResolveNotebookRefImage(JsonElement args)
    {
        EnsureNotebookRefImagesLoaded();
        var rawPath = String(args, "path");
        if (!TryNormalizeSafeExternalImagePath(rawPath, out var fullPath))
            return new { valid = false };
        if (!_allowedNotebookRefImages.ContainsKey(fullPath) || !File.Exists(fullPath))
            return new { valid = false };
        return new
        {
            valid = true,
            path = fullPath,
            name = Path.GetFileName(fullPath),
            url = NotebookRefMediaUrl(fullPath),
            thumbUrl = NotebookRefMediaUrl(fullPath, 420)
        };
    }

    private readonly object _fontChoicesGate = new();
    private sealed record FontChoices(string[] Favorites, string[] Recent, long Revision);
    private FontChoices UpdateFontChoices(JsonElement args)
    {
        const string key = "CreativeFontChoicesV1";
        // Merge each request under the shared bridge lock; windows never overwrite
        // each other's favorites with their own cached copy.
        lock (_fontChoicesGate)
        {
            var saved = _settings.Get(key);
            var old = saved is null ? null : JsonSerializer.Deserialize<FontChoices>(saved);
            old ??= new FontChoices([], [], 0);
            var action = String(args, "action") ?? "read";
            if (action == "read") return old;
            var family = RequiredString(args,"family").Trim();
            if (family.Length is < 1 or > 512 || family.Any(char.IsControl)) throw new ArgumentException(global::IRSnap.InterfaceLanguage.Text("字体名称无效", "Invalid font name"));
            string[] Without(string[] items) => items.Where(f => !string.Equals(f,family,StringComparison.OrdinalIgnoreCase)).ToArray();
            var next = action switch
            {
                "used" => old with { Recent = Without(old.Recent).Prepend(family).Take(24).ToArray() },
                "star" => old with { Favorites = Without(old.Favorites).Prepend(family).ToArray() },
                "unstar" => old with { Favorites = Without(old.Favorites) },
                _ => throw new ArgumentException(global::IRSnap.InterfaceLanguage.Text("字体操作无效", "Invalid font action"))
            };
            if (next.Favorites.Length > 4096) throw new InvalidOperationException(global::IRSnap.InterfaceLanguage.Text("收藏已满", "Favorites full"));
            if (next.Favorites.SequenceEqual(old.Favorites) && next.Recent.SequenceEqual(old.Recent)) return old;
            next = next with { Revision = old.Revision + 1 };
            _settings.Set(key, JsonSerializer.Serialize(next));
            return next;
        }
    }

    private object? SaveVideoFrame(JsonElement args)
    {
        var dataUrl = RequiredString(args, "dataUrl");
        var suggested = String(args, "suggestedName") ?? $"frame-{DateTime.Now:yyyyMMdd-HHmmss}.png";
        var comma = dataUrl.IndexOf(',');
        var b64 = comma >= 0 ? dataUrl[(comma + 1)..] : dataUrl;
        var bytes = Convert.FromBase64String(b64);

        var savedPath = _window.Dispatcher.Invoke(() =>
        {
            var dialog = new Microsoft.Win32.SaveFileDialog
            {
                Title = global::IRSnap.InterfaceLanguage.Text("保存视频截帧", "Save video frame"),
                Filter = global::IRSnap.InterfaceLanguage.Text("PNG 图片|*.png", "PNG|*.png"),
                FileName = Path.ChangeExtension(suggested, ".png"),
                DefaultExt = ".png"
            };
            if (dialog.ShowDialog(_window) != true) return null;
            File.WriteAllBytes(dialog.FileName, bytes);
            return dialog.FileName;
        });

        return savedPath is null ? null : new { path = savedPath };
    }

    private string? PickExportDirectory(string title)
    {
        return _window.Dispatcher.Invoke(() =>
        {
            var dialog = new Microsoft.Win32.OpenFolderDialog
            {
                Title = title
            };
            return dialog.ShowDialog(_window) == true ? dialog.FolderName : null;
        });
    }

    private static object BackupDatabase()
    {
        var path = DatabaseFactory.CreateManualBackup();
        return new { path };
    }

    private void RevealAsset(long assetId)
    {
        var (_, fullPath, _) = ResolveExistingAssetFile(assetId);
        RevealPath(fullPath);
    }
    private void RevealPath(string fullPath){
        // Use native Windows Shell API on STA thread for instant Explorer highlight & foreground activation
        _window.Dispatcher.Invoke(() =>
        {
            AllowSetForegroundWindow(unchecked((int)0xFFFFFFFF));
            var pidl = ILCreateFromPathW(fullPath);
            if (pidl != IntPtr.Zero)
            {
                try
                {
                    var hr = SHOpenFolderAndSelectItems(pidl, 0, null, 0);
                    if (hr == 0) return;
                }
                finally
                {
                    ILFree(pidl);
                }
            }
            Process.Start(new ProcessStartInfo("explorer.exe", $"/select,\"{fullPath}\"") { UseShellExecute = true });
        });
    }

    private object GetAudioMetadataBatch(JsonElement args)
    {
        var results = new Dictionary<string, object>(StringComparer.Ordinal);
        if (args.ValueKind != JsonValueKind.Object || !args.TryGetProperty("assetIds", out var idsEl) || idsEl.ValueKind != JsonValueKind.Array)
            return results;
        var ids = idsEl.EnumerateArray()
            .Where(el => el.ValueKind == JsonValueKind.Number && el.TryGetInt64(out var id) && id > 0)
            .Select(el => el.GetInt64())
            .Distinct()
            .Take(500)
            .ToArray();
        var overrides = _library.GetAudioMetadataOverrides(ids);
        foreach (var id in ids)
        {
            var item = _library.GetImageById(id, availableOnly: true);
            if (item is null || Kind(item.Extension) != "audio" || IsRecycling(item.Path) || !File.Exists(item.Path)) continue;
            var meta = MergeAudioMetadata(item.Path, AudioMetadataReader.Read(item.Path), overrides.GetValueOrDefault(id));
            var custom = overrides.GetValueOrDefault(id)?.CoverPath;
            var adjacent = AudioCoverResolver.Find(item.Path);
            results[id.ToString(CultureInfo.InvariantCulture)] = new
            {
                hasArtwork = meta.HasArtwork,
                coverPath = custom,
                coverUrl = AudioCoverResolver.Valid(custom) ? MediaUrl(custom!, 640) : null,
                folderCover = adjacent is null ? null : MediaUrl(adjacent, 640),
                title = meta.Title,
                artist = meta.Artist,
                album = meta.Album,
                durationSec = meta.DurationSec
            };
        }
        return results;
    }

    private bool UpdateAudioMetadata(JsonElement args)
    {
        var id = RequiredPositiveLong(args, "assetId");
        var item = _library.GetImageById(id, availableOnly: true);
        if (item is null || Kind(item.Extension) != "audio" || IsRecycling(item.Path) || !File.Exists(item.Path))
            throw new ArgumentException(global::IRSnap.InterfaceLanguage.Text("仅图库中的有效音频素材支持编辑歌曲信息。", "Select a valid track from the library."));

        var cover = _library.GetAudioMetadataOverrides([id]).GetValueOrDefault(id)?.CoverPath;
        if (args.TryGetProperty("coverPath", out var path))
        {
            cover = path.ValueKind == JsonValueKind.Null ? null : path.GetString();
            if (cover is not null && !AudioCoverResolver.Valid(cover))
                throw new ArgumentException(global::IRSnap.InterfaceLanguage.Text("封面必须是可读取的本地 JPG、PNG 或 WebP 图片。", "Choose a readable local JPG, PNG or WebP."));
        }
        var metadata = new AudioMetadataOverride(ReadField("title"), ReadField("artist"), ReadField("album"), cover);
        if (!_library.SetAudioMetadataOverride(id, metadata))
            throw new InvalidOperationException(global::IRSnap.InterfaceLanguage.Text("音频素材已从索引移除。", "Track removed from index."));
        Interlocked.Exchange(ref _startupSnapshot, null);
        return true;

        string? ReadField(string name)
        {
            if (!args.TryGetProperty(name, out var field) || field.ValueKind != JsonValueKind.String)
                throw new ArgumentException((global::IRSnap.InterfaceLanguage.English ? $"Missing track field · {name}" : $"缺少歌曲信息字段：{name}"));
            var value = string.Concat(field.GetString()!.Select(c => char.IsControl(c) ? ' ' : c)).Trim();
            if (value.Length > 200) throw new ArgumentException(global::IRSnap.InterfaceLanguage.Text("歌曲信息最多 200 个字符。", "Track details limited to 200 characters."));
            return value.Length == 0 ? null : value;
        }
    }

    private AudioTrackMetadata ReadEffectiveAudioMetadata(ImageItem item)
    {
        var audioOverride = _library.GetAudioMetadataOverrides([item.Id]).GetValueOrDefault(item.Id);
        return MergeAudioMetadata(item.Path, AudioMetadataReader.Read(item.Path), audioOverride);
    }

    private static AudioTrackMetadata MergeAudioMetadata(string path, AudioTrackMetadata? tags, AudioMetadataOverride? audioOverride) =>
        AudioMetadataReader.WithFilenameFallback(path, new(
            audioOverride?.Title ?? tags?.Title,
            audioOverride?.Artist ?? tags?.Artist,
            audioOverride?.Album ?? tags?.Album,
            tags?.DurationSec, tags?.HasArtwork ?? false));

    private object GetAudioLyrics(long assetId)
    {
        var (_, path, kind) = ResolveExistingAssetFile(assetId);
        if (kind != "audio") throw new ArgumentException(global::IRSnap.InterfaceLanguage.Text("仅音频素材支持歌词。", "Lyrics require audio."));
        return ReadAudioLyrics(assetId, path);
    }

    private object SaveAudioLyrics(long assetId, string text)
    {
        var (_, path, kind) = ResolveExistingAssetFile(assetId);
        if (kind != "audio") throw new ArgumentException(global::IRSnap.InterfaceLanguage.Text("仅音频素材支持歌词。", "Lyrics require audio."));
        if (text.Length > AudioLyrics.MaxTextLength) throw new ArgumentException(global::IRSnap.InterfaceLanguage.Text("歌词内容过长。", "Lyrics too long."));
        _settings.Set(AudioLyricsKey(assetId), AudioLyrics.Clean(text) ?? "");
        return ReadAudioLyrics(assetId, path);
    }

    private object ReadAudioLyrics(long assetId, string path)
    {
        if (LyricsFetchService.ReadSidecarWithCustomTranslation(path, () => ReadCustomLyrics(assetId)) is { } sidecar)
            return new { text = sidecar, source = "sidecar" };
        if (ReadCustomLyrics(assetId) is { } custom) return new { text = custom, source = "custom" };
        if (AudioLyrics.ReadEmbedded(path) is { } embedded) return new { text = embedded, source = "embedded" };
        if (LyricsFetchService.ReadCache(DatabaseFactory.DataDirectory, path) is { } cached)
            return new { text = cached, source = "cache" };
        return new { text = "", source = (string?)null };
    }

    private string? ReadCustomLyrics(long assetId) => AudioLyrics.Clean(_settings.Get(AudioLyricsKey(assetId)));

    private async Task<LyricsLookupResult> ResolveAudioLyricsAsync(JsonElement args)
    {
        var requestId = ReadLyricsRequestId(args);
        var suppliedPath = String(args, "path");
        var assetId = args.TryGetProperty("assetId", out _) ? RequiredPositiveLong(args, "assetId") : 0;
        var refresh = args.TryGetProperty("refresh", out var refreshValue) && refreshValue.ValueKind == JsonValueKind.True;
        var title = String(args, "title");
        var artist = String(args, "artist");
        if (title?.Length > 200 || artist?.Length > 200)
            throw new ArgumentException(global::IRSnap.InterfaceLanguage.Text("歌名、歌手搜索词最多 200 个字符。", "Search terms limited to 200 characters."));
        using var cancellation = new CancellationTokenSource();
        if (!_lyricsRequests.TryAdd(requestId, cancellation))
            throw new ArgumentException(global::IRSnap.InterfaceLanguage.Text("此歌词请求已在处理。", "Lyric request in progress."));

        try
        {
            return await Task.Run(() =>
            {
                cancellation.Token.ThrowIfCancellationRequested();
                var id = assetId > 0 ? assetId : _library.GetImageId(suppliedPath ?? throw new ArgumentException(global::IRSnap.InterfaceLanguage.Text("缺少音频素材。", "Missing audio.")));
                var asset = _library.GetImageById(id, availableOnly: true);
                if (asset is null || Kind(asset.Extension) != "audio" || IsRecycling(asset.Path) || !File.Exists(asset.Path))
                    throw new ArgumentException(global::IRSnap.InterfaceLanguage.Text("仅图库中的有效音频素材支持自动匹配歌词。", "Choose a valid library track for matching."));
                var online = OptionalBool(args, "authorizeOnline", false) && asset.Hidden == 0;
                if (online)
                {
                    using var db = DatabaseFactory.Open();
                    online = !PrivateMedia(db, null).Contains(asset.Id);
                }
                return _lyricsFetch.ResolveAsync(DatabaseFactory.DataDirectory, asset.Path, refresh,
                    () => ReadCustomLyrics(id), cancellation.Token, title, artist,
                    readMetadata: () => ReadEffectiveAudioMetadata(asset), allowNetwork: online);
            }).ConfigureAwait(false);
        }
        catch (OperationCanceledException) when (cancellation.IsCancellationRequested)
        {
            return new("cancelled");
        }
        finally
        {
            _lyricsRequests.TryRemove(requestId, out _);
        }
    }

    internal void CancelPendingLyricsRequests()
    {
        foreach (var requestId in _lyricsRequests.Keys) CancelAudioLyrics(requestId);
    }

    private bool CancelAudioLyrics(Guid requestId)
    {
        if (!_lyricsRequests.TryGetValue(requestId, out var request)) return false;
        try { request.Cancel(); }
        catch (ObjectDisposedException) { return false; }
        return true;
    }

    private static Guid ReadLyricsRequestId(JsonElement args)
        => Guid.TryParse(String(args, "requestId"), out var id) && id != Guid.Empty
            ? id : throw new ArgumentException(global::IRSnap.InterfaceLanguage.Text("无效的歌词请求编号。", "Invalid lyrics request ID."));

    private static string AudioLyricsKey(long assetId) => FormattableString.Invariant($"AudioLyricsV1:{assetId}");

    private async Task<object> DeleteAssetFileAsync(long assetId, bool permanent)
    {
        var asset = await Task.Run(() => _library.GetImageById(assetId))
            ?? throw new InvalidOperationException(global::IRSnap.InterfaceLanguage.Text("素材不存在或已从索引移除", "Asset missing or removed"));

        var fullPath = Path.GetFullPath(asset.Path);
        if (!_recyclingPaths.TryAdd(fullPath, 0))
            throw new InvalidOperationException(global::IRSnap.InterfaceLanguage.Text("正在删除此素材，请稍候。", "Deletion in progress."));
        try
        {
            if (_window is not null) await _window.ReleaseAssetMediaAsync(asset.Id, fullPath);
            await Task.Run(() =>
            {
                var removeCache = permanent ? _thumbnails.CaptureAssetCacheRemoval(fullPath, asset.ModifiedAt, asset.SizeBytes) : null;
                DeleteAssetOnDisk(asset.Path, fullPath, permanent);
                removeCache?.Invoke();
            });
        }
        finally
        {
            _recyclingPaths.TryRemove(fullPath, out _);
        }

        return new { deleted = true, assetId = asset.Id, path = asset.Path, permanent };
    }

    private void DeleteAssetOnDisk(string indexedPath, string fullPath, bool permanent)
    {
        if (File.Exists(fullPath) && permanent)
        {
            File.Delete(fullPath);
            if (File.Exists(fullPath)) throw new IOException(global::IRSnap.InterfaceLanguage.Text("永久删除文件失败：", "Permanent deletion failed · ") + Path.GetFileName(fullPath));
        }
        else if (File.Exists(fullPath))
        {
            var flags = (ushort)(FofSilent | FofNoConfirmation | FofNoErrorUi | FofAllowUndo);
            var op = new ShFileOpStruct
            {
                hwnd = IntPtr.Zero,
                wFunc = FoDelete,
                pFrom = fullPath + "\0\0",
                pTo = null,
                fFlags = flags
            };
            var code = SHFileOperationW(ref op);
            if (code != 0 || op.fAnyOperationsAborted || File.Exists(fullPath))
            {
                throw new IOException((global::IRSnap.InterfaceLanguage.English ? $"Recycle Bin error {code} · {Path.GetFileName(fullPath)}" : $"移入系统回收站失败（错误码 {code}）：{Path.GetFileName(fullPath)}"));
            }
        }

        _library.DeleteImageByPath(indexedPath);
    }

    private static object[] BuildSubfolderTree(
        IReadOnlyList<WorkspaceNode> workspaceNodes,
        Dictionary<long, string> folderPathMap,
        IReadOnlyList<ImageItem> visibleAssets)
    {
        var results = new List<object>();
        var assetsByFolder = visibleAssets.GroupBy(a => a.FolderId).ToDictionary(g => g.Key, g => g.ToArray());

        foreach (var node in workspaceNodes)
        {
            if (node.LinkedFolderId is not long folderId) continue;
            if (!folderPathMap.TryGetValue(folderId, out var rootPath)) continue;
            var normRoot = rootPath.TrimEnd(Path.DirectorySeparatorChar, Path.AltDirectorySeparatorChar);
            var rootPrefix = normRoot + Path.DirectorySeparatorChar;

            var directCounts = new Dictionary<string, int>(StringComparer.OrdinalIgnoreCase);
            var totalCounts = new Dictionary<string, int>(StringComparer.OrdinalIgnoreCase);
            var dirPaths = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);

            void RegisterDirChain(string dirPath)
            {
                var cur = dirPath.TrimEnd(Path.DirectorySeparatorChar, Path.AltDirectorySeparatorChar);
                while (cur.StartsWith(rootPrefix, StringComparison.OrdinalIgnoreCase))
                {
                    if (!dirPaths.ContainsKey(cur)) dirPaths[cur] = cur;
                    var parent = Path.GetDirectoryName(cur);
                    if (string.IsNullOrEmpty(parent) || parent.Equals(cur, StringComparison.OrdinalIgnoreCase)) break;
                    cur = parent.TrimEnd(Path.DirectorySeparatorChar, Path.AltDirectorySeparatorChar);
                }
            }

            // Collect real subdirectories from indexed assets
            if (assetsByFolder.TryGetValue(folderId, out var folderAssets))
            {
                foreach (var asset in folderAssets)
                {
                    var dir = Path.GetDirectoryName(Path.GetFullPath(asset.Path));
                    if (string.IsNullOrEmpty(dir)) continue;
                    var normDir = dir.TrimEnd(Path.DirectorySeparatorChar, Path.AltDirectorySeparatorChar);
                    if (!normDir.StartsWith(rootPrefix, StringComparison.OrdinalIgnoreCase)) continue;

                    RegisterDirChain(normDir);
                    directCounts[normDir] = directCounts.TryGetValue(normDir, out var dc) ? dc + 1 : 1;

                    var cur = normDir;
                    while (cur.StartsWith(rootPrefix, StringComparison.OrdinalIgnoreCase))
                    {
                        totalCounts[cur] = totalCounts.TryGetValue(cur, out var tc) ? tc + 1 : 1;
                        var parent = Path.GetDirectoryName(cur);
                        if (string.IsNullOrEmpty(parent) || parent.Equals(cur, StringComparison.OrdinalIgnoreCase)) break;
                        cur = parent.TrimEnd(Path.DirectorySeparatorChar, Path.AltDirectorySeparatorChar);
                    }
                }
            }

            // Also include real disk subdirectories (up to 3 levels deep) even if currently empty
            if (Directory.Exists(normRoot))
            {
                void WalkDisk(string current, int depth)
                {
                    if (depth > 3) return;
                    try
                    {
                        foreach (var sub in Directory.EnumerateDirectories(current))
                        {
                            var name = Path.GetFileName(sub);
                            if (string.IsNullOrEmpty(name) || name.StartsWith('.')) continue;
                            var normSub = sub.TrimEnd(Path.DirectorySeparatorChar, Path.AltDirectorySeparatorChar);
                            if (!dirPaths.ContainsKey(normSub)) dirPaths[normSub] = normSub;
                            WalkDisk(normSub, depth + 1);
                        }
                    }
                    catch { /* skip inaccessible folders */ }
                }
                WalkDisk(normRoot, 1);
            }

            foreach (var kv in dirPaths.OrderBy(k => k.Value, StringComparer.OrdinalIgnoreCase))
            {
                var fullDir = kv.Value;
                var parentDir = Path.GetDirectoryName(fullDir)?.TrimEnd(Path.DirectorySeparatorChar, Path.AltDirectorySeparatorChar);
                var parentPath = parentDir is not null && parentDir.StartsWith(rootPrefix, StringComparison.OrdinalIgnoreCase)
                    ? parentDir
                    : null;
                results.Add(new
                {
                    id = fullDir.ToLowerInvariant(),
                    workspaceNodeId = node.Id,
                    folderId,
                    name = Path.GetFileName(fullDir),
                    path = fullDir,
                    parentPath,
                    directCount = directCounts.TryGetValue(fullDir, out var dc) ? dc : 0,
                    totalCount = totalCounts.TryGetValue(fullDir, out var tc) ? tc : 0
                });
            }
        }

        return results.ToArray();
    }

    private void OpenRegisteredFolder(long workspaceNodeId)
    {
        var node = _workspace.GetNodes().SingleOrDefault(candidate => candidate.Id == workspaceNodeId)
            ?? throw new InvalidOperationException(global::IRSnap.InterfaceLanguage.Text("找不到素材文件夹节点", "Asset folder missing"));
        if (node.LinkedFolderId is not long folderId)
            throw new InvalidOperationException(global::IRSnap.InterfaceLanguage.Text("虚拟集合没有对应的 Windows 文件夹", "Virtual collections have no Windows folder"));
        var folder = _library.GetFolders().SingleOrDefault(candidate => candidate.Id == folderId)
            ?? throw new InvalidOperationException(global::IRSnap.InterfaceLanguage.Text("素材文件夹登记已不存在", "Folder no longer registered"));

        var fullPath = Path.GetFullPath(folder.Path);
        if (!Directory.Exists(fullPath)) throw new DirectoryNotFoundException(global::IRSnap.InterfaceLanguage.Text("素材文件夹原始目录不存在：", "Folder missing · ") + fullPath);
        Process.Start(new ProcessStartInfo(fullPath) { UseShellExecute = true });
    }

    private object BeginExternalFileDrag(long[] assetIds)
    {
        if (!_window.Dispatcher.CheckAccess())
            return _window.Dispatcher.Invoke(() => BeginExternalFileDrag(assetIds));

        if(assetIds.Length==0)throw new ArgumentException("Empty drag");
        var paths=assetIds.Select(id=>ResolveExistingAssetFile(id).Item2).ToArray();
        var dataObject = new System.Windows.DataObject(System.Windows.DataFormats.FileDrop, paths);
        var effect = System.Windows.DragDrop.DoDragDrop(_window, dataObject, System.Windows.DragDropEffects.Copy);
        return new { effect = effect.HasFlag(System.Windows.DragDropEffects.Copy) ? "copy" : "none" };
    }

    private object OpenAssetDefault(long assetId)
    {
        var (_, fullPath, _) = ResolveExistingAssetFile(assetId);
        Process.Start(new ProcessStartInfo(fullPath) { UseShellExecute = true });
        return new { lastViewedAt = _library.RecordView(fullPath) };
    }

    private object OpenAssetWith(long assetId)
    {
        var (_, fullPath, _) = ResolveExistingAssetFile(assetId);
        Process.Start(new ProcessStartInfo(fullPath) { UseShellExecute = true, Verb = "openas" });
        return true;
    }

    private static readonly SemaphoreSlim ClipboardImageSlot = new(1);

    private async Task<object> CopyAssetImageAsync(long assetId)
    {
        await ClipboardImageSlot.WaitAsync();
        try
        {
            var (fullPath, bitmap, pngBytes) = await Task.Run(() => PrepareClipboardImage(assetId));
            await _window.Dispatcher.InvokeAsync(async () =>
            {
                using var pngStream = new MemoryStream(pngBytes, writable: false);
                var dataObject = new System.Windows.DataObject();
                dataObject.SetImage(bitmap);
                dataObject.SetData("PNG", pngStream, false);
                dataObject.SetFileDropList(new System.Collections.Specialized.StringCollection { fullPath });

                for (var attempt = 0; ; attempt++)
                {
                    try
                    {
                        System.Windows.Clipboard.SetDataObject(dataObject, true);
                        return;
                    }
                    catch (COMException ex) when (ex.HResult == unchecked((int)0x800401D0))
                    {
                        if (attempt == 3)
                            throw new InvalidOperationException(global::IRSnap.InterfaceLanguage.Text("系统剪贴板正忙，请稍后重试。", "Clipboard busy. Try again."), ex);
                        await Task.Delay(35);
                    }
                }
            }).Task.Unwrap();
            return true;
        }
        finally
        {
            ClipboardImageSlot.Release();
        }
    }

    private (string Path, BitmapSource Bitmap, byte[] Png) PrepareClipboardImage(long assetId)
    {
        var (_, fullPath, kind) = ResolveExistingAssetFile(assetId);
        if (kind != "image")
            throw new InvalidOperationException(global::IRSnap.InterfaceLanguage.Text("当前素材不是图片，无法复制图片到剪贴板。", "Only images can be copied."));

        BitmapSource bitmap;
        using (var stream = new FileStream(fullPath, FileMode.Open, FileAccess.Read, FileShare.ReadWrite | FileShare.Delete))
        {
            var (width, height) = LocalMediaRequests.ProbeImage(stream, 24_000_000);
            stream.Position = 0;
            var image = new BitmapImage();
            image.BeginInit();
            image.CacheOption = BitmapCacheOption.OnLoad;
            image.CreateOptions = BitmapCreateOptions.PreservePixelFormat;
            image.StreamSource = stream;
            image.EndInit();
            if (image.PixelWidth != width || image.PixelHeight != height)
                throw new InvalidOperationException(global::IRSnap.InterfaceLanguage.Text("读取期间图片尺寸已变化，请重试。", "Image dimensions changed. Retry."));
            bitmap = new FormatConvertedBitmap(image, System.Windows.Media.PixelFormats.Bgra32, null, 0);
            bitmap.Freeze();
        }

        using var png = new MemoryStream();
        var encoder = new PngBitmapEncoder();
        encoder.Frames.Add(BitmapFrame.Create(bitmap));
        encoder.Save(png);
        return (fullPath, bitmap, png.ToArray());
    }

    internal string? TryResolveAssetPathById(long assetId)
    {
        try
        {
            var (_, fullPath, _) = ResolveExistingAssetFile(assetId);
            return fullPath;
        }
        catch
        {
            return null;
        }
    }

    internal sealed record PrismWindowBounds(double Left, double Top, double Width, double Height, bool Maximized);

    internal PrismWindowBounds? ReadPrismWindowBounds()
    {
        try
        {
            var raw = _settings.Get("prism_window_bounds");
            if (string.IsNullOrWhiteSpace(raw)) return null;
            return JsonSerializer.Deserialize<PrismWindowBounds>(raw, new JsonSerializerOptions(JsonSerializerDefaults.Web));
        }
        catch
        {
            return null;
        }
    }

    internal void SavePrismWindowBounds(double left, double top, double width, double height, bool maximized)
    {
        try
        {
            var json = JsonSerializer.Serialize(new PrismWindowBounds(left, top, width, height, maximized),
                new JsonSerializerOptions(JsonSerializerDefaults.Web));
            _settings.Set("prism_window_bounds", json);
        }
        catch { /* ignore settings write error */ }
    }

    private void NotifyPrismEvent(string action, object payload)
    {
        try
        {
            var el = JsonSerializer.SerializeToElement(payload, new JsonSerializerOptions(JsonSerializerDefaults.Web));
            _window?.NotifyMainFromPrism(action, el);
        }
        catch { /* ignore notify failure */ }
    }

    private long? TryIndexExportedImage(string exportedPath)
    {
        try
        {
            var full = Path.GetFullPath(exportedPath);
            var roots = _library.GetFolders()
                .Where(f => f.IsEnabled && !string.IsNullOrWhiteSpace(f.Path))
                .Select(f => (Folder: f, Path: Path.GetFullPath(f.Path)))
                .ToArray();
            var ownerFolderId = OwningFolderId(full, roots);
            if (ownerFolderId is null) return null;
            long id;
            lock (_indexGate)
            {
                id = IndexFile(DescribeFile(full), ownerFolderId.Value);
                Interlocked.Exchange(ref _startupSnapshot, null);
            }
            _notifyLibraryChanged?.Invoke();
            return id;
        }
        catch
        {
            return null;
        }
    }

    private object? PickLocalImageForPrism(Window owner)
    {
        var dialog = new Microsoft.Win32.OpenFileDialog
        {
            Title = global::IRSnap.InterfaceLanguage.Text("在 IR Prism 中打开本地图片", "Open image in IR Prism"),
            Filter = global::IRSnap.InterfaceLanguage.Text("支持的图片 (*.png;*.jpg;*.jpeg;*.bmp)|*.png;*.jpg;*.jpeg;*.bmp", "Images (*.png;*.jpg;*.jpeg;*.bmp)|*.png;*.jpg;*.jpeg;*.bmp"),
            CheckFileExists = true,
            Multiselect = false
        };
        if (dialog.ShowDialog(owner) != true) return null;
        return LocalPrismAsset(dialog.FileName);
    }

    private object? LocalPrismAsset(string file)
    {
        var full = Path.GetFullPath(file);
        if (!File.Exists(full)) return null;
        var ext = Path.GetExtension(full).ToLowerInvariant();
        if (!ImageEditorStorage.Supports(ext))
            throw new InvalidOperationException(global::IRSnap.InterfaceLanguage.Text("此格式暂不支持图片编辑。", "Unsupported image format."));

        var info = new FileInfo(full);
        var (w, h) = Dimensions(full);
        var existingId = _library.GetImageId(full);
        var existing = existingId > 0 ? _library.GetImageById(existingId) : null;
        var id = existing?.Id ?? 0;
        var ver = info.LastWriteTimeUtc.Ticks;
        return new
        {
            id,
            folderId = existing?.FolderId ?? 0,
            path = full,
            name = info.Name,
            extension = ext,
            kind = "image",
            sizeBytes = info.Length,
            modifiedAt = ver,
            width = w,
            height = h,
            rating = 0,
            favorite = false,
            hidden = false,
            hasAi = false,
            previewUrl = MediaUrl(full, version: ver),
            thumbUrl = MediaUrl(full, thumb: 420, version: ver)
        };
    }

    private string ResolveImageEditorSource(JsonElement args)
    {
        var assetId = Long(args, "assetId");
        if (assetId > 0) return ResolveImageEditorSource(assetId);
        var filePath = String(args, "filePath");
        if (string.IsNullOrWhiteSpace(filePath))
            throw new ArgumentException(global::IRSnap.InterfaceLanguage.Text("缺少有效的素材标识或图片路径。", "Provide an asset ID or image path."));
        var source = Path.GetFullPath(filePath);
        if (!ImageEditorStorage.Supports(Path.GetExtension(source)))
            throw new InvalidOperationException(global::IRSnap.InterfaceLanguage.Text("此格式暂不支持图片编辑。", "Unsupported image format."));
        if (!File.Exists(source))
            throw new FileNotFoundException(global::IRSnap.InterfaceLanguage.Text("图片原始文件不存在。", "Original image missing."), source);
        return source;
    }

    private string ResolveImageEditorSource(long assetId)
    {
        var asset = _library.GetImageById(assetId, availableOnly: true)
            ?? throw new InvalidOperationException(global::IRSnap.InterfaceLanguage.Text("素材不存在或已移出图库。", "Asset missing or removed."));
        if (!ImageEditorStorage.Supports(asset.Extension))
            throw new InvalidOperationException(global::IRSnap.InterfaceLanguage.Text("此格式暂不支持图片编辑。", "Unsupported image format."));
        var source = Path.GetFullPath(asset.Path);
        if (!File.Exists(source)) throw new FileNotFoundException(global::IRSnap.InterfaceLanguage.Text("素材原始文件不存在。", "Original file missing."), source);
        return source;
    }

    private (ImageItem Asset, string FullPath, string Kind) ResolveExistingAssetFile(long assetId)
    {
        var asset = _library.GetImageById(assetId)
            ?? throw new InvalidOperationException(global::IRSnap.InterfaceLanguage.Text("素材不存在或已从索引移除", "Asset missing or removed"));
        var kind = Kind(asset.Extension);
        if (kind is not ("image" or "video" or "audio"))
            throw new InvalidOperationException(global::IRSnap.InterfaceLanguage.Text("此素材类型不支持外部打开", "Can’t open this type externally"));

        var fullPath = Path.GetFullPath(asset.Path);
        if (!File.Exists(fullPath)) throw new FileNotFoundException(global::IRSnap.InterfaceLanguage.Text("素材原始文件不存在", "Original missing"), fullPath);
        return (asset, fullPath, kind);
    }

    private static (int? width,int? height) Dimensions(string path)
    {
        if (Kind(Path.GetExtension(path)) != "image") return (null,null);
        try
        {
            using var stream = new FileStream(path, FileMode.Open, FileAccess.Read, FileShare.ReadWrite | FileShare.Delete);
            return ImagePreviewDecoder.TryGetDimensions(stream, out var width, out var height)
                ? (width, height)
                : (null, null);
        }
        catch { return (null, null); }
    }

    private static bool HasAi(StudioMetadata? meta) => meta is not null && (meta.ParseStatus == "success" || !string.IsNullOrWhiteSpace(meta.Prompt) || !string.IsNullOrWhiteSpace(meta.WorkflowJson) || !string.IsNullOrWhiteSpace(meta.Model) || !string.IsNullOrWhiteSpace(meta.Seed));
    private static string Kind(string extension) => extension.ToLowerInvariant() switch { ".mp4" or ".mov" or ".webm" or ".mkv" or ".avi" or ".m4v" or ".3gp" => "video", ".mp3" or ".wav" or ".flac" or ".m4a" or ".ogg" => "audio", _ => "image" };
    internal static string MediaUrl(string path, int? thumb = null, long? version = null)
    {
        var raw = Convert.ToBase64String(Encoding.UTF8.GetBytes(Path.GetFullPath(path))).TrimEnd('=').Replace('+','-').Replace('/','_');
        return $"https://ir-media.local/asset?path={Uri.EscapeDataString(raw)}{(thumb is null ? "" : "&thumb=" + thumb)}{(version is null ? "" : "&v=" + version)}";
    }

    private static string RequiredString(JsonElement args,string name) => String(args,name) is { Length: >0 } value ? value : throw new ArgumentException((global::IRSnap.InterfaceLanguage.English ? $"Missing argument · {name}" : $"缺少参数：{name}"));
    private static string? String(JsonElement args,string name) => args.ValueKind == JsonValueKind.Object && args.TryGetProperty(name,out var p) && p.ValueKind != JsonValueKind.Null ? p.GetString() : null;
    private static bool RequiredBool(JsonElement args, string name)
        => args.ValueKind == JsonValueKind.Object && args.TryGetProperty(name, out var value)
           && value.ValueKind is JsonValueKind.True or JsonValueKind.False
            ? value.GetBoolean()
            : throw new ArgumentException((global::IRSnap.InterfaceLanguage.English ? $"Missing Boolean · {name}" : $"缺少布尔参数：{name}"));

    private static bool OptionalBool(JsonElement args, string name, bool fallback)
        => args.ValueKind == JsonValueKind.Object && args.TryGetProperty(name, out var value)
           && value.ValueKind is JsonValueKind.True or JsonValueKind.False
            ? value.GetBoolean()
            : fallback;

    private static long Long(JsonElement args,string name) => args.ValueKind == JsonValueKind.Object && args.TryGetProperty(name,out var p) && p.TryGetInt64(out var value) ? value : 0;
    private static double Double(JsonElement args, string name, double fallback) => args.ValueKind == JsonValueKind.Object && args.TryGetProperty(name, out var p) && p.TryGetDouble(out var value) && double.IsFinite(value) ? value : fallback;
    private static long RequiredPositiveLong(JsonElement args,string name)
    {
        var value = Long(args,name);
        return value > 0 ? value : throw new ArgumentException((global::IRSnap.InterfaceLanguage.English ? $"Value must be positive · {name}" : $"参数必须大于 0：{name}"));
    }
    private static long? NullableLong(JsonElement args,string name) => args.ValueKind == JsonValueKind.Object && args.TryGetProperty(name,out var p) && p.TryGetInt64(out var value) ? value : null;
    private static IReadOnlyList<string> StringArray(JsonElement args,string name) => args.ValueKind == JsonValueKind.Object && args.TryGetProperty(name,out var p) && p.ValueKind == JsonValueKind.Array ? p.EnumerateArray().Where(x => x.ValueKind == JsonValueKind.String).Select(x => x.GetString() ?? "").ToArray() : Array.Empty<string>();
}
