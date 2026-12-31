using System.IO;
using System.Text.Json;
using Microsoft.Web.WebView2.Core;
using RI.Infrastructure.Imaging;

namespace RI.DesktopHost;

public sealed partial class DesktopBridge
{
    internal const string PickerMediaPrefix="https://ir-media.local/picker/";
    private static readonly TimeSpan PickerTimeout=TimeSpan.FromMinutes(10);
    private readonly object _pickerLock=new();
    private readonly SemaphoreSlim _pickerImages=new(3);
    private AssetPickerSession? _picker;
    private System.Threading.Timer? _pickerTimer;
    private long _pickerTouched;
    internal static string PickerMediaKind(string extension)=>Kind(extension);

    private static string PickerRequestId(JsonElement args)
    {
        var raw=args.GetProperty("requestId");
        var key=raw.ValueKind switch {
            JsonValueKind.String=>raw.GetString(),
            JsonValueKind.Number=>raw.GetRawText(),
            _=>null
        };
        return key is {Length:>0 and <=128}?key:throw AssetPickerSession.Invalid("PICKER_ARGUMENT");
    }

    private static string[] PickerIds(JsonElement args)
    {
        var ids=args.GetProperty("ids");
        if(ids.ValueKind!=JsonValueKind.Array)throw AssetPickerSession.Invalid("PICKER_ARGUMENT");
        return ids.EnumerateArray().Select(v=>v.GetString()??throw AssetPickerSession.Invalid("PICKER_ARGUMENT")).ToArray();
    }

    private void ClosePickerLocked()
    {
        _pickerTimer?.Dispose();
        _pickerTimer=null;
        var old=_picker;
        _picker=null;
        if(old==null)return;
        var plan=Volatile.Read(ref _selection);
        if(plan?.Snapshot?.Session==old.Id)
            Interlocked.CompareExchange(ref _selection,null,plan);
        // Removing the session is synchronous. Run callbacks outside this lock:
        // a cancelled page also takes the lock to unregister its request.
        _=CancelPickerWork(old.PageImages,dispose:true);
        _=CancelPickerWork(old.Lifetime,dispose:true);
    }
    private static async Task CancelPickerWork(CancellationTokenSource source,bool dispose=false)
    {
        try { await source.CancelAsync().ConfigureAwait(false); }
        catch (AggregateException e) { App.Trace("Picker cancellation: "+e.GetType().Name); }
        finally { if(dispose)source.Dispose(); }
    }
    private AssetPickerSession? ActivePickerLocked()
    {
        // A delayed timer must not let a late request revive an expired capability.
        if(_picker!=null && Environment.TickCount64-_pickerTouched>=PickerTimeout.TotalMilliseconds)
            ClosePickerLocked();
        return _picker;
    }
    internal void DisposePicker(){lock(_pickerLock)ClosePickerLocked();}
    private void ExpirePicker(object? session)
    {
        lock(_pickerLock)
        {
            if(!ReferenceEquals(session,_picker))return;
            var left=PickerTimeout-TimeSpan.FromMilliseconds(Environment.TickCount64-_pickerTouched);
            if(left<=TimeSpan.Zero)ClosePickerLocked();
            else _pickerTimer?.Change(left,Timeout.InfiniteTimeSpan);
        }
    }
    private AssetPickerSession RequirePicker(string session)
    {
        lock(_pickerLock)
        {
            var picker=ActivePickerLocked();
            if(picker?.Id!=session)throw AssetPickerSession.Invalid("PICKER_EXPIRED");
            _pickerTouched=Environment.TickCount64;
            return picker;
        }
    }

