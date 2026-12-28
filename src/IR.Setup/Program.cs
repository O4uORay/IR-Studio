using System;
using System.IO;
using System.Reflection;
using System.Diagnostics;
using System.Threading;
using System.Windows;
using System.Net;

[assembly:AssemblyTitle("IR Studio Setup")]
[assembly:AssemblyCompany("Ray")]
[assembly:AssemblyCopyright("Copyright © 2026 Ray")]
[assembly:AssemblyProduct("IR Studio")]
[assembly:AssemblyVersion("1.0.0.0")]
[assembly:AssemblyFileVersion("1.0.0.0")]

namespace IR.Setup {
    static class Program {
        [STAThread] static int Main(string[] args) {
            ServicePointManager.SecurityProtocol=SecurityProtocolType.Tls12;
#if QA
            return Test.Run(args);
#else
            bool en=System.Globalization.CultureInfo.CurrentUICulture.TwoLetterISOLanguageName!="zh";
            try {
                var shell=new Distribution();
                string target=shell.Registered();
                bool manager=false;
#if MANAGER
                manager=true;
                var exe=Assembly.GetExecutingAssembly().Location;
                if(string.IsNullOrEmpty(target))throw new IOException();
                target=Files.Clean(target);
                var local=Path.Combine(target,Installer.Remove);
                Files.Safe(local);
                if(!File.Exists(local)||Files.Hash(exe)!=Files.Hash(local))throw new IOException();
                if(Files.Same(exe,local)){
                    var scratch=Path.Combine(Path.GetTempPath(),"IR-Remove-"+Guid.NewGuid().ToString("N")+".exe");
                    File.Copy(exe,scratch,false);
                    Process.Start(new ProcessStartInfo(scratch){UseShellExecute=false,WorkingDirectory=Path.GetTempPath()});
                    return 0;
                }
                Installer.Items.Add(new PackageEntry{Name=Installer.Remove,Size=0});
#endif
                using(var mutex=new Mutex(true,@"Local\IRStudio.A01.PreviewSetup",out bool first)){
                    if(!first){MessageBox.Show(en?"IR Studio Setup is already open.":"IR 安装程序已经打开。");return 2;}
                    var app=new Application();
                    return app.Run(new SetupWindow(shell,target,en,manager));
                }
            }
            catch(Exception e){
                MessageBox.Show((en?"Setup could not start. Run the original installer again.":"无法启动，请重新运行原安装包。")+"\n"+e.GetType().Name,"IR Studio");
                return 1;
            }
#endif
        }
    }
}
