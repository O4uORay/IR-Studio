using System.IO;
using System.Text.Json;
using RI.Infrastructure.Scanning;
using static IRSnap.InterfaceLanguage;

namespace RI.DesktopHost;

public sealed partial class DesktopBridge
{
    // Sources are supplied by the OS or by a live host-owned picker session.
    // The UI never supplies a raw filesystem path for a commit.
    internal async Task<object?> PickFiles(JsonElement args){
        var picker=new Microsoft.Win32.OpenFileDialog{
            Multiselect=true,CheckFileExists=true,
            Title=Text("选择素材文件","Select media files"),
            Filter=Text("全部支持的素材","Supported media")+"|"+ImageScanner.Filter+"|"+Text("图片","Images")+"|*.jpg;*.jpeg;*.png;*.webp;*.gif;*.bmp;*.tif;*.tiff;*.ico;*.heic;*.heif|"+Text("视频","Videos")+"|*.mp4;*.mov;*.webm;*.mkv;*.avi|"+Text("音频","Audio")+"|*.mp3;*.wav;*.flac;*.m4a;*.ogg|GIF|*.gif"
        };
        return picker.ShowDialog(_window)==true?await PreviewImport(args,picker.FileNames):null;
    }

    private Selection? _selection;
    private static string ScopeKey(long id)=>"IR.ImportScope."+id;
    private string Scope(long id)=>_settings.Get(ScopeKey(id))??"all";

    internal Task<object?> PreviewImport(JsonElement args,string[]? drops)=>PreviewImport(args,drops,null);

    private CancellationTokenSource ScanStop(MixedSnapshot? snapshot,CancellationToken token)
    {
        if(snapshot==null)return CancellationTokenSource.CreateLinkedTokenSource(token);
        lock(_pickerLock)
            return CancellationTokenSource.CreateLinkedTokenSource(token,RequirePicker(snapshot.Session).Lifetime.Token);
    }

    private Action<int,int,int> ScanProgress(ImportState state)
    {
        long last=Environment.TickCount64;
        return (count,skip,err)=>{
            if(Environment.TickCount64-last<150)return;
            last=Environment.TickCount64;
            var progress=state with{Found=count,Skipped=skip,DirectoryErrors=err};
            Volatile.Write(ref _importStatus,progress);
            if(_window is not null)_=_window.Dispatcher.InvokeAsync(()=>_window.ReportImport(progress));
        };
    }

    private async Task<object?> PreviewImport(JsonElement args,string[]? drops,MixedSnapshot? snapshot)
    {
        var id=RequiredString(args,"id");
        if(!Guid.TryParseExact(id,"D",out _))throw new ArgumentException(nameof(id));
        using var stop=ScanStop(snapshot,CancellationToken.None);
        if(Interlocked.CompareExchange(ref _rescanRunning,1,0)!=0)throw new IOException(Text("素材库正在扫描","Library busy"));
        Selection? published=null;
        try {
            var state=new ImportState(id,"",DateTimeOffset.UtcNow.ToUnixTimeMilliseconds()){Phase="scanning"};
            lock(_importSync){
                _importStop=stop;
                Volatile.Write(ref _importStatus,state);
            }
            var resume=snapshot==null?null:String(args,"resumeId");
            var prior=string.IsNullOrEmpty(resume)?null:Volatile.Read(ref _selection);
            if(prior==null)Interlocked.Exchange(ref _selection,null);
            if(drops==null && snapshot==null){
                var picker=new Microsoft.Win32.OpenFolderDialog{
                    Title=Text("选择文件夹，下一步在 IR 预览图片、视频和音频","Choose folder to preview media in IR")};
                if(picker.ShowDialog(_window)!=true)return null;
                drops=[picker.FolderName];
            }
            var token=stop.Token;
            var selection=await Task.Run(()=>{
                if(!string.IsNullOrEmpty(resume)){
                    if(prior==null || prior.Id!=resume || id==resume || prior.Snapshot is not {} old ||
                       old.Session!=snapshot!.Session || !old.SourceIds.SetEquals(PickerIds(args)))throw ChangedPlan();
                    _=Recursive(prior,args);
                    ValidateSnapshot(old,token);
                    return prior with {Id=id};
                }
                var paths=drops??ResolvePickerSources(args,token);
                return CollectImport(id,paths,snapshot,token,ScanProgress(state));
            },token);
            token.ThrowIfCancellationRequested();
            lock(_pickerLock){
                if(snapshot!=null)RequirePicker(snapshot.Session);
                if(!ReferenceEquals(Interlocked.CompareExchange(ref _selection,selection,prior),prior))throw ChangedPlan();
                published=selection;
            }
            var page=await Task.Run(()=>PreviewPage(args,true,token),token);
            token.ThrowIfCancellationRequested();
            published=null;
            return page;
        } catch(OperationCanceledException){return null;}
        finally{
            if(published!=null)Interlocked.CompareExchange(ref _selection,null,published);
            lock(_importSync)_importStop=null;
            Volatile.Write(ref _importStatus,null);
            Interlocked.Exchange(ref _rescanRunning,0);
        }
    }

