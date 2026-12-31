using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using System.Text.Json;
using System.Windows.Media;
using System.Windows.Media.Imaging;
using Microsoft.Web.WebView2.Core;
using RI.Infrastructure.Imaging;

namespace RI.DesktopHost;

internal static class LocalMediaRequests
{
    private const string CorsHeaders =
        "Access-Control-Allow-Origin: " + EmbeddedWebPage.Origin + "\r\nAccess-Control-Expose-Headers: Accept-Ranges, Content-Range";

    private const int MaxHdCacheEntries = 48;
    private const long MaxHdCacheBytes = 48L * 1024 * 1024;
    private const int MaxThumbHotEntries = 512;
    private const long MaxThumbHotBytes = 24L * 1024 * 1024;
    private const long MaxSourceBytes = 64L * 1024 * 1024;
    private const long MaxHdSourcePixels = 40_000_000;
    private static readonly SemaphoreSlim HdDecodeSlots = new(3);
    private static readonly ThumbnailDecodeQueue ThumbnailDecodes = new(4);
    private static readonly object HdCacheLock = new();
    private static readonly Dictionary<string, LinkedListNode<HdCacheItem>> HdCacheMap = new(StringComparer.OrdinalIgnoreCase);
    private static readonly LinkedList<HdCacheItem> HdCacheLru = new();
    private static long _hdCacheTotalBytes;

    private static readonly object ThumbHotLock = new();
    private static readonly Dictionary<string, LinkedListNode<ThumbHotItem>> ThumbHotMap = new(StringComparer.OrdinalIgnoreCase);
    private static readonly LinkedList<ThumbHotItem> ThumbHotLru = new();
    private static long _thumbHotTotalBytes;

    private sealed record HdCacheItem(string Key, byte[] Bytes, string ContentType);
    private sealed record ThumbHotItem(string CachePath, long WriteTicks, long Length, string ETag, byte[] Bytes);

    // Drop only regenerable managed previews. Existing responses keep their own
    // buffers. Never remove on-disk items, live streams or visible gallery content.
    internal static void TrimHiddenCaches()
    {
        lock (HdCacheLock)
        {
            HdCacheMap.Clear();
            HdCacheLru.Clear();
            _hdCacheTotalBytes = 0;
        }
        lock (ThumbHotLock)
        {
            while (_thumbHotTotalBytes > 4L * 1024 * 1024 && ThumbHotLru.Last is { } node)
            {
                ThumbHotLru.RemoveLast();
                ThumbHotMap.Remove(node.Value.CachePath);
                _thumbHotTotalBytes -= node.Value.Bytes.Length;
            }
        }
    }

    internal static Action Attach(CoreWebView2 webView, DesktopBridge bridge)
        => new Subscription(webView, bridge).Dispose;

    // A WebView can serve many files before it is closed. Cancel the previous
    // file's response streams when the viewer commits a new media session.
    // WebView events, navigation and disposal all run on the UI thread.
    internal sealed class Subscription : IDisposable
    {
        private readonly CoreWebView2 _web;
        private readonly DesktopBridge _bridge;
        private CancellationTokenSource? _requests = new();

        internal Subscription(CoreWebView2 web, DesktopBridge bridge)
        {
            _web = web;
            _bridge = bridge;
            web.AddWebResourceRequestedFilter("https://ir-media.local/*", CoreWebView2WebResourceContext.All,
                CoreWebView2WebResourceRequestSourceKinds.Document);
            web.WebResourceRequested += OnRequest;
        }

        private void OnRequest(object? sender, CoreWebView2WebResourceRequestedEventArgs request)
        {
            if (_requests is not { } active) return;
            if (!request.Request.Uri.StartsWith(DesktopBridge.PickerMediaPrefix, StringComparison.Ordinal))
            {
                Respond(_web.Environment, _bridge, request, active.Token);
                return;
            }
            if (request.Request.Method != "GET" || request.ResourceContext != CoreWebView2WebResourceContext.Image ||
                !_bridge.PickerOwnsView(_web))
            {
                request.Response = NotFound(_web.Environment);
                return;
            }
            RespondPickerImage(request, active.Token);
        }

