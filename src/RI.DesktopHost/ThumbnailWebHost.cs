using System.IO;
using System.Text.Json;
using Microsoft.Web.WebView2.Core;
using RI.Infrastructure.Imaging;

namespace RI.DesktopHost;

internal sealed class ThumbnailWebHost(CoreWebView2 webView)
{
    internal WebThumbnailCache? Current { get; private set; }

    private readonly HashSet<string> _retired = new(StringComparer.OrdinalIgnoreCase);

    internal bool Refresh()
    {
        var previous = Current;
        try
        {
            var next = MediaCacheSettings.GetWebCache();
            if (ReferenceEquals(previous, next)) return false;
            RetireCurrent();
            webView.SetVirtualHostNameToFolderMapping(next.Host, next.Directory, CoreWebView2HostResourceAccessKind.DenyCors);
            Current = next;
        }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException or ArgumentException
            or System.Runtime.InteropServices.COMException or InvalidOperationException)
        {
            RetireCurrent();
            App.Trace("缩略图缓存直读未启用：" + ex.GetType().Name);
        }
        return !ReferenceEquals(previous, Current);
    }

    private void RetireCurrent()
    {
        if (Current is not { } current) return;
        Current = null;
        if (_retired.Count == 0) webView.WebResourceRequested += RejectRetiredThumbnail;
        _retired.Add(current.Host);
        webView.AddWebResourceRequestedFilter($"https://{current.Host}/*", CoreWebView2WebResourceContext.All,
            CoreWebView2WebResourceRequestSourceKinds.Document);
        webView.ClearVirtualHostNameToFolderMapping(current.Host);
    }

    private void RejectRetiredThumbnail(object? sender, CoreWebView2WebResourceRequestedEventArgs args)
    {
        if (Uri.TryCreate(args.Request.Uri, UriKind.Absolute, out var url) && _retired.Contains(url.Host))
            args.Response = webView.Environment.CreateWebResourceResponse(Stream.Null, 410, "Gone", "Cache-Control: no-store");
    }

    private static readonly SemaphoreSlim PosterWriters = new(2);

    internal async Task<string?> SaveVideoPoster(JsonElement args, DesktopBridge bridge)
    {
        if (Current is not { } cache || args.ValueKind != JsonValueKind.Object ||
            !args.TryGetProperty("assetId", out var assetId) || !assetId.TryGetInt64(out var id) || id <= 0 ||
            !args.TryGetProperty("size", out var edge) || !edge.TryGetInt32(out var size) ||
            !args.TryGetProperty("revision", out var v) || v.ValueKind != JsonValueKind.String ||
            !args.TryGetProperty("jpeg", out var payload) || payload.ValueKind != JsonValueKind.String) return null;
        var revision = v.GetString()!;
        var encoded = payload.GetString()!;
        await PosterWriters.WaitAsync();
        try
        {
            if (!ReferenceEquals(cache, Current)) return null;
            var name = await Task.Run(() => bridge.StoreVideoPoster(id, revision, size, encoded, cache));
            return ReferenceEquals(cache, Current) && name is not null ? $"https://{cache.Host}/{name}" : null;
        }
        finally { PosterWriters.Release(); }
    }

    internal async Task<object?> Lookup(JsonElement args, DesktopBridge bridge)
    {
        if (Current is not { } cache || !args.TryGetProperty("sources", out var sources) ||
            sources.ValueKind != JsonValueKind.Array || sources.GetArrayLength() > 192) return null;

        var urls = sources.EnumerateArray().Where(item => item.ValueKind == JsonValueKind.String)
            .Select(item => item.GetString()!).ToArray();
        var hits = await Task.Run(() => bridge.GetCachedWebThumbnails(urls, cache));
        return ReferenceEquals(cache, Current) ? new { host = cache.Host, hits } : null;
    }
}
