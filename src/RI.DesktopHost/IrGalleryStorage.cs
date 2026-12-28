using System.IO;
using System.Text.Json;
using Microsoft.Data.Sqlite;
using RI.Infrastructure.Data;

namespace RI.DesktopHost;

public sealed partial class DesktopBridge
{
    // Only the first-party gallery WebView can enter these methods. They are
    // never exposed to the MCP tool catalog or to the model's function list.
    private static HashSet<long> PrivateMedia(SqliteConnection db,SqliteTransaction? tx)
    {
        using var cmd=db.CreateCommand();
        cmd.Transaction=tx;
        cmd.CommandText="SELECT value FROM settings WHERE key=$key";
        cmd.Parameters.AddWithValue("$key",UiSettingsKey);
        if(cmd.ExecuteScalar() is not string raw)return [];
        using var doc=JsonDocument.Parse(raw);
        return doc.RootElement.TryGetProperty("privacy",out var p)&&p.TryGetProperty("privateIds",out var ids)
            ? ids.EnumerateArray().Select(x=>x.GetInt64()).ToHashSet():[];
    }
    private static Dictionary<long,List<string>> Tags(SqliteConnection db,SqliteTransaction? tx,long[] ids)
    {
        if(ids.Length is <1 or >500||ids.Any(i=>i<=0)||ids.Distinct().Count()!=ids.Length)
            throw new ArgumentException(global::IRSnap.InterfaceLanguage.Text("请检查素材编号", "Check media ID."));
        if(PrivateMedia(db,tx).Overlaps(ids))throw new InvalidOperationException(global::IRSnap.InterfaceLanguage.Text("素材不可用", "Media unavailable"));
        using var cmd=db.CreateCommand();
        cmd.Transaction=tx;
        cmd.CommandText="""
            SELECT i.id,t.name FROM images i
            JOIN folders f ON f.id=i.folder_id AND f.is_enabled=1
            LEFT JOIN image_tags it ON it.image_id=i.id LEFT JOIN tags t ON t.id=it.tag_id
            WHERE i.hidden=0 AND i.status=0 AND i.id IN (SELECT value FROM json_each($ids)) ORDER BY i.id,t.name COLLATE NOCASE
            """;
        cmd.Parameters.AddWithValue("$ids",JsonSerializer.Serialize(ids));
        using var reader=cmd.ExecuteReader();
        var map=new Dictionary<long,List<string>>();
        while(reader.Read()){
            var id=reader.GetInt64(0);
            if(!map.TryGetValue(id,out var tags))map[id]=tags=[];
            if(!reader.IsDBNull(1))tags.Add(reader.GetString(1));
        }
        if(map.Count!=ids.Length)throw new InvalidOperationException(global::IRSnap.InterfaceLanguage.Text("素材数据已变化", "Media changed"));
        return map;
    }
    internal object ReadGalleryTags(JsonElement args){
        var ids=args.GetProperty("ids").EnumerateArray().Select(i=>i.GetInt64()).ToArray();
        using var db=DatabaseFactory.Open();
        return Tags(db,null,ids);
    }
    internal bool CommitGalleryTags(JsonElement args)
    {
        using var db=DatabaseFactory.Open();
        using var tx=db.BeginTransaction();
        ApplyGalleryTags(db,tx,args.GetProperty("items"));
        tx.Commit();
        return true;
    }
    private static void ApplyGalleryTags(SqliteConnection db, SqliteTransaction tx, JsonElement items)
    {
        static HashSet<string> Parse(JsonElement input){
            if(input.GetArrayLength()>256)throw new InvalidOperationException(global::IRSnap.InterfaceLanguage.Text("标签过多", "Too many tags"));
            var result=new HashSet<string>(StringComparer.Ordinal);
            foreach(var item in input.EnumerateArray()){
                if(item.GetString() is not {Length:>0 and <=128} value||value.Any(char.IsControl)||!result.Add(value))
                    throw new InvalidOperationException(global::IRSnap.InterfaceLanguage.Text("标签格式无效", "Invalid tag format"));
            }
            return result;
        }
        if(items.GetArrayLength() is <1 or >100)throw new InvalidOperationException(global::IRSnap.InterfaceLanguage.Text("每次最多整理 100 项", "Organize up to 100 items at once."));
        var updates=items.EnumerateArray().Select(item=>(id:item.GetProperty("id").GetInt64(),
            before:Parse(item.GetProperty("expected")),after:Parse(item.GetProperty("tags")))).ToArray();
        var stored=Tags(db,tx,updates.Select(row=>row.id).ToArray());
        foreach(var (id,before,after) in updates){
            if(!before.SetEquals(stored[id]))throw new InvalidOperationException(global::IRSnap.InterfaceLanguage.Text("标签已变化，请重新生成草稿", "Tags changed. Generate a new draft."));
            foreach(var name in before.Except(after)){
                using var delete=db.CreateCommand();delete.Transaction=tx;
                delete.CommandText="DELETE FROM image_tags WHERE image_id=$id AND tag_id IN (SELECT id FROM tags WHERE name=$tag)";
                delete.Parameters.AddWithValue("$id",id);delete.Parameters.AddWithValue("$tag",name);
                delete.ExecuteNonQuery();
            }
            foreach(var name in after.Except(before)){
                using var add=db.CreateCommand();add.Transaction=tx;
                add.CommandText="INSERT OR IGNORE INTO tags(name) VALUES($tag); INSERT OR IGNORE INTO image_tags(image_id,tag_id) SELECT $id,id FROM tags WHERE name=$tag";
                add.Parameters.AddWithValue("$id",id);add.Parameters.AddWithValue("$tag",name);
                add.ExecuteNonQuery();
            }
        }
        var verify=Tags(db,tx,updates.Select(row=>row.id).ToArray());
        if(updates.Any(item=>!item.after.SetEquals(verify[item.id])))throw new InvalidOperationException(global::IRSnap.InterfaceLanguage.Text("标签保存校验失败", "Tag verification failed."));

    }

    internal byte[] AssistantThumbnail(long id,CancellationToken ct)
    {
        using var db=DatabaseFactory.Open();
        if(PrivateMedia(db,null).Contains(id))throw new IrToolException(global::IRSnap.InterfaceLanguage.Text("素材不可用", "Media unavailable"));
        var item=_library.GetImageById(id,availableOnly:true);
        if(item==null||item.Status!=0||Kind(item.Extension) is not ("image" or "video" or "audio"))
            throw new IrToolException(global::IRSnap.InterfaceLanguage.Text("素材不可用", "Media unavailable"));
        var path=GetThumbnail(item.Path,640,true,ct);
        if(string.IsNullOrEmpty(path)||string.Equals(path,item.Path,StringComparison.OrdinalIgnoreCase)||
           !path.EndsWith(".jpg",StringComparison.OrdinalIgnoreCase)||new FileInfo(path).Length is <16 or >2097152)
            throw new IrToolException(global::IRSnap.InterfaceLanguage.Text("没有可用的缩略图", "No available thumbnails"));
        var bytes=File.ReadAllBytes(path);
        using var decoder=SkiaSharp.SKCodec.Create(new MemoryStream(bytes,false));
        if(decoder==null||decoder.EncodedFormat!=SkiaSharp.SKEncodedImageFormat.Jpeg||
           Math.Max(decoder.Info.Width,decoder.Info.Height)>640)throw new IrToolException(global::IRSnap.InterfaceLanguage.Text("预览尺寸无效", "Invalid preview dimensions"));
        return bytes;
    }
}
