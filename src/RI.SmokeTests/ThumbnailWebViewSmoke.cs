using System.IO;
using System.Text;
using System.Text.Json;
using System.Windows;
using System.Windows.Interop;
using System.Windows.Media;
using System.Windows.Media.Imaging;
using System.Windows.Threading;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.Wpf;
using RI.DesktopHost;
using RI.Infrastructure.Data;
using RI.Infrastructure.Imaging;

internal static class ThumbnailWebViewSmoke
{
    internal static int SeedCandidate(string path)
    {
        var root = TestWorkspacePaths.ValidatePath(TestWorkspacePaths.ScratchRoot, path);
        if (Directory.Exists(root)) throw new IOException("Expected a new isolated fixture directory.");
        Directory.CreateDirectory(root);
        File.WriteAllText(Path.Combine(root, ".ir-studio-isolated-test"), "gallery smoke");
        Environment.SetEnvironmentVariable("RI_DATA_DIR", root);
        DatabaseFactory.Initialize();
        var library = new LibraryRepository();
        var assets = Directory.CreateDirectory(Path.Combine(root, "assets")).FullName;
        var folder = library.AddFolder(assets);
        var fixture = Path.Combine(root, "fixture.jpg");
        MakeSource(fixture);
        foreach (var name in new[] { "portrait", "mixed", "pixiv" })
        {
            var subfolder = Directory.CreateDirectory(Path.Combine(assets, name)).FullName;
            for (var i = 1; i <= 63; i++)
            {
                var image = Path.Combine(subfolder, $"gallery-{i:D2}.jpg");
                File.Copy(fixture, image);
                library.UpsertImage(new RI.Core.Entities.ImageItem {
                    FolderId = folder.Id, Path = image, FileName = Path.GetFileName(image), Extension = ".jpg",
                    Width = 957, Height = 1275, SizeBytes = new FileInfo(image).Length,
                    ModifiedAt = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds()
                });
            }
        }
        Console.WriteLine("GALLERY_CANDIDATE_SEEDED=189");
        return 0;
    }

    internal static int SeedLargeGallery(string path)
    {
        var root = TestWorkspacePaths.ValidatePath(TestWorkspacePaths.ScratchRoot, path);
        if (Directory.Exists(root)) throw new IOException("Expected a new isolated fixture directory.");
        Directory.CreateDirectory(root);
        File.WriteAllText(Path.Combine(root, ".ir-studio-isolated-test"), "large gallery");
        Environment.SetEnvironmentVariable("RI_DATA_DIR", root);
        DatabaseFactory.Initialize();
        var library = new LibraryRepository();
        var small = Directory.CreateDirectory(Path.Combine(root, "warmup")).FullName;
        var large = Directory.CreateDirectory(Path.Combine(root, "large-gallery")).FullName;
        var smallId = library.AddFolder(small).Id;
        var largeId = library.AddFolder(large).Id;
        using var image = new SkiaSharp.SKBitmap(96, 64);
        image.Erase(SkiaSharp.SKColors.SteelBlue);
        using var encoded = image.Encode(SkiaSharp.SKEncodedImageFormat.Jpeg, 86);
        var bytes = encoded.ToArray();
        using var db = DatabaseFactory.Open();
        using var tx = db.BeginTransaction();
        using var insert = db.CreateCommand();
        insert.Transaction = tx;
        insert.CommandText = """
            INSERT INTO images(path,file_name,ext,size_bytes,mtime,width,height,folder_id,status,indexed_at)
            VALUES($path,$name,'.jpg',$size,$mtime,96,64,$folder,0,$mtime)
            """;
        var file = insert.Parameters.AddWithValue("$path", "");
        var name = insert.Parameters.AddWithValue("$name", "");
        var length = insert.Parameters.AddWithValue("$size", bytes.Length);
        var mtime = insert.Parameters.AddWithValue("$mtime", 0L);
        var folder = insert.Parameters.AddWithValue("$folder", smallId);
        const int count = 20020;
        var thumbnails = new WicThumbnailService();
        for (var i = 0; i < count + 6; i++)
        {
            var inLarge = i < count;
            var filename = $"asset-{i:D5}.jpg";
            var diskPath = Path.Combine(inLarge ? large : small, filename);
            File.WriteAllBytes(diskPath, bytes);
            var stamp = File.GetLastWriteTimeUtc(diskPath).Ticks;
            file.Value = diskPath;
            name.Value = filename;
            length.Value = bytes.Length;
            mtime.Value = stamp;
            folder.Value = inLarge ? largeId : smallId;
            insert.ExecuteNonQuery();
        }
        tx.Commit();
        foreach (var filePath in Directory.EnumerateFiles(large).Order(StringComparer.Ordinal).Take(48)
            .Concat(Directory.EnumerateFiles(large).OrderDescending(StringComparer.Ordinal).Take(48)))
        {
            thumbnails.GetOrCreateThumbnail(filePath, 640);
            thumbnails.GetOrCreateThumbnail(filePath, 800);
        }
        foreach (var filePath in Directory.EnumerateFiles(small)) thumbnails.GetOrCreateThumbnail(filePath, 640);
        Console.WriteLine($"BATCH_TWO_LARGE_GALLERY_SEEDED={count}");
        return 0;
    }

