using System.IO;
using System.IO.Compression;
using System.Security.Cryptography;
using System.Text.Json;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;

namespace RI.DesktopHost;

// IR portable v1. ZIP is only a transport: no entry name is ever used as
// a destination path. The manifest is checked before any files are installed.
internal sealed class PortableArchive
{
    internal const int MiB = 1024 * 1024;
    private const int Total = 256 * MiB, MaxEntries = 2048;
    private readonly Dictionary<string,byte[]> _entries = new(StringComparer.Ordinal);
    private readonly HashSet<string> _used = new(StringComparer.Ordinal);
    private int _size;
    internal static string Hash(byte[] bytes) => Convert.ToHexString(SHA256.HashData(bytes));
    internal static InvalidDataException Bad(string why) => new(global::IRSnap.InterfaceLanguage.Text("工程包无效或不完整 · ", "Invalid or incomplete project · ") + why);

    internal static JsonObject Parse(byte[] data)
    {
        using var doc = JsonDocument.Parse(data,new JsonDocumentOptions { MaxDepth=48 });
        static void Visit(JsonElement e)
        {
            if(e.ValueKind == JsonValueKind.Array)
                foreach(var child in e.EnumerateArray()) Visit(child);
            if(e.ValueKind != JsonValueKind.Object) return;
            var names=new HashSet<string>(StringComparer.Ordinal);
            foreach(var p in e.EnumerateObject())
            {
                if(!names.Add(p.Name)||p.Name is "__proto__" or "prototype" or "constructor") throw Bad(global::IRSnap.InterfaceLanguage.Text("重复或保留字段", "Duplicate or reserved field"));
                Visit(p.Value);
            }
        }
        Visit(doc.RootElement);
        return JsonNode.Parse(data) as JsonObject ?? throw Bad(global::IRSnap.InterfaceLanguage.Text("不是有效文档", "Invalid document"));
    }

    private static int Limit(string name)
    {
        if(name=="manifest.json")return MiB;
        if(name=="project.json")return 24*MiB;
        if(Regex.IsMatch(name,@"\Apages/[0-9]{4}\.json\z"))return 16*MiB;
        if(Regex.IsMatch(name,@"\Aassets/[A-F0-9]{64}\.(png|jpg|jpeg|webp|gif|bmp|avif|tif|tiff|ico|cube)\z"))
            return name.EndsWith(".cube",StringComparison.Ordinal)?8*MiB:64*MiB;
        throw Bad(global::IRSnap.InterfaceLanguage.Text("包含未知文件或不安全的路径", "Unknown files or unsafe paths"));
    }
    internal byte[] Read(string name)
    {
        if(!_entries.TryGetValue(name,out var value))throw Bad(global::IRSnap.InterfaceLanguage.Text("缺少依赖 ", "Missing dependency ")+name);
        _used.Add(name);
        return value;
    }
    internal void CheckUsed()
    {
        if(_entries.Count!=_used.Count)throw Bad(global::IRSnap.InterfaceLanguage.Text("包含未引用的资源", "Unreferenced resources"));
    }
    internal bool Has(string name)=>_entries.ContainsKey(name);
    internal void Add(string name,byte[] bytes)
    {
        if(bytes.Length==0||bytes.Length>Limit(name)||bytes.Length>Total-_size||_entries.Count>=MaxEntries)
            throw Bad(global::IRSnap.InterfaceLanguage.Text("超过单项限制或 256 MiB 容量", "Item limit or 256 MiB exceeded"));
        if(!_entries.TryAdd(name,bytes))throw Bad(global::IRSnap.InterfaceLanguage.Text("重复文件", "Duplicate file"));
        _size+=bytes.Length;
    }
    internal void Save(string path,string kind,bool overwrite=true)
    {
        var manifest=JsonSerializer.SerializeToUtf8Bytes(new {
            format="IR Studio",version=1,kind,files=_entries.Select(x=>new {name=x.Key,bytes=x.Value.Length,sha256=Hash(x.Value)})
        });
        if(manifest.Length>MiB)throw Bad(global::IRSnap.InterfaceLanguage.Text("清单过大", "Manifest too large"));
        var tmp=path+"."+Guid.NewGuid().ToString("N")+".tmp";
        try
        {
            using(var file=new FileStream(tmp,FileMode.CreateNew,FileAccess.Write,FileShare.None))
            {
                using(var zip=new ZipArchive(file,ZipArchiveMode.Create,true))
                {
                    void Entry(string name,byte[] bytes)
                    {
                        using var stream=zip.CreateEntry(name,CompressionLevel.Fastest).Open();
                        stream.Write(bytes);
                    }
                    Entry("manifest.json",manifest);
                    foreach(var (name,bytes) in _entries)Entry(name,bytes);
                }
                file.Flush(true);
            }
            File.Move(tmp,path,overwrite);
        }
        finally { if(File.Exists(tmp))File.Delete(tmp); }
    }

