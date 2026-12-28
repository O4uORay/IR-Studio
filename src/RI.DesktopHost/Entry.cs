using IRLink;
namespace RI.DesktopHost;

// Choose the entry before creating the WPF application, its database or WebView2.
internal static class Entry
{
    internal static Request? Launch;
    [STAThread]
    static void Main(string[] args)
    {
#if IR_DISTRIBUTION
        if (args.Contains("--isolated-test-data", StringComparer.Ordinal)) { Environment.ExitCode=2; return; }
        foreach (var variable in new[] { "IR_CAPTURE_PATH","IR_CAPTURE_VIEW","IR_CAPTURE_WIDTH","IR_CAPTURE_HEIGHT",
            "IR_STARTUP_FRAME_DIR","IR_CARD_ISOLATED","IR_PREVIEW_FAIL_SILENT" })
            Environment.SetEnvironmentVariable(variable,null);
#endif
        if (args is ["--startup-card"])
        {
            StartupCard.RunChild();
            return;
        }
#if IR_DISTRIBUTION
        if (args is not ["--quit"] && !CheckWindowsComponents()) { Environment.ExitCode=3; return; }
#endif
        if(args is ["--restore-copy",..])
        {
            if(args.Length!=3){Environment.ExitCode=2;return;}
            try{RI.Infrastructure.Data.RecoveryBackups.RestoreCopy(args[1],args[2]);}
            catch{Environment.ExitCode=5;}
            return;
        }
        if(args is ["--quit"])
        {
            Forward(true,"exit");Forward(false,"stop");return;
        }
        if(args is ["--snap",..] or ["--resident"])
        {
            if (PreviewChannelGuard.RequiresBinding)
            {
                if (!App.TryResolvePreviewData(out var preview) || preview == null) return;
                IRSnap.InterfaceLanguage.Initialize(preview.DataDirectory);
            }
            else IRSnap.InterfaceLanguage.Initialize(RI.Infrastructure.Data.DatabaseFactory.DataDirectory);
            IRSnap.Program.Run(args[0]=="--resident"?args:args[1..]);return;
        }
        if(args is ["--snap-prism",var key]&&Guid.TryParseExact(key,"N",out _))Launch=new Request("snapPrism",key);
        else if(args is ["--open" or "--edit" or "--open-new",var file] || args is [string] && !args[0].StartsWith("--",StringComparison.Ordinal)){
            var path=args[^1];
            if(!DesktopBridge.AcceptLocal(path)&&!DesktopBridge.LocalProject(path)){Environment.ExitCode=2;return;}
            var separate=args[0]=="--open-new"||System.Windows.Input.Keyboard.Modifiers.HasFlag(System.Windows.Input.ModifierKeys.Shift);
            Launch=new Request(args[0]=="--edit"?"edit":separate?"openNew":"open",System.IO.Path.GetFullPath(path));
        }
        using var process=new Mutex(true,SnapLink.StudioLock,out bool first);
        if(!first){
            if(Launch==null)Forward(true,"restore");
            else for(var attempt=0;attempt<6;attempt++){
                try{SnapLink.Send(true,Launch).GetAwaiter().GetResult();return;}
                catch{Thread.Sleep(200);}
            }
            if(Launch!=null)Environment.ExitCode=4;
            return;
        }
        try{App.Main();}
        finally{process.ReleaseMutex();}
    }
#if IR_DISTRIBUTION
    private static bool CheckWindowsComponents()
    {
        bool english = System.Globalization.CultureInfo.CurrentUICulture.TwoLetterISOLanguageName!="zh";
        try
        {
            string home = AppContext.BaseDirectory;
            var binding = PreviewChannelGuard.ReadBinding(home,PreviewChannelGuard.IsPreviewChannelBuild);
            if(binding==null) return false;
            var file = IR.Distribution.WindowsComponentTerms.Receipt(binding.DataDirectory,home);
            if (IR.Distribution.WindowsComponentTerms.Accepted(file)) return true;
            using var gate = new Mutex(false,@"Local\IR-Components-" + IR.Distribution.WindowsComponentTerms.Digest(file));
            try { gate.WaitOne(); } catch (AbandonedMutexException) { }
            try
            {
                if (IR.Distribution.WindowsComponentTerms.Accepted(file)) return true;
                if (!IR.Distribution.ComponentAgreement.AskAtStartup(english)) return false;
#if IR_OFFICIAL
                if (System.IO.Path.GetFileName(binding.MarkerPath)==PreviewChannelGuard.PortableFile)
                {
                    System.IO.Directory.CreateDirectory(binding.DataDirectory);
                    PreviewChannelGuard.ReadBinding(home,false);
                }
#endif
                if (!IR.Distribution.WindowsComponentTerms.Remember(file,false))
                    System.Windows.MessageBox.Show(english
                        ? "Your choice could not be saved. IR Studio will ask again on the next launch."
                        : "未能在本机记住选择。下次启动时会再次询问。","IR Studio");
                return true;
            }
            finally { gate.ReleaseMutex(); }
        }
        catch (PreviewChannelException e) { System.Windows.MessageBox.Show(e.Message,"IR Studio"); }
        catch (Exception) {
            System.Windows.MessageBox.Show(english
                ? "Unable to check Windows component terms. Use a complete installation or extract the full portable ZIP."
                : "无法核对 Windows 组件使用条件，请检查安装文件或重新完整解压便携包。","IR Studio");
        }
        return false;
    }
#endif
    static void Forward(bool studio,string command)
    {
        if(!SnapLink.Running(studio))return;
        try{SnapLink.Send(studio,new(command)).GetAwaiter().GetResult();}
        catch{Environment.ExitCode=4;}
    }
}