    internal static int Run()
    {
        using var run = TestRunDirectory.Create("thumbnail-webview");
        var data = Directory.CreateDirectory(Path.Combine(run.Root, "data")).FullName;
        Environment.SetEnvironmentVariable("RI_DATA_DIR", data);
        if (!string.Equals(DatabaseFactory.DataDirectory, data, StringComparison.OrdinalIgnoreCase))
            throw new InvalidOperationException("The database did not resolve to the isolated test subdirectory.");
        DatabaseFactory.Initialize();
        var result = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        var thread = new Thread(() =>
        {
            var dispatcher = Dispatcher.CurrentDispatcher;
            dispatcher.InvokeAsync(async () =>
            {
                try { await Verify(run.Root); result.SetResult(); }
                catch (Exception error) { result.SetException(error); }
                finally { dispatcher.BeginInvokeShutdown(DispatcherPriority.Normal); }
            });
            Dispatcher.Run();
        }) { IsBackground = true };
        thread.SetApartmentState(ApartmentState.STA);
        thread.Start();
        result.Task.GetAwaiter().GetResult();
        thread.Join();
        Console.WriteLine("THUMBNAIL_WEBVIEW=PASS");
        return 0;
    }

    private static async Task Verify(string root)
    {
        // The controller runs inside a non-activating HWND. It never opens the production window.
        using var native = new HwndSource(new HwndSourceParameters("IR thumbnail smoke")
        {
            WindowStyle = unchecked((int)0x80000000),
            ExtendedWindowStyle = 0x08000080,
            Width = 900, Height = 650
        });
        using var view = new WebView2 { Width = 900, Height = 650 };
        native.RootVisual = view;
        var environment = await CoreWebView2Environment.CreateAsync(userDataFolder: Path.Combine(root, "webview"))
            .WaitAsync(TimeSpan.FromSeconds(12));
        var browserExited = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        environment.BrowserProcessExited += (_, _) => browserExited.TrySetResult();
        try
        {
            await view.EnsureCoreWebView2Async(environment).WaitAsync(TimeSpan.FromSeconds(12));
            var core = view.CoreWebView2;
            var bridge = new DesktopBridge(null!);
            var detach = LocalMediaRequests.Attach(core, bridge);
            try
            {
                var requests = 0;
                core.WebResourceRequested += (_, args) =>
                {
                    if (args.Request.Uri.StartsWith("https://ir-media.local/asset?", StringComparison.Ordinal)) requests++;
                };
                var host = new ThumbnailWebHost(core);
                host.Refresh();
                core.WebMessageReceived += async (_, args) =>
                {
                    using var message = JsonDocument.Parse(args.WebMessageAsJson);
                    if (message.RootElement.ValueKind != JsonValueKind.Object ||
                        !message.RootElement.TryGetProperty("benchmarkLookup", out var id)) return;
                    var hits = await host.Lookup(message.RootElement, bridge);
                    core.PostWebMessageAsJson(JsonSerializer.Serialize(new { benchmarkReply = id.GetInt32(), hits }));
                };
                var cache = host.Current ?? throw new InvalidOperationException("Virtual host mapping is unavailable.");
                await Navigate(core);

                var file = Path.Combine(root, "source.jpg");
                MakeSource(file);
                var address = Address(file);
                Require(bridge.GetCachedWebThumbnails([address], cache).Count == 0, "cold lookup must miss");
                Require(await Image(core, address), "normal C# route generates and loads missing thumbnail");
                var hot = bridge.GetCachedWebThumbnails([address], cache)[address];
                Require(File.Exists(Path.Combine(cache.Directory, hot)), "lookup returns an atomically committed JPEG");
                var direct = $"https://{cache.Host}/{hot}";
                var before = requests;
                Require(await Image(core, direct), "DenyCors permits a cross-origin image element");
                Require(requests == before, "direct image bypasses C# resource handler");

                await Navigate(core,appOrigin:true);
                await VerifyVideoPoster(core, root, host, bridge, cache, () => requests);
                await Benchmark(core, bridge, cache, file, () => requests);

                var chosen = Path.Combine(root, "alternate");
                Directory.CreateDirectory(chosen);
                MediaCacheSettings.Choose(chosen);
                Require(host.Refresh(), "switching cache roots changes the mapping");
                await Navigate(core);
                var next = host.Current ?? throw new InvalidOperationException("Alternate cache mapping unavailable.");
                Require(cache.Host != next.Host && !await Image(core, direct), "directory changes immediately retire the previous URL");
                Require(await Image(core, address + "&case=alternate"), "cache miss still generates after rebinding");
                var replacement = $"https://{next.Host}/{bridge.GetCachedWebThumbnails([address], next)[address]}";
                Require(await Image(core, replacement), "alternate cache mapping reads the newly committed JPEG");
                MediaCacheSettings.Inspect(true);
                Require(host.Refresh(), "clearing the cache changes the mapping");
                await Navigate(core);
                Require(host.Current is { } cleared && cleared.Host != next.Host && !await Image(core, replacement),
                    "clear invalidates the previous generation");
                Require(!Directory.EnumerateFiles(next.Directory).Any(), "clear removes committed browser JPEGs");
                using var cancelled = new CancellationTokenSource();
                cancelled.Cancel();
                try
                {
                    new WicThumbnailService().GetOrCreateThumbnail(file, 800, false, cancelled.Token);
                    throw new InvalidOperationException("Pre-cancelled decode must throw.");
                }
                catch (OperationCanceledException) { }
                using (File.Open(file, FileMode.Open, FileAccess.Read, FileShare.None))
                    Require(!Directory.EnumerateFiles(next.Root, "*.tmp").Any(), "cancellation leaks neither source handles nor partial JPEGs");
                await VerifyGallery(core, root, file, host, bridge);
            }
            finally { detach(); }
        }
        finally
        {
            view.Dispose();
            try { await browserExited.Task.WaitAsync(TimeSpan.FromSeconds(8)); }
            catch (TimeoutException) { }
        }
    }

