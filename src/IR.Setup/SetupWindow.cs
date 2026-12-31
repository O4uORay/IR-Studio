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
using IR.Distribution;

namespace IR.Setup
{
    // Keep machine detection behind a read-only boundary. The offline WPF
    // probes supply a fixed environment without querying installed programs.
    internal class SetupEnvironment
    {
        internal virtual Checks Inspect()=>Checks.Inspect();
        internal virtual bool Registered(string home)=>IR.Components.FileIntegration.Registered(home);
        internal virtual string Previous(string home)=>IR.Components.FileIntegration.Previous(home);
    }
    internal sealed partial class SetupWindow:Window
    {
        readonly SetupEnvironment machine;
        readonly SetupFlow flow;
        readonly Plan plan;
        readonly Distribution shell;
        readonly Canvas page,nav;
        readonly bool maintenance;
        readonly Brush ink=ColorOf("#1B203D"),muted=ColorOf("#39436A"),good=ColorOf("#22645C");
        bool working,pinned,customData,customCache;
        string language;
        // Fresh installs only register on request. A repair keeps the previous choice.
        bool integrate,registered;
        Checks env;
        string view;
        CancellationTokenSource cancel;
        static SolidColorBrush ColorOf(string color)=>(SolidColorBrush)new BrushConverter().ConvertFromString(color);
        string T(string key)=>SetupText.Get(key,language);
        void SetLanguage(string code){
            language=SetupText.Resolve(code);
            plan.Language=language;
            plan.English=language=="en";
            Language=XmlLanguage.GetLanguage(language=="zh"?"zh-CN":language);
            FontFamily=new FontFamily(ComponentAgreement.Family(language));
            Title=T("title");
        }
        string DefaultHome=>Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),"Programs","IR Studio");
        static string DefaultSub(string folder,string name)=>(folder??"").Trim().TrimEnd('\\','/')+"\\"+name;
        public SetupWindow(Distribution shell,string home,bool en,bool manager)
            :this(shell,home,en?"en":"zh",manager){}
        public SetupWindow(Distribution shell,string home,string code,bool manager,SetupEnvironment environment=null){
            machine=environment??new SetupEnvironment();
            this.shell=shell;maintenance=manager;
            WindowStyle=WindowStyle.None;
            ResizeMode=ResizeMode.NoResize;
            AllowsTransparency=true;
            Background=Brushes.Transparent;
            WindowStartupLocation=WindowStartupLocation.CenterScreen;
            var area=SystemParameters.WorkArea;
            var scale=Math.Min(1,Math.Min(area.Width/780d,area.Height/500d));
            Width=780*scale;Height=500*scale;
            Foreground=ink;
            TextOptions.SetTextFormattingMode(this,TextFormattingMode.Display);
            using(var input=Files.Resource("IR.Card")) Content=XamlReader.Load(input);
            var root=(FrameworkElement)Content;
            page=(Canvas)root.FindName("Page");
            nav=(Canvas)root.FindName("Nav");
            flow=new SetupFlow(this,root);
            plan=new Plan{Home=string.IsNullOrEmpty(home)?DefaultHome:home};
            SetLanguage(code);
            SetPaths(plan.Home);
            integrate=machine.Registered(plan.Home);
            env=machine.Inspect();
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
                if(back)Btn(T("back"),Home,24,15,86,32,false,nav);
                else {
                    var picker=Btn(ComponentAgreement.LanguageLabel(language),()=>{},28,17,110,32,false,nav);
                    picker.FontSize=13;picker.Background=ColorOf("#6BFFFFFF");
                    System.Windows.Automation.AutomationProperties.SetAutomationId(picker,"SetupLanguage");
                    ComponentAgreement.BindLanguageMenu(picker,()=>language,code=>{
                        if(code==language)return;
                        SetLanguage(code);
                        if(maintenance)Removal();else Home();
                    });
                }
            }
            var minimize=Btn("–",()=>WindowState=WindowState.Minimized,638,15,36,34,false,nav);
            minimize.FontSize=20;minimize.ToolTip=T("minimize");
            var close=Btn("×",Close,672,15,36,34,false,nav);close.FontSize=21;
            close.ToolTip=name=="progress"?T("cancel"):T("close");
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
            browse.IsEnabled=!locked;browse.ToolTip=T("browse");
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
            var b=Put(new CheckBox{Content=label,IsChecked=value,FontSize=language=="ja"?13:14},x,258,width,26);
            b.Click+=(s,e)=>save(b.IsChecked==true);
        }
        private string previousIR;
        void IntegrationChoice(int x,int y,int width,bool compact=false){
            previousIR=machine.Previous(plan.Home);
            var label=compact?T("registerCompact"):
                T("register");
            if(previousIR!=null)label=compact?T("replaceCompact"):
                T("replace");
            var option=Put(new CheckBox{Content=label,IsChecked=integrate,FontSize=compact?12:14,
                ToolTip=T("integrationHint")},x,y,width,30);
            if(previousIR!=null)option.ToolTip=T("previous")+previousIR;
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
            Label(T("subtitle")+"   ·   "+Build.Version,133,12,21,color:muted);
            int locationY=prior?156:165;
            Field(T("location"),plan.Home,locationY,SetPaths,prior,true);
            Btn(T("options"),Options,448,locationY-7,151,32).FontSize=13;
            if(prior)Label(T("upgradeHint"),234,12,22,140,462,false,TextAlignment.Left,good);
            Tick(T("desktop"),plan.Desktop,136,266,b=>plan.Desktop=b);
            Tick(T("startMenu"),plan.Menu,410,202,b=>plan.Menu=b);
            IntegrationChoice(136,285,472);
            Label(T("defaultHint"),315,12,22,160,459,false,TextAlignment.Left,muted);
            string result=env.Ready?T("ready"):
                env.Supported?T("missing"):T("compatibility");
            var status=Btn("●  "+result+"   ·   "+env.Arch+"    ›",()=>EnvironmentPage(),178,340,372,28);
            status.FontSize=13;status.Foreground=env.Ready?good:ColorOf("#8F4128");
            Btn(prior?T("repair"):T("install"),()=>Start(false),260,376,208,46,true);
            if(prior)Btn(T("uninstall"),Removal,475,381,158);
        }
        void Options(){
            Begin("options",true);
            Label(T("optionsTitle"),47,22,40,bold:true);
            Receipt old=null;try{old=Installer.Inspect(plan.Home);}catch{}
            if(old!=null){plan.Data=old.Data;plan.Cache=old.Cache;}
            Field(T("data"),plan.Data,109,x=>{plan.Data=x;customData=true;},old!=null);
            Field(T("cache"),plan.Cache,208,x=>{plan.Cache=x;customCache=true;},old!=null);
            Label(old==null?T("emptyFolders"):
                T("keepExisting"),303,13,41,color:muted);
            IntegrationChoice(102,353,260,true);
            if(old==null)Btn(T("reset"),()=>{customData=customCache=false;SetPaths(plan.Home);Options();},450,357,135);
            Btn(T("done"),Home,368,352,84,40,true);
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
            Label(T("checkTitle"),30,22,40,bold:true);
            Row(80,T("windows"),env.Arch+"  ·  "+env.Build+(env.Supported?"  ✓":"  !"),env.Supported);
            string need=T("needsUpdate");
            Row(124,T("webView"),env.NeedsWeb?need:env.Web+"  ✓",!env.NeedsWeb);
            Row(168,T("cpp"),env.NeedsCpp?need:env.Cpp+"  ✓",!env.NeedsCpp);
            Row(212,T("runtime"),T("included"));
            if(!env.Supported){
                Label(T("unsupported"),277,15,75);
                Btn(T("return"),Home,265,356,198,44,true);
                return;
            }
            if(env.Ready){
                Label(T("useExisting"),272,13,47,color:muted);
                string present=T("detected"),more=T("website");
                Btn(env.Video?T("mediaFound"):T("mediaOptional"),()=>Visit("https://ffmpeg.org/download.html"),106,312,253,32).FontSize=12;
                Btn("ADB  ·  "+(env.Phone?present:more),()=>Visit("https://developer.android.com/tools/releases/platform-tools"),370,312,247,32);
                Btn(T("done"),Home,265,363,198,44,true);
                return;
            }
            var next=env.NeedsWeb?Prerequisite.Web:Prerequisite.Cpp;
            var note=error??T("prerequisites");
            Label(note,261,13,57,91,546,false,TextAlignment.Center,error==null?muted:ColorOf("#843452"));
            var file=Btn(T("offline"),()=>BrowseOffline(next),105,310,220,34);
            file.ToolTip=next.Offline;
            Btn(T("getOffline"),()=>Visit(next==Prerequisite.Web?
                "https://go.microsoft.com/fwlink/p/?LinkId=2124701":Prerequisite.Cpp.Url),326,310,178,34);
            Btn(T("recheck"),()=>{env=machine.Inspect();EnvironmentPage();},504,310,111,34);
            Btn(error==null?T("downloadInstall"):T("retryInstall"),()=>Start(false,true),251,359,226,46,true);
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
            abort=Btn(T("cancel"),()=>cancel?.Cancel(),304,361,120,36);
        }
        void Step(string label,int value){
            phase.Text=label;
            bar.Width=Math.Max(0,Math.Min(100,value))*2.8;
            percent.Text=value>=0?value+"%":"";
        }
        bool TryLaunch(){
            try{
                Process.Start(new ProcessStartInfo(Path.Combine(plan.Home,"IR.exe")){WorkingDirectory=plan.Home,UseShellExecute=false});
                return true;
            }catch{
                MessageBox.Show(this,T("launchFailed"),Title);
                return false;
            }
        }
        async Task<bool> DownloadMedia(CancellationToken ct,string archive){
            // engine.Apply has already committed the application. This optional
            // job may finish after the user has opened the installed copy.
            bool launched=false;
            var detail=Label("",335,12,28,color:muted);
            abort.Content=T("pause");
            Canvas.SetLeft(abort,412);
            var launch=Btn(T("openNow"),()=>{
                if(launched||!TryLaunch())return;
                launched=true;
                WindowState=WindowState.Minimized;
            },206,361,198,36);
            if(archive!=null){
                launch.Visibility=Visibility.Collapsed;
                Canvas.SetLeft(abort,304);
                Step(T("verifyOffline"),0);
            }else Step(T("connecting"),0);
            var reporter=new Progress<int>(pct=>{
                if(!page.Children.Contains(detail)||!working)return;
                var state=IR.Components.MediaTools.Progress;
                bool checking=state.phase=="checking"||state.phase=="completed";
                abort.IsEnabled=!checking;
                var text=checking?T("verifying"):
                    state.parallel?T("parallel"):T("downloading");
                Step(text,pct);
                var amount=(state.bytes/1048576d).ToString("0.0")+(state.total>0?" / "+(state.total/1048576d).ToString("0.0"):"")+" MiB";
                var eta=state.secondsLeft;
                var rate=state.speed<1048576?(state.speed/1024d).ToString("0")+" KiB/s":(state.speed/1048576d).ToString("0.0")+" MiB/s";
                detail.Text=checking?amount:amount+"    "+rate+(eta.HasValue?"    "+T("remaining")+TimeSpan.FromSeconds(Math.Min(eta.Value,86400)).ToString(@"hh\:mm\:ss"):"");
            });
            try {
                await Task.Run(()=>IR.Components.MediaTools.Install(ct,((IProgress<int>)reporter).Report,archive));
            }catch(Exception error) {
                var msg=ct.IsCancellationRequested?T("paused"):
                    error is InvalidDataException?T("verificationFailed"):
                    T("downloadFailed");
                // Do not interrupt an already launched application.
                if(!launched)MessageBox.Show(this,T("installed")+msg,Title);
            }finally{
                page.Children.Remove(launch);
                page.Children.Remove(detail);
            }
            return launched;
        }
        void Done(bool remove,bool linkWarning=false){
            Begin("done");
            Mark(74,90);
            Label(remove?T("removed"):T("complete"),183,24,46,bold:true);
            Label(remove?T("kept"):linkWarning?T("shortcutIssue"):T("appReady"),228,15,42);
            var folder=Label(remove?plan.Data:plan.Home,270,13,31,color:muted);
            folder.TextTrimming=TextTrimming.CharacterEllipsis;folder.TextWrapping=TextWrapping.NoWrap;folder.ToolTip=folder.Text;
            if(remove)Btn(T("done"),Close,265,344,198,46,true);
            else{
                Btn(T("launch"),()=>{if(TryLaunch())Close();},253,339,222,46,true);
                if(registered){
                    Btn(T("manageDefaults"),()=>{
                        try {IR.Components.FileIntegration.Defaults();}
                        catch {MessageBox.Show(this,T("openDefaults"));}
                    },245,302,238,32).FontSize=14;
                }
                Btn(T("later"),Close,310,391,108,34);
            }
        }
        void Failure(Exception error) {
            Begin("failure",!maintenance);
            bool stopped=error is OperationCanceledException;
            Mark(72,78);
            Label(stopped?T("canceled"):T("failure"),175,23,42,bold:true);
            string reason;
            switch(error.Message){
                case "unsafeCleanup":case "cleanupBusy":case "partialCleanup":reason=T(error.Message);break;
                case "running":reason=T("running");break;
                case "link":reason=T("link");break;
                case "desktop":reason=T("invalidDesktop");break;
                case "occupied":reason=T("occupied");break;
                case "overlap":reason=T("overlap");break;
                case "registered":reason=T("registered");break;
                case "modified":reason=T("modified");break;
                case "existing":reason=T("existing");break;
                case "owner":reason=T("owner");break;
                case "space":reason=T("space");break;
                case "rollback":reason=T("rollback");break;
                case "payload":reason=T("payload");break;
                default:reason=T("fileError");break;
            }
            Label(stopped?T("rolledBack"):reason,237,15,93,111,506);
            Btn(maintenance?T("close"):T("review"),()=>{if(maintenance)Close();else Home();},250,348,228,46,true);
        }
        void Start(bool remove,bool allowDownload=false,string offline=null){
            if(working)return;
            if(remove){RunInstall(true,false,null);return;}
            env=machine.Inspect();
            if(!env.Supported||!env.Ready&&!allowDownload){EnvironmentPage();return;}
            Begin("agreement",true);
            var reviewed=env;
            IR.Distribution.ComponentAgreement pane=null;
            pane=new IR.Distribution.ComponentAgreement(language,true,env.NeedsWeb,env.NeedsCpp,()=>{
                if(working||view!="agreement"||!page.Children.Contains(pane))return;
                RunInstall(false,allowDownload,offline,reviewed);
            },Close);
            pane.LanguageChanged+=code=>{
                SetLanguage(code);
                Begin("agreement",true);
                Put(pane,55,54,618,368);
            };
            Put(pane,55,54,618,368);
        }
        async void RunInstall(bool remove,bool allowDownload,string offline,Checks reviewed=null,RemovalReview.Consent erase=null){
            if(working)return;
            bool runtime=false;
            try{
                env=machine.Inspect();
                if(!remove && (reviewed==null || !env.Supported || (!env.Ready && !allowDownload)
                    || (env.NeedsWeb && !reviewed.NeedsWeb) || (env.NeedsCpp && !reviewed.NeedsCpp))){
                    EnvironmentPage();return;
                }
                var engine=new Installer(shell);
                working=true;
                cancel=new CancellationTokenSource();
                var ct=cancel.Token;
                ProgressPage();
                Step(T("checking"),-1);
                await Task.Run(()=>engine.Validate(plan,remove));
                if(!remove&&!env.Ready){
                    runtime=true;
                    foreach(var component in new[]{Prerequisite.Web,Prerequisite.Cpp}){
                        if(component==Prerequisite.Web?!env.NeedsWeb:!env.NeedsCpp)continue;
                        ct.ThrowIfCancellationRequested();
                        string label=string.Format(T("fetch"),component.Name);
                        Step(label,-1);
                        int prior=-1;
                        await Task.Run(()=>component.Install(offline,ct,(n,total)=>{
                            int value=total<=0?-1:(int)(n*100/total);
                            if(n<0||prior!=value)Dispatcher.Invoke(()=>{
                                abort.IsEnabled=n>=0;
                                Step(n<0?string.Format(T("installing"),component.Name):label,value);
                                prior=value;
                            });
                        }));
                        env=machine.Inspect();
                        if(offline!=null&&!env.Ready){EnvironmentPage();return;}
                    }
                    if(!env.Ready)throw new InvalidOperationException();
                    runtime=false;
                }
                abort.IsEnabled=true;
                string text=remove?T("removing"):T("installingApp");
                Step(text,0);
                Action<int> report=i=>Dispatcher.Invoke(()=>Step(text,i));
                if(erase!=null){
                    await Task.Run(()=>erase.Run(engine,plan,ct,report,()=>Dispatcher.Invoke(()=>abort.IsEnabled=false)));
                    Cleaned();
                    return;
                }
                await Task.Run(()=>engine.Apply(plan,remove,ct,report));
                if(remove)RemovalReview.PruneEmptyProgramFolders(plan.Home);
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
                    }catch{MessageBox.Show(this,T("registrationIssue"));}
                    Step(T("checkTools"),100);
                    var folder=await Task.Run(()=>IR.Components.MediaTools.Find(plan.Home,true));
                    if(folder==null&&!ct.IsCancellationRequested){
                        var candidate=Path.Combine(AppDomain.CurrentDomain.BaseDirectory,IR.Components.MediaTools.ArchiveName);
                        bool local=File.Exists(candidate);
                        var question=local
                            ? T("verifyLocal")
                            : T("askDownload");
                        if(MessageBox.Show(this,question,Title,MessageBoxButton.YesNo)==MessageBoxResult.Yes&&
                            await DownloadMedia(ct,local?candidate:null)){
                            working=false;
                            Close();
                            return;
                        }
                    }
                }