    internal Task<object> StartPicker(JsonElement args)
    {
        var session=RequiredString(args,"session");
        if(!Guid.TryParseExact(session,"D",out _))throw AssetPickerSession.Invalid("PICKER_ARGUMENT");
        lock(_pickerLock)
        {
            ClosePickerLocked();
            _pickerTouched=Environment.TickCount64;
            _picker=new AssetPickerSession(session);
            _pickerTimer=new System.Threading.Timer(ExpirePicker,_picker,PickerTimeout,Timeout.InfiniteTimeSpan);
            return PickerRequest(session,"@start",false,(picker,token)=>picker.Start(_library,token));
        }
    }
    internal Task<object> ReadPicker(JsonElement args)
        => PickerRequest(RequiredString(args,"session"),PickerRequestId(args),true,(picker,token)=>
            picker.Page(RequiredString(args,"dirId"),String(args,"filter")??"all",
                (String(args,"query")??"").Trim(),args.TryGetProperty("offset",out var at)?at.GetInt32():0,
                String(args,"sort")??"name",args.TryGetProperty("descending",out var desc) &&
                    desc.ValueKind!=JsonValueKind.Null?desc.GetBoolean():null,token));
    internal Task<object> PickerStats(JsonElement args)
        => PickerRequest(RequiredString(args,"session"),PickerRequestId(args),false,(picker,token)=>
            picker.Stats(PickerIds(args),token));
    internal Task<object> PickerAvailability(JsonElement args)
        => PickerRequest(RequiredString(args,"session"),PickerRequestId(args),false,(picker,token)=>
            picker.Availability(RequiredString(args,"dirId"),token));

    private async Task<object> PickerRequest(string session,string id,bool navigating,
        Func<AssetPickerSession,CancellationToken,object> work)
    {
        AssetPickerSession picker;
        CancellationTokenSource stop;
        lock(_pickerLock)
        {
            picker=RequirePicker(session);
            if(navigating)
            {
                foreach(var active in picker.Requests.Values)_=CancelPickerWork(active);
                picker.Requests.Clear();
                var prior=picker.PageImages;
                picker.PageImages=new CancellationTokenSource();
                _=CancelPickerWork(prior,dispose:true);
            }
            if(picker.Requests.ContainsKey(id))throw AssetPickerSession.Invalid("PICKER_BUSY");
            stop=CancellationTokenSource.CreateLinkedTokenSource(picker.Lifetime.Token);
            picker.Requests.Add(id,stop);
        }
        var acquired=false;
        try
        {
            if(!navigating)
            {
                await picker.StatsSlots.WaitAsync(stop.Token).ConfigureAwait(false);
                acquired=true;
            }
            var result=await Task.Run(()=>
            {
                if (navigating) picker.RefreshAccess(_library);
                return work(picker,stop.Token);
            },stop.Token).ConfigureAwait(false);
            stop.Token.ThrowIfCancellationRequested();
            lock(_pickerLock)
                if(!ReferenceEquals(ActivePickerLocked(),picker))throw AssetPickerSession.Invalid("PICKER_EXPIRED");
            return result;
        }
        catch(OperationCanceledException) when(stop.IsCancellationRequested)
        { throw new OperationCanceledException("PICKER_CANCELLED"); }
        catch(Exception e) when(AssetPickerSession.FileError(e)&&!e.Message.StartsWith("PICKER_",StringComparison.Ordinal))
        { throw AssetPickerSession.Invalid("PICKER_DENIED"); }
        finally
        {
            if(acquired)picker.StatsSlots.Release();
            lock(_pickerLock)
            {
                if(picker.Requests.TryGetValue(id,out var current)&&current==stop)picker.Requests.Remove(id);
            }
            stop.Dispose();
        }
    }
    internal bool CancelPicker(JsonElement args)
    {
        lock(_pickerLock)
        {
            var picker=ActivePickerLocked();
            if(picker?.Id!=RequiredString(args,"session") ||
                !picker.Requests.TryGetValue(PickerRequestId(args),out var stop))return false;
            _=CancelPickerWork(stop);
            return true;
        }
    }
    internal bool EndPicker(JsonElement args)
    {
        lock(_pickerLock)
        {
            if(ActivePickerLocked()?.Id!=RequiredString(args,"session"))return false;
            ClosePickerLocked();
            return true;
        }
    }

    internal string[] ResolvePickerSources(JsonElement args,CancellationToken token=default)
    {
        token.ThrowIfCancellationRequested();
        var picker=RequirePicker(RequiredString(args,"session"));
        picker.RefreshAccess(_library);
        return picker.Sources(PickerIds(args),OptionalBool(args,"current",false),token);
    }

