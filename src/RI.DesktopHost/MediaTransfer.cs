#nullable disable
using System;
using System.Diagnostics;
using System.IO;
using System.Linq;
using System.Net;
using System.Net.Http;
using System.Net.Http.Headers;
using System.Threading;
using System.Threading.Tasks;

namespace IR.Components
{
    // The setup executable also compiles this file against .NET Framework.
    // The only caller-supplied source is the pinned build URI in MediaTools.
    internal sealed class MediaTransfer
    {
        internal const long Limit=200L*1024*1024;
        internal const int Streams=4;
        const int TimeoutSeconds=25;
        readonly HttpClient client;
        readonly Uri source;
        readonly string prefix;
        readonly Action<DownloadProgress> report;
        readonly long[] lengths=new long[Streams];
        readonly Stopwatch watch=Stopwatch.StartNew();
        readonly object gate=new object();
        long total,received,last;
        int attempt=1;
        bool parallel;

        internal MediaTransfer(HttpClient client,Uri source,string prefix,Action<DownloadProgress> report)
        {
            this.client=client;
            this.source=source;
            this.prefix=prefix;
            this.report=report;
        }
        string Part(int index)=>prefix+"."+index+".part";
        static void Plain(string file)
        {
            if(File.Exists(file)&&(File.GetAttributes(file)&FileAttributes.ReparsePoint)!=0)
                throw new InvalidDataException("Linked download file");
        }
        internal void Clear()
        {
            for(int i=0;i<Streams;i++){Plain(Part(i));File.Delete(Part(i));}
        }
        void Update(int index,long length,int delta,int retry=1,bool force=false)
        {
            lock(gate)
            {
                attempt=Math.Max(attempt,retry);
                lengths[index]=length;
                received+=delta;
                var now=watch.ElapsedMilliseconds;
                if(!force&&now-last<240)return;
                last=now;
                var bytes=lengths.Sum();
                var rate=received*1000/Math.Max(1L,now);
                report(new DownloadProgress("transferring",bytes,total,rate,attempt,parallel));
            }
        }

        // A server may ignore a Range request and return a fresh 200. Never
        // append that response to previously downloaded bytes.
        async Task<HttpResponseMessage> Send(long? first,long? last,CancellationToken token)
        {
            using(var req=new HttpRequestMessage(HttpMethod.Get,source))
            using(var timeout=CancellationTokenSource.CreateLinkedTokenSource(token)){
                if(first.HasValue)req.Headers.Range=new RangeHeaderValue(first,last);
                timeout.CancelAfter(TimeSpan.FromSeconds(TimeoutSeconds));
                var response=await client.SendAsync(req,HttpCompletionOption.ResponseHeadersRead,timeout.Token).ConfigureAwait(false);
                if(response.RequestMessage?.RequestUri!=null&&response.RequestMessage.RequestUri!=source){
                    response.Dispose();
                    throw new InvalidDataException("Redirected media source");
                }
                return response;
            }
        }

        async Task Copy(HttpResponseMessage response,FileStream file,int index,long expected,CancellationToken token)
        {
            var size=response.Content.Headers.ContentLength;
            if(size>Limit||size<0||expected>Limit||(expected>0&&size.HasValue&&size!=expected-file.Length))
                throw new InvalidDataException("Unexpected response length");
            using(var body=await response.Content.ReadAsStreamAsync().ConfigureAwait(false))
            using(var idle=CancellationTokenSource.CreateLinkedTokenSource(token))
            using(idle.Token.Register(body.Dispose))
            {
                var buffer=new byte[128*1024];
                file.Position=file.Length;
                try{
                    while(true){
                        idle.Token.ThrowIfCancellationRequested();
                        idle.CancelAfter(TimeSpan.FromSeconds(TimeoutSeconds));
                        int n=await body.ReadAsync(buffer,0,buffer.Length,idle.Token).ConfigureAwait(false);
                        idle.CancelAfter(Timeout.Infinite);
                        if(n==0)break;
                        if(file.Length+n>(expected>0?expected:Limit))throw new InvalidDataException("Oversized media response");
                        await file.WriteAsync(buffer,0,n,token).ConfigureAwait(false);
                        Update(index,file.Length,n);
                    }
                }catch(Exception) when(idle.IsCancellationRequested){throw new OperationCanceledException(idle.Token);}
                token.ThrowIfCancellationRequested();
                if(file.Length==0||(expected>0&&file.Length!=expected))throw new IOException("Short media response");
                Update(index,file.Length,0,force:true);
            }
        }

        static bool Temporary(Exception error) => error is IOException || error is HttpRequestException ||
            error is OperationCanceledException || error is ObjectDisposedException;

