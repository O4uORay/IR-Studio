using System.Diagnostics;
using System.Runtime.InteropServices;
using RI.DesktopHost;

internal sealed partial class PhotoWallSmoke
{
    private static bool PerfOnly => Environment.GetEnvironmentVariable("IR_WALL_PERF_ONLY") == "1";

    // Use native window dimensions, never device emulation or synthetic scaling.
    private async Task SizeForPerformance(MainWindow host)
    {
        for (int attempt = 0; attempt < 3; attempt++)
        {
            var v = await Js("[innerWidth,innerHeight,devicePixelRatio]");
            var dw = 1920 - v[0].GetInt32();
            var dh = 1080 - v[1].GetInt32();
            if (dw == 0 && dh == 0) break;
            host.Width = Math.Max(host.MinWidth, host.ActualWidth + dw);
            host.Height = Math.Max(host.MinHeight, host.ActualHeight + dh);
            await Task.Delay(450);
        }
        var viewport = await Js("[innerWidth,innerHeight,devicePixelRatio]");
        Log("perf-window", new { viewport, host.ActualWidth, host.ActualHeight, webView = core.Environment.BrowserVersionString });
        Check(viewport[0].GetInt32() == 1920 && viewport[1].GetInt32() == 1080, "native viewport 1920x1080");
    }

    private sealed record ProcessSample(int Pid, long Started, double CpuMs, long PrivateBytes);

    private List<ProcessSample> WallProcesses()
    {
        var rows = new List<ProcessSample>();
        foreach (var id in core.Environment.GetProcessInfos().Select(p => p.ProcessId).Append(Environment.ProcessId).Distinct())
        {
            try
            {
                using var p = Process.GetProcessById(id);
                rows.Add(new(id, p.StartTime.ToFileTimeUtc(), p.TotalProcessorTime.TotalMilliseconds, p.PrivateMemorySize64));
            }
            catch (Exception e) when (e is ArgumentException or InvalidOperationException or System.ComponentModel.Win32Exception)
            {
                Log("perf-process-unavailable", new { id, reason = e.GetType().Name });
            }
        }
        return rows;
    }

    private async Task ProfileWall()
    {
        await Enter();
        bool blurred = PerfOnly && Environment.GetEnvironmentVariable("IR_WALL_PERF_BLUR") == "1";
        var hasButton = (await Js("!!document.querySelector('[data-wall-blur]')")).GetBoolean();
        Log("perf-background", new { requestedBlur = blurred, hasButton });
        if (hasButton)
        {
            Check((await Js("document.querySelector('[data-wall-blur]').getAttribute('aria-pressed')==='false'")).GetBoolean(),
                "wall starts with clarity enabled");
            if (blurred) await SetWallBlur(true, false);
        }
        else if (blurred) throw new InvalidOperationException("Blur mode unavailable in this build.");
        await Until("WallProbe.idle()", "perf idle before measurement", 18000);
        using var gpu = new WallGpuCounters();
        await Task.Delay(1800);
        Log("perf-start-geometry", await Js("WallProbe.geometry()"));
        // The silent interval has no rAF observer. Other phases measure the
        // WebView's callback spacing, not the number of physical GPU presents.
        async Task Sample(string phase, Func<Task> work, bool observe = true)
        {
            gpu.Begin();
            var before = WallProcesses();
            var timer = Stopwatch.StartNew();
            if (observe) await Js("WallProbe.start()");
            await work();
            var frames = observe ? await Js("WallProbe.end()") : (System.Text.Json.JsonElement?)null;
            timer.Stop();
            var after = WallProcesses();
            var matched = before.Join(after, a => (a.Pid, a.Started), b => (b.Pid, b.Started),
                (a,b) => new { b.Pid, delta = b.CpuMs - a.CpuMs }).ToArray();
            var cpuMs = matched.Length > 0 ? matched.Sum(x => x.delta) : (double?)null;
            var elapsedMs = timer.Elapsed.TotalMilliseconds;
            var sample = gpu.End(matched.Select(x => x.Pid).ToHashSet());
            Log("perf-" + phase, new {
                elapsedMs, frames, cpuMs, cpuCorePct = cpuMs * 100 / elapsedMs,
                beforeBytes = before.Sum(x=>x.PrivateBytes), privateBytes = after.Sum(x=>x.PrivateBytes),
                beforeCount = before.Count, afterCount = after.Count, matchedCount = matched.Length,
                gpu = sample, after, camera = await Js("WallProbe.data()")
            });
        }
        if (RecheckOnly)
        {
            // Preserve the same warm-up interval without repeating the two idle probes.
            await Task.Delay(4800);
        }
        else
        {
            await Sample("silent", () => Task.Delay(2400), false);
            await Sample("idle", () => Task.Delay(2400));
        }
        var initial = (await Js("WallProbe.signature()")).GetString();
        var (x,y,_) = await Target("image");
        double dx = x >= 960 ? -540 : 540;
        double dy = y >= 540 ? -90 : 90;
        Log("perf-gesture", new {x,y,dx,dy,steps=120,delayMs=16});
        async Task Pan(string label)
        {
            await Sample(label, async () =>
            {
                await Drag(x,y,dx,dy,"left",120);
                await Pointer("mouseReleased",x+dx,y+dy,"left",0,1);
            });
            await Until("WallProbe.idle()&&WallProbe.data().focused!=='true'", "perf settled "+label, 18000);
            Check((await Js("WallProbe.signature()")).GetString()!=initial, label+" moved wall");
        }
        await Pan("pan");
        if (!RecheckOnly) await Sample("settled", () => Task.Delay(2400));
        Log("perf-end-geometry", await Js("WallProbe.geometry()"));
        if (!PerfOnly || Environment.GetEnvironmentVariable("IR_WALL_RENDER_BUDGET")=="1")
        {
            // Start both passes from the same camera position and use the exact same pointer path.
            await Back();
            await Enter();
            await InspectCards();
            await InspectBackground(async () =>
            {
                Check((await Js("WallProbe.signature()")).GetString()==initial,"matching start for blur comparison");
                await Task.Delay(900);
                await Pan("blur-pan");
                Log("perf-blur-geometry",await Js("WallProbe.geometry()"));
            });
        }
        if (PerfOnly && Environment.GetEnvironmentVariable("IR_WALL_RENDER_BUDGET")=="1")
        {
            await ClickControl("[data-wall-effects]");
            await Until("!!document.querySelector('[data-wall-drawer]')","final controls ready");
            await Task.Delay(310);
            await Shot("11a-effects");
            await Key("Escape");
        }
        var errors = await Js("WallProbe.errors");
        Log("page-errors",errors);
        Check(errors.GetArrayLength()==0, "no unhandled wall exceptions");
        await Back();
    }

