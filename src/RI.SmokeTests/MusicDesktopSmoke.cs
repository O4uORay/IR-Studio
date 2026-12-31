using System.Diagnostics;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Text.Json;
using System.Windows.Interop;
using System.Windows.Threading;
using RI.Core.Entities;
using RI.DesktopHost;
using RI.Infrastructure.Data;

internal static class MusicDesktopSmoke
{
    [DllImport("user32.dll")] private static extern nint GetThreadDesktop(uint tid);
    [DllImport("kernel32.dll")] private static extern uint GetCurrentThreadId();
    [DllImport("user32.dll",CharSet=CharSet.Unicode)] private static extern bool GetUserObjectInformationW(nint handle,int index,System.Text.StringBuilder name,int length,out int need);
    [DllImport("user32.dll")] private static extern int GetWindowLongW(nint h,int index);
    [DllImport("user32.dll")] private static extern bool SetWindowPos(nint h,nint after,int x,int y,int w,int height,uint flags);
    [DllImport("user32.dll")] private static extern nint SendMessageW(nint h,int msg,nint wp,nint lp);
    private static void Check(bool value,string reason)
    {
        if (!value) throw new InvalidOperationException(reason);
        Console.WriteLine("PASS " + reason);
    }
    private static T Field<T>(object owner,string name) => (T)owner.GetType()
        .GetField(name,BindingFlags.NonPublic|BindingFlags.Instance)!.GetValue(owner)!;

    internal static int CheckClosePolicy()
    {
        using var run = TestRunDirectory.Create("close-policy");
        var file = Path.Combine(run.Root, "music-desktop-v1.json");
        var fresh = MusicOptions.Read(file);
        Check(!fresh.Reside(false) && fresh.Reside(false, true) && !fresh.CloseModeExplicit,
            "default exits except for legacy widget residence");
        foreach (var mode in new[] { "exit", "playing", "tray" })
        {
            File.WriteAllText(file, JsonSerializer.Serialize(new { closeMode = mode, size = 52, font = "SimSun" }));
            var legacy = MusicOptions.Read(file);
            Check(legacy.CloseMode == mode && !legacy.CloseModeExplicit && legacy.Reside(false, true)
                && legacy.Size == 52 && !legacy.FollowAppFont, "legacy close and lyric choices: " + mode);
            var candidate = new MusicOptionsWriter(file, legacy);
            candidate.SaveAsync(legacy, mode).GetAwaiter().GetResult();
            var selected = candidate.Saved;
            var reloaded = MusicOptions.Read(file);
            Check(reloaded == selected && reloaded.CloseModeExplicit && reloaded.Size == 52,
                "explicit choice persisted: " + mode);
            foreach (var playing in new[] { false, true })
            foreach (var widgets in new[] { false, true })
            {
                var expected = mode == "tray" || (mode == "playing" && (playing || widgets));
                Check(reloaded.Reside(playing, widgets) == expected, $"mode={mode} playing={playing} widgets={widgets}");
            }
        }
        var malformed = new MusicOptions { CloseMode = "bad", CloseModeExplicit = true }.Clean();
        Check(!malformed.CloseModeExplicit && malformed.Reside(false, true), "invalid mode cannot force exit");
        var options = MusicOptions.Read(file);
        var writer = new MusicOptionsWriter(file, options);
        var modes = new[] { "tray", "playing", "exit" };
        var watch = Stopwatch.StartNew();
        for (var i = 0; i < 60; i++)
        {
            writer.SaveAsync(options, modes[i % modes.Length]).GetAwaiter().GetResult();
            options = writer.Saved;
            if (MusicOptions.Read(file) != options) throw new InvalidDataException("Stale close setting");
        }
        Console.WriteLine($"CLOSE_POLICY_WRITE_READ_60_MS={watch.Elapsed.TotalMilliseconds:F2}");
        using (File.Open(file, FileMode.Open, FileAccess.Read, FileShare.Read))
        {
            try
            {
                writer.SaveAsync(options, "tray").GetAwaiter().GetResult();
                throw new InvalidOperationException("Locked configuration reported success");
            }
            catch (Exception ex) when (ex is IOException or UnauthorizedAccessException) { }
        }
        Check(MusicOptions.Read(file) == options && !Directory.EnumerateFiles(run.Root, "*.tmp").Any(),
            "failed replacement preserves previous close setting and clears staging file");
        Check(writer.Saved == options, "failed write keeps previous effective mode");
        var writes = new List<Task> { writer.SaveAsync(options, "playing") };
        for (var i = 0; i < 120; i++)
            writes.Add(writer.SaveAsync(options with { Size = 20 + i % 40 }));
        writes.Add(writer.SaveAsync(options, "tray"));
        writes.Add(writer.SaveAsync(options with { Size = 43, Locked = true }));
        writer.Completion.WaitAsync(TimeSpan.FromSeconds(10)).GetAwaiter().GetResult();
        Task.WhenAll(writes).GetAwaiter().GetResult();
        Check(MusicOptions.Read(file) == writer.Saved &&
            writer.Saved is { CloseMode: "tray", CloseModeExplicit: true, Size: 43, Locked: true },
            "mode and rapid lyrics edits share the ordered writer without stale replacement");
        Console.WriteLine($"CLOSE_POLICY_BATCHES={writes.Distinct().Count()}/{writes.Count}");
        Console.WriteLine("CLOSE_POLICY=PASS");
        return 0;
    }

