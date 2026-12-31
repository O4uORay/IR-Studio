using System.IO;
using Microsoft.Data.Sqlite;
using RI.Core.Entities;

namespace RI.Infrastructure.Data;

public sealed record ModelAssetInfo(long Id, string Path, string Name, string Kind, long SizeBytes, string? Sha256, string? BaseModel, string? TriggerWords, string? Category);

/// <summary>IR Studio 扩展数据：Prompt、工作流、标签和私有项目关系。</summary>
public sealed class StudioRepository
{
    public IReadOnlyList<PromptGroup> GetPromptGroups()
    {
        using var c=DatabaseFactory.Open(); using var cmd=c.CreateCommand(); cmd.CommandText="SELECT id,name,parent_id,position FROM prompt_groups ORDER BY position,id"; using var r=cmd.ExecuteReader(); var list=new List<PromptGroup>(); while(r.Read()) list.Add(new PromptGroup{Id=r.GetInt64(0),Name=r.GetString(1),ParentId=r.IsDBNull(2)?null:r.GetInt64(2),Position=r.GetInt32(3)}); return list;
    }

    public long AddPromptGroup(string name, long? parentId = null)
    {
        using var c=DatabaseFactory.Open(); using var cmd=c.CreateCommand(); cmd.CommandText="INSERT INTO prompt_groups(name,parent_id,position,visibility,is_ray_private) VALUES($n,$p,COALESCE((SELECT MAX(position)+1 FROM prompt_groups WHERE parent_id IS $p),0),'private',1) ON CONFLICT(name,parent_id) DO UPDATE SET is_ray_private=1 RETURNING id"; cmd.Parameters.AddWithValue("$n",name.Trim()); cmd.Parameters.AddWithValue("$p",(object?)parentId ?? DBNull.Value); return (long)cmd.ExecuteScalar()!;
    }

    public IReadOnlyList<PromptRecord> GetPrompts()
    {
        using var c=DatabaseFactory.Open(); using var cmd=c.CreateCommand(); cmd.CommandText="SELECT p.id,p.title,p.prompt,p.negative_prompt,p.note,p.group_id,p.updated_at,p.image_path,p.visibility,g.name FROM prompts p LEFT JOIN prompt_groups g ON g.id=p.group_id ORDER BY p.updated_at DESC"; using var r=cmd.ExecuteReader(); var list=new List<PromptRecord>(); while(r.Read()) list.Add(new PromptRecord{Id=r.GetInt64(0),Title=r.GetString(1),Prompt=r.GetString(2),NegativePrompt=r.GetString(3),Note=r.GetString(4),GroupId=r.IsDBNull(5)?null:r.GetInt64(5),UpdatedAt=r.GetInt64(6),ImagePath=GetString(r,7),Visibility=r.IsDBNull(8)?"private":r.GetString(8),GroupName=GetString(r,9)}); return list;
    }

    public long SavePrompt(PromptRecord prompt)
    {
        using var c=DatabaseFactory.Open(); using var cmd=c.CreateCommand(); cmd.CommandText="INSERT INTO prompts(id,title,prompt,negative_prompt,note,image_path,group_id,visibility,is_ray_private,created_at,updated_at) VALUES(NULLIF($id,0),$t,$p,$n,$o,$img,$g,$v,1,$now,$now) ON CONFLICT(id) DO UPDATE SET title=excluded.title,prompt=excluded.prompt,negative_prompt=excluded.negative_prompt,note=excluded.note,image_path=excluded.image_path,group_id=excluded.group_id,visibility=excluded.visibility,updated_at=excluded.updated_at RETURNING id"; cmd.Parameters.AddWithValue("$id",prompt.Id); cmd.Parameters.AddWithValue("$t",prompt.Title.Trim()); cmd.Parameters.AddWithValue("$p",prompt.Prompt); cmd.Parameters.AddWithValue("$n",prompt.NegativePrompt); cmd.Parameters.AddWithValue("$o",prompt.Note); cmd.Parameters.AddWithValue("$img",(object?)prompt.ImagePath ?? DBNull.Value); cmd.Parameters.AddWithValue("$g",(object?)prompt.GroupId ?? DBNull.Value); cmd.Parameters.AddWithValue("$v",prompt.IsPublic?"public":"private"); cmd.Parameters.AddWithValue("$now",DateTimeOffset.UtcNow.ToUnixTimeMilliseconds()); return (long)cmd.ExecuteScalar()!;
    }