    private static async Task VerifyGallery(CoreWebView2 core, string root, string source, ThumbnailWebHost host, DesktopBridge bridge)
    {
        var json = new JsonSerializerOptions(JsonSerializerDefaults.Web);
        var fixtures = Enumerable.Range(1, 63).Select(i =>
        {
            var path = Path.Combine(root, $"gallery-{i}.jpg");
            File.Copy(source, path);
            if (i <= 8 && i % 2 == 0) new WicThumbnailService().GetOrCreateThumbnail(path, 640);
            return new
            {
                id = i,
                path,
                name = Path.GetFileName(path),
                extension = ".jpg",
                kind = "image",
                width = 957,
                height = 1275,
                sizeBytes = new FileInfo(path).Length,
                timeCalibrated = true,
                thumbUrl = Address(path).Replace("&thumb=640", "&thumb=420&v=1"),
            };
        }).ToArray();
        var snapshot = new
        {
            assets = fixtures, folders = Array.Empty<object>(), promptGroups = Array.Empty<object>(), prompts = Array.Empty<object>(),
            models = Array.Empty<object>(), workflows = Array.Empty<object>(), comfyAssetPaths = Array.Empty<string>(),
            recentAssetPaths = Array.Empty<string>(), theme = "dark", uiPreferences = new { thumbnailSize = 190 },
            counts = new { all = fixtures.Length, image = fixtures.Length, video = 0, audio = 0, favorite = 0, trash = 0, untagged = fixtures.Length }
        };

        async void Reply(object? _, CoreWebView2WebMessageReceivedEventArgs args)
        {
            try
            {
                using var message = JsonDocument.Parse(args.WebMessageAsJson);
                var request = message.RootElement;
                if (request.ValueKind != JsonValueKind.Object) return;
                if (request.TryGetProperty("thumbnailRequest", out var rid))
                {
                    if (Guid.TryParseExact(rid.GetString(), "N", out var key))
                        bridge.ThumbnailRequests.Signal(key, request.GetProperty("priority").GetInt32());
                    return;
                }
                if (!request.TryGetProperty("id", out var id)) return;
                var method = request.GetProperty("method").GetString();
                var result = method switch
                {
                    "getSnapshot" => snapshot,
                    "thumbnailCacheLookup" => await host.Lookup(request.GetProperty("args"), bridge),
                    _ => null
                };
                core.PostWebMessageAsJson(JsonSerializer.Serialize(new { id = id.GetString(), result }, json));
            }
            catch (Exception error) { Console.WriteLine("GALLERY_BRIDGE_ERROR=" + error.Message); }
        }

        using var embedded = typeof(MainWindow).Assembly.GetManifestResourceStream("IR.DesktopHost.Web.index.html")!;
        using var reader = new StreamReader(embedded);
        var html = await reader.ReadToEndAsync();
        var head = html.IndexOf("</head>", StringComparison.OrdinalIgnoreCase);
        html = html.Insert(head, """
            <script>
            window.gallerySmokeErrors = [];
            addEventListener('error', e => window.gallerySmokeErrors.push(String(e.message ?? e.type)));
            addEventListener('unhandledrejection', e => window.gallerySmokeErrors.push(String(e.reason)));
            </script>
            """);
        core.WebMessageReceived += Reply;
        try
        {
            await Navigate(core, html,appOrigin:true);
            const string probe = """
                (() => {
                    const scroll = document.querySelector('.cs-canvas-scroll');
                    const viewport = scroll?.getBoundingClientRect();
                    const cards = Array.from(document.querySelectorAll('.cs-gallery-card')).filter(card => {
                        const rect = card.getBoundingClientRect();
                        return viewport && rect.bottom > viewport.top && rect.top < viewport.bottom;
                    });
                    const ready = cards.filter(card => card.querySelector('img[data-thumb-ready="1"]')?.naturalWidth > 0);
                    return { cards: cards.length, ready: ready.length, scrollTop: scroll?.scrollTop ?? 0,
                        errors: window.gallerySmokeErrors.slice(0, 8) };
                })()
                """;
            await WaitForFrames("startup", false);
            await core.ExecuteScriptAsync("""
                void (async () => {
                    const scroll = document.querySelector('.cs-canvas-scroll');
                    for (const fraction of [0.9, 0.1, 0.7, 0.25, 0.95, 0.1, 0.7, 0.3, 0.9]) {
                        scroll.scrollTop = (scroll.scrollHeight - scroll.clientHeight) * fraction;
                        await new Promise(resolve => setTimeout(resolve, 20));
                    }
                })()
                """);
            await WaitForFrames("rapid scroll", true);

            async Task WaitForFrames(string stage, bool scrolled)
            {
                string state = "";
                for (var attempt = 0; attempt < 35; attempt++)
                {
                    await Task.Delay(150);
                    state = await core.ExecuteScriptAsync(probe);
                    using var observation = JsonDocument.Parse(state);
                    var stateData = observation.RootElement;
                    var cards = stateData.GetProperty("cards").GetInt32();
                    if (cards >= 4 && stateData.GetProperty("ready").GetInt32() == cards &&
                        stateData.GetProperty("errors").GetArrayLength() == 0 &&
                        (!scrolled || stateData.GetProperty("scrollTop").GetDouble() > 0))
                    {
                        Console.WriteLine("GALLERY_EMBEDDED_WEBVIEW=PASS " + stage + " " + state);
                        return;
                    }
                }
                throw new InvalidOperationException("The embedded gallery never rendered thumbnails after " + stage + ": " + state);
            }
        }
        finally { core.WebMessageReceived -= Reply; }
    }

