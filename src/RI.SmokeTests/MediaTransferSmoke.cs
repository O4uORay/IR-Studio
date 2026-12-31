using System.Collections.Concurrent;
using System.Diagnostics;
using System.Net;
using System.Net.Http.Headers;
using IR.Components;
using RI.DesktopHost;
using RI.Infrastructure.Data;

internal static class MediaTransferSmoke
{
    private const int Chunk = 64 * 1024;
    private static readonly Uri Endpoint = new("https://media-transfer.invalid/archive.zip");
    private enum Mode { Full, Range, Drop, Pause, IgnoreRange, BadLength, Oversized, ShortHeader }

    // No sockets or local servers. Read delays are per 64 KiB and per connection.
    // Count the bytes actually returned to the downloader, not advertised lengths.
    private sealed class Fake(byte[] data, Mode mode, int delay = 0, CancellationTokenSource? pause = null)
        : HttpMessageHandler
    {
        internal readonly ConcurrentQueue<(long From,long To,int Status)> Requests = new();
        internal long Bytes;
        internal int Peak;
        private int active;
        private int broken;

        protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request,CancellationToken token)
        {
            token.ThrowIfCancellationRequested();
            if (request.Method != HttpMethod.Get || request.RequestUri != Endpoint)
                throw new InvalidOperationException("Unexpected request in offline fixture.");
            var range = request.Headers.Range?.Ranges.Single();
            var probe = range is {From:0,To:0};
            var partial = range != null && mode != Mode.Full && mode != Mode.ShortHeader &&
                !(mode == Mode.IgnoreRange && !probe);
            long from = partial ? range!.From!.Value : 0;
            long to = partial ? range!.To!.Value : data.LongLength-1;
            if (from<0 || to<from || to>=data.LongLength) throw new InvalidDataException("Invalid requested range");
            var status = partial ? HttpStatusCode.PartialContent : HttpStatusCode.OK;
            Requests.Enqueue((range?.From ?? -1,range?.To ?? -1,(int)status));
            var length = checked((int)(to-from+1));
            var firstPart = partial && !probe && from==0;
            var response = new HttpResponseMessage(status)
            {
                RequestMessage=request,
                Content=new StreamContent(new Body(this,(int)from,length,firstPart))
            };
            if(partial)
                response.Content.Headers.ContentRange = new ContentRangeHeaderValue(from,to,
                    mode==Mode.Oversized ? MediaTransfer.Limit+1 : data.LongLength);
            response.Content.Headers.ContentLength =
                (mode==Mode.BadLength && firstPart || mode==Mode.ShortHeader) ? length-1 : length;
            return Task.FromResult(response);
        }

        private async ValueTask<int> CopyAsync(int from,int size,int read,bool first,Memory<byte> buffer,CancellationToken token)
        {
            token.ThrowIfCancellationRequested();
            if(read>=size)return 0;
            if(first && read==Chunk && Interlocked.Exchange(ref broken,1)==0)
            {
                if(mode==Mode.Drop)throw new IOException("Synthetic transport interruption");
                if(mode==Mode.Pause)
                {
                    pause!.Cancel();
                    token.ThrowIfCancellationRequested();
                    throw new InvalidOperationException("Pause did not cancel the request.");
                }
            }
            lock(Requests) Peak=Math.Max(Peak,++active);
            try
            {
                if(delay>0)await Task.Delay(delay,token).ConfigureAwait(false);
                var n=Math.Min(Chunk,Math.Min(size-read,buffer.Length));
                data.AsMemory(from+read,n).CopyTo(buffer);
                Interlocked.Add(ref Bytes,n);
                return n;
            }
            finally { lock(Requests) active--; }
        }

