using System.IO;
using System.Runtime.InteropServices;
using RI.Infrastructure.Data;
using RI.Infrastructure.Scanning;
using static IRSnap.InterfaceLanguage;

namespace RI.DesktopHost;

// Paths are discovered on the host. The page can display names and paths, but may
// only use opaque IDs from this live session to navigate or request a preview.
internal sealed class AssetPickerSession
{
    internal sealed record Entry(string Id, string Name, string Kind, string? Role, string Path,
        string[] AncestorIds, string? Url, double? DurationSec, long? Bytes, long? ModifiedMs,
        string? Extension, bool Disabled = false);
    internal sealed record Item(string Id, string Path, string Kind, long Created, long Modified, long Size)
    {
        internal string? Role { get; set; }
        internal bool Directory => Kind == "folder";
        internal bool Virtual => Role == "recent";
        internal bool Root => Role == "drive";
    }

    internal readonly string Id;
    internal readonly CancellationTokenSource Lifetime = new();
    internal CancellationTokenSource PageImages = new();
    internal readonly Dictionary<string,CancellationTokenSource> Requests = new();
    internal readonly SemaphoreSlim StatsSlots = new(2);
    private readonly object gate = new();
    private readonly Dictionary<string,Item> byId = new();
    private readonly Dictionary<string,Item> byPath = new(StringComparer.OrdinalIgnoreCase);
    private readonly List<Item> recent = [];
    private readonly Dictionary<string,double?> durations = new();
    private readonly Dictionary<string,byte[]?> covers = new();
    private readonly Queue<string> coverOrder = new();
    private int coverBytes;
    private readonly List<string> roots = [];
    private readonly HashSet<string> blocked = new(StringComparer.OrdinalIgnoreCase);
    private volatile HashSet<string> disabled = new(StringComparer.OrdinalIgnoreCase);

    internal void RefreshAccess(LibraryRepository library) =>
        disabled=library.GetFolders().Where(item=>!item.IsEnabled&&Local(item.Path))
            .Select(item=>Normalize(item.Path)).ToHashSet(StringComparer.OrdinalIgnoreCase);
    private bool Blocked(string path)=>blocked.Contains(path)||disabled.Contains(path);
    private HashSet<string> chosenPaths = new(StringComparer.OrdinalIgnoreCase);
    private HashSet<string> chosenFolders = new(StringComparer.OrdinalIgnoreCase);
    private string? current;
    private const FileAttributes Excluded = FileAttributes.Hidden | FileAttributes.System | FileAttributes.ReparsePoint;
    private static readonly EnumerationOptions OneLevel = new()
    {
        RecurseSubdirectories = false, IgnoreInaccessible = false, AttributesToSkip = 0
    };
    internal AssetPickerSession(string id) => Id = id;
    internal static bool FileError(Exception e) => e is IOException or UnauthorizedAccessException or System.Security.SecurityException;
    internal static IOException Invalid(string code) => new(code);
    private static string Normalize(string path) => Path.TrimEndingDirectorySeparator(Path.GetFullPath(path));
    private static bool Local(string? path) => path is { Length: >= 3 } && char.IsAsciiLetter(path[0])
        && path[1] == ':' && path[2] == '\\' && path.IndexOf(':',2)<0;
    private static bool Same(string? a,string b) => string.Equals(a,b,StringComparison.OrdinalIgnoreCase);
    private static bool Below(string path,string folder) => path.StartsWith(
        Path.EndsInDirectorySeparator(folder) ? folder : folder + Path.DirectorySeparatorChar,
        StringComparison.OrdinalIgnoreCase);

    [DllImport("shell32.dll")]
    private static extern int SHGetKnownFolderPath(in Guid id, uint flags, IntPtr token, out IntPtr result);
    private static string Downloads()
    {
        var id = new Guid("374DE290-123F-4565-9164-39C4925E467B");
        // DONT_VERIFY prevents the shell from testing a redirected network share.
        var hr = SHGetKnownFolderPath(in id, 0x4000, IntPtr.Zero, out var ptr);
        try { return hr == 0 ? Marshal.PtrToStringUni(ptr) ?? "" : ""; }
        finally { Marshal.FreeCoTaskMem(ptr); }
    }