    private static async Task Navigate(CoreWebView2 core, string html = Html,bool appOrigin=false)
    {
        var ready = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        void Finish(object? _, CoreWebView2NavigationCompletedEventArgs args)
        {
            if (args.IsSuccess) ready.TrySetResult();
            else ready.TrySetException(new InvalidOperationException(args.WebErrorStatus.ToString()));
        }
        core.NavigationCompleted += Finish;
        try
        {
            if(!appOrigin) core.NavigateToString(html);
            else {
            var folder = Directory.CreateDirectory(Path.Combine(Path.GetTempPath(),"origin")).FullName;
            var file=Guid.NewGuid().ToString("N")+".html";
            File.WriteAllText(Path.Combine(folder,file),html);
            core.SetVirtualHostNameToFolderMapping("ir-app.local",folder,CoreWebView2HostResourceAccessKind.Deny);
            core.Navigate("https://ir-app.local/"+file);
            }
            await ready.Task.WaitAsync(TimeSpan.FromSeconds(8));
        }
        finally { core.NavigationCompleted -= Finish; }
    }

    private static async Task Benchmark(CoreWebView2 core, DesktopBridge bridge, WebThumbnailCache cache, string file,
        Func<int> requestCount)
    {
        var sampleFiles = Enumerable.Range(0, 24).Select(i => Path.Combine(Path.GetDirectoryName(file)!, $"sample-{i}.jpg")).ToArray();
        var lookupFiles = sampleFiles.Select(path => path + ".jpg").ToArray();
        foreach (var sample in sampleFiles.Concat(lookupFiles)) File.Copy(file, sample);
        var addresses = sampleFiles.Select(Address).ToArray();
        var encoded = JsonSerializer.Serialize(addresses);
        var lookupUrls = JsonSerializer.Serialize(lookupFiles.Select(Address).ToArray());
        await Measure(core, "cold-generation", "host", 24, $"benchmark({encoded}, false)", requestCount);
        await Measure(core, "cold-generation", "lookup+host", 24, $"benchmark({lookupUrls}, true)", requestCount);
        Require(bridge.GetCachedWebThumbnails(addresses, cache).Count == addresses.Length, "all cold fixtures were generated");

        var freshAddresses = JsonSerializer.Serialize(addresses.Select(url => url + "&case=warm").ToArray());
        await Measure(core, "hot-hit", "host", 24, $"benchmark({freshAddresses}, false)", requestCount);
        await Measure(core, "hot-hit", "lookup+mapped", 0, $"benchmark({freshAddresses}, true)", requestCount);
        var target = JsonSerializer.Serialize(Address(file));
        await Measure(core, "fast-flip", "sequential-cancel", null, $"benchmarkFlip({encoded}, {target}, false)", requestCount);
        await Measure(core, "fast-flip", "batched-cancel", null, $"benchmarkFlip({encoded}, {target}, true)", requestCount);
    }