    public void DeletePrompt(long id)
    {
        using var c=DatabaseFactory.Open(); using var cmd=c.CreateCommand(); cmd.CommandText="DELETE FROM prompts WHERE id=$id"; cmd.Parameters.AddWithValue("$id",id); cmd.ExecuteNonQuery();
    }

    public int ImportPromptsFromImageMetadata()
    {
        var groupId=AddPromptGroup("ComfyUI 导入");
        using var c=DatabaseFactory.Open(); using var cmd=c.CreateCommand();
        cmd.CommandText="""
            INSERT INTO prompts(title,prompt,negative_prompt,note,image_path,group_id,visibility,is_ray_private,created_at,updated_at)
            SELECT COALESCE(NULLIF(i.file_name,''),'ComfyUI Prompt'),m.prompt,COALESCE(m.negative_prompt,''),'从 ComfyUI 图片元数据导入',m.path,$g,'private',1,$now,$now
            FROM image_metadata m LEFT JOIN images i ON i.id=m.image_id
            WHERE COALESCE(m.prompt,'')<>'' AND NOT EXISTS(SELECT 1 FROM prompts p WHERE p.prompt=m.prompt)
            """;
        cmd.Parameters.AddWithValue("$g",groupId);cmd.Parameters.AddWithValue("$now",DateTimeOffset.UtcNow.ToUnixTimeMilliseconds());return cmd.ExecuteNonQuery();
    }

    public long AddModelCategory(string name, string kind = "model")
    {
        using var c=DatabaseFactory.Open(); using var cmd=c.CreateCommand(); cmd.CommandText="INSERT INTO model_categories(name,model_kind,visibility,is_ray_private) VALUES($n,$k,'private',1) ON CONFLICT(name) DO UPDATE SET model_kind=excluded.model_kind,is_ray_private=1 RETURNING id"; cmd.Parameters.AddWithValue("$n",name.Trim()); cmd.Parameters.AddWithValue("$k",kind); return (long)cmd.ExecuteScalar()!;
    }

    public IReadOnlyList<(string Name,string Kind)> GetModelCategories()
    {
        using var c=DatabaseFactory.Open(); using var cmd=c.CreateCommand(); cmd.CommandText="SELECT name,model_kind FROM model_categories ORDER BY name COLLATE NOCASE"; using var r=cmd.ExecuteReader(); var list=new List<(string,string)>(); while(r.Read()) list.Add((r.GetString(0),r.GetString(1))); return list;
    }

    public IReadOnlyList<ImageItem> GetImagesByKind(string kind)
    {
        var list = new List<ImageItem>();
        using var c = DatabaseFactory.Open(); using var cmd = c.CreateCommand();
        var condition = kind switch
        {
            "prompt" => "COALESCE(TRIM(m.prompt),'') <> ''",
            "workflow" => "COALESCE(TRIM(m.workflow_json),'') <> ''",
            "lora" => "COALESCE(TRIM(m.loras),'') <> ''",
            "model" => "COALESCE(TRIM(m.model),'') <> ''",
            "comfy" => "(COALESCE(TRIM(m.workflow_json),'') <> '' OR EXISTS (SELECT 1 FROM comfy_folders cf WHERE i.path LIKE cf.path || '%'))",
            _ => "1=0",
        };
        cmd.CommandText = $"""
            SELECT i.id,i.path,i.file_name,i.ext,i.size_bytes,i.mtime,i.width,i.height,i.folder_id,i.thumb_state,i.status,i.favorite,i.indexed_at,i.display_name,i.note
            FROM images i JOIN image_metadata m ON m.path=i.path
            WHERE i.hidden=0 AND {condition}
            ORDER BY i.mtime DESC;
            """;
        using var r = cmd.ExecuteReader(); while (r.Read()) list.Add(MapImage(r)); return list;
    }

