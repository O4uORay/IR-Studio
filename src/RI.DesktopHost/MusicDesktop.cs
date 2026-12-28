using System.Diagnostics;
using System.IO;
using System.Text.Json;
using System.Text.RegularExpressions;
using System.Windows;
using System.Windows.Threading;
using RI.Infrastructure.Data;
using Forms = System.Windows.Forms;
using Drawing = System.Drawing;

namespace RI.DesktopHost;

internal sealed record MusicOptions
{
    public string CloseMode { get; init; } = "exit";
    public bool Visible { get; init; }
    public bool Locked { get; init; }
    public string Lines { get; init; } = "both";
    public bool FollowAppFont { get; init; } = true;
    public string Font { get; init; } = "Source Han Sans VF";
    public int Size { get; init; } = 38;
    public string Start { get; init; } = "#1685FF";
    public string End { get; init; } = "#FFABB7";
    public string PendingTop { get; init; } = "#ECECEC";
    public string PendingBottom { get; init; } = "#ECECEC";
    public string Stroke { get; init; } = "#16151C";
    public string PendingStroke { get; init; } = "#16151C";
    public int Weight { get; init; } = 400;
    public int SubScale { get; init; } = 78;
    public int Outline { get; init; } 
    public int Shadow { get; init; } = 0;
    public int Opacity { get; init; } = 100;
    public int Gap { get; init; } = 7;
    public string Align { get; init; } = "center";
    public System.Drawing.Rectangle Bounds { get; init; }

    private static string Hex(string? value,string fallback) =>
        value is { Length: 7 } && Regex.IsMatch(value,"^#[a-fA-F0-9]{6}$") ? value : fallback;
    internal MusicOptions Clean() => this with {
        CloseMode = CloseMode is "tray" or "playing" ? CloseMode : "exit",
        Lines = Lines is "one" or "two" ? Lines : "both",
        Font = !string.IsNullOrWhiteSpace(Font) && Regex.IsMatch(Font, @"^[\p{L}\p{N} _-]{1,64}$") ? Font : "Microsoft YaHei UI",
        Start = Hex(Start,"#1685FF"), End = Hex(End,"#FFABB7"),
        PendingTop = Hex(PendingTop,"#ECECEC"), PendingBottom = Hex(PendingBottom,"#ECECEC"),
        Stroke = Hex(Stroke,"#16151C"), PendingStroke = Hex(PendingStroke,"#16151C"),
        Weight = Weight is 300 or 500 or 600 or 700 or 800 ? Weight : 400,
        SubScale = Math.Clamp(SubScale,50,100),
        Size = Math.Clamp(Size,16,86), Outline = Math.Clamp(Outline,0,6),
        Gap = Math.Clamp(Gap,0,30), Shadow = Math.Clamp(Shadow,0,18),
        Opacity = Math.Clamp(Opacity,25,100),
        Align = Align is "left" or "right" ? Align : "center"
    };
    internal bool Reside(bool playing) => CloseMode == "tray" || (CloseMode == "playing" && playing);
}

internal sealed record MusicWord(double At, int End);
internal sealed record MusicLine(double TimeSec, string Text, string? Translation, MusicWord[]? Words);
internal sealed record MusicTrack(string Title, string Artist, MusicLine[] Lines);
internal sealed record MusicClock(double Position, double Rate, bool Running);
internal sealed class LyricTimeline
{
    internal double Offset {get;set;}
    private MusicClock clock = new(0,1,false);
    private long stamp;
    internal MusicTrack Track { get; set; } = new("IR Music","",[]);
    internal void Sync(MusicClock update) { clock = update; stamp = Stopwatch.GetTimestamp(); }
    internal double Position => clock.Position + (clock.Running ? Stopwatch.GetElapsedTime(stamp).TotalSeconds * clock.Rate : 0);
    internal (string Main,string Sub,int Highlight,double Delay) Resolve(string mode, double time)
    {
        var lines = Track.Lines;
        int lo = 0, hi = lines.Length;
        while (lo < hi)
        {
            int mid = (lo + hi) / 2;
            if (lines[mid].TimeSec <= time) lo = mid + 1;
            else hi = mid;
        }
        var next = lo < lines.Length ? lines[lo].TimeSec : double.PositiveInfinity;
        var line = lo > 0 ? lines[lo-1] : null;
        var main = line?.Text ?? (string.IsNullOrWhiteSpace(Track.Title) ? "IR Music" : Track.Title);
        string sub = mode == "one" ? "" : line == null ? Track.Artist :
            mode == "two" ? (lo < lines.Length ? lines[lo].Text : "") : line.Translation ?? "";
        int highlight = -1;
        if (line?.Words is { Length: > 0 } words)
        {
            highlight = 0;
            foreach (var word in words)
            {
                if (word.At > time) { next = Math.Min(next,word.At); break; }
                highlight = Math.Clamp(word.End,0,main.Length);
            }
        }
        return (main,sub,highlight,clock.Running && clock.Rate > 0 ? (next-time)/clock.Rate : double.PositiveInfinity);
    }
}

