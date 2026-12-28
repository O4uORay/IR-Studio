using System;
using System.IO;
using System.Linq;
using System.Reflection;
using System.Diagnostics;
using System.Threading;
using System.Threading.Tasks;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Input;
using System.Windows.Markup;
using System.Windows.Media;
using System.Windows.Shapes;
using Path=System.IO.Path;
using WpfPath=System.Windows.Shapes.Path;
using Microsoft.Win32;

namespace IR.Setup
{
    internal sealed class SetupWindow:Window
    {
        readonly SetupFlow flow;
        readonly Plan plan;
        readonly Distribution shell;
        readonly Canvas page,nav;
        readonly bool maintenance;
        readonly Brush ink=ColorOf("#1B203D"),muted=ColorOf("#39436A"),good=ColorOf("#22645C");
        bool en,working,pinned,customData,customCache;
        // Fresh installs only register on request. A repair keeps the previous choice.
        bool integrate,registered;
        Checks env;
        string view;
        CancellationTokenSource cancel;
        static SolidColorBrush ColorOf(string color)=>(SolidColorBrush)new BrushConverter().ConvertFromString(color);
        string T(string zh,string english)=>en?english:zh;
        string DefaultHome=>Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),"Programs","IR Studio");
        static string DefaultSub(string folder,string name)=>(folder??"").Trim().TrimEnd('\\','/')+"\\"+name;
        public SetupWindow(Distribution shell,string home,bool en,bool manager){
            this.shell=shell;this.en=en;maintenance=manager;
            Title="IR Studio · Setup";
            WindowStyle=WindowStyle.None;
            ResizeMode=ResizeMode.NoResize;
            AllowsTransparency=true;
            Background=Brushes.Transparent;
            WindowStartupLocation=WindowStartupLocation.CenterScreen;
            var area=SystemParameters.WorkArea;
            var scale=Math.Min(1,Math.Min(area.Width/780d,area.Height/500d));
            Width=780*scale;Height=500*scale;
            FontFamily=new FontFamily("Segoe UI, Microsoft YaHei UI");
            Foreground=ink;
            TextOptions.SetTextFormattingMode(this,TextFormattingMode.Display);
            using(var input=Files.Resource("IR.Card")) Content=XamlReader.Load(input);
            var root=(FrameworkElement)Content;
            page=(Canvas)root.FindName("Page");
            nav=(Canvas)root.FindName("Nav");
            flow=new SetupFlow(this,root);
            plan=new Plan{Home=string.IsNullOrEmpty(home)?DefaultHome:home,English=en};
            SetPaths(plan.Home);
            integrate=IR.Components.FileIntegration.Registered(plan.Home);
            env=Checks.Inspect();
            MouseLeftButtonDown+=(s,e)=>{if(e.ChangedButton==MouseButton.Left && e.GetPosition(nav).Y<60 && e.LeftButton==MouseButtonState.Pressed) DragMove();};
            Closing+=(s,e)=>{if(working){e.Cancel=true;cancel?.Cancel();}};
            PreviewKeyDown+=(s,e)=>{if(e.Key==Key.Escape){if(working)cancel?.Cancel();else if(view=="home"||view=="done"||maintenance)Close();else Home();e.Handled=true;}};
            if(maintenance)Removal();else Home();
        }
        void SetPaths(string path){
            plan.Home=path;
            if(!customData)plan.Data=DefaultSub(path,"Data");
            if(!customCache)plan.Cache=DefaultSub(path,"Cache");
        }
        TControl Put<TControl>(TControl c,double x,double y,double width,double height,Canvas host=null) where TControl:FrameworkElement {
            c.Width=width;c.Height=height;Canvas.SetLeft(c,x);Canvas.SetTop(c,y);
            (host??page).Children.Add(c);
            return c;
        }
        TextBlock Label(string text,int y,double size=14,int h=30,int x=74,int width=580,bool bold=false,TextAlignment align=TextAlignment.Center,Brush color=null) {
            return Put(new TextBlock{Text=text,TextAlignment=align,TextWrapping=TextWrapping.Wrap,FontSize=size,
                FontWeight=bold?FontWeights.SemiBold:FontWeights.Normal,Foreground=color??ink},x,y,width,h);
        }
        Button Btn(string text,Action click,int x,int y,int width,int height=34,bool primary=false,Canvas host=null){
            var b=Put(new Button{Content=text,FontSize=primary?16:14,Background=primary?ink:Brushes.Transparent,
                Foreground=primary?Brushes.White:ink,Padding=new Thickness(4,1,4,1)},x,y,width,height,host);
            if(primary)b.FontWeight=FontWeights.SemiBold;
            b.Click+=(s,e)=>click();
            return b;
        }
        void Mark(int y,int width){
            var canvas=new Canvas{Width=120,Height=108};
            canvas.Children.Add(new WpfPath{Fill=ink,Data=Geometry.Parse(RI.DesktopHost.BrandLogo06.CombinedPath)});
            Put(new Viewbox{Child=canvas,Stretch=Stretch.Uniform},(728-width)*.5,y,width,width*.9);
        }
        void Begin(string name,bool back=false){
            view=name;
            page.Children.Clear();nav.Children.Clear();
            if(name!="progress" && name!="done"){
                if(back)Btn(T("‹  返回","‹  Back"),Home,24,15,80,32,false,nav);
                else {
                    var language=Btn(en?"简体中文":"English",()=>{
                        en=!en;plan.English=en;if(maintenance)Removal();else Home();
                    },28,18,90,30,false,nav);
                    language.FontSize=13;language.Background=ColorOf("#51FFFFFF");
                }
            }
            Btn("–",()=>WindowState=WindowState.Minimized,638,15,36,34,false,nav).FontSize=20;
            var close=Btn("×",Close,672,15,36,34,false,nav);close.FontSize=21;
            close.ToolTip=name=="progress"?T("取消","Cancel"):T("关闭","Close");
        }
        void Field(string label,string value,int y,Action<string> save,bool locked=false,bool program=false){
            Label(label,y,14,26,136,295,true,TextAlignment.Left);
            var row=Put(new Border{CornerRadius=new CornerRadius(13),BorderThickness=new Thickness(1),
                BorderBrush=ColorOf("#BEFFFFFF"),Background=ColorOf("#68FFFFFF")},136,y+29,456,46);
            var grid=new Grid();row.Child=grid;
            var text=new TextBox{Text=value,ToolTip=value,FontSize=14,Foreground=ink,BorderThickness=new Thickness(0),
                Background=Brushes.Transparent,VerticalContentAlignment=VerticalAlignment.Center,Padding=new Thickness(0),
                Margin=new Thickness(15,1,48,1),IsReadOnly=locked,MaxLength=182};
            System.Windows.Automation.AutomationProperties.SetName(text,label);
            text.TextChanged+=(s,e)=>{text.ToolTip=text.Text;save(text.Text);};
            grid.Children.Add(text);
            var browse=new Button{Content=new WpfPath{Data=Geometry.Parse("M1 15 V3 Q1 1 3 1 H8 L11 4 H18 Q20 4 20 6 M1 15 L4 8 H22 L19 16 H2 Z"),
                Stroke=ink,StrokeThickness=1.4,StrokeLineJoin=PenLineJoin.Round},HorizontalAlignment=HorizontalAlignment.Right,Width=42,Padding=new Thickness(3)};
            browse.IsEnabled=!locked;browse.ToolTip=T("选择文件夹","Browse…");
            browse.Click+=(s,e)=>{
                using(var dialog=new System.Windows.Forms.FolderBrowserDialog{Description=label,ShowNewFolderButton=true}){
                    dialog.SelectedPath=Directory.Exists(text.Text)?text.Text:"";
                    if(dialog.ShowDialog()==System.Windows.Forms.DialogResult.OK){
                        if(!program)text.Text=dialog.SelectedPath;
                        else if(Installer.DesktopRoot(dialog.SelectedPath,shell.Desktop))text.Text=DefaultHome;
                        else text.Text=Installer.HomeUnder(dialog.SelectedPath);
                    }
                }
            };
            grid.Children.Add(browse);
        }
        void Tick(string label,bool value,int x,int width,Action<bool> save) {
            var b=Put(new CheckBox{Content=label,IsChecked=value},x,254,width,30);
            b.Click+=(s,e)=>save(b.IsChecked==true);
        }
        private string previousIR;
        void IntegrationChoice(int x,int y,int width,bool compact=false){
            previousIR=IR.Components.FileIntegration.Previous(plan.Home);
            var label=compact?T("注册打开方式及右键菜单","Register Open with and file menus"):
                T("将 IR 加入默认应用列表和右键菜单","Register IR for default apps and file menus");
            if(previousIR!=null)label=compact?T("接管旧版打开方式","Switch IR file menus"):
                T("接管旧版 IR 的打开方式和右键菜单","Use this IR copy for Open with and file menus");
            var option=Put(new CheckBox{Content=label,IsChecked=integrate,FontSize=compact?12:14,
                ToolTip=T("安装后在 Windows 里选择图片、视频和音乐的默认应用。","After setup, choose defaults for each file type in Windows.")},x,y,width,30);
            if(previousIR!=null)option.ToolTip=T("保留系统默认选择。旧入口为 ","Keep Windows defaults. Previous copy ")+previousIR;
            option.Checked+=(s,e)=>integrate=true;
            option.Unchecked+=(s,e)=>integrate=false;
            option.Name="FileIntegrationOption";
            System.Windows.Automation.AutomationProperties.SetName(option,label);
        }
        void Home(){
            Begin("home");
            Receipt old=null;
            try {old=Installer.Inspect(plan.Home);}catch{}
            if(old!=null&&!pinned) {
                plan.Data=old.Data;plan.Cache=old.Cache;
                if(!old.Removed){plan.Desktop=old.Desktop!=null;plan.Menu=old.Menu!=null;}
                pinned=true;
            }
            bool prior=old!=null&&!old.Removed;
            Mark(24,69);
            Label("IR Studio",91,30,46,bold:true);
            Label(T("个人素材管理与创作工作台","A Personal Media Workspace")+"   ·   "+Build.Version,136,12,21,color:muted);
            Field(T("安装位置","Install location"),plan.Home,165,SetPaths,prior,true);
            Btn(T("数据与集成  ›","Data & shell  ›"),Options,448,158,151,32).FontSize=13;
            Tick(T("创建桌面快捷方式","Desktop shortcut"),plan.Desktop,136,225,b=>plan.Desktop=b);
            Tick(T("添加到开始菜单","Add to Start menu"),plan.Menu,378,230,b=>plan.Menu=b);
            IntegrationChoice(136,285,472);
            Label(T("安装后可在 Windows 中选择默认打开的文件类型。","Choose file types in Windows after installation."),315,12,22,160,459,false,TextAlignment.Left,muted);
            string result=env.Ready?T("运行环境已就绪","System ready"):
                env.Supported?T("需要补齐运行组件","Components needed"):T("请检查系统兼容性","Compatibility issue");
            var status=Btn("●  "+result+"   ·   "+env.Arch+"    ›",()=>EnvironmentPage(),178,340,372,28);
            status.FontSize=13;status.Foreground=env.Ready?good:ColorOf("#8F4128");
            Btn(prior?T("更新或修复","Update or repair"):T("立即安装","Install now"),()=>Start(false),260,376,208,46,true);
            if(prior)Btn(T("卸载","Uninstall"),Removal,478,381,101);
        }
        void Options(){
            Begin("options",true);
            Label(T("数据与系统集成","Data & integration"),47,22,40,bold:true);
            Receipt old=null;try{old=Installer.Inspect(plan.Home);}catch{}
            if(old!=null){plan.Data=old.Data;plan.Cache=old.Cache;}
            Field(T("数据目录","Data folder"),plan.Data,109,x=>{plan.Data=x;customData=true;},old!=null);
            Field(T("缓存目录","Cache folder"),plan.Cache,208,x=>{plan.Cache=x;customCache=true;},old!=null);
            Label(old==null?T("请选择独立的空目录。卸载时保留资料和缓存。","Use separate empty folders. Your data and cache survive uninstall."):
                T("将保留原有资料和语言。缓存可在 IR 的设置里更改。","Existing data and language will be kept. Change cache in Preferences."),303,13,41,color:muted);
            IntegrationChoice(102,353,260,true);
            if(old==null)Btn(T("恢复默认","Reset folders"),()=>{customData=customCache=false;SetPaths(plan.Home);Options();},450,357,135);
            Btn(T("完成","Done"),Home,368,352,84,40,true);
        }
        void Removal(){
            Begin("remove",!maintenance);
            Mark(63,78);
            Label(T("卸载 IR Studio？","Uninstall IR Studio?"),150,22,44,bold:true);
            Label(T("只移除已登记的程序文件和快捷方式。素材、数据库、作品与缓存都会保留。","Only tracked program files and shortcuts are removed. Media, databases, projects and cache stay in place."),210,15,73,106,516);
            Label(plan.Home,283,13,48,color:muted);
            Btn(T("取消","Cancel"),()=>{if(maintenance)Close();else Home();},166,353,167,44);
            Btn(T("确认卸载","Uninstall"),()=>Start(true),347,353,196,44,true);
        }
        void Row(int y,string label,string value,bool ok=true) {
            var row=Put(new Border{Background=ColorOf("#58ffffff"),CornerRadius=new CornerRadius(10)},100,y,528,38);
            var layout=new Grid();row.Child=layout;
            layout.Children.Add(new TextBlock{Text=label,FontSize=13,Foreground=ink,Margin=new Thickness(13,0,0,0),VerticalAlignment=VerticalAlignment.Center});
            layout.Children.Add(new TextBlock{Text=value,FontSize=13,Foreground=ok?good:ColorOf("#963F25"),FontWeight=FontWeights.SemiBold,
                Margin=new Thickness(0,0,13,0),HorizontalAlignment=HorizontalAlignment.Right,VerticalAlignment=VerticalAlignment.Center});
        }
        void EnvironmentPage(string error=null){
            Begin("environment",true);
            Label(T("运行环境检查","System check"),30,22,40,bold:true);
            Row(80,T("Windows 系统","Windows"),env.Arch+"  ·  "+env.Build+(env.Supported?"  ✓":"  !"),env.Supported);
            string need=T("需要安装或更新","Install or update");
            Row(124,T("界面显示 · WebView2","Interface · WebView2"),env.NeedsWeb?need:env.Web+"  ✓",!env.NeedsWeb);
            Row(168,T("图像处理 · Visual C++","Imaging · Visual C++"),env.NeedsCpp?need:env.Cpp+"  ✓",!env.NeedsCpp);
            Row(212,T("应用运行库 · .NET 10","App runtime · .NET 10"),T("已随 IR 提供","Included"));
            if(!env.Supported){
                Label(T("此版本适用于 Windows 10 版本 2004（19041）或更新的 x64 系统。暂不支持 32 位或 ARM 设备。","IR Studio needs Windows 10 build 19041 or later on x64. 32-bit and ARM devices are not supported."),277,15,75);
                Btn(T("返回","Back"),Home,265,356,198,44,true);
                return;
            }
            if(env.Ready){
                Label(T("复用可用的媒体工具，缺少时可在安装后下载。","Use existing media tools or download them after setup."),272,13,47,color:muted);
                string present=T("已检测到","Detected"),more=T("官方网站 ↗","Official site ↗");
                Btn(env.Video?T("媒体工具 · 检测到文件","Media · Files detected"):T("媒体工具 · 按需下载","Media · Optional download"),()=>Visit("https://ffmpeg.org/download.html"),106,312,253,32).FontSize=12;
                Btn("ADB  ·  "+(env.Phone?present:more),()=>Visit("https://developer.android.com/tools/releases/platform-tools"),370,312,247,32);
                Btn(T("完成","Done"),Home,265,363,198,44,true);
                return;
            }
            var next=env.NeedsWeb?Prerequisite.Web:Prerequisite.Cpp;
            var note=error??T("将从微软下载上方缺少的组件，验证后安装。可能需要管理员确认。","Setup will download the missing components from Microsoft, verify them and install them. Windows may request approval.");
            Label(note,261,13,57,91,546,false,TextAlignment.Center,error==null?muted:ColorOf("#843452"));
            var file=Btn(T("使用离线安装文件","Use an offline file"),()=>BrowseOffline(next),105,310,220,34);
            file.ToolTip=next.Offline;
            Btn(T("获取离线文件 ↗","Get offline file ↗"),()=>Visit(next==Prerequisite.Web?
                "https://go.microsoft.com/fwlink/p/?LinkId=2124701":Prerequisite.Cpp.Url),326,310,178,34);
            Btn(T("重新检测","Recheck"),()=>{env=Checks.Inspect();EnvironmentPage();},504,310,111,34);
            Btn(error==null?T("下载并继续安装","Download & install"):T("重试并继续安装","Retry & install"),()=>Start(false,true),251,359,226,46,true);
        }
        void Visit(string url){
            try{Process.Start(new ProcessStartInfo(url){UseShellExecute=true});}
            catch{MessageBox.Show(this,url,Title);}
        }
        void BrowseOffline(Prerequisite item){
            var open=new OpenFileDialog{Title=item.Name+" · "+item.Offline,Filter="Microsoft |"+item.Offline,CheckFileExists=true};
            if(open.ShowDialog(this)==true)Start(false,true,open.FileName);
        }
        TextBlock phase,percent;
        Border bar;
        Button abort;
        void ProgressPage(){
            Begin("progress");
            Mark(131,100);
            var track=Put(new Border{CornerRadius=new CornerRadius(3),Background=ColorOf("#321B203D")},224,258,280,5);
            bar=new Border{CornerRadius=new CornerRadius(3),Background=ColorOf("#494B9B"),HorizontalAlignment=HorizontalAlignment.Left,Width=0};
            track.Child=bar;
            phase=Label("",281,15,43);
            percent=Label("",310,13,28,color:muted);
            abort=Btn(T("取消","Cancel"),()=>cancel?.Cancel(),309,361,110,36);
        }
        void Step(string label,int value){
            phase.Text=label;
            bar.Width=Math.Max(0,Math.Min(100,value))*2.8;
            percent.Text=value>=0?value+"%":"";
        }
        void Done(bool remove){
            Begin("done");
            Mark(74,90);
            Label(remove?T("已卸载 IR Studio","IR Studio removed"):T("安装完成","Installation complete"),183,24,46,bold:true);
            Label(remove?T("资料和缓存已保留。","Your data and cache were kept."):T("IR Studio 已准备好。","IR Studio is ready."),235,15,46);
            Label(remove?plan.Data:plan.Home,274,13,52,color:muted);
            if(remove)Btn(T("完成","Done"),Close,265,344,198,46,true);
            else{
                Btn(T("启动 IR Studio","Launch IR Studio"),()=>{
                    try{
                        Process.Start(new ProcessStartInfo(Path.Combine(plan.Home,"IR.exe")){WorkingDirectory=plan.Home,UseShellExecute=false});
                        Close();
                    }catch{MessageBox.Show(this,T("启动失败，请检查安装目录。","Could not launch. Check the installation folder."),Title);}
                },253,339,222,46,true);
                if(registered){
                    Btn(T("管理默认应用","Manage default apps"),()=>{
                        try {IR.Components.FileIntegration.Defaults();}
                        catch {MessageBox.Show(this,T("请在 Windows 设置中打开“默认应用”。","Open Default apps in Windows Settings."));}
                    },245,302,238,32).FontSize=14;
                }
                Btn(T("稍后","Later"),Close,310,391,108,34);
            }
        }
        void Failure(Exception error) {
            Begin("failure",!maintenance);
            bool stopped=error is OperationCanceledException;
            Mark(72,78);
            Label(stopped?T("已取消","Canceled"):T("未能完成操作","Could not finish"),175,23,42,bold:true);
            string reason;
            switch(error.Message){
                case "running":reason=T("请先退出正在运行的 IR Studio，然后重试。","Exit IR Studio and try again.");break;
                case "link":reason=T("同名快捷方式已存在。请取消创建该快捷方式或更换名称后重试。","An unrelated shortcut already exists. Clear that shortcut option or rename the existing link.");break;
                case "desktop":reason=T("请使用独立安装目录。勾选「创建桌面快捷方式」即可从桌面启动。","Choose a separate installation folder and select Desktop shortcut.");break;
                case "occupied":reason=T("目录中已有其他文件。请为 IR 选择独立的空文件夹。","Choose separate empty folders. Existing files will be left alone.");break;
                case "overlap":reason=T("程序、资料与缓存目录相互重叠，请改用独立目录。","Choose non-overlapping locations for the program, data and cache.");break;
                case "registered":reason=T("检测到已安装的版本。请重开安装程序并使用原路径。","An installation already exists. Reopen setup and use its location.");break;
                case "modified":reason=T("发现被改动的文件。为了保护你的内容，已停止覆盖。","A file has been modified. It will not be overwritten.");break;
                case "existing":reason=T("这里已有安装。返回后将显示原资料位置，请确认再更新。","Existing installation detected. Review its existing folders before continuing.");break;
                case "owner":reason=T("资料目录或安装记录不匹配，请检查原路径。","Check the original paths. The installation record and data do not match.");break;
                case "space":reason=T("可用空间不足，请清理空间或选择其他磁盘。","Not enough free space. Free up space or choose another drive.");break;
                case "rollback":reason=T("部分文件未能恢复。请保留安装目录和备份文件。","Rollback was incomplete. Keep the installation folder and backup files.");break;
                case "payload":reason=T("内置文件未通过校验，请重新获取安装包。","An embedded file failed verification. Get a fresh installer.");break;
                default:reason=T("请检查路径、磁盘写入权限及文件占用。使用本地磁盘的可写文件夹。","Check the path, write access and open files. Choose a writable local folder.");break;
            }
            Label(stopped?T("已撤回本次对 IR 程序文件的更改。","Setup changes to IR files have been rolled back."):reason,237,15,93,111,506);
            Btn(maintenance?T("关闭","Close"):T("返回修改","Review settings"),()=>{if(maintenance)Close();else Home();},250,348,228,46,true);
        }
        void Start(bool remove,bool allowDownload=false,string offline=null){
            if(working)return;
            if(remove){RunInstall(true,false,null);return;}
            env=Checks.Inspect();
            if(!env.Supported||!env.Ready&&!allowDownload){EnvironmentPage();return;}
            Begin("agreement",true);
            var reviewed=env;
            IR.Distribution.ComponentAgreement pane=null;
            pane=new IR.Distribution.ComponentAgreement(en,true,env.NeedsWeb,env.NeedsCpp,()=>{
                if(working||view!="agreement"||!page.Children.Contains(pane))return;
                en=pane.English;plan.English=en;
                RunInstall(false,allowDownload,offline,reviewed);
            },Close);
            Put(pane,55,54,618,368);
        }
        async void RunInstall(bool remove,bool allowDownload,string offline,Checks reviewed=null){
            if(working)return;
            bool runtime=false;
            try{
                env=Checks.Inspect();
                if(!remove && (reviewed==null || !env.Supported || (!env.Ready && !allowDownload)
                    || (env.NeedsWeb && !reviewed.NeedsWeb) || (env.NeedsCpp && !reviewed.NeedsCpp))){
                    EnvironmentPage();return;
                }
                var engine=new Installer(shell);
                working=true;
                cancel=new CancellationTokenSource();
                var ct=cancel.Token;
                ProgressPage();
                Step(T("检查安装位置","Checking folders"),-1);
                await Task.Run(()=>engine.Validate(plan,remove));
                if(!remove&&!env.Ready){
                    runtime=true;
                    foreach(var component in new[]{Prerequisite.Web,Prerequisite.Cpp}){
                        if(component==Prerequisite.Web?!env.NeedsWeb:!env.NeedsCpp)continue;
                        ct.ThrowIfCancellationRequested();
                        string label=T("正在下载 ","Downloading ")+component.Name;
                        Step(label,-1);
                        int prior=-1;
                        await Task.Run(()=>component.Install(offline,ct,(n,total)=>{
                            int value=total<=0?-1:(int)(n*100/total);
                            if(n<0||prior!=value)Dispatcher.Invoke(()=>{
                                abort.IsEnabled=n>=0;
                                Step(n<0?T("正在安装 ","Installing ")+component.Name:label,value);
                                prior=value;
                            });
                        }));
                        env=Checks.Inspect();
                        if(offline!=null&&!env.Ready){EnvironmentPage();return;}
                    }
                    if(!env.Ready)throw new InvalidOperationException();
                    runtime=false;
                }
                abort.IsEnabled=true;
                string text=remove?T("正在卸载 IR Studio","Removing IR Studio"):T("正在安装 IR Studio","Installing IR Studio");
                Step(text,0);
                await Task.Run(()=>engine.Apply(plan,remove,ct,i=>Dispatcher.Invoke(()=>Step(text,i))));
                // Never carry an acceptance across a failed install or rollback.
                if(!remove){
                    try {
                        string record=IR.Distribution.WindowsComponentTerms.Receipt(plan.Data,plan.Home);
                        IR.Distribution.WindowsComponentTerms.Remember(record,true);
                    } catch(Exception) { /* A missing receipt forces a new decision on first launch. */ }
                }
#if !QA
                if(!remove){
                    try {
                        registered=false;
                        if(integrate){
                            IR.Components.FileIntegration.Register(plan.Home,replace:previousIR);
                            registered=IR.Components.FileIntegration.Registered(plan.Home);
                        }else IR.Components.FileIntegration.Remove(plan.Home);
                    }catch{MessageBox.Show(this,T("安装已完成，但注册入口有冲突或不可写。请在新版的“状态与关于”重新检测。","Installed, but file registration conflicted or was blocked. Rescan in About."));}
                    Step(T("检查音视频工具","Checking media tools"),100);
                    var folder=await Task.Run(()=>IR.Components.MediaTools.Find(plan.Home,true));
                    if(folder==null && MessageBox.Show(this,T("未检测到兼容的 FFmpeg 和 FFprobe。现在下载约 119 MB 并自动配置？选择否可稍后在设置中安装。","No compatible FFmpeg and FFprobe. Download and configure now (119 MB)? Choose No to install later."),Title,MessageBoxButton.YesNo,MessageBoxImage.Question)==MessageBoxResult.Yes){
                        try {
                            await Task.Run(()=>IR.Components.MediaTools.Install(ct,pct=>Dispatcher.Invoke(()=>Step(T("下载媒体组件","Downloading media tools"),pct))));
                        }catch{MessageBox.Show(this,T("本体已安装。媒体工具可稍后在设置中重试。","IR installed. Retry the media tools later in Settings."));}
                    }
                }
#else
                // Exercise the success page without touching the real Windows association store.
                registered=!remove&&integrate;
#endif
                Done(remove);
                if(engine.LinkWarning)Label(T("快捷方式未能更新，请从安装目录打开 IR。","Shortcut unavailable. Open IR in its folder."),311,12,24,color:muted);
            }
            catch(Exception ex){
                if(runtime&&cancel?.IsCancellationRequested!=true){
                    env=Checks.Inspect();
                    var message=ex.Message=="reboot"?T("请先重启 Windows，再运行安装程序。","Restart Windows, then run setup again."):
                        ex is InvalidDataException?T("文件版本或签名不匹配，未运行。请使用对应的微软离线文件，或更新 IR 安装包。","Version or signature mismatch. Nothing ran. Use the matching Microsoft offline file or a newer IR installer."):
                        ex is System.ComponentModel.Win32Exception?T("系统未允许安装，请重试或使用离线文件。","Windows did not allow the installation. Retry or use an offline file."):
                        T("未能下载或安装组件。请检查网络并重试，或使用离线文件。","Could not download or install the component. Check the connection and retry, or use an offline file.");
                    EnvironmentPage(message);
                } else Failure(cancel?.IsCancellationRequested==true&&ex.Message!="rollback"?new OperationCanceledException():ex);
            }
            finally{working=false;cancel?.Dispose();cancel=null;}
        }
    }
}