    internal static PortableArchive Open(string path,string kind)
    {
        using var input=File.OpenRead(path);
        if(input.Length> Total+4*MiB)throw Bad(global::IRSnap.InterfaceLanguage.Text("文件过大", "File too large"));
        using var zip=new ZipArchive(input,ZipArchiveMode.Read);
        if(zip.Entries.Count<2||zip.Entries.Count>MaxEntries+1)throw Bad(global::IRSnap.InterfaceLanguage.Text("文件数异常", "Unexpected file count"));
        var entries=new Dictionary<string,ZipArchiveEntry>(StringComparer.Ordinal);
        long total=0;
        foreach(var e in zip.Entries)
        {
            if(e.Length<=0||e.Length>Limit(e.FullName)||!entries.TryAdd(e.FullName,e)||
               ((e.ExternalAttributes>>16)&0xF000)==0xA000)throw Bad(global::IRSnap.InterfaceLanguage.Text("文件名、类型或大小异常", "Invalid filename, type or size"));
            total+=e.Length;
        }
        static byte[] Bytes(ZipArchiveEntry e)
        {
            var data=new byte[checked((int)e.Length)];
            using var stream=e.Open();
            stream.ReadExactly(data);
            if(stream.ReadByte()!=-1)throw Bad(global::IRSnap.InterfaceLanguage.Text("解压长度不匹配", "Uncompressed length mismatch"));
            return data;
        }
        if(!entries.Remove("manifest.json",out var meta)||total-meta.Length>Total)throw Bad(global::IRSnap.InterfaceLanguage.Text("清单缺失或容量超限", "Missing or oversized manifest"));
        var manifest=Parse(Bytes(meta));
        if((string?)manifest["format"]!="IR Studio"||(int?)manifest["version"]!=1||(string?)manifest["kind"]!=kind)
            throw Bad(global::IRSnap.InterfaceLanguage.Text("工程类型不符或版本不支持，请使用兼容的 IR Studio", "Unsupported project type or version. Use a compatible IR Studio version."));
        var bundle=new PortableArchive();
        foreach(var row in manifest["files"]?.AsArray()??throw Bad(global::IRSnap.InterfaceLanguage.Text("缺少资源清单", "Missing resource manifest")))
        {
            var name=(string?)row?["name"]??"";
            if(!entries.Remove(name,out var e)||e.Length!=(long?)row?["bytes"])throw Bad(global::IRSnap.InterfaceLanguage.Text("清单与文件不匹配", "Manifest mismatch"));
            var value=Bytes(e);
            if(Hash(value)!=(string?)row?["sha256"])throw Bad(global::IRSnap.InterfaceLanguage.Text("内容校验失败", "Content verification failed"));
            bundle.Add(name,value);
        }
        if(entries.Count!=0)throw Bad(global::IRSnap.InterfaceLanguage.Text("有清单外文件", "Unlisted files"));
        return bundle;
    }
}