    internal object Start(LibraryRepository library, CancellationToken token)
    {
        var places = new List<Item>();
        var drives = new List<Item>();
        var test = Environment.GetEnvironmentVariable("IR_ADD_ASSETS_TEST_ROOT");
        if (App.TestRunUsesIsolatedData || !string.IsNullOrEmpty(test) ||
            Environment.GetEnvironmentVariable("IR_ADD_ASSETS_QA")=="1")
        {
            if (!App.TestRunUsesIsolatedData || !Local(test)) throw Invalid("PICKER_DENIED");
            var data = TestWorkspacePaths.ValidateSeededDataDirectory(DatabaseFactory.DataDirectory);
            var root = TestWorkspacePaths.ValidatePath(data,test!);
            if (!Same(Path.GetDirectoryName(root),data) || !Directory.Exists(root) ||
                (File.GetAttributes(root)&Excluded)!=0) throw Invalid("PICKER_DENIED");
            roots.Add(root);
        }
        else
        {
            foreach (var candidate in DriveInfo.GetDrives())
            {
                token.ThrowIfCancellationRequested();
                try
                {
                    if (candidate.DriveType == DriveType.Fixed && candidate.IsReady)
                        roots.Add(candidate.Name);
                }
                catch (Exception e) when (FileError(e)) { }
            }
            foreach (var special in new[] { Environment.SpecialFolder.Windows, Environment.SpecialFolder.ProgramFiles,
                Environment.SpecialFolder.ProgramFilesX86, Environment.SpecialFolder.CommonApplicationData })
            {
                var path = Environment.GetFolderPath(special,Environment.SpecialFolderOption.DoNotVerify);
                if (Local(path)) blocked.Add(Normalize(path));
            }
            blocked.Add(Normalize(DatabaseFactory.DataDirectory));
            blocked.Add(Normalize(AppContext.BaseDirectory));
        }
        RefreshAccess(library);
        foreach (var root in roots)
        {
            if (Blocked(root)) continue;
            var drive = Register(new DirectoryInfo(root),"folder");
            drive.Role = "drive";
            drives.Add(drive);
        }
        if (!App.TestRunUsesIsolatedData)
        {
            var desktop=Environment.GetFolderPath(Environment.SpecialFolder.DesktopDirectory,Environment.SpecialFolderOption.DoNotVerify);
            var pictures=Environment.GetFolderPath(Environment.SpecialFolder.MyPictures,Environment.SpecialFolderOption.DoNotVerify);
            foreach (var (path,role) in new[]{(desktop,"desktop"),(Downloads(),"downloads"),(pictures,"pictures")})
            {
                token.ThrowIfCancellationRequested();
                if (!Local(path)) continue;
                try
                {
                    var dir = CheckPath(path,true);
                    var place = Register(dir,"folder");
                    if (place.Role != null) continue;
                    place.Role = role;
                    places.Add(place);
                }
                catch (Exception e) when (FileError(e)) { }
            }
        }
        var virtualDir = new Item(Guid.NewGuid().ToString("N"),"","folder",0,0,0) {Role="recent"};
        lock(gate) byId.Add(virtualDir.Id,virtualDir);
        var initial = places.FirstOrDefault() ?? drives.FirstOrDefault() ?? virtualDir;
        var list = places.Append(virtualDir).Concat(drives).Select(Describe).ToArray();
        return new {roots=list, initialId=initial.Id};
    }