        private async void RespondPickerImage(CoreWebView2WebResourceRequestedEventArgs request, CancellationToken lifetime)
        {
            var deferral = request.GetDeferral();
            var environment = _web.Environment;
            try
            {
                var page = _bridge.PickerPageToken(request.Request.Uri);
                var bytes = page.IsCancellationRequested ? null : await _bridge.PickerImage(request.Request.Uri, lifetime);
                if (lifetime.IsCancellationRequested) return;
                request.Response = bytes is null || page.IsCancellationRequested || !_bridge.PickerOwnsView(_web) ||
                    page != _bridge.PickerPageToken(request.Request.Uri)
                    ? NotFound(environment)
                    : environment.CreateWebResourceResponse(new MemoryStream(bytes, false), 200, "OK",
                        CorsHeaders + "\r\nContent-Type: " + (bytes[0]==0x89 ? "image/png" : "image/jpeg") +
                        "\r\nX-Content-Type-Options: nosniff\r\nCache-Control: no-store");
            }
            catch (Exception) when (lifetime.IsCancellationRequested) { }
            catch (Exception) { request.Response = NotFound(environment); }
            finally
            {
                try { deferral.Complete(); }
                catch (COMException) when (lifetime.IsCancellationRequested) { }
                catch (InvalidOperationException) when (lifetime.IsCancellationRequested) { }
            }
        }

        internal void ReleaseCurrent()
        {
            if (_requests is not { } previous) return;
            _requests = new CancellationTokenSource();
            using (previous) previous.Cancel();
        }

        public void Dispose()
        {
            if (_requests is not { } previous) return;
            _requests = null;
            _web.WebResourceRequested -= OnRequest;
            using (previous) previous.Cancel();
        }
    }

    internal static byte[]? PickerAudioPreview(string path, AudioTrackMetadata metadata, CancellationToken token)
    {
        using var source=AudioMetadataReader.OpenArtwork(path,metadata,token);
        if(source is null)return null;
        var type=ImagePreviewDecoder.GetContentType(source);
        if(type is not ("image/jpeg" or "image/png" or "image/webp"))return null;
        var bitmap=ImagePreviewDecoder.DecodeThumbnail(source,240,type,16_000_000,token);
        token.ThrowIfCancellationRequested();
        BitmapEncoder encoder=type=="image/jpeg"?new JpegBitmapEncoder{QualityLevel=88}:new PngBitmapEncoder();
        encoder.Frames.Add(BitmapFrame.Create(bitmap));
        using var output=new MemoryStream();
        encoder.Save(output);
        token.ThrowIfCancellationRequested();
        return output.Length<=512*1024?output.ToArray():null;
    }

    // Use the same source byte/pixel budgets and alpha-preserving encoder as the
    // viewer. Picker requests do not select their resolution or expose a raw stream.
    internal static async Task<byte[]?> PickerAlphaPreview(Func<string> resolve, CancellationToken token)
    {
        await HdDecodeSlots.WaitAsync(token).ConfigureAwait(false);
        try
        {
            var source = resolve();
            if (Path.GetExtension(source).ToLowerInvariant() is not (".png" or ".webp")) return null;
            var response = GetHdImage(source, 240, token);
            using var stream = response.Body;
            return response.Buffer;
        }
        finally { HdDecodeSlots.Release(); }
    }

    internal static async Task ReleaseAssetAsync(CoreWebView2? webView, string fullPath)
    {
        if (webView is null) return;
        var target = JsonSerializer.Serialize(fullPath);
        var script = $$"""
            ((target) => {
                const normalize = value => value.replaceAll('/', '\\').toUpperCase();
                const matches = raw => {
                    if (!raw) return false;
                    try {
                        const url = new URL(raw, document.baseURI);
                        if (url.origin !== 'https://ir-media.local' || url.pathname !== '/asset') return false;
                        const path = url.searchParams.get('path');
                        if (!path) return false;
                        const bytes = Uint8Array.from(atob(path.replaceAll('-', '+').replaceAll('_', '/')), c => c.charCodeAt(0));
                        return normalize(new TextDecoder().decode(bytes)) === normalize(target);
                    } catch { return false; }
                };
                for (const media of document.querySelectorAll('audio, video')) {
                    const sources = Array.from(media.querySelectorAll('source'));
                    if (!matches(media.currentSrc) && !matches(media.getAttribute('src')) &&
                        !sources.some(source => matches(source.getAttribute('src')))) continue;
                    media.pause();
                    media.removeAttribute('src');
                    for (const source of sources) {
                        if (matches(source.getAttribute('src'))) source.removeAttribute('src');
                    }
                    media.load();
                }
                return true;
            })({{target}})
            """;
        try
        {
            var result = await webView.ExecuteScriptAsync(script).WaitAsync(TimeSpan.FromSeconds(4));
            if (result != "true")
                throw new InvalidOperationException(global::IRSnap.InterfaceLanguage.Text("播放窗口未确认已释放素材，请关闭预览后重试。", "Close the preview and try again."));
        }
        catch (TimeoutException ex)
        {
            throw new TimeoutException(global::IRSnap.InterfaceLanguage.Text("等待播放窗口释放素材超时，请关闭预览后重试。", "Timed out. Close preview and retry."), ex);
        }
    }

