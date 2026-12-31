using Microsoft.Win32;
using System.Text.Json;

namespace IRSnap;

internal sealed class Preferences:LocalizedForm
{
    const string Run=@"Software\Microsoft\Windows\CurrentVersion\Run";
    const string Value="IR Snap";
    static string StartupCommand=>"\""+Environment.ProcessPath+"\" --resident";
    readonly Options draft=JsonSerializer.Deserialize<Options>(JsonSerializer.Serialize(Options.Current))!;
    readonly DataGridView grid=new(){Dock=DockStyle.Fill,AllowUserToAddRows=false,AllowUserToDeleteRows=false,
        AllowUserToResizeRows=false,ReadOnly=true,RowHeadersVisible=false,MultiSelect=false,
        SelectionMode=DataGridViewSelectionMode.FullRowSelect,BorderStyle=BorderStyle.None,AutoSizeColumnsMode=DataGridViewAutoSizeColumnsMode.Fill};
    readonly Label tip=new(){AutoSize=true};
    string hint="选中一行，点「录入」后按组合键。全局快捷键默认留空。";
    bool recording, prefixCommand;
    int At=>grid.CurrentRow?.Index??0;
    static Command[] Basic()=>Options.Commands.Where(c=>c.Id is "capture" or "paste" or "show").ToArray();
    Command[] visible=Basic();
    Command Item=>visible[At];
    internal Preferences(Bindings bindings)
    {
        BindLabel(this,"IR Studio · 截图与贴图设置");Icon=Native.Icon;StartPosition=FormStartPosition.CenterScreen;
        Font=new Font("Microsoft YaHei UI",9);ClientSize=new(675,565);MinimumSize=new(620,530);
        AutoScaleMode=AutoScaleMode.Dpi;
        var tabs=new TabControl{Dock=DockStyle.Fill,Padding=new(14,7)};
        var shortcuts=BindLabel(new TabPage{Padding=new(12)},"快捷键");
        var general=BindLabel(new TabPage{Padding=new(12)},"运行与隐私");
        var diag=BindLabel(new TabPage{Padding=new(18)},"捕获诊断");
        tabs.TabPages.AddRange([shortcuts,general,diag]);
        var bottom=new FlowLayoutPanel{Dock=DockStyle.Bottom,Height=52,FlowDirection=FlowDirection.RightToLeft,Padding=new(5)};
        Controls.Add(tabs);Controls.Add(bottom);
        Button Btn(Control parent,string label,Action action)
        {
            var b=BindLabel(new Button{AutoSize=true,MinimumSize=new(76,32),FlatStyle=FlatStyle.System},label);
            b.Click+=(_,_)=>action();parent.Controls.Add(b);return b;
        }
        var tools=new FlowLayoutPanel{Dock=DockStyle.Bottom,Height=76,Padding=new(0,6,0,0)};
        string[] headings=["范围","动作","组合键","状态"];
        string[] columns=["scope","title","value","state"];
        for(var i=0;i<columns.Length;i++)grid.Columns.Add(columns[i],NativeStrings.Get(headings[i]));
        foreach(DataGridViewColumn col in grid.Columns)col.SortMode=DataGridViewColumnSortMode.NotSortable;
        grid.RowTemplate.Height=29;
        void Populate(){
            recording=false;grid.Rows.Clear();
            foreach(var c in visible)grid.Rows.Add(c.DisplayScope,c.Title,"","");
            RefreshKeys();
        }
        var advanced=BindLabel(new CheckBox{Dock=DockStyle.Top,Height=34},"展开高级快捷键");
        advanced.CheckedChanged+=(_,_)=>{visible=advanced.Checked?Options.Commands:Basic();Populate();};
        Populate();
        grid.SelectionChanged+=(_,_)=>{recording=false;SetHint("每个动作都可以独立清除或禁用。");};
        shortcuts.Controls.Add(grid);shortcuts.Controls.Add(advanced);shortcuts.Controls.Add(tools);
        Btn(tools,"录入",()=>{recording=true;SetHint(" · 请按组合键，鼠标点击其他行取消", true);});
        Btn(tools,"清除",()=>Set(new(Keys.None)));
        Btn(tools,"启用 / 禁用",()=>Set(draft.Get(Item) with{Enabled=!draft.Get(Item).Enabled}));
        Btn(tools,"恢复默认",()=>Set(new(Item.Default)));
        tools.SetFlowBreak(Btn(tools,"本页默认",()=>{foreach(var c in visible)draft.KeysById.Remove(c.Id);RefreshKeys();}),true);
        tools.Controls.Add(tip);RefreshKeys();SetHint(hint);
        var settings=new FlowLayoutPanel{Dock=DockStyle.Fill,FlowDirection=FlowDirection.TopDown,WrapContents=false,AutoScroll=true};
        general.Controls.Add(settings);
        CheckBox Box(string label,bool value,Action<bool> changed)
        {
            var b=BindLabel(new CheckBox{Checked=value,AutoSize=true,Padding=new(3,3,0,1)},label);
            b.CheckedChanged+=(_,_)=>changed(b.Checked);settings.Controls.Add(b);return b;
        }
        void Line(string text)=>settings.Controls.Add(BindLabel(new Label{AutoSize=true,Padding=new(2,6,0,4)},text));
        using var runKey=Registry.CurrentUser.OpenSubKey(Run);
        string? initial=runKey?.GetValue(Value) as string;
        var legacy="\""+Path.Combine(AppContext.BaseDirectory,"IR Snap.exe")+"\" --resident";
        bool owned=initial==StartupCommand||string.Equals(initial,legacy,StringComparison.OrdinalIgnoreCase);
        var boot=Box("登录 Windows 时只启动截图后台",owned,_=>{});
        if(owned&&initial!=StartupCommand)Line("检测到本目录旧启动项。保存设置时将改用 IR.exe。");
        Box("打开 IR Studio 时启用截图快捷键",draft.Follow,x=>draft.Follow=x);
        Box("关闭面板后保留托盘，允许快捷键唤起",draft.Resident,x=>draft.Resident=x);
        Box("关闭画廊进程时也退出截图后台（优先于保留托盘）",draft.ExitWithIR,x=>draft.ExitWithIR=x);
        var more=Box("展开高级捕获选项",false,_=>{});
        int first=settings.Controls.Count;
        Box("静默保存后通知",draft.Notifications,x=>draft.Notifications=x);
        Box("静默保存后播放提示音",draft.Sound,x=>draft.Sound=x);
        var folder=new TextBox{Text=draft.Folder,Width=450};
        var row=new FlowLayoutPanel{AutoSize=true};row.Controls.Add(folder);
        Btn(row,"保存目录",()=>{using var d=new FolderBrowserDialog{InitialDirectory=folder.Text};if(d.ShowDialog(this)==DialogResult.OK)folder.Text=d.SelectedPath;});
        settings.Controls.Add(row);
        Line("优先捕获方式（自动推荐，指定窗口只用 WGC 或 PrintWindow）");
        var method=new ComboBox{DropDownStyle=ComboBoxStyle.DropDownList,Width=210};
        method.Items.AddRange([global::IRSnap.InterfaceLanguage.Text("自动", "Auto"),"BitBlt","DXGI","WGC","PrintWindow"]);method.SelectedIndex=(int)draft.Method;settings.Controls.Add(method);
        Control[] extras=settings.Controls.Cast<Control>().Skip(first).Where(c=>c!=row).ToArray();
        foreach(var c in extras)c.Visible=false;
        more.CheckedChanged+=(_,_)=>{foreach(var c in extras)c.Visible=more.Checked;};
        Box("保留本机截图历史（默认关闭，不含静默保存的原件）",draft.History,x=>draft.History=x);
        var retention=new FlowLayoutPanel{AutoSize=true};
        NumericUpDown Num(string label,int value,int max)
        {
            retention.Controls.Add(BindLabel(new Label{AutoSize=true,Padding=new(0,7,3,0)},label));
            var n=new NumericUpDown{Minimum=1,Maximum=max,Width=68,Value=Math.Clamp(value,1,max)};retention.Controls.Add(n);return n;
        }
        var count=Num("最多张数",draft.Limit,200);var days=Num("保留天数",draft.Days,365);
        Btn(retention,"清理历史",()=>{if(MessageBox.Show(this,global::IRSnap.InterfaceLanguage.Text("仅删除 Snap 历史副本？", "Delete Snap history copies only?"),"IR Snap",MessageBoxButtons.OKCancel)==DialogResult.OK)Files.Trim(true);});
        settings.Controls.Add(retention);
        var log=new TextBox{Dock=DockStyle.Fill,ReadOnly=true,Multiline=true,BorderStyle=BorderStyle.None,ScrollBars=ScrollBars.Vertical};
        diag.Controls.Add(log);
        void RefreshLog()=>log.Text=global::IRSnap.InterfaceLanguage.Text("最近一次捕获 · 仅保留本次进程的耗时和错误代码\r\n\r\n", "Last capture · Session timings and error codes\r\n\r\n")+IRSnap.Capture.Last+
            global::IRSnap.InterfaceLanguage.Text("\r\n\r\n普通模式先冻结画面，再进入选区。窗口模式失败不会改为全屏保存。\r\n静默模式使用触发时的显示器或前台窗口。建议使用全局快捷键。\r\nHDR 以 SDR 输出，独占全屏、受保护画面和部分 GPU 应用可能不可用。", "\r\n\r\nNormal mode freezes before selection. Window mode never falls back to full screen.\r\nSilent mode captures the active display or window. Use global shortcuts.\r\nHDR converts to SDR. Exclusive full screen or protected content may be unavailable.");
        tabs.SelectedIndexChanged+=(_,_)=>{recording=false;RefreshLog();};
        LocalizeDetails+=()=>{
            for(var i=0;i<headings.Length;i++)grid.Columns[i].HeaderText=NativeStrings.Get(headings[i]);
            for(var i=0;i<visible.Length;i++){
                grid.Rows[i].Cells[0].Value=visible[i].DisplayScope;
                grid.Rows[i].Cells[1].Value=visible[i].Title;
            }
            method.Items[0]=NativeStrings.Get("自动");
            RefreshKeys();
            SetHint(hint,prefixCommand);
            RefreshLog();
        };
        Btn(bottom,"取消",Close);
        Btn(bottom,"保存并生效",()=>{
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
    void SetHint(string key, bool showCommand=false)
    {
        hint=key;
        prefixCommand=showCommand;
        tip.Text=(prefixCommand?Item.Title:"")+NativeStrings.Get(key);
    }
    void Set(Binding b){recording=false;draft.KeysById[Item.Id]=b;SetHint(" · 保存后生效", true);RefreshKeys();}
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