internal sealed class MusicDesktop : IDisposable
{
    internal static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web);
    private readonly MainWindow host;
    private readonly string file;
    private readonly Forms.NotifyIcon icon;
    private readonly Drawing.Icon glyph;
    private IRSnap.IrFluentMenu? activeTrayMenu;
    private readonly LyricTimeline timeline = new();
    internal LyricTimeline Timeline=>timeline;
    private readonly DispatcherTimer save = new() { Interval = TimeSpan.FromMilliseconds(320) };
    private DesktopLyrics? overlay;
    private bool playing, hasTrack, dirty, exiting;
    private readonly DispatcherTimer exitTimeout = new() { Interval = TimeSpan.FromSeconds(2) };
    internal MusicOptions Options { get; private set; } = new();
    internal bool ShouldHide => !exiting && icon.Visible && (Options.Reside(playing) || host.Widgets?.Keep == true);
    internal bool InTray { get; private set; }
    internal MusicDesktop(MainWindow owner)
    {
        host = owner;
        file = Path.Combine(DatabaseFactory.DataDirectory, "music-desktop-v1.json");
        try { if (File.Exists(file))
            {
                var data = File.ReadAllText(file);
                Options = (JsonSerializer.Deserialize<MusicOptions>(data, Json) ?? new()).Clean();
                // Previously the user's choice and the old default used the same field.
                using var saved=JsonDocument.Parse(data);
                if (saved.RootElement.ValueKind==JsonValueKind.Object && saved.RootElement.TryGetProperty("font",out _) &&
                    !saved.RootElement.TryGetProperty("followAppFont",out _))
                    Options=Options with { FollowAppFont=false };
                // Upgrade only the unchanged v1 default appearance.
                if (!data.Contains("\"weight\"") && Options is { Start: "#FFE4AC", End: "#FFA882", Size: 36, Outline: 2, Shadow: 6, Opacity: 96, Gap: 4 })
                    Options = Options with { Start = "#1685FF", End = "#FFABB7", Size = 38, Outline = 0, Shadow = 0, Opacity = 100, Gap = 7 };
            } }
        catch (Exception e) when (e is IOException or JsonException or UnauthorizedAccessException) { App.Trace("音乐偏好读取失败 " + e.GetType().Name); }
        save.Tick += (_,_) => Flush();
        using var resource = System.Windows.Application.GetResourceStream(new Uri("pack://application:,,,/IR;component/Assets/Ray.ico")).Stream;
        glyph = new Drawing.Icon(resource,32,32);
        icon = new Forms.NotifyIcon { Icon = glyph, Text = "IR Studio" };
        ShowWhenReady();
        icon.MouseUp += (_,e) =>
        {
            if (e.Button == Forms.MouseButtons.Left) Restore();
            else if (e.Button == Forms.MouseButtons.Right) ShowUnifiedTrayMenu(Forms.Cursor.Position);
        };
        if (Options.Visible) ShowLyrics();
    }

    private void ShowUnifiedTrayMenu(Drawing.Point anchor)
    {
        if (activeTrayMenu is { IsDisposed: false })
        {
            activeTrayMenu.CloseMenu();
            activeTrayMenu = null;
            return;
        }

        IRSnap.Options snapOpts;
        try { snapOpts = IRSnap.Options.Load(); }
        catch { snapOpts = new IRSnap.Options(); }

        string Sc(string id)
        {
            var cmd = IRSnap.Options.Commands.FirstOrDefault(c => c.Id == id);
            if (cmd == null) return "";
            var b = snapOpts.Get(cmd);
            return b.Enabled && b.Key != Forms.Keys.None ? IRSnap.Bindings.Label(b.Key) : "";
        }

        var entries = new List<IRSnap.FluentMenuEntry>();

        // 1. Dynamic compact music card ONLY when a track is loaded/playing (zero disabled gray clutter when idle)
        if (hasTrack)
        {
            entries.Add(new IRSnap.FluentMenuEntry(
                Label: null,
                MusicCard: new IRSnap.FluentMenuMusicCard(
                    Title: string.IsNullOrWhiteSpace(timeline.Track.Title) ? global::IRSnap.InterfaceLanguage.Text("当前曲目", "Current track") : timeline.Track.Title,
                    Artist: string.IsNullOrWhiteSpace(timeline.Track.Artist) ? global::IRSnap.InterfaceLanguage.Text("IR Studio 音乐台", "IR Studio Music") : timeline.Track.Artist,
                    Playing: playing,
                    Cover: null,
                    OnPrev: () => host.SendTaskbarCommand("prev"),
                    OnTogglePlay: () => { playing = !playing; host.SendTaskbarCommand("toggle"); },
                    OnNext: () => host.SendTaskbarCommand("next"),
                    OnOpenStage: () => { Restore(); Emit("stage"); }
                )
            ));
            entries.Add(new IRSnap.FluentMenuEntry(null, IsSeparator: true));
        }

        // 2. Primary window entry
        entries.Add(new IRSnap.FluentMenuEntry(global::IRSnap.InterfaceLanguage.Text("打开 IR Studio", "Open IR Studio"), "openApp", OnClick: Restore));
        entries.Add(new IRSnap.FluentMenuEntry(null, IsSeparator: true));

        if (host.Widgets is { HasItems: true } widgets)
        {
            entries.Add(new IRSnap.FluentMenuEntry(global::IRSnap.InterfaceLanguage.Text("管理桌面小组件", "Manage desktop widgets"),
                "settings", OnClick: () => widgets.Event("manage", new {}, true)));
            entries.Add(new IRSnap.FluentMenuEntry(widgets.Hidden ? global::IRSnap.InterfaceLanguage.Text("显示所有组件", "Show all widgets")
                : global::IRSnap.InterfaceLanguage.Text("隐藏所有组件", "Hide all widgets"), "openApp",
                OnClick: () => widgets.Control(widgets.Hidden ? "showAll" : "hideAll")));
            entries.Add(new IRSnap.FluentMenuEntry(global::IRSnap.InterfaceLanguage.Text("解锁所有组件", "Unlock all widgets"),
                "lock", OnClick: () => widgets.Control("unlock")));
            entries.Add(new IRSnap.FluentMenuEntry(null, IsSeparator: true));
        }

        // 3. Unified Snap & Pin commands (routed through CORE-03 SnapHost)
        entries.Add(new IRSnap.FluentMenuEntry(global::IRSnap.InterfaceLanguage.Text("截图", "Capture"), "capture", Sc("capture"), () => host.SnapCommand("capture")));
        entries.Add(new IRSnap.FluentMenuEntry(global::IRSnap.InterfaceLanguage.Text("剪贴板贴图", "Pin clipboard"), "pin", Sc("paste"), () => host.SnapCommand("paste")));
        entries.Add(new IRSnap.FluentMenuEntry(global::IRSnap.InterfaceLanguage.Text("显示 / 隐藏全部贴图", "Show / hide pins"), "eye", Sc("show"), () => host.SnapCommand("show")));
        entries.Add(new IRSnap.FluentMenuEntry(global::IRSnap.InterfaceLanguage.Text("解除穿透与锁定", "Unlock and accept clicks"), "lock", OnClick: () => host.SnapCommand("unlock")));
        entries.Add(new IRSnap.FluentMenuEntry(null, IsSeparator: true));

        // 4. Music & Desktop Lyrics
        if (!hasTrack)
        {
            entries.Add(new IRSnap.FluentMenuEntry(global::IRSnap.InterfaceLanguage.Text("音乐台", "Music"), "music", OnClick: () => { Restore(); Emit("stage"); }));
        }
        entries.Add(new IRSnap.FluentMenuEntry(
            Options.Visible ? global::IRSnap.InterfaceLanguage.Text("隐藏桌面歌词", "Hide desktop lyrics") : global::IRSnap.InterfaceLanguage.Text("显示桌面歌词", "Show desktop lyrics"),
            "lyrics",
            OnClick: Toggle,
            Checked: Options.Visible));
        if (Options.Visible)
        {
            entries.Add(new IRSnap.FluentMenuEntry(
                Options.Locked ? global::IRSnap.InterfaceLanguage.Text("解锁桌面歌词", "Unlock lyrics") : global::IRSnap.InterfaceLanguage.Text("锁定桌面歌词", "Lock lyrics"),
                "lock",
                OnClick: Lock,
                Checked: Options.Locked));
        }
        entries.Add(new IRSnap.FluentMenuEntry(global::IRSnap.InterfaceLanguage.Text("设置…", "Settings…"), "settings", OnClick: () => { Restore(); Emit("settings"); }));
        entries.Add(new IRSnap.FluentMenuEntry(null, IsSeparator: true));
        entries.Add(new IRSnap.FluentMenuEntry(global::IRSnap.InterfaceLanguage.Text("完全退出", "Quit IR"), "exit", OnClick: Exit, Danger: true));

        activeTrayMenu = new IRSnap.IrFluentMenu(entries);
        activeTrayMenu.FormClosed += (_, _) => activeTrayMenu = null;
        activeTrayMenu.ShowAt(anchor);
    }

    private bool disposed;
    private async void ShowWhenReady()
    {
        await host.TrayReady;
        if(!disposed)icon.Visible=true;
    }
    internal async void Notify(string text,bool warning)
    {
        await host.TrayReady;
        if(!disposed)icon.ShowBalloonTip(3000,"IR Studio",text,warning?Forms.ToolTipIcon.Warning:Forms.ToolTipIcon.Info);
    }

    internal void ClearPlayback(){
        timeline.Track=new("IR Music","",[]);timeline.Sync(new(0,1,false));overlay?.Refresh();
    }
    internal void Playback(bool available, bool active) { hasTrack = available; playing = available && active; overlay?.Playback(playing); }
    internal void HideHost()
    {
        InTray = true;
        Emit("background");
        host.Hide();
    }
    internal void Restore()
    {
        if (!host.IsVisible) host.Show();
        if (host.WindowState == WindowState.Minimized) host.WindowState = WindowState.Normal;
        InTray = false;
        Emit("foreground");
        host.Activate();
    }
    internal void Exit()
    {
        if (host.Widgets?.HasDraft==true){host.Widgets.RevealDrafts();return;}
        if (exiting) return;
        exiting = true;
        host.SnapCommand("stop");
        exitTimeout.Tick += (_,_) => { exitTimeout.Stop(); host.Close(); };
        exitTimeout.Start();
        Emit("exit");
    }
    private void Emit(string action) => host.WebView.CoreWebView2?.PostWebMessageAsJson(
        JsonSerializer.Serialize(new { @event = "musicDesktop", action, options = Options, background = InTray }, Json));
    internal void Toggle() => Apply(Options with { Visible = !Options.Visible });
    internal void Lock() => Apply(Options with { Locked = !Options.Locked });
    private void Command(string action)
    {
        if(action=="stage"&&host.FocusStage())return;
        if (action is "settings" or "stage") { if(host.WebView.CoreWebView2==null){host.RestoreStudio();return;}Restore(); Emit(action); }
        else host.SendTaskbarCommand(action);
    }
    private void ShowLyrics()
    {
        if (overlay is null)
        {
            overlay = new DesktopLyrics(timeline,Options,Command,Lock,Toggle,Remember);
            overlay.Playback(playing);
            overlay.Show();
        }
        else overlay.Configure(Options);
    }
    private void Remember(Drawing.Rectangle bounds)
    {
        Options = Options with { Bounds = bounds };
        QueueSave();
    }
    internal void Apply(MusicOptions options)
    {
        Options = options.Clean() with { Bounds = Options.Bounds };
        if (Options.Visible) ShowLyrics();
        else { overlay?.Close(); overlay = null; if(host.Widgets?.IslandActive!=true)timeline.Track = new("IR Music","",[]); }
        QueueSave();
        Emit("options");host.SendMusicOptions();
    }
    private void QueueSave() { dirty = true; save.Stop(); save.Start(); }
    private void Flush()
    {
        save.Stop();
        if (!dirty) return;
        try
        {
            var temp = file + "." + Environment.ProcessId + ".tmp";
            File.WriteAllText(temp, JsonSerializer.Serialize(Options,Json));
            File.Move(temp,file,true);
            dirty = false;
        }
        catch (Exception e) when (e is IOException or UnauthorizedAccessException) { App.Trace("音乐偏好保存失败 " + e.GetType().Name); }
    }
    internal object Request(JsonElement args)
    {
        switch(args.GetProperty("action").GetString())
        {
            case "fonts":
                return System.Windows.Media.Fonts.SystemFontFamilies.Select(f=>f.Source)
                    .Where(f=>Regex.IsMatch(f, @"^[\p{L}\p{N} _-]{1,64}$")).Distinct().Order().ToArray();
            case "get": break;
            case "toggle": Toggle(); break;
            case "lock": Lock(); break;
            case "set": Apply(args.GetProperty("options").Deserialize<MusicOptions>(Json)!); break;
            case "sync":
                if (overlay is null && host.Widgets?.IslandActive!=true) break;
                if (args.TryGetProperty("track",out var track)){
                    var next=track.Deserialize<MusicTrack>(Json)!;
                    if(next.Title!=timeline.Track.Title || next.Artist!=timeline.Track.Artist)timeline.Offset=0;
                    timeline.Track=next;
                }
                timeline.Sync(args.GetProperty("clock").Deserialize<MusicClock>(Json)!);
                overlay?.Refresh();
                return true;
        }
        return new { options = Options, background = InTray };
    }
    public void Dispose()
    {
        exitTimeout.Stop();
        disposed = true;
        activeTrayMenu?.CloseMenu();
        activeTrayMenu = null;
        icon.Visible = false;
        icon.Dispose();
        glyph.Dispose();
        overlay?.Close();
        overlay = null;
        Flush();
    }
}