    private static void Respond(CoreWebView2Environment environment, DesktopBridge bridge, CoreWebView2WebResourceRequestedEventArgs e, CancellationToken cancellation)
    {
        try
        {
            // All handlers see every matching filter, including the shell and retired thumbnails.
            if (!e.Request.Uri.StartsWith("https://ir-media.local/", StringComparison.OrdinalIgnoreCase)) return;
            var method = e.Request.Method;
            if (method.Equals("OPTIONS", StringComparison.OrdinalIgnoreCase))
            {
                e.Response = environment.CreateWebResourceResponse(Stream.Null, 204, "No Content",
                    CorsHeaders + "\r\nAccess-Control-Allow-Methods: GET, HEAD, OPTIONS\r\nAccess-Control-Allow-Headers: Range");
                return;
            }

            var isHead = method.Equals("HEAD", StringComparison.OrdinalIgnoreCase);
            if (!isHead && !method.Equals("GET", StringComparison.OrdinalIgnoreCase))
            {
                e.Response = environment.CreateWebResourceResponse(Stream.Null, 405, "Method Not Allowed",
                    CorsHeaders + "\r\nAllow: GET, HEAD, OPTIONS\r\nContent-Length: 0");
                return;
            }

            var uri = new Uri(e.Request.Uri);
            var query = ParseQuery(uri.Query);

            if (uri.AbsolutePath.StartsWith("/book-image/", StringComparison.Ordinal))
            {
                var key = uri.AbsolutePath["/book-image/".Length..];
                if (query.TryGetValue("hd", out var coverSize) && int.TryParse(coverSize, out var coverEdge))
                {
                    RespondHdImageAsync(environment, bridge, () => NotebookImages.Resolve(key),
                        Math.Clamp(coverEdge, 480, 1920), isHead, e, cancellation);
                    return;
                }
                RespondFileAsync(environment, bridge, key, null, false,
                    false, null, true, isHead, null, null, e, cancellation, null, 2, bookImage: true);
                return;
            }

            // Route 1: On-demand HD preview endpoint /media/hd/{assetId}?w={maxWidth}
            if (uri.AbsolutePath.StartsWith("/media/hd/", StringComparison.OrdinalIgnoreCase))
            {
                var idPart = uri.AbsolutePath["/media/hd/".Length..].Trim('/');
                if (!long.TryParse(idPart, out var assetId) || assetId <= 0)
                {
                    e.Response = NotFound(environment);
                    return;
                }
                var maxWidth = query.TryGetValue("w", out var wText) && int.TryParse(wText, out var parsedW)
                    ? Math.Clamp(parsedW, 480, 3840)
                    : 1440;
                RespondHdImageAsync(environment, bridge, () => bridge.TryResolveAssetPathById(assetId), maxWidth, isHead, e, cancellation);
                return;
            }

            if (uri.AbsolutePath != "/asset" || !query.TryGetValue("path", out var encoded))
            {
                e.Response = NotFound(environment);
                return;
            }

            var path = encoded;
            var requireNotebookRefAllow = query.TryGetValue("nbref", out var nbRefFlag) && nbRefFlag == "1";
            // Route 2: /asset?path=...&hd={maxWidth} on-demand HD downscaled stream
            if (query.TryGetValue("hd", out var hdText) && int.TryParse(hdText, out var hdMaxWidth))
            {
                RespondHdImageAsync(
                    environment,
                    bridge,
                    () =>
                    {
                        var decoded = TryDecodeAssetPath(path);
                        if (decoded is null || NotebookImages.Contains(decoded)) return null;
                        if (requireNotebookRefAllow && !bridge.IsAllowedNotebookRefImage(decoded)) return null;
                        return decoded;
                    },
                    Math.Clamp(hdMaxWidth, 480, 3840),
                    isHead,
                    e,
                    cancellation);
                return;
            }

            var range = !isHead && e.Request.Headers.Contains("Range") ? e.Request.Headers.GetHeader("Range") : null;
            var ifNoneMatch = e.Request.Headers.Contains("If-None-Match") ? e.Request.Headers.GetHeader("If-None-Match") : null;
            var hasVersion = query.TryGetValue("v", out var versionText) && !string.IsNullOrWhiteSpace(versionText);
            int? thumbSize = query.TryGetValue("thumb", out var sizeText) && int.TryParse(sizeText, out var size)
                ? Math.Clamp(size, 128, 1024) : null;
            var requestId = thumbSize.HasValue && query.TryGetValue("rid", out var rid) &&
                Guid.TryParseExact(rid, "N", out var id) ? (Guid?)id : null;
            var priority = query.TryGetValue("priority", out var level) && level == "1" ? 1 : 2;
            var compatMode = query.TryGetValue("compat", out var compatText) ? compatText : null;
            RespondFileAsync(environment, bridge, path, thumbSize, query.ContainsKey("retry"),
                query.ContainsKey("cached"), compatMode, hasVersion, isHead, range, ifNoneMatch, e, cancellation, requestId, priority, requireNotebookRefAllow);
        }
        catch
        {
            e.Response = NotFound(environment);
        }
    }

