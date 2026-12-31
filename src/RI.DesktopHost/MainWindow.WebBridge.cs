using System.Text.Json;
using System.Windows.Threading;
using Microsoft.Web.WebView2.Core;

namespace RI.DesktopHost;

public partial class MainWindow
{
    private IrAssistantHost? _assistant;
    internal bool McpRunning=>_assistant?.IsRunning==true;
    private IrAssistantHost Assistant
    {
        get
        {
            if (!AssistantEnabled) throw new InvalidOperationException("ASSISTANT_DISABLED");
            if (_assistant != null) return _assistant;
            IrAssistantHost? created = null;
            created = new IrAssistantHost(message =>
            {
                void Send()
                {
                    if (AssistantEnabled && ReferenceEquals(created, _assistant) && WebView.CoreWebView2 is { } web &&
                        web.Source == EmbeddedWebPage.Origin+"/index.html")
                        web.PostWebMessageAsJson(JsonSerializer.Serialize(message,_json));
                }
                if (!Dispatcher.HasShutdownStarted) Dispatcher.BeginInvoke((Action)Send);
            },(id,ct)=>_bridge!.AssistantThumbnail(id,ct),target=>_bridge!.VerifyAssistantImage(target));
            return _assistant = created;
        }
    }

    private async Task HandleAssistant(string id,string method,JsonElement args)
    {
        try
        {
            if (!AssistantEnabled) throw new InvalidOperationException("ASSISTANT_DISABLED");
            var active = _assistant;
            object result=method switch{
                "irAssistantBootstrap" when _assistant is null && IrAssistantHost.InitialBootstrap() is { } initial => initial,
                "irGalleryReadTags"=>await Task.Run(()=>_bridge!.ReadGalleryTags(args)),
                "irImageCommit"=>await _bridge!.CommitImageAnalysis(args,()=>AssistantEnabled && active?.CanApproveImage==true && ReferenceEquals(active,_assistant)),
                "irGalleryTags"=>await Task.Run(()=>_bridge!.CommitGalleryTags(args)),
                _=>await Assistant.Request(method,args)
            };
            if(!_closed)WebView.CoreWebView2?.PostWebMessageAsJson(JsonSerializer.Serialize(new {id,result},_json));
        }
        catch(Exception ex)
        {
            var error=ex switch {
                OperationCanceledException => global::IRSnap.InterfaceLanguage.Text("操作已停止或超时", "Operation stopped or timed out."),
                TimeoutException => global::IRSnap.InterfaceLanguage.Text("等待客户端响应超时，请检查网络后重试。", "Client timed out. Check your network and try again."),
                IrToolException or ArgumentException or InvalidOperationException => ex.Message,
                _ => IRSnap.NativeStrings.Get("操作未完成，请检查当前范围、连接或设置")
            };
            if(!_closed)WebView.CoreWebView2?.PostWebMessageAsJson(JsonSerializer.Serialize(new {id,error},_json));
        }
    }

    private static readonly bool TraceBridgeMessages =
        Environment.GetEnvironmentVariable("IR_TRACE_BRIDGE") == "1";

    private void TraceBridgeMessage(string phase, string method)
    {
        // Keep startup timing and failures in the standard log. Per-message disk tracing is diagnostic.
        if ((!_startupRevealed && method == "getSnapshot") || (TraceBridgeMessages && method != "musicDesktop"))
            App.Trace($"桥接：{phase} {method}");
    }

    private async Task RefreshThumbnailMappings()
    {
        if (_thumbnailHost?.Refresh() != true || _page is not { } page) return;
        // WebView2 snapshots its folder mappings in each document's resource loader.
        // Document navigation closes the download panel without running React's effect cleanup.
        await _bridge!.StopIrSync(null);
        await Dispatcher.InvokeAsync(() =>
        {
            if (!_closed) page.Navigate();
        }, DispatcherPriority.ContextIdle);
    }

