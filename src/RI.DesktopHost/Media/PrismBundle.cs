using System.IO;
using System.Text.Json;
using RI.Infrastructure.Data;
using static RI.DesktopHost.PortableArchive;
using static IRSnap.InterfaceLanguage;

namespace RI.DesktopHost;

// Archive entry names are never used as filesystem paths. The original, editable
// recipe and keyed bitmaps travel together. No app settings, host paths or gallery DB.
internal static class PrismBundle
{
    private static Dictionary<string,bool> References(JsonElement recipe){
        var result=new Dictionary<string,bool>();
        void Visit(JsonElement node){
            if(node.ValueKind==JsonValueKind.Array){foreach(var item in node.EnumerateArray())Visit(item);return;}
            if(node.ValueKind!=JsonValueKind.Object)return;
            foreach(var field in node.EnumerateObject()){
                if(field.Value.ValueKind==JsonValueKind.String){
                    var value=field.Value.GetString()!;
                    if(field.Name=="imageDataUrl"&&value.Length>0&&!value.StartsWith("data:image/png;base64,",StringComparison.Ordinal))
                        throw Bad("legacy image");
                    if(field.Name is "imageKey" or "baseKey" or "lutId" && value.Length>0){
                        if(!CreativeResources.ValidKey(value))throw Bad("asset ID");
                        result[value]=field.Name=="lutId";
                    }
                }else Visit(field.Value);
            }
        }
        Visit(recipe);return result;
    }
    private static string Entry(string id,bool lut)=>"assets/"+id+(lut?".cube":".png");
    internal static void Pack(string path,string file,string sourceVersion,JsonElement recipe){
        ImageEditorStorage.ValidatePortableRecipe(recipe);
        var archive=new PortableArchive();
        var ext=Path.GetExtension(file).ToLowerInvariant();
        if(!ImageEditorStorage.Supports(ext)||ImageEditorStorage.ReadSourceVersion(file)!=sourceVersion)
            throw Bad(Text("原图有改动","Source changed"));
        void Add(string name,string hash,string source){
            if(archive.Has(name))return;
            if(new FileInfo(source).Length>64*MiB)throw Bad("64 MiB");
            var bytes=File.ReadAllBytes(source);
            if(Hash(bytes)!=hash)throw Bad("asset hash");
            archive.Add(name,bytes);
        }
        Add("assets/"+sourceVersion+ext,sourceVersion,file);
        foreach(var (key,lut) in References(recipe))
            Add(Entry(key,lut),key,lut?ImageEditorStorage.LutPath(key,false):CreativeResources.Locate(key));
        archive.Add("project.json",JsonSerializer.SerializeToUtf8Bytes(new{version=1,ext,sourceVersion,recipe}));
        archive.Save(path,"irprism",false);
    }
    internal static string Unpack(string path){
        var archive=Open(path,"irprism");
        var data=archive.Read("project.json");
        if(data.Length>5*MiB)throw Bad("project.json");
        Parse(data);
        using var document=JsonDocument.Parse(data);
        var root=document.RootElement;
        var ext=root.GetProperty("ext").GetString()!;
        var id=root.GetProperty("sourceVersion").GetString()!;
        if(root.GetProperty("version").GetInt32()!=1||!CreativeResources.ValidKey(id)||!ImageEditorStorage.Supports(ext))throw Bad("IR Prism");
        var source=archive.Read("assets/"+id+ext);
        if(Hash(source)!=id)throw Bad("image");
        var recipe=root.GetProperty("recipe");
        ImageEditorStorage.ValidatePortableRecipe(recipe);
        var assets=References(recipe);
        foreach(var (key,lut) in assets)if(Hash(archive.Read(Entry(key,lut)))!=key)throw Bad("asset");
        archive.CheckUsed();
        // Retain the original .irprism as an immutable snapshot. Opening the same
        // snapshot again also finds any more recent local autosaved recipe.
        var dir=Path.Combine(DatabaseFactory.DataDirectory,"PrismProjects");
        Directory.CreateDirectory(dir);
        if(File.GetAttributes(dir).HasFlag(FileAttributes.ReparsePoint))throw Bad("folder");
        foreach(var (key,lut) in assets){
            var content=archive.Read(Entry(key,lut));
            if(lut)ImageEditorStorage.StorePortableLut(key,content);
            else CreativeResources.Store("data:image/png;base64,"+Convert.ToBase64String(content));
        }
        var destination=Path.Combine(dir,"IR-"+Hash(data)+ext);
        if(!File.Exists(destination)){
            var temp=destination+"."+Guid.NewGuid().ToString("N")+".tmp";
            try{File.WriteAllBytes(temp,source);File.Move(temp,destination,false);}
            finally{if(File.Exists(temp))File.Delete(temp);}
        }
        if(File.GetAttributes(destination).HasFlag(FileAttributes.ReparsePoint)||ImageEditorStorage.ReadSourceVersion(destination)!=id)
            throw Bad("source");
        if(!ImageEditorStorage.Load(destination,id,out _).HasValue)
            ImageEditorStorage.Save(destination,id,"absent",recipe);
        return destination;
    }
}
public sealed partial class DesktopBridge
{
    private async Task OpenPrismProject(string path){
        var source=await Task.Run(()=>PrismBundle.Unpack(path));
        var asset=LocalPrismAsset(source)??throw new FileNotFoundException();
        await _window.OpenPrismWindow(JsonSerializer.SerializeToElement(new{asset,projectName=Path.GetFileName(path)}));
    }
    private async Task<string?> ExportPrismProject(JsonElement args){
        string destination;
        if(App.TestRunUsesIsolatedData&&args.TryGetProperty("testName",out var name)){
            var file=name.GetString()??"";
            if(file!=Path.GetFileName(file)||file.IndexOfAny(Path.GetInvalidFileNameChars())>=0)throw new InvalidDataException();
            var data=DatabaseFactory.DataDirectory;
            destination=TestWorkspacePaths.ValidatePath(data,Path.Combine(data,file));
        }else{
            var dialog=new Microsoft.Win32.SaveFileDialog{Title=Text("导出完整工程（包含原图与图层）","Export project including original and layers"),
                FileName=Path.GetFileNameWithoutExtension(RequiredString(args,"filePath"))+".irprism",
                DefaultExt=".irprism",Filter="IR Prism|*.irprism",OverwritePrompt=false,AddExtension=true};
            if(dialog.ShowDialog(_window.ActiveEditorOwner())!=true)return null;
            destination=dialog.FileName;
        }
        if(!destination.EndsWith(".irprism",StringComparison.OrdinalIgnoreCase)||File.Exists(destination))
            throw new IOException(Text("请选择未被占用的 .irprism 文件名","Choose an unused .irprism file name"));
        var source=ResolveImageEditorSource(args);
        await Task.Run(()=>PrismBundle.Pack(destination,source,RequiredString(args,"sourceVersion"),args.GetProperty("recipe")));
        return destination;
    }
}
