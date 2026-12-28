using System.IO;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using System.Windows.Media.Imaging;

using RI.Infrastructure.Data;
using static RI.DesktopHost.PortableArchive;

namespace RI.DesktopHost;

public sealed partial class DesktopBridge
{
    // A single temporary, in-memory plan belongs to this bridge. Nothing on
    // disk changes until the front end validates and merges the selected work.
    private PortablePlan? _pendingProject;
    private readonly SemaphoreSlim _projectGate = new(1,1);

    private string? PickProject(JsonElement args,string kind,bool save)
    {
        var ext="."+kind;
        var title=global::IRSnap.InterfaceLanguage.English
            ? kind switch {"irart"=>"Sketchbook","irnote"=>"Note",_=>"Book"}
            : kind switch {"irart"=>"画册","irnote"=>"笔记",_=>"书籍"};
        if(args.TryGetProperty("testFile",out var file))
        {
            var name=file.GetString()??"";
            var data=DatabaseFactory.DataDirectory;
            if(!App.TestRunUsesIsolatedData||!File.Exists(Path.Combine(data,".ir-studio-isolated-test"))||
               name!=Path.GetFileName(name)||name.IndexOfAny(Path.GetInvalidFileNameChars())>=0||
               !name.EndsWith(ext,StringComparison.OrdinalIgnoreCase))throw Bad(global::IRSnap.InterfaceLanguage.Text("测试目录不匹配", "Test directory mismatch"));
            var root=TestWorkspacePaths.ValidatePath(data,Path.Combine(data,"PackageTests"));
            Directory.CreateDirectory(root);
            var target=TestWorkspacePaths.ValidatePath(data,Path.Combine(root,name));
            if(save&&File.Exists(target))throw Bad(global::IRSnap.InterfaceLanguage.Text("测试文件重名", "Duplicate test filename"));
            return target;
        }
        Microsoft.Win32.FileDialog dialog;
        if(save)
        {
            var name=String(args,"title")??title;
            foreach(var ch in Path.GetInvalidFileNameChars())name=name.Replace(ch,'_');
            if(name.Length>100)name=name[..100];
            name=name.Trim().TrimEnd('.');
            dialog=new Microsoft.Win32.SaveFileDialog{FileName=(name.Length>0?name:title)+ext,OverwritePrompt=true};
        }
        else dialog=new Microsoft.Win32.OpenFileDialog{CheckFileExists=true};
        dialog.Title=global::IRSnap.InterfaceLanguage.Text(
            (save?"导出":"导入")+title+"工程", (save?"Export ":"Import ")+title+" project");
        dialog.Filter=global::IRSnap.InterfaceLanguage.Text($"IR {title}工程 (*{ext})|*{ext}", $"IR {title} project (*{ext})|*{ext}");
        dialog.DefaultExt=ext;
        dialog.AddExtension=true;
        if(dialog.ShowDialog(_window)!=true)return null;
        var chosen=Path.GetFullPath(dialog.FileName);
        if(!Path.GetExtension(chosen).Equals(ext,StringComparison.OrdinalIgnoreCase))throw Bad(global::IRSnap.InterfaceLanguage.Text("请使用 ", "Use the ")+ext+global::IRSnap.InterfaceLanguage.Text(" 扩展名", " extension"));
        return chosen;
    }

