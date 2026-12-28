using System.IO;
using System.Text.Json;
using RI.Infrastructure.Scanning;
using static IRSnap.InterfaceLanguage;

namespace RI.DesktopHost;

public sealed partial class DesktopBridge
{
    // Only the native picker or WebView2 file objects can start a preview.
    // The UI never supplies a raw filesystem path for a commit.
    internal async Task<object?> PickFiles(JsonElement args){
        var picker=new Microsoft.Win32.OpenFileDialog{
            Multiselect=true,CheckFileExists=true,
            Title=Text("选择素材文件","Select media files"),
            Filter=Text("全部支持的素材","Supported media")+"|"+ImageScanner.Filter+"|"+Text("图片","Images")+"|*.jpg;*.jpeg;*.png;*.webp;*.gif;*.bmp;*.tif;*.tiff;*.ico;*.heic;*.heif|"+Text("视频","Videos")+"|*.mp4;*.mov;*.webm;*.mkv;*.avi|"+Text("音频","Audio")+"|*.mp3;*.wav;*.flac;*.m4a;*.ogg|GIF|*.gif"
        };
        return picker.ShowDialog(_window)==true?await PreviewImport(args,picker.FileNames):null;
    }

    private sealed record Picked(string Root,string Path,bool Loose);
    private sealed record Selection(string Id,List<Picked> Items, int Skipped, int Errors);
    private Selection? _selection;
    private static string ScopeKey(long id)=>"IR.ImportScope."+id;
    private string Scope(long id)=>_settings.Get(ScopeKey(id))??"all";

    internal async Task<object?> PreviewImport(JsonElement args,string[]? drops)
    {
        var id=RequiredString(args,"id");
        if(!Guid.TryParseExact(id,"D",out _))throw new ArgumentException(nameof(id));
        if(Interlocked.CompareExchange(ref _rescanRunning,1,0)!=0)throw new IOException(Text("素材库正在扫描","Library busy"));
        using var stop=new CancellationTokenSource();
        try {
            _selection=null;
            lock(_importSync)_importStop=stop;
            var state=new ImportState(id,"",DateTimeOffset.UtcNow.ToUnixTimeMilliseconds()){Phase="scanning"};
            Volatile.Write(ref _importStatus,state);
            if(drops==null){
                var picker=new Microsoft.Win32.OpenFolderDialog{
                    Title=Text("选择文件夹，下一步在 IR 预览图片、视频和音频","Choose folder to preview media in IR")};
                if(picker.ShowDialog(_window)!=true)return null;
                drops=[picker.FolderName];
            }
            var candidates=drops;
            var selection=await Task.Run(()=>{
                var items=new List<Picked>();
                var seen=new HashSet<string>(StringComparer.OrdinalIgnoreCase);
                int skipped=0,errors=0;
                long last=Environment.TickCount64;
                void Report(int count,int skip,int err){
                    if(Environment.TickCount64-last<150)return;
                    last=Environment.TickCount64;
                    var progress=state with{Found=items.Count+count,Skipped=skipped+skip,DirectoryErrors=errors+err};
                    Volatile.Write(ref _importStatus,progress);
                    _=_window.Dispatcher.InvokeAsync(()=>_window.ReportImport(progress));
                }
                foreach(var raw in candidates){
                    stop.Token.ThrowIfCancellationRequested();
                    if(!Path.IsPathFullyQualified(raw)||raw.StartsWith(@"\\")||raw.StartsWith("//")){skipped++;continue;}
                    var p=Path.TrimEndingDirectorySeparator(Path.GetFullPath(raw));
                    try {
                        var attributes=File.GetAttributes(p);
                        if((attributes&(FileAttributes.ReparsePoint|FileAttributes.Hidden|FileAttributes.System))!=0){skipped++;continue;}
                        if(Directory.Exists(p)){
                            var paths=_scanner.ScanImport(p,stop.Token,Report,out var counts);
                            skipped+=counts.Skipped;errors+=counts.Errors;
                            foreach(var f in paths)if(seen.Add(f))items.Add(new(p,f,false));
                        }else if(ImageScanner.Supports(p)&&seen.Add(p))items.Add(new(Path.GetDirectoryName(p)!,p,true));
                        else skipped++;
                    }catch(Exception ex) when(ex is IOException or UnauthorizedAccessException){errors++;}
                }
                stop.Token.ThrowIfCancellationRequested();
                return new Selection(id,items,skipped,errors);
            });
            _selection=selection;
            return PreviewPage(args);
        } catch(OperationCanceledException){return null;}
        finally{
            lock(_importSync)_importStop=null;
            Volatile.Write(ref _importStatus,null);
            Interlocked.Exchange(ref _rescanRunning,0);
        }
    }