#else
                // Exercise the success page without touching the real Windows association store.
                registered=!remove&&integrate;
#endif
                Done(remove,engine.LinkWarning);
            }
            catch(Exception ex){
                if(erase!=null && ex.Message=="partialCleanup"){
                    Begin("failure");
                    Label(T("partialCleanup"),75,17,77,64,600,true);
                    Put(new TextBox{Text=string.Join(Environment.NewLine,erase.Paths.Where(Directory.Exists)),
                        IsReadOnly=true,TextWrapping=TextWrapping.Wrap,VerticalScrollBarVisibility=ScrollBarVisibility.Auto},72,155,584,160);
                    Btn(T("close"),Close,250,348,228,46,true);
                    return;
                }
                if(runtime&&cancel?.IsCancellationRequested!=true){
                    env=machine.Inspect();
                    var message=ex.Message=="reboot"?T("reboot"):
                        ex is InvalidDataException?T("unsigned"):
                        ex is System.ComponentModel.Win32Exception?T("permission"):
                        T("prerequisiteFailure");
                    EnvironmentPage(message);
                } else Failure(cancel?.IsCancellationRequested==true&&ex.Message!="rollback"?new OperationCanceledException():ex);
            }
            finally{working=false;cancel?.Dispose();cancel=null;}
        }
    }
}