    // Check every segment from the trusted drive downward. Do not inspect descendants
    // behind an excluded parent, even when an old ID predates a directory replacement.
    private FileSystemInfo CheckPath(string path,bool? folder)
    {
        if (!Local(path) || !Same(Normalize(path),path)) throw Invalid("PICKER_DENIED");
        var root = roots.FirstOrDefault(r => Same(path,r) || Below(path,r)) ?? throw Invalid("PICKER_DENIED");
        var part = root;
        if (Blocked(part)) throw Invalid("PICKER_DENIED");
        if (!Path.EndsInDirectorySeparator(root) && (File.GetAttributes(root)&Excluded)!=0)
            throw Invalid("PICKER_DENIED");
        if (!Same(path,root))
        {
            var tail = Path.GetRelativePath(root,path);
            foreach (var name in tail.Split(Path.DirectorySeparatorChar))
            {
                part = Path.Combine(part,name);
                if (Blocked(part) || (File.GetAttributes(part)&Excluded)!=0)
                    throw Invalid("PICKER_DENIED");
            }
        }
        bool isFolder=folder ?? Directory.Exists(path);
        FileSystemInfo info = isFolder ? new DirectoryInfo(path) : new FileInfo(path);
        if (!info.Exists || (!isFolder && !ImageScanner.Supports(path))) throw Invalid("PICKER_CHANGED");
        return info;
    }

    private FileSystemInfo Revalidate(Item item)
    {
        if (item.Virtual) throw Invalid("PICKER_DENIED");
        var info = CheckPath(item.Path,item.Directory);
        if ((!item.Root && info.CreationTimeUtc.Ticks!=item.Created) ||
            (info is FileInfo file && (file.Length!=item.Size || file.LastWriteTimeUtc.Ticks!=item.Modified)))
            throw Invalid("PICKER_CHANGED");
        return info;
    }

    private Item Register(FileSystemInfo info,string kind)
    {
        var path = Normalize(info.FullName);
        var created = info.CreationTimeUtc.Ticks;
        var modified = info.LastWriteTimeUtc.Ticks;
        var size = info is FileInfo file ? file.Length : 0;
        lock(gate)
        {
            if (byPath.TryGetValue(path,out var existing))
            {
                if (existing.Kind==kind && (existing.Root || existing.Created==created) &&
                    (existing.Directory || (modified==existing.Modified && existing.Size==size)))
                {
                    if(existing.Directory && existing.Modified!=modified)
                    {
                        existing=existing with {Modified=modified};
                        byPath[path]=byId[existing.Id]=existing;
                    }
                    return existing;
                }
                byId.Remove(existing.Id);
            }
            var item = new Item(Guid.NewGuid().ToString("N"),path,kind,created,modified,size);
            byId.Add(item.Id,item);
            byPath[path]=item;
            return item;
        }
    }
    internal Item Get(string id)
    {
        lock(gate) return byId.TryGetValue(id,out var item) ? item : throw Invalid("PICKER_CHANGED");
    }
    private IEnumerable<Item> Parents(Item item)
    {
        if (item.Root || item.Virtual) yield break;
        for(var dir=Directory.GetParent(item.Path);dir!=null;dir=dir.Parent)
        {
            var parent=Register(dir,"folder");
            yield return parent;
            if(parent.Root) yield break;
        }
    }
    private string Thumb(Item item) => $"https://ir-media.local/picker/{Id}/{item.Id}";
    private static string Label(Item item) => item.Virtual ? Text("最近","Recent") :
        item.Root && Path.EndsInDirectorySeparator(item.Path) ? item.Path : Path.GetFileName(item.Path);
    private Entry Describe(Item item)
    {
        double? duration;
        lock(gate)durations.TryGetValue(item.Id,out duration);
        if(duration==null && item.Kind=="audio")
            duration=AudioMetadataReader.TryGetCached(item.Path,item.Size,item.Modified)?.DurationSec;
        if(duration is not >0 || !double.IsFinite(duration.Value))duration=null;
        return new Entry(item.Id,Label(item),item.Kind,item.Role,item.Path,Parents(item).Select(p=>p.Id).ToArray(),
            item.Directory ? null : Thumb(item),duration,item.Directory?null:item.Size,
            item.Virtual?null:new DateTimeOffset(item.Modified,TimeSpan.Zero).ToUnixTimeMilliseconds(),
            item.Directory?null:Path.GetExtension(item.Path));
    }
    private static string? EligibleKind(FileSystemInfo info)
    {
        if ((info.Attributes&Excluded)!=0) return null;
        if (info is DirectoryInfo) return "folder";
        return ImageScanner.Supports(info.FullName) ? DesktopBridge.PickerMediaKind(info.Extension) : null;
    }