    internal static int Run()=>Run(false);
    internal static int Run(bool forge)
    {
        using var run = TestRunDirectory.Create(forge?"forge":"music-desktop");
        run.UseAsDatabaseDirectory();
        Environment.SetEnvironmentVariable("IR_WEBVIEW_USER_DATA",Path.Combine(run.Root,"profile"));
        DatabaseFactory.Initialize();
        var name = new System.Text.StringBuilder(128);
        Check(GetUserObjectInformationW(GetThreadDesktop(GetCurrentThreadId()), 2, name, 256, out _) &&
            name.ToString().StartsWith("IRMusic", StringComparison.Ordinal), "private desktop required");
        // Both native suites open a real IR window on the private desktop.
        {
            File.WriteAllText(Path.Combine(run.Root, ".ir-studio-isolated-test"), forge ? "forge" : "music-desktop");
            Environment.SetEnvironmentVariable("IR_CARD_ISOLATED", "1");
            Environment.SetEnvironmentVariable("IR_SUPPRESS_SYSTEM_MEDIA", "1");
            Environment.SetEnvironmentVariable("WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS",
                "--disable-features=HardwareMediaKeyHandling --mute-audio");
            App.ConfigureCardTest();
            Check(App.TestRunUsesIsolatedData, "marked profile, global shortcuts and system media disabled");
        }
        var library = new LibraryRepository();
        var folder = library.AddFolder(Directory.CreateDirectory(Path.Combine(run.Root,"songs")).FullName);
        for(int i=1;!forge&&i<=2;i++)
        {
            var file = new FileInfo(Path.Combine(folder.Path,"IR - Sample"+i+".wav"));
            using (var writer = new BinaryWriter(file.Create()))
            {
                const int bytes = 8000*2*100;
                writer.Write("RIFF"u8); writer.Write(bytes+36); writer.Write("WAVEfmt "u8); writer.Write(16);
                writer.Write(0x00010001); writer.Write(8000); writer.Write(16000); writer.Write(0x00100002);
                writer.Write("data"u8); writer.Write(bytes); writer.Write(new byte[bytes]);
            }
            File.WriteAllLines(Path.ChangeExtension(file.FullName,".lrc"),Enumerable.Range(0,50)
                .Select(n=>$"[00:{n:00}.00]<00:{n:00}.00>白<00:{n:00}.50>露{n}\n[00:{n:00}.00]Dew {n}"));
            file.Refresh();
            library.UpsertImage(new ImageItem { FolderId=folder.Id,Path=file.FullName,FileName=file.Name,
                Extension=".wav",SizeBytes=file.Length,ModifiedAt=file.LastWriteTimeUtc.Ticks,IndexedAt=DateTimeOffset.UtcNow.ToUnixTimeMilliseconds() });
        }
        Exception? failure=null;
        var thread=new Thread(()=>{
            try
            {
                var dispatcher=Dispatcher.CurrentDispatcher;
                dispatcher.InvokeAsync(async ()=>{
                    try { if(forge)await ForgeSmoke.Verify();else await Verify(); }
                    catch(Exception ex){ failure=ex; }
                    finally { dispatcher.BeginInvokeShutdown(DispatcherPriority.Background); }
                });
                Dispatcher.Run();
            }
            catch(Exception ex){ failure=ex; }
        }) { IsBackground=true };
        thread.SetApartmentState(ApartmentState.STA);
        thread.Start();
        if(!thread.Join(90000)) throw new TimeoutException("music UI");
        if(failure!=null) throw new AggregateException(failure);
        Console.WriteLine("MUSIC_DESKTOP_OK");
        return 0;
    }