    private static string DecodeAssetPath(string encoded)
    {
        var path = Encoding.UTF8.GetString(Convert.FromBase64String(
            encoded.Replace('-', '+').Replace('_', '/') + new string('=', (4 - encoded.Length % 4) % 4)));
        return Path.GetFullPath(path);
    }

    private static string? TryDecodeAssetPath(string encoded)
    {
        try { return DecodeAssetPath(encoded); }
        catch { return null; }
    }

    internal static bool TryGetViewportThumbnail(string url, out string path, out int size)
    {
        path = "";
        size = 0;
        if (url.Length > 16384 || !Uri.TryCreate(url, UriKind.Absolute, out var uri) ||
            uri.Scheme != "https" || uri.Host != "ir-media.local" || uri.AbsolutePath != "/asset") return false;
        var query = ParseQuery(uri.Query);
        if (!query.TryGetValue("path", out var encoded) || !query.TryGetValue("thumb", out var edge) ||
            !int.TryParse(edge, out size) || size is not (640 or 800) || query.ContainsKey("hd")) return false;
        try { path = DecodeAssetPath(encoded); }
        catch (Exception ex) when (ex is ArgumentException or FormatException or IOException or NotSupportedException) { return false; }
        return true;
    }

    private sealed record ServedMedia(MediaFileResponse? Response, string? ETag, bool NotModified, bool Immutable, string? ContentType = null);