    public (HashSet<string> AiPaths, HashSet<long> TaggedIds) GetGalleryFlags()
    {
        using var connection = DatabaseFactory.Open();
        using var command = connection.CreateCommand();
        command.CommandText = "SELECT path,parse_status,prompt,workflow_json,model,seed FROM image_metadata;";
        var aiPaths = new HashSet<string>(StringComparer.Ordinal);
        using (var rows = command.ExecuteReader())
        {
            while (rows.Read())
            {
                if (GetString(rows, 1) == "success" || !string.IsNullOrWhiteSpace(GetString(rows, 2))
                    || !string.IsNullOrWhiteSpace(GetString(rows, 3)) || !string.IsNullOrWhiteSpace(GetString(rows, 4))
                    || !string.IsNullOrWhiteSpace(GetString(rows, 5)))
                    aiPaths.Add(rows.GetString(0));
            }
        }

        command.CommandText = "SELECT DISTINCT it.image_id FROM image_tags it JOIN tags t ON t.id=it.tag_id;";
        var taggedIds = new HashSet<long>();
        using var tags = command.ExecuteReader();
        while (tags.Read()) taggedIds.Add(tags.GetInt64(0));
        return (aiPaths, taggedIds);
    }

    public StudioMetadata? GetMetadata(string path)
    {
        using var c = DatabaseFactory.Open(); using var cmd = c.CreateCommand();
        cmd.CommandText = "SELECT image_id,path,prompt,negative_prompt,workflow_json,model,loras,vae,sampler,scheduler,denoise,seed,steps,cfg,width,height,raw_json,parse_status,parse_error,parsed_at FROM image_metadata WHERE path=$p;";
        cmd.Parameters.AddWithValue("$p", Path.GetFullPath(path));
        using var r = cmd.ExecuteReader();
        if (!r.Read()) return null;
        return new StudioMetadata { ImageId=r.GetInt64(0), Path=r.GetString(1), Prompt=GetString(r,2), NegativePrompt=GetString(r,3), WorkflowJson=GetString(r,4), Model=GetString(r,5), Loras=GetString(r,6), Vae=GetString(r,7), Sampler=GetString(r,8), Scheduler=GetString(r,9), Denoise=GetString(r,10), Seed=GetString(r,11), Steps=GetString(r,12), Cfg=GetString(r,13), Width=GetString(r,14), Height=GetString(r,15), RawJson=GetString(r,16), ParseStatus=GetString(r,17), ParseError=GetString(r,18), ParsedAt=r.GetInt64(19) };
    }

    // The image row commits before metadata extraction. Compare the revision stored
    // by the parser, not the image row, so an interrupted update can recover.
    public bool HasCurrentPngMetadata(string path, long imageId, long modifiedAt, long sizeBytes)
    {
        using var c = DatabaseFactory.Open();
        using var cmd = c.CreateCommand();
        cmd.CommandText = """
            SELECT 1 FROM image_metadata
            WHERE path=$p AND image_id=$i AND source_mtime=$mtime AND source_size=$size
              AND parse_status IN ('success', 'no_metadata') AND parse_error IS NULL;
            """;
        cmd.Parameters.AddWithValue("$p", Path.GetFullPath(path));
        cmd.Parameters.AddWithValue("$i", imageId);
        cmd.Parameters.AddWithValue("$mtime", modifiedAt);
        cmd.Parameters.AddWithValue("$size", sizeBytes);
        return cmd.ExecuteScalar() is not null;
    }

