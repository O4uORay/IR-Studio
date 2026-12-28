using Microsoft.Win32;
using System.Text.Json;

namespace IRSnap;

internal sealed class Preferences:Form
{
    const string Run=@"Software\Microsoft\Windows\CurrentVersion\Run";
    const string Value="IR Snap";
    static string StartupCommand=>"\""+Environment.ProcessPath+"\" --resident";
    readonly Options draft=JsonSerializer.Deserialize<Options>(JsonSerializer.Serialize(Options.Current))!;
    readonly DataGridView grid=new(){Dock=DockStyle.Fill,AllowUserToAddRows=false,AllowUserToDeleteRows=false,
        AllowUserToResizeRows=false,ReadOnly=true,RowHeadersVisible=false,MultiSelect=false,
        SelectionMode=DataGridViewSelectionMode.FullRowSelect,BorderStyle=BorderStyle.None,AutoSizeColumnsMode=DataGridViewAutoSizeColumnsMode.Fill};
    readonly Label tip=new(){AutoSize=true,Text=global::IRSnap.InterfaceLanguage.Text("选中一行，点「录入」后按组合键。全局快捷键默认留空。", "Select a row, choose Record and press the shortcut.")};
    bool recording;
    int At=>grid.CurrentRow?.Index??0;
    static Command[] Basic()=>Options.Commands.Where(c=>c.Id is "capture" or "paste" or "show").ToArray();
    Command[] visible=Basic();
    Command Item=>visible[At];
    internal Preferences(Bindings bindings)
    {
        Text=global::IRSnap.InterfaceLanguage.Text("IR Studio · 截图与贴图设置", "IR Studio · Capture & pin");Icon=Native.Icon;StartPosition=FormStartPosition.CenterScreen;
        Font=new Font("Microsoft YaHei UI",9);ClientSize=new(675,565);MinimumSize=new(620,530);
        AutoScaleMode=AutoScaleMode.Dpi;
        var tabs=new TabControl{Dock=DockStyle.Fill,Padding=new(14,7)};
        var shortcuts=new TabPage(global::IRSnap.InterfaceLanguage.Text("快捷键", "Shortcuts")){Padding=new(12)};
        var general=new TabPage(global::IRSnap.InterfaceLanguage.Text("运行与隐私", "Tray & privacy")){Padding=new(12)};
        var diag=new TabPage(global::IRSnap.InterfaceLanguage.Text("捕获诊断", "Diagnostics")){Padding=new(18)};
        tabs.TabPages.AddRange([shortcuts,general,diag]);
        var bottom=new FlowLayoutPanel{Dock=DockStyle.Bottom,Height=52,FlowDirection=FlowDirection.RightToLeft,Padding=new(5)};
        Controls.Add(tabs);Controls.Add(bottom);
        Button Btn(Control parent,string label,Action action)
        {
            var b=new Button{Text=label,AutoSize=true,MinimumSize=new(76,32),FlatStyle=FlatStyle.System};
            b.Click+=(_,_)=>action();parent.Controls.Add(b);return b;
        }
        var tools=new FlowLayoutPanel{Dock=DockStyle.Bottom,Height=76,Padding=new(0,6,0,0)};
        grid.Columns.Add("scope",global::IRSnap.InterfaceLanguage.Text("范围", "Scope"));grid.Columns.Add("title",global::IRSnap.InterfaceLanguage.Text("动作", "Action"));grid.Columns.Add("value",global::IRSnap.InterfaceLanguage.Text("组合键", "Shortcut"));grid.Columns.Add("state",global::IRSnap.InterfaceLanguage.Text("状态", "Status"));
        foreach(DataGridViewColumn col in grid.Columns)col.SortMode=DataGridViewColumnSortMode.NotSortable;
        grid.RowTemplate.Height=29;
        void Populate(){
            recording=false;grid.Rows.Clear();
            foreach(var c in visible)grid.Rows.Add(c.DisplayScope,c.Title,"","");
            RefreshKeys();
        }
        var advanced=new CheckBox{Text=global::IRSnap.InterfaceLanguage.Text("展开高级快捷键", "Advanced shortcuts"),Dock=DockStyle.Top,Height=34};
        advanced.CheckedChanged+=(_,_)=>{visible=advanced.Checked?Options.Commands:Basic();Populate();};
        Populate();
        grid.SelectionChanged+=(_,_)=>{recording=false;tip.Text=global::IRSnap.InterfaceLanguage.Text("每个动作都可以独立清除或禁用。", "Clear or disable any action.");};
        shortcuts.Controls.Add(grid);shortcuts.Controls.Add(advanced);shortcuts.Controls.Add(tools);
        Btn(tools,global::IRSnap.InterfaceLanguage.Text("录入", "Record"),()=>{recording=true;tip.Text=Item.Title+global::IRSnap.InterfaceLanguage.Text(" · 请按组合键，鼠标点击其他行取消", " · Press a shortcut. Click another row to cancel.");});
        Btn(tools,global::IRSnap.InterfaceLanguage.Text("清除", "Clear"),()=>Set(new(Keys.None)));
        Btn(tools,global::IRSnap.InterfaceLanguage.Text("启用 / 禁用", "Enable / disable"),()=>Set(draft.Get(Item) with{Enabled=!draft.Get(Item).Enabled}));
        Btn(tools,global::IRSnap.InterfaceLanguage.Text("恢复默认", "Reset"),()=>Set(new(Item.Default)));
        tools.SetFlowBreak(Btn(tools,global::IRSnap.InterfaceLanguage.Text("本页默认", "Reset page"),()=>{foreach(var c in visible)draft.KeysById.Remove(c.Id);RefreshKeys();}),true);
        tools.Controls.Add(tip);RefreshKeys();
        var settings=new FlowLayoutPanel{Dock=DockStyle.Fill,FlowDirection=FlowDirection.TopDown,WrapContents=false,AutoScroll=true};
        general.Controls.Add(settings);
        CheckBox Box(string label,bool value,Action<bool> changed)
        {
            var b=new CheckBox{Text=label,Checked=value,AutoSize=true,Padding=new(3,3,0,1)};
            b.CheckedChanged+=(_,_)=>changed(b.Checked);settings.Controls.Add(b);return b;
        }
        void Line(string text)=>settings.Controls.Add(new Label{AutoSize=true,Text=text,Padding=new(2,6,0,4)});
        using var runKey=Registry.CurrentUser.OpenSubKey(Run);
        string? initial=runKey?.GetValue(Value) as string;
        var legacy="\""+Path.Combine(AppContext.BaseDirectory,"IR Snap.exe")+"\" --resident";
        bool owned=initial==StartupCommand||string.Equals(initial,legacy,StringComparison.OrdinalIgnoreCase);
        var boot=Box(global::IRSnap.InterfaceLanguage.Text("登录 Windows 时只启动截图后台", "Start capture service at Windows sign-in"),owned,_=>{});
        if(owned&&initial!=StartupCommand)Line(global::IRSnap.InterfaceLanguage.Text("检测到本目录旧启动项。保存设置时将改用 IR.exe。", "Legacy startup entry found. Saving switches to IR.exe."));
        Box(global::IRSnap.InterfaceLanguage.Text("打开 IR Studio 时启用截图快捷键", "Enable capture shortcuts with IR"),draft.Follow,x=>draft.Follow=x);
        Box(global::IRSnap.InterfaceLanguage.Text("关闭面板后保留托盘，允许快捷键唤起", "Stay in tray after closing the panel"),draft.Resident,x=>draft.Resident=x);
        Box(global::IRSnap.InterfaceLanguage.Text("关闭画廊进程时也退出截图后台（优先于保留托盘）", "Exit capture service when closing IR, overriding tray settings"),draft.ExitWithIR,x=>draft.ExitWithIR=x);
        var more=Box(global::IRSnap.InterfaceLanguage.Text("展开高级捕获选项", "Advanced capture options"),false,_=>{});
        int first=settings.Controls.Count;
        Box(global::IRSnap.InterfaceLanguage.Text("静默保存后通知", "Notify after silent save"),draft.Notifications,x=>draft.Notifications=x);
        Box(global::IRSnap.InterfaceLanguage.Text("静默保存后播放提示音", "Play sound after silent save"),draft.Sound,x=>draft.Sound=x);
        var folder=new TextBox{Text=draft.Folder,Width=450};
        var row=new FlowLayoutPanel{AutoSize=true};row.Controls.Add(folder);
        Btn(row,global::IRSnap.InterfaceLanguage.Text("保存目录", "Folder"),()=>{using var d=new FolderBrowserDialog{InitialDirectory=folder.Text};if(d.ShowDialog(this)==DialogResult.OK)folder.Text=d.SelectedPath;});
        settings.Controls.Add(row);
        Line(global::IRSnap.InterfaceLanguage.Text("优先捕获方式（自动推荐，指定窗口只用 WGC 或 PrintWindow）", "Capture engine (Auto recommended, WGC or PrintWindow for windows)"));
        var method=new ComboBox{DropDownStyle=ComboBoxStyle.DropDownList,Width=210};
        method.Items.AddRange([global::IRSnap.InterfaceLanguage.Text("自动", "Auto"),"BitBlt","DXGI","WGC","PrintWindow"]);method.SelectedIndex=(int)draft.Method;settings.Controls.Add(method);
        Control[] extras=settings.Controls.Cast<Control>().Skip(first).Where(c=>c!=row).ToArray();
        foreach(var c in extras)c.Visible=false;
        more.CheckedChanged+=(_,_)=>{foreach(var c in extras)c.Visible=more.Checked;};
        Box(global::IRSnap.InterfaceLanguage.Text("保留本机截图历史（默认关闭，不含静默保存的原件）", "Keep local history (off by default, excludes silent originals)"),draft.History,x=>draft.History=x);
        var retention=new FlowLayoutPanel{AutoSize=true};
        NumericUpDown Num(string label,int value,int max)
        {
            retention.Controls.Add(new Label{AutoSize=true,Text=label,Padding=new(0,7,3,0)});
            var n=new NumericUpDown{Minimum=1,Maximum=max,Width=68,Value=Math.Clamp(value,1,max)};retention.Controls.Add(n);return n;
        }
        var count=Num(global::IRSnap.InterfaceLanguage.Text("最多张数", "Max items"),draft.Limit,200);var days=Num(global::IRSnap.InterfaceLanguage.Text("保留天数", "Days"),draft.Days,365);
        Btn(retention,global::IRSnap.InterfaceLanguage.Text("清理历史", "Clear history"),()=>{if(MessageBox.Show(this,global::IRSnap.InterfaceLanguage.Text("仅删除 Snap 历史副本？", "Delete Snap history copies only?"),"IR Snap",MessageBoxButtons.OKCancel)==DialogResult.OK)Files.Trim(true);});
        settings.Controls.Add(retention);
        var log=new TextBox{Dock=DockStyle.Fill,ReadOnly=true,Multiline=true,BorderStyle=BorderStyle.None,ScrollBars=ScrollBars.Vertical};
        diag.Controls.Add(log);
        void RefreshLog()=>log.Text=global::IRSnap.InterfaceLanguage.Text("最近一次捕获 · 仅保留本次进程的耗时和错误代码\r\n\r\n", "Last capture · Session timings and error codes\r\n\r\n")+IRSnap.Capture.Last+
            global::IRSnap.InterfaceLanguage.Text("\r\n\r\n普通模式先冻结画面，再进入选区。窗口模式失败不会改为全屏保存。\r\n静默模式使用触发时的显示器或前台窗口。建议使用全局快捷键。\r\nHDR 以 SDR 输出，独占全屏、受保护画面和部分 GPU 应用可能不可用。", "\r\n\r\nNormal mode freezes before selection. Window mode never falls back to full screen.\r\nSilent mode captures the active display or window. Use global shortcuts.\r\nHDR converts to SDR. Exclusive full screen or protected content may be unavailable.");
        tabs.SelectedIndexChanged+=(_,_)=>{recording=false;RefreshLog();};
        Btn(bottom,global::IRSnap.InterfaceLanguage.Text("取消", "Cancel"),Close);
        Btn(bottom,global::IRSnap.InterfaceLanguage.Text("保存并生效", "Save and apply"),()=>{
            try
            {
                if(!Path.IsPathFullyQualified(folder.Text))throw new Exception(global::IRSnap.InterfaceLanguage.Text("请选择完整保存目录", "Choose an absolute folder path"));
                draft.Folder=Path.GetFullPath(folder.Text);draft.Days=(int)days.Value;draft.Limit=(int)count.Value;draft.Method=(Engine)method.SelectedIndex;
                bool change=boot.Checked!=owned||owned&&initial!=StartupCommand;
                if(change&&initial!=null&&!owned)throw new Exception(global::IRSnap.InterfaceLanguage.Text("已有同名启动项，未覆盖。", "Startup entry exists. It was preserved."));
                var old=Options.Current;draft.Last=old.Last;draft.Colors=old.Colors;
                bindings.Apply(draft);
                try
                {
                    if(change)
                    {
                        using var key=Registry.CurrentUser.CreateSubKey(Run);
                        if((string?)key.GetValue(Value)!=initial)throw new Exception(global::IRSnap.InterfaceLanguage.Text("启动项已变化，请重新打开设置", "Startup item changed. Reopen settings."));
                        if(boot.Checked)key.SetValue(Value,StartupCommand);else key.DeleteValue(Value,false);
                    }
                }
                catch{bindings.Apply(old);throw;}
                Close();
            }
            catch(Exception e){MessageBox.Show(this,e.Message,"IR Snap");}
        });
    }
    void Set(Binding b){recording=false;draft.KeysById[Item.Id]=b;tip.Text=Item.Title+global::IRSnap.InterfaceLanguage.Text(" · 保存后生效", " · Applies on save");RefreshKeys();}
    void RefreshKeys()
    {
        int i=0;foreach(var c in visible)
        {
            var b=draft.Get(c);var row=grid.Rows[i++];row.Cells[2].Value=Bindings.Label(b.Key);
            row.Cells[3].Value=!b.Enabled?global::IRSnap.InterfaceLanguage.Text("已禁用", "Disabled"):b.Key==Keys.None?global::IRSnap.InterfaceLanguage.Text("未绑定", "Unassigned"):global::IRSnap.InterfaceLanguage.Text("启用", "Enable");
        }
    }
    protected override bool ProcessCmdKey(ref Message msg,Keys key)
    {
        if(!recording)return base.ProcessCmdKey(ref msg,key);
        if((key&Keys.KeyCode) is not (Keys.ShiftKey or Keys.ControlKey or Keys.Menu))Set(new(key));
        return true;
    }
}