    private HashSet<string> PickerOmissions(JsonElement args,string session,CancellationToken token)
    {
        var omitted=new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        if(!args.TryGetProperty("omitted",out var ids))return omitted;
        var picker=RequirePicker(session);
        foreach(var id in ids.EnumerateArray()){
            token.ThrowIfCancellationRequested();
            var item=picker.Get(id.GetString()??throw ChangedPlan());
            if(item.Directory)throw ChangedPlan();
            omitted.Add(item.Path);
        }
        return omitted;
    }
    internal void RefreshPickerAccess(string session)=>RequirePicker(session).RefreshAccess(_library);
    internal string ResolvePickerEntryId(string session,string path)=>RequirePicker(session).CandidateId(path);
    internal bool IsPickerCandidate(string session,string path)
    {
        var picker=RequirePicker(session);
        try { picker.CheckCandidate(path);return true; }
        catch(Exception e) when(AssetPickerSession.FileError(e)) { return false; }
    }
    internal (AudioTrackMetadata Tags,string? CoverUrl) PickerReviewAudio(string session,string id)
        => RequirePicker(session).ReviewAudio(id);
    internal CancellationToken PickerPageToken(string uri)
    {
        lock(_pickerLock)
            return ActivePickerLocked() is {} picker && uri.StartsWith(PickerMediaPrefix+picker.Id+"/",StringComparison.Ordinal)
                ? picker.PageImages.Token : new CancellationToken(canceled:true);
    }
    internal bool PickerOwnsView(CoreWebView2 web) => _window!=null &&
        ReferenceEquals(_window.WebView.CoreWebView2,web) && web.Source==EmbeddedWebPage.Origin+"/index.html";

    // Only GET image requests from the trusted workbench reach this method. Never
    // hand a raw stream, filename, or caller-supplied query to the generic media route.
    internal async Task<byte[]?> PickerImage(string uri,CancellationToken lifetime)
    {
        if(!uri.StartsWith(PickerMediaPrefix,StringComparison.Ordinal))return null;
        var parts=uri[PickerMediaPrefix.Length..].Split('/');
        if(parts.Length!=2||!Guid.TryParseExact(parts[0],"D",out _)||!Guid.TryParseExact(parts[1],"N",out _))return null;
        AssetPickerSession picker;
        CancellationTokenSource linked;
        lock(_pickerLock)
        {
            if(ActivePickerLocked() is not {} active || active.Id!=parts[0])return null;
            picker=active;
            linked=CancellationTokenSource.CreateLinkedTokenSource(lifetime,picker.PageImages.Token);
        }
        using(linked)
        {
            var token=linked.Token;
            await _pickerImages.WaitAsync(token).ConfigureAwait(false);
            try
            {
                return await Task.Run<byte[]?>(async ()=>
                {
                    var source=picker.ThumbnailSource(parts[1]);
                    if(IsRecycling(source))return null;
                    if(Kind(Path.GetExtension(source))=="audio")return picker.AudioPreview(parts[1],token);
                    if(Path.GetExtension(source).ToLowerInvariant() is ".png" or ".webp")
                    {
                        var preview=await LocalMediaRequests.PickerAlphaPreview(
                            ()=>picker.ThumbnailSource(parts[1]), token).ConfigureAwait(false);
                        picker.ThumbnailSource(parts[1]);
                        token.ThrowIfCancellationRequested();
                        return preview;
                    }
                    const int edge=240;
                    var cached=Kind(Path.GetExtension(source))=="image"
                        ? _thumbnails.GetOrCreateThumbnail(source,edge,true,token)
                        : _thumbnails.GetOrCreateMediaThumbnail(source,edge,true,token);
                    if(cached==null || new FileInfo(cached).Length is <4 or >WicThumbnailService.MaxCachedThumbnailBytes)return null;
                    token.ThrowIfCancellationRequested();
                    var bytes=File.ReadAllBytes(cached);
                    picker.ThumbnailSource(parts[1]);
                    token.ThrowIfCancellationRequested();
                    return bytes.Length>=4&&bytes[0]==0xff&&bytes[1]==0xd8?bytes:null;
                },token).ConfigureAwait(false);
            }
            finally { _pickerImages.Release(); }
        }
    }
}
