using System.Diagnostics;
using System.IO;
using System.Text.Json;
using IRLink;
using RI.Infrastructure.Data;

namespace RI.DesktopHost;

public sealed partial class DesktopBridge
{
    private string? _snapPath;
    private string? _snapToken;
    private readonly CancellationTokenSource _snapStop=new();
    private static string SnapExe=>Environment.ProcessPath!;

    private readonly TaskCompletionSource _trayReady = new(TaskCreationOptions.RunContinuationsAsynchronously);
    internal Task TrayReady=>_trayReady.Task;
    private bool _listening;
    internal void ConnectSnap(bool listenOnly=false)
    {
        if(!string.Equals(Path.GetFileName(SnapExe),"IR.exe",StringComparison.OrdinalIgnoreCase)){_trayReady.TrySetResult();return;}
        if(!_listening){
            _listening=true;
            _window.Closed+=(_,_)=>_snapStop.Cancel();
            _=Task.Run(()=>SnapLink.Listen(true,r=>_window.Dispatcher.BeginInvoke(new Action(()=>AcceptSnap(r))),_snapStop.Token));
        }
        if(listenOnly)return;
        _=Task.Run(async ()=>{
            try
            {
                if(SnapLink.Running(false))
                {
                    await StartSnap(new("attach",Owner:Environment.ProcessId));return;
                }
                IRSnap.Options opts;
                try{opts=IRSnap.Options.Load();}
                catch{opts=new IRSnap.Options();}
                // Whenever IR main window opens and any global screenshot hotkey is enabled (e.g. Alt+E)
                // or Follow is enabled, silently attach the same-EXE hotkey host so screenshots work immediately
                // while keeping a single tray icon and never forcing OS autostart.
                if (!App.TestRunUsesIsolatedData && (opts.Follow || (IRSnap.Bindings.GlobalHotkeysAllowedFor(opts) && opts.HasEnabledGlobalHotkeys())))
                    await StartSnap(new Request("attach",Owner:Environment.ProcessId),spawnIfMissing:true);
            }
            catch(Exception ex){App.Trace("Snap 热键后台挂载失败，可从应用菜单或设置重试："+ex.GetType().Name);}
            finally{_trayReady.TrySetResult();}
        });
    }

    internal async Task<string> SetInterfaceLanguage(JsonElement args)
    {
        var language = IRSnap.InterfaceLanguage.Save(args.GetProperty("language").GetString());
        await _window.Dispatcher.InvokeAsync(_window.ApplyNativeLanguage);
        if (!App.TestRunUsesIsolatedData && SnapLink.Running(false))
        {
            try { await StartSnap(new Request("language", Owner:Environment.ProcessId)); }
            catch (Exception ex) { App.Trace("Snap language sync: " + ex.GetType().Name); }
        }
        return language;
    }

    private static async Task StartSnap(Request request,bool spawnIfMissing=false)
    {
        if(request.Action=="attach"&&!spawnIfMissing&&!SnapLink.Running(false))return;
        bool spawned=false;
        if(!Mutex.TryOpenExisting(SnapLink.ToolLock,out var mutex))
        {
            if(request.Action=="stop"||(request.Action=="attach"&&!spawnIfMissing))return;
            var start=new ProcessStartInfo(SnapExe){UseShellExecute=false,WorkingDirectory=AppContext.BaseDirectory};
            // Seed the helper before its first UI. Older helpers ignore attach's optional path.
            start.ArgumentList.Add("--snap");start.ArgumentList.Add("--attach");
            start.ArgumentList.Add(CurrentSnapTheme);start.ArgumentList.Add(Environment.ProcessId.ToString());
            using var child=Process.Start(start)??throw new IOException(global::IRSnap.InterfaceLanguage.Text("无法启动 IR Snap", "Couldn’t start IR Snap"));
            spawned=true;
        }
        mutex?.Dispose();
        try
        {
            int attempts=spawned?12:3;
            Exception? last=null;
            for(int i=0;i<attempts;i++)
            {
                try
                {
                    await SnapLink.Send(false,request);
                    // Re-read after startup, including when rejoining an already resident
                    // helper. The optional theme sync must never retry a capture or pin.
                    if(spawned || request.Action=="attach") await SendSnapThemeAsync();
                    return;
                }
                catch(Exception ex) when (ex is TimeoutException or IOException)
                {
                    last=ex;
                    if(i+1<attempts)await Task.Delay(spawned?180:120);
                }
            }
            throw last??new TimeoutException(global::IRSnap.InterfaceLanguage.Text("连接超时", "Connection timed out"));
        }
        catch(Exception){throw new InvalidOperationException(global::IRSnap.InterfaceLanguage.Text("IR Snap 未响应，请检查配套版本或从托盘重新启动", "Restart IR Snap from the tray and check versions"));}
    }

