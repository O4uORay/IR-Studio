#if QA
using System;
using System.IO;
using System.Linq;
using System.Reflection;
using System.Text;
using System.Threading;
using System.Runtime.InteropServices;
using System.Windows;
using System.Windows.Automation;
using System.Windows.Controls;
using System.Windows.Controls.Primitives;
using System.Windows.Media;
using System.Windows.Media.Imaging;
using System.Windows.Threading;
using IR.Distribution;

namespace IR.Setup
{
    // Use as the alternative TestSource. This probe refuses the default desktop,
    // creates a fresh profile under TEMP and never invokes a prerequisite installer.
    internal static class Test
    {
        sealed class Shell:Distribution
        {
            internal override string Desktop=>null;
            internal override string Menu=>null;
            internal override string Registered()=>null;
            internal override void Register(Receipt receipt){}
        }

        sealed class EnvironmentProbe:SetupEnvironment
        {
            public bool Missing;
            internal override bool Registered(string home)=>false;
            internal override string Previous(string home)=>null;
            internal override Checks Inspect()=>new Checks {
                Build=22631, Machine=0x8664, Web=Missing?null:new Version(143,0), Cpp=Missing?null:new Version(14,45)
            };
        }

        [DllImport("user32.dll")]static extern IntPtr GetThreadDesktop(uint threadId);
        [DllImport("kernel32.dll")]static extern uint GetCurrentThreadId();
        [DllImport("user32.dll",CharSet=CharSet.Unicode)]
        static extern bool GetUserObjectInformation(IntPtr handle,int info,StringBuilder text,int length,out int needed);

        static void Check(bool ok,string why){if(!ok)throw new InvalidDataException(why);}
        static void Press(Button button)=>button.RaiseEvent(new RoutedEventArgs(ButtonBase.ClickEvent));
        static void Choose(Button button,string code)
        {
            Press(button);
            Check(button.ContextMenu.IsOpen,"Language menu");
            var entry=button.ContextMenu.Items.OfType<MenuItem>().Single(x=>Equals(x.Tag,code));
            entry.RaiseEvent(new RoutedEventArgs(MenuItem.ClickEvent));
            button.ContextMenu.IsOpen=false;
        }

        static void Catalog()
        {
            var rows=(Dictionary<string,string[]>)typeof(SetupText)
                .GetField("Entries",BindingFlags.Static|BindingFlags.NonPublic).GetValue(null);
            foreach(var row in rows)
            {
                Check(row.Value.Length==4,"Setup language count");
                foreach(var tag in SetupText.Tags){
                    var text=SetupText.Get(row.Key,tag);
                    Check(!string.IsNullOrWhiteSpace(text)&&!text.Contains("\uFFFD"),row.Key);
                    Check(text.Contains("{0}")==row.Value[0].Contains("{0}"),"Placeholder "+row.Key);
                    _=string.Format(text,"WebView2");
                }
            }
            foreach(var tag in SetupText.Tags)
            {
                string body=ComponentAgreementText.Body(tag);
                Check(body.Contains("Microsoft.Windows.SDK.NET.dll")&&body.Contains("WinRT.Runtime.dll")
                    &&body.Contains("2(a)")&&body.Split(new[]{"https://"},StringSplitOptions.None).Length==4,
                    "Incomplete agreement "+tag);
                foreach(var key in new[]{"title","scope","choice","installRuntime","decline","install","continue","license","runtime"}){
                    var text=ComponentAgreementText.Text(key,tag);
                    Check(!string.IsNullOrWhiteSpace(text)&&!text.Contains("\uFFFD")&&text.Contains("{0}")== (key=="runtime"),key);
                }
            }
            foreach(var p in new[]{("zh-CN","zh"),("zh-SG","zh"),("zh-Hant","zh-Hant"),("zh-HK","zh-Hant"),
                ("zh-TW","zh-Hant"),("zh-MO","zh-Hant"),("ja-JP","ja"),("en-US","en"),("fr-CA","en")})
                Check(SetupText.Resolve(p.Item1)==p.Item2,p.Item1);
            foreach(var path in new[]{@"Data\ri.db",@"Cache\IR.exe",@"PreviewData\IR.exe",@"Licenses\notes.db",
                @"Help\USER-GUIDE.en.md\ri.db","ui-language.txt",@"..\IR.exe","IR.exe:Data","IR.exe."})
                Check(!Installer.ProgramFile(path),"Illegal package file "+path);
            Console.WriteLine("PASS catalog "+rows.Count+" x4, agreement 9 x4, runtime parameter, culture and package path guards");
        }