    private static async Task Measure(CoreWebView2 core, string scenario, string route, int? expectedRequests,
        string expression, Func<int> requestCount)
    {
        var before = requestCount();
        var samples = await Script<double[]>(core, expression);
        Require(samples is { Length: > 0 }, "all trace images decode");
        Array.Sort(samples!);
        var count = requestCount() - before;
        if (expectedRequests.HasValue) Require(count == expectedRequests, "WebView2 callback count for " + route);
        Console.WriteLine(JsonSerializer.Serialize(new
        {
            scenario, route, requests = count, n = samples!.Length,
            p50 = samples[(int)Math.Ceiling(samples.Length * .50) - 1],
            p95 = samples[(int)Math.Ceiling(samples.Length * .95) - 1]
        }));
    }

    private static async Task<bool> Image(CoreWebView2 core, string url) =>
        await Script<bool>(core, $"single({JsonSerializer.Serialize(url)})");

    private static async Task<T> Script<T>(CoreWebView2 core, string expression)
    {
        var result = new TaskCompletionSource<T>(TaskCreationOptions.RunContinuationsAsynchronously);
        void Reply(object? _, CoreWebView2WebMessageReceivedEventArgs args)
        {
            try
            {
                using var reply = JsonDocument.Parse(args.WebMessageAsJson);
                if (reply.RootElement.ValueKind != JsonValueKind.Object)
                    result.TrySetResult(reply.RootElement.Deserialize<T>()!);
            }
            catch (Exception error) { result.TrySetException(error); }
        }
        core.WebMessageReceived += Reply;
        try
        {
            await core.ExecuteScriptAsync($"void {expression}.then(result => chrome.webview.postMessage(result), () => chrome.webview.postMessage(null))");
            return await result.Task.WaitAsync(TimeSpan.FromSeconds(18));
        }
        finally { core.WebMessageReceived -= Reply; }
    }