    private async Task<object?> PortableAsync(string method, JsonElement args)
    {
        await _projectGate.WaitAsync();
        try
        {
            if(method is "portableCommit" or "portableCancel")
            {
                var staged=_pendingProject;
                if(staged==null||staged.Token!=RequiredString(args,"token"))throw Bad(global::IRSnap.InterfaceLanguage.Text("导入会话已失效", "Import session expired"));
                _pendingProject=null;
                if(method=="portableCancel")return true;
                var section=RequiredString(args,"section");
                var value=args.GetProperty("value").Clone();
                var positions=args.TryGetProperty("positions",out var pos)?pos.Clone():default;
                await Task.Run(()=>CommitPortable(staged,section,value,positions));
                return true;
            }
            var kind=RequiredString(args,"kind");
            if(kind is not ("irart" or "irnote" or "irbook"))throw Bad(global::IRSnap.InterfaceLanguage.Text("未知作品类型", "Unknown work type"));
            var save=method=="portableExport";
            var path=_window.Dispatcher.Invoke(()=>PickProject(args,kind,save));
            if(path==null)return null;
            var payload=save?args.GetProperty("payload").Clone():default;
            return await Task.Run<object?>(()=>
            {
                var plan=new PortablePlan(this,kind,path,save);
                if(save){plan.Export(payload,path);return path;}
                var document=plan.Import();
                _pendingProject=plan;
                return new {token=plan.Token,payload=document};
            });
        }
        finally{_projectGate.Release();}
    }

    private async Task CommitPortable(PortablePlan plan,string section,JsonElement value,JsonElement positions)
    {
        if(section!=plan.Section||value.ValueKind!=JsonValueKind.Object)throw Bad(global::IRSnap.InterfaceLanguage.Text("工程目标错误", "Invalid project destination"));
        await _uiSettingsWriteLock.WaitAsync().ConfigureAwait(false);
        try
        {
            var settings=ReadUiSettings();
            plan.AssertUnchanged(settings,section);
            settings[section]=plan.AppendOnly(value);
            if(positions.ValueKind!=JsonValueKind.Undefined)
            {
                if(section!="bookshelfV1"||positions.ValueKind!=JsonValueKind.Object)throw Bad(global::IRSnap.InterfaceLanguage.Text("阅读位置错误", "Invalid reading position"));
                plan.AssertUnchanged(settings,"bookPositionsV1");
                if(settings.TryGetValue("bookPositionsV1",out var places))
                    foreach(var pair in places.EnumerateObject())
                        if(!positions.TryGetProperty(pair.Name,out var entry)||!JsonElement.DeepEquals(pair.Value,entry))
                            throw Bad(global::IRSnap.InterfaceLanguage.Text("已有阅读位置发生变化，请重试", "Reading position changed. Try again."));
                settings["bookPositionsV1"]=positions;
            }
            var json=JsonSerializer.Serialize(settings);
            plan.Install(()=>_settings.Set(UiSettingsKey,json));
            if(section=="notebookV1")RegisterNotebookRefImagesFromElement(value);
        }
        finally{_uiSettingsWriteLock.Release();}
    }

