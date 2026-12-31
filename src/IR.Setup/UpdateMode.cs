using System;
using System.Diagnostics;
using System.IO;
using System.Reflection;
using System.Threading;

namespace IR.Setup
{
    // No install path comes from the WebView or the command line. The registered
    // application, the waiting parent process and the receipt must all agree.
    internal static class UpdateMode
    {
        static void Restart(string home,string expected)
        {
            var app=Path.Combine(home,"IR.exe");
            Files.Safe(app);
            using(var bytes=File.OpenRead(app)){
                if(!Files.Same(Files.Hash(bytes),expected))throw new IOException("modified");
                using(var child=Process.Start(new ProcessStartInfo(app){UseShellExecute=false,WorkingDirectory=home})){
                    if(child==null)throw new IOException("restart");
                }
            }
        }

        internal static int Run(string[] args)
        {
            bool approved=false;
            string home=null,previous=null;
            try{
                int pid;long started;Guid token;
                if(args.Length!=7||args[0]!="--apply-update"||!int.TryParse(args[1],out pid)||
                   !long.TryParse(args[2],out started)||!Guid.TryParseExact(args[3],"N",out token)||
                   args[5]!=Build.Version)return 2;
                var setup=Assembly.GetExecutingAssembly().Location;
                Files.Safe(setup);
                if(!Files.Same(Files.Hash(setup),args[4]))return 3;
#if IR_UPDATE_TEST
                Distribution shell=new IsolatedDistribution(setup);
                string mutexName=@"Local\IRStudio.UpgradeTest."+token.ToString("N");
#else
                var shell=new Distribution();
                const string mutexName=@"Local\IRStudio.A01.PreviewSetup";
#endif
                using(var mutex=new Mutex(true,mutexName,out bool first)){
                    if(!first)return 4;
                    home=Files.Clean(shell.Registered());
                    var prior=Installer.Inspect(home);
                    if(prior==null||prior.Removed||!prior.Hashes.TryGetValue("IR.exe",out previous)||
                       !Files.Same(Files.Hash(Path.Combine(home,"IR.exe")),previous)||
                       !Version.TryParse(prior.Version.Split('-','+')[0],out var old)||
                       !Version.TryParse(Build.Version.Split('-','+')[0],out var next)||next<=old)return 5;
                    var plan=new Plan{Home=home,English=args[6]=="en",Language=args[6],Data=prior.Data,Cache=prior.Cache,Desktop=prior.Desktop!=null,Menu=prior.Menu!=null};
                    var key=@"Local\IRStudio.Upgrade."+token.ToString("N");
                    using(var parent=Process.GetProcessById(pid))
                    using(var ready=EventWaitHandle.OpenExisting(key+".ready"))
                    using(var accept=EventWaitHandle.OpenExisting(key+".commit")){
                        if(parent.StartTime.ToUniversalTime().Ticks!=started)return 6;
#if !IR_UPDATE_TEST
                        if(!Files.Same(parent.MainModule.FileName,Path.Combine(home,"IR.exe")))return 6;
#endif
                        ready.Set();
                        if(!accept.WaitOne(30000)||!parent.WaitForExit(90000))return 7;
                    }
                    approved=true;
                    var current=Installer.Inspect(home);
                    if(current==null||current.Removed||current.Id!=prior.Id||current.Version!=prior.Version||
                       !Files.Same(current.Data,prior.Data)||!Files.Same(current.Cache,prior.Cache))
                        throw new IOException("owner");
                    // A launch failure before Commit unwinds program files, ledger
                    // and registration through the same transaction as setup.
                    new Installer(shell).Apply(plan,false,CancellationToken.None,_=>{},()=>{
                        var result=Installer.Inspect(home);
                        if(result==null||result.Version!=Build.Version||result.Id!=prior.Id)throw new IOException("receipt");
                        Restart(home,result.Hashes["IR.exe"]);
                    });
                    return 0;
                }
            }catch(Exception ex){
                _=ex;
                if(approved){
                    try{Restart(home,previous);}catch{}
#if !IR_UPDATE_TEST
                    System.Windows.MessageBox.Show(SetupText.Get("updateFailed",args[6]),"IR Studio");
#else
                    Console.Error.WriteLine("UPDATE_FAILED "+ex.GetType().Name+" "+ex.Message);
#endif
                }
                return 8;
            }
        }

    }
}
