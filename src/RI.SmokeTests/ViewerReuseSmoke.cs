using System.Windows.Interop;
using System.Windows.Media;
using RI.Core.Entities;
using System.Diagnostics;
using System.Text.Json;
using System.Windows.Threading;
using Microsoft.Web.WebView2.Core;
using RI.DesktopHost;
using RI.Infrastructure.Data;

internal static class ViewerReuseSmoke
{
    internal static int Run()
    {
        using var run = TestRunDirectory.Create("viewer-reuse");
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
        Console.WriteLine("VIEWER_REUSE=PASS");
        return 0;
    }

    // The reused WebView can outlive the item. A retired source must be
    // available to an external editor before the viewer process exits.
    private static void CheckReleased(JsonElement payload)
    {
        var path = payload.GetProperty("asset").GetProperty("path").GetString()!;
        using var file=File.Open(path, FileMode.Open, FileAccess.Read, FileShare.None);
        if (file.Length == 0) throw new IOException("Invalid empty viewer fixture");
        Console.WriteLine("RETIRED_FILE_RELEASED=" + Path.GetFileName(path));
    }

    private static async Task Verify(string root)
    {

        var media = Directory.CreateDirectory(Path.Combine(root, "media")).FullName;
        var library = new LibraryRepository();
        var folder = library.AddFolder(media);
        JsonElement Fixture(string name, int width, int height)
        {
            var file = new FileInfo(Path.Combine(media, name));
            bool video = file.Extension == ".mp4";
            using var gen = Process.Start(new ProcessStartInfo(VideoCompatibility.ResolveFfmpeg()!)
            {
                UseShellExecute = false, CreateNoWindow = true,
                ArgumentList = { "-nostdin", "-loglevel", "error", "-f", "lavfi", "-i",
                    video ? "testsrc2=size=320x180:rate=20:duration=6" : $"color=teal:size={width}x{height}",
                    "-frames:v", video ? "120" : "1", "-c:v", video ? "libx264" : "png", "-threads", "1", file.FullName }
            })!;
            if (!gen.WaitForExit(20000) || gen.ExitCode != 0) throw new Exception("fixture generation failed");
            file.Refresh();
            var id = library.UpsertImage(new ImageItem { FolderId=folder.Id, Path=file.FullName, FileName=name,
                Extension=file.Extension, SizeBytes=file.Length, ModifiedAt=file.LastWriteTimeUtc.Ticks, Width=width, Height=height });
            var key = Convert.ToBase64String(System.Text.Encoding.UTF8.GetBytes(file.FullName)).TrimEnd('=').Replace('+','-').Replace('/','_');
            return JsonSerializer.SerializeToElement(new { asset = new { id, kind=video ? "video" : "image", name, path=file.FullName,
                width, height, previewUrl="https://ir-media.local/asset?path="+key }, mediaPlayer = new { volume=0.42, muted=false } });
        }
        var narrow = Fixture("narrow.png", 2000, 4000);
        var landscape = Fixture("landscape.png", 1920, 1080);
        var movie = Fixture("clip.mp4", 320, 180);
        var environment = await CoreWebView2Environment.CreateAsync(userDataFolder: Path.Combine(root, "profile"),
            options: new CoreWebView2EnvironmentOptions("--autoplay-policy=no-user-gesture-required"));
        var exited = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        environment.BrowserProcessExited += (_, _) => exited.TrySetResult();
        var owner = new MainWindow(DesktopBridge.PreloadUiSettings(Task.CompletedTask), new SplashWindow(dark: true), "dark");
        var testBridge = new DesktopBridge(owner);
        // This fixture never shows the main window, so its Loaded handler cannot install the bridge.
        typeof(MainWindow).GetField("_bridge",System.Reflection.BindingFlags.Instance|System.Reflection.BindingFlags.NonPublic)!.SetValue(owner,testBridge);
        var payload = JsonSerializer.SerializeToElement(new { asset = new { id=1, kind="image", name="wide.png", path="wide.png", width=1600, height=720, previewUrl="data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==" } });
        var timer = Stopwatch.StartNew();
        var viewer = owner.EnsureViewer(environment);
        viewer.ShowActivated = false;
        viewer.ShowInTaskbar = false;
        viewer.Opacity = 0;
        if (viewer.IsVisible) throw new Exception("warmup exposed a window");
        try
        {
            if (!ReferenceEquals(viewer, owner.EnsureViewer(environment))) throw new Exception("pool duplicated window");
            await viewer.PresentAsync(narrow, viewer);
            await Until(async () => viewer.ViewerWebView.CoreWebView2 is { } ready &&
                await ready.ExecuteScriptAsync("!!document.querySelector('.cs-sv-stage')") == "true");
            Console.WriteLine($"FIRST_STAGE_MS={timer.ElapsedMilliseconds}");
            var web = viewer.ViewerWebView;
            var browser = web.CoreWebView2;
            var simulated = Environment.GetEnvironmentVariable("IR_TEST_VIEWER_SCALE");
            var scale = simulated is null ? VisualTreeHelper.GetDpi(viewer).DpiScaleX :
                double.Parse(simulated, System.Globalization.CultureInfo.InvariantCulture);
            if (simulated is not null) web.ZoomFactor = scale / VisualTreeHelper.GetDpi(viewer).DpiScaleX;
            var hwnd = new WindowInteropHelper(viewer).Handle;
            var failures = new List<string>();
            async Task Probe(string label, int imageWidth = 0)
            {
                if (imageWidth > 0)
                    await Until(async () => await browser.ExecuteScriptAsync($"document.querySelector('.cs-sv-stage img')?.naturalWidth === {imageWidth}") == "true");
                await Task.Delay(300);
                var size = WindowFullscreenSmoke.Client(hwnd);
                var dpi = VisualTreeHelper.GetDpi(viewer);
                if (label is "work" or "backWork" or "full")
                    WindowFullscreenSmoke.VerifyMonitor(hwnd, label == "full");
                var raw = await browser.ExecuteScriptAsync("""
                    (() => {
                      const root = document.querySelector('.cs-sv-root').getBoundingClientRect()
                      const close = document.querySelector('[data-viewer-topbar] .danger').getBoundingClientRect()
                      const img = document.querySelector('.cs-sv-stage img')
                      return [innerWidth, innerHeight, devicePixelRatio, root.width, root.height, close.right, close.width, img?.naturalWidth || 0]
                    })()
                    """);
                var v = JsonSerializer.Deserialize<double[]>(raw)!;
                var dx = Math.Abs(v[0]*v[2]-size.Width);
                var dy = Math.Abs(v[1]*v[2]-size.Height);
                Console.WriteLine($"{label} client={size.Width}x{size.Height} dpi={dpi.DpiScaleX} wpf={viewer.ActualWidth}x{viewer.ActualHeight} web={web.ActualWidth}x{web.ActualHeight} child={WindowFullscreenSmoke.Client(web.Handle)} js={raw} delta={dx:F2},{dy:F2}");
                if (Math.Abs(v[2]-scale)>0.01 || WindowFullscreenSmoke.Client(web.Handle)!=size || dx>2 || dy>2 || v[3]<v[0]-2 || v[4]<v[1]-2 || v[5]>v[0] || v[6]<=0 ||
                    Math.Abs(web.ActualWidth*dpi.DpiScaleX-size.Width)>2 || Math.Abs(web.ActualHeight*dpi.DpiScaleY-size.Height)>2 ||
                    (imageWidth>0 && v[7]!=imageWidth)) failures.Add(label);
            }
            async Task Click(string selector)
            {
                await browser.ExecuteScriptAsync($"document.querySelector('[data-viewer-topbar] {selector}').click()");
            }
            async Task VerifyResizeEdges(string label, bool expectedPresent)
            {
                if (expectedPresent && viewer.ResizeMode != System.Windows.ResizeMode.CanResize)
                    failures.Add($"{label}-not-canresize");
                var edgeJson = await browser.ExecuteScriptAsync("""
                    (() => {
                      const edges = [...document.querySelectorAll('[data-viewer-resize-edges="true"] [data-resize-direction]')]
                      return edges.map(el => [el.getAttribute('data-resize-direction'), getComputedStyle(el).cursor])
                    })()
                    """);
                var entries = JsonSerializer.Deserialize<string[][]>(edgeJson)!;
                if (!expectedPresent)
                {
                    if (entries.Length != 0) failures.Add($"{label}-unexpected-edges");
                    return;
                }
                var map = entries.ToDictionary(x => x[0], x => x[1]);
                var expected = new Dictionary<string, string>
                {
                    ["left"] = "ew-resize", ["right"] = "ew-resize", ["top"] = "ns-resize", ["bottom"] = "ns-resize",
                    ["topLeft"] = "nwse-resize", ["topRight"] = "nesw-resize", ["bottomLeft"] = "nesw-resize", ["bottomRight"] = "nwse-resize"
                };
                if (map.Count != 8 || expected.Any(kv => !map.TryGetValue(kv.Key, out var actual) || actual != kv.Value))
                    failures.Add($"{label}-resize-edges");

                // Real hit-test at top edge (x=width/2, y=2) and corners must hit resize edges, never app-region:drag or topbar,
                // while close button center remains directly clickable.
                var hitJson = await browser.ExecuteScriptAsync("""
                    (() => {
                      const topHit = document.elementFromPoint(Math.floor(innerWidth / 2), 2)
                      const tlHit = document.elementFromPoint(2, 2)
                      const trHit = document.elementFromPoint(Math.max(1, innerWidth - 2), 2)
                      const topStyle = topHit ? getComputedStyle(topHit) : null
                      const close = document.querySelector('[data-viewer-topbar] .danger')
                      const cr = close ? close.getBoundingClientRect() : null
                      const closeVisible = !!cr && cr.width > 0 && cr.height > 0 && cr.top >= 0 && getComputedStyle(close.closest('[data-viewer-topbar]')).pointerEvents !== 'none'
                      const closeHit = closeVisible ? document.elementFromPoint(cr.left + cr.width / 2, cr.top + cr.height / 2) : null
                      return {
                        topDir: topHit?.getAttribute?.('data-resize-direction') ?? null,
                        topCursor: topStyle?.cursor ?? '',
                        topAppRegion: topStyle?.getPropertyValue?.('-webkit-app-region') || topStyle?.appRegion || '',
                        tlDir: tlHit?.getAttribute?.('data-resize-direction') ?? null,
                        trDir: trHit?.getAttribute?.('data-resize-direction') ?? null,
                        closeChecked: closeVisible,
                        closeClickable: !closeVisible || !!(closeHit && closeHit.closest('.danger'))
                      }
                    })()
                    """);
                var hit = JsonSerializer.Deserialize<JsonElement>(hitJson);
                Console.WriteLine($"RESIZE_HIT {label} {hitJson}");
                if (hit.GetProperty("topDir").GetString() != "top" ||
                    hit.GetProperty("topCursor").GetString() != "ns-resize" ||
                    string.Equals(hit.GetProperty("topAppRegion").GetString(), "drag", StringComparison.OrdinalIgnoreCase) ||
                    hit.GetProperty("tlDir").GetString() != "topLeft" ||
                    hit.GetProperty("trDir").GetString() != "topRight" ||
                    !hit.GetProperty("closeClickable").GetBoolean())
                    failures.Add($"{label}-top-resize-hit");
            }
            async Task VerifyLayouts(string label, bool isVideo)
            {
                var root = "document.querySelector('.cs-sv-root').dataset.ivLayout";
                if(await browser.ExecuteScriptAsync(root) != "\"fixed\"") failures.Add(label+"-fixed-default");
                await VerifyPureCanvas(label+"-fixed", isVideo, "fixed");
                foreach(var layout in new[]{"floating","fixed"})
                {
                    await Click("[data-viewer-appearance]");
                    await Until(async()=>await browser.ExecuteScriptAsync("!!document.querySelector('[data-look-editor]')") == "true");
                    await browser.ExecuteScriptAsync($"document.querySelector('[data-layout-choice={layout}]').click()");
                    await Until(async()=>await browser.ExecuteScriptAsync(root) == JsonSerializer.Serialize(layout));
                    await Click("[data-viewer-appearance]");
                    await Until(async()=>await browser.ExecuteScriptAsync("!document.querySelector('[data-look-editor]')") == "true");
                    if(layout=="floating")await VerifyPureCanvas(label+"-floating", isVideo, "floating");
                }
            }
            async Task VerifyPureCanvas(string label, bool isVideo, string layout)
            {
                var beforeClient = WindowFullscreenSmoke.Client(hwnd);
                var beforeLeft = viewer.Left;
                var beforeTop = viewer.Top;
                await Click("[data-viewer-pure]");
                await Until(async () => await browser.ExecuteScriptAsync("document.querySelector('.cs-sv-root')?.getAttribute('data-viewer-pure-mode') === 'true'") == "true");
                await Task.Delay(260);
                var afterClient = WindowFullscreenSmoke.Client(hwnd);
                if (afterClient != beforeClient || Math.Abs(viewer.Left - beforeLeft) > 1 || Math.Abs(viewer.Top - beforeTop) > 1)
                    failures.Add($"{label}-pure-moved-or-resized");
                if (viewer.ResizeMode != System.Windows.ResizeMode.CanResize)
                    failures.Add($"{label}-pure-no-canresize");
                await VerifyResizeEdges($"{label}-pure", true);
                var pureMetricsRaw = await browser.ExecuteScriptAsync("""
                    (() => {
                      const stage = document.querySelector('.cs-sv-stage').getBoundingClientRect()
                      const topbar = document.querySelector('[data-viewer-topbar]')
                      const dock = document.querySelector('[data-video-dock-bar]')
                      const dragStrip = document.querySelector('[data-viewer-pure-drag="true"]')
                      return {
                        vw: innerWidth, vh: innerHeight,
                        sw: stage.width, sh: stage.height,
                        topPos: getComputedStyle(topbar).position,
                        topIdle: topbar.classList.contains('idle'),
                        dockPos: dock ? getComputedStyle(dock).position : 'none',
                        hasDragStrip: !!dragStrip
                      }
                    })()
                    """);
                var pm = JsonSerializer.Deserialize<JsonElement>(pureMetricsRaw);
                if (Math.Abs(pm.GetProperty("sw").GetDouble() - pm.GetProperty("vw").GetDouble()) > 1.5 ||
                    Math.Abs(pm.GetProperty("sh").GetDouble() - pm.GetProperty("vh").GetDouble()) > 1.5 ||
                    pm.GetProperty("topPos").GetString() != "absolute" ||
                    !pm.GetProperty("topIdle").GetBoolean() ||
                    !pm.GetProperty("hasDragStrip").GetBoolean() ||
                    (isVideo && pm.GetProperty("dockPos").GetString() != "absolute"))
                    failures.Add($"{label}-pure-chrome");

                // Resize window while in pure-screen mode -> verify WebView2 viewport & stage stay tightly synced (<= 2px)
                viewer.Width = 760;
                viewer.Height = 510;
                await Probe($"{label}-pure-resize");
                var resizedPure = await browser.ExecuteScriptAsync("""
                    (() => {
                      const s = document.querySelector('.cs-sv-stage').getBoundingClientRect()
                      return [innerWidth, innerHeight, s.width, s.height]
                    })()
                    """);
                var rp = JsonSerializer.Deserialize<double[]>(resizedPure)!;
                if (Math.Abs(rp[2] - rp[0]) > 2 || Math.Abs(rp[3] - rp[1]) > 2)
                    failures.Add($"{label}-pure-resize-stage");

                // Pure-screen -> true fullscreen (rcMonitor) -> exit back to pure-screen -> exit back to normal
                var beforeFullClient = WindowFullscreenSmoke.Client(hwnd);
                await Click("[data-tip=真全屏]");
                await Probe($"{label}-pure-to-full");
                WindowFullscreenSmoke.VerifyMonitor(hwnd, true);
                await VerifyResizeEdges($"{label}-full", false);
                await Click("[data-tip=退出真全屏]");
                await Until(async () => await browser.ExecuteScriptAsync("document.querySelector('.cs-sv-root')?.getAttribute('data-viewer-fullscreen') === 'false'") == "true");
                await Task.Delay(260);
                if (WindowFullscreenSmoke.Client(hwnd) != beforeFullClient || viewer.ResizeMode != System.Windows.ResizeMode.CanResize ||
                    await browser.ExecuteScriptAsync("document.querySelector('.cs-sv-root')?.getAttribute('data-viewer-pure-mode') === 'true'") != "true")
                    failures.Add($"{label}-full-back-to-pure");

                // Exit immersive mode back to the user's exact toolbar mode and restore resize edges.
                await Click("[data-viewer-pure]");
                await Until(async () => await browser.ExecuteScriptAsync("document.querySelector('.cs-sv-root')?.getAttribute('data-viewer-pure-mode') === 'false'") == "true");
                await Task.Delay(220);
                var backPos = await browser.ExecuteScriptAsync("getComputedStyle(document.querySelector('[data-viewer-topbar]')).position");
                var backMode = await browser.ExecuteScriptAsync("document.querySelector('.cs-sv-root').dataset.ivLayout");
                var expected = layout=="fixed" ? "\"relative\"" : "\"absolute\"";
                if (backMode != JsonSerializer.Serialize(layout) || backPos != expected || viewer.ResizeMode != System.Windows.ResizeMode.CanResize)
                    failures.Add($"{label}-pure-exit-flow");
                await VerifyResizeEdges($"{label}-restored",true);
                Console.WriteLine($"TOOLBAR_RESTORED {label} {backMode} {backPos}");
            }
            async Task CheckVideo(string label)
            {
                await Until(async () => await browser.ExecuteScriptAsync("document.querySelector('video.cs-sv-video')?.readyState >= 2") == "true");
                await Probe(label);
                var start = await browser.ExecuteScriptAsync("document.querySelector('video.cs-sv-video').currentTime");
                await Task.Delay(750);
                var result = await browser.ExecuteScriptAsync("""
                    (() => {const v=document.querySelector('video.cs-sv-video')
                      return {duration:v.duration,paused:v.paused,time:v.currentTime,bar:document.querySelector('.cs-pot-time').textContent}
                    })()
                    """);
                Console.WriteLine($"{label} start={start} result={result}");
                var obj = JsonSerializer.Deserialize<JsonElement>(result);
                if (obj.GetProperty("duration").GetDouble()<=0 || obj.GetProperty("paused").GetBoolean() ||
                    obj.GetProperty("time").GetDouble()<=JsonSerializer.Deserialize<double>(start) ||
                    !obj.GetProperty("bar").GetString()!.EndsWith("00:06")) failures.Add(label+"-play");
            }
            if(Environment.GetEnvironmentVariable("IR_MEDIA_CYCLES")=="30")
            {
                using var host = Process.GetCurrentProcess();
                void Sample(string label)
                {
                    var processes = environment.GetProcessInfos();
                    host.Refresh();
                    Console.WriteLine($"CYCLE {label} {host.WorkingSet64} {host.PrivateMemorySize64} {host.HandleCount} {processes.Count}");
                    foreach (var info in processes)
                    {
                        try
                        {
                            using var process = Process.GetProcessById(info.ProcessId);
                            Console.WriteLine($"WEBVIEW {label} {info.Kind} {info.ProcessId} {process.WorkingSet64} {process.PrivateMemorySize64} {process.HandleCount}");
                        }
                        catch (Exception e) when (e is ArgumentException or InvalidOperationException or System.ComponentModel.Win32Exception)
                        {
                            Console.WriteLine($"WEBVIEW_UNAVAILABLE {label} {info.ProcessId} {e.GetType().Name}");
                        }
                    }
                }
                async Task Retire(JsonElement item)
                {
                    viewer.Dismiss();
                    await Until(() => Task.FromResult(!viewer.IsVisible));
                    if (!ReferenceEquals(browser, viewer.ViewerWebView.CoreWebView2) ||
                        await browser.ExecuteScriptAsync("!!document.querySelector('img[src],video,audio,.cs-sv-stage')") != "false")
                        throw new InvalidOperationException("Viewer was replaced or kept live media after dismissal.");
                    CheckReleased(item);
                }
                // Finish the startup presentation before the first measured reopen.
                await Until(async()=>await browser.ExecuteScriptAsync("document.querySelector('.cs-sv-stage img')?.naturalWidth===2000")=="true");
                await Retire(narrow);
                for (int i = 1; i <= 30; i++)
                {
                    var cycle = Stopwatch.StartNew();
                    await viewer.PresentAsync(narrow,viewer);
                    await Until(async()=>await browser.ExecuteScriptAsync("document.querySelector('.cs-sv-stage img')?.naturalWidth===2000")=="true");
                    var imageMs = cycle.ElapsedMilliseconds;
                    await Retire(narrow);
                    cycle.Restart();
                    await viewer.PresentAsync(movie,viewer);
                    await Until(async()=>await browser.ExecuteScriptAsync("document.querySelector('video.cs-sv-video')?.readyState>=2")=="true");
                    var videoMs = cycle.ElapsedMilliseconds;
                    await Retire(movie);
                    Console.WriteLine($"READY_MS {i} {imageMs} {videoMs}");
                    await Task.Delay(150);
                    Sample(i.ToString());
                }
                await Task.Delay(5000);
                Sample("idle5");
                await Task.Delay(25000);
                Sample("idle30");
                timer.Restart();
                await viewer.PresentAsync(narrow,viewer);
                await Until(async()=>await browser.ExecuteScriptAsync("document.querySelector('.cs-sv-stage img')?.naturalWidth===2000")=="true");
                Console.WriteLine($"IDLE_REOPEN_MS={timer.ElapsedMilliseconds}");
                if (Environment.GetEnvironmentVariable("IR_VIEWER_CYCLES_ONLY") == "1")
                {
                    await Retire(narrow);
                    return;
                }
            }
            await Probe("portrait",2000);
            await viewer.PresentAsync(landscape,viewer);
            await Probe("wide",1920);
            CheckReleased(narrow);
            var normal = WindowFullscreenSmoke.Client(hwnd);
            await Click("[data-viewer-maximize]");
            await Probe("work",1920);
            await Click("[data-tip=真全屏]");
            await Probe("full",1920);
            await Click("[data-tip=退出真全屏]");
            await Probe("backWork",1920);
            await Click("[data-viewer-maximize]");
            await Probe("backNormal",1920);
            if (WindowFullscreenSmoke.Client(hwnd)!=normal) failures.Add("restore");
            await VerifyResizeEdges("normal-image", true);
            // Verify dragging/changing height from the top edge stays synced (<= 2px)
            viewer.Top = Math.Max(24, viewer.Top - 36);
            viewer.Height += 36;
            await Probe("top-edge-resize", 1920);
            await VerifyLayouts("image", false);

            // Real >=72 MB uncompressed high-resolution original image must stream & upgrade to exact naturalWidth/Height without thumb=/hd=
            {
                const int hugeW = 5200;
                const int hugeH = 5000;
                var hugePath = Path.Combine(media, "huge-74mb-real.bmp");
                try
                {
                    CanvasHostSmoke.WriteSyntheticUncompressedBmp(hugePath, hugeW, hugeH);
                    var hugeFile = new FileInfo(hugePath);
                    var hugeId = library.UpsertImage(new ImageItem
                    {
                        FolderId = folder.Id, Path = hugeFile.FullName, FileName = hugeFile.Name,
                        Extension = hugeFile.Extension, SizeBytes = hugeFile.Length,
                        ModifiedAt = hugeFile.LastWriteTimeUtc.Ticks, Width = hugeW, Height = hugeH
                    });
                    var hugeKey = Convert.ToBase64String(System.Text.Encoding.UTF8.GetBytes(hugeFile.FullName))
                        .TrimEnd('=').Replace('+', '-').Replace('/', '_');
                    var hugeRawUrl = "https://ir-media.local/asset?path=" + hugeKey;
                    var hugePayload = JsonSerializer.SerializeToElement(new
                    {
                        asset = new
                        {
                            id = hugeId, kind = "image", name = hugeFile.Name, path = hugeFile.FullName,
                            width = hugeW, height = hugeH, sizeBytes = hugeFile.Length,
                            thumbUrl = hugeRawUrl + "&thumb=420",
                            previewUrl = hugeRawUrl
                        },
                        mediaPlayer = new { volume = 0.42, muted = false }
                    });
                    var upgradeWatch = Stopwatch.StartNew();
                    await viewer.PresentAsync(hugePayload, viewer);
                    await Until(async () => await browser.ExecuteScriptAsync(
                        $"(() => {{ const i = document.querySelector('.cs-sv-stage img'); return !!i && i.naturalWidth === {hugeW} && i.naturalHeight === {hugeH}; }})()") == "true");
                    var hugeStateJson = await browser.ExecuteScriptAsync("""
                        (() => {
                          const i = document.querySelector('.cs-sv-stage img')
                          const badge = document.querySelector('[data-viewer-original-loading="true"]')
                          return {
                            src: i?.currentSrc || i?.src || '',
                            naturalWidth: i?.naturalWidth || 0,
                            naturalHeight: i?.naturalHeight || 0,
                            loadingBadge: !!badge
                          }
                        })()
                        """);
                    var hs = JsonSerializer.Deserialize<JsonElement>(hugeStateJson);
                    var src = hs.GetProperty("src").GetString() ?? "";
                    Console.WriteLine($"HUGE_ORIGINAL bytes={hugeFile.Length} ms={upgradeWatch.ElapsedMilliseconds} state={hugeStateJson}");
                    if (hugeFile.Length < 72L * 1024 * 1024 ||
                        hs.GetProperty("naturalWidth").GetInt32() != hugeW ||
                        hs.GetProperty("naturalHeight").GetInt32() != hugeH ||
                        src.Contains("thumb=", StringComparison.OrdinalIgnoreCase) ||
                        src.Contains("hd=", StringComparison.OrdinalIgnoreCase) ||
                        hs.GetProperty("loadingBadge").GetBoolean())
                        failures.Add("huge-72mb-original");
                    await viewer.PresentAsync(landscape, viewer);
                    await Probe("after-huge-original", 1920);
                }
                finally
                {
                    if (File.Exists(hugePath)) File.Delete(hugePath);
                }
            }
            await viewer.PresentAsync(movie,viewer);
            await CheckVideo("video");
            CheckReleased(landscape);
            await VerifyLayouts("video", true);
            viewer.Dismiss();
            await Until(() => Task.FromResult(!viewer.IsVisible));
            CheckReleased(movie);
            await viewer.PresentAsync(movie,viewer);
            await CheckVideo("reopened");
            viewer.Dismiss();
            await viewer.PresentAsync(narrow, viewer);
            await Probe("videoToPortrait",2000);
            CheckReleased(movie);
            // Simulate a metadata event delivered before React attached its listener and an interrupted autoplay.
            await browser.ExecuteScriptAsync("""
                document.addEventListener('loadedmetadata', e => {
                  if (e.target.matches('video.cs-sv-video')) {
                    e.stopImmediatePropagation()
                    e.target.autoplay = false
                    e.target.pause()
                    const video = e.target
                    video.play = () => Promise.reject(new DOMException('Interrupted', 'AbortError'))
                    setTimeout(() => { delete video.play }, 100)
                  }
                }, { capture:true, once:true })
                """);
            await viewer.PresentAsync(movie, viewer);
            await CheckVideo("missedMetadata");
            await browser.ExecuteScriptAsync("document.querySelector('video.cs-sv-video').click()");
            await Task.Delay(700);
            if (await browser.ExecuteScriptAsync("document.querySelector('video.cs-sv-video').paused") != "true")
                failures.Add("explicit pause");
            await viewer.PresentAsync(landscape,viewer);
            await viewer.PresentAsync(narrow,viewer);
            await Probe("wideToNarrow",2000);
            viewer.Dismiss();
            await Until(() => Task.FromResult(!viewer.IsVisible));
            await viewer.PresentAsync(landscape,viewer);
            await Probe("hiddenToWide",1920);
            await viewer.PresentAsync(narrow,viewer);
            await Probe("wideToNarrowAgain",2000);
            viewer.Width=874; viewer.Height=573;
            await Probe("grow",2000);
            viewer.Width=420; viewer.Height=609;
            await Probe("shrink",2000);
            foreach (var mode in new[] { "[data-viewer-maximize]", "[data-tip=真全屏]" })
            {
                await Click(mode);
                await Probe("beforeClose"+mode,2000);
                await Click(".danger");
                await Until(() => Task.FromResult(!viewer.IsVisible));
                await viewer.PresentAsync(narrow,viewer);
                await Probe("reopen"+mode,2000);
            }
            if (!ReferenceEquals(browser,web.CoreWebView2)) failures.Add("core changed");
            if (failures.Count>0) throw new Exception("Viewport or playback failures: "+string.Join(", ", failures));
            await viewer.PresentAsync(payload, viewer);

            await Until(async () => viewer.ViewerWebView.CoreWebView2 is { } core &&
                await core.ExecuteScriptAsync("!!document.querySelector('.cs-sv-stage')") == "true");
            await Until(async () => await viewer.ViewerWebView.CoreWebView2.ExecuteScriptAsync("document.querySelector(\'.cs-sv-filename\').textContent===\'wide.png\'") == "true");
            var core = viewer.ViewerWebView.CoreWebView2;
            // Drive only the message handler, on this invisible test window.
            // Programmatic resize/placement and maximize must not be persisted.
            if(testBridge.ReadViewerSize()!=null)throw new Exception("Automatic size persisted");
            viewer.Width=832;
            viewer.Height=522;
            viewer.UpdateLayout();
            var hook = typeof(MediaViewerWindow).GetMethod("WindowMessageHook",System.Reflection.BindingFlags.Instance|System.Reflection.BindingFlags.NonPublic)!;
            foreach(int msg in new[]{0x0214,0x0232})hook.Invoke(viewer,[hwnd,msg,IntPtr.Zero,IntPtr.Zero,false]);
            var manual=testBridge.ReadViewerSize();
            if(manual==null || Math.Abs(manual.Width-832)>1 || Math.Abs(manual.Height-522)>1)
                throw new Exception("Manual size not persisted");
            Console.WriteLine($"MANUAL_SIZE={manual.Width}x{manual.Height}");
            var wide = viewer.Width;
            var stableHeight = viewer.Height;
            // Two seconds of silent black VP8, 36 x 80. No external codec tools needed at test time.
            const string clip = "data:video/webm;base64," +
                "GkXfo59ChoEBQveBAULygQRC84EIQoKEd2VibUKHgQJChYECGFOAZwEAAAAAAAKZEU2bdLpNu4tTq4QVSalmU6yBoU27i1Or" +
                "hBZUrmtTrIHGTbuMU6uEElTDZ1OsggEiTbuMU6uEHFO7a1OsggKD7AEAAAAAAABZAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA" +
                "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAVSalmoCrX" +
                "sYMPQkBNgIRMYXZmV0GETGF2ZkSJiECfQAAAAAAAFlSua9euAQAAAAAAAE7XgQFzxYgAAAAAAAAAAZyBACK1nIN1bmSIgQCG" +
                "hVZfVlA4g4EBI+ODhAvrwgDgkLCBJLqBUJqBAlWwhFW5gQFV7oEA7AEAAAAAAAACAAASVMNn0HNzzWPAi2PFiAAAAAAAAAAB" +
                "Z8iYRaOHRU5DT0RFUkSHi0xhdmMgbGlidnB4Z8ihRaOIRFVSQVRJT05Eh5MwMDowMDowMi4wMDAwMDAwMDAAH0O2dUEG54EA" +
                "o6mBAACA0AIAnQEqJABQAABHCIWFiIWEiAICAAZ2QV0x1gAq48D+/6tQgKOWgQDIANEBAAUQrAAYABhYL/QACJYAAKOWgQGQ" +
                "ANEBAAUQrAAYABhYL/QACJYAAKOWgQJYANEBAAUQrAAYABhYL/QACJYAAKOWgQMgANEBAAUQrAAYABhYL/QACJYAAKOWgQPo" +
                "ANEBAAUQrAAYABhYL/QACJYAAKOWgQSwANEBAAUQrAAYABhYL/QACJYAAKOWgQV4ANEBAAUQEBRgAGFgv9AAIlgAAKOWgQZA" +
                "ANEBAAUQrAAYABhYL/QACJYAAKOWgQcIANEBAAUQrAAYABhYL/QACJYAABxTu2uRu4+zgQC3iveBAfGCAXfwgQM=";
            var portrait = JsonSerializer.SerializeToElement(new { asset = new { id=2, kind="video", name="portrait.mp4", path="portrait.mp4", width=720, height=1600, previewUrl=clip } });
            await viewer.PresentAsync(portrait, viewer);
            await Until(async () => await core.ExecuteScriptAsync("!!(window.oldMedia=document.querySelector('video')) && oldMedia.readyState >= 2 && oldMedia.videoHeight === 80") == "true");
            if (Math.Abs(viewer.Width-wide)>1 || Math.Abs(viewer.Height-stableHeight)>1) throw new Exception("switch resized the window");
            await core.ExecuteScriptAsync("document.querySelector('[data-viewer-topbar] [data-viewer-maximize]').click()");
            await Until(() => Task.FromResult(viewer.WindowState == System.Windows.WindowState.Maximized));
            await core.ExecuteScriptAsync("document.querySelector('[data-viewer-topbar] [data-tip=真全屏]').click()");
            await Until(() => Task.FromResult(viewer.ResizeMode == System.Windows.ResizeMode.NoResize));
            viewer.Close();
            await Until(() => Task.FromResult(!viewer.IsVisible));
            if (viewer.WindowState != System.Windows.WindowState.Normal ||
                await core.ExecuteScriptAsync("oldMedia.paused && !oldMedia.hasAttribute('src') && !oldMedia.isConnected && !document.querySelector('video,img')") != "true")
                throw new Exception("hidden media leaked");
            timer.Restart();
            await viewer.PresentAsync(payload, viewer);
            await Until(async () => await core.ExecuteScriptAsync("!!document.querySelector('.cs-sv-stage')") == "true");
            Console.WriteLine($"WARM_STAGE_MS={timer.ElapsedMilliseconds}");
            if (!ReferenceEquals(core, viewer.ViewerWebView.CoreWebView2) || Math.Abs(viewer.Width-wide)>1 || Math.Abs(viewer.Height-stableHeight)>1 ||
                viewer.WindowState != System.Windows.WindowState.Normal) throw new Exception("reuse or restore failed");
            await core.ExecuteScriptAsync("document.querySelector('[data-viewer-topbar] [data-viewer-maximize]').click()");
            await Until(() => Task.FromResult(viewer.WindowState == System.Windows.WindowState.Maximized));
            await core.ExecuteScriptAsync("document.querySelector('[data-viewer-topbar] .danger').click()");
            await Until(() => Task.FromResult(!viewer.IsVisible));
        }
        finally
        {
            owner.Close();
            await exited.Task.WaitAsync(TimeSpan.FromSeconds(15));
        }
        Console.WriteLine("MAIN_CLOSE_BROWSER_EXIT=PASS");
    }

    private static async Task Until(Func<Task<bool>> ready)
    {
        var timeout = Stopwatch.StartNew();
        while (!await ready())
        {
            if (timeout.Elapsed.TotalSeconds > 20) throw new TimeoutException("viewer never reached expected state");
            await Task.Delay(5);
        }
    }
}
