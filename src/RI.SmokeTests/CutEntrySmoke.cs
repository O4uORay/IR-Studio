using System.Diagnostics;
using System.Text.Json;
using Microsoft.Web.WebView2.Core;
using RI.DesktopHost;
using RI.Infrastructure.Data;

internal sealed partial class PhotoWallSmoke
{
    // Exercise the real project association. Opening an existing, disposable project
    // registers its version with CutService so Ctrl+S needs no picker or test override.
    private static async Task<string> SeedCutEntryProject()
    {
        if (!App.TestRunUsesIsolatedData || Environment.GetEnvironmentVariable("IR_CUT_ENTRY_QA") != "1")
            throw new InvalidOperationException("Cut entry verification requires the isolated IR_CUT_ENTRY_QA profile.");
        var root = TestWorkspacePaths.ValidateSeededDataDirectory(DatabaseFactory.DataDirectory);
        var video = TestWorkspacePaths.ValidatePath(root, Path.Combine(root, "fixtures", "color-bars.mp4"));
        if (!File.Exists(video) || new FileInfo(video).Length == 0)
            throw new InvalidOperationException("Supply an isolated MP4 via IR_WALL_VIDEO_TEST and unset IR_WALL_PERF_ONLY.");
        var tools = await Task.Run(VideoStudioService.ResolveTools);
        if (!File.Exists(tools.Ffmpeg) || !File.Exists(tools.Ffprobe))
            throw new InvalidOperationException("Cut QA requires local FFmpeg and FFprobe 5+ with libx264/AAC. No download attempted.");

        var file = TestWorkspacePaths.ValidatePath(root, Path.Combine(root, "entry.ircut"));
        var project = new
        {
            version = 1, name = "Cut QA", active = "qa",
            media = new[] { new { id = "qa-video", name = Path.GetFileName(video), path = video, kind = "video" } },
            sequences = new[] { new
            {
                id = "qa", name = "01", width = 640, height = 360, fps = 30,
                tracks = Enumerable.Range(1,4).Select(i => new
                    { name = "Track " + i, visible = true, locked = false, muted = false, solo = false, volume = 100 }),
                clips = Array.Empty<object>(), subtitles = Array.Empty<object>(), subVisible = true, subLocked = false,
                subStyle = new
                {
                    fontFamily = "Microsoft YaHei UI", fontSize = 34, color = "#ffffff", outlineColor = "#101218",
                    outlineWidth = 3, bgEnabled = true, bgColor = "rgba(12, 14, 20, 0.56)", bottomMarginPct = 8, bold = false
                }
            } }
        };
        await using var stream = new FileStream(file, FileMode.CreateNew, FileAccess.Write, FileShare.None);
        await JsonSerializer.SerializeAsync(stream, project);
        return file;
    }

    private async Task VerifyCutEntry(MainWindow host)
    {
        const string marks = "performance.getEntriesByName('ir:cut-module').length";
        const string gallery = "!!document.querySelector('.cs-gallery-card') && !document.querySelector('.cs-startup-handoff,.ir-cut')";
        var file = await SeedCutEntryProject();
        await Until(gallery, "cut-gallery-ready", 50000);
        var before = (await Js(marks)).GetInt32();
        if (before != 0 || Owned<PrismEditorWindow>(host, "_cutWindow") != null)
            throw new InvalidOperationException("The gallery must start without a Cut module or window.");
        var bridge = Owned<DesktopBridge>(host, "_bridge") ?? throw new InvalidOperationException("Gallery bridge unavailable.");
        var sw = Stopwatch.StartNew();
        await bridge.LaunchProject(file);
        var editor = Owned<PrismEditorWindow>(host, "_cutWindow") ?? throw new InvalidOperationException("Cut did not open.");
        var web = editor.PrismWebView.CoreWebView2;
        if (!editor.IsVisible || web == null || ReferenceEquals(web, core))
            throw new InvalidOperationException("Expected a standalone Cut WebView.");
        var sameFile = "document.querySelector('.cut-drag span')?.title===" + JsonSerializer.Serialize(file);
        const string media = "document.querySelector('[data-cut-media=qa-video][draggable=true]')";
        const string clip = "document.querySelectorAll('[data-cut-clip][data-kind=video]:not(.missing)').length";
        async Task<bool> Cut(string expression) =>
            await web.ExecuteScriptAsync(expression).WaitAsync(TimeSpan.FromSeconds(8)) == "true";
        async Task Capture(string name)
        {
            await using var stream = File.Create(Path.Combine(output, name + ".png"));
            await web.CapturePreviewAsync(CoreWebView2CapturePreviewImageFormat.Png, stream).WaitAsync(TimeSpan.FromSeconds(10));
            Log("shot", name);
        }

        await WaitDetail(() => Cut(sameFile + " && !!" + media + " && " + clip + "===0"), "Cut loaded project and probed MP4");
        var loadMs = sw.ElapsedMilliseconds;
        var editorMarks = await web.ExecuteScriptAsync(marks);
        var during = (await Js(marks)).GetInt32();
        Check(editorMarks == "1" && during == 0 && !editor.HasUnsavedChanges,
            "Cut executes once in its own window and opens the isolated project cleanly");
        await Capture("cut-01-open");

        // A missing source would open the relink dialog. Only click a successfully probed draggable item.
        await web.ExecuteScriptAsync(media + "?.click()");
        await WaitDetail(async () => editor.HasUnsavedChanges && await Cut(clip + "===1"), "Cut inserted the MP4 on the timeline");
        await Capture("cut-02-edited");
        if (!await Cut(sameFile + " && !document.body.dispatchEvent(new KeyboardEvent('keydown'," +
            "{key:'s',code:'KeyS',ctrlKey:true,bubbles:true,cancelable:true}))"))
            throw new InvalidOperationException("Ctrl+S was not accepted for the known project path.");
        await WaitDetail(() => Task.FromResult(!editor.HasUnsavedChanges), "Cut saved the current project");
        var saved = JsonSerializer.Deserialize<JsonElement>(await File.ReadAllTextAsync(file));
        var clips = saved.GetProperty("sequences")[0].GetProperty("clips");
        var source = saved.GetProperty("media")[0];
        Check(clips.GetArrayLength() == 1 && clips[0].GetProperty("kind").GetString() == "video" &&
            clips[0].GetProperty("mediaId").GetString() == "qa-video" && clips[0].GetProperty("duration").GetDouble() > 0 &&
            source.GetProperty("id").GetString() == "qa-video" && source.GetProperty("durationSec").GetDouble() > 0,
            "Cut wrote the probed source and timeline edit to disk");
        Check(await Cut(marks + "===1 && " + sameFile), "Cut does not reload on edit or save");
        const string closeButton="document.querySelector('.cut-header > button:last-child')";
        await WaitDetail(()=>Cut("!!document.querySelector('.cut-header button:has(.lucide-save):not(:disabled)') && !!"+closeButton+"?.querySelector('.lucide-x')"),"ready after Ctrl+S");
        await web.ExecuteScriptAsync(closeButton+".click()");
        await WaitDetail(() => Task.FromResult(!editor.IsVisible && Owned<PrismEditorWindow>(host, "_cutWindow") == null),
            "Cut released the saved window");
        await Until(gallery, "cut-back-in-gallery");
        var after = (await Js(marks)).GetInt32();
        Log("cut-module-marks", new { before, editorMarks, during, after, loadMs, clips = clips.GetArrayLength() });
        Check(after == 0 && host.IsVisible, "Cut returned to the original gallery without loading the editor there");
        await Shot("cut-03-return");
    }
}