    private async void MessageReceived(object? sender, CoreWebView2WebMessageReceivedEventArgs e)
    {
        if (_page?.Accepts(e) != true) return;
        string id = "unknown";
        bool counted=false;
        DiagnosticArea? diagnosticArea = null;
        try
        {
            using var doc = JsonDocument.Parse(e.WebMessageAsJson);
            var root = doc.RootElement;
            if (root.TryGetProperty("thumbnailRequest", out var requestId))
            {
                if (requestId.ValueKind == JsonValueKind.String && Guid.TryParseExact(requestId.GetString(), "N", out var request) &&
                    root.TryGetProperty("priority", out var priority) &&
                    priority.TryGetInt32(out var level) && level is >= 0 and <= 2)
                    _bridge!.ThumbnailRequests.Signal(request, level);
                return;
            }
            id = root.GetProperty("id").GetString() ?? id;
            var method = root.GetProperty("method").GetString() ?? "";
            if (method == "journalVoiceStop")
            {
                _journalVoice?.Stop();
                WebView.CoreWebView2?.PostWebMessageAsJson(JsonSerializer.Serialize(new { id, result = true }, _json));
                return;
            }
            if (method == "forgeStatus")
            {
                WebView.CoreWebView2?.PostWebMessageAsJson(JsonSerializer.Serialize(new { id, result = _bridge!.Forge.Status }, _json));
                return;
            }
            // Wait for all in-flight mutations, including settings queued on worker threads.
            if(method is not ("applyReleaseUpdate" or "releaseDownloadStatus" or "folderImportStatus" or
                "syncSystemMedia" or "syncWindowFrame" or "dedupeProgress" or "thumbnailCacheLookup")){
                counted=true;pendingOperations++;
            }
            diagnosticArea = LocalDiagnostics.Operation(method);
            TraceBridgeMessage("收到", method);
            var args = root.TryGetProperty("args", out var value) ? value.Clone() : default;
            if(method.StartsWith("irAssistant",StringComparison.Ordinal)||method is "irGalleryTags" or "irGalleryReadTags" or "irImageCommit"){
                await HandleAssistant(id,method,args);
                return;
            }
            if (!_startupRevealed && method == "getSnapshot") StartupStep(global::IRSnap.InterfaceLanguage.Text("正在准备画廊", "Preparing gallery"), 0.72);
            if (method == "getSnapshot" && _bridge!.TakeStartupSnapshot() is { } startup)
            {
                var snapshot = await startup;
                if (_closed) return;
                // The JSON payload was serialized on the warmup worker. Only the request id arrives late.
                var message = string.Concat("{\"id\":", JsonSerializer.Serialize(id, _json), ",\"result\":", snapshot.Json, "}");
                WebView.CoreWebView2?.PostWebMessageAsString(message);
                TraceBridgeMessage(global::IRSnap.InterfaceLanguage.Text("完成", "Done"), method);
                if (!_startupRevealed) StartupStep(global::IRSnap.InterfaceLanguage.Text("正在恢复浏览位置", "Restoring view"), 0.91);
                return;
            }
            var result = method switch
            {
                "checkStableRelease" => await Updates.Check(),
                "startReleaseDownload" => Updates.Start(args.GetProperty("version").GetString()??""),
                "cancelReleaseDownload" => Updates.Cancel(),
                "releaseDownloadStatus" => Updates.Status,
                "applyReleaseUpdate" => await ApplyUpdate(args.GetProperty("version").GetString()??""),
                "embeddedMedia" => SetEmbeddedMedia(args),
                "viewerDirty" => _embeddedDirty=args.GetProperty("dirty").GetBoolean(),
                "viewerStreams" when _embeddedStreams!=null => await _embeddedStreams.Request(this,args),
                "videoOutput" when _embeddedStreams!=null => _embeddedStreams.Output(args),
                "openCutWindow" => await OpenCutWindow(args),
                "cutLibraryResult" => SendCutLibrary(args),
                "pickerStart" => await _bridge!.StartPicker(args),
                "pickerPage" => await _bridge!.ReadPicker(args),
                "pickerStats" => await _bridge!.PickerStats(args),
                "pickerAvailability" => await _bridge!.PickerAvailability(args),
                "pickerCancel" => _bridge!.CancelPicker(args),
                "pickerEnd" => _bridge!.EndPicker(args),
                "previewMixed" => await _bridge!.PreviewMixed(args),
                "importMixed" => await _bridge!.ImportMixed(args),
                "previewFiles" => await _bridge!.PickFiles(args),
                "previewDrop" => await _bridge!.PreviewImport(args,e.AdditionalObjects.OfType<CoreWebView2File>().Select(f=>f.Path).ToArray()),
                "previewFolder" => await _bridge!.PreviewImport(args,null),
                "cutDrop" => e.AdditionalObjects.OfType<CoreWebView2File>().Select(file => file.Path).ToArray(),
                "forgeDrop" => _bridge!.Forge.AddFiles(e.AdditionalObjects.OfType<CoreWebView2File>().Select(file => file.Path)),
                "getStudioOptions" => await StudioOptionsRequest(args, false),
                "setStudioOption" => await StudioOptionsRequest(args, true),
                "desktopWidgets" => LibraryWidgets(args),
                "musicDesktop" => await LibraryLyrics(args),
                "journalVoice" => await DictateJournal(args.GetProperty("language").GetString() == "en" ? "en" : "zh", args.GetProperty("probe").GetBoolean()),
                "setInterfaceLanguage" => await _bridge!.SetInterfaceLanguage(args),
                "syncWindowFrame" => SyncWindowFrame(args),
                "syncGlobalHotkeys" => SyncGlobalHotkeys(args),
                "syncSystemMedia" => musicOwner!=null||SyncSystemMedia(args),
                "syncViewerHotkeys" => SyncViewerHotkeys(args),
                "app:ready" => await RevealStartupWindow(),
                "prepareViewer" => PrepareSelectedViewer(),
                "saveVideoPoster" => _thumbnailHost is { } posterHost ? await posterHost.SaveVideoPoster(args, _bridge!) : null,
                "thumbnailCacheLookup" => _thumbnailHost is { } thumbnails ? await thumbnails.Lookup(args, _bridge!) : null,
                _ => await _bridge!.InvokeAsync(method, args)
            };
            if (_closed) return;
            if (method is "dedupeTrash" or "trashAsset" or "restoreAsset" or "deleteAssetFile" or "toggleFavorite" or
                "rescanLibrary" or "importMixed" or "confirmImport" or "addLibraryFolder" or "removeLibraryFolder" or "deleteWorkspaceCollection" ||
                method == "saveUiSettings" && args.ValueKind == JsonValueKind.Object &&
                args.EnumerateObject().Any(k => k.Name is "privacy" or "folders" or "categoryAlbumsV1" or "sidebar" or "phoneAlbumOrderV1"))
                RefreshLibraryPickers();
            if (method is "getUiSettings" or "getSnapshot" or "journalRead" or "previewMixed" or "previewPage" or "previewFolder" or "previewDrop" or "previewFiles")
            {
                // Avoid marshaling a large nested object on the WPF dispatcher.
                var reply = await Task.Run(() => JsonSerializer.Serialize(new { id, result }, _json));
                if (!_closed) WebView.CoreWebView2?.PostWebMessageAsString(reply);
            }
            else WebView.CoreWebView2?.PostWebMessageAsJson(JsonSerializer.Serialize(new { id, result }, _json));
            if (result is not null && method is ("mediaCacheClear" or "mediaCacheChoose" or "mediaCacheReset"))
                await RefreshThumbnailMappings();
            TraceBridgeMessage(global::IRSnap.InterfaceLanguage.Text("完成", "Done"), method);
        }
        catch (Exception ex)
        {
            if (_closed) return;
            if (diagnosticArea is { } area) LocalDiagnostics.Fault(DiagnosticSignal.Module,area,ex,warn:false);
            App.Trace("桥接失败：" + ex.GetType().Name);
            WebView.CoreWebView2?.PostWebMessageAsJson(JsonSerializer.Serialize(new { id, error = ex.Message }, _json));
        }
        finally{if(counted)pendingOperations--;}
    }
}