    public void SaveMetadata(StudioMetadata metadata, long? sourceModifiedAt = null, long? sourceSize = null)
    {
        using var c = DatabaseFactory.Open(); using var cmd = c.CreateCommand();
        cmd.CommandText = """
            INSERT INTO image_metadata(image_id,path,prompt,negative_prompt,workflow_json,model,loras,vae,sampler,scheduler,denoise,seed,steps,cfg,width,height,raw_json,parse_status,parse_error,parsed_at,source_mtime,source_size)
            VALUES($i,$p,$pr,$np,$w,$m,$l,$vae,$s,$sch,$den,$se,$st,$cfg,$width,$height,$raw,$ps,$pe,$t,$mtime,$size)
            ON CONFLICT(path) DO UPDATE SET image_id=excluded.image_id,prompt=excluded.prompt,negative_prompt=excluded.negative_prompt,workflow_json=excluded.workflow_json,model=excluded.model,loras=excluded.loras,vae=excluded.vae,sampler=excluded.sampler,scheduler=excluded.scheduler,denoise=excluded.denoise,seed=excluded.seed,steps=excluded.steps,cfg=excluded.cfg,width=excluded.width,height=excluded.height,raw_json=excluded.raw_json,parse_status=excluded.parse_status,parse_error=excluded.parse_error,parsed_at=excluded.parsed_at,
                source_mtime=excluded.source_mtime,source_size=excluded.source_size;
            """;
        cmd.Parameters.AddWithValue("$i", metadata.ImageId); cmd.Parameters.AddWithValue("$p", Path.GetFullPath(metadata.Path)); cmd.Parameters.AddWithValue("$pr", (object?)metadata.Prompt ?? DBNull.Value); cmd.Parameters.AddWithValue("$np", (object?)metadata.NegativePrompt ?? DBNull.Value); cmd.Parameters.AddWithValue("$w", (object?)metadata.WorkflowJson ?? DBNull.Value); cmd.Parameters.AddWithValue("$m", (object?)metadata.Model ?? DBNull.Value); cmd.Parameters.AddWithValue("$l", (object?)metadata.Loras ?? DBNull.Value); cmd.Parameters.AddWithValue("$vae", (object?)metadata.Vae ?? DBNull.Value); cmd.Parameters.AddWithValue("$s", (object?)metadata.Sampler ?? DBNull.Value); cmd.Parameters.AddWithValue("$sch", (object?)metadata.Scheduler ?? DBNull.Value); cmd.Parameters.AddWithValue("$den", (object?)metadata.Denoise ?? DBNull.Value); cmd.Parameters.AddWithValue("$se", (object?)metadata.Seed ?? DBNull.Value); cmd.Parameters.AddWithValue("$st", (object?)metadata.Steps ?? DBNull.Value); cmd.Parameters.AddWithValue("$cfg", (object?)metadata.Cfg ?? DBNull.Value); cmd.Parameters.AddWithValue("$width", (object?)metadata.Width ?? DBNull.Value); cmd.Parameters.AddWithValue("$height", (object?)metadata.Height ?? DBNull.Value); cmd.Parameters.AddWithValue("$raw", (object?)metadata.RawJson ?? DBNull.Value); cmd.Parameters.AddWithValue("$ps", (object?)metadata.ParseStatus ?? DBNull.Value); cmd.Parameters.AddWithValue("$pe", (object?)metadata.ParseError ?? DBNull.Value); cmd.Parameters.AddWithValue("$t", metadata.ParsedAt);
        cmd.Parameters.AddWithValue("$mtime", (object?)sourceModifiedAt ?? DBNull.Value);
        cmd.Parameters.AddWithValue("$size", (object?)sourceSize ?? DBNull.Value);
        cmd.ExecuteNonQuery();
    }
    public IReadOnlyList<(long Id, string Path)> GetMetadataPathsNeedingReparse()
    {
        using var c = DatabaseFactory.Open(); using var cmd = c.CreateCommand();
        cmd.CommandText = "SELECT i.id,i.path FROM images i LEFT JOIN image_metadata m ON m.path=i.path WHERE lower(i.ext)='.png' AND (m.path IS NULL OR m.parse_status IS NULL OR m.parse_status<>'success' OR m.seed IS NULL OR m.steps IS NULL OR m.cfg IS NULL)";
        using var r = cmd.ExecuteReader(); var list = new List<(long,string)>(); while(r.Read()) list.Add((r.GetInt64(0),r.GetString(1))); return list;
    }
    public IReadOnlyList<string> GetTags(string path)
    {
        using var c = DatabaseFactory.Open(); using var cmd = c.CreateCommand();
        cmd.CommandText = "SELECT t.name FROM tags t JOIN image_tags it ON it.tag_id=t.id JOIN images i ON i.id=it.image_id WHERE i.path=$p ORDER BY t.name COLLATE NOCASE;"; cmd.Parameters.AddWithValue("$p", Path.GetFullPath(path));
        using var r=cmd.ExecuteReader(); var list=new List<string>(); while(r.Read()) list.Add(r.GetString(0)); return list;
    }

