using System.Diagnostics;
using System.Globalization;
using System.IO;

namespace RI.DesktopHost;

// The old process keeps the package open read-only across its final digest and
// CreateProcess. Setup acknowledges the exact parent and waits for both an
// explicit successful Close and actual process exit. It never terminates IR.
internal sealed class UpdateHandoff : IDisposable
{
    readonly EventWaitHandle approved;
    UpdateHandoff(EventWaitHandle signal)=>approved=signal;
    internal void Commit()=>approved.Set();
    public void Dispose()=>approved.Dispose();

    internal static async Task<UpdateHandoff> Prepare(string path,UpdateManifest m,CancellationToken token)
    {
        PackageTransfer.Plain(path);
        await using var package=File.OpenRead(path);
        if(!await PackageTransfer.Valid(package,m,token))throw new InvalidDataException("UPDATE_CHECKSUM");
        string id=Guid.NewGuid().ToString("N");
        string key=@"Local\IRStudio.Upgrade."+id;
        using var ready=new EventWaitHandle(false,EventResetMode.ManualReset,key+".ready",out bool fresh);
        var approved=new EventWaitHandle(false,EventResetMode.ManualReset,key+".commit",out bool owned);
        try{
            if(!fresh||!owned)throw new InvalidOperationException();
            using var parent=Process.GetCurrentProcess();
            var info=new ProcessStartInfo(path){UseShellExecute=false,WorkingDirectory=Path.GetDirectoryName(path)!,
                CreateNoWindow=true,WindowStyle=ProcessWindowStyle.Hidden};
            info.ArgumentList.Add("--apply-update");
            info.ArgumentList.Add(parent.Id.ToString(CultureInfo.InvariantCulture));
            info.ArgumentList.Add(parent.StartTime.ToUniversalTime().Ticks.ToString(CultureInfo.InvariantCulture));
            info.ArgumentList.Add(id);
            info.ArgumentList.Add(m.Sha256);
            info.ArgumentList.Add(m.Version);
            info.ArgumentList.Add(IRSnap.InterfaceLanguage.Code);
            token.ThrowIfCancellationRequested();
            using var child=Process.Start(info)??throw new InvalidOperationException();
            var timer=Stopwatch.StartNew();
            while(!ready.WaitOne(100)){
                token.ThrowIfCancellationRequested();
                if(child.HasExited||timer.Elapsed.TotalSeconds>25)throw new InvalidOperationException("UPDATE_HANDOFF");
            }
            return new(approved);
        }
        catch{approved.Dispose();throw;}
    }
}
