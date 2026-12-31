using System.IO;
using System.Text.Json;
using RI.Infrastructure.Scanning;
using static IRSnap.InterfaceLanguage;

namespace RI.DesktopHost;

public sealed partial class DesktopBridge
{
    // The nearest selected folder owns indexing. An explicit pick remains
    // independent of that folder and survives switching recursive mode off.
    private sealed record Picked(string Root, string Path, bool Loose, bool Pinned = false)
    {
        public bool Direct => Loose || Pinned || StringComparer.OrdinalIgnoreCase.Equals(Root,System.IO.Path.GetDirectoryName(Path));
        public string Source => Loose ? "explicit" : Pinned ? "both" : "folder";
    }

    private sealed record Selection(string Id,List<Picked> Items,int Skipped,int Errors,
        MixedSnapshot? Snapshot, HashSet<string> DuplicateNames);

    // Keep stamps and session handles only for the lifetime of the current
    // preview. Nothing returned to the web page accepts a path for a write.
    private sealed class MixedSnapshot(string session, bool recursive)
    {
        internal readonly string Session=session;
        internal readonly bool Recursive=recursive;
        internal readonly Dictionary<string,long> Directories=new(StringComparer.OrdinalIgnoreCase);
        internal readonly Dictionary<string,(long Modified,long Size)> Files=new(StringComparer.OrdinalIgnoreCase);
        internal readonly List<object> Sources=[];
        internal readonly HashSet<string> SourceIds=new(StringComparer.Ordinal);
        internal readonly List<string> Keys=[];
    }
    private static IOException ChangedPlan() => new(Text("预览已失效，请重新选择","Preview expired. Select again."));

    private Selection CollectImport(string id,string[] candidates,MixedSnapshot? snapshot,CancellationToken token,
        Action<int,int,int> progress,bool review=true)
    {
        var byPath = new Dictionary<string,Picked>(StringComparer.OrdinalIgnoreCase);
        int skipped=0,errors=0;
        void Add(string root,string file,bool direct)
        {
            token.ThrowIfCancellationRequested();
            if(byPath.TryGetValue(file,out var prior)){
                if(direct) byPath[file]=prior with {Pinned=true};
                else if(prior.Loose || prior.Root.Length<root.Length)
                    byPath[file]=new(root,file,false,prior.Pinned||prior.Loose);
                return;
            }
            if(snapshot!=null){
                var info=new FileInfo(file);
                if(!info.Exists || !IsPickerCandidate(snapshot.Session,file))throw ChangedPlan();
                snapshot.Files.Add(file,(info.LastWriteTimeUtc.Ticks,info.Length));
            }
            byPath.Add(file,new(root,file,direct,direct));
        }
        bool Visit(DirectoryInfo dir)
        {
            if(snapshot==null)return true;
            if(!IsPickerCandidate(snapshot.Session,dir.FullName))return false;
            // Skip nested scans if the parent already supplied this subtree.
            return snapshot.Directories.TryAdd(dir.FullName,dir.LastWriteTimeUtc.Ticks);
        }
        var unique=candidates.Distinct(StringComparer.OrdinalIgnoreCase);
        if(snapshot!=null)unique=unique.OrderBy(p=>p,StringComparer.OrdinalIgnoreCase);
        foreach(var raw in unique){
            token.ThrowIfCancellationRequested();
            if(!Path.IsPathFullyQualified(raw)||raw.StartsWith(@"\\")||raw.StartsWith("//")){skipped++;continue;}
            var p=Path.TrimEndingDirectorySeparator(Path.GetFullPath(raw));
            try{
                var attributes=File.GetAttributes(p);
                if((attributes&(FileAttributes.ReparsePoint|FileAttributes.Hidden|FileAttributes.System))!=0){skipped++;continue;}
                var folder=attributes.HasFlag(FileAttributes.Directory);
                if(snapshot!=null && review){
                    var sourceId=ResolvePickerEntryId(snapshot.Session,p);
                    snapshot.SourceIds.Add(sourceId);
                    snapshot.Sources.Add(new {id=sourceId,name=Path.GetFileName(p),
                        kind=folder?"folder":Kind(Path.GetExtension(p))});
                }
                if(folder){
                    var paths=_scanner.ScanImport(p,token,(n,s,e)=>progress(byPath.Count+n,skipped+s,errors+e),
                        out var counts,snapshot?.Recursive??true,snapshot==null?null:Visit);
                    skipped+=counts.Skipped;
                    errors+=counts.Errors;
                    foreach(var f in paths)Add(p,f,false);
                }else if(ImageScanner.Supports(p))Add(Path.GetDirectoryName(p)!,p,true);
                else skipped++;
            }catch(Exception ex) when(ex is IOException or UnauthorizedAccessException){
                if(snapshot!=null)throw ChangedPlan();
                errors++;
            }
        }
        var items=byPath.Values.ToList();
        // A direct submission has no preview page or per-file UI capabilities.
        if(!review)return new Selection(id,items,skipped,errors,snapshot,[]);
        var names=new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        var duplicates=new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        foreach(var item in items){
            token.ThrowIfCancellationRequested();
            var name=Path.GetFileName(item.Path);
            if(!names.Add(name))duplicates.Add(name);
            if(snapshot!=null)snapshot.Keys.Add(ResolvePickerEntryId(snapshot.Session,item.Path));
        }
        return new Selection(id,items,skipped,errors,snapshot,duplicates);
    }

    private void ValidateSnapshot(MixedSnapshot snapshot,CancellationToken token)
    {
        RefreshPickerAccess(snapshot.Session);
        foreach(var (path,stamp) in snapshot.Directories){
            token.ThrowIfCancellationRequested();
            if(!IsPickerCandidate(snapshot.Session,path)||Directory.GetLastWriteTimeUtc(path).Ticks!=stamp)throw ChangedPlan();
        }
        foreach(var (path,stamp) in snapshot.Files){
            token.ThrowIfCancellationRequested();
            var info=new FileInfo(path);
            if(!IsPickerCandidate(snapshot.Session,path)||!info.Exists||
               info.LastWriteTimeUtc.Ticks!=stamp.Modified||info.Length!=stamp.Size)throw ChangedPlan();
        }
    }

    internal Task<object?> PreviewMixed(JsonElement args) =>
        PreviewImport(args,null,new MixedSnapshot(RequiredString(args,"session"),OptionalBool(args,"recursive",true)));
}