        static void Snapshot(SetupWindow card,string output,string name)
        {
            var surface=(FrameworkElement)card.Content;
            surface.UpdateLayout();
            var size=new Size(780,500);
            surface.Measure(size);surface.Arrange(new Rect(size));surface.UpdateLayout();
            var rendered=new RenderTargetBitmap(780,500,96,96,PixelFormats.Pbgra32);
            rendered.Render(surface);
            var png=new PngBitmapEncoder();
            png.Frames.Add(BitmapFrame.Create(rendered));
            using(var stream=File.Create(Path.Combine(output,name+".png")))png.Save(stream);
            void CheckText(DependencyObject node)
            {
                if(node is FrameworkElement el && !el.IsVisible)return;
                if(node is TextBlock t && !string.IsNullOrWhiteSpace(t.Text)){
                    Check(!t.Text.Contains("\uFFFD"),name+" malformed "+t.Text);
                    if(t.TextTrimming==TextTrimming.None){
                        var tmp=new TextBlock{Text=t.Text,FontSize=t.FontSize,FontFamily=t.FontFamily,FontWeight=t.FontWeight,
                            TextWrapping=t.TextWrapping,Language=t.Language,Padding=t.Padding};
                        TextOptions.SetTextFormattingMode(tmp,TextOptions.GetTextFormattingMode(t));
                        tmp.Measure(new Size(t.TextWrapping==TextWrapping.NoWrap?double.PositiveInfinity:t.ActualWidth,double.PositiveInfinity));
                        Check(tmp.DesiredSize.Height<=t.ActualHeight+1 && tmp.DesiredSize.Width<=t.ActualWidth+1,
                              name+" clipped "+t.Text+" "+tmp.DesiredSize+" vs "+t.RenderSize);
                        var clip=LayoutInformation.GetLayoutClip(t);
                        if(clip!=null)Check(clip.Bounds.Width+1>=tmp.DesiredSize.Width && clip.Bounds.Height+1>=tmp.DesiredSize.Height,
                            name+" clip geometry "+t.Text);
                    }
                }
                for(int i=0;i<VisualTreeHelper.GetChildrenCount(node);i++)CheckText(VisualTreeHelper.GetChild(node,i));
            }
            CheckText(surface);
            Console.WriteLine("PASS "+name+" rendered, no clipped text");
        }