    public void SetTags(string path, IEnumerable<string> tags)
    {
        using var c=DatabaseFactory.Open(); using var tx=c.BeginTransaction();
        using var find=c.CreateCommand(); find.Transaction=tx; find.CommandText="SELECT id FROM images WHERE path=$p"; find.Parameters.AddWithValue("$p",Path.GetFullPath(path)); var imageId=(long?)find.ExecuteScalar() ?? 0; if (imageId <= 0) throw new InvalidOperationException("素材不存在或已从索引移除。");
        using var clear=c.CreateCommand(); clear.Transaction=tx; clear.CommandText="DELETE FROM image_tags WHERE image_id=$i"; clear.Parameters.AddWithValue("$i",imageId); clear.ExecuteNonQuery();
        foreach(var tag in tags.Select(t=>t.Trim()).Where(t=>t.Length>0).Distinct(StringComparer.OrdinalIgnoreCase))
        {
            using var up=c.CreateCommand(); up.Transaction=tx; up.CommandText="INSERT OR IGNORE INTO tags(name) VALUES($n)"; up.Parameters.AddWithValue("$n",tag); up.ExecuteNonQuery();
            using var link=c.CreateCommand(); link.Transaction=tx; link.CommandText="INSERT OR IGNORE INTO image_tags(image_id,tag_id) SELECT $i,id FROM tags WHERE name=$n"; link.Parameters.AddWithValue("$i",imageId); link.Parameters.AddWithValue("$n",tag); link.ExecuteNonQuery();
        }
        tx.Commit();
    }

    public void SaveWorkflow(string name, string json, bool rayPrivate = true)
    {
        var normalized = json.Trim();
        var hash = Convert.ToHexString(System.Security.Cryptography.SHA256.HashData(System.Text.Encoding.UTF8.GetBytes(normalized))).ToLowerInvariant();
        using var c=DatabaseFactory.Open(); using var tx=c.BeginTransaction();
        long id;
        using (var find=c.CreateCommand()) { find.Transaction=tx; find.CommandText="SELECT id FROM workflows WHERE json_hash=$h LIMIT 1"; find.Parameters.AddWithValue("$h",hash); var value=find.ExecuteScalar(); id=value is null || value is DBNull ? 0 : Convert.ToInt64(value); }
        if(id>0)
        {
            using var update=c.CreateCommand(); update.Transaction=tx; update.CommandText="UPDATE workflows SET name=$n,json=$j,json_hash=$h,visibility='private',is_ray_private=1,updated_at=$t WHERE id=$i"; update.Parameters.AddWithValue("$i",id); update.Parameters.AddWithValue("$n",name.Trim()); update.Parameters.AddWithValue("$j",normalized); update.Parameters.AddWithValue("$h",hash); update.Parameters.AddWithValue("$t",DateTimeOffset.UtcNow.ToUnixTimeMilliseconds()); update.ExecuteNonQuery();
        }
        else
        {
            using var insert=c.CreateCommand(); insert.Transaction=tx; insert.CommandText="INSERT INTO workflows(name,json,json_hash,visibility,is_ray_private,updated_at) VALUES($n,$j,$h,'private',1,$t) ON CONFLICT(name) DO UPDATE SET json=excluded.json,json_hash=excluded.json_hash,visibility='private',is_ray_private=1,updated_at=excluded.updated_at RETURNING id"; insert.Parameters.AddWithValue("$n",name.Trim()); insert.Parameters.AddWithValue("$j",normalized); insert.Parameters.AddWithValue("$h",hash); insert.Parameters.AddWithValue("$t",DateTimeOffset.UtcNow.ToUnixTimeMilliseconds()); id=Convert.ToInt64(insert.ExecuteScalar());
        }
        using var ver=c.CreateCommand(); ver.Transaction=tx; ver.CommandText="INSERT INTO workflow_versions(workflow_id,version,json,created_at) VALUES($i,COALESCE((SELECT MAX(version)+1 FROM workflow_versions WHERE workflow_id=$i),1),$j,$t)"; ver.Parameters.AddWithValue("$i",id); ver.Parameters.AddWithValue("$j",normalized); ver.Parameters.AddWithValue("$t",DateTimeOffset.UtcNow.ToUnixTimeMilliseconds()); ver.ExecuteNonQuery(); tx.Commit();
    }
    public IReadOnlyList<(string Name,string Json)> GetWorkflows()
    {
        using var c=DatabaseFactory.Open(); using var cmd=c.CreateCommand(); cmd.CommandText="SELECT name,json FROM workflows ORDER BY updated_at DESC"; using var r=cmd.ExecuteReader(); var list=new List<(string,string)>(); while(r.Read()) list.Add((r.GetString(0),r.GetString(1))); return list;
    }

