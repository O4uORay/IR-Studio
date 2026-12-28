using System.Globalization;
using System.Net;
using System.Net.Http;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text.Json;
using System.Security.Cryptography;
using RI.DesktopHost;

internal static class IrSyncSmoke
{
    internal static async Task Run(string scratch)
    {
        var root = Path.Combine(scratch, "Phone");
        var service = new PhoneImportService(_ => (null, null));
        using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(12));
        var endpoint = await IrSyncServer.Start(service, Guid.NewGuid().ToString("N"), IPAddress.Loopback);
        using var client = new HttpClient { BaseAddress = new Uri($"http://127.0.0.1:{endpoint.Connection.Port}/") };
        try
        {
            using var denied = await client.GetAsync("api/ping", timeout.Token);
            Check(denied.StatusCode == HttpStatusCode.Unauthorized, "unauthorized caller is rejected");
            var query = "?t=" + endpoint.Connection.DownloadToken;
            using var pairingAsDownload = await client.GetAsync("download?t=" + endpoint.Connection.Token, timeout.Token);
            Check(pairingAsDownload.StatusCode == HttpStatusCode.Unauthorized, "pairing and download credentials are separate");
            using var restricted = new HttpRequestMessage(HttpMethod.Get, "api/ping");
            restricted.Headers.Authorization = new AuthenticationHeaderValue("Bearer", endpoint.Connection.DownloadToken);
            using var blocked = await client.SendAsync(restricted, timeout.Token);
            Check(blocked.StatusCode == HttpStatusCode.Unauthorized, "download access cannot authorize sync");
            using var deniedApiQuery = await client.GetAsync("api/ping" + query, timeout.Token);
            Check(deniedApiQuery.StatusCode == HttpStatusCode.Unauthorized, "query token never authorizes the API");
            using var deniedUploadQuery = await client.PostAsync("api/upload" + query, null, timeout.Token);
            Check(deniedUploadQuery.StatusCode == HttpStatusCode.Unauthorized, "query token cannot authorize uploads");
            using var deniedFingerprintQuery = await client.PostAsync("api/check-fingerprints" + query, null, timeout.Token);
            Check(deniedFingerprintQuery.StatusCode == HttpStatusCode.Unauthorized, "query token cannot authorize fingerprint requests");
            foreach (var route in new[] { "download", "download/ir-sync.apk" })
            {
                using var missing = await client.GetAsync(route, timeout.Token);
                using var invalidToken = await client.GetAsync(route + "?t=invalid", timeout.Token);
                Check(missing.StatusCode == HttpStatusCode.Unauthorized && invalidToken.StatusCode == HttpStatusCode.Unauthorized,
                    "download routes require a valid session token");
            }
            using var pageRequest = new HttpRequestMessage(HttpMethod.Get, "download" + query);
            pageRequest.Headers.UserAgent.ParseAdd("MicroMessenger/8.0");
            using var page = await client.SendAsync(pageRequest, timeout.Token);
            Check(page.IsSuccessStatusCode && (await page.Content.ReadAsStringAsync(timeout.Token)).Contains("在浏览器中打开"),
                "WeChat receives the browser handoff hint");
            using var apk = await client.GetAsync("download/ir-sync.apk" + query, timeout.Token);
            var apkBytes = await apk.Content.ReadAsByteArrayAsync(timeout.Token);
            using var manifest=typeof(IrSyncSmoke).Assembly.GetManifestResourceStream("IR.Tests.Inputs.json");
            using var expected=JsonDocument.Parse(manifest!);
            Check(apk.IsSuccessStatusCode && apk.Content.Headers.ContentType?.MediaType == "application/vnd.android.package-archive" &&
                apk.Content.Headers.ContentDisposition?.FileName?.Trim('"') == "IR-Sync.apk" &&
                apk.Content.Headers.ContentLength == apkBytes.Length && apkBytes.Length > 0 &&
                Convert.ToHexString(SHA256.HashData(apkBytes)) == expected.RootElement.GetProperty("src/RI.DesktopHost/Assets/IR-Sync.apk").GetString(),
                "downloaded package matches the validated APK byte for byte");
            client.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", endpoint.Connection.Token);
            using var ping = await client.GetAsync("api/ping", timeout.Token);
            Check(ping.IsSuccessStatusCode && (await ping.Content.ReadAsStringAsync(timeout.Token)).Contains("pcName"),
                "authorized ping returns receiver identity");

            const string id = "smoke-pixel";
            const string path = "DCIM/旅行 相册/Clip 1.mp4";
            var stamp = new DateTimeOffset(2024, 5, 7, 8, 0, 0, TimeSpan.Zero);
            var payload = new byte[512 * 1024];
            Random.Shared.NextBytes(payload);
            var info = new IrSyncFile(path, payload.Length, stamp.ToUnixTimeMilliseconds());
            Check(await CheckCount() == 0, "new asset is absent");
            using (var invalid = await Upload("DCIM/../outside.mp4"))
                Check(invalid.StatusCode == HttpStatusCode.BadRequest, "path traversal is rejected");
            using (var sent = await Upload(path)) Check(sent.IsSuccessStatusCode, "raw stream is received and committed");
            Check(await CheckCount() == 1, "the fingerprint is recognized after commit");
            using (var duplicate = await Upload(path))
                Check((await duplicate.Content.ReadAsStringAsync(timeout.Token)).Contains("\"duplicate\":true"),
                    "repeat upload returns duplicate");
            var copies = Directory.GetFiles(root, "*.mp4", SearchOption.AllDirectories);
            Check(copies.Length == 1 && File.ReadAllBytes(copies[0]).SequenceEqual(payload) &&
                File.GetLastWriteTimeUtc(copies[0]) == stamp.UtcDateTime, "received bytes and original mtime are preserved");
            Check(!Directory.EnumerateFiles(root, "*.part", SearchOption.AllDirectories).Any(),
                "no staging parts remain");
            Check(endpoint.Status is { Connected: true, Imported: 1 } && endpoint.Status.ReceivedBytes == payload.Length,
                "status reflects exact committed count and received bytes");
            var stored = PhoneImportStore.ReadIndexedAssets().Single(pair => pair.Value.Device == "sync:" + id);
            var time = GalleryAssetTimes.Calibrate([stored.Key]).Single();
            Check(time.CaptureSortAt == stamp.ToUnixTimeMilliseconds() &&
                GalleryAssetTimes.Load()[stored.Key].CaptureSortAt == time.CaptureSortAt,
                "time calibration persists original capture sort time");

            async Task Batch(string batch,string phase,int skip=0,long bytes=0)
            {
                using var message=await client.PostAsJsonAsync("api/sync-batch",
                    new {id=batch,phase,total=2,skipped=skip,bytes},timeout.Token);
                message.EnsureSuccessStatusCode();
            }
            var transfer=Guid.NewGuid().ToString("N");
            await Batch(transfer,"start");
            await Batch(transfer,"ready",1,payload.Length);
            Check(endpoint.Status.Batch is { Phase:"receiving", Skipped:1, Imported:0 }, "checked duplicates reported");
            client.DefaultRequestHeaders.Add("X-IR-Batch",transfer);
            using (var sent = await Upload("DCIM/旅行 相册/Clip 2.mp4")) sent.EnsureSuccessStatusCode();
            client.DefaultRequestHeaders.Remove("X-IR-Batch");
            await Batch(transfer,"complete");
            Check(endpoint.Status.Batch is { Phase:"complete", Imported:1, Skipped:1 } receipt &&
                receipt.ReceivedBytes==payload.Length,"only acknowledge confirmed commits");
            foreach(var phase in new[]{"canceled","failed","complete"})
            {
                var other=Guid.NewGuid().ToString("N");
                await Batch(other,"start");
                await Batch(other,"ready",0,payload.Length);
                await Batch(other,phase);
                Check(endpoint.Status.Batch?.Phase==(phase=="canceled"?"canceled":"failed"),
                    "missing items cannot produce a success receipt");
            }

            async Task<int> CheckCount()
            {
                using var result = await client.PostAsJsonAsync("api/check-fingerprints", new IrSyncCheck(id, [info]), timeout.Token);
                result.EnsureSuccessStatusCode();
                using var data = JsonDocument.Parse(await result.Content.ReadAsStringAsync(timeout.Token));
                return data.RootElement.GetProperty("existing").GetArrayLength();
            }

            async Task<HttpResponseMessage> Upload(string relative)
            {
                using var request = new HttpRequestMessage(HttpMethod.Post, "api/upload") { Content = new ByteArrayContent(payload) };
                request.Headers.Add("X-IR-Device", id);
                request.Headers.Add("X-IR-Path", Uri.EscapeDataString(relative));
                request.Headers.Add("X-IR-Mtime", info.Mtime.ToString(CultureInfo.InvariantCulture));
                return await client.SendAsync(request, timeout.Token);
            }
        }
        finally { await endpoint.DisposeAsync(); }

        try
        {
            using var response = await client.GetAsync("download/ir-sync.apk?t=" + endpoint.Connection.DownloadToken, timeout.Token);
            throw new InvalidOperationException("IR Sync listener was still reachable after stop.");
        }
        catch (HttpRequestException) { }
        Console.WriteLine("IR_SYNC=PASS (real HTTP, auth, dedup, streaming, mtime, path guard and shutdown)");
    }

    private static void Check(bool condition, string description)
    {
        if (!condition) throw new InvalidOperationException("IR Sync check failed: " + description);
    }
}