    private static async void RespondFileAsync(
        CoreWebView2Environment environment, DesktopBridge bridge, string encodedPath, int? thumbSize, bool retry,
        bool cachedOnly, string? compatMode, bool hasVersion, bool isHead, string? range, string? ifNoneMatch,
        CoreWebView2WebResourceRequestedEventArgs e, CancellationToken lifetime, Guid? requestId, int priority,
        bool requireNotebookRefAllow = false, bool bookImage = false)
    {
        var deferral = e.GetDeferral();
        var request = thumbSize.HasValue ? bridge.ThumbnailRequests.Begin(requestId, priority, lifetime) : null;
        var cancellation = request?.Token ?? lifetime;
        MediaFileResponse? file = null;
        string? resolvedPath = null;
        try
        {
            var served = await Task.Run(async () =>
            {
                var path = bookImage ? NotebookImages.Resolve(encodedPath) : TryDecodeAssetPath(encodedPath);
                if (!bookImage && path is not null && NotebookImages.Contains(path)) return null;
                if (path is null || bridge.IsRecycling(path)) return null;
                if (requireNotebookRefAllow && !bridge.IsAllowedNotebookRefImage(path)) return null;
                resolvedPath = path;
                if (thumbSize is not int size)
                {
                    var rawContentType = ContentType(path);
                    var isStreamingMedia = rawContentType.StartsWith("video/", StringComparison.Ordinal) ||
                        rawContentType.StartsWith("audio/", StringComparison.Ordinal);
                    var mediaPath = path;
                    if (compatMode is not null && VideoCompatibility.HasHevcTrack(path))
                    {
                        var preview = compatMode.Equals("hover", StringComparison.OrdinalIgnoreCase)
                            ? await VideoCompatibility.GetHoverPreviewAsync(path, cancellation).ConfigureAwait(false)
                            : await VideoCompatibility.GetPlaybackAsync(path, cancellation).ConfigureAwait(false);
                        if (preview is not null) mediaPath = preview;
                    }
                    cancellation.ThrowIfCancellationRequested();
                    var info = new FileInfo(mediaPath);
                    if (!info.Exists || bridge.IsRecycling(path)) return null;
                    var proxyType = mediaPath == path ? null : "video/mp4";
                    var immutable = hasVersion && proxyType is null;
                    var etag = BuildETag(info.Length, info.LastWriteTimeUtc.Ticks);
                    if (range is null && MatchesETag(ifNoneMatch, etag))
                        return new ServedMedia(null, etag, NotModified: true, Immutable: immutable, proxyType);
                    if (rawContentType == "image/tiff")
                    {
                        // TIFF has no native Chromium decoder. Preserve alpha and original
                        // dimensions, and never replace the source file on disk.
                        await HdDecodeSlots.WaitAsync(cancellation).ConfigureAwait(false);
                        try
                        {
                            var image = GetHdImage(path, int.MaxValue, cancellation);
                            using var view = image.Body;
                            if (image.Buffer is null) return null;
                            return new ServedMedia(MediaFileResponse.FromBufferedBytes(image.Buffer,range,image.ContentType),
                                etag,false,immutable,image.ContentType);
                        }
                        finally { HdDecodeSlots.Release(); }
                    }
                    // Stream videos & audio with bounded 2MB (open Range) / 4MB (explicit Range) chunk caps
                    // so 160MB+ 4K recordings never saturate WebView2 IPC or exhaust host memory.
                    var maxChunkBytes = isStreamingMedia || proxyType is not null
                        ? MediaFileResponse.DefaultMaxRangeChunkBytes
                        : 0L;
                    var rawFile = MediaFileResponse.Open(
                        mediaPath,
                        range,
                        detectImageType: rawContentType.StartsWith("image/", StringComparison.Ordinal),
                        bufferThumbnail: false,
                        maxChunkBytes: maxChunkBytes,
                        cancellation: cancellation);
                    return new ServedMedia(rawFile, etag, NotModified: false, Immutable: immutable, proxyType);
                }

                var cached = !retry || cachedOnly ? bridge.GetCachedThumbnail(path, size) : null;
                if (cachedOnly && size != 420) cached ??= bridge.GetCachedThumbnail(path, 420);
                if (cached is not null)
                    return OpenThumbnailWithHotCache(cached, range, ifNoneMatch, isHead, bypassHotCache: retry);
                if (cachedOnly || isHead || bridge.HasRecentThumbnailDecodeFailure(path, size)) return null;

                var cacheKey = bridge.GetThumbnailCacheKey(path, size);
                if (cacheKey is null) return null;
                var thumbnail = await ThumbnailDecodes.GetAsync(cacheKey, request!, stop =>
                    bridge.IsRecycling(path) ? null : bridge.GetThumbnail(path, size, verify: true, cancellation: stop))
                    .ConfigureAwait(false);
                cancellation.ThrowIfCancellationRequested();
                return thumbnail is null
                    ? null
                    : OpenThumbnailWithHotCache(thumbnail, range, ifNoneMatch, isHead, bypassHotCache: retry);
            }, cancellation);
            file = served?.Response;
            cancellation.ThrowIfCancellationRequested();
            if (served is null)
            {
                e.Response = NotFound(environment);
                return;
            }
            if (served.NotModified)
            {
                var notModifiedHeaders = BuildMediaHeaders(
                    thumbSize.HasValue ? "image/jpeg" : served.ContentType ?? ContentType(resolvedPath!),
                    served.Immutable,
                    served.ETag,
                    "Content-Length: 0");
                e.Response = environment.CreateWebResourceResponse(Stream.Null, 304, "Not Modified", notModifiedHeaders);
                return;
            }
            if (file is null)
            {
                e.Response = NotFound(environment);
                return;
            }

            var contentType = thumbSize.HasValue ? "image/jpeg" : served.ContentType ?? file.DetectedContentType ?? ContentType(resolvedPath!);
            var headers = BuildMediaHeaders(contentType, served.Immutable, served.ETag, file.Headers);
            e.Response = environment.CreateWebResourceResponse(isHead ? Stream.Null : file.Body, file.Status, file.Reason, headers);
            if (!isHead) file.TransferBodyOwnership();
        }
        catch (Exception) when (lifetime.IsCancellationRequested) { }
        catch (OperationCanceledException) when (cancellation.IsCancellationRequested)
        {
            e.Response = environment.CreateWebResourceResponse(Stream.Null, 499, "Client Closed Request", "Cache-Control: no-store");
        }
        catch (Exception) { e.Response = NotFound(environment); }
        finally
        {
            file?.Dispose();
            if (request is not null) bridge.ThumbnailRequests.End(requestId, request);
            try { deferral.Complete(); }
            catch (COMException) when (cancellation.IsCancellationRequested) { }
            catch (InvalidOperationException) when (cancellation.IsCancellationRequested) { }
        }
    }

