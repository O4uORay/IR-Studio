using IRLink;
using System.Diagnostics;
using Microsoft.Win32;
namespace IRSnap;

public static class Program
{
#if !LAB
    public static void Run(string[] args)
    {
        Application.SetHighDpiMode(HighDpiMode.PerMonitorV2);
        Application.EnableVisualStyles();
        Application.SetCompatibleTextRenderingDefault(false);
        using var mutex=new Mutex(true,SnapLink.ToolLock,out var first);
        var request=new Request(args.FirstOrDefault()?.TrimStart('-')??"home",args.ElementAtOrDefault(1),
            int.TryParse(args.ElementAtOrDefault(2),out int pid)?pid:0);
        if(!first)
        {
            try{SnapLink.Send(false,request).GetAwaiter().GetResult();}
            catch{if(request.Action!="resident")MessageBox.Show(global::IRSnap.InterfaceLanguage.Text("Snap 忙或正在退出，请重试。", "Snap is busy or closing. Retry soon."),"IR Snap");}
            return;
        }
        try
        {
            Application.SetUnhandledExceptionMode(UnhandledExceptionMode.CatchException);
            Application.ThreadException+=(_,e)=>MessageBox.Show(e.Exception.Message,"IR Snap");
            using var shell=new Shell(request);Application.Run(shell);
        }
        catch(Exception e){MessageBox.Show(e.Message,"IR Snap");}
        finally{mutex.ReleaseMutex();}
    }
#endif
}