    internal async void MenuAction(string command)
    {
        try
        {
            if(command=="stop"&&!SnapLink.Running(false))return;
            await StartSnap(new(command,Owner:Environment.ProcessId));
        }
        catch(Exception e){_window.SnapMessage("error",e.Message);}
    }

    private async Task<bool> SnapAction(JsonElement args)
    {
        var action=RequiredString(args,"action");
        string? value=null;
        if(action is "pin" or "region" or "frame")
        {
            long id=RequiredPositiveLong(args,"assetId");
            var item=ResolveExistingAssetFile(id);
            if(action=="frame")
            {
                value=RequiredString(args,"png");
                if(item.Kind!="video"||value.Length>48*1024*1024||!value.StartsWith("iVBORw0KGgo",StringComparison.Ordinal))
                    throw new InvalidOperationException(global::IRSnap.InterfaceLanguage.Text("当前帧不可用或过大", "Frame unavailable or too large"));
            }
            else if(item.Kind=="image")value=item.FullPath;
            else throw new InvalidOperationException(global::IRSnap.InterfaceLanguage.Text("请先选择图片", "Choose an image"));
        }
        else if(action is not ("home" or "settings" or "capture" or "delay"))
            throw new InvalidOperationException(global::IRSnap.InterfaceLanguage.Text("不支持的 Snap 操作", "Unsupported Snap action"));
        await StartSnap(new Request(action,value,Environment.ProcessId));
        return true;
    }

    private object JoinSnapForge(JsonElement args)
    {
        if(_snapToken==null||_snapToken!=RequiredString(args,"token")||_snapPath==null||!File.Exists(_snapPath))
            throw new InvalidOperationException(global::IRSnap.InterfaceLanguage.Text("Snap 图片已失效，请重新发送", "Image expired. Send again."));
        return Forge.AddFiles([_snapPath]);
    }

    private static string CurrentSnapTheme => IRSnap.SnapVisualTokens.IsDark ? "dark" : "light";

    internal void SyncSnapTheme(string mode)
    {
        IRSnap.SnapVisualTokens.IsDark = string.Equals(mode, "dark", StringComparison.OrdinalIgnoreCase);
        if (SnapLink.Running(false)) _ = SendSnapThemeAsync();
    }

    private static async Task SendSnapThemeAsync()
    {
        try { await SnapLink.Send(false, new Request("syncTheme", CurrentSnapTheme, Environment.ProcessId)); }
        catch (Exception ex) { App.Trace("Snap theme sync: " + ex.GetType().Name); }
    }

    private static object BuildSnapConfigDto(IRSnap.Options opts, int pinCount, bool hotkeyActive, int hotkeyRegisteredCount, string? hotkeyError)
    {
        var defaults = IRSnap.Options.CreateFreshDefault();
        var cmds = IRSnap.Options.Commands.Select(c =>
        {
            var b = opts.Get(c);
            return new
            {
                id = c.Id,
                title = c.SourceTitle,
                scope = c.Scope,
                key = (int)b.Key,
                label = IRSnap.Bindings.Label(b.Key),
                defaultKey = (int)defaults.Get(c).Key,
                defaultLabel = IRSnap.Bindings.Label(defaults.Get(c).Key),
                enabled = b.Enabled
            };
        }).ToArray();

        return new
        {
            folder = opts.Folder,
            resident = opts.Resident,
            follow = opts.Follow,
            exitWithIR = opts.ExitWithIR,
            notifications = opts.Notifications,
            sound = opts.Sound,
            history = opts.History,
            limit = opts.Limit,
            days = opts.Days,
            method = (int)opts.Method,
            pinCount,
            isPreviewChannel = IRSnap.Bindings.IsPreviewChannelBuild,
            allowPreviewGlobalHotkeys = opts.AllowPreviewGlobalHotkeys,
            globalHotkeysAllowed = IRSnap.Bindings.GlobalHotkeysAllowedFor(opts),
            hotkeyActive,
            hotkeyRegisteredCount,
            hotkeyError,
            lastDiag = string.IsNullOrWhiteSpace(IRSnap.Capture.Last)
                ? global::IRSnap.InterfaceLanguage.Text("本次会话尚未触发屏幕捕获", "No captures this session")
                : IRSnap.Capture.Last,
            commands = cmds
        };
    }