    private sealed partial class PortablePlan
    {
        internal string Token { get; }=Guid.NewGuid().ToString("N");
        private readonly DesktopBridge _bridge;
        private readonly string _kind;
        private readonly PortableArchive _archive;
        private readonly bool _save;
        private readonly Dictionary<string,JsonElement> _before;
        private readonly Dictionary<string,byte[]> _writes=new(StringComparer.OrdinalIgnoreCase);
        private readonly Dictionary<string,string> _local=new(StringComparer.Ordinal);
        private readonly HashSet<long> _privateIds=new();
        internal string Section=>_kind=="irnote"?"notebookV1":"bookshelfV1";
        private static string Root=>DatabaseFactory.DataDirectory;
        internal PortablePlan(DesktopBridge bridge,string kind,string path,bool save)
        {
            _bridge=bridge;_kind=kind;_save=save;_before=bridge.ReadUiSettings();
            _archive=save?new PortableArchive():PortableArchive.Open(path,kind);
            if(_before.TryGetValue("privacy",out var privacy)&&privacy.TryGetProperty("privateIds",out var ids))
                foreach(var id in ids.EnumerateArray())_privateIds.Add(id.GetInt64());
        }
        internal void AssertUnchanged(Dictionary<string,JsonElement> current,string section)
        {
            var existed=_before.TryGetValue(section,out var a);
            if(existed!=current.TryGetValue(section,out var b)||existed&&!JsonElement.DeepEquals(a,b))
                throw new IOException(global::IRSnap.InterfaceLanguage.Text("导入期间作品库有变化，请重试。原作品已保留。", "Library changed during import. Original works preserved. Try again."));
        }
        // Merge only new records. The web model can normalize old properties
        // while loading. Keep the original rows and preferences byte-for-value.
        internal JsonElement AppendOnly(JsonElement proposed)
        {
            var hasOld=_before.TryGetValue(Section,out var prior);
            var merged=hasOld?JsonNode.Parse(prior.GetRawText())!.AsObject():new JsonObject();
            if(!hasOld)
                foreach(var pair in proposed.EnumerateObject())
                    merged[pair.Name]=JsonNode.Parse(pair.Value.GetRawText());
            foreach(var field in _kind=="irnote"?new[]{"categories","notes"}:new[]{"books"})
            {
                var rows=hasOld?ListOf(merged,field):new JsonArray();
                var old=rows.Select(r=>Str(Obj(r),"id")).ToHashSet(StringComparer.Ordinal);
                var seen=new HashSet<string>(StringComparer.Ordinal);
                var added=0;
                foreach(var row in proposed.GetProperty(field).EnumerateArray())
                {
                    var id=RequiredString(row,"id");
                    if(!seen.Add(id))throw Bad(global::IRSnap.InterfaceLanguage.Text("重复的作品标识", "Duplicate work ID"));
                    if(old.Contains(id))continue;
                    rows.Add(JsonNode.Parse(row.GetRawText()));
                    added++;
                }
                if(!old.IsSubsetOf(seen)||added==0||field=="books"&&hasOld&&added!=1)
                    throw Bad(global::IRSnap.InterfaceLanguage.Text("作品列表已变化，请重新打开后导入", "List changed. Reopen before importing."));
                if(!hasOld)merged[field]=rows;
            }
            return JsonSerializer.SerializeToElement(merged);
        }

        internal void Export(JsonElement payload,string path)
        {
            var doc=Parse(JsonSerializer.SerializeToUtf8Bytes(payload));
            Adapt(doc);
            _archive.Add("project.json",JsonSerializer.SerializeToUtf8Bytes(doc));
            _archive.Save(path,_kind);
        }
        internal JsonObject Import()
        {
            var doc=Parse(_archive.Read("project.json"));
            Adapt(doc);
            _archive.CheckUsed();
            return doc;
        }

        private static string Str(JsonObject o,string key)=>o[key]?.GetValue<string>()??throw Bad(global::IRSnap.InterfaceLanguage.Text("缺少 ", "Missing ")+key);
        private static JsonArray ListOf(JsonObject o,string key)=>o[key]?.AsArray()??throw Bad(global::IRSnap.InterfaceLanguage.Text("缺少 ", "Missing ")+key);
        private static JsonObject Obj(JsonNode? item)=>item?.AsObject()??throw Bad(global::IRSnap.InterfaceLanguage.Text("记录为空", "Empty record"));
        private static string Uid()=>Guid.NewGuid().ToString("N");
        private void Adapt(JsonObject doc)
        {
            if((int?)doc["version"]!=1)throw Bad(global::IRSnap.InterfaceLanguage.Text("文档版本不支持", "Unsupported document version"));
            if(_kind=="irnote")
            {
                foreach(var node in ListOf(doc,"notes"))
                {
                    var note=Obj(node);
                    if(Str(note,"id").StartsWith("ir-dev-",StringComparison.Ordinal)||
                       new[]{"private","isPrivate","hidden"}.Any(flag=>(bool?)note[flag]==true))
                        throw Bad(global::IRSnap.InterfaceLanguage.Text("内部及私密笔记不参与分享", "Internal and private notes cannot be shared."));
                    var images=ListOf(note,"images");
                    for(var i=0;i<images.Count;i++)images[i]=Photo(Obj(images[i]),true);
                    if(note["pieces"] is not null)
                        foreach(var piece in ListOf(note,"pieces").Select(Obj))
                            if(Str(piece,"kind")=="image"){
                                var source=Obj(piece["source"]);
                                if(source["key"] is JsonValue key && key.GetValue<string>().StartsWith("ref:",StringComparison.Ordinal)){
                                    if(!int.TryParse(key.GetValue<string>().Substring(4),out var slot)||slot<0||slot>=images.Count)
                                        throw Bad("Invalid note image reference");
                                } else piece["source"]=Photo(source,false);
                            }
                }
                return;
            }
            var book=Obj(doc["book"]);
            if(_kind=="irart"){Art(book);return;}
            if(Str(book,"kind")!="book")throw Bad(global::IRSnap.InterfaceLanguage.Text("书籍类型不符", "Wrong book type"));
            if(book["cover"] is JsonObject cover)book["cover"]=Photo(cover,false);
            foreach(var block in ListOf(book,"blocks").Select(Obj))
                if(Str(block,"kind")=="image")block["source"]=Photo(Obj(block["source"]),false);
            if(book["artwork"] is JsonArray art)
                foreach(var page in art.Select(Obj))
                    foreach(var sticker in ListOf(page,"stickers").Select(Obj))
                        sticker["source"]=Photo(Obj(sticker["source"]),false);
        }

