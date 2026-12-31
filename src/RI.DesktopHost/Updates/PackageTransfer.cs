using System.IO;
using System.Net;
using System.Net.Http;
using System.Net.Http.Headers;
using System.Security.Cryptography;

namespace RI.DesktopHost;

// Transfers own only the two names derived from the authenticated content hash.
// No server-provided URL, filename, command line or unverified bytes are executed.
internal sealed class PackageTransfer(HttpClient http, string directory)
{
    internal static async Task<byte[]> ReadManifest(HttpClient http,Uri uri,CancellationToken token)
    {
        using var timeout=CancellationTokenSource.CreateLinkedTokenSource(token);
        timeout.CancelAfter(TimeSpan.FromSeconds(12));
        using var response=await http.GetAsync(uri,HttpCompletionOption.ResponseHeadersRead,timeout.Token);
        response.EnsureSuccessStatusCode();
        if(response.Content.Headers.ContentLength>65536)throw new InvalidDataException();
        using var input=await response.Content.ReadAsStreamAsync(timeout.Token);
        var bytes=new byte[65537];
        int n=await input.ReadAtLeastAsync(bytes,bytes.Length,false,timeout.Token);
        if(n==bytes.Length)throw new InvalidDataException();
        return bytes[..n];
    }
    internal static void Plain(string path)
    {
        for(string? p=Path.GetFullPath(path);p!=null;p=Path.GetDirectoryName(p)){
            try{
                if((File.GetAttributes(p)&FileAttributes.ReparsePoint)!=0)throw new InvalidDataException();
            }
            catch(FileNotFoundException){}
            catch(DirectoryNotFoundException){}
        }
    }
    internal string Target(UpdateManifest m)=>Path.Combine(directory,m.Sha256+".exe");
    internal static async Task<bool> Valid(FileStream file,UpdateManifest m,CancellationToken token)
    {
        if(file.Length!=m.Bytes)return false;
        file.Position=0;
        return Convert.ToHexString(await SHA256.HashDataAsync(file,token))==m.Sha256;
    }
    internal async Task Download(Uri source,UpdateManifest m,Action<long> received,Action verify,CancellationToken token)
    {
        Plain(directory);
        Directory.CreateDirectory(directory);
        var target=Target(m);
        var partial=target+".partial";
        Plain(target);Plain(partial);
        if(File.Exists(target)){
            using(var candidate=File.OpenRead(target))
                if(await Valid(candidate,m,token)){received(m.Bytes);verify();return;}
            File.Delete(target);
        }
        for(int attempt=0;;attempt++){
            token.ThrowIfCancellationRequested();
            try{
                await Fetch(source,m,partial,received,token);
                break;
            }
            catch(Exception e) when(attempt<2&&!token.IsCancellationRequested&&
                e is HttpRequestException or IOException or OperationCanceledException){
                await Task.Delay(300*(attempt+1),token);
            }
        }
        token.ThrowIfCancellationRequested();
        verify();
        bool valid;
        using(var file=File.OpenRead(partial))valid=await Valid(file,m,token);
        if(!valid){
            File.Delete(partial);
            throw new InvalidDataException();
        }
        token.ThrowIfCancellationRequested();
        File.Move(partial,target);
    }

    async Task Fetch(Uri source,UpdateManifest m,string partial,Action<long> received,CancellationToken token)
    {
        Plain(partial);
        var start=File.Exists(partial)?new FileInfo(partial).Length:0;
        if(start>m.Bytes){File.Delete(partial);start=0;}
        received(start);
        if(start==m.Bytes)return;
        using var request=new HttpRequestMessage(HttpMethod.Get,source);
        if(start!=0)request.Headers.Range=new RangeHeaderValue(start,null);
        using var timeout=CancellationTokenSource.CreateLinkedTokenSource(token);
        timeout.CancelAfter(TimeSpan.FromSeconds(30));
        using var response=await http.SendAsync(request,HttpCompletionOption.ResponseHeadersRead,timeout.Token);
        if(response.StatusCode==HttpStatusCode.PartialContent){
            var range=response.Content.Headers.ContentRange;
            if(range==null||range.Unit!="bytes"||range.From!=start||range.To!=m.Bytes-1||range.Length!=m.Bytes){
                if(start>0)File.Delete(partial);
                throw new IOException("UPDATE_RANGE");
            }
        }else if(response.StatusCode==HttpStatusCode.OK)start=0;
        else{
            if(response.StatusCode==HttpStatusCode.RequestedRangeNotSatisfiable&&start>0)File.Delete(partial);
            throw new HttpRequestException();
        }
        if(response.Content.Headers.ContentLength is long length && length!=m.Bytes-start)
            throw new InvalidDataException();
        await using var input=await response.Content.ReadAsStreamAsync(timeout.Token);
        Plain(partial);
        // Replace a stale path instead of truncating an existing user file.
        if(start==0&&File.Exists(partial))File.Delete(partial);
        await using var output=new FileStream(partial,start==0?FileMode.CreateNew:FileMode.Open,
            FileAccess.Write,FileShare.None,65536,FileOptions.Asynchronous);
        if(output.Length!=start)throw new InvalidDataException();
        output.Position=start;
        var buffer=new byte[131072];
        while(true){
            timeout.CancelAfter(TimeSpan.FromSeconds(30));
            var n=await input.ReadAsync(buffer,timeout.Token);
            if(n==0)break;
            if(output.Position+n>m.Bytes)throw new InvalidDataException();
            await output.WriteAsync(buffer.AsMemory(0,n),token);
            received(output.Position);
        }
        if(output.Position!=m.Bytes)throw new IOException("UPDATE_INCOMPLETE");
        output.Flush(true);
    }
}