    private async Task<(bool Active, int RegisteredCount, string? Error)> QuerySnapHotkeyStateAsync()
    {
        if (!SnapLink.Running(false)) return (false, 0, null);
        try
        {
            var r = await SnapLink.Call(false, new Request("hotkeyState", Owner: Environment.ProcessId));
            if (r.Ok && r.Data != null)
            {
                var sep = r.Data.IndexOf('|');
                if (sep >= 0 && int.TryParse(r.Data[..sep], out var count))
                {
                    var err = r.Data[(sep + 1)..];
                    return (true, count, string.IsNullOrWhiteSpace(err) ? null : err);
                }
            }
        }
        catch { }
        return (false, 0, null);
    }

    private async Task<int> QuerySnapPinCountAsync()
    {
        if (!SnapLink.Running(false)) return 0;
        try
        {
            var r = await SnapLink.Call(false, new Request("pinState", Owner: Environment.ProcessId));
            if (r.Ok && !string.IsNullOrEmpty(r.Data))
            {
                var parts = r.Data.Split('|');
                if (parts.Length > 0 && int.TryParse(parts[0], out var count)) return count;
            }
        }
        catch { }
        return 0;
    }

    private async Task<object> SnapGetConfigAsync()
    {
        var opts = await Task.Run(() =>
        {
            try { return IRSnap.Options.Load(); }
            catch { return new IRSnap.Options(); }
        });
        int pinCount = await QuerySnapPinCountAsync();
        var hk = await QuerySnapHotkeyStateAsync();
        return BuildSnapConfigDto(opts, pinCount, hk.Active, hk.RegisteredCount, hk.Error);
    }

    private async Task<object> SnapSaveConfigAsync(JsonElement args)
    {
        var cur = IRSnap.Options.Load();
        var draft = new IRSnap.Options
        {
            KeysById = new Dictionary<string, IRSnap.Binding>(cur.KeysById),
            Follow = cur.Follow,
            ExitWithIR = cur.ExitWithIR,
            Resident = cur.Resident,
            AllowPreviewGlobalHotkeys = cur.AllowPreviewGlobalHotkeys,
            Notifications = cur.Notifications,
            Sound = cur.Sound,
            History = cur.History,
            Limit = cur.Limit,
            Days = cur.Days,
            Folder = cur.Folder,
            Method = cur.Method,
            Last = cur.Last,
            Colors = [.. cur.Colors]
        };

        if (args.TryGetProperty("folder", out var f) && f.ValueKind == JsonValueKind.String && !string.IsNullOrWhiteSpace(f.GetString()))
            draft.Folder = f.GetString()!.Trim();
        if (args.TryGetProperty("resident", out var res) && res.ValueKind is JsonValueKind.True or JsonValueKind.False)
            draft.Resident = res.GetBoolean();
        if (args.TryGetProperty("follow", out var fol) && fol.ValueKind is JsonValueKind.True or JsonValueKind.False)
            draft.Follow = fol.GetBoolean();
        if (args.TryGetProperty("exitWithIR", out var exi) && exi.ValueKind is JsonValueKind.True or JsonValueKind.False)
            draft.ExitWithIR = exi.GetBoolean();
        if (args.TryGetProperty("allowPreviewGlobalHotkeys", out var apgh) && apgh.ValueKind is JsonValueKind.True or JsonValueKind.False)
            draft.AllowPreviewGlobalHotkeys = apgh.GetBoolean();
        if (args.TryGetProperty("notifications", out var notf) && notf.ValueKind is JsonValueKind.True or JsonValueKind.False)
            draft.Notifications = notf.GetBoolean();
        if (args.TryGetProperty("sound", out var snd) && snd.ValueKind is JsonValueKind.True or JsonValueKind.False)
            draft.Sound = snd.GetBoolean();
        if (args.TryGetProperty("history", out var hist) && hist.ValueKind is JsonValueKind.True or JsonValueKind.False)
            draft.History = hist.GetBoolean();
        if (args.TryGetProperty("limit", out var lim) && lim.TryGetInt32(out var limV))
            draft.Limit = Math.Clamp(limV, 1, 200);
        if (args.TryGetProperty("days", out var days) && days.TryGetInt32(out var daysV))
            draft.Days = Math.Clamp(daysV, 1, 365);
        if (args.TryGetProperty("method", out var meth) && meth.TryGetInt32(out var methV) && Enum.IsDefined(typeof(IRSnap.Engine), methV))
            draft.Method = (IRSnap.Engine)methV;

        if (args.TryGetProperty("keysById", out var kb) && kb.ValueKind == JsonValueKind.Object)
        {
            foreach (var prop in kb.EnumerateObject())
            {
                int keyVal = prop.Value.TryGetProperty("key", out var kv) && kv.TryGetInt32(out var ki) ? ki : 0;
                bool en = !prop.Value.TryGetProperty("enabled", out var ev) || ev.ValueKind != JsonValueKind.False;
                draft.KeysById[prop.Name] = new IRSnap.Binding((System.Windows.Forms.Keys)keyVal, en);
            }
        }
        if (args.TryGetProperty("resetAllKeys", out var rst) && rst.ValueKind == JsonValueKind.True)
        {
            draft.KeysById = IRSnap.Options.CreateFreshDefault().KeysById;
        }

        int pinCount = await QuerySnapPinCountAsync();
        try
        {
            IRSnap.Bindings.Validate(draft);
            if (SnapLink.Running(false))
            {
                var reply = await SnapLink.Call(false, new Request("applyOptions", JsonSerializer.Serialize(draft), Environment.ProcessId));
                var hkNow = await QuerySnapHotkeyStateAsync();
                if (!reply.Ok)
                    return new { ok = false, error = reply.Error ?? global::IRSnap.InterfaceLanguage.Text("保存失败，已保留原设置", "Save failed. Previous settings kept."), config = BuildSnapConfigDto(IRSnap.Options.Load(), pinCount, hkNow.Active, hkNow.RegisteredCount, hkNow.Error) };
                return new { ok = true, config = BuildSnapConfigDto(IRSnap.Options.Load(), pinCount, hkNow.Active, hkNow.RegisteredCount, hkNow.Error) };
            }
            else
            {
                await _window.Dispatcher.InvokeAsync(() =>
                {
                    var hwnd = new System.Windows.Interop.WindowInteropHelper(_window).Handle;
                    using var probe = new IRSnap.Bindings(hwnd);
                    probe.Apply(draft, persist: true);
                });
                // Immediately attach the live hotkey host if global hotkeys are allowed and enabled so changes work right away
                if ((IRSnap.Bindings.GlobalHotkeysAllowedFor(draft) && draft.HasEnabledGlobalHotkeys()) || draft.Follow)
                {
                    await StartSnap(new Request("attach", Owner: Environment.ProcessId), spawnIfMissing: true);
                }
                var hkNow = await QuerySnapHotkeyStateAsync();
                return new { ok = hkNow.Error == null, error = hkNow.Error, config = BuildSnapConfigDto(IRSnap.Options.Load(), pinCount, hkNow.Active, hkNow.RegisteredCount, hkNow.Error) };
            }
        }
        catch (Exception ex)
        {
            var hkNow = await QuerySnapHotkeyStateAsync();
            return new { ok = false, error = ex.Message, config = BuildSnapConfigDto(IRSnap.Options.Load(), pinCount, hkNow.Active, hkNow.RegisteredCount, hkNow.Error) };
        }
    }