    // Sample PDH only at phase boundaries. Match the isolated process group
    // before aggregating. Missing counters remain null, never a fabricated zero.
    private sealed class WallGpuCounters : IDisposable
    {
        [DllImport("pdh.dll", ExactSpelling=true, CharSet=CharSet.Unicode)]
        private static extern uint PdhOpenQueryW(string? source, nuint context, out nint query);
        [DllImport("pdh.dll", ExactSpelling=true, CharSet=CharSet.Unicode)]
        private static extern uint PdhAddEnglishCounterW(nint query, string path, nuint context, out nint counter);
        [DllImport("pdh.dll")] private static extern uint PdhCollectQueryData(nint query);
        [DllImport("pdh.dll")] private static extern uint PdhCloseQuery(nint query);
        [DllImport("pdh.dll", ExactSpelling=true)]
        private static extern uint PdhGetFormattedCounterArrayW(nint counter, uint format, ref uint bytes, out uint count, nint buffer);

        [StructLayout(LayoutKind.Sequential)]
        private struct Entry { public nint Name; public uint Status; public double Value; }

        private nint query;
        private readonly nint busy, dedicated, shared;
        private bool started;

        internal WallGpuCounters()
        {
            try
            {
                if (PdhOpenQueryW(null, 0, out query) != 0) { query = 0; return; }
                busy = Add(@"\GPU Engine(*)\Utilization Percentage");
                dedicated = Add(@"\GPU Process Memory(*)\Dedicated Usage");
                shared = Add(@"\GPU Process Memory(*)\Shared Usage");
            }
            catch (Exception e) when (e is DllNotFoundException or EntryPointNotFoundException)
            {
                Dispose();
            }
        }

        private nint Add(string path) => PdhAddEnglishCounterW(query, path, 0, out var handle) == 0 ? handle : 0;
        internal void Begin() => started = query != 0 && PdhCollectQueryData(query) == 0;

        private static double? Read(nint counter, HashSet<int> pids, bool engine)
        {
            if (counter == 0) return null;
            const uint MoreData = 0x800007D2;
            const uint Format = 0x200 | 0x8000; // DOUBLE | NOCAP100
            uint bytes = 0;
            if (PdhGetFormattedCounterArrayW(counter, Format, ref bytes, out _, 0) != MoreData ||
                bytes == 0 || bytes > 64 * 1024 * 1024) return null;
            var buffer = Marshal.AllocHGlobal((int)bytes);
            try
            {
                int size = Marshal.SizeOf<Entry>();
                if (PdhGetFormattedCounterArrayW(counter, Format, ref bytes, out var count, buffer) != 0 ||
                    count > bytes / size) return null;
                var totals = new Dictionary<string,double>(StringComparer.OrdinalIgnoreCase);
                for (int i = 0; i < count; i++)
                {
                    var item = Marshal.PtrToStructure<Entry>(buffer + i * size);
                    if (item.Status > 1 || !double.IsFinite(item.Value) || item.Value < 0) continue;
                    var name = Marshal.PtrToStringUni(item.Name);
                    if (name == null || !name.StartsWith("pid_",StringComparison.OrdinalIgnoreCase)) continue;
                    int end = name.IndexOf('_',4);
                    if (end < 0 || !int.TryParse(name.AsSpan(4,end-4),out var pid) || !pids.Contains(pid)) continue;
                    // Sum across our PIDs per adapter + engine, then report the busiest engine.
                    string key = engine ? name[end..].Split('#')[0] : "";
                    totals[key] = totals.GetValueOrDefault(key) + item.Value;
                }
                return totals.Count == 0 ? null : totals.Values.Max();
            }
            finally { Marshal.FreeHGlobal(buffer); }
        }

        internal object End(HashSet<int> pids)
        {
            bool ok = started && PdhCollectQueryData(query) == 0;
            return new {
                busiestEnginePct = ok ? Read(busy,pids,true) : null,
                dedicatedBytes = ok ? Read(dedicated,pids,false) : null,
                sharedBytes = ok ? Read(shared,pids,false) : null
            };
        }

        public void Dispose()
        {
            if (query != 0) PdhCloseQuery(query);
            query = 0;
        }
    }
}