    private sealed record HdResponse(Stream Body, long Length, string ContentType, byte[]? Buffer = null);

    private static async void RespondHdImageAsync(
        CoreWebView2Environment environment,
        DesktopBridge bridge,
        Func<string?> resolvePath,
        int maxEdge,
        bool isHead,
        CoreWebView2WebResourceRequestedEventArgs e,
        CancellationToken cancellation)
    {
        var deferral = e.GetDeferral();
        HdResponse? result = null;
        try
        {
            await HdDecodeSlots.WaitAsync(cancellation);
            try
            {
                result = await Task.Run(() =>
                {
                    var path = resolvePath();
                    return path is null || bridge.IsRecycling(path) ? null : GetHdImage(path, maxEdge, cancellation);
                }, cancellation);
            }
            finally
            {
                HdDecodeSlots.Release();
            }

            if (cancellation.IsCancellationRequested) return;
            if (result is null)
            {
                e.Response = NotFound(environment);
                return;
            }

            var headers = BuildMediaHeaders(result.ContentType, immutable: true, etag: null, $"Content-Length: {result.Length}");
            e.Response = environment.CreateWebResourceResponse(isHead ? Stream.Null : result.Body, 200, "OK", headers);
            if (!isHead) result = null; // ownership transferred to WebView2
        }
        catch (Exception) when (cancellation.IsCancellationRequested)
        {
            // The viewer has closed while the request was queued or decoding.
        }
        catch (Exception)
        {
            e.Response = NotFound(environment);
        }
        finally
        {
            result?.Body.Dispose();
            try { deferral.Complete(); }
            catch (COMException) when (cancellation.IsCancellationRequested) { }
            catch (InvalidOperationException) when (cancellation.IsCancellationRequested) { }
        }
    }

    internal static (int Width, int Height) ProbeImage(Stream source, long maxPixels)
    {
        if (source.Length > MaxSourceBytes)
            throw new InvalidOperationException(global::IRSnap.InterfaceLanguage.Text("图片文件超过解码大小限制。", "Image exceeds decoding limit."));
        var decoder = BitmapDecoder.Create(source, BitmapCreateOptions.DelayCreation, BitmapCacheOption.None);
        var frame = decoder.Frames.FirstOrDefault();
        if (frame is null || frame.PixelWidth <= 0 || frame.PixelHeight <= 0 ||
            (long)frame.PixelWidth * frame.PixelHeight > maxPixels)
            throw new InvalidOperationException(global::IRSnap.InterfaceLanguage.Text("图片像素超过解码限制或无法读取尺寸。", "Unsupported image size."));
        return (frame.PixelWidth, frame.PixelHeight);
    }