        static void VerifyLanguage(string tag,string root,string output)
        {
            var shell=new Shell();
            var probe=new EnvironmentProbe();
            var target=Path.Combine(root,tag);
            var card=new SetupWindow(shell,target,"en",false,probe){ShowActivated=false,ShowInTaskbar=false};
            card.Show();
            var content=(FrameworkElement)card.Content;
            var page=(Canvas)content.FindName("Page");
            var nav=(Canvas)content.FindName("Nav");
            Button Action(string key)=>page.Children.OfType<Button>().Single(b=>Equals(b.Content,SetupText.Get(key,tag)));
            void Shot(string name)=>Snapshot(card,output,name+"-"+tag);
            void Call(string name,params object[] args)=>
                typeof(SetupWindow).GetMethod(name,BindingFlags.NonPublic|BindingFlags.Instance).Invoke(card,args);
            Choose(nav.Children.OfType<Button>().Single(b=>AutomationProperties.GetAutomationId(b)=="SetupLanguage"),tag);
            Check(card.Title==SetupText.Get("title",tag),"title after language switch");
            Check(!page.Children.OfType<TextBlock>().Any(t=>t.Text==SetupText.Get("upgradeHint",tag)),"No upgrade message for a new profile");
            Shot("home");
            Press(Action("options"));
            Shot("options");
            Press(Action("done"));
            probe.Missing=true;
            Press(Action("install"));
            Shot("components");
            Press(Action("downloadInstall"));
            var terms=page.Children.OfType<ComponentAgreement>().Single();
            Check(!terms.Continue.IsEnabled && terms.LanguageCode==tag,"consent gate");
            Check(terms.Conditions.Text.Contains("WebView2 + Visual C++"),"runtime note");
            Shot("agreement");
            terms.Agreement.IsChecked=true;
            Check(terms.Continue.IsEnabled,"consent on");
            Choose(terms.LanguageButton,tag=="ja"?"zh-Hant":"ja");
            Check(!terms.Continue.IsEnabled && terms.Agreement.IsChecked==false,"fresh consent after switch");
            Choose(terms.LanguageButton,tag);
            Check(terms.LanguageCode==tag&&!terms.Continue.IsEnabled,"return language");
            Check(!Directory.Exists(target),"No write before consent");
            Call("ProgressPage");
            Call("Step",SetupText.Get("parallel",tag),68);
            Shot("download");
            Call("Failure",new IOException("payload"));
            Shot("integrity");
            Call("Removal");
            Shot("remove");
            Call("Done",false,false);
            Shot("done");
            var plan=(Plan)typeof(SetupWindow).GetField("plan",BindingFlags.Instance|BindingFlags.NonPublic).GetValue(card);
            Check(plan.Language==tag,"selected profile language");
            card.Close();
            plan.Desktop=plan.Menu=false;
            var installer=new Installer(shell);
            installer.Apply(plan,false,CancellationToken.None,_=>{});
            var language=Path.Combine(plan.Data,"ui-language.txt");
            var db=Path.Combine(plan.Data,"ri.db");
            Check(File.ReadAllText(language)==tag,"fresh language seed");
            string digest=Files.Hash(db);
            var repair=new SetupWindow(shell,plan.Home,tag,false,probe){ShowActivated=false,ShowInTaskbar=false};
            repair.Show();
            try {
                var panel=(Canvas)((FrameworkElement)repair.Content).FindName("Page");
                Check(panel.Children.OfType<TextBlock>().Any(t=>t.Text==SetupText.Get("upgradeHint",tag)),
                      "Data retention is explicit on the upgrade screen");
                Check(panel.Children.OfType<Button>().Any(b=>Equals(b.Content,SetupText.Get("repair",tag))),"Repair action");
                Snapshot(repair,output,"upgrade-"+tag);
            } finally {repair.Close();}
            Check(Files.Hash(db)==digest,"Inspecting an existing installation preserved its database");
            plan.Language=tag=="en"?"ja":"en";
            installer.Apply(plan,false,CancellationToken.None,_=>{});
            Check(File.ReadAllText(language)==tag && Files.Hash(db)==digest,"existing data and language during repair");
            var manager=new SetupWindow(shell,plan.Home,tag,true,probe){ShowActivated=false,ShowInTaskbar=false};
            manager.Show();
            var removePanel=(Canvas)((FrameworkElement)manager.Content).FindName("Page");
            Check(removePanel.Children.OfType<CheckBox>().Single(c=>c.Name=="KeepData").IsChecked==true,"retain by default");
            Directory.CreateDirectory(Path.Combine(plan.Home,"Models","Cutout"));
            File.WriteAllText(Path.Combine(plan.Home,"kept.txt"),"unmanaged");
            Press(removePanel.Children.OfType<Button>().Single(b=>Equals(b.Content,SetupText.Get("confirmRemove",tag))));
            AwaitDone(manager,removePanel,tag);
            Check(!File.Exists(Path.Combine(plan.Home,"IR.exe"))&&!Directory.Exists(Path.Combine(plan.Home,"Models"))&&
                  File.Exists(Path.Combine(plan.Home,"kept.txt"))&&Directory.Exists(plan.Cache),"keep mode only prunes empty program folders");
            manager.Close();
            Check(File.ReadAllText(language)==tag && Files.Hash(db)==digest,"existing data and language after removal");
            Console.WriteLine("PASS "+tag+" initial seed, repair and remove preserve DB and language");
        }