        private static byte[] Local(string file,int limit)
        {
            var info=new FileInfo(file);
            if(!info.Exists||info.Length<=0||info.Length>limit||(info.Attributes&FileAttributes.ReparsePoint)!=0)
                throw Bad(global::IRSnap.InterfaceLanguage.Text("依赖文件缺失、超限或为链接 · ", "Dependency missing, oversized or linked · ")+info.Name);
            using var input=File.OpenRead(file);
            if(input.Length>limit)throw Bad(global::IRSnap.InterfaceLanguage.Text("资源过大", "Resource too large"));
            var bytes=new byte[(int)input.Length];
            input.ReadExactly(bytes);
            return bytes;
        }
        private string Source(JsonObject photo,bool note)
        {
            if(photo["assetId"] is JsonValue id)
            {
                var asset=_bridge._library.GetImageById(id.GetValue<long>(),availableOnly:true);
                if(asset==null||asset.Hidden!=0||_privateIds.Contains(asset.Id)||Kind(asset.Extension)!="image")
                    throw Bad(global::IRSnap.InterfaceLanguage.Text("图片缺失、被隐藏或受私密保护，请先替换相应插图", "Illustration missing, hidden or private. Replace it first."));
                return asset.Path;
            }
            if(!note)return NotebookImages.Resolve(Str(photo,"key"))??throw Bad(global::IRSnap.InterfaceLanguage.Text("书籍插图缺失", "Book illustration missing"));
            var path=Str(photo,"path");
            if(!_bridge.IsAllowedNotebookRefImage(path))throw Bad(global::IRSnap.InterfaceLanguage.Text("请重新选择该笔记图片", "Reselect the note image."));
            if(_privateIds.Any(i=>string.Equals(_bridge._library.GetImageById(i)?.Path,path,StringComparison.OrdinalIgnoreCase)))
                throw Bad(global::IRSnap.InterfaceLanguage.Text("私密参考图不参与分享", "Private references cannot be shared."));
            return path;
        }
        private static byte[] Png(byte[] input)
        {
            using var stream=new MemoryStream(input,false);
            var decoder=BitmapDecoder.Create(stream,BitmapCreateOptions.PreservePixelFormat,BitmapCacheOption.None);
            var bitmap=decoder.Frames[0];
            if((long)bitmap.PixelHeight*bitmap.PixelWidth>32000000)throw Bad(global::IRSnap.InterfaceLanguage.Text("插图像素超限", "Illustration exceeds pixel limit"));
            var encoder=new PngBitmapEncoder();
            encoder.Frames.Add(BitmapFrame.Create(bitmap));
            using var output=new MemoryStream(); encoder.Save(output);return output.ToArray();
        }
        private JsonObject Photo(JsonObject photo,bool note)
        {
            var name=note?Path.GetFileName(Str(photo,"name")):"";
            if(_save)
            {
                var path=Source(photo,note);
                var bytes=Local(path,16*MiB);
                var ext=Path.GetExtension(path).ToLowerInvariant();
                if(ext is not (".png" or ".jpg" or ".jpeg" or ".webp"))
                {
                    if(!IsAllowedNotebookRefImageExtension(ext))throw Bad(global::IRSnap.InterfaceLanguage.Text("图片格式不支持", "Unsupported image format"));
                    bytes=Png(bytes);ext=".png";
                }
                NotebookImages.Check(new MemoryStream(bytes,false),ext);
                var key="assets/"+Hash(bytes)+ext;
                if(!_archive.Has(key))_archive.Add(key,bytes);
                return new JsonObject{["resource"]=key,["name"]=name};
            }
            var resource=Str(photo,"resource");
            var extension=Path.GetExtension(resource);
            var destinationKey=(note?"attachment:":"book:")+resource;
            if(!_local.TryGetValue(destinationKey,out var target))
            {
                var bytes=_archive.Read(resource);
                if(resource!="assets/"+Hash(bytes)+extension)throw Bad(global::IRSnap.InterfaceLanguage.Text("图片标识不符", "Image ID mismatch"));
                NotebookImages.Check(new MemoryStream(bytes,false),extension);
                target=Path.Combine(Root,note?"NoteAttachments":"NotebookImages",Uid()+extension);
                _writes.Add(target,bytes);_local.Add(destinationKey,target);
            }
            if(!note)return new JsonObject{["key"]=Path.GetFileName(target)};
            return new JsonObject{["name"]=name.Length==0?"图片"+extension:name,["path"]=target,
                ["external"]=true,["url"]=NotebookRefMediaUrl(target),["thumbUrl"]=NotebookRefMediaUrl(target,360)};
        }