    private static HdResponse GetHdImage(string path, int maxEdge, CancellationToken cancellation)
    {
        var file = new FileInfo(path);
        var key = $"{path}|{file.LastWriteTimeUtc.Ticks}|{file.Length}|{maxEdge}";
        var cached = GetCachedPreview(key);
        if (cached is not null) return FromCache(cached);

        var source = new FileStream(path, FileMode.Open, FileAccess.Read, FileShare.ReadWrite | FileShare.Delete);
        var transferred = false;
        try
        {
            var length = source.Length;
            var extension = file.Extension.ToLowerInvariant();
            if (extension == ".svg" && length <= 1024 * 1024)
            {
                transferred = true;
                return new HdResponse(source, length, ContentType(path));
            }

            if (length > MaxSourceBytes) throw new InvalidOperationException(global::IRSnap.InterfaceLanguage.Text("图片文件超过解码大小限制。", "Image exceeds decoding limit."));
            var imageType = ImagePreviewDecoder.GetContentType(source);
            var bitmap = ImagePreviewDecoder.Decode(source, maxEdge, imageType, MaxHdSourcePixels);
            cancellation.ThrowIfCancellationRequested();
            var preserveAlpha = extension is ".tif" or ".tiff" || (imageType is "image/png" or "image/webp" || extension is ".gif" or ".apng") &&
                bitmap.Format.BitsPerPixel == 32;
            BitmapEncoder encoder = preserveAlpha ? new PngBitmapEncoder() : new JpegBitmapEncoder { QualityLevel = 92 };
            encoder.Frames.Add(BitmapFrame.Create(bitmap));
            using var output = new MemoryStream();
            encoder.Save(output);
            cancellation.ThrowIfCancellationRequested();
            if (output.Length > MaxHdCacheBytes)
                throw new InvalidOperationException(global::IRSnap.InterfaceLanguage.Text("高清预览超过输出大小限制。", "Preview exceeds output limit."));

            cached = new HdCacheItem(key, output.ToArray(), preserveAlpha ? "image/png" : "image/jpeg");
            lock (HdCacheLock)
            {
                if (!HdCacheMap.ContainsKey(key))
                {
                    HdCacheMap.Add(key, HdCacheLru.AddFirst(cached));
                    _hdCacheTotalBytes += cached.Bytes.Length;
                    while (HdCacheLru.Count > MaxHdCacheEntries || _hdCacheTotalBytes > MaxHdCacheBytes)
                    {
                        var oldest = HdCacheLru.Last!;
                        HdCacheLru.RemoveLast();
                        HdCacheMap.Remove(oldest.Value.Key);
                        _hdCacheTotalBytes -= oldest.Value.Bytes.Length;
                    }
                }
            }
            return FromCache(cached);
        }
        finally
        {
            if (!transferred) source.Dispose();
        }
    }

    private static HdCacheItem? GetCachedPreview(string key)
    {
        lock (HdCacheLock)
        {
            if (!HdCacheMap.TryGetValue(key, out var node)) return null;
            HdCacheLru.Remove(node);
            HdCacheLru.AddFirst(node);
            return node.Value;
        }
    }

    private static HdResponse FromCache(HdCacheItem item)
        => new(new MemoryStream(item.Bytes, writable: false), item.Bytes.Length, item.ContentType, item.Bytes);

    private static ServedMedia? OpenThumbnailWithHotCache(
        string cachePath, string? range, string? ifNoneMatch, bool isHead, bool bypassHotCache)
    {
        var info = new FileInfo(cachePath);
        if (!info.Exists || info.Length is < 4 or > WicThumbnailService.MaxCachedThumbnailBytes)
            return null;

        var writeTicks = info.LastWriteTimeUtc.Ticks;
        var length = info.Length;
        var etag = BuildETag(length, writeTicks);
        if (range is null && MatchesETag(ifNoneMatch, etag))
            return new ServedMedia(null, etag, NotModified: true, Immutable: true);

        if (!bypassHotCache && !isHead)
        {
            var hit = TryGetHotThumbnail(cachePath, writeTicks, length);
            if (hit is not null)
                return new ServedMedia(MediaFileResponse.FromBufferedBytes(hit.Bytes, range, "image/jpeg"), etag, NotModified: false, Immutable: true);
        }

        if (isHead)
            return new ServedMedia(MediaFileResponse.Open(cachePath, range, bufferThumbnail: false), etag, NotModified: false, Immutable: true);

        var bytes = File.ReadAllBytes(cachePath);
        if (bytes.Length is < 4 or > WicThumbnailService.MaxCachedThumbnailBytes)
            return null;
        PutHotThumbnail(new ThumbHotItem(cachePath, writeTicks, bytes.Length, etag, bytes));
        return new ServedMedia(MediaFileResponse.FromBufferedBytes(bytes, range, "image/jpeg"), etag, NotModified: false, Immutable: true);
    }