    private async Task<object> SnapPickFolderAsync()
    {
        var cur = IRSnap.Options.Load();
        string? picked = await _window.Dispatcher.InvokeAsync(() =>
        {
            using var dlg = new System.Windows.Forms.FolderBrowserDialog
            {
                Description = global::IRSnap.InterfaceLanguage.Text("选择截图默认保存目录", "Choose screenshot folder"),
                UseDescriptionForTitle = true,
                InitialDirectory = Directory.Exists(cur.Folder) ? cur.Folder : Environment.GetFolderPath(Environment.SpecialFolder.MyPictures)
            };
            return dlg.ShowDialog() == System.Windows.Forms.DialogResult.OK ? dlg.SelectedPath : null;
        });
        if (string.IsNullOrWhiteSpace(picked))
            return new { ok = false, canceled = true, config = await SnapGetConfigAsync() };
        using var doc = JsonDocument.Parse(JsonSerializer.Serialize(new { folder = picked }));
        return await SnapSaveConfigAsync(doc.RootElement);
    }

    private async Task<object> SnapRunAsync(JsonElement args)
    {
        var action = RequiredString(args, "action");
        if (action == "clearHistory")
        {
            if (SnapLink.Running(false))
                await SnapLink.Call(false, new Request("clearHistory", Owner: Environment.ProcessId));
            else
                IRSnap.Files.Trim(true);
            return new { ok = true, action };
        }
        if (action == "retryHotkeys")
        {
            if (!SnapLink.Running(false))
                await StartSnap(new Request("attach", Owner: Environment.ProcessId), spawnIfMissing: true);
            else
                await SnapLink.Call(false, new Request("retryHotkeys", Owner: Environment.ProcessId));
            var cfg = await SnapGetConfigAsync();
            return new { ok = true, action, config = cfg };
        }
        if (action is not ("capture" or "paste" or "show" or "unlock" or "home" or "settings" or "delay" or "full" or "repeat"))
            throw new InvalidOperationException(global::IRSnap.InterfaceLanguage.Text("不支持的截图操作", "Unsupported capture action"));
        await StartSnap(new Request(action, Owner: Environment.ProcessId), spawnIfMissing: true);
        return new { ok = true, action };
    }

