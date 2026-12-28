using System.IO;
using System.Text.Json;
using System.Text.Json.Nodes;
using Microsoft.Data.Sqlite;
using RI.Infrastructure.Data;

namespace RI.DesktopHost;

public sealed partial class DesktopBridge
{
    internal void VerifyAssistantImage(JsonElement target)
    {
        using var db=DatabaseFactory.Open();
        VerifyAssistantImage(db,null,target);
    }
    private static void VerifyAssistantImage(SqliteConnection db,SqliteTransaction? tx,JsonElement target)
    {
        long id=target.GetProperty("id").GetInt64(),size=target.GetProperty("sizeBytes").GetInt64();
        var stamp=target.GetProperty("modifiedAt").GetDouble();
        if(id<=0||PrivateMedia(db,tx).Contains(id))throw new IrToolException(global::IRSnap.InterfaceLanguage.Text("当前图片不可用。", "Current image unavailable."));
        using var cmd=db.CreateCommand();
        cmd.Transaction=tx;
        cmd.CommandText="""
            SELECT i.path,i.mtime,i.size_bytes FROM images i
            JOIN folders f ON i.folder_id=f.id AND f.is_enabled=1
            WHERE i.id=$id AND i.hidden=0 AND i.status=0
            """;
        cmd.Parameters.AddWithValue("$id",id);
        using var row=cmd.ExecuteReader();
        if(!row.Read())throw new IrToolException(global::IRSnap.InterfaceLanguage.Text("图片已被移除或隐藏。", "Image removed or hidden."));
        var path=row.GetString(0);
        var info=new FileInfo(path);
        var mtime=row.GetInt64(1);
        if(Kind(info.Extension)!="image"||!info.Exists||info.Length!=size||row.GetInt64(2)!=size||
           info.LastWriteTimeUtc.Ticks!=mtime||(double)mtime!=stamp||
           (target.TryGetProperty("path",out var clientPath)&&clientPath.GetString()!=path))
            throw new IrToolException(global::IRSnap.InterfaceLanguage.Text("图片已变化或不在原位置。请刷新素材库后重新选择。", "Image moved or changed. Refresh the library and select again."));
    }

    // Commit all three fields together. A stale tag, character or note leaves
    // the image and the settings record intact. Only the explicit UI invokes it.
    internal async Task<bool> CommitImageAnalysis(JsonElement args,Func<bool> approved)
    {
        if(!approved())throw new IrToolException(global::IRSnap.InterfaceLanguage.Text("请先允许整理草稿。", "Allow organization drafts first."));
        await _uiSettingsWriteLock.WaitAsync();
        try{return await Task.Run(()=>{
            var id=args.GetProperty("id").GetInt64();
            var key=id.ToString(System.Globalization.CultureInfo.InvariantCulture);
            var before=args.GetProperty("before");
            var after=args.GetProperty("after");
            using var db=DatabaseFactory.Open();
            using var tx=db.BeginTransaction();
            VerifyAssistantImage(db,tx,args);
            using var read=db.CreateCommand();
            read.Transaction=tx;
            read.CommandText="SELECT value FROM settings WHERE key=$key";
            read.Parameters.AddWithValue("$key",UiSettingsKey);
            var obj=JsonNode.Parse(read.ExecuteScalar() as string??"{}")!.AsObject();
            var roles=obj["imageCharactersV1"]?.AsObject()??new JsonObject();
            var notes=obj["assetNotes"]?.AsObject()??new JsonObject();
            var existing=roles[key]?.AsArray()??new JsonArray();
            if(!JsonNode.DeepEquals(existing,JsonNode.Parse(before.GetProperty("characters").GetRawText()))||
               !JsonNode.DeepEquals(notes[key],JsonNode.Parse(before.GetProperty("note").GetRawText())))
                throw new IrToolException(global::IRSnap.InterfaceLanguage.Text("原随记或角色已发生变化，请重新选择后再试。", "Notes or characters changed. Select again."));
            var next=JsonNode.Parse(after.GetProperty("characters").GetRawText())!.AsArray();
            var shared=Math.Min(existing.Count,next.Count);
            for(var i=0;i<shared;i++)
                if(!JsonNode.DeepEquals(existing[i],next[i]))throw new IrToolException(global::IRSnap.InterfaceLanguage.Text("不能修改已有角色。", "Existing characters cannot be modified."));
            var longer=next.Count>existing.Count?next:existing;
            if(longer.Count-shared>20)throw new IrToolException(global::IRSnap.InterfaceLanguage.Text("角色数量过多。", "Too many characters."));
            for(var i=shared;i<longer.Count;i++){
                var role=longer[i]!.AsObject();
                if((string?)role["status"]!="candidate"||(string?)role["source"]!="suggested"||
                   string.IsNullOrWhiteSpace((string?)role["name"])||role.ContainsKey("referenceIds"))
                    throw new IrToolException(global::IRSnap.InterfaceLanguage.Text("仅允许追加或撤销本次建议的候选。", "Only suggestions from this round can be added or undone."));
            }
            var note=after.GetProperty("note").GetString();
            if(note!=null&&(note.Length>8000||note.Contains('\0')))throw new IrToolException(global::IRSnap.InterfaceLanguage.Text("随记过长或含不支持的字符。", "Note too long or containing unsupported characters."));
            bool changed=false;
            if(!JsonNode.DeepEquals(next,existing)){
                if(!obj.ContainsKey("imageCharactersV1"))obj["imageCharactersV1"]=roles;
                if(next.Count==0)roles.Remove(key);else roles[key]=next;
                changed=true;
            }
            if(note!=(string?)notes[key]){
                if(!obj.ContainsKey("assetNotes"))obj["assetNotes"]=notes;
                if(note==null)notes.Remove(key);else notes[key]=note;
                changed=true;
            }
            ApplyGalleryTags(db,tx,JsonSerializer.SerializeToElement(new[]{
                new{id,expected=before.GetProperty("tags"),tags=after.GetProperty("tags")}
            }));
            if(changed){
                using var update=db.CreateCommand();
                update.Transaction=tx;
                update.CommandText="INSERT INTO settings (key,value) VALUES($key,$value) ON CONFLICT(key) DO UPDATE SET value=excluded.value";
                update.Parameters.AddWithValue("$key",UiSettingsKey);
                update.Parameters.AddWithValue("$value",obj.ToJsonString());
                update.ExecuteNonQuery();
            }
            if(!approved())throw new IrToolException(global::IRSnap.InterfaceLanguage.Text("授权已取消。", "Authorization canceled."));
            tx.Commit();
            return true;
        });}
        finally{_uiSettingsWriteLock.Release();}
    }
}