    private IEnumerable<(FileSystemInfo Info,string Kind)> Children(DirectoryInfo parent, CancellationToken token, Action? skip=null)
    {
        foreach(var info in parent.EnumerateFileSystemInfos("*",OneLevel))
        {
            token.ThrowIfCancellationRequested();
            var kind=EligibleKind(info);
            if(kind is null || Blocked(info.FullName)) {skip?.Invoke();continue;}
            yield return (info,kind);
        }
    }
    private static string Reason(Exception error) => error is FileNotFoundException or DirectoryNotFoundException ||
        error.Message=="PICKER_CHANGED" ? "changed" : "denied";

    internal object Page(string id,string filter,string query,int offset,string sort,bool? descending,CancellationToken token)
    {
        lock(gate)
        {
            token.ThrowIfCancellationRequested();
            current=null;
        }
        var dir = Get(id);
        if (!dir.Directory) throw Invalid("PICKER_DENIED");
        if (offset<0 || offset>int.MaxValue-37 || query.Length>256 ||
            filter is not ("all" or "image" or "video" or "audio" or "folder") || sort is not ("name" or "modified" or "type" or "size"))
            throw Invalid("PICKER_ARGUMENT");
        int Direction(int primary,int fallback) => primary==0 ? fallback :
            (descending??(sort=="modified")) ? -Math.Sign(primary) : Math.Sign(primary);
        const int pageSize=36;
        var skipped=0;
        var errors=0;
        bool hasMedia=false,hasFolders=false;
        var entries=new List<Entry>(pageSize);
        Entry[] ancestors=[];
        string? reason=dir.Virtual ? "recent" : dir.Root ? "root" : null;
        var hasMore=false;
        try
        {
            if (dir.Virtual)
            {
                Item[] previous;
                lock(gate) previous=recent.ToArray();
                foreach(var item in previous)
                {
                    token.ThrowIfCancellationRequested();
                    try { Revalidate(item); }
                    catch (Exception e) when (FileError(e)) { skipped++;continue; }
                    hasFolders=true;
                    if (offset==0 && Label(item).Contains(query,StringComparison.OrdinalIgnoreCase))
                        entries.Add(Describe(item));
                }
                // The recent view contains only directories. Keep the same
                // name tie-breaker as physical directories, including equal names.
                entries.Sort((a,b)=>{
                    var byName=StringComparer.OrdinalIgnoreCase.Compare(a.Name,b.Name);
                    var primary=sort switch {
                        "modified"=>Nullable.Compare(a.ModifiedMs,b.ModifiedMs),
                        "name"=>byName,
                        _=>0
                    };
                    return Direction(primary,byName);
                });
            }
            else
            {
                var folder=(DirectoryInfo)Revalidate(dir);
                ancestors=Parents(dir).Reverse().Select(Describe).ToArray();
                // A sorted page needs one pass over this level, not a full list of files
                // or metadata for every thumbnail. Keep only the requested prefix + lookahead.
                var order=Comparer<FileSystemInfo>.Create((a,b)=>{
                    if((a is DirectoryInfo)!=(b is DirectoryInfo))return a is DirectoryInfo?-1:1;
                    var byName=StringComparer.OrdinalIgnoreCase.Compare(a.Name,b.Name);
                    var primary=sort switch
                    {
                        "modified" => (a.LastWriteTimeUtc.Ticks/TimeSpan.TicksPerMillisecond)
                            .CompareTo(b.LastWriteTimeUtc.Ticks/TimeSpan.TicksPerMillisecond),
                        "type" when a is FileInfo => StringComparer.OrdinalIgnoreCase.Compare(a.Extension,b.Extension),
                        "size" when a is FileInfo fa && b is FileInfo fb => fa.Length.CompareTo(fb.Length),
                        "name" => byName,
                        _ => 0
                    };
                    return Direction(primary,byName);
                });
                var top=new SortedSet<FileSystemInfo>(order);
                foreach(var (child,kind) in Children(folder,token,()=>skipped++))
                {
                    if(kind=="folder")hasFolders=true;
                    else hasMedia=true;
                    if((kind!="folder" && filter!="all" && kind!=filter) ||
                       !child.Name.Contains(query,StringComparison.OrdinalIgnoreCase))continue;
                    top.Add(child);
                    if(top.Count>offset+pageSize+1)top.Remove(top.Max!);
                }
                hasMore=top.Count>offset+pageSize;
                foreach(var child in top.Skip(offset).Take(pageSize))
                {
                    token.ThrowIfCancellationRequested();
                    var item=Register(child,child is DirectoryInfo?"folder":DesktopBridge.PickerMediaKind(child.Extension));
                    entries.Add(Describe(item));
                }
                if(!hasFolders&&!hasMedia)reason??="empty";
            }
            lock(gate)
            {
                token.ThrowIfCancellationRequested();
                current=dir.Id;
                if(!dir.Virtual && !dir.Root)
                {
                    recent.RemoveAll(item=>Same(item.Path,dir.Path));
                    recent.Insert(0,dir);
                    if(recent.Count>12)recent.RemoveAt(recent.Count-1);
                }
            }
        }
        catch(Exception e) when(FileError(e))
        {
            reason=Reason(e); errors++; entries.Clear(); hasMore=hasFolders=hasMedia=false;
        }
        return new {id,name=Label(dir),path=dir.Path,ancestors,entries,hasMore,reason,hasMedia,hasFolders,skipped,errors};
    }

