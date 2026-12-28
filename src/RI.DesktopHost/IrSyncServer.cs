using System.Collections.Concurrent;
using System.Diagnostics;
using System.Globalization;
using System.IO;
using System.Net;
using System.Net.NetworkInformation;
using System.Net.Sockets;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Http.Features;
using Microsoft.Extensions.Logging;

namespace RI.DesktopHost;

internal sealed record IrSyncConnection(string Ip, int Port, string Token, string DownloadToken, string PcName, string Directory);
internal sealed record IrSyncStatus(bool Connected, int Active, int Imported, long ReceivedBytes, double BytesPerSecond, IrSyncBatchStatus? Batch);
internal sealed record IrSyncFile(string RelativePath, long Size, long Mtime);
internal sealed record IrSyncCheck(string DeviceId, IrSyncFile[] Files);

internal sealed partial class IrSyncServer : IAsyncDisposable
{
    internal const string ApkFileName = "IR-Sync.apk";
    private const string DownloadPage = "/download";
    private const string DownloadFile = "/download/ir-sync.apk";

    internal static Stream OpenApk() => typeof(IrSyncServer).Assembly.GetManifestResourceStream("IR.DesktopHost.IR-Sync.apk")
        ?? throw new InvalidOperationException(global::IRSnap.InterfaceLanguage.Text("IR Sync 安装包资源缺失。", "IR Sync installer missing."));