        // Paths are wholly generated locally. A failed settings write rolls
        // back only files created by this import, never existing resources.
        internal void Install(Action persist)
        {
            var added=new List<string>();
            var folders=new List<string>();
            try
            {
                foreach(var (path,data) in _writes)
                {
                    var dir=Path.GetDirectoryName(path)!;
                    var cursor=Root;
                    foreach(var part in Path.GetRelativePath(Root,dir).Split(Path.DirectorySeparatorChar))
                    {
                        cursor=Path.Combine(cursor,part);
                        if(!Directory.Exists(cursor)){Directory.CreateDirectory(cursor);folders.Add(cursor);}
                        if((File.GetAttributes(cursor)&FileAttributes.ReparsePoint)!=0)throw Bad(global::IRSnap.InterfaceLanguage.Text("资源目录为链接", "Linked resource folder"));
                    }
                    if(File.Exists(path))
                    {
                        if((Path.GetExtension(path) is ".png" or ".cube")&&Path.GetFileNameWithoutExtension(path).Length==64&&
                            Hash(Local(path,64*MiB))==Hash(data))continue;
                        throw Bad(global::IRSnap.InterfaceLanguage.Text("已有资源冲突，未覆盖", "Conflicting resource. Nothing overwritten."));
                    }
                    using var stream=new FileStream(path,FileMode.CreateNew,FileAccess.Write,FileShare.None);
                    added.Add(path);stream.Write(data);stream.Flush(true);
                }
                persist();
            }
            catch
            {
                foreach(var path in added)try{File.Delete(path);}catch(IOException){App.Trace("工程导入回滚未完成");}
                foreach(var dir in folders.AsEnumerable().Reverse())try{Directory.Delete(dir,false);}catch(IOException){/* nonempty */}
                throw;
            }
        }
    }
}