    private Selection Pending(JsonElement args) {
        var plan=Volatile.Read(ref _selection);
        if(plan==null||plan.Id!=RequiredString(args,"id"))throw ChangedPlan();
        if(plan.Snapshot!=null)RequirePicker(plan.Snapshot.Session);
        return plan;
    }
    private static bool Include(Picked p,bool recursive)=>recursive||p.Direct;

    private static bool Recursive(Selection selection,JsonElement args){
        var recursive=OptionalBool(args,"recursive",true);
        if(selection.Snapshot is {} snapshot && recursive!=snapshot.Recursive)throw ChangedPlan();
        return recursive;
    }
    private string PreviewMediaUrl(string path,string kind){
        if(kind!="image")return MediaUrl(path,null);
        var extension=Path.GetExtension(path);
        if(extension.Equals(".png",StringComparison.OrdinalIgnoreCase)||extension.Equals(".webp",StringComparison.OrdinalIgnoreCase))
            return MediaUrl(path,null)+"&hd=640";
        return MediaUrl(path,320);
    }
    private object PreviewPage(JsonElement args,bool initial=false,CancellationToken token=default){
        var plan=Pending(args);
        var recursive=Recursive(plan,args);
        var filter=String(args,"filter")??"all";
        var offset=args.TryGetProperty("offset",out var n)?Math.Max(0,n.GetInt32()):0;
        var counts=new Dictionary<string,int>{{"image",0},{"audio",0},{"video",0}};
        if(filter is not ("all" or "image" or "video" or "audio"))throw new ArgumentException(nameof(filter));
        var page=new List<object>();
        var matches=new List<int>();
        var eligible=new List<int>();
        int total=0;
        for(int index=0;index<plan.Items.Count;index++){
            token.ThrowIfCancellationRequested();
            var item=plan.Items[index];
            if(!Include(item,recursive))continue;
            var kind=Kind(Path.GetExtension(item.Path));
            eligible.Add(index);counts[kind]++;
            if(filter!="all"&&kind!=filter)continue;
            matches.Add(index);
            if(total++<offset||page.Count>=36)continue;
            var name=Path.GetFileName(item.Path);
            long? bytes=plan.Snapshot?.Files[item.Path].Size;
            // Only the visible review page may request artwork. Keep the original
            // stream separate from the session-scoped thumbnail permission.
            (AudioTrackMetadata? audio,string? coverUrl)=kind=="audio" && plan.Snapshot is {} snapshot
                ? PickerReviewAudio(snapshot.Session,snapshot.Keys[index]) : (null,null);
            page.Add(new {index,kind,name,parent=Path.GetDirectoryName(item.Path),bytes,
                title=audio?.Title,artist=audio?.Artist,durationSec=audio?.DurationSec,coverUrl,
                sameName=plan.DuplicateNames.Contains(name),source=item.Source,
                url=PreviewMediaUrl(item.Path,kind)});
        }
        return new {plan.Id,plan.Skipped,plan.Errors,counts,total,page,offset,recursive,matches,eligible,
            keys=initial?plan.Snapshot?.Keys:null,sources=plan.Snapshot?.Sources,
            editor=plan.Items.All(p=>StaticImage(p.Path))?"Prism":"Cut",
            folder=plan.Items.Any(i=>!i.Loose),name=plan.Items.FirstOrDefault()?.Root??""};
    }