    internal object Stats(string[] ids,CancellationToken token)
    {
        if(ids.Length>36)throw Invalid("PICKER_ARGUMENT");
        var items=new List<object>();
        foreach(var id in ids.Distinct())
        {
            token.ThrowIfCancellationRequested();
            var item=Get(id);
            if(item.Root||item.Virtual){items.Add(new {id,denied=true});continue;}
            try
            {
                if(item.Kind=="audio")
                {
                    var metadata=Audio(item);
                    token.ThrowIfCancellationRequested();
                    items.Add(new {id,title=metadata.Title,artist=metadata.Artist,
                        durationSec=metadata.DurationSec,hasArtwork=metadata.HasArtwork});
                    continue;
                }
                if(!item.Directory)
                {
                    Revalidate(item);
                    double? durationSec;
                    bool cached;
                    lock(gate)cached=durations.TryGetValue(id,out durationSec);
                    if(!cached)
                    {
                        durationSec=item.Kind switch
                        {
                            "video"=>VideoCardMetadata.Read(item.Path)?.Seconds,
                            _=>null
                        };
                        token.ThrowIfCancellationRequested();
                        Revalidate(item);
                        if(durationSec is not >0 || !double.IsFinite(durationSec.Value))durationSec=null;
                        lock(gate)durations[id]=durationSec;
                    }
                    items.Add(new {id,durationSec});
                    continue;
                }
                var count=0;
                var hasChildren=false;
                var covers=new List<string>(4);
                foreach(var (child,kind) in Children((DirectoryInfo)Revalidate(item),token))
                {
                    if(kind=="folder"){hasChildren=true;continue;}
                    count++;
                    if(covers.Count<4)covers.Add(Thumb(Register(child,kind)));
                }
                items.Add(new {id,count,covers,hasChildren});
            }
            catch(COMException) {items.Add(new {id});}
            catch(Exception e) when(FileError(e)){items.Add(new {id,denied=true});}
        }
        return new {items};
    }

    internal object Availability(string id,CancellationToken token)
    {
        var item=Get(id);
        if(!item.Directory)throw Invalid("PICKER_DENIED");
        if(item.Root || item.Virtual)return new {hasMedia=false,reason=item.Root?"root":"recent"};
        var pending=new Stack<DirectoryInfo>();
        var denied=false;
        try
        {
            pending.Push((DirectoryInfo)Revalidate(item));
            while(pending.TryPop(out var folder))
            {
                token.ThrowIfCancellationRequested();
                try
                {
                    var valid=(DirectoryInfo)CheckPath(folder.FullName,true);
                    foreach(var (child,kind) in Children(valid,token))
                    {
                        if(kind!="folder")return new {hasMedia=true};
                        pending.Push((DirectoryInfo)child);
                    }
                }
                catch(Exception e) when(FileError(e))
                {
                    if(Same(folder.FullName,item.Path))return new {hasMedia=false,reason=Reason(e)};
                    denied=true;
                }
            }
        }
        catch(Exception e) when(FileError(e)){return new {hasMedia=false,reason=Reason(e)};}
        return new {hasMedia=false,reason=denied?"denied":"empty"};
    }

