using System.Diagnostics;
using System.IO;
using System.IO.Pipes;
using System.Security.Cryptography;
using System.Security.Principal;
using System.Text;
using System.Text.Json;
using System.Runtime.InteropServices;

namespace IRLink;

public sealed record Request(string Action,string? Path=null,int Owner=0);
public sealed record Reply(bool Ok,string? Error=null,string? Data=null);
public static class SnapLink
{
    public static readonly string Id=Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(
        AppContext.BaseDirectory.ToUpperInvariant()+"|"+WindowsIdentity.GetCurrent().User?.Value+"|"+Process.GetCurrentProcess().SessionId)))[..24];
    public static string StudioLock=>@"Local\IR.Studio."+Id;
    public static string ToolLock=>@"Local\IRSnap."+Id;
    public static bool Running(bool studio)
    {
        if(!Mutex.TryOpenExisting(studio?StudioLock:ToolLock,out var handle))return false;
        handle.Dispose();return true;
    }
    static string Name(bool studio)=>"IR.Snap."+Id+(studio?".studio":".tools");
    [DllImport("kernel32")]static extern bool GetNamedPipeClientProcessId(nint pipe,out int pid);
    [DllImport("kernel32")]static extern bool GetNamedPipeServerProcessId(nint pipe,out int pid);
    static void Peer(int pid,bool studio)
    {
        using var process=Process.GetProcessById(pid);
        var file=process.MainModule?.FileName;
        if(process.SessionId!=Process.GetCurrentProcess().SessionId||!string.Equals(file,System.IO.Path.Combine(AppContext.BaseDirectory,"IR.exe"),StringComparison.OrdinalIgnoreCase))
            throw new UnauthorizedAccessException(global::IRSnap.InterfaceLanguage.Text("非配套程序", "Unexpected companion app"));
    }
    public static async Task Send(bool studio,Request request)
    {
        var r=await Call(studio,request);
        if(!r.Ok)throw new IOException(r.Error??global::IRSnap.InterfaceLanguage.Text("接收方未就绪", "Receiver not ready"));
    }
    public static async Task<Reply> Call(bool studio,Request request)
    {
        using var stream=new NamedPipeClientStream(".",Name(studio),PipeDirection.InOut,PipeOptions.Asynchronous|PipeOptions.CurrentUserOnly);
        using var timer=new CancellationTokenSource(3000);
        await stream.ConnectAsync(900,timer.Token);
        if(!GetNamedPipeServerProcessId(stream.SafePipeHandle.DangerousGetHandle(),out var pid))throw new IOException(global::IRSnap.InterfaceLanguage.Text("未找到配套程序", "Companion app not found"));
        Peer(pid,studio);
        var bytes=JsonSerializer.SerializeToUtf8Bytes(request);
        await stream.WriteAsync(BitConverter.GetBytes(bytes.Length),timer.Token);
        await stream.WriteAsync(bytes,timer.Token);
        var head=new byte[4];await stream.ReadExactlyAsync(head,timer.Token);
        int replyLen=BitConverter.ToInt32(head);
        if(replyLen<1||replyLen>2*1024*1024)return new Reply(false,global::IRSnap.InterfaceLanguage.Text("响应异常", "Invalid response"));
        var replyBytes=new byte[replyLen];await stream.ReadExactlyAsync(replyBytes,timer.Token);
        return JsonSerializer.Deserialize<Reply>(replyBytes)??new Reply(false,global::IRSnap.InterfaceLanguage.Text("响应解析失败", "Could not read the response"));
    }
    public static Task Listen(bool studio,Action<Request> accept,CancellationToken stop)
        => Listen(studio,r=>{accept(r);return new Reply(true);},stop);
    public static async Task Listen(bool studio,Func<Request,Reply> accept,CancellationToken stop)
    {
        while(!stop.IsCancellationRequested)
        {
            try
            {
                await using var pipe=new NamedPipeServerStream(Name(studio),PipeDirection.InOut,1,PipeTransmissionMode.Byte,PipeOptions.Asynchronous|PipeOptions.CurrentUserOnly);
                await pipe.WaitForConnectionAsync(stop).ConfigureAwait(false);
                if(!GetNamedPipeClientProcessId(pipe.SafePipeHandle.DangerousGetHandle(),out int pid))continue;
                using var timer=CancellationTokenSource.CreateLinkedTokenSource(stop);timer.CancelAfter(2500);
                var size=new byte[4];await pipe.ReadExactlyAsync(size,timer.Token);
                int count=BitConverter.ToInt32(size);if(count<1||count>(studio?65536:52*1024*1024))continue;
                if(count>65536)Peer(pid,true);
                byte[] raw=new byte[count];await pipe.ReadExactlyAsync(raw,timer.Token);
                if(JsonSerializer.Deserialize<Request>(raw) is not {} request)continue;
                Peer(pid,!studio&&request.Owner>0);
                if(!studio&&request.Owner>0&&pid!=request.Owner)continue;
                Reply reply;
                try{reply=accept(request);}
                catch(Exception ex){reply=new Reply(false,ex.Message);}
                var replyBytes=JsonSerializer.SerializeToUtf8Bytes(reply);
                await pipe.WriteAsync(BitConverter.GetBytes(replyBytes.Length),timer.Token);
                await pipe.WriteAsync(replyBytes,timer.Token);
            }
            catch(OperationCanceledException)when(stop.IsCancellationRequested){return;}
            catch(Exception){await Task.Delay(160);}
        }
    }
}