        private sealed class Body(Fake source,int from,int size,bool first) : Stream
        {
            private int offset;
            public override bool CanRead=>true;
            public override bool CanSeek=>false;
            public override bool CanWrite=>false;
            public override long Length=>size;
            public override long Position {get=>offset;set=>throw new NotSupportedException();}
            public override void Flush(){}
            public override long Seek(long offset, SeekOrigin origin)=>throw new NotSupportedException();
            public override void SetLength(long value)=>throw new NotSupportedException();
            public override void Write(byte[] bytes,int offset,int count)=>throw new NotSupportedException();
            public override int Read(byte[] bytes,int start,int count)=>throw new NotSupportedException("Expected async streaming");
            public override Task<int> ReadAsync(byte[] bytes,int start,int count,CancellationToken token)
                =>ReadAsync(bytes.AsMemory(start,count),token).AsTask();
            public override async ValueTask<int> ReadAsync(Memory<byte> buffer,CancellationToken token=default)
            {
                var n=await source.CopyAsync(from,size,offset,first,buffer,token).ConfigureAwait(false);
                offset+=n;
                return n;
            }
        }
    }

    internal static int Run()=>Verify().GetAwaiter().GetResult();

    private static void Check(bool success,string name)
    {
        if(!success)throw new InvalidOperationException("Media transfer: "+name);
        Console.WriteLine("PASS "+name);
    }

    private static async Task VerifyOfflineInstall(string root,byte[] fixture)
    {
        File.WriteAllText(Path.Combine(root,".ir-studio-isolated-test"),"media-transfer");
        Environment.SetEnvironmentVariable("IR_CARD_ISOLATED","1");
        App.ConfigureCardTest();
        if(!App.TestRunUsesIsolatedData ||
           !string.Equals(root,TestWorkspacePaths.ValidateSeededDataDirectory(DatabaseFactory.DataDirectory),StringComparison.OrdinalIgnoreCase))
            throw new InvalidOperationException("Offline installer requires a validated test-only data directory.");
        var supplied=TestWorkspacePaths.ValidatePath(root,Path.Combine(root,"synthetic.zip"));
        File.WriteAllBytes(supplied,fixture);
        var mediaRoot=TestWorkspacePaths.ValidatePath(root,Path.Combine(root,"MediaTools"));
        var build=Path.GetFileNameWithoutExtension(MediaTools.ArchiveName);
        var previous=TestWorkspacePaths.ValidatePath(mediaRoot,Path.Combine(mediaRoot,build));
        if(!MediaTools.IsManaged(previous))throw new InvalidOperationException("Unexpected install target.");
        Directory.CreateDirectory(previous);
        var marker=Path.Combine(previous,"prior.txt");
        File.WriteAllText(marker,"prior");
        var progress=new List<int>();
        try
        {
            await MediaTools.Install(CancellationToken.None,progress.Add,offline:supplied);
            throw new InvalidOperationException("Unpinned archive was installed");
        }
        catch(InvalidDataException e) when(e.Message=="SHA-256") {}
        Check(progress.Count>0 && !progress.Contains(100) && MediaTools.Progress.phase=="failed" &&
            File.ReadAllBytes(supplied).SequenceEqual(fixture) && File.ReadAllText(marker)=="prior" &&
            Directory.GetDirectories(mediaRoot).Length==1 && !Directory.EnumerateFiles(mediaRoot,"*.exe",SearchOption.AllDirectories).Any() &&
            !Directory.EnumerateFiles(mediaRoot,"*.zip",SearchOption.AllDirectories).Any(),
            "offline SHA-256 failure prevents install, retains input and previous directory, removes stage");
    }

    private static async Task<int> Verify()
    {
        using var run=TestRunDirectory.Create("media-transfer");
        run.UseAsDatabaseDirectory();
        DatabaseFactory.Initialize();
        var root=TestWorkspacePaths.ValidatePath(TestWorkspacePaths.ScratchRoot,run.Root);
        var data=new byte[4*1024*1024+37]; // not divisible by four
        new Random(4271).NextBytes(data);
        Check(MediaTransfer.Streams==4,"four configured streams");
        async Task<(Fake Server,double Ms)> Fetch(Mode mode,string group,int delay=0,CancellationTokenSource? stop=null)
        {
            var dir=Directory.CreateDirectory(Path.Combine(root,group)).FullName;
            var prefix=Path.Combine(dir,"fixture");
            var target=Path.Combine(dir,"archive.bin");
            var fake=new Fake(data,mode,delay,stop);
            using var client=new HttpClient(fake){Timeout=Timeout.InfiniteTimeSpan};
            var progress=new ConcurrentQueue<DownloadProgress>();
            var receiver=new MediaTransfer(client,Endpoint,prefix,progress.Enqueue);
            var timer=Stopwatch.StartNew();
            try
            {
                await receiver.Fetch(target,stop?.Token??CancellationToken.None).WaitAsync(TimeSpan.FromSeconds(20));
                if(mode is Mode.Pause or Mode.BadLength or Mode.Oversized or Mode.ShortHeader)
                    throw new InvalidOperationException("Unexpected acceptance: "+mode);
                Check(File.ReadAllBytes(target).SequenceEqual(data),group+" exact ordered data");
                var latest=progress.Last();
                Check(latest.bytes==data.Length && latest.total==data.Length &&
                    progress.All(p=>p.bytes>=0 && p.bytes<=p.total && p.total==data.Length),group+" bounded progress");
                if(mode==Mode.Drop)Check(latest.attempt>=2,"retry count reported");
            }
            catch(OperationCanceledException) when(mode==Mode.Pause&&stop?.IsCancellationRequested==true)
            {
                Check(!File.Exists(target),"cancelled before assembly");
            }
            catch(InvalidDataException) when(mode is Mode.BadLength or Mode.Oversized or Mode.ShortHeader)
            {
                Check(!File.Exists(target)||new FileInfo(target).Length<data.Length,mode+" rejected incomplete payload");
            }
            finally
            {
                timer.Stop();
                Console.WriteLine($"SIMULATED_HTTP case={group}/{mode} requests={fake.Requests.Count} body_bytes={fake.Bytes} max_parallel={fake.Peak} elapsed_ms={timer.Elapsed.TotalMilliseconds:F1}");
            }
            return (fake,timer.Elapsed.TotalMilliseconds);
        }

        const int latency=6;
        var one=await Fetch(Mode.Full,"single",latency);
        Check(one.Server.Requests.Single()==(0,0,200)&&one.Server.Bytes==data.Length&&one.Server.Peak==1,
            "probe returned a complete 200 body once");
        var four=await Fetch(Mode.Range,"parallel",latency);
        var ranges=four.Server.Requests.Skip(1).OrderBy(r=>r.From).ToArray();
        Check(ranges.Length==4 && four.Server.Bytes==data.Length && four.Server.Peak==4 &&
            ranges.Select((r,i)=>r==(data.LongLength*i/4,data.LongLength*(i+1)/4-1,206)).All(x=>x),
            "four concurrent 206 ranges exactly partition an odd length");
        Console.WriteLine(FormattableString.Invariant($"SIMULATED_PERF chunk={Chunk} delay_ms={latency} body_bytes={data.Length} single_ms={one.Ms:F2} four_ms={four.Ms:F2} single_MiB_s={data.Length/1048576d/(one.Ms/1000):F2} four_MiB_s={data.Length/1048576d/(four.Ms/1000):F2} ratio={one.Ms/four.Ms:F2}"));
        var drop=await Fetch(Mode.Drop,"drop");
        Check(drop.Server.Bytes==data.Length && drop.Server.Requests.Any(r=>r.From==Chunk&&r.To==data.LongLength/4-1),
            "retry starts exactly after the first delivered chunk");
        using var stop=new CancellationTokenSource();
        await Fetch(Mode.Pause,"resume",1,stop);
        var parts=Directory.GetFiles(Path.Combine(root,"resume"),"*.part");
        var retained=parts.Sum(p=>new FileInfo(p).Length);
        Check(retained>=Chunk && retained<data.Length,"cancel keeps range fragments");
        var resumed=await Fetch(Mode.Range,"resume");
        Check(resumed.Server.Bytes==data.Length-retained && resumed.Server.Requests.Any(r=>r.From==Chunk),
            "resume reads only the remaining bytes");
        var fallback=Directory.CreateDirectory(Path.Combine(root,"fallback")).FullName;
        File.WriteAllBytes(Path.Combine(fallback,"fixture.0.part"),new byte[Chunk]);
        var ignore=await Fetch(Mode.IgnoreRange,"fallback");
        Check(ignore.Server.Requests.Any(r=>r.From==Chunk&&r.Status==200) &&
            ignore.Server.Requests.Last()==(-1,-1,200) && ignore.Server.Bytes==data.Length &&
            !Directory.EnumerateFiles(fallback,"*.part").Any(),"ignored Range falls back to a full clean single stream");
        await Fetch(Mode.BadLength,"wrong-part-size");
        var oversized=await Fetch(Mode.Oversized,"oversized");
        Check(oversized.Server.Bytes==0,"over-limit probe rejected before reading data");
        await Fetch(Mode.ShortHeader,"short-header");
        await VerifyOfflineInstall(root,data);
        Console.WriteLine("MEDIA_TRANSFER=PASS");
        return 0;
    }
}