    internal string[] Sources(string[] ids,bool useCurrent,CancellationToken token=default)
    {
        var sources=ids.Distinct().Select(Get).ToArray();
        if(sources.Length==0 || sources.Any(item=>item.Virtual||item.Root))throw Invalid("PICKER_DENIED");
        lock(gate)
            if(useCurrent && (sources.Length!=1 || !sources[0].Directory || sources[0].Id!=current))
                throw Invalid("PICKER_CHANGED");
        foreach(var item in sources)
        {
            token.ThrowIfCancellationRequested();
            Revalidate(item);
            if(item.Directory)
            {
                using var probe=Directory.EnumerateFileSystemEntries(item.Path,"*",OneLevel).GetEnumerator();
                probe.MoveNext();
            }
        }
        var paths=sources.Select(item=>item.Path).ToArray();
        lock(gate)
        {
            chosenPaths=paths.ToHashSet(StringComparer.OrdinalIgnoreCase);
            chosenFolders=sources.Where(item=>item.Directory).Select(item=>item.Path).ToHashSet(StringComparer.OrdinalIgnoreCase);
        }
        return paths;
    }
    internal FileSystemInfo CheckCandidate(string path)
    {
        if(!Local(path))throw Invalid("PICKER_DENIED");
        lock(gate)
        {
            var found=chosenPaths.Contains(path);
            for(var dir=Path.GetDirectoryName(path);!found && !string.IsNullOrEmpty(dir);dir=Path.GetDirectoryName(dir))
                found=chosenFolders.Contains(dir);
            if(!found)throw Invalid("PICKER_DENIED");
        }
        return CheckPath(path,null);
    }
    internal string CandidateId(string path)
    {
        var info=CheckCandidate(path);
        return Register(info,info is DirectoryInfo?"folder":DesktopBridge.PickerMediaKind(info.Extension)).Id;
    }
    private AudioTrackMetadata Audio(Item item)
    {
        if(item.Kind!="audio")throw Invalid("PICKER_DENIED");
        Revalidate(item);
        var metadata=AudioMetadataReader.Read(item.Path);
        Revalidate(item);
        return AudioMetadataReader.WithFilenameFallback(item.Path,metadata);
    }

    internal (AudioTrackMetadata Tags,string? CoverUrl) ReviewAudio(string id)
    {
        var item=Get(id);
        var tags=Audio(item);
        return (tags,tags.HasArtwork?Thumb(item):null);
    }

    internal byte[]? AudioPreview(string id,CancellationToken token)
    {
        var item=Get(id);
        if(item.Kind!="audio")throw Invalid("PICKER_DENIED");
        // Limit repeated cover reads to the active session. Never retain the full embedded payload.
        lock(item)
        {
            token.ThrowIfCancellationRequested();
            Revalidate(item);
            lock(gate)if(covers.TryGetValue(id,out var cached))return cached;
            var metadata=Audio(item);
            byte[]? preview=metadata.HasArtwork?LocalMediaRequests.PickerAudioPreview(item.Path,metadata,token):null;
            token.ThrowIfCancellationRequested();
            Revalidate(item);
            lock(gate)
            {
                covers.Add(id,preview);
                coverOrder.Enqueue(id);
                coverBytes+=preview?.Length??0;
                while(coverOrder.Count>96 || coverBytes>12*1024*1024)
                {
                    var evicted=coverOrder.Dequeue();
                    coverBytes-=covers[evicted]?.Length??0;
                    covers.Remove(evicted);
                }
            }
            return preview;
        }
    }

    internal string ThumbnailSource(string id)
    {
        var item=Get(id);
        if(item.Directory)throw Invalid("PICKER_DENIED");
        Revalidate(item);
        return item.Path;
    }
}