    private static List<Picked> Chosen(Selection plan,JsonElement args){
        var excluded=args.TryGetProperty("excluded",out var x)?x.EnumerateArray().Select(v=>v.GetInt32()).ToHashSet():new HashSet<int>();
        var recursive=Recursive(plan,args);
        if(excluded.Any(i=>i<0 || i>=plan.Items.Count))throw ChangedPlan();
        return plan.Items.Where((p,i)=>!excluded.Contains(i)&&Include(p,recursive))
            .Select(p=>!recursive && p.Pinned && !p.Loose && !StringComparer.OrdinalIgnoreCase.Equals(p.Root,Path.GetDirectoryName(p.Path))
                ? p with{Root=Path.GetDirectoryName(p.Path)!,Loose=true}:p).ToList();
    }
    private async Task<object> EditSelection(JsonElement args){
        var plan=Pending(args);
        if(plan.Snapshot!=null)throw ChangedPlan();
        var paths=Chosen(plan,args).Select(p=>p.Path).ToArray();
        if(paths.Length==0)return false;
        await EditLocal(paths,0);
        _selection=null;
        return true;
    }
    private static async Task<Picked> StoreCopy(Picked item,CancellationToken token){
        var dir=Path.Combine(RI.Infrastructure.Data.DatabaseFactory.DataDirectory,"拖入素材");
        Directory.CreateDirectory(dir);
        if((File.GetAttributes(dir)&FileAttributes.ReparsePoint)!=0)throw new IOException("Linked directory");
        if(string.Equals(Path.GetDirectoryName(item.Path),dir,StringComparison.OrdinalIgnoreCase))return item;
        var name=Path.GetFileNameWithoutExtension(item.Path);
        var ext=Path.GetExtension(item.Path);
        var temp=Path.Combine(dir,Guid.NewGuid().ToString("N")+".partial");
        using var input=File.OpenRead(item.Path);
        byte[]? hash=null;
        try{
            for(int i=0;i<10000;i++){
                token.ThrowIfCancellationRequested();
                var dest=Path.Combine(dir,name+(i==0?"":$" ({i+1})")+ext);
                if(File.Exists(dest)){
                    var info=new FileInfo(dest);
                    if(info.Attributes.HasFlag(FileAttributes.ReparsePoint)||info.Length!=input.Length)continue;
                    if(hash==null){
                        hash=await System.Security.Cryptography.SHA256.HashDataAsync(input,token);
                        input.Position=0;
                    }
                    using var prior=File.OpenRead(dest);
                    var otherHash=await System.Security.Cryptography.SHA256.HashDataAsync(prior,token);
                    if(hash.SequenceEqual(otherHash))return new(dir,dest,true);
                    continue;
                }
                if(Directory.Exists(dest))continue;
                using(var output=File.Open(temp,FileMode.CreateNew,FileAccess.Write,FileShare.None))
                    await input.CopyToAsync(output,131072,token);
                token.ThrowIfCancellationRequested();
                File.Move(temp,dest);
                return new(dir,dest,true);
            }
            throw new IOException("Name conflict");
        }finally{if(File.Exists(temp))File.Delete(temp);}
    }

    private Task<object> ConfirmImport(JsonElement args)
    {
        var plan=Pending(args);
        if(plan.Snapshot is {} snapshot &&
            (String(args,"session")!=snapshot.Session||OptionalBool(args,"copy",false)))throw ChangedPlan();
        return CommitImport(args,plan,null);
    }

    // The only path to a direct mixed import. The picker resolves opaque IDs on
    // the worker. No raw path, copying, or numeric indices from another plan.
    internal Task<object> ImportMixed(JsonElement args)
    {
        if(OptionalBool(args,"copy",false)||args.TryGetProperty("excluded",out _)||
           args.TryGetProperty("resumeId",out _))throw ChangedPlan();
        return CommitImport(args,null,new MixedSnapshot(RequiredString(args,"session"),OptionalBool(args,"recursive",true)));
    }