    private Selection Pending(JsonElement args) => _selection is {} plan && plan.Id==RequiredString(args,"id")
        ? plan : throw new IOException(Text("预览已失效，请重新选择","Preview expired. Select again."));
    private static bool Include(Picked p,bool recursive) => recursive||p.Loose||
        string.Equals(p.Root,Path.GetDirectoryName(p.Path),StringComparison.OrdinalIgnoreCase);
    private object PreviewPage(JsonElement args){
        var plan=Pending(args);
        var recursive=OptionalBool(args,"recursive",true);
        var filter=String(args,"filter")??"all";
        var offset=args.TryGetProperty("offset",out var n)?Math.Max(0,n.GetInt32()):0;
        var counts=new Dictionary<string,int>{{"image",0},{"audio",0},{"video",0}};
        var page=new List<object>();
        var matches=new List<int>();
        var eligible=new List<int>();
        int total=0;
        for(int index=0;index<plan.Items.Count;index++){
            var item=plan.Items[index];
            if(!Include(item,recursive))continue;
            var kind=Kind(Path.GetExtension(item.Path));
            eligible.Add(index);counts[kind]++;
            if(filter!="all"&&kind!=filter)continue;
            matches.Add(index);
            if(total++<offset||page.Count>=36)continue;
            page.Add(new {index,kind,name=Path.GetFileName(item.Path),url=MediaUrl(item.Path,kind=="image"?240:null)});
        }
        return new {plan.Id,plan.Skipped,plan.Errors,counts,total,page,offset,recursive,matches,eligible,
            editor=plan.Items.All(p=>StaticImage(p.Path))?"Prism":"Cut",
            folder=plan.Items.Any(i=>!i.Loose),name=plan.Items.FirstOrDefault()?.Root??""};
    }

    private static List<Picked> Chosen(Selection plan,JsonElement args){
        var excluded=args.TryGetProperty("excluded",out var x)?x.EnumerateArray().Select(v=>v.GetInt32()).ToHashSet():new HashSet<int>();
        var recursive=OptionalBool(args,"recursive",true);
        return plan.Items.Where((p,i)=>!excluded.Contains(i)&&Include(p,recursive)).ToList();
    }
    private async Task<object> EditSelection(JsonElement args){
        var plan=Pending(args);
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

    private async Task<object> ConfirmImport(JsonElement args){
        var plan=Pending(args);
        var selected=Chosen(plan,args);
        if(selected.Count==0)throw new InvalidDataException("Empty selection");
        if(Interlocked.CompareExchange(ref _rescanRunning,1,0)!=0)throw new IOException(Text("素材库正在扫描","Library busy"));
        _selection=null;
        using var stop=new CancellationTokenSource();
        try {
            lock(_importSync)_importStop=stop;
            var recursive=OptionalBool(args,"recursive",true);
            var favorite=OptionalBool(args,"favorite",false);
            var ids=OptionalBool(args,"collectIds",false)?new List<long>():null;
            var state=new ImportState(plan.Id,plan.Items.FirstOrDefault()?.Root??"",DateTimeOffset.UtcNow.ToUnixTimeMilliseconds())
                {Phase="indexing",Skipped=plan.Skipped,DirectoryErrors=plan.Errors,Found=selected.Count};
            Volatile.Write(ref _importStatus,state);
            _window.ReportImport(state);
            var result=await Task.Run(async ()=>{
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
        }finally{
            lock(_importSync)_importStop=null;
            Interlocked.Exchange(ref _rescanRunning,0);
        }
    }
}

