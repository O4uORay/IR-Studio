using System.IO;
using System.Net;
using System.Net.Http;
using System.Security.Cryptography;
using System.Text.Json;
using RI.Infrastructure.Data;

namespace RI.DesktopHost;

internal sealed record UpdateProgress(string State="idle",long Received=0,long Total=0,string? Reason=null);

// One channel, one active offer and one transfer per workbench. Check results
// are not capabilities. Install requires the same in-memory verified offer.
internal sealed class ReleaseUpdater : IDisposable
{
    static readonly HttpClient Http=new(new HttpClientHandler{AllowAutoRedirect=false,UseCookies=false,UseDefaultCredentials=false}){
        Timeout=Timeout.InfiniteTimeSpan
    };
    readonly HttpClient client;
    readonly string current,channel;
    readonly UpdateTrust? trust;
    readonly bool managed;
    readonly PackageTransfer transfer;
    readonly object gate=new();
    readonly CancellationTokenSource lifetime=new();
    CancellationTokenSource? active;
    UpdateManifest? offer;
    UpdateProgress progress=new();
    bool checking,disposed;

    internal ReleaseUpdater(HttpClient client,UpdateTrust? trust,string current,string directory,bool managed)
    {
        this.client=client;this.trust=trust;this.current=current;
        this.managed=managed;
        channel=trust?.Channel??UpdateTrust.BuildChannel;
        transfer=new(client,Path.Combine(directory,channel));
    }
    internal static ReleaseUpdater Create()
    {
        UpdateTrust? trust;
        try{trust=UpdateTrust.Embedded();}
        catch(Exception e) when(e is JsonException or IOException or InvalidDataException or ArgumentException){trust=null;}
        var home=AppContext.BaseDirectory;
        return new(Http,trust,UpdateTrust.Current,Path.Combine(DatabaseFactory.DataDirectory,"UpdateCache"),
            !PreviewChannelGuard.IsPreviewChannelBuild&&File.Exists(Path.Combine(home,".ir-setup.json"))&&
            File.Exists(Path.Combine(home,".ir-studio-install")));
    }
    internal UpdateProgress Status {get {lock(gate)return progress;}}
    ReleaseCard Card(UpdateManifest m)=>new("update",channel,m.Version,m.Published,m.Notes,m.Bytes,m.Sha256,true,managed);

    internal async Task<ReleaseCard> Check()
    {
        if(trust==null)return new("unconfigured",channel);
        lock(gate){
            if(active!=null||progress.State=="installing")return Card(offer!);
            if(checking||disposed)return new("limited",channel);
            checking=true;offer=null;progress=new();
        }
        try{
            var bytes=await PackageTransfer.ReadManifest(client,new Uri(trust.Manifest),lifetime.Token).ConfigureAwait(false);
            var result=UpdateManifest.Authenticate(bytes,trust);
            if(UpdateManifest.ParseVersion(result.Version)<=UpdateManifest.ParseVersion(current))
                return new("current",channel,Verified:true);
            lock(gate){offer=result;return Card(result);}
        }
        catch(HttpRequestException e){return new(e.StatusCode is HttpStatusCode.Forbidden or HttpStatusCode.TooManyRequests?"limited":"offline",channel);}
        catch(Exception e) when(e is JsonException or FormatException or InvalidDataException or CryptographicException or ArgumentException){
            return new("invalid",channel);
        }
        catch(Exception e) when(e is IOException or OperationCanceledException or ObjectDisposedException){return new("offline",channel);}
        finally{lock(gate)checking=false;}
    }

    internal UpdateProgress Start(string version)
    {
        lock(gate){
            if(disposed||!managed||checking||offer==null||version!=offer.Version)return new("blocked",Reason:"invalid");
            if(active!=null||progress.State is "ready" or "installing")return progress;
            var release=offer;
            var stop=active=CancellationTokenSource.CreateLinkedTokenSource(lifetime.Token);
            progress=new("downloading",0,release.Bytes);
            _=Task.Run(()=>Transfer(release,stop));
            return progress;
        }
    }
    async Task Transfer(UpdateManifest m,CancellationTokenSource stop)
    {
        UpdateProgress done;
        try{
            var uri=new Uri(new Uri(trust!.Manifest),m.File);
            await transfer.Download(uri,m,
                bytes=>{lock(gate)progress=new("downloading",bytes,m.Bytes);},
                ()=>{lock(gate)progress=new("verifying",m.Bytes,m.Bytes);},stop.Token);
            done=new("ready",m.Bytes,m.Bytes);
        }
        catch(OperationCanceledException) when(stop.IsCancellationRequested){done=Status with {State="cancelled"};}
        catch(InvalidDataException){done=new("failed",0,m.Bytes,"integrity");}
        catch(Exception e) when(e is HttpRequestException or OperationCanceledException or IOException or UnauthorizedAccessException or CryptographicException){
            done=Status with{State="failed",Reason=e is HttpRequestException or OperationCanceledException?"network":"install"};
        }
        lock(gate){
            progress=stop.IsCancellationRequested?done with{State="cancelled",Reason=null}:done;
            active=null;
        }
        stop.Dispose();
    }
    internal UpdateProgress Cancel()
    {
        lock(gate){active?.Cancel();return progress;}
    }

    internal async Task<UpdateProgress> Install(string version, Func<UpdateHandoff,Task<bool>> close)
    {
        UpdateManifest m;
        lock(gate){
            if(disposed||!managed||offer==null||version!=offer.Version||progress.State!="ready")
                return new("blocked",Reason:"invalid");
            m=offer;progress=progress with{State="installing"};
        }
        try{
            using var handoff=await Task.Run(()=>UpdateHandoff.Prepare(transfer.Target(m),m,lifetime.Token));
            if(!await close(handoff)){
                lock(gate)progress=progress with{State="ready"};
                return Status with{State="blocked",Reason="busy"};
            }
            handoff.Commit();
            return Status;
        }
        catch(Exception ex) when(ex is IOException or InvalidDataException or UnauthorizedAccessException or
            CryptographicException or InvalidOperationException or OperationCanceledException or System.ComponentModel.Win32Exception or
            Microsoft.Data.Sqlite.SqliteException or TimeoutException){
            lock(gate)return progress=progress with{State="failed",Reason=ex is InvalidDataException?"integrity":"install"};
        }
    }
    public void Dispose()
    {
        lock(gate){
            if(disposed)return;
            disposed=true;
            lifetime.Cancel();
        }
    }
}