    private static async Task VerifyVideoPoster(CoreWebView2 core, string root, ThumbnailWebHost host,
        DesktopBridge bridge, WebThumbnailCache cache, Func<int> requests)
    {
        var videos = Directory.CreateDirectory(Path.Combine(root, "video-fixtures")).FullName;
        var path = Path.Combine(videos, "range-fixture.mp4");
        var bytes = Enumerable.Range(0, 4096).Select(i => (byte)(i % 251)).ToArray();
        await File.WriteAllBytesAsync(path, bytes);
        var library = new LibraryRepository();
        var folder = library.AddFolder(videos);
        var stamp = File.GetLastWriteTimeUtc(path).Ticks;
        var assetId = library.UpsertImage(new RI.Core.Entities.ImageItem
        {
            FolderId = folder.Id, Path = path, FileName = Path.GetFileName(path), Extension = ".mp4",
            SizeBytes = bytes.Length, ModifiedAt = stamp
        });
        var thumb640 = Address(path) + "&v=" + stamp;
        var thumb800 = thumb640.Replace("thumb=640", "thumb=800", StringComparison.Ordinal);
        var mediaUrl = thumb640.Replace("&thumb=640", "", StringComparison.Ordinal);
        var mediaJson = JsonSerializer.Serialize(mediaUrl);
        var range = await Script<string>(core, $$"""
            (async () => {
              const r = await fetch({{mediaJson}}, { headers: { Range: 'bytes=2040-2055' } });
              const invalid = await fetch({{mediaJson}}, { headers: { Range: 'bytes=4096-' } });
              return JSON.stringify([r.status, r.headers.get('Content-Range'), r.headers.get('Content-Length'),
                [...new Uint8Array(await r.arrayBuffer())], invalid.status, invalid.headers.get('Content-Range')]);
            })()
            """);
        var expected = JsonSerializer.Serialize(new object[] { 206, "bytes 2040-2055/4096", "16",
            bytes.Skip(2040).Take(16).Select(value => (int)value), 416, "bytes */4096" });
        Require(range == expected, $"valid video range must return the exact bytes and 206, invalid gets 416: {range}");

        using var pixels = new SkiaSharp.SKBitmap(800, 450);
        pixels.Erase(SkiaSharp.SKColors.DarkOrange);
        using var jpeg = pixels.Encode(SkiaSharp.SKEncodedImageFormat.Jpeg, 75);
        var encoded = Convert.ToBase64String(jpeg.ToArray());
        JsonElement Payload(long revision, string payload) => JsonSerializer.SerializeToElement(new
        {
            assetId, revision = revision.ToString(System.Globalization.CultureInfo.InvariantCulture), size = 640, jpeg = payload
        });
        Require(bridge.GetCachedWebThumbnails([thumb640, thumb800], cache).Count == 0, "video poster starts cold");
        Require(await host.SaveVideoPoster(Payload(stamp - 1, encoded), bridge) is null, "stale revision cannot write a poster");
        Require(await host.SaveVideoPoster(Payload(stamp, "bm90LWpwZWc="), bridge) is null, "invalid JPEG cannot write a poster");
        var direct = await host.SaveVideoPoster(Payload(stamp, encoded), bridge);
        Require(ReferenceEquals(cache, host.Current), "poster commit keeps the current mapping generation");
        var hits = bridge.GetCachedWebThumbnails([thumb640, thumb800], cache);
        Require(hits.Count == 2 && direct == $"https://{cache.Host}/{hits[thumb640]}", "both sizes are indexed immediately");
        var before = requests();
        Require(await Image(core, direct!), "same document reads a newly committed mapped poster");
        await Navigate(core);
        Require(await Image(core, $"https://{cache.Host}/{hits[thumb800]}"), "a fresh document reads the other rendition");
        Require(requests() == before, "warm video posters bypass WebResourceRequested");
        Require(!Directory.EnumerateFiles(cache.Root, "poster-*.tmp").Any(), "poster commits leave no partial cache files");
        Console.WriteLine("VIDEO_POSTER_SAME_SESSION_AND_RANGE=PASS");
    }