        static void AwaitDone(SetupWindow card,Canvas page,string tag)
        {
            string text(string key)=>SetupText.Get(key,tag);
            var watch=System.Diagnostics.Stopwatch.StartNew();
            while(!page.Children.OfType<Button>().Any(x=>Equals(x.Content,text("done")))&&watch.ElapsedMilliseconds<9000){
                card.Dispatcher.Invoke(DispatcherPriority.ApplicationIdle,new Action(()=>{}));
                if(page.Children.OfType<Button>().Any(x=>Equals(x.Content,text("close"))))break;
                Thread.Sleep(12);
            }
            Check(page.Children.OfType<Button>().Any(x=>Equals(x.Content,text("done"))),
                "uninstall status: "+string.Join("|",page.Children.OfType<TextBlock>().Select(x=>x.Text)));
        }

        static void VerifyRemoval(string root,string output,string tag)
        {
            var shell=new Shell();
            var app=new Installer(shell);
            var probe=new EnvironmentProbe();
            var name=Path.Combine(root,"purge-"+tag);
            var home=Path.Combine(name,"IR Studio");
            var data=Path.Combine(name,"Archive");
            var cache=Path.Combine(name,"IR-Cache");
            var plan=new Plan{Home=home,Data=data,Cache=cache,Desktop=false,Menu=false,Language=tag};
            app.Apply(plan,false,CancellationToken.None,_=>{});
            var marker=Path.Combine(cache,".ir-cache");
            var owner="IR.MediaCache.V2:"+WindowsComponentTerms.Digest(data.ToUpperInvariant());
            File.WriteAllText(marker,owner);
            File.WriteAllText(Path.Combine(cache,"preview.tmp"),"test");
            File.WriteAllText(Path.Combine(data,"private-note.txt"),"notebook");
            var other=Path.Combine(name,"other.txt");
            File.WriteAllText(other,"neighbour");
            File.WriteAllText(Path.Combine(home,"note.txt"),"file inside confirmed root");
            Directory.CreateDirectory(Path.Combine(home,"Models","Cutout"));
            Directory.CreateDirectory(Path.Combine(home,"Licenses"));
            string text(string key)=>SetupText.Get(key,tag);
            var card=new SetupWindow(shell,home,tag,true,probe){ShowActivated=false,ShowInTaskbar=false};
            card.Show();
            var page=(Canvas)((FrameworkElement)card.Content).FindName("Page");
            Button Action(string key)=>page.Children.OfType<Button>().Single(b=>Equals(b.Content,text(key)));
            var keep=page.Children.OfType<CheckBox>().Single(x=>x.Name=="KeepData");
            Check(keep.IsChecked==true,"Default retains all data");
            keep.IsChecked=false;
            Snapshot(card,output,"choice-"+tag);
            Press(Action("reviewRemoval"));
            var list=(StackPanel)((ScrollViewer)page.Children.OfType<Border>().Single().Child).Content;
            var choices=list.Children.OfType<CheckBox>().ToArray();
            Check(choices.Length==2&&choices.All(c=>c.IsEnabled&&c.IsChecked==false),"External roots start unselected");
            Snapshot(card,output,"review-default-"+tag);
            var ack=page.Children.OfType<CheckBox>().Single(x=>x.Name=="ConfirmErase");
            var confirm=Action("eraseNow");
            Check(!confirm.IsEnabled,"Confirmation required");
            ack.IsChecked=true;
            choices[0].IsChecked=true;
            Check(!confirm.IsEnabled&&ack.IsChecked==false,"Scope change requires new consent");
            var eraseData=tag=="zh"||tag=="en";
            var eraseCache=tag=="zh"||tag=="ja";
            choices[0].IsChecked=eraseData;choices[1].IsChecked=eraseCache;
            Snapshot(card,output,"review-"+tag);
            Check(File.Exists(Path.Combine(data,"ri.db"))&&File.Exists(other),"No writes before confirmation");
            ack.IsChecked=true;
            Check(confirm.IsEnabled,"Explicit consent enables removal");
            Press(confirm);
            AwaitDone(card,page,tag);
            Snapshot(card,output,"cleaned-"+tag);
            Check(!Directory.Exists(home)&&Directory.Exists(data)!=eraseData&&Directory.Exists(cache)!=eraseCache&&
                File.ReadAllText(other)=="neighbour","Exact selected scope only "+tag+" "+string.Join("|",page.Children.OfType<TextBlock>().Select(x=>x.Text)));
            card.Close();
            Console.WriteLine("PASS clean root, outside data="+eraseData+" cache="+eraseCache+" neighbour intact "+tag);
        }