    private static async Task Verify()
    {
        var options=new MusicOptions();
        Check(!options.Reside(true) && !(options with {CloseMode="playing"}).Reside(false) &&
            (options with {CloseMode="playing"}).Reside(true) && (options with {CloseMode="tray"}).Reside(false),"three close policies");
        var clean = new MusicOptions { PendingTop="oops", Stroke="transparent", Weight=900, SubScale=5 }.Clean();
        Check(clean.PendingTop=="#ECECEC" && clean.Stroke=="#16151C" && clean.Weight==400 && clean.SubScale==50 && clean.Outline==0,"lyrics defaults and color validation");
        var clock=new LyricTimeline { Track=new("Title","Artist",[new(1,"AB","甲乙",[new(1,1),new(1.4,2)]),new(2,"C",null,null)]) };
        Check(clock.Resolve("both",0).Sub=="Artist" && clock.Resolve("both",1.1).Highlight==1 &&
            clock.Resolve("both",1.5).Highlight==2 && clock.Resolve("both",2.1).Highlight==-1 &&
            clock.Resolve("two",1).Sub=="C" && clock.Resolve("one",1).Sub=="","word / line / translation / title");
        var screen=new System.Drawing.Rectangle(-1920,0,1920,1080);
        Check(screen.Contains(DesktopLyrics.Fit(new(3000,-900,900,190),screen,1.5)) &&
            DesktopLyrics.Edge(1,1,600,180)==13 && DesktopLyrics.Edge(599,179,600,180)==17,"unplugged monitor / DPI / resize");
        var host=new MainWindow(DesktopBridge.PreloadUiSettings(Task.CompletedTask), new SplashWindow(dark: true), "dark") { ShowActivated=false,ShowInTaskbar=false };
        host.Show();
        async Task Wait(Func<Task<bool>> valid,string reason)
        {
            for(int i=0;i<150;i++){if(await valid()){Console.WriteLine("PASS "+reason);return;} await Task.Delay(100);}
            throw new TimeoutException(reason);
        }
        await Wait(()=>Task.FromResult(host.WebView.CoreWebView2!=null),"WebView2");
        var core=host.WebView.CoreWebView2!;
        core.IsMuted=true;
        var exited=new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        core.Environment.BrowserProcessExited+=(_,_)=>exited.TrySetResult();
        async Task<bool> Js(string expression)=>await core.ExecuteScriptAsync(expression)=="true";
        await Wait(()=>Js("document.querySelectorAll('.cs-gallery-card[data-media-kind=audio]').length===2 && !document.querySelector('.cs-startup-handoff')"),"two audio cards");
        var face=LyricSurface.LyricTypeface(new MusicOptions().Font,400);
        Check(face.TryGetGlyphTypeface(out var glyph)&&glyph.FamilyNames.Values.Contains("Source Han Sans VF")&&glyph.CharacterToGlyphMap.ContainsKey('歌'),"actual packaged Source Han Sans VF glyph");
        var music=Field<MusicDesktop>(host,"_music");
        Check(music!=null,"tray constructed");
        var icon=Field<System.Windows.Forms.NotifyIcon>(music!,"icon");
        Check(icon.Visible && icon.Icon!=null,"IR icon visible");
        await core.ExecuteScriptAsync("document.querySelector('[aria-label=偏好设置]').click()");
        await Wait(()=>Js("!!document.querySelector('.cs-settings-nav')"),"settings opened");
        await core.ExecuteScriptAsync("[...document.querySelectorAll('.cs-settings-nav button')].find(b=>b.textContent.includes('音乐与托盘')).click()");
        await Wait(()=>Js("document.querySelectorAll('.ir-verse-colors button').length===6"),"six palettes");
        await core.ExecuteScriptAsync("document.querySelectorAll('.ir-verse-colors button')[2].click()");
        await core.ExecuteScriptAsync("document.querySelector('[data-open-general]').click()");
        await Wait(()=>Js("!!document.querySelector('.ir-close-options input[value=exit]:enabled')"),"general close choices");
        await core.ExecuteScriptAsync("document.querySelector('.ir-close-options input[value=exit]').click()");
        await Wait(()=>Task.FromResult(music!.Options.CloseModeExplicit && music.Options.CloseMode=="exit"),"confirm old default exit");
        await Wait(()=>Js("!!document.querySelector('.ir-close-options input[value=tray]:enabled')"),"exit write acknowledged");
        await core.ExecuteScriptAsync("document.querySelector('.ir-close-options input[value=tray]').click()");
        await Wait(()=>Js("!!document.querySelector('.ir-close-options input[value=tray]:checked:enabled')"),"tray policy selected");
        await core.ExecuteScriptAsync("document.querySelector('[data-tray-playing]').click()");
        await Wait(()=>Task.FromResult(music!.Options.CloseMode=="playing" && music.Options.Start=="#f0dfff"),"web settings delivered");
        Check(MusicOptions.Read(Path.Combine(DatabaseFactory.DataDirectory,"music-desktop-v1.json"))
            is { CloseMode:"playing",CloseModeExplicit:true }, "close choice saved before settings dismiss");
        foreach (var action in new[] { "confirmExit", "cancelExit", "setCloseMode" })
        {
            try
            {
                music!.Request(JsonSerializer.SerializeToElement(new { action, exitId = 1, closeMode = "tray" }));
                throw new InvalidOperationException("Auxiliary viewer accepted " + action);
            }
            catch (UnauthorizedAccessException) { }
        }
        music!.Request(JsonSerializer.SerializeToElement(new {
            action="set",options=music.Options with {CloseMode="exit",CloseModeExplicit=false}
        },MusicDesktop.Json));
        Check(music.Options.CloseMode=="playing" && music.Options.CloseModeExplicit, "stale remote lyric write preserves close mode");
        await core.ExecuteScriptAsync("document.querySelector('.cs-modal-head button').click()");
        await Wait(()=>Js("!document.querySelector('.cs-settings-nav')"),"settings closed");
        void Click(string label)
        {
            // Exercise the current unified tray and its dynamic playback card on the private desktop.
            var type=music!.GetType();
            type.GetMethod("ShowUnifiedTrayMenu",BindingFlags.Instance|BindingFlags.NonPublic)!.Invoke(music,new object[]{new System.Drawing.Point(100,100)});
            var menu=Field<object>(music,"activeTrayMenu");
            var entries=Field<System.Collections.IEnumerable>(menu,"_entries").Cast<object>().ToArray();
            object? Prop(object item,string key)=>item.GetType().GetProperty(key)!.GetValue(item);
            var command=label switch {"播放"=>"OnTogglePlay","下一首"=>"OnNext","上一首"=>"OnPrev","打开音乐台"=>"OnOpenStage",_=>null};
            var action=command==null
              ? Prop(entries.Single(e=>Equals(Prop(e,"Label"),label)),"OnClick")
              : Prop(entries.Select(e=>Prop(e,"MusicCard")).Single(v=>v!=null)!,command);
            menu.GetType().GetMethod("CloseMenu",BindingFlags.Instance|BindingFlags.Public|BindingFlags.NonPublic)!.Invoke(menu,null);
            ((Action)action!)();
        }
        await core.ExecuteScriptAsync("""
            (()=>{const c=document.querySelector('.cs-gallery-card[data-media-kind=audio]'),r=c.querySelector('.cs-card-media')?.getBoundingClientRect()??c.getBoundingClientRect();
            const p={clientX:r.x+r.width/2,clientY:r.y+r.height/2,isPrimary:true,pointerId:1,button:0,bubbles:true,detail:1};
            c.dispatchEvent(new PointerEvent('pointerdown',p));c.dispatchEvent(new PointerEvent('pointerup',p));c.dispatchEvent(new MouseEvent('click',p))})()
            """);
        const string Audio="[...document.querySelectorAll('audio')].find(a=>!a.paused)";
        await Wait(()=>Js("!!"+Audio),"global playback");
        await core.ExecuteScriptAsync("window.testAudio="+Audio+";window.firstSrc=testAudio.src;");
        await Wait(()=>Js("!!document.querySelector('.ir-lyrics-switch')"),"dock entry");
        await core.ExecuteScriptAsync("document.querySelector('.ir-lyrics-switch').click()");
        await Wait(()=>Task.FromResult(music!.Options.Visible),"dock shows lyrics");
        music!.Apply(music.Options with {Size=42});
        var overlay=Field<DesktopLyrics>(music,"overlay");
        var handle=new WindowInteropHelper(overlay).Handle;
        var timeline=Field<LyricTimeline>(music,"timeline");
        await Wait(()=>Task.FromResult(timeline.Track.Lines.Length==50 && timeline.Track.Lines[0].Words?.Length==2),"real lyric payload");
        SetWindowPos(handle,0,66,77,700,190,0x14);
        SendMessageW(handle,0x232,0,0);
        Check(music.Options.Bounds.Width==700 && music.Options.Bounds.Left==66,"move and resize persisted");
        Check(SendMessageW(handle,0x84,0,(120<<16)|120)==1 && overlay.IsHitTestVisible,"unlocked hit test");
        var tools = Field<System.Windows.Controls.Border>(overlay,"tools");
        var now=Environment.TickCount64;
        overlay.UpdateHover(false,now+500);
        Check(!tools.IsVisible,"idle toolbar hidden");
        SendMessageW(handle,0xa0,13,(78<<16)|67);
        Check(tools.IsVisible,"resize border reveals toolbar");
        SendMessageW(handle,0x231,0,0);
        overlay.UpdateHover(false,now+1000);
        Check(tools.IsVisible,"drag beyond border retains toolbar");
        SendMessageW(handle,0x232,0,0);
        overlay.UpdateHover(false,now+1500);
        Check(!tools.IsVisible,"release away from window hides toolbar");
        var custom=music.Options;
        music.Apply(new MusicOptions { Visible=true, CloseMode="playing" });
        var surface=Field<LyricSurface>(overlay,"surface");
        void Capture(string name)
        {
            if (Environment.GetEnvironmentVariable("IR_MUSIC_LOG") is not { } log) return;
            overlay.UpdateLayout();
            var image=new System.Windows.Media.Imaging.RenderTargetBitmap((int)overlay.ActualWidth,(int)overlay.ActualHeight,96,96,System.Windows.Media.PixelFormats.Pbgra32);
            image.Render(overlay);
            var encoder=new System.Windows.Media.Imaging.PngBitmapEncoder();
            encoder.Frames.Add(System.Windows.Media.Imaging.BitmapFrame.Create(image));
            using var stream=File.Create(Path.ChangeExtension(log,name+".png"));
            encoder.Save(stream);
        }
        surface.Set(music.Options,"Moonlight on the hills","月光落在远山的肩上",-1);
        Capture("idle");
        tools.Visibility=System.Windows.Visibility.Visible;
        Capture("hover");
        music.Apply(custom with { PendingTop="#123456", PendingBottom="#345678", Stroke="#ABCDEF", PendingStroke="#111111", Weight=500, SubScale=82 });
        Click("锁定桌面歌词");
        Check(!tools.IsVisible && !overlay.IsHitTestVisible && SendMessageW(handle,0x84,0,(120<<16)|120)==-1 &&
            SendMessageW(handle,0x84,0,(78<<16)|67)==-1,"locked body and edge pass through");
        SendMessageW(handle,0x112,0xf010,0);
        SendMessageW(handle,0x112,0xf000,0);
        Check(!overlay.IsHitTestVisible && music.Options.Bounds.Width==700 && music.Options.Bounds.Left==66,"locked move and resize commands suppressed");
        Check((GetWindowLongW(handle,-20)&0x20)!=0,"mouse passthrough");
        music.Lock();
        Check((GetWindowLongW(handle,-20)&0x20)==0,"unlock");
        music.Lock();
        now=Environment.TickCount64;
        overlay.UpdateHover(true,now);
        var chip=Field<System.Windows.Window>(overlay,"unlockChip");
        var unlockHandle=new WindowInteropHelper(chip).Handle;
        overlay.UpdateHover(false,now+65);
        Check(chip.IsVisible && !tools.IsVisible && (GetWindowLongW(handle,-20)&0x20)!=0 &&
            (GetWindowLongW(unlockHandle,-20)&0x08000020)==0x08000000 &&
            SendMessageW(unlockHandle,0x21,0,0)==3,"only unlock button active without activation or flicker");
        overlay.UpdateHover(false,now+200);
        Check(!chip.IsVisible,"unlock button hidden on leave");
        overlay.UpdateHover(true,now+250);
        var unlock=(System.Windows.Controls.Button)((System.Windows.Controls.Border)chip.Content).Child;
        unlock.RaiseEvent(new System.Windows.RoutedEventArgs(System.Windows.Controls.Button.ClickEvent));
        Check(!music.Options.Locked && overlay.IsHitTestVisible && !chip.IsVisible,"single click unlocks desktop lyrics");
        await core.ExecuteScriptAsync("testAudio.currentTime=8");
        await Wait(()=>Task.FromResult(timeline.Position>=8 && timeline.Position<10),"seek");
        // Alt+F4 travels through the native system command, without injecting a physical key.
        var mainHandle = new WindowInteropHelper(host).Handle;
        var timeout = Field<DispatcherTimer>(music, "exitTimeout");
        var previousId = Field<long>(music, "exitId");
        await core.ExecuteScriptAsync("document.body.setAttribute('data-journal-dirty','true')");
        SendMessageW(mainHandle,0x112,0xf060,0);
        await Wait(()=>Task.FromResult(Field<long>(music,"exitId") > previousId && !timeout.IsEnabled),
            "unsaved journal cancels system close");
        Check(host.IsVisible && !music.InTray && icon.Visible, "cancel keeps main window and tray available");
        await core.ExecuteScriptAsync("document.body.removeAttribute('data-journal-dirty')");
        SendMessageW(mainHandle,0x112,0xf060,0);
        await Wait(()=>Task.FromResult(music.InTray && !host.IsVisible), "system close respects playing mode");
        await core.ExecuteScriptAsync("document.body.setAttribute('data-journal-dirty','true')");
        Click("完全退出");
        await Wait(()=>Task.FromResult(host.IsVisible && !music.InTray && !timeout.IsEnabled), "dirty tray quit restores workspace");
        Check(music.ShouldHide && icon.Visible, "blocked quit restores close policy");
        var staleId=Field<long>(music,"exitId");
        Check(music.Request(JsonSerializer.SerializeToElement(new {action="confirmExit",exitId=staleId}), workbench:true) is false,
            "late quit confirmation ignored");
        await core.ExecuteScriptAsync("document.body.removeAttribute('data-journal-dirty')");
        for(var n=0;n<10;n++)
        {
            host.Close();
            Check(music.InTray && !host.IsVisible && icon.Visible, "repeated hide " + n);
            music.Restore();
            Check(host.IsVisible && !music.InTray, "repeated restore " + n);
        }
        host.Close();
        Check(music.InTray && !host.IsVisible && overlay.IsVisible,"close hides main window");
        await Wait(()=>Js("document.documentElement.hasAttribute('data-ir-background')"),"background signal");
        async Task Sample(string name)
        {
            var ids=core.Environment.GetProcessInfos().Select(i=>i.ProcessId).Append(Environment.ProcessId).Distinct().ToArray();
            var children=ids.Select(Process.GetProcessById).ToArray();
            try
            {
                var cpu=children.Sum(p=>p.TotalProcessorTime.TotalMilliseconds);
                var sw=Stopwatch.StartNew();
                await Task.Delay(4000);
                foreach(var p in children)p.Refresh();
                var live=children.Where(p=>!p.HasExited).ToArray();
                var used=live.Sum(p=>p.TotalProcessorTime.TotalMilliseconds)-cpu;
                Console.WriteLine($"{name} cpu_ms={used:F2} elapsed_ms={sw.ElapsedMilliseconds} cores={Environment.ProcessorCount} private_bytes={live.Sum(p=>p.PrivateMemorySize64)} processes={live.Length}/{children.Length}");
            }
            finally { foreach(var child in children)child.Dispose(); }
        }
        await Task.Delay(1100);
        await Sample("LYRICS");
        await Sample("LYRICS_WARM");
        Check(await Js("!testAudio.paused && testAudio.currentTime>11"),"background audio advances");
        Check(await Js("Math.abs(testAudio.currentTime-"+timeline.Position.ToString(System.Globalization.CultureInfo.InvariantCulture)+")<0.5"),"clock drift under 500 ms");
        music.Toggle();
        Check(!overlay.IsVisible,"lyrics hidden");
        await Sample("HIDDEN");
        await Sample("HIDDEN_WARM");
        Click("下一首");
        await Wait(()=>Js("testAudio.src!==firstSrc && !testAudio.paused"),"next");
        Click("上一首");
        await Wait(()=>Js("testAudio.src===firstSrc && !testAudio.paused"),"previous");
        Click("播放");
        await Wait(()=>Js("testAudio.paused"),"pause");
        Click("播放");
        await Wait(()=>Js("!testAudio.paused"),"resume");
        Click("打开音乐台");
        await Wait(()=>Js("!!document.querySelector('.cs-vms-lyrics-col')"),"stage restored");
        Check(host.IsVisible && !music.InTray,"window restored");
        await core.ExecuteScriptAsync("document.querySelector('.cs-vms-controls-left [aria-label=显示桌面歌词]').click()");
        await Wait(()=>Task.FromResult(music.Options.Visible),"stage reopens lyrics");
        var reopened=Field<DesktopLyrics>(music,"overlay");
        var modeWrite = music.SetCloseModeAsync("tray");
        music.Apply(music.Options with { Locked=true });
        await modeWrite;
        Check(music.Options is { CloseMode:"tray", Locked:true },"in-flight policy change retains lyric edits");
        host.Close();
        Click("完全退出");
        await Wait(()=>Task.FromResult(!icon.Visible && !host.IsVisible),"exit removes tray and window");
        await exited.Task.WaitAsync(TimeSpan.FromSeconds(10));
        var saved=JsonSerializer.Deserialize<MusicOptions>(File.ReadAllText(Path.Combine(DatabaseFactory.DataDirectory,"music-desktop-v1.json")),MusicDesktop.Json)!;
        Check(!reopened.IsVisible && saved.Visible && saved.Locked && saved.Start=="#f0dfff","exit releases locked overlay and preserves preference");
        Check(saved is { PendingTop:"#123456", PendingBottom:"#345678", Stroke:"#ABCDEF", PendingStroke:"#111111", Weight:500, SubScale:82 },"both gradients, outlines, weight and scale persisted");
        Check(saved.CloseMode=="tray" && saved.CloseModeExplicit && saved.Size==42 && saved.Bounds.Width==700,"settings survive exit");
        Check(!timeout.IsEnabled && !Field<DispatcherTimer>(music,"save").IsEnabled && Field<bool>(music,"disposed"),"quit released callbacks and timers");
    }
}