    public int ScanModelDirectory(string folder)
    {
        if (!Directory.Exists(folder)) return 0;
        var extensions = new HashSet<string>(StringComparer.OrdinalIgnoreCase) { ".safetensors", ".ckpt", ".pt", ".pth", ".bin", ".gguf", ".onnx" };
        var count = 0;
        foreach (var path in Directory.EnumerateFiles(folder, "*.*", SearchOption.AllDirectories))
        {
            if (!extensions.Contains(Path.GetExtension(path))) continue;
            try
            {
                var info = new FileInfo(path); var name = info.Name; var lower = path.ToLowerInvariant();
                var kind = lower.Contains("lora") ? "lora" : lower.Contains("vae") ? "vae" : lower.Contains("embedding") ? "embedding" : lower.Contains("controlnet") ? "controlnet" : lower.Contains("upscale") ? "upscaler" : "checkpoint";
                var hash = Convert.ToHexString(System.Security.Cryptography.SHA256.HashData(File.ReadAllBytes(path))).ToLowerInvariant();
                using var c=DatabaseFactory.Open(); using var cmd=c.CreateCommand(); cmd.CommandText="INSERT INTO model_assets(path,name,kind,size_bytes,sha256,category,visibility,is_ray_private,indexed_at) VALUES($p,$n,$k,$s,$h,$c,'private',1,$t) ON CONFLICT(path) DO UPDATE SET name=excluded.name,kind=excluded.kind,size_bytes=excluded.size_bytes,sha256=excluded.sha256,indexed_at=excluded.indexed_at"; cmd.Parameters.AddWithValue("$p",path);cmd.Parameters.AddWithValue("$n",name);cmd.Parameters.AddWithValue("$k",kind);cmd.Parameters.AddWithValue("$s",info.Length);cmd.Parameters.AddWithValue("$h",hash);cmd.Parameters.AddWithValue("$c",kind);cmd.Parameters.AddWithValue("$t",DateTimeOffset.UtcNow.ToUnixTimeMilliseconds());cmd.ExecuteNonQuery(); count++;
            }
            catch (IOException) { }
            catch (UnauthorizedAccessException) { }
        }
        return count;
    }

    public IReadOnlyList<ModelAssetInfo> GetModelAssets()
    {
        using var c=DatabaseFactory.Open(); using var cmd=c.CreateCommand(); cmd.CommandText="SELECT id,path,name,kind,size_bytes,sha256,base_model,trigger_words,category FROM model_assets ORDER BY name COLLATE NOCASE"; using var r=cmd.ExecuteReader(); var list=new List<ModelAssetInfo>(); while(r.Read()) list.Add(new ModelAssetInfo(r.GetInt64(0),r.GetString(1),r.GetString(2),r.GetString(3),r.GetInt64(4),GetString(r,5),GetString(r,6),GetString(r,7),GetString(r,8))); return list;
    }
    public long AddProject(string name) => AddPrivateName("projects",name);
    public long AddCharacter(string name) => AddPrivateName("characters",name);

    private static long AddPrivateName(string table,string name)
    {
        using var c=DatabaseFactory.Open(); using var cmd=c.CreateCommand(); cmd.CommandText=$"INSERT INTO {table}(name,visibility,is_ray_private,created_at) VALUES($n,'private',1,$t) ON CONFLICT(name) DO UPDATE SET is_ray_private=1 RETURNING id"; cmd.Parameters.AddWithValue("$n",name.Trim()); cmd.Parameters.AddWithValue("$t",DateTimeOffset.UtcNow.ToUnixTimeMilliseconds()); return (long)cmd.ExecuteScalar()!;
    }

    private static string? GetString(SqliteDataReader r,int i)=>r.IsDBNull(i)?null:r.GetString(i);

    private static ImageItem MapImage(SqliteDataReader r) => new()
    {
        Id=r.GetInt64(0), Path=r.GetString(1), FileName=r.GetString(2), Extension=r.GetString(3), SizeBytes=r.GetInt64(4), ModifiedAt=r.GetInt64(5),
        Width=r.IsDBNull(6)?null:r.GetInt32(6), Height=r.IsDBNull(7)?null:r.GetInt32(7), FolderId=r.GetInt64(8), ThumbState=r.GetInt32(9), Status=r.GetInt32(10),
        Favorite=r.GetInt32(11), IndexedAt=r.GetInt64(12), DisplayName=GetString(r,13), Note=GetString(r,14)
    };
}