    private const long MaximumFile = 64L * 1024 * 1024 * 1024;
    private const int MaximumCheck = 2 * 1024 * 1024;
    private static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web);
    private readonly WebApplication _app;
    private readonly PhoneImportService _import;
    private readonly string _root;
    private readonly CancellationTokenSource _stop = new();
    private readonly SemaphoreSlim _uploadSlots = new(4, 4);
    private readonly ConcurrentDictionary<PhoneFingerprint, byte> _inFlight = new();
    private readonly ConcurrentDictionary<string, Lazy<PhoneFingerprintIndex>> _fingerprints = new(StringComparer.Ordinal);
    private readonly ConcurrentDictionary<string, string> _targets = new(StringComparer.Ordinal);
    private readonly object _gate = new();
    private readonly object _directoryGate = new();
    private readonly List<PendingWrite> _writes = [];
    // A URL copied from the browser must never authorize uploads or API calls.
    private readonly string _downloadToken = Convert.ToHexStringLower(RandomNumberGenerator.GetBytes(24));
    private readonly string _token = Convert.ToHexStringLower(RandomNumberGenerator.GetBytes(24));
    private Task? _writeWorker;
    private bool _connected;
    private int _active;
    private int _imported;
    private long _bytes;
    private long _sampleBytes;
    private long _sampleTick = Stopwatch.GetTimestamp();
    private double _rate;

    private sealed record PendingWrite(string Root, string Name, PhoneImportStore.ImportedFile File,
        TaskCompletionSource Saved);

    private IrSyncServer(WebApplication app, PhoneImportService import, string id, string root)
    {
        _app = app;
        _import = import;
        Id = id;
        _root = root;
    }

    internal string Id { get; }
    internal IrSyncConnection Connection { get; private set; } = null!;
    internal IrSyncStatus Status
    {
        get
        {
            lock (_gate)
            {
                var elapsed = Stopwatch.GetElapsedTime(_sampleTick);
                var bytes = Interlocked.Read(ref _bytes);
                if (elapsed.TotalSeconds >= 0.4)
                {
                    _rate = (bytes - _sampleBytes) / elapsed.TotalSeconds;
                    _sampleBytes = bytes;
                    _sampleTick = Stopwatch.GetTimestamp();
                }
                return new(_connected, _active, _imported, bytes, _rate, _batch?.Read());
            }
        }
    }

    internal static async Task<IrSyncServer> Start(PhoneImportService import, string id, IPAddress? testAddress = null)
    {
        if (!Guid.TryParseExact(id, "N", out _)) throw new ArgumentException(global::IRSnap.InterfaceLanguage.Text("无效的 IR Sync 会话。", "Invalid IR Sync session."));
        var address = testAddress ?? LanAddress() ??
            throw new InvalidOperationException(global::IRSnap.InterfaceLanguage.Text("未找到可用的局域网 IPv4。请连接 Wi-Fi 或以太网。", "No local IPv4 address. Connect to Wi-Fi or Ethernet."));
        var root = import.ImportDestination;
        PhoneImportService.CheckImportRoot(root);
        var builder = WebApplication.CreateSlimBuilder(new WebApplicationOptions { Args = [], ContentRootPath = AppContext.BaseDirectory });
        builder.Logging.ClearProviders();
        builder.WebHost.ConfigureKestrel(options =>
        {
            options.AddServerHeader = false;
            options.Limits.MaxConcurrentConnections = 16;
            options.Limits.MaxRequestBodySize = MaximumFile;
            options.Limits.RequestHeadersTimeout = TimeSpan.FromSeconds(10);
            options.Limits.KeepAliveTimeout = TimeSpan.FromSeconds(20);
            options.Listen(address, 0);
        });
        var app = builder.Build();
        var server = new IrSyncServer(app, import, id, root);
        app.Run(server.Handle);
        try
        {
            await app.StartAsync();
            var port = new Uri(app.Urls.Single()).Port;
            server.Connection = new(address.ToString(), port, server._token, server._downloadToken, Environment.MachineName, root);
            return server;
        }
        catch
        {
            await app.DisposeAsync();
            throw;
        }
    }

    private static IPAddress? LanAddress() => NetworkInterface.GetAllNetworkInterfaces()
        .Where(item => item.OperationalStatus == OperationalStatus.Up &&
            item.NetworkInterfaceType is NetworkInterfaceType.Ethernet or NetworkInterfaceType.Wireless80211)
        .Where(item => !new[] { "virtual", "vethernet", "hyper-v", "vmware", "wsl", "wintun", "vpn", "tunnel" }
            .Any(word => (item.Name + " " + item.Description).Contains(word, StringComparison.OrdinalIgnoreCase)))
        .Select(item => item.GetIPProperties())
        .OrderByDescending(properties => properties.GatewayAddresses.Any(gateway =>
            gateway.Address.AddressFamily == AddressFamily.InterNetwork && !gateway.Address.Equals(IPAddress.Any)))
        .SelectMany(properties => properties.UnicastAddresses)
        .Select(item => item.Address)
        .FirstOrDefault(address => address.AddressFamily == AddressFamily.InterNetwork && IsPrivate(address));

    private static bool IsPrivate(IPAddress ip)
    {
        var bytes = ip.GetAddressBytes();
        return bytes.Length == 4 && (bytes[0] == 10 || (bytes[0] == 172 && bytes[1] is >= 16 and <= 31) ||
            (bytes[0] == 192 && bytes[1] == 168) || (bytes[0] == 169 && bytes[1] == 254));
    }

    private async Task Handle(HttpContext context)
    {
        var request = context.Request;
        var response = context.Response;
        response.Headers.CacheControl = "no-store";
        if (request.Path == DownloadPage || request.Path == DownloadFile)
        {
            await Download(context);
            return;
        }
        var authorization = request.Headers.Authorization.ToString();
        if (!authorization.StartsWith("Bearer ", StringComparison.OrdinalIgnoreCase) || !MatchesToken(authorization[7..], _token))
        {
            response.StatusCode = StatusCodes.Status401Unauthorized;
            return;
        }
        lock (_gate) _connected = true;
        using var linked = CancellationTokenSource.CreateLinkedTokenSource(_stop.Token, context.RequestAborted);
        var token = linked.Token;
        try
        {
            if (request.Path == "/api/ping" && HttpMethods.IsGet(request.Method))
            {
                await response.WriteAsJsonAsync(new { pcName = Environment.MachineName, directory = _root }, token);
            }
            else if (request.Path == "/api/sync-batch" && HttpMethods.IsPost(request.Method))
            {
                await BatchMessage(context, token);
            }
            else if (request.Path == "/api/check-fingerprints" && HttpMethods.IsPost(request.Method))
            {
                if (request.ContentLength is > MaximumCheck) { response.StatusCode = 413; return; }
                var body = context.Features.Get<IHttpMaxRequestBodySizeFeature>();
                if (body is { IsReadOnly: false }) body.MaxRequestBodySize = MaximumCheck;
                var check = await JsonSerializer.DeserializeAsync<IrSyncCheck>(request.Body, Json, token);
                if (check?.Files is not { Length: <= 4096 }) { response.StatusCode = 400; return; }
                var device = DeviceKey(check.DeviceId);
                lock (_gate) { if (_batch?.Phase=="checking") _batch.Touch(); }
                var index = ForDevice(device);
                var existing = new List<IrSyncFile>();
                foreach (var file in check.Files)
                {
                    var fingerprint = Validate(device, file);
                    lock (_gate) { if (index.ContainsExisting(fingerprint)) existing.Add(file); }
                }
                await response.WriteAsJsonAsync(new { existing }, token);
            }
            else if (request.Path == "/api/upload" && HttpMethods.IsPost(request.Method))
            {
                await Upload(context, token);
            }
            else response.StatusCode = 404;
        }
        catch (OperationCanceledException) when (token.IsCancellationRequested) { }
        catch (BadHttpRequestException ex) when (!response.HasStarted) { response.StatusCode = ex.StatusCode; }
        catch (Exception ex) when (ex is JsonException or ArgumentException or FormatException)
        {
            if (!response.HasStarted) response.StatusCode = 400;
        }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException or Microsoft.Data.Sqlite.SqliteException)
        {
            if (!response.HasStarted) response.StatusCode = 409;
        }
    }

    private static bool MatchesToken(string candidate, string expected) => candidate.Length == expected.Length &&
        CryptographicOperations.FixedTimeEquals(Encoding.UTF8.GetBytes(candidate), Encoding.ASCII.GetBytes(expected));

    private async Task Download(HttpContext context)
    {
        var request = context.Request;
        var response = context.Response;
        if (!HttpMethods.IsGet(request.Method))
        {
            response.Headers.Allow = "GET";
            response.StatusCode = StatusCodes.Status405MethodNotAllowed;
            return;
        }
        var values = request.Query["t"];
        if (_stop.IsCancellationRequested || values.Count != 1 || !MatchesToken(values.ToString(), _downloadToken))
        {
            response.StatusCode = StatusCodes.Status401Unauthorized;
            return;
        }

        response.Headers["Referrer-Policy"] = "no-referrer";
        response.Headers.XContentTypeOptions = "nosniff";
        using var linked = CancellationTokenSource.CreateLinkedTokenSource(_stop.Token, context.RequestAborted);
        try
        {
            if (request.Path == DownloadFile)
            {
                using var apk = OpenApk();
                response.ContentType = "application/vnd.android.package-archive";
                response.Headers.ContentDisposition = $"attachment; filename=\"{ApkFileName}\"";
                response.ContentLength = apk.Length;
                await apk.CopyToAsync(response.Body, linked.Token);
                return;
            }

            var agent = request.Headers.UserAgent.ToString();
            var inAppBrowser = agent.Contains("MicroMessenger", StringComparison.OrdinalIgnoreCase) ||
                agent.Contains("QQ/", StringComparison.OrdinalIgnoreCase) ||
                agent.Contains("MQQBrowser", StringComparison.OrdinalIgnoreCase);
            var url = $"{DownloadFile}?t={_downloadToken}";
            using var package = OpenApk();
            var apkSize = (package.Length / 1_000_000d).ToString("0.00", System.Globalization.CultureInfo.InvariantCulture);
            var title = global::IRSnap.InterfaceLanguage.Text("下载 IR Sync", "Download IR Sync");
            var label = global::IRSnap.InterfaceLanguage.Text("下载 APK", "Download APK");
            var lang = global::IRSnap.InterfaceLanguage.Code;
            var hint = inAppBrowser ? global::IRSnap.InterfaceLanguage.Text("点击右上角 → 在浏览器中打开，再下载。", "Open in a browser to download.") : global::IRSnap.InterfaceLanguage.Text("如果没有自动开始，请点击下方按钮。", "If the download doesn’t start, use the button below.");
            var autoDownload = inAppBrowser ? "" : $"<meta http-equiv=\"refresh\" content=\"1;url={url}\">";
            response.ContentType = "text/html; charset=utf-8";
            response.Headers.ContentSecurityPolicy = "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; frame-ancestors 'none'";
            await response.WriteAsync($$"""
                <!doctype html>
                <html lang="{{lang}}"><head><meta charset="utf-8">
                <meta name="viewport" content="width=device-width,initial-scale=1">
                {{autoDownload}}<title>{{title}}</title>
                <style>body{margin:12vh auto;padding:0 24px;max-width:28rem;font:1rem system-ui}a{display:inline-block;padding:.8rem 1.2rem;background:#163140;color:white;border-radius:.6rem;text-decoration:none}</style>
                </head><body><h1>{{title}}</h1><p>{{hint}}</p>
                <a href="{{url}}" download="{{ApkFileName}}">{{label}} · {{apkSize}} MB</a></body></html>
                """, linked.Token);
        }
        catch (OperationCanceledException) when (linked.IsCancellationRequested) { }
    }

    private async Task Upload(HttpContext context, CancellationToken token)
    {
        var request = context.Request;
        if (request.ContentLength is not long length ||
            !long.TryParse(request.Headers["X-IR-Mtime"].ToString(), NumberStyles.None, CultureInfo.InvariantCulture, out var mtime))
        {
            context.Response.StatusCode = 400;
            return;
        }
        var device = DeviceKey(request.Headers["X-IR-Device"].ToString());
        var path = Uri.UnescapeDataString(request.Headers["X-IR-Path"].ToString());
        var fingerprint = Validate(device, new IrSyncFile(path, length, mtime));
        Batch? batch = null;
        var id = request.Headers["X-IR-Batch"].ToString();
        lock (_gate)
        {
            if (id.Length > 0)
            {
                if (_batch is not { Phase:"receiving" } current || id != current.Id ||
                    current.Imported + current.Skipped >= current.Total)
                {
                    context.Response.StatusCode=409;
                    return;
                }
                batch = current;
                current.Touch();
            }
            else if (_batch is { Running:false }) _batch=null;
        }
        var index = ForDevice(device);
        bool exists;
        lock (_gate) exists = index.ContainsExisting(fingerprint);
        if (exists)
        {
            RecordReceipt(batch,true);
            await context.Response.WriteAsJsonAsync(new { imported = false, duplicate = true }, token);
            return;
        }
        if (!await _uploadSlots.WaitAsync(0, token))
        {
            context.Response.Headers.RetryAfter = "1";
            context.Response.StatusCode = 429;
            return;
        }
        if (!_inFlight.TryAdd(fingerprint, 0))
        {
            _uploadSlots.Release();
            context.Response.StatusCode = 409;
            return;
        }

        PhoneImportStore.ImportedFile? pending = null;
        Interlocked.Increment(ref _active);
        try
        {
            lock (_gate) exists = index.ContainsExisting(fingerprint);
            if (exists)
            {
                RecordReceipt(batch,true);
                await context.Response.WriteAsJsonAsync(new { imported = false, duplicate = true }, token);
                return;
            }
            var name = "IR Sync " + device[5..Math.Min(device.Length, 17)];
            string root;
            lock (_directoryGate)
            {
                if (!_targets.TryGetValue(device, out var target))
                {
                    PhoneImportService.CheckImportRoot(_root);
                    _targets[device] = target = PhoneImportService.DeviceDirectory(_root, name, device);
                }
                root = target;
            }
            var file = new PhoneFile(path, path, length, mtime, 0);
            pending = await _import.PrepareFile(root, file, fingerprint, (folder, stop) =>
                PhoneImportFiles.Stage(folder, length, (output, cancel) => Receive(request.Body, output, batch, cancel), stop), token);
            token.ThrowIfCancellationRequested();
            await Commit(root, name, pending);
            RecordReceipt(batch,false);
            pending = null;
            await context.Response.WriteAsJsonAsync(new { imported = true, duplicate = false }, token);
        }
        finally
        {
            if (pending is not null) PhoneImportFiles.TryDeleteOwned(pending.Path);
            _inFlight.TryRemove(fingerprint, out _);
            _uploadSlots.Release();
            Interlocked.Decrement(ref _active);
        }
    }

    private async Task Receive(Stream source, Stream destination, Batch? batch, CancellationToken token)
    {
        var buffer = System.Buffers.ArrayPool<byte>.Shared.Rent(256 * 1024);
        try
        {
            int count;
            while ((count = await source.ReadAsync(buffer.AsMemory(), token)) > 0)
            {
                await destination.WriteAsync(buffer.AsMemory(0, count), token);
                Interlocked.Add(ref _bytes, count);
                if (batch != null) {
                    Interlocked.Add(ref batch.ReceivedBytes, count);
                    batch.Touch();
                }
            }
        }
        finally { System.Buffers.ArrayPool<byte>.Shared.Return(buffer); }
    }

    private PhoneFingerprintIndex ForDevice(string key)
        => _fingerprints.GetOrAdd(key, id => new Lazy<PhoneFingerprintIndex>(() =>
            PhoneImportStore.ReadCompatibleFingerprints(id))).Value;

    private Task Commit(string root, string name, PhoneImportStore.ImportedFile file)
    {
        var saved = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        lock (_gate)
        {
            _writes.Add(new(root, name, file, saved));
            _writeWorker ??= Task.Run(FlushWrites);
        }
        return saved.Task;
    }

    private async Task FlushWrites()
    {
        while (true)
        {
            await Task.Delay(45);
            PendingWrite[] batch;
            lock (_gate)
            {
                if (_writes.Count == 0) { _writeWorker = null; return; }
                batch = _writes.ToArray();
                _writes.Clear();
            }
            foreach (var group in batch.GroupBy(item => (item.Root, item.Name)))
            {
                try
                {
                    PhoneImportStore.CommitBatch(group.Key.Root, group.Key.Name, group.Select(item => item.File).ToArray());
                    foreach (var item in group)
                    {
                        var index = ForDevice(item.File.Fingerprint.Device);
                        lock (_gate)
                        {
                            index.Add(item.File.Fingerprint, item.File.Path, sameClock: true);
                            _imported++;
                        }
                        item.Saved.SetResult();
                    }
                }
                catch (Exception ex)
                {
                    foreach (var item in group) item.Saved.TrySetException(ex);
                }
            }
        }
    }

    private static PhoneFingerprint Validate(string device, IrSyncFile? file)
    {
        if (file?.RelativePath is not { Length: > 0 and <= 560 } path || path.Contains('\\') ||
            path.Any(char.IsControl) || !PhoneImportRules.AllowMediaPath(path, true) ||
            file.Size is <= 0 or > MaximumFile || GalleryAssetTimes.ValidMilliseconds(file.Mtime) is null)
            throw new ArgumentException(global::IRSnap.InterfaceLanguage.Text("无效的相册路径或指纹。", "Invalid album path or fingerprint."));
        return new PhoneFingerprint(device, path, file.Size, file.Mtime);
    }

    private static string DeviceKey(string? id)
    {
        if (id is not { Length: >= 8 and <= 64 } || id.Any(ch => !char.IsAsciiLetterOrDigit(ch) && ch is not ('_' or '-')))
            throw new ArgumentException(global::IRSnap.InterfaceLanguage.Text("无效的设备标识。", "Invalid device ID."));
        return "sync:" + id;
    }

    public async ValueTask DisposeAsync()
    {
        await _stop.CancelAsync();
        using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(5));
        try { await _app.StopAsync(timeout.Token); }
        catch (OperationCanceledException) when (timeout.IsCancellationRequested) { }
        finally
        {
            await _app.DisposeAsync();
            _stop.Dispose();
        }
    }
}