    private async void AcceptSnap(Request r)
    {
        if(_snapStop.IsCancellationRequested)return;
        try
        {
            if(r.Action=="join"){await StartSnap(new("attach",Owner:Environment.ProcessId));return;}
            if(r.Action is "notice" or "warning" && r.Path!=null){_window.SnapNotice(r.Path,r.Action=="warning");return;}
            if(r.Action=="exit"){_window.QuitStudio();return;}
            if(r.Action is "open" or "openNew" or "edit" or "snapPrism" && r.Path!=null){await _window.ReceiveFile(r.Action,r.Path);return;}
            if(r.Action=="restore"){_window.RestoreStudio();return;}
            if(r.Action is not ("locate" or "forge" or "library")||r.Path==null)return;
            var path=Path.GetFullPath(r.Path);
            if(!File.Exists(path))throw new IOException(global::IRSnap.InterfaceLanguage.Text("图片已移动或删除", "File moved or deleted"));
            if(r.Action=="locate")
            {
                _window.SnapMessage("locate",path);return;
            }
            if(!Path.GetFileName(path).StartsWith("IR-",StringComparison.Ordinal)||!path.EndsWith(".png",StringComparison.OrdinalIgnoreCase))
                throw new IOException(global::IRSnap.InterfaceLanguage.Text("仅接收 Snap 导出的 PNG", "Only Snap PNG files are accepted"));
            if(r.Action=="forge")
            {
                _snapPath=path;_snapToken=Guid.NewGuid().ToString("N");_window.SnapMessage("forge",_snapToken);return;
            }
            bool added=await Task.Run(()=>{
                lock(_indexGate)
                {
                    if(_library.GetImageId(path)>0)return false;
                    var dir=Path.GetDirectoryName(path)!;
                    if(Path.GetFileName(dir)!="IR Snap"||File.GetAttributes(dir).HasFlag(FileAttributes.ReparsePoint))
                        throw new IOException(global::IRSnap.InterfaceLanguage.Text("请选择独立截图目录", "Choose a separate folder"));
                    var parent=_library.GetFolders().Where(f=>path.StartsWith(Path.TrimEndingDirectorySeparator(f.Path)+Path.DirectorySeparatorChar,StringComparison.OrdinalIgnoreCase))
                        .OrderByDescending(f=>f.Path.Length).FirstOrDefault();
                    if(parent?.IsEnabled==false)throw new IOException(global::IRSnap.InterfaceLanguage.Text("目录已停用，请先在素材库中启用", "Enable folder in Library first"));
                    var file=DescribeFile(path);
                    var folder=parent??_library.AddFolder(dir);
                    IndexFile(file,folder.Id);Interlocked.Exchange(ref _startupSnapshot,null);return true;
                }
            });
            _window.SnapMessage("library",added?global::IRSnap.InterfaceLanguage.Text("截图已加入素材库", "Screenshot added to library"):global::IRSnap.InterfaceLanguage.Text("截图已在素材库中", "Already in library"));
        }
        catch(Exception ex){_window.SnapMessage("error","Snap · "+ex.Message);}
    }
}

public partial class MainWindow
{
    internal Task TrayReady=>_bridge?.TrayReady ?? Task.CompletedTask;
    internal void SnapNotice(string text,bool warning)=>(_music??=new MusicDesktop(this)).Notify(text,warning);
    internal void RestoreStudio()
    {
        if(_quick){_startWorkspace.TrySetResult();return;}
        // A second launch must not activate the workbench while its surface is withheld.
        if (_startupRevealed && !_closed) (_music ??= new MusicDesktop(this)).Restore();
    }
    internal void QuitStudio()=> (_music??=new MusicDesktop(this)).Exit();
    internal void SnapCommand(string command)=>_bridge?.MenuAction(command);
    internal void SnapMessage(string action,string value)
    {
        if(_closed)return;
        WebView.CoreWebView2?.PostWebMessageAsJson(JsonSerializer.Serialize(new { @event="snapResult",action,value }));
        if(action is "locate" or "forge")
        {
            if(!IsVisible)Show();
            if(WindowState==System.Windows.WindowState.Minimized)WindowState=System.Windows.WindowState.Normal;
            Activate();
        }
    }
}
