using System;
using System.IO;
using System.Linq;
using System.Threading;
using System.Diagnostics;
using System.Runtime.InteropServices;
using IR.Setup;
using System.Collections.Generic;

internal class Test
{
    class Sandbox:Distribution {
        string root;
        public Sandbox(string path){root=path;}
        internal override string Desktop=>Path.Combine(root,"desktop");
        internal override string Menu=>Path.Combine(root,"menu");
        string registered;
        internal override string Registered()=>registered;
        internal override void Register(Receipt r){registered=r.Removed?null:r.Home;}
    }
    static int ExpectedNotices=>Installer.Items.Count(i=>Path.GetDirectoryName(i.Name)=="Licenses"&&i.Name.EndsWith(".txt"));
    static int checks;
    static void Check(bool ok,string msg){
        if(!ok)throw new Exception(msg);
        Console.WriteLine("PASS "+msg);
        checks++;
    }
    static void Reject(Action a,string msg){
        try{a();}catch(Exception e) when(e is IOException||e is InvalidDataException||e is OperationCanceledException||e is UnauthorizedAccessException){Check(true,msg);return;}
        throw new Exception("Unexpected pass: "+msg);
    }
    private static void TestLegacyUpgrade(string root)
    {
        var shell=new Sandbox(Path.Combine(root,"legacy-links"));
        var engine=new Installer(shell);
        var home=Path.Combine(root,"旧版 迁移 & (新)");
        var plan=new Plan{Home=home,Data=Path.Combine(home,"Data"),Cache=Path.Combine(home,"Cache"),English=true,Desktop=false,Menu=false};
        Action<int> tick=i=>{};
        var stop=CancellationToken.None;
        engine.Apply(plan,false,stop,tick);
        var ledger=Path.Combine(home,".ir-setup.json");
        var marker=Path.Combine(home,".ir-studio-install");
        var old=Installer.Inspect(home);
        void LegacyPath(string from,string to){
            File.Move(Path.Combine(home,from),Path.Combine(home,to));
            old.Hashes[to]=old.Hashes[from];
            old.Hashes.Remove(from);
        }
        foreach(var name in old.Hashes.Keys.Where(k=>Path.GetDirectoryName(k)=="Licenses").ToArray()){
            string leaf=Path.GetFileName(name);
            bool model=leaf.StartsWith("ORT-") || leaf.StartsWith("Tensors-") ||
                leaf=="U-2-Net-LICENSE.txt" || leaf=="SOURCES.txt" || leaf=="rembg-MIT.txt";
            LegacyPath(name,model?Path.Combine("Models","Cutout",leaf):leaf);
        }
        Directory.Delete(Path.Combine(home,"Licenses"),false);
        LegacyPath(Installer.Remove,Installer.LegacyRemove);
        File.SetAttributes(ledger,FileAttributes.Normal);
        File.SetAttributes(marker,FileAttributes.Normal);
        File.WriteAllText(ledger,Files.Json.Serialize(old));
        var before=Files.Hash(ledger);
        var custom=Path.Combine(home,"AUTHORS.txt");
        File.AppendAllText(custom,"my change");
        string original=Files.Hash(custom);
        var unrelated=Path.Combine(home,"笔记.txt");
        File.WriteAllText(unrelated,"preserve");
        var db=Files.Hash(Path.Combine(plan.Data,"ri.db"));
        var cts=new CancellationTokenSource();
        Reject(()=>engine.Apply(plan,false,cts.Token,i=>{if(i>=97)cts.Cancel();}),"cancel legacy layout transition");
        Check(File.Exists(Path.Combine(home,Installer.LegacyRemove))&&!File.Exists(Path.Combine(home,Installer.Remove))&&
            !Directory.Exists(Path.Combine(home,"Licenses"))&&Files.Hash(ledger)==before&&
            File.Exists(Path.Combine(home,"PRIVACY.txt"))&&Installer.RemovalName(Installer.Inspect(home))==Installer.LegacyRemove,
            "legacy rollback restores paths and ledger");
        File.WriteAllText(Path.Combine(home,Installer.Remove),"unknown");
        Reject(()=>engine.Apply(plan,false,stop,tick),"unregistered new uninstaller name blocked");
        Check(File.ReadAllText(Path.Combine(home,Installer.Remove))=="unknown","collision preserved");
        File.Move(Path.Combine(home,Installer.Remove),Path.Combine(home,"custom.bin"));
        engine.Apply(plan,false,stop,tick);
        Check(HiddenRecord(ledger)&&HiddenRecord(marker)&&File.Exists(Path.Combine(home,Installer.Remove))&&
            !File.Exists(Path.Combine(home,Installer.LegacyRemove))&&!File.Exists(Path.Combine(home,"PRIVACY.txt"))&&
            Directory.GetFiles(Path.Combine(home,"Models","Cutout"),"*.txt").Length==0,"legacy files retired and records hidden");
        Check(Files.Hash(custom)==original&&File.ReadAllText(unrelated)=="preserve"&&
            Directory.GetFiles(Path.Combine(home,"Licenses"),"*.txt").Length==ExpectedNotices,"legacy edits and unrelated files retained");
        engine.Apply(plan,true,stop,tick);
        Check(Files.Hash(custom)==original&&File.ReadAllText(unrelated)=="preserve"&&
            Files.Hash(Path.Combine(plan.Data,"ri.db"))==db&&!File.Exists(Path.Combine(home,Installer.Remove)),
            "post-upgrade uninstall only removes owned files");
    }
    private static bool HiddenRecord(string file)=>File.GetAttributes(file).HasFlag(FileAttributes.Hidden);
    internal static int Run(string[] args) {
      try {
        var probe=Checks.Inspect();
        Console.WriteLine($"OS {probe.Build} {probe.Arch} | WebView2 {probe.Web} | VC++ {probe.Cpp} | Video {probe.Video} ADB {probe.Phone}");
        Check(probe.Ready,"installed runtime versions");
        Check(!new Checks{Build=19040,Machine=0x8664}.Supported&&
            !new Checks{Build=22631,Machine=0xaa64}.Supported&&
            !new Checks{Build=22631,Machine=0x14c}.Supported,"unsupported platforms");
        Check(new Checks{Build=19045,Machine=0x8664,Web=new Version(114,0),Cpp=new Version(14,41)}.NeedsCpp&&
            new Checks{Build=22631,Machine=0x8664,Web=new Version(110,0)}.NeedsWeb,"outdated components");
        Check(!Prerequisite.Trusted(new Uri("http://www.microsoft.com/a"))&&!Prerequisite.Trusted(new Uri("https://download.microsoft.com.invalid/a")),"reject insecure redirects");
        var wd=Path.GetDirectoryName(typeof(Test).Assembly.Location);
        var test=Path.Combine(wd,"QA-"+Guid.NewGuid().ToString("N").Substring(0,8));
        Directory.CreateDirectory(test);
        var source=Directory.GetParent(wd).FullName;
        var v=Path.Combine(source,"vc-test.exe");var w=Path.Combine(source,"web-test.exe");
        if(File.Exists(v)&&File.Exists(w)){
            Prerequisite.Web.Validate(w,false);Prerequisite.Cpp.Validate(v,false);
            Check(true,"Microsoft download digest, product, Authenticode and publisher");
            if(args.Contains("test-download")){
                foreach(var part in new[]{Prerequisite.Web,Prerequisite.Cpp}){
                    var path=Path.Combine(test,part.Filename);
                    part.Fetch(path,CancellationToken.None,(current,total)=>{}).GetAwaiter().GetResult();
                    part.Validate(path,false);
                    Check(true,part.Name+" downloaded through setup transport and validated without launching");
                }
            }
            var offline=Path.Combine(source,Prerequisite.Web.Offline);
            if(File.Exists(offline)){
                Prerequisite.Web.Validate(offline,true);
                Prerequisite.Cpp.Validate(v,true);
                Check(true,"actual Microsoft x64 offline files accepted");
                Reject(()=>Prerequisite.Web.Validate(w,true),"online bootstrapper rejected as offline payload");
            }
            Reject(()=>Prerequisite.Web.Validate(v,true),"offline wrong component");
            Reject(()=>Prerequisite.Cpp.Validate(w,false),"wrong pin");
        }
        Check(Installer.HomeUnder(@"E:\tools")==@"E:\tools\IR Studio" &&
              Installer.HomeUnder(@"D:\")==@"D:\IR Studio" &&
              Installer.HomeUnder(@"D:\IR Studio")==@"D:\IR Studio","append app folder exactly once");
        var shell=new Sandbox(test);
        var engine=new Installer(shell);
        Action<int> tick=i=>{};
        var p=new Plan{Home=Path.Combine(test,"全新安装 IR"),Data=Path.Combine(test,"个人资料 01"),Cache=Path.Combine(test,"自选缓存 空格"),English=true};
        Check(Installer.DesktopRoot(shell.Desktop+"\\",shell.Desktop),"desktop selection recognized");
        Reject(()=>engine.Validate(new Plan{Home=shell.Desktop,Data=Path.Combine(shell.Desktop,"Data"),Cache=Path.Combine(shell.Desktop,"Cache")},false),"manual desktop root refused before writing");
        var cache=p.Cache; p.Cache=p.Data;
        Reject(()=>engine.Validate(p,false),"overlap");
        p.Cache=cache;
        var h=p.Home;
        p.Home=Path.Combine(test,"bad","NUL.txt");
        Reject(()=>engine.Validate(p,false),"reserved filename");
        p.Home=Path.Combine(test,"已有内容");
        Directory.CreateDirectory(p.Home);
        var keep=Path.Combine(p.Home,"私有文件.txt");
        File.WriteAllText(keep,"test");
        Reject(()=>engine.Validate(p,false),"occupied directory");
        Check(File.ReadAllText(keep)=="test","unknown files intact");p.Home=h;
        var stop=new CancellationTokenSource();
        Reject(()=>engine.Apply(p,false,stop.Token,i=>{if(i>4)stop.Cancel();}),"cancel mid-write");
        Check(Files.Empty(p.Home)&&Files.Empty(p.Data),"cancel rollback");
        int last=-1;
        engine.Apply(p,false,CancellationToken.None,i=>{if(i<last)throw new Exception("progress");last=i;});
        var exe=Path.Combine(h,"IR.exe");
        // Exercise registration in a disposable hive, never the user's default association.
        var fixture=@"Software\IRStudioQA-"+Guid.NewGuid().ToString("N");
        try{
            using(var isolated=Microsoft.Win32.Registry.CurrentUser.CreateSubKey(fixture)){
                IR.Components.FileIntegration.Register(h,isolated);
                var command=isolated.OpenSubKey(@"Software\Classes\IRStudioRay.Video\shell\open\command");
                Check((string)command.GetValue("")=="\""+exe+"\" --open \"%1\"","quoted Windows association in test namespace");
                command.Dispose();
                var formats=IR.Components.FileIntegration.Images.Concat(IR.Components.FileIntegration.Videos)
                    .Concat(IR.Components.FileIntegration.Audio).Concat(IR.Components.FileIntegration.Projects).ToArray();
                Check(formats.Length>=22&&formats.Distinct(StringComparer.OrdinalIgnoreCase).Count()==formats.Length,"distinct media and project extensions");
                foreach(string ext in formats){
                    var group=ext==".ircut"||ext==".irprism"?"Project":
                        IR.Components.FileIntegration.Images.Contains(ext)?"Image":IR.Components.FileIntegration.Videos.Contains(ext)?"Video":"Audio";
                    using(var key=isolated.OpenSubKey(@"Software\IRStudioRay\Capabilities\FileAssociations")){
                        Check((string)key.GetValue(ext)=="IRStudioRay."+group,"per-user candidate "+ext);
                    }
                    using(var key=isolated.OpenSubKey(@"Software\Classes\SystemFileAssociations\"+ext+@"\shell\IRStudioRay.open\command"))
                        Check((string)key.GetValue("")=="\""+exe+"\" --open \"%1\"","quoted file launch "+ext);
                    using(var key=isolated.OpenSubKey(@"Software\Classes\SystemFileAssociations\"+ext+@"\shell\IRStudioRay.edit\command"))
                        Check((string)key.GetValue("")=="\""+exe+"\" --edit \"%1\"","quoted edit launch "+ext);
                }
                Check(isolated.OpenSubKey(@"Software\Microsoft\Windows\CurrentVersion\Explorer\FileExts")==null,"does not assign UserChoice");
                var newHome=Directory.CreateDirectory(Path.Combine(test,"新 IR build")).FullName;
                var newExe=Path.Combine(newHome,"IR.exe");
                File.WriteAllText(newExe,"fixture only");
                const string cap=@"Software\IRStudioRay\Capabilities";
                const string launch=@"Software\Classes\IRStudioRay.Image\shell\open\command";
                const string choice=@"Software\Microsoft\Windows\CurrentVersion\Explorer\FileExts\.png\UserChoice";
                const string otherVerb=@"Software\Classes\SystemFileAssociations\.ircut\shell\IRStudioRay.edit";
                using(var user=isolated.CreateSubKey(choice))user.SetValue("ProgId","Unrelated.PhotoViewer");
                var previous=IR.Components.FileIntegration.Previous(newHome,isolated);
                Check(previous==exe,"old IR installation identified");
                Reject(()=>IR.Components.FileIntegration.Register(newHome,isolated),"different copy requires opt-in");
                Reject(()=>IR.Components.FileIntegration.Register(newHome,isolated,newExe),"stale offer cannot replace another copy");
                using(var key=isolated.OpenSubKey(otherVerb,true))key.SetValue("IRPath","foreign");
                Reject(()=>IR.Components.FileIntegration.Register(newHome,isolated,previous),"foreign extension ownership blocked");
                using(var key=isolated.OpenSubKey(otherVerb,true))key.SetValue("IRPath",exe);
                using(var key=isolated.OpenSubKey(launch,true)){
                    var originalCommand=(string)key.GetValue("");
                    Check(originalCommand.Contains(exe),"conflict did not partially update");
                    key.SetValue("","foreign");
                    Reject(()=>IR.Components.FileIntegration.Register(newHome,isolated,previous),"foreign command protected");
                    key.SetValue("",originalCommand);
                }
                IR.Components.FileIntegration.Register(newHome,isolated,previous);
                IR.Components.FileIntegration.Remove(h,isolated);
                using(var key=isolated.OpenSubKey(cap))Check((string)key.GetValue("IRPath")==newExe,"old uninstall preserves new association");
                using(var key=isolated.OpenSubKey(launch))Check((string)key.GetValue("")=="\""+newExe+"\" --open \"%1\"","default viewer moved to new path");
                foreach(var ext in formats)foreach(var verb in new[]{"open","edit"})
                    using(var key=isolated.OpenSubKey(@"Software\Classes\SystemFileAssociations\"+ext+@"\shell\IRStudioRay."+verb+@"\command"))
                        Check((string)key.GetValue("")=="\""+newExe+"\" --"+verb+" \"%1\"","transferred "+verb+" "+ext);
                using(var user=isolated.OpenSubKey(choice))Check((string)user.GetValue("ProgId")=="Unrelated.PhotoViewer","unrelated Windows default untouched");
                File.Delete(newExe);
                IR.Components.FileIntegration.Register(h,isolated,newExe);
                using(var key=isolated.OpenSubKey(cap))Check((string)key.GetValue("IRPath")==exe,"orphaned IR registration can also transfer");
                IR.Components.FileIntegration.Remove(h+"-other",isolated);
                using(var testKey=isolated.OpenSubKey(@"Software\Classes\IRStudioRay.Image"))
                    Check(testKey!=null,"another preview cannot remove this registration");
                IR.Components.FileIntegration.Remove(h,isolated);
                Check(formats.All(ext=>isolated.OpenSubKey(@"Software\Classes\SystemFileAssociations\"+ext+@"\shell\IRStudioRay.edit")==null),
                    "all editor entries removed from disposable hive");
                Check(isolated.OpenSubKey(@"Software\Classes\IRStudioRay.Video")==null,"unregister only application entries");
            }
        }finally{Microsoft.Win32.Registry.CurrentUser.DeleteSubKeyTree(fixture,false);}
        var db=Path.Combine(p.Data,"ri.db");
        var lang=Path.Combine(p.Data,"ui-language.txt");
        var link=Path.Combine(shell.Desktop,"IR Studio.lnk");
        Check(last==100&&File.Exists(exe)&&File.Exists(link)&&File.Exists(Path.Combine(shell.Menu,"IR Studio.lnk")),"install and both shortcuts");
        bool Hidden(string file)=>File.GetAttributes(file).HasFlag(FileAttributes.Hidden);
        Check(Hidden(Path.Combine(h,".ir-setup.json"))&&Hidden(Path.Combine(h,".ir-studio-install")),"both control files hidden");
        Check(Directory.GetFiles(h,"*.txt").Length==0&&Directory.GetFiles(Path.Combine(h,"Licenses"),"*.txt").Length==ExpectedNotices && ExpectedNotices>=17,"complete notice inventory");
        Check(new[]{"zh-CN","en"}.All(langCode=>new FileInfo(Path.Combine(h,"Help","USER-GUIDE."+langCode+".md")).Length>20000),"both complete user guides installed");
        Check(File.Exists(Path.Combine(h,"Uninstall.exe"))&&Installer.RemovalName(Installer.Inspect(h))=="Uninstall.exe","uninstall target");
        dynamic com=Activator.CreateInstance(Type.GetTypeFromProgID("WScript.Shell"));
        dynamic shortcut=com.CreateShortcut(link);
        Check(Files.Same((string)shortcut.TargetPath,exe)&&Files.Same((string)shortcut.WorkingDirectory,h),"shortcut verified");
        Marshal.FinalReleaseComObject(shortcut);Marshal.FinalReleaseComObject(com);
        Check(File.ReadAllText(lang)=="en"&&new FileInfo(db).Length>0,"English first-run seed");
        File.WriteAllText(lang,"zh");
        var custom=Path.Combine(p.Data,"个人画册.irbook");
        var unknown=Path.Combine(h,"my.png");var tmp=Path.Combine(p.Cache,"private.txt");
        foreach(var f in new[]{custom,unknown,tmp})File.WriteAllText(f,"untouched");
        var digest=Files.Hash(db);
        string state=Files.Hash(Path.Combine(h,".ir-setup.json"));
        var exeHash=Files.Hash(exe);
        stop=new CancellationTokenSource();
        Reject(()=>engine.Apply(p,false,stop.Token,i=>{if(i>=97)stop.Cancel();}),"cancel after upgrade and shortcut changes");
        Check(Files.Hash(exe)==exeHash&&Files.Hash(db)==digest&&Files.Hash(Path.Combine(h,".ir-setup.json"))==state,"late rollback");
        Check(!Directory.Exists(Path.Combine(h,"Runtime","Media")),"lightweight install omits media pair");
        if(args.Length>=2&&args[0]=="media"){
            var temp=Directory.CreateDirectory(Path.Combine(test,"tools")).FullName;
            IR.Components.MediaTools.Extract(args[1],temp);
            Check(IR.Components.MediaTools.Usable(temp),"verified offline component and encoders");
            File.WriteAllText(Path.Combine(temp,"ffprobe.exe"),"broken");
            Check(!IR.Components.MediaTools.Usable(temp),"reject damaged FFprobe");
        }
        p.Desktop=false;
        engine.Apply(p,false,CancellationToken.None,tick);
        Check(!File.Exists(link)&&File.ReadAllText(lang)=="zh"&&Files.Hash(db)==digest,"repair preserves language and db");
        var notice=Path.Combine(h,"Licenses","PRIVACY.txt");
        var original=File.ReadAllText(notice);
        File.AppendAllText(notice,"user change");
        Reject(()=>engine.Apply(p,false,CancellationToken.None,tick),"modified program file protected");
        Check(File.ReadAllText(notice).EndsWith("user change"),"file not overwritten");
        File.WriteAllText(notice,original);
        engine.Apply(p,true,CancellationToken.None,tick);
        Check(!File.Exists(exe)&&Files.Hash(db)==digest&&new[]{custom,unknown,tmp}.All(f=>File.ReadAllText(f)=="untouched"),"uninstall preserves data, cache and unknown files");
        engine.Apply(p,false,CancellationToken.None,tick);
        Check(Files.Hash(exe)==exeHash&&File.ReadAllText(lang)=="zh"&&Files.Hash(db)==digest,"reinstall");
        var eng=new Installer(new Sandbox(Path.Combine(test,"b")));
        var home=Path.Combine(test,"First Use");
        var b=new Plan{Home=home,Data=Path.Combine(home,"Data"),Cache=Path.Combine(home,"Cache"),English=false,Desktop=false,Menu=false};
        eng.Apply(b,false,CancellationToken.None,tick);
        Check(File.ReadAllText(Path.Combine(b.Data,"ui-language.txt"))=="zh","default subdirectories, Chinese, no shortcuts");
        var keepEnglish=Path.Combine(test,"English Preview");
        var en=new Plan{Home=keepEnglish,Data=Path.Combine(test,"English Data"),Cache=Path.Combine(test,"English Cache"),English=true,Desktop=false,Menu=false};
        new Installer(new Sandbox(Path.Combine(test,"c"))).Apply(en,false,CancellationToken.None,tick);
        Check(File.ReadAllText(Path.Combine(en.Data,"ui-language.txt"))=="en","fresh English independent path");
        if(args.Contains("card")){
            var app=new System.Windows.Application{ShutdownMode=System.Windows.ShutdownMode.OnExplicitShutdown};
            SynchronizationContext.SetSynchronizationContext(new System.Windows.Threading.DispatcherSynchronizationContext(app.Dispatcher));
            AppDomain.CurrentDomain.UnhandledException+=(s,e)=>{var x=e.ExceptionObject as Exception;Console.WriteLine("unhandled "+x?.GetType().Name+" "+x?.Message);};
            var target=Path.Combine(test,"A01 · 双语 首次安装");
            var sd=new Sandbox(Path.Combine(test,"interactive"));
            var card=new SetupWindow(sd,target,false,false);
            var page=(System.Windows.Controls.Canvas)((System.Windows.FrameworkElement)card.Content).FindName("Page");
            void Choose(string title){
                var btn=page.Children.OfType<System.Windows.Controls.Button>().First(x=>Equals(x.Content,title));
                Console.WriteLine("Click "+title);
                btn.RaiseEvent(new System.Windows.RoutedEventArgs(System.Windows.Controls.Button.ClickEvent));
            }
            void Until(string next){
                var timer=new System.Windows.Threading.DispatcherTimer{Interval=TimeSpan.FromMilliseconds(75)};
                var frame=new System.Windows.Threading.DispatcherFrame();
                var clock=Stopwatch.StartNew();
                timer.Tick+=(s,e)=>{
                    if(clock.Elapsed.TotalSeconds>60||page.Children.OfType<System.Windows.Controls.TextBlock>().Any(x=>x.Text==next))
                        frame.Continue=false;
                };
                timer.Start();
                System.Windows.Threading.Dispatcher.PushFrame(frame);
                timer.Stop();
                Check(page.Children.OfType<System.Windows.Controls.TextBlock>().Any(x=>x.Text==next),next);
            }
            System.Windows.Controls.CheckBox Association()=>page.Children.OfType<System.Windows.Controls.CheckBox>()
                .Single(box=>box.Name=="FileIntegrationOption");
            void Picture(string name){
                var surface=(System.Windows.FrameworkElement)card.Content;
                surface.Measure(new System.Windows.Size(780,500));
                surface.Arrange(new System.Windows.Rect(0,0,780,500));surface.UpdateLayout();
                var rendered=new System.Windows.Media.Imaging.RenderTargetBitmap(780,500,96,96,System.Windows.Media.PixelFormats.Pbgra32);
                rendered.Render(surface);
                var png=new System.Windows.Media.Imaging.PngBitmapEncoder();
                png.Frames.Add(System.Windows.Media.Imaging.BitmapFrame.Create(rendered));
                using(var stream=File.Create(Path.Combine(wd,name+".png")))png.Save(stream);
            }
            IR.Distribution.ComponentAgreement Terms()=>page.Children.OfType<IR.Distribution.ComponentAgreement>().Single();
            void Press(System.Windows.Controls.Button button)=>button.RaiseEvent(
                new System.Windows.RoutedEventArgs(System.Windows.Controls.Button.ClickEvent));
            Check(Association().IsChecked==false,"new install integration opt-in");
            Picture("setup-home-zh");
            Choose("立即安装");
            var zh=Terms();
            Check(!zh.Continue.IsEnabled && zh.Agreement.IsChecked==false && zh.Conditions.Text.Contains("同等保护"),"unchecked Chinese terms");
            Press(zh.Continue);
            Check(!Directory.Exists(target)&&sd.Registered()==null,"disabled continue cannot install");
            Picture("setup-conditions-zh");
            zh.Agreement.IsChecked=true;
            Press(zh.LanguageButton);
            Check(!zh.Continue.IsEnabled && zh.Agreement.IsChecked==false && zh.English,"language change requires fresh agreement");
            Press(zh.Decline);
            Check(!Directory.Exists(target)&&sd.Registered()==null,"decline before file, component and registry writes");
            card=new SetupWindow(sd,target,true,false);
            page=(System.Windows.Controls.Canvas)((System.Windows.FrameworkElement)card.Content).FindName("Page");
            Association().IsChecked=true;
            Picture("setup-home-en");
            Choose("Data & shell  ›");
            Check(Association().IsChecked==true,"advanced options use home checkbox state");
            Association().IsChecked=false;
            Choose("Done");
            Check(Association().IsChecked==false,"home reads options checkbox state");
            Association().IsChecked=true;
            Choose("Install now");
            var englishPanel=Terms();
            Check(!englishPanel.Continue.IsEnabled && englishPanel.Conditions.Text.Contains("WinRT.Runtime.dll") && englishPanel.Conditions.Text.Contains("equivalent protection"),"English consent gate");
            Picture("setup-conditions-en");
            englishPanel.Agreement.IsChecked=true;
            Check(englishPanel.Continue.IsEnabled,"explicit agreement enables install");
            englishPanel.Agreement.IsChecked=false;
            Check(!englishPanel.Continue.IsEnabled,"withdrawing agreement disables install");
            englishPanel.Agreement.IsChecked=true;
            Press(englishPanel.Continue);Until("Installation complete");
            Check(page.Children.OfType<System.Windows.Controls.Button>().Any(x=>Equals(x.Content,"Manage default apps")),"explicit Windows defaults link after registration");
            Picture("setup-done-en");
            var inventory=Installer.Inspect(target);
            Check(inventory!=null && inventory.Hashes.Count==Installer.Items.Count+1,"real UI inventory");
            Check(File.ReadAllText(Path.Combine(target,"Data","ui-language.txt"))=="en","language control to profile");
            string consentRecord=IR.Distribution.WindowsComponentTerms.Receipt(Path.Combine(target,"Data"),target);
            Check(IR.Distribution.WindowsComponentTerms.Accepted(consentRecord),"installed account accepted exact revision");
            Check(File.ReadAllLines(consentRecord)[2]=="setup" && File.ReadAllText(consentRecord).IndexOf(target,StringComparison.Ordinal)<0,"local setup receipt has no raw path");
            Check(IR.Distribution.WindowsComponentTerms.Receipt(Path.Combine(target,"Data"),target+" other")!=consentRecord,"different copy asks separately");
            var elsewhere=Path.Combine(test,"other-receipt.txt");
            File.Copy(consentRecord,elsewhere);
            Check(!IR.Distribution.WindowsComponentTerms.Accepted(elsewhere),"renamed receipt rejected");
            var saved=File.ReadAllText(consentRecord);
            File.WriteAllText(consentRecord,saved.Replace(IR.Distribution.WindowsComponentTerms.Revision,"old"));
            Check(!IR.Distribution.WindowsComponentTerms.Accepted(consentRecord),"stale revision rejected");
            Check(IR.Distribution.WindowsComponentTerms.Remember(consentRecord,false) && File.ReadAllLines(consentRecord)[2]=="startup","explicit renewed agreement");
            File.WriteAllText(consentRecord,"");
            Check(!IR.Distribution.WindowsComponentTerms.Accepted(consentRecord),"truncated receipt rejected");
            card.Close();
            card=new SetupWindow(sd,target,true,false);
            page=(System.Windows.Controls.Canvas)((System.Windows.FrameworkElement)card.Content).FindName("Page");
            Choose("Update or repair");
            Check(!Terms().Continue.IsEnabled,"repair asks for current terms");
            Press(Terms().Decline);
            Check(File.Exists(Path.Combine(target,"IR.exe"))&&File.ReadAllText(consentRecord)=="","declined repair leaves installation intact");
            var manager=new SetupWindow(sd,target,true,true);
            page=(System.Windows.Controls.Canvas)((System.Windows.FrameworkElement)manager.Content).FindName("Page");
            Choose("Uninstall");Until("IR Studio removed");
            Check(!File.Exists(Path.Combine(target,"IR.exe"))&&File.Exists(Path.Combine(target,"Data","ri.db")),"card uninstall keeps db");
            manager.Close();
            app.Shutdown();
        }
        var conflict=new Sandbox(Path.Combine(test,"link-test"));
        Directory.CreateDirectory(conflict.Desktop);
        Directory.CreateDirectory(conflict.Menu);
        var existing=Path.Combine(conflict.Desktop,"IR Studio.lnk");
        var other=Path.Combine(conflict.Menu,"IR Studio.lnk");
        File.WriteAllText(existing,"foreign");File.WriteAllText(other,"custom");
        var home2=Path.Combine(test,"另一个目录");
        var alternate=new Plan{Home=home2,Cache=Path.Combine(home2,"Cache"),Data=Path.Combine(home2,"Data"),Desktop=true,Menu=true};
        var runner=new Installer(conflict);
        runner.Apply(alternate,false,CancellationToken.None,tick);
        var alt=Path.Combine(conflict.Desktop,"IR Studio (2).lnk");
        Check(File.Exists(alt)&&Installer.Inspect(home2).MenuSlot==1,"avoid collisions on desktop and menu");
        File.WriteAllText(alt,"changed");
        runner.Apply(alternate,false,CancellationToken.None,tick);
        Check(Installer.Inspect(home2).DesktopSlot==2&&File.ReadAllText(alt)=="changed","changed shortcut preserved on repair");
        runner.Apply(alternate,true,CancellationToken.None,tick);
        Check(File.ReadAllText(existing)=="foreign"&&File.ReadAllText(other)=="custom"&&File.ReadAllText(alt)=="changed"&&
            Directory.GetFiles(conflict.Desktop).Length==2&&Directory.GetFiles(conflict.Menu).Length==1,"remove only owned shortcuts");
        var legacyRoot=Path.Combine(test,"Previous shortcuts");
        var legacyShell=new Sandbox(legacyRoot);
        var upgrader=new Installer(legacyShell);
        var nextHome=Path.Combine(test,"升级 & 本地 (目录)");
        var fromPreview=new Plan{Home=nextHome,Data=Path.Combine(nextHome,"Data"),Cache=Path.Combine(nextHome,"Cache"),Desktop=true,Menu=true};
        upgrader.Apply(fromPreview,false,CancellationToken.None,tick);
        var receipt=Installer.Inspect(nextHome);
        receipt.ShortcutFormat=0;
        var oldShortcut=Path.Combine(legacyShell.Desktop,"IR Studio Preview.lnk");
        var customized=Path.Combine(legacyShell.Menu,"IR Studio Preview.lnk");
        File.Move(Path.Combine(legacyShell.Desktop,"IR Studio.lnk"),oldShortcut);
        File.Move(Path.Combine(legacyShell.Menu,"IR Studio.lnk"),customized);
        File.WriteAllText(customized,"user");
        var receiptPath=Path.Combine(nextHome,".ir-setup.json");
        File.SetAttributes(receiptPath,FileAttributes.Normal);
        File.WriteAllText(receiptPath,Files.Json.Serialize(receipt));
        upgrader.Apply(fromPreview,false,CancellationToken.None,tick);
        Check(!File.Exists(oldShortcut)&&File.Exists(Path.Combine(legacyShell.Desktop,"IR Studio.lnk")),"migrate owned preview link");
        Check(File.ReadAllText(customized)=="user"&&File.Exists(Path.Combine(legacyShell.Menu,"IR Studio.lnk")),"keep customized preview link");
        upgrader.Apply(fromPreview,true,CancellationToken.None,tick);
        Check(File.ReadAllText(customized)=="user"&&!File.Exists(Path.Combine(legacyShell.Menu,"IR Studio.lnk")),"remove only owned current link");
        TestLegacyUpgrade(test);
        File.WriteAllText(Path.Combine(wd,"test-root.txt"),test);
        Console.WriteLine("TOTAL "+checks);return 0;
      }catch(Exception ex){Console.Error.WriteLine(ex.GetType().Name+" "+ex.Message);return 1;}
    }
}