        async Task DownloadPart(int i,long first,long end,CancellationToken token)
        {
            var path=Part(i);
            Plain(path);
            using(var file=new FileStream(path,FileMode.OpenOrCreate,FileAccess.ReadWrite,FileShare.None,131072,true)){
                long length=end-first;
                if(file.Length>length)file.SetLength(0);
                Update(i,file.Length,0,force:true);
                for(int round=1;file.Length<length;round++){
                    token.ThrowIfCancellationRequested();
                    long start=first+file.Length;
                    try{
                        using(var response=await Send(start,end-1,token).ConfigureAwait(false)){
                            if(response.StatusCode==HttpStatusCode.OK || response.StatusCode==HttpStatusCode.RequestedRangeNotSatisfiable)
                                throw new RangeUnavailable();
                            response.EnsureSuccessStatusCode();
                            var h=response.Content.Headers.ContentRange;
                            if(response.StatusCode!=HttpStatusCode.PartialContent||h==null||h.Unit!="bytes"||
                               h.From!=start||h.To!=end-1||h.Length!=total)
                                throw new RangeUnavailable();
                            await Copy(response,file,i,length,token).ConfigureAwait(false);
                        }
                    }catch(Exception error) when(round<3 && !token.IsCancellationRequested && Temporary(error)){
                        Update(i,file.Length,0,round+1,true);
                        await Task.Delay(round*500,token).ConfigureAwait(false);
                    }
                }
            }
        }

        sealed class RangeUnavailable:Exception {}
        async Task Segmented(string target,CancellationToken token)
        {
            parallel=true;
            using(var stop=CancellationTokenSource.CreateLinkedTokenSource(token)){
                var tasks=Enumerable.Range(0,Streams).Select(async i=>{
                    try{await DownloadPart(i,total*i/Streams,total*(i+1)/Streams,stop.Token).ConfigureAwait(false);}
                    catch{stop.Cancel();throw;}
                }).ToArray();
                try{await Task.WhenAll(tasks).ConfigureAwait(false);}
                catch when(!token.IsCancellationRequested && tasks.Any(t=>t.Exception?.GetBaseException() is RangeUnavailable))
                {throw new RangeUnavailable();}
            }
            using(var file=new FileStream(target,FileMode.CreateNew,FileAccess.Write,FileShare.None,131072,true)){
                for(int i=0;i<Streams;i++){
                    token.ThrowIfCancellationRequested();
                    Plain(Part(i));
                    using(var part=File.OpenRead(Part(i)))
                        await part.CopyToAsync(file,131072,token).ConfigureAwait(false);
                }
                if(file.Length!=total)throw new InvalidDataException("Invalid assembled length");
            }
        }

        async Task Whole(HttpResponseMessage response,string target,CancellationToken token)
        {
            response.EnsureSuccessStatusCode();
            if(response.StatusCode!=HttpStatusCode.OK)throw new InvalidDataException("Expected a complete response");
            parallel=false;
            total=response.Content.Headers.ContentLength??0;
            Array.Clear(lengths,0,lengths.Length);
            using(var output=new FileStream(target,FileMode.CreateNew,FileAccess.Write,FileShare.None,131072,true))
                await Copy(response,output,0,total,token).ConfigureAwait(false);
        }

        internal async Task Fetch(string target,CancellationToken token)
        {
            // One byte probes actual support. "Accept-Ranges" alone is not a guarantee.
            for(int round=1;;round++){
                token.ThrowIfCancellationRequested();
                try{
                    using(var probe=await Send(0,0,token).ConfigureAwait(false)){
                        if(probe.StatusCode==HttpStatusCode.OK){await Whole(probe,target,token).ConfigureAwait(false);return;}
                        if(probe.StatusCode!=HttpStatusCode.PartialContent && probe.StatusCode!=HttpStatusCode.BadRequest &&
                           probe.StatusCode!=HttpStatusCode.RequestedRangeNotSatisfiable)probe.EnsureSuccessStatusCode();
                        var h=probe.Content.Headers.ContentRange;
                        total=probe.StatusCode==HttpStatusCode.PartialContent&&h!=null&&h.From==0&&h.To==0&&h.Unit=="bytes"
                            ? h.Length??0 : 0;
                        if(total>Limit)throw new InvalidDataException("Media size limit");
                    }
                    break;
                }catch(Exception error) when(round<3&&!token.IsCancellationRequested&&Temporary(error)){
                    File.Delete(target);
                    Update(0,0,0,round+1,true);
                    await Task.Delay(round*500,token).ConfigureAwait(false);
                }
            }
            if(total>=Streams){
                try{await Segmented(target,token).ConfigureAwait(false);return;}
                catch(RangeUnavailable){Clear();}
            }
            using(var response=await Send(null,null,token).ConfigureAwait(false))
                await Whole(response,target,token).ConfigureAwait(false);
        }
    }

    internal sealed class DownloadProgress
    {
        public string phase { get; }
        public long bytes { get; }
        public long total { get; }
        public long speed { get; }
        public int attempt { get; }
        public bool parallel { get; }
        public long? secondsLeft=>total>bytes&&speed>0 ? (long?)Math.Ceiling((total-bytes)/(double)speed) : null;
        internal DownloadProgress(string phase,long bytes=0,long total=0,long speed=0,int attempt=1,bool parallel=false){
            this.phase=phase;this.bytes=bytes;this.total=total;this.speed=speed;this.attempt=attempt;this.parallel=parallel;
        }
        internal DownloadProgress WithPhase(string value)=>new DownloadProgress(value,bytes,total,0,attempt,parallel);
    }
}