    private static ThumbHotItem? TryGetHotThumbnail(string cachePath, long writeTicks, long length)
    {
        lock (ThumbHotLock)
        {
            if (!ThumbHotMap.TryGetValue(cachePath, out var node)) return null;
            if (node.Value.WriteTicks != writeTicks || node.Value.Length != length)
            {
                ThumbHotLru.Remove(node);
                ThumbHotMap.Remove(cachePath);
                _thumbHotTotalBytes -= node.Value.Bytes.Length;
                return null;
            }
            ThumbHotLru.Remove(node);
            ThumbHotLru.AddFirst(node);
            return node.Value;
        }
    }

    private static void PutHotThumbnail(ThumbHotItem item)
    {
        if (item.Bytes.Length > MaxThumbHotBytes / 4) return;
        lock (ThumbHotLock)
        {
            if (ThumbHotMap.TryGetValue(item.CachePath, out var existing))
            {
                ThumbHotLru.Remove(existing);
                ThumbHotMap.Remove(item.CachePath);
                _thumbHotTotalBytes -= existing.Value.Bytes.Length;
            }
            var node = ThumbHotLru.AddFirst(item);
            ThumbHotMap[item.CachePath] = node;
            _thumbHotTotalBytes += item.Bytes.Length;
            while (ThumbHotLru.Count > MaxThumbHotEntries || _thumbHotTotalBytes > MaxThumbHotBytes)
            {
                var oldest = ThumbHotLru.Last!;
                ThumbHotLru.RemoveLast();
                ThumbHotMap.Remove(oldest.Value.CachePath);
                _thumbHotTotalBytes -= oldest.Value.Bytes.Length;
            }
        }
    }

    internal static string BuildETag(long length, long writeTicks)
        => MediaFileResponse.BuildETag(length, writeTicks);

    internal static bool MatchesETag(string? ifNoneMatch, string etag)
        => MediaFileResponse.MatchesETag(ifNoneMatch, etag);

    internal static string BuildMediaHeaders(string contentType, bool immutable, string? etag, string extraHeaders)
        => MediaFileResponse.BuildCacheHeaders(contentType, immutable, etag, CorsHeaders, extraHeaders);

    private static CoreWebView2WebResourceResponse NotFound(CoreWebView2Environment environment)
        => environment.CreateWebResourceResponse(Stream.Null, 404, "Not Found",
            CorsHeaders + "\r\nContent-Type: text/plain\r\nContent-Length: 0");

    private static Dictionary<string, string> ParseQuery(string query)
    {
        var result = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
        foreach (var part in query.TrimStart('?').Split('&', StringSplitOptions.RemoveEmptyEntries))
        {
            var pair = part.Split('=', 2);
            result[Uri.UnescapeDataString(pair[0])] = pair.Length > 1 ? Uri.UnescapeDataString(pair[1]) : "";
        }
        return result;
    }

    private static string ContentType(string path) => Path.GetExtension(path).ToLowerInvariant() switch
    {
        ".jpg" or ".jpeg" => "image/jpeg", ".png" => "image/png", ".webp" => "image/webp", ".gif" => "image/gif",
        ".tif" or ".tiff" => "image/tiff", ".ico" => "image/x-icon",
        ".bmp" => "image/bmp", ".avif" => "image/avif", ".svg" => "image/svg+xml", ".mp4" => "video/mp4", ".webm" => "video/webm",
        ".mov" => "video/quicktime", ".m4v" => "video/mp4", ".3gp" => "video/3gpp", ".mkv" => "video/x-matroska", ".avi" => "video/x-msvideo",
        ".mp3" => "audio/mpeg", ".wav" => "audio/wav", ".flac" => "audio/flac", ".m4a" => "audio/mp4",
        ".ogg" => "audio/ogg", _ => "application/octet-stream"
    };
}