        [DllImport("winsqlite3.dll",EntryPoint="sqlite3_open16",CharSet=CharSet.Unicode,ExactSpelling=true,CallingConvention=CallingConvention.Cdecl)]
        static extern int OpenQa(string path,out IntPtr db);
        [DllImport("winsqlite3.dll",EntryPoint="sqlite3_exec",CallingConvention=CallingConvention.Cdecl)]
        static extern int ExecQa(IntPtr db,[MarshalAs(UnmanagedType.LPUTF8Str)]string query,IntPtr callback,IntPtr arg,IntPtr error);
        [DllImport("winsqlite3.dll",EntryPoint="sqlite3_close",CallingConvention=CallingConvention.Cdecl)]
        static extern int CloseQa(IntPtr db);
        static void VerifyGuards(string root)
        {
            var engine=new Installer(new Shell());
            var home=Path.Combine(root,"IR-default");
            var data=Path.Combine(home,"Data");
            var cache=Path.Combine(home,"Cache");
            var plan=new Plan{Home=home,Data=data,Cache=cache,Desktop=false,Menu=false};
            engine.Apply(plan,false,CancellationToken.None,_=>{});
            void TryRemove(RemovalReview.Consent choice,CancellationToken token){
                choice.Run(engine,plan,token,_=>{},()=>{});
            }
            var reviewed=new RemovalReview(home);
            var all=new RemovalReview.Consent(reviewed,new RemovalReview.Location[0]);
            Check(reviewed.External.Count==0,"No external roots");
            var locked=Path.Combine(cache,"busy.dat");
            using(var held=File.Create(locked)){
                try{TryRemove(all,CancellationToken.None);throw new Exception("Lock not detected");}
                catch(IOException e) when(e.Message=="cleanupBusy"){}
            }
            try{TryRemove(all,new CancellationToken(true));throw new Exception("Cancel ignored");}
            catch(OperationCanceledException){}
            Check(File.Exists(Path.Combine(home,"IR.exe"))&&File.Exists(Path.Combine(data,"ri.db")),"preflight untouched");
            var changedLedger=Path.Combine(home,".ir-setup.json");
            var priorLedger=File.ReadAllBytes(changedLedger);
            File.AppendAllText(changedLedger," ");
            try{TryRemove(all,CancellationToken.None);throw new Exception("review changed");}
            catch(IOException e) when(e.Message=="owner"){}
            using(var restore=File.Open(changedLedger,FileMode.Open,FileAccess.Write,FileShare.None)){
                restore.SetLength(priorLedger.Length);
            }
            Console.WriteLine("PASS changed receipt blocked");

            var nested=Directory.CreateDirectory(Path.Combine(home,"nested")).FullName;
            var foreign=Path.Combine(nested,".ir-setup.json");
            File.WriteAllText(foreign,"foreign");
            try{TryRemove(all,CancellationToken.None);throw new Exception("Another install included");}
            catch(IOException e) when(e.Message=="unsafeCleanup"){}
            File.Delete(foreign);
            File.SetAttributes(locked,FileAttributes.ReadOnly);
            TryRemove(all,CancellationToken.None);
            Check(!Directory.Exists(home),"Default path emptied with ReadOnly file");
            // A cache moved in Preferences is not the same as the setup cache.
            var moved=Directory.CreateDirectory(Path.Combine(root,"movecache","IR-Cache")).FullName;
            var external=Path.Combine(root,"other-data");
            plan.Data=external;
            plan.Cache=Path.Combine(root,"other-cache");
            engine.Apply(plan,false,CancellationToken.None,_=>{});
            var dbPath=Path.Combine(external,"ri.db");
            var conn=IntPtr.Zero;
            try{
                if(OpenQa(dbPath,out conn)!=0||ExecQa(conn,"CREATE TABLE settings(key TEXT,value TEXT); INSERT INTO settings VALUES('MediaCachePathV1','"+
                   moved.Replace("'","''")+"');",IntPtr.Zero,IntPtr.Zero,IntPtr.Zero)!=0)throw new IOException("seed moved cache");
            }finally{if(conn!=IntPtr.Zero)CloseQa(conn);}
            File.WriteAllText(Path.Combine(moved,".ir-cache"),"IR.MediaCache.V2:"+WindowsComponentTerms.Digest(external.ToUpperInvariant()));
            var record=new RemovalReview(home);
            Check(record.External.Count==3&&record.External[0].Verified&&!record.External[1].Verified&&
                record.External[2].Verified&&record.External[2].Folder==moved,"unowned cache protected and moved cache recognized");
            var consent=new RemovalReview.Consent(record,new[]{record.External[0]});
            var beforeOwner=File.ReadAllText(Path.Combine(external,".ir-studio-owner"));
            File.WriteAllText(Path.Combine(external,".ir-studio-owner"),"different install");
            try{TryRemove(consent,CancellationToken.None);throw new Exception("stale ownership accepted");}
            catch(IOException e) when(e.Message=="owner"){}
            Check(File.Exists(Path.Combine(home,"IR.exe"))&&File.Exists(Path.Combine(external,"ri.db")),"stale choice preserved");
            File.WriteAllText(Path.Combine(external,".ir-studio-owner"),beforeOwner);
            TryRemove(new RemovalReview.Consent(record,new[]{record.External[2]}),CancellationToken.None);
            Check(!Directory.Exists(home)&&File.Exists(dbPath)&&!Directory.Exists(moved)&&Directory.Exists(plan.Cache),
                "moved cache independently removed, data and unverified cache retained");
            Console.WriteLine("PASS full-default, read-only, locked, cancelled, nested install, stale owner, unowned cache, moved cache");
        }

        internal static int Run(string[] args)
        {
            try{
                var desktop=new StringBuilder(128);
                Check(GetUserObjectInformation(GetThreadDesktop(GetCurrentThreadId()),2,desktop,256,out int length)&&
                      desktop.ToString().StartsWith("IRSetupQA",StringComparison.Ordinal),"Private desktop required");
                var root=Path.Combine(Path.GetTempPath(),"IR-Setup-Languages-"+Guid.NewGuid().ToString("N"));
                string output=Path.Combine(root,"screens");
                Directory.CreateDirectory(output);
                Console.WriteLine("TEST_RUN_CREATED="+root);
                Catalog();
                var app=new Application{ShutdownMode=ShutdownMode.OnExplicitShutdown};
                SynchronizationContext.SetSynchronizationContext(new DispatcherSynchronizationContext(app.Dispatcher));
                foreach(var tag in SetupText.Tags)VerifyLanguage(tag,root,output);
                foreach(var tag in SetupText.Tags)VerifyRemoval(root,output,tag);
                VerifyGuards(root);
                app.Shutdown();
                Console.WriteLine("SETUP_LANGUAGES=PASS");
                return 0;
            }catch(Exception e){Console.Error.WriteLine(e);return 1;}
        }
    }
}
#endif