    private async Task<object> CommitImport(JsonElement args,Selection? pending,MixedSnapshot? direct)
    {
        var id=RequiredString(args,"id");
        if(!Guid.TryParseExact(id,"D",out _))throw new ArgumentException(nameof(id));
        var snapshot=direct??pending?.Snapshot;
        using var stop=new CancellationTokenSource();
        if(Interlocked.CompareExchange(ref _rescanRunning,1,0)!=0)throw new IOException(Text("素材库正在扫描","Library busy"));
        try {
            var initial=new ImportState(id,"",DateTimeOffset.UtcNow.ToUnixTimeMilliseconds()){
                Phase=direct!=null?"scanning":"indexing"};
            lock(_importSync){
                _importStop=stop;
                Volatile.Write(ref _importStatus,initial);
            }
            if(direct!=null)Interlocked.Exchange(ref _selection,null);
            _window?.ReportImport(initial);
            var result=await Task.Run(async ()=>{
                var favorite=OptionalBool(args,"favorite",false);
                var ids=OptionalBool(args,"collectIds",false)?new List<long>():null;
                var state=initial;
                Selection plan;
                List<Picked> selected;
                bool recursive;
                // Revoking a picker aborts pending discovery/validation. Once
                // validated, the island owns cancellation through the last batch.
                using(var scan=ScanStop(snapshot,stop.Token)){
                    try {
                        if(direct!=null){
                            plan=CollectImport(id,ResolvePickerSources(args,scan.Token),direct,scan.Token,ScanProgress(initial),review:false);
                            var omitted=PickerOmissions(args,direct.Session,scan.Token);
                            selected=omitted.Count==0?plan.Items:plan.Items.Where(x=>!omitted.Contains(x.Path)).ToList();
                        }else{
                            plan=pending!;
                            selected=Chosen(plan,args);
                            if(selected.Count==0)throw new InvalidDataException("Empty selection");
                            if(!ReferenceEquals(Interlocked.CompareExchange(ref _selection,null,plan),plan))throw ChangedPlan();
                        }
                        recursive=Recursive(plan,args);
                        state=initial with{Name=plan.Items.FirstOrDefault()?.Root??"",Skipped=plan.Skipped,
                            DirectoryErrors=plan.Errors,Found=selected.Count};
                        if(snapshot!=null)ValidateSnapshot(snapshot,scan.Token);
                        scan.Token.ThrowIfCancellationRequested();
                    }catch(OperationCanceledException){
                        return (Volatile.Read(ref _importStatus)??state) with{Phase="cancelled",
                            Finished=DateTimeOffset.UtcNow.ToUnixTimeMilliseconds(),AssetIds=ids?.ToArray()};
                    }
                }
                if(selected.Count==0)
                    return state with{Phase="completed",Finished=DateTimeOffset.UtcNow.ToUnixTimeMilliseconds(),AssetIds=ids?.ToArray()};
                state=state with{Phase="indexing"};
                Volatile.Write(ref _importStatus,state);
                if(_window is not null)_=_window.Dispatcher.InvokeAsync(()=>_window.ReportImport(state));
                var next=state;
                var partial=selected.Count!=plan.Items.Count(i=>Include(i,recursive));
                if(OptionalBool(args,"copy",false)){
                    foreach(var item in selected){
                        try{
                            var saved=await StoreCopy(item,stop.Token);
                            next=ImportFolder(saved.Root,next with{Phase="indexing",Finished=null},stop.Token,[saved.Path],"files",favorite,ids);
                        }catch(OperationCanceledException){next=next with{Phase="cancelled"};break;}
                        catch(Exception e) when(e is IOException or UnauthorizedAccessException){
                            next=next with{Failed=next.Failed+1,Error=Text("复制失败，请检查空间及权限","Copy failed. Check disk space and access.")};
                        }
                        if(stop.IsCancellationRequested||next.Phase=="failed")break;
                    }
                    return next with{Phase=stop.IsCancellationRequested?"cancelled":next.Added+next.Updated+next.Existing>0?"completed":"failed",AssetIds=ids?.ToArray(),Finished=DateTimeOffset.UtcNow.ToUnixTimeMilliseconds()};
                }
                foreach(var group in selected.GroupBy(i=>i.Root,StringComparer.OrdinalIgnoreCase)){
                    var paths=group.Select(p=>p.Path).ToList();
                    next=ImportFolder(group.Key,next with{Phase="indexing",Finished=null},stop.Token,paths,
                        (partial||group.All(p=>p.Loose))?"files":recursive?"all":"direct",favorite,ids);
                    if(next.Phase is "cancelled" or "failed")break;
                }
                return next with{AssetIds=ids?.ToArray(),Finished=DateTimeOffset.UtcNow.ToUnixTimeMilliseconds()};
            });
            Volatile.Write(ref _importStatus,result);
            return result;
        }catch{
            Volatile.Write(ref _importStatus,null);
            throw;
        }finally{
            lock(_importSync)_importStop=null;
            Interlocked.Exchange(ref _rescanRunning,0);
        }
    }
}