internal sealed class Shell:ApplicationContext
{
    sealed class HotWindow:Control
    {
        internal Action<int>? Hot;
        protected override void WndProc(ref Message m)
        {
            if(m.Msg==Native.HotKey){Hot?.Invoke((int)m.WParam);return;}
            base.WndProc(ref m);
        }
    }
    readonly HotWindow hub=new();
    readonly Bindings keys;
    readonly NotifyIcon tray;
    IrFluentMenu? activeTrayMenu;
    readonly CancellationTokenSource stop=new();
    readonly List<Pin> pins=[];
    readonly SemaphoreSlim workers=new(2,2);
    Form? home,preferences;
    Overlay? overlay;
    bool capturing,exiting;
    int owner,writing;
    // A helper launched for Studio belongs to that session. A separately
    // launched Snap keeps its own resident preference.
    readonly bool studioHelper;
    bool quitWhenIdle;
    internal Shell(Request first)
    {
        studioHelper=first.Action=="attach" && first.Owner>0;
        keys=new Bindings(hub.Handle);
        string? failure=null;
        try{Options.Current=Options.Load();}
        catch(System.Text.Json.JsonException)
        {
            File.Copy(Options.FileName,Options.FileName+"."+Guid.NewGuid().ToString("N")+".bak",false);
            failure=global::IRSnap.InterfaceLanguage.Text("设置文件无法解析，已备份并启用默认设置。", "Unreadable settings backed up. Defaults applied.");
            Options.Current=new();
        }
        var regErr=keys.ApplyBestEffort(Options.Current);
        if(regErr!=null)failure=failure==null?regErr:failure+"；"+regErr;
        tray=new NotifyIcon{Icon=Native.Icon,Text="IR Snap",Visible=!SnapLink.Running(true)};
        tray.MouseUp+=(_,e)=>{
            if(e.Button==MouseButtons.Left)OpenStudio();
            else if(e.Button==MouseButtons.Right)ShowBackgroundTrayMenu(Cursor.Position);
        };
        hub.Hot=id=>{if(preferences==null&&overlay==null&&Form.ActiveForm is not {ActiveControl:TextBoxBase}&&keys.Resolve(id) is string command)Dispatch(new(command));};
        _=Task.Run(()=>SnapLink.Listen(false,r=>{
            if(r.Action is "applyOptions" or "clearHistory" or "pinState" or "hotkeyState" or "retryHotkeys")
                return (Reply)hub.Invoke(()=>HandleSyncRequest(r));
            if(r.Action=="attach")hub.Invoke(()=>Dispatch(r));
            else hub.BeginInvoke(()=>Dispatch(r));
            return new Reply(true);
        },stop.Token));
        SystemEvents.DisplaySettingsChanged+=DisplayChange;
        hub.BeginInvoke(()=>{
            if(failure!=null)Info(failure,true);
            if(Options.Current.History)Background(()=>Files.Trim());
            Dispatch(first);
            if(owner==0&&SnapLink.Running(true))_=RequestOwner();
        });
    }
    private Reply HandleSyncRequest(Request r)
    {
        try
        {
            if(r.Action=="applyOptions" && !string.IsNullOrWhiteSpace(r.Path))
            {
                var draft=System.Text.Json.JsonSerializer.Deserialize<Options>(r.Path)
                    ??throw new InvalidOperationException(global::IRSnap.InterfaceLanguage.Text("无效的配置内容", "Invalid settings"));
                keys.Apply(draft,persist:true);
                return new Reply(true);
            }
            if(r.Action=="clearHistory")
            {
                Files.Trim(true);
                return new Reply(true);
            }
            if(r.Action=="pinState")
            {
                int count=pins.Count;
                bool visible=pins.Any(p=>p.Visible);
                return new Reply(true,null,$"{count}|{(visible?1:0)}");
            }
            if(r.Action=="hotkeyState")
            {
                return new Reply(true,null,$"{keys.RegisteredCount}|{keys.LastError??""}");
            }
            if(r.Action=="retryHotkeys")
            {
                Options.Current=Options.Load();
                var err=keys.ApplyBestEffort(Options.Current);
                return new Reply(err==null,err,$"{keys.RegisteredCount}|{err??""}");
            }
            return new Reply(false,global::IRSnap.InterfaceLanguage.Text("不支持的同步指令", "Unsupported sync command"));
        }
        catch(Exception ex){return new Reply(false,ex.Message);}
    }
    private void ShowBackgroundTrayMenu(Point anchor)
    {
        if(activeTrayMenu is {IsDisposed:false}){activeTrayMenu.CloseMenu();activeTrayMenu=null;return;}
        string Sc(string id){var c=Options.Commands.FirstOrDefault(x=>x.Id==id);if(c==null)return "";var b=Options.Current.Get(c);return b.Enabled&&b.Key!=Keys.None?Bindings.Label(b.Key):"";}
        var entries=new List<FluentMenuEntry>
        {
            new(global::IRSnap.InterfaceLanguage.Text("打开 IR Studio", "Open IR Studio"),"openApp",OnClick:OpenStudio),
            new(null,IsSeparator:true),
            new(global::IRSnap.InterfaceLanguage.Text("截图", "Capture"),"capture",Sc("capture"),()=>Dispatch(new("capture"))),
            new(global::IRSnap.InterfaceLanguage.Text("剪贴板贴图", "Pin clipboard"),"pin",Sc("paste"),()=>Dispatch(new("paste")))
        };
        if(pins.Count>0)
        {
            entries.Add(new(pins.Any(p=>p.Visible)?global::IRSnap.InterfaceLanguage.Text("隐藏全部贴图", "Hide all pins"):global::IRSnap.InterfaceLanguage.Text("显示全部贴图", "Show all pins"),"eye",Sc("show"),()=>Dispatch(new("show")),Badge:$"{pins.Count}"));
            entries.Add(new(global::IRSnap.InterfaceLanguage.Text("解除穿透与锁定", "Unlock and accept clicks"),"lock",OnClick:()=>Dispatch(new("unlock"))));
        }
        else
        {
            entries.Add(new(global::IRSnap.InterfaceLanguage.Text("显示 / 隐藏全部贴图", "Show / hide pins"),"eye",Sc("show"),()=>Dispatch(new("show"))));
        }
        entries.Add(new(null,IsSeparator:true));
        entries.Add(new(global::IRSnap.InterfaceLanguage.Text("更多截图操作", "More capture actions"),"more",OnClick:()=>Dispatch(new("home"))));
        entries.Add(new(global::IRSnap.InterfaceLanguage.Text("设置…", "Settings…"),"settings",OnClick:()=>Dispatch(new("settings"))));
        entries.Add(new(null,IsSeparator:true));
        entries.Add(new(global::IRSnap.InterfaceLanguage.Text("退出 IR Studio", "Quit IR Studio"),"exit",OnClick:()=>Dispatch(new("quit")),Danger:true));
        activeTrayMenu=new IrFluentMenu(entries);
        activeTrayMenu.FormClosed+=(_,_)=>activeTrayMenu=null;
        activeTrayMenu.ShowAt(anchor);
    }
    void OpenStudio()
    {
        try{Process.Start(new ProcessStartInfo(Environment.ProcessPath!){UseShellExecute=false});}
        catch(Exception e){Info(e.Message,true);}
    }
    async Task RequestOwner()
    {
        try{await SnapLink.Send(true,new("join"));}
        catch{if(!exiting&&owner==0&&!SnapLink.Running(true))tray.Visible=true;}
    }
    void DisplayChange(object? sender,EventArgs e)
    {
        if(!exiting)hub.BeginInvoke(()=>{overlay?.Close();foreach(var p in pins)p.Reposition();});
    }
    async void Info(string text,bool error=false)
    {
        if(exiting)return;
        if(!tray.Visible && SnapLink.Running(true))
        {
            try{await SnapLink.Send(true,new(error?"warning":"notice",text));return;}
            catch{if(exiting)return;}
        }
        if(tray.Visible)tray.ShowBalloonTip(3000,"IR Studio",text,error?ToolTipIcon.Warning:ToolTipIcon.Info);
    }
    void Background(Action action)
    {
        writing++;
        _=Task.Run(async()=>{
            await workers.WaitAsync();
            try{action();}
            catch(Exception e){hub.BeginInvoke(()=>Info(e.Message,true));}
            finally{workers.Release();hub.BeginInvoke(()=>{writing--;MaybeExit();});}
        });
    }
    void MaybeExit()
    {
        if(writing>0||capturing)return;
        // Keep hotkeys alive while the IR main window (owner > 0) is open even when Resident=false;
        // after main window exits (owner == 0), exit cleanly unless Resident=true or pins/overlay remain.
        if(exiting||(owner==0&&(quitWhenIdle||!Options.Current.Resident)&&pins.Count==0&&overlay==null&&home==null&&preferences==null))ExitThread();
    }
    void Attach(int pid)
    {
        if(pid<=0||pid==owner||pid==Environment.ProcessId)return;
        try
        {
            using var proc=Process.GetProcessById(pid);
            if(!string.Equals(proc.MainModule?.FileName,Path.Combine(AppContext.BaseDirectory,"IR.exe"),StringComparison.OrdinalIgnoreCase))return;
            owner=pid;quitWhenIdle=false;tray.Visible=false;_=WaitForIR(pid);
        }
        catch(ArgumentException){}
    }
    async Task WaitForIR(int pid)
    {
        try
        {
            try{using var ir=Process.GetProcessById(pid);await ir.WaitForExitAsync(stop.Token);}
            catch(ArgumentException){/* already exited */}
            if(owner==pid&&!exiting)
            {
                owner=0;
                quitWhenIdle=studioHelper||Options.Current.ExitWithIR||!Options.Current.Resident;
                // Keep live pins and pending writes safe, without flashing a tray
                // icon when the last window closes.
                tray.Visible=!quitWhenIdle||pins.Count!=0||overlay!=null||home!=null||preferences!=null;
                MaybeExit();
            }
        }
        catch(OperationCanceledException){}
        catch(ArgumentException){}
    }
    void Home()
    {
        if(home!=null){home.Show();home.Activate();return;}
        var f=home=new Form{Text=global::IRSnap.InterfaceLanguage.Text("IR Studio · 截图与贴图", "IR Studio · Capture & pin"),Icon=Native.Icon,StartPosition=FormStartPosition.CenterScreen,
            ClientSize=new(440,417),Font=new("Microsoft YaHei UI",9),FormBorderStyle=FormBorderStyle.FixedSingle,
            AutoScaleMode=AutoScaleMode.Dpi,MaximizeBox=false};
        var panel=new FlowLayoutPanel{Dock=DockStyle.Fill,Padding=new(19,14,14,10)};
        f.Controls.Add(panel);
        void Label(string text,int size,int height)
        {
            panel.Controls.Add(new Label{Text=text,Size=new(394,height),Font=new("Microsoft YaHei UI",size),TextAlign=ContentAlignment.MiddleLeft});
        }
        Label(global::IRSnap.InterfaceLanguage.Text("IR Studio    /    截图与贴图", "IR Studio    /    Capture & pin"),15,44);
        Label(global::IRSnap.InterfaceLanguage.Text("单击标注   ·   双击复制   ·   拖动框选   ·   右键取消", "Click to mark · Double-click to copy · Drag to select · Right-click to cancel"),9,32);
        void Add(string text,string id)
        {
            var btn=new Button{Text=text,Width=191,Height=42,FlatStyle=FlatStyle.Flat};
            btn.FlatAppearance.BorderColor=SystemColors.ControlLight;
            if(id=="capture"){btn.BackColor=Color.FromArgb(21,119,108);btn.ForeColor=Color.White;}
            btn.Click+=(_,_)=>{
                if(id=="more"){
                    var extra=new ContextMenuStrip();
                    foreach(var action in new[]{"full","repeat","delay","silent"})
                        extra.Items.Add(Options.Commands.First(c=>c.Id==action).Title,null,(_,_)=>{f.Hide();Dispatch(new(action));});
                    extra.Closed+=(_,_)=>hub.BeginInvoke(extra.Dispose);extra.Show(btn,0,btn.Height);return;
                }
                if(id=="history"){History(btn);return;}
                if(id=="colors"){Colors(btn);return;}
                if(id is "capture" or "full" or "delay" or "repeat"){f.Hide();f.Update();}
                Dispatch(new(id));
            };
            panel.Controls.Add(btn);
        }
        Add(global::IRSnap.InterfaceLanguage.Text("截图", "Capture"),"capture");Add(global::IRSnap.InterfaceLanguage.Text("贴图", "Pin"),"paste");Add(global::IRSnap.InterfaceLanguage.Text("全部贴图显隐", "Toggle pins"),"show");Add(global::IRSnap.InterfaceLanguage.Text("更多操作", "More"),"more");
        Add(global::IRSnap.InterfaceLanguage.Text("截图历史", "Capture history"),"history");Add(global::IRSnap.InterfaceLanguage.Text("最近取色", "Recent colors"),"colors");
        Add(global::IRSnap.InterfaceLanguage.Text("偏好设置与快捷键", "Preferences and shortcuts"),"settings");Add(global::IRSnap.InterfaceLanguage.Text("完全退出", "Quit IR"),"quit");
        Label(global::IRSnap.InterfaceLanguage.Text("游戏秒截请在偏好设置中绑定快捷键。默认不注册全局键。", "Set a game capture shortcut in Preferences."),9,52);
        f.FormClosed+=(_,_)=>{home=null;MaybeExit();};f.Show();f.Activate();
    }
    void Colors(Control button)
    {
        var menu=new ContextMenuStrip();
        foreach(int rgb in Options.Current.Colors)
        {
            Color c=Color.FromArgb(rgb);string value=$"#{c.R:X2}{c.G:X2}{c.B:X2}";
            menu.Items.Add($"{value}    RGB({c.R}, {c.G}, {c.B})",null,(_,_)=>{
#if !LAB
                Clipboard.SetText(value);
#endif
            });
        }
        if(menu.Items.Count==0){menu.Dispose();Info(global::IRSnap.InterfaceLanguage.Text("截图时按取色快捷键，默认 C 或 Shift+C。", "Press C or Shift+C during capture to sample colors."));return;}
        menu.Closed+=(_,_)=>hub.BeginInvoke(menu.Dispose);menu.Show(button,0,button.Height);
    }
    void History(Control button)
    {
        var menu=new ContextMenuStrip();
        foreach(var file in Files.Items())
            menu.Items.Add(file.LastWriteTime.ToString("yyyy-MM-dd  HH:mm:ss"),null,(_,_)=>Dispatch(new("pin",file.FullName)));
        if(menu.Items.Count==0){menu.Dispose();Info(global::IRSnap.InterfaceLanguage.Text("没有历史。可在运行与隐私中开启。", "No history. Enable in Tray & privacy."));return;}
        menu.Closed+=(_,_)=>hub.BeginInvoke(menu.Dispose);menu.Show(button,0,button.Height);
    }
    void AddPin(Bitmap b,string? path=null)
    {
        var pin=new Pin(b,path,Send);pins.Add(pin);pin.FormClosed+=(_,_)=>{pins.Remove(pin);MaybeExit();};pin.Show();
        int offset=(pins.Count-1)%8*22;pin.Left+=offset;pin.Top+=offset;pin.Reposition();
    }
    async void Send(string id,string path)
    {
        writing++;
        try{await SnapLink.Send(true,new(id,path));}
        catch{Info(global::IRSnap.InterfaceLanguage.Text("未连接到配套 IR Studio。请先打开 IR，文件已保留。", "Open the matching IR Studio first. File kept."),true);}
        finally{writing--;MaybeExit();}
    }
    void Publish(Bitmap b,string action,string? source)
    {
        if(action=="prism"){
            if(overlay==null)throw new InvalidOperationException();
            var key=overlay.StagePrism();
            if(SnapLink.Running(true))Send("snapPrism",key);
            else{
                var psi=new ProcessStartInfo(Environment.ProcessPath!){UseShellExecute=false};
                psi.ArgumentList.Add("--snap-prism");psi.ArgumentList.Add(key);
                Process.Start(psi);
            }
        }
        else if(action=="pin")AddPin(new Bitmap(b),source);
        else if(action is "original" or "save")Files.SaveAs(overlay!,b);
        else if(action is "library" or "forge")
        {
            var folder=Options.Current.Folder;
            if(action=="library")
            {
                using var pick=new FolderBrowserDialog{UseDescriptionForTitle=true,Description=global::IRSnap.InterfaceLanguage.Text("选择位置，将保存并索引其中的 IR Snap 子目录", "Select a location for the IR Snap library folder"),InitialDirectory=folder};
                if(pick.ShowDialog(overlay)!=DialogResult.OK)throw new OperationCanceledException();
                folder=Path.Combine(pick.SelectedPath,"IR Snap");
            }
            var file=Files.Export(b,folder);
            Send(action,file);
        }
        if(Options.Current.History)
        {
            var clone=new Bitmap(b);
            Background(()=>{using(clone)Files.Record(clone);});
        }
    }
    async void Dispatch(Request request)
    {
        if(exiting)return;
        var id=request.Action;
        var opts=Options.Current;
        try
        {
            Attach(request.Owner);
            switch(id)
            {
                case "language":
                    InterfaceLanguage.Reload();
                    foreach (var pin in pins) pin.Invalidate();
                    overlay?.Invalidate();
                    return;
                case "attach":return;
                case "home":Home();return;
                case "resident":if(owner==0&&!opts.Resident)Home();return;
                case "settings":
                    if(preferences==null){preferences=new Preferences(keys);preferences.FormClosed+=(_,_)=>{preferences=null;MaybeExit();};preferences.Show();}
                    preferences.Activate();return;
                case "quit":
                    if(owner>0)
                    {
                        try{await SnapLink.Send(true,new("exit"));}
                        catch{Info(global::IRSnap.InterfaceLanguage.Text("主程序未响应，正在退出截图后台", "IR unresponsive. Closing capture service"),true);}
                    }
                    goto case "stop";
                case "stop":
                    exiting=true;overlay?.Close();MaybeExit();return;
                case "unlock":foreach(var pin in pins)pin.Recover();return;
                case "show":bool hide=pins.Any(p=>p.Visible);foreach(var pin in pins)pin.Visible=!hide;return;
                case "paste":
#if !LAB
                    var clipImg=Native.TryReadClipboardImage()??throw new IOException(global::IRSnap.InterfaceLanguage.Text("剪贴板里没有图片", "No image on clipboard"));
                    AddPin(clipImg);
#endif
                    return;
                case "pin":AddPin(Files.Open(request.Path!),request.Path);return;
                case "frame":
                    if(request.Owner==0||request.Path==null)return;
                    using(var stream=new MemoryStream(Convert.FromBase64String(request.Path)))
                    using(var frame=Image.FromStream(stream))AddPin(new Bitmap(frame));
                    return;
                case "syncTheme":
                    SnapVisualTokens.IsDark=string.Equals(request.Path,"dark",StringComparison.OrdinalIgnoreCase);
                    return;
                case "capture":case "full":case "delay":case "repeat":case "silent":case "game":case "region":break;
                default:return;
            }
            if(overlay!=null||capturing||writing>=5){Info(global::IRSnap.InterfaceLanguage.Text("上一项仍在处理，请稍后重试。", "Busy. Try again shortly."));return;}
            capturing=true;
            try
            {
                if(id=="delay")await Task.Delay(3000);
                if(exiting)return;
                Point p=Cursor.Position;
                var window=id=="game"?Native.GetForegroundWindow():0;
                if(id=="game"&&(window==0||Native.IsIconic(window)))throw new IOException(global::IRSnap.InterfaceLanguage.Text("前台窗口不可用", "Active window unavailable"));
                bool silent=id is "silent" or "game";
                Rectangle desktop=SystemInformation.VirtualScreen;
                var bounds=window!=0?Native.Bounds(window):silent?Screen.FromPoint(p).Bounds:desktop;
                Bitmap b;Bitmap? original=null;
                if(id=="region")
                {
                    var src=original=Files.Open(request.Path!);
                    var display=Screen.FromPoint(p).Bounds;
                    double scale=Math.Min(1,Math.Min((double)display.Width/src.Width,(double)display.Height/src.Height));
                    try{b=new Bitmap(src,(int)Math.Max(1,src.Width*scale),(int)Math.Max(1,src.Height*scale));}
                    catch{original.Dispose();throw;}
                    bounds=new(display.X+(display.Width-b.Width)/2,display.Y+(display.Height-b.Height)/2,b.Width,b.Height);
                }
                else b=await Capture.Take(bounds,window,opts.Method,silent);
                if(exiting){original?.Dispose();b.Dispose();return;}
                if(silent)
                {
                    Background(()=>{using(b)Files.Export(b,opts.Folder);
                        if(opts.Sound)System.Media.SystemSounds.Asterisk.Play();
                        if(opts.Notifications)hub.BeginInvoke(()=>Info(global::IRSnap.InterfaceLanguage.Text("已保存到 ", "Saved to ")+opts.Folder));});
                    return;
                }
                Rectangle? initial=id=="full"?new(Point.Empty,b.Size):null;
                if(id=="repeat"&&opts.Last.Width>0&&bounds.Contains(opts.Last))
                    initial=new(opts.Last.X-bounds.X,opts.Last.Y-bounds.Y,opts.Last.Width,opts.Last.Height);
                var editor=overlay=new Overlay(b,bounds,(image,action)=>{
                    Publish(image,action,id=="region"?request.Path:null);
                    if(id!="region"&&overlay!=null)
                    {
                        var rect=overlay.Area;rect.Offset(bounds.Location);opts.Last=rect;
                    }
                },initial);
                editor.FullImage=original;
                editor.FormClosed+=(_,_)=>{
                    overlay=null;
                    if(home?.Visible==false && !exiting)home.Close();
                    if(exiting)return;
                    hub.BeginInvoke(()=>{try{Options.Current.Save();}catch{Info(global::IRSnap.InterfaceLanguage.Text("设置保存失败", "Settings save failed"),true);}MaybeExit();});
                };
                try{editor.Begin(p);}catch{overlay=null;editor.Dispose();throw;}
            }
            finally{capturing=false;if(overlay==null&&home?.Visible==false)home.Show();MaybeExit();}
        }
        catch(Exception e)
        {
            if(id is not ("game" or "silent")||opts.Notifications)Info(e.Message,true);
            MaybeExit();
        }
    }
    protected override void ExitThreadCore()
    {
        exiting=true;stop.Cancel();foreach(var item in pins.ToArray())item.Dispose();
        overlay?.Dispose();preferences?.Dispose();home?.Dispose();SystemEvents.DisplaySettingsChanged-=DisplayChange;
        keys.Dispose();hub.Dispose();activeTrayMenu?.CloseMenu();tray.Visible=false;tray.ContextMenuStrip?.Dispose();tray.Dispose();
        base.ExitThreadCore();
    }
}