    private static string Address(string source)
    {
        var base64 = Convert.ToBase64String(Encoding.UTF8.GetBytes(source)).TrimEnd('=').Replace('+', '-').Replace('/', '_');
        return $"https://ir-media.local/asset?path={base64}&thumb=640";
    }

    private static void MakeSource(string file)
    {
        const int width = 3000, height = 2000;
        var bytes = new byte[width * height * 3];
        for (var i = 0; i < bytes.Length; i += 3)
        {
            bytes[i] = (byte)(i / 3);
            bytes[i + 1] = (byte)(i / (3 * width));
            bytes[i + 2] = (byte)(bytes[i] ^ bytes[i + 1]);
        }
        var bitmap = BitmapSource.Create(width, height, 96, 96, PixelFormats.Bgr24, null, bytes, width * 3);
        var jpeg = new JpegBitmapEncoder { QualityLevel = 90 };
        jpeg.Frames.Add(BitmapFrame.Create(bitmap));
        using var stream = File.Create(file);
        jpeg.Save(stream);
    }

    private static void Require(bool condition, string message)
    {
        if (!condition) throw new InvalidOperationException("Thumbnail WebView2: " + message);
    }

    private const string Html = """
        <!doctype html><meta charset="utf-8"><style>img{width:120px;height:80px;object-fit:cover}</style>
        <script>
        let lookupId = 0;
        function lookup(sources) {
          const id = ++lookupId;
          return new Promise(resolve => {
            const listener = ({ data }) => {
              if (data.benchmarkReply !== id) return;
              chrome.webview.removeEventListener('message', listener);
              resolve(data.hits);
            };
            chrome.webview.addEventListener('message', listener);
            chrome.webview.postMessage({ benchmarkLookup: id, sources });
          });
        }
        async function load(url, start = performance.now()) {
          const image = new Image();
          document.body.append(image);
          try {
            image.src = url;
            await image.decode();
            return performance.now() - start;
          } finally { image.remove() }
        }
        async function single(url) { try { await load(url); return true } catch { return false } }
        async function benchmark(urls, useLookup) {
          const times = [];
          for (let i = 0; i < urls.length; i += 6) {
            const group = urls.slice(i, i + 6);
            const start = performance.now();
            const result = useLookup ? await lookup(group) : null;
            times.push(...await Promise.all(group.map(url => load(result?.hits[url]
              ? 'https://' + result.host + '/' + result.hits[url] : url, start))));
          }
          return times;
        }
        async function benchmarkFlip(urls, target, batched) {
          const observed = [];
          for (let trial = 0; trial < 12; trial++) {
            let next = 0;
            const active = new Map();
            const suffix = '&flip=' + batched + '-' + trial;
            function start() {
              if (next >= urls.length) return;
              const image = new Image();
              active.set(next, image);
              document.body.append(image);
              image.src = urls[next++] + suffix;
            }
            for (let slot = 0; slot < 6; slot++) start();
            await new Promise(resolve => setTimeout(resolve, 20));
            const entered = performance.now();
            // Repeat the previous per-cancel refill or the new single batch release.
            for (let index = 0; index < urls.length; index++) {
              const image = active.get(index);
              if (!image) continue;
              active.delete(index);
              image.removeAttribute('src');
              image.remove();
              if (!batched) start();
            }
            observed.push(await load(target + suffix, entered));
          }
          return observed;
        }
        </script><body></body>
        """;
}
