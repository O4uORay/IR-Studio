using System.IO;
using Microsoft.Data.Sqlite;
using RI.Infrastructure.Data;

namespace RI.DesktopHost;

public sealed record WorkspaceNode(long Id, string Name, long? ParentId, string Icon, string Color, long? LinkedFolderId, int Position, int Count);

public sealed class WorkspaceRepository
{
    public WorkspaceRepository() => EnsureSchema();

    private static void EnsureSchema()
    {
        using var c = DatabaseFactory.Open(); using var cmd = c.CreateCommand();
        cmd.CommandText = """
            CREATE TABLE IF NOT EXISTS workspace_nodes (
              id INTEGER PRIMARY KEY AUTOINCREMENT,
              name TEXT NOT NULL,
              parent_id INTEGER REFERENCES workspace_nodes(id) ON DELETE CASCADE,
              icon TEXT NOT NULL DEFAULT 'folder',
              color TEXT NOT NULL DEFAULT '#a984d8',
              linked_folder_id INTEGER UNIQUE REFERENCES folders(id) ON DELETE CASCADE,
              position INTEGER NOT NULL DEFAULT 0,
              created_at INTEGER NOT NULL
            );
            CREATE INDEX IF NOT EXISTS idx_workspace_nodes_parent ON workspace_nodes(parent_id,position);
            CREATE TABLE IF NOT EXISTS comfy_workspace_assets (
              path TEXT PRIMARY KEY,
              added_at INTEGER NOT NULL
            );
            INSERT OR IGNORE INTO workspace_nodes(name,parent_id,icon,color,linked_folder_id,position,created_at)
              SELECT name,NULL,'folder','#a984d8',id,id,added_at FROM folders;
            """;
        cmd.ExecuteNonQuery();
    }

    public IReadOnlyList<WorkspaceNode> GetNodes()
    {
        EnsureSchema();
        using var c = DatabaseFactory.Open(); using var cmd = c.CreateCommand();
        cmd.CommandText = """
            SELECT n.id,n.name,n.parent_id,n.icon,n.color,n.linked_folder_id,n.position,
                   CASE WHEN n.linked_folder_id IS NULL THEN 0 ELSE (SELECT COUNT(*) FROM images i WHERE i.folder_id=n.linked_folder_id AND i.hidden=0) END
            FROM workspace_nodes n ORDER BY n.parent_id,n.position,n.id
            """;
        using var r = cmd.ExecuteReader(); var list = new List<WorkspaceNode>();
        while (r.Read()) list.Add(new WorkspaceNode(r.GetInt64(0),r.GetString(1),r.IsDBNull(2)?null:r.GetInt64(2),r.GetString(3),r.GetString(4),r.IsDBNull(5)?null:r.GetInt64(5),r.GetInt32(6),r.GetInt32(7)));
        return list;
    }

    public long Create(string name, long? parentId, string icon, string color)
    {
        using var c = DatabaseFactory.Open(); using var cmd = c.CreateCommand();
        cmd.CommandText = "INSERT INTO workspace_nodes(name,parent_id,icon,color,position,created_at) VALUES($n,$p,$i,$c,COALESCE((SELECT MAX(position)+1 FROM workspace_nodes WHERE parent_id IS $p),0),$t) RETURNING id";
        cmd.Parameters.AddWithValue("$n", name.Trim()); cmd.Parameters.AddWithValue("$p", (object?)parentId ?? DBNull.Value); cmd.Parameters.AddWithValue("$i", icon); cmd.Parameters.AddWithValue("$c", color); cmd.Parameters.AddWithValue("$t", DateTimeOffset.UtcNow.ToUnixTimeMilliseconds());
        return Convert.ToInt64(cmd.ExecuteScalar());
    }

    public void Rename(long id, string name)
    {
        name = name.Trim();
        if (name.Length is 0 or > 200 || name.Any(char.IsControl))
            throw new ArgumentException(global::IRSnap.InterfaceLanguage.Text("名称须为 1 到 200 个字符，且不能包含控制字符。", "Use 1–200 characters without control characters."));
        using var connection = DatabaseFactory.Open();
        using var command = connection.CreateCommand();
        command.CommandText = "UPDATE workspace_nodes SET name=$name WHERE id=$id;";
        command.Parameters.AddWithValue("$name", name);
        command.Parameters.AddWithValue("$id", id);
        if (command.ExecuteNonQuery() != 1) throw new InvalidOperationException(global::IRSnap.InterfaceLanguage.Text("找不到要重命名的节点。", "Item to rename missing."));
    }

    public bool DeleteCollection(long workspaceNodeId)
    {
        using var c = DatabaseFactory.Open(); using var cmd = c.CreateCommand();
        cmd.CommandText = """
            DELETE FROM workspace_nodes
            WHERE id=$id
              AND linked_folder_id IS NULL
              AND NOT EXISTS (SELECT 1 FROM workspace_nodes child WHERE child.parent_id=$id)
            """;
        cmd.Parameters.AddWithValue("$id", workspaceNodeId);
        return cmd.ExecuteNonQuery() == 1;
    }

    public IReadOnlyList<string> GetComfyAssetPaths()
    {
        EnsureSchema();
        using var c = DatabaseFactory.Open(); using var cmd = c.CreateCommand();
        cmd.CommandText = "SELECT path FROM comfy_workspace_assets ORDER BY added_at,path";
        using var r = cmd.ExecuteReader(); var paths = new List<string>();
        while (r.Read()) paths.Add(r.GetString(0));
        return paths;
    }

    public void SetComfyAssetMembership(string path, bool included)
    {
        EnsureSchema();
        using var c = DatabaseFactory.Open(); using var cmd = c.CreateCommand();
        path = Path.GetFullPath(path);
        if (included)
        {
            cmd.CommandText = """
                INSERT INTO comfy_workspace_assets(path,added_at)
                SELECT path,$t FROM images WHERE path=$p
                ON CONFLICT(path) DO UPDATE SET path=excluded.path;
                """;
            cmd.Parameters.AddWithValue("$t", DateTimeOffset.UtcNow.ToUnixTimeMilliseconds());
        }
        else cmd.CommandText = "DELETE FROM comfy_workspace_assets WHERE path=$p";
        cmd.Parameters.AddWithValue("$p", path);
        if (cmd.ExecuteNonQuery() == 0 && included)
            throw new InvalidOperationException(global::IRSnap.InterfaceLanguage.Text("素材不存在或已从索引移除。", "Asset missing or removed."));
    }
}
