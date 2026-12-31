using System.IO;
using Microsoft.Data.Sqlite;
using RI.Core.Entities;
using RI.Core.Interfaces;

namespace RI.Infrastructure.Data;

public sealed record AudioMetadataOverride(string? Title, string? Artist, string? Album, string? CoverPath = null);

public sealed class LibraryRepository : ILibraryRepository
{
    public IReadOnlyList<long> SearchAssetIds(string query)
    {
        query = query.Trim();
        if (query.Length == 0) return Array.Empty<long>();

        using var connection = DatabaseFactory.Open();
        // Bind the needle once per search. Keep ordinal Unicode semantics while
        // skipping the managed callback entirely for absent metadata and notes.
        connection.CreateFunction<string?, bool>(
            "ir_contains", value => value?.Contains(query, StringComparison.OrdinalIgnoreCase) == true,
            isDeterministic: true);
        using var command = connection.CreateCommand();
        command.CommandText = """
            SELECT i.id
            FROM images AS i
            LEFT JOIN image_metadata AS m ON m.path = i.path
            WHERE ir_contains(i.file_name)
               OR (i.display_name IS NOT NULL AND ir_contains(i.display_name))
               OR (i.note IS NOT NULL AND ir_contains(i.note))
               OR (m.prompt IS NOT NULL AND ir_contains(m.prompt))
               OR (m.negative_prompt IS NOT NULL AND ir_contains(m.negative_prompt))
               OR (m.model IS NOT NULL AND ir_contains(m.model))
               OR (m.loras IS NOT NULL AND ir_contains(m.loras))
               OR EXISTS (
                   SELECT 1 FROM image_tags AS it JOIN tags AS t ON t.id = it.tag_id
                   WHERE it.image_id = i.id AND ir_contains(t.name)
               );
            """;
        using var reader = command.ExecuteReader();
        var matches = new List<long>();
        while (reader.Read()) matches.Add(reader.GetInt64(0));
        return matches;
    }

    public IReadOnlyDictionary<long, AudioMetadataOverride> GetAudioMetadataOverrides(
        IReadOnlyList<long>? assetIds = null)
    {
        if (assetIds is { Count: 0 }) return new Dictionary<long, AudioMetadataOverride>();
        using var connection = DatabaseFactory.Open();
        using var command = connection.CreateCommand();
        command.CommandText = "SELECT asset_id, title, artist, album, cover_path FROM audio_metadata_overrides";
        if (assetIds is not null)
        {
            var parameters = new string[assetIds.Count];
            for (var index = 0; index < assetIds.Count; index++)
            {
                var parameter = parameters[index] = $"$id{index}";
                command.Parameters.AddWithValue(parameter, assetIds[index]);
            }
            command.CommandText += $" WHERE asset_id IN ({string.Join(", ", parameters)})";
        }

        using var reader = command.ExecuteReader();
        var rows = new Dictionary<long, AudioMetadataOverride>();
        while (reader.Read())
        {
            rows.Add(reader.GetInt64(0), new(
                reader.IsDBNull(1) ? null : reader.GetString(1),
                reader.IsDBNull(2) ? null : reader.GetString(2),
                reader.IsDBNull(3) ? null : reader.GetString(3),
                reader.IsDBNull(4) ? null : reader.GetString(4)));
        }
        return rows;
    }

    public bool SetAudioMetadataOverride(long assetId, AudioMetadataOverride metadata)
    {
        using var connection = DatabaseFactory.Open();
        using var command = connection.CreateCommand();
        command.Parameters.AddWithValue("$id", assetId);
        if (metadata is { Title: null, Artist: null, Album: null, CoverPath: null })
        {
            command.CommandText = "DELETE FROM audio_metadata_overrides WHERE asset_id = $id;";
            command.ExecuteNonQuery();
            return true;
        }

        command.CommandText = """
            INSERT INTO audio_metadata_overrides (asset_id, title, artist, album, cover_path)
            SELECT id, $title, $artist, $album, $cover FROM images
            WHERE id = $id AND hidden = 0 AND EXISTS (
                SELECT 1 FROM folders WHERE folders.id = images.folder_id AND is_enabled = 1
            )
            ON CONFLICT(asset_id) DO UPDATE SET title = excluded.title, artist = excluded.artist, album = excluded.album, cover_path = excluded.cover_path;
            """;
        command.Parameters.AddWithValue("$title", (object?)metadata.Title ?? DBNull.Value);
        command.Parameters.AddWithValue("$artist", (object?)metadata.Artist ?? DBNull.Value);
        command.Parameters.AddWithValue("$cover", (object?)metadata.CoverPath ?? DBNull.Value);
        command.Parameters.AddWithValue("$album", (object?)metadata.Album ?? DBNull.Value);
        return command.ExecuteNonQuery() == 1;
    }

    public string? GetAssetColor(long assetId)
    {
        using var connection = DatabaseFactory.Open();
        using var command = connection.CreateCommand();
        command.CommandText = "SELECT color FROM asset_colors WHERE image_id = $id;";
        command.Parameters.AddWithValue("$id", assetId);
        return command.ExecuteScalar() as string;
    }

    public string SetAssetColor(long assetId, string color)
    {
        if (color.Length != 7 || color[0] != '#' || !color.Skip(1).All(Uri.IsHexDigit))
            throw new ArgumentException("颜色必须是 #RRGGBB 格式。", nameof(color));
        var normalized = color.ToLowerInvariant();
        using var connection = DatabaseFactory.Open();
        using var command = connection.CreateCommand();
        command.CommandText = """
            INSERT INTO asset_colors (image_id, color)
            SELECT id, $color FROM images WHERE id = $id
            ON CONFLICT(image_id) DO UPDATE SET color = excluded.color;
            """;
        command.Parameters.AddWithValue("$id", assetId);
        command.Parameters.AddWithValue("$color", normalized);
        if (command.ExecuteNonQuery() == 0) throw new InvalidOperationException("素材不存在或已从索引移除。");
        return normalized;
    }

    public LibraryFolder AddFolder(string path)
    {
        var full = Path.GetFullPath(path);
        var name = new DirectoryInfo(full).Name;

        using var connection = DatabaseFactory.Open();
        using (var cmd = connection.CreateCommand())
        {
            cmd.CommandText = "INSERT OR IGNORE INTO folders (path, name, added_at) VALUES ($p, $n, $t);";
            cmd.Parameters.AddWithValue("$p", full);
            cmd.Parameters.AddWithValue("$n", name);
            cmd.Parameters.AddWithValue("$t", DateTimeOffset.UtcNow.ToUnixTimeMilliseconds());
            cmd.ExecuteNonQuery();
        }

        // 再次导入一个旧目录时应恢复它，而不是继续沿用旧版留下的禁用状态。
        using (var enable = connection.CreateCommand())
        {
            enable.CommandText = "UPDATE folders SET is_enabled = 1 WHERE path = $p;";
            enable.Parameters.AddWithValue("$p", full);
            enable.ExecuteNonQuery();
        }

        using (var sel = connection.CreateCommand())
        {
            sel.CommandText = "SELECT id, path, name, added_at, is_enabled, group_id FROM folders WHERE path = $p;";
            sel.Parameters.AddWithValue("$p", full);
            using var reader = sel.ExecuteReader();
            if (reader.Read())
            {
                return new LibraryFolder
                {
                    Id = reader.GetInt64(0),
                    Path = reader.GetString(1),
                    Name = reader.GetString(2),
                    AddedAt = reader.GetInt64(3),
                    IsEnabled = reader.GetInt64(4) != 0,
                    GroupId = reader.IsDBNull(5) ? null : reader.GetInt64(5),
                };
            }
        }

        throw new InvalidOperationException("添加文件夹失败：" + full);
    }

    public IReadOnlyList<LibraryFolder> GetFolders()
    {
        var list = new List<LibraryFolder>();
        using var connection = DatabaseFactory.Open();
        using var cmd = connection.CreateCommand();
        cmd.CommandText = "SELECT id, path, name, added_at, is_enabled, group_id FROM folders ORDER BY added_at;";
        using var reader = cmd.ExecuteReader();
        while (reader.Read())
        {
            list.Add(new LibraryFolder
            {
                Id = reader.GetInt64(0),
                Path = reader.GetString(1),
                Name = reader.GetString(2),
                AddedAt = reader.GetInt64(3),
                IsEnabled = reader.GetInt64(4) != 0,
                GroupId = reader.IsDBNull(5) ? null : reader.GetInt64(5),
            });
        }
        return list;
    }

    public void RemoveFolder(long folderId)
    {
        using var connection = DatabaseFactory.Open();
        using var cmd = connection.CreateCommand();
        cmd.CommandText = "DELETE FROM folders WHERE id = $id;";
        cmd.Parameters.AddWithValue("$id", folderId);
        cmd.ExecuteNonQuery();
    }

    public void SetFolderEnabled(long folderId, bool enabled)
    {
        using var connection = DatabaseFactory.Open();
        using var cmd = connection.CreateCommand();
        cmd.CommandText = "UPDATE folders SET is_enabled = $e WHERE id = $id;";
        cmd.Parameters.AddWithValue("$e", enabled ? 1 : 0);
        cmd.Parameters.AddWithValue("$id", folderId);
        cmd.ExecuteNonQuery();
    }

    private static void BindImage(SqliteCommand cmd, ImageItem item)
    {
        cmd.Parameters.AddWithValue("$p", item.Path);
        cmd.Parameters.AddWithValue("$f", item.FileName);
        cmd.Parameters.AddWithValue("$e", item.Extension);
        cmd.Parameters.AddWithValue("$s", item.SizeBytes);
        cmd.Parameters.AddWithValue("$m", item.ModifiedAt);
        cmd.Parameters.AddWithValue("$w", (object?)item.Width ?? DBNull.Value);
        cmd.Parameters.AddWithValue("$h", (object?)item.Height ?? DBNull.Value);
        cmd.Parameters.AddWithValue("$fo", item.FolderId);
        cmd.Parameters.AddWithValue("$ts", item.ThumbState);
        cmd.Parameters.AddWithValue("$st", item.Status);
        cmd.Parameters.AddWithValue("$i", item.IndexedAt);
    }

    public const int MaxImportBatchSize = 16;

    public (long Id, bool Inserted, bool Updated) ImportImage(ImageItem item)
        => ImportImages([item], CancellationToken.None)[0];

    // Keep the immediate transaction short. Only pre-validated rows belong here,
    // never image decoding, thumbnail work, or progress callbacks.
    public (long Id, bool Inserted, bool Updated)[] ImportImages(
        IReadOnlyList<ImageItem> items, CancellationToken cancellation, bool favorite = false)
    {
        cancellation.ThrowIfCancellationRequested();
        if (items.Count == 0) return [];
        ArgumentOutOfRangeException.ThrowIfGreaterThan(items.Count, MaxImportBatchSize, nameof(items));
        var rows = new (long Id, bool Inserted, bool Updated)[items.Count];
        using var connection = DatabaseFactory.Open();
        using var tx = connection.BeginTransaction(deferred: false);
        using var insert = connection.CreateCommand();
        insert.Transaction = tx;
        insert.CommandText = """
            INSERT INTO images (path,file_name,ext,size_bytes,mtime,width,height,folder_id,thumb_state,status,indexed_at)
            VALUES ($p,$f,$e,$s,$m,$w,$h,$fo,$ts,$st,$i)
            ON CONFLICT(path) DO NOTHING RETURNING id;
            """;
        using var update = connection.CreateCommand();
        update.Transaction = tx;
        update.CommandText = """
            UPDATE images SET size_bytes=$s,mtime=$m,width=$w,height=$h,folder_id=$fo,status=0
            WHERE path=$p AND (size_bytes IS NOT $s OR mtime IS NOT $m OR width IS NOT $w
                OR height IS NOT $h OR folder_id IS NOT $fo OR status IS NOT 0) RETURNING id;
            """;
        using var lookup = connection.CreateCommand();
        lookup.Transaction = tx;
        lookup.CommandText = "SELECT id FROM images WHERE path=$p";
        var path = lookup.Parameters.Add("$p", SqliteType.Text);

        for (var i = 0; i < items.Count; i++)
        {
            cancellation.ThrowIfCancellationRequested();
            var item = items[i];
            insert.Parameters.Clear();
            BindImage(insert, item);
            if (insert.ExecuteScalar() is long added)
            {
                rows[i] = (added, true, false);
                continue;
            }
            // The write lock keeps path ownership stable through classification.
            update.Parameters.Clear();
            BindImage(update, item);
            if (update.ExecuteScalar() is long changed)
            {
                rows[i] = (changed, false, true);
                continue;
            }
            path.Value = item.Path;
            var id = (long)(lookup.ExecuteScalar() ?? throw new InvalidOperationException("缺少索引记录"));
            rows[i] = (id, false, false);
        }

        if (favorite)
        {
            using var mark = connection.CreateCommand();
            mark.Transaction = tx;
            mark.CommandText = "UPDATE images SET favorite=1 WHERE id=$id";
            var id = mark.Parameters.Add("$id", SqliteType.Integer);
            foreach (var row in rows)
            {
                cancellation.ThrowIfCancellationRequested();
                id.Value = row.Id;
                if (mark.ExecuteNonQuery() == 0) throw new InvalidOperationException("缺少索引记录");
            }
        }

        cancellation.ThrowIfCancellationRequested();
        tx.Commit();
        return rows;
    }

    public long UpsertImage(ImageItem item)
    {
        using var connection = DatabaseFactory.Open();
        using (var cmd = connection.CreateCommand())
        {
            cmd.CommandText = """
                INSERT INTO images (path, file_name, ext, size_bytes, mtime, width, height, folder_id, thumb_state, status, indexed_at)
                VALUES ($p, $f, $e, $s, $m, $w, $h, $fo, $ts, $st, $i)
                ON CONFLICT(path) DO UPDATE SET
                    size_bytes = excluded.size_bytes,
                    mtime = excluded.mtime,
                    width = excluded.width,
                    height = excluded.height,
                    folder_id = excluded.folder_id,
                    status = 0;
                """;
            BindImage(cmd, item);
            cmd.ExecuteNonQuery();
        }

        using (var sel = connection.CreateCommand())
        {
            sel.CommandText = "SELECT id FROM images WHERE path = $p;";
            sel.Parameters.AddWithValue("$p", item.Path);
            return (long)sel.ExecuteScalar()!;
        }
    }

    public IReadOnlyList<ImageItem> GetImagesByFolder(long folderId)
    {
        var list = new List<ImageItem>();
        using var connection = DatabaseFactory.Open();
        using var cmd = connection.CreateCommand();
        cmd.CommandText = """
            SELECT id, path, file_name, ext, size_bytes, mtime, width, height, folder_id, thumb_state, status, favorite, indexed_at, display_name, note
            FROM images
            WHERE folder_id = $id
            ORDER BY file_name COLLATE NOCASE;
            """;
        cmd.Parameters.AddWithValue("$id", folderId);
        using var reader = cmd.ExecuteReader();
        while (reader.Read())
        {
            list.Add(new ImageItem
            {
                Id = reader.GetInt64(0),
                Path = reader.GetString(1),
                FileName = reader.GetString(2),
                Extension = reader.GetString(3),
                SizeBytes = reader.GetInt64(4),
                ModifiedAt = reader.GetInt64(5),
                Width = reader.IsDBNull(6) ? null : reader.GetInt32(6),
                Height = reader.IsDBNull(7) ? null : reader.GetInt32(7),
                FolderId = reader.GetInt64(8),
                ThumbState = reader.GetInt32(9),
                Status = reader.GetInt32(10),
                Favorite = reader.GetInt32(11),
                IndexedAt = reader.GetInt64(12),
                DisplayName = reader.IsDBNull(13) ? null : reader.GetString(13),
                Note = reader.IsDBNull(14) ? null : reader.GetString(14),
            });
        }
        return list;
    }

    public IReadOnlyList<ImageItem> GetImagesByFolders(IReadOnlyCollection<long> folderIds)
    {
        var ids = folderIds.Distinct().ToList();
        if (ids.Count == 0) return Array.Empty<ImageItem>();

        var placeholders = string.Join(", ", ids.Select((_, i) => "$id" + i));
        var list = new List<ImageItem>();
        using var connection = DatabaseFactory.Open();
        using var cmd = connection.CreateCommand();
        cmd.CommandText = $"""
            SELECT id, path, file_name, ext, size_bytes, mtime, width, height, folder_id, thumb_state, status, favorite, indexed_at, display_name, note
            FROM images
            WHERE folder_id IN ({placeholders}) AND hidden = 0
            ORDER BY file_name COLLATE NOCASE;
            """;
        for (var i = 0; i < ids.Count; i++)
            cmd.Parameters.AddWithValue("$id" + i, ids[i]);

        using var reader = cmd.ExecuteReader();
        while (reader.Read())
        {
            list.Add(new ImageItem
            {
                Id = reader.GetInt64(0),
                Path = reader.GetString(1),
                FileName = reader.GetString(2),
                Extension = reader.GetString(3),
                SizeBytes = reader.GetInt64(4),
                ModifiedAt = reader.GetInt64(5),
                Width = reader.IsDBNull(6) ? null : reader.GetInt32(6),
                Height = reader.IsDBNull(7) ? null : reader.GetInt32(7),
                FolderId = reader.GetInt64(8),
                ThumbState = reader.GetInt32(9),
                Status = reader.GetInt32(10),
                Favorite = reader.GetInt32(11),
                IndexedAt = reader.GetInt64(12),
                DisplayName = reader.IsDBNull(13) ? null : reader.GetString(13),
                Note = reader.IsDBNull(14) ? null : reader.GetString(14),
            });
        }
        return list;
    }

    public long RecordView(string path)
    {
        using var connection = DatabaseFactory.Open();
        using var cmd = connection.CreateCommand();
        cmd.CommandText = "INSERT INTO view_history (path, viewed_at) VALUES ($p, $t);";
        cmd.Parameters.AddWithValue("$p", Path.GetFullPath(path));
        var lastViewedAt = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
        cmd.Parameters.AddWithValue("$t", lastViewedAt);
        cmd.ExecuteNonQuery();
        return lastViewedAt;
    }

    public IReadOnlyList<RecentView> GetLatestViews()
    {
        var list = new List<RecentView>();
        using var connection = DatabaseFactory.Open();
        using var cmd = connection.CreateCommand();
        cmd.CommandText = """
            SELECT path, MAX(viewed_at) FROM view_history
            GROUP BY path COLLATE NOCASE
            ORDER BY MAX(viewed_at) DESC, MAX(id) DESC;
            """;
        using var reader = cmd.ExecuteReader();
        while (reader.Read())
            list.Add(new RecentView { Path = reader.GetString(0), ViewedAt = reader.GetInt64(1) });
        return list;
    }

    public IReadOnlyList<RecentView> GetRecentViews(int limit = 200)
    {
        var list = new List<RecentView>();
        using var connection = DatabaseFactory.Open();
        using var cmd = connection.CreateCommand();
        cmd.CommandText = """
            SELECT path, viewed_at FROM view_history
            ORDER BY viewed_at DESC
            LIMIT $limit;
            """;
        cmd.Parameters.AddWithValue("$limit", limit);
        using var reader = cmd.ExecuteReader();
        while (reader.Read())
        {
            list.Add(new RecentView
            {
                Path = reader.GetString(0),
                ViewedAt = reader.GetInt64(1),
            });
        }
        return list;
    }

    public void DeleteImageByPath(string path)
    {
        using var connection = DatabaseFactory.Open();
        using var cmd = connection.CreateCommand();
        cmd.CommandText = "DELETE FROM images WHERE path = $p;";
        cmd.Parameters.AddWithValue("$p", Path.GetFullPath(path));
        cmd.ExecuteNonQuery();
    }

    public void UpdateImagePath(string oldPath, string newPath, string newFileName, string newExtension)
    {
        using var connection = DatabaseFactory.Open();
        using var cmd = connection.CreateCommand();
        cmd.CommandText = """
            UPDATE images
            SET path = $n, file_name = $f, ext = $e
            WHERE path = $o;
            """;
        cmd.Parameters.AddWithValue("$n", Path.GetFullPath(newPath));
        cmd.Parameters.AddWithValue("$f", newFileName);
        cmd.Parameters.AddWithValue("$e", newExtension);
        cmd.Parameters.AddWithValue("$o", Path.GetFullPath(oldPath));
        cmd.ExecuteNonQuery();
    }

    public Group AddGroup(string name)
    {
        using var connection = DatabaseFactory.Open();
        int nextPos;
        using (var q = connection.CreateCommand())
        {
            q.CommandText = "SELECT COALESCE(MAX(position), -1) + 1 FROM groups;";
            nextPos = (int)(long)q.ExecuteScalar()!;
        }
        using (var cmd = connection.CreateCommand())
        {
            cmd.CommandText = "INSERT INTO groups (name, position) VALUES ($n, $p);";
            cmd.Parameters.AddWithValue("$n", name);
            cmd.Parameters.AddWithValue("$p", nextPos);
            cmd.ExecuteNonQuery();
        }
        using (var sel = connection.CreateCommand())
        {
            sel.CommandText = "SELECT id, name, position FROM groups WHERE id = last_insert_rowid();";
            using var reader = sel.ExecuteReader();
            if (reader.Read())
            {
                return new Group
                {
                    Id = reader.GetInt64(0),
                    Name = reader.GetString(1),
                    Position = reader.GetInt32(2),
                };
            }
        }
        throw new InvalidOperationException("创建组失败");
    }

    public IReadOnlyList<Group> GetGroups()
    {
        var list = new List<Group>();
        using var connection = DatabaseFactory.Open();
        using var cmd = connection.CreateCommand();
        cmd.CommandText = "SELECT id, name, position FROM groups ORDER BY position, id;";
        using var reader = cmd.ExecuteReader();
        while (reader.Read())
        {
            list.Add(new Group
            {
                Id = reader.GetInt64(0),
                Name = reader.GetString(1),
                Position = reader.GetInt32(2),
            });
        }
        return list;
    }

    public void RenameGroup(long groupId, string name)
    {
        using var connection = DatabaseFactory.Open();
        using var cmd = connection.CreateCommand();
        cmd.CommandText = "UPDATE groups SET name = $n WHERE id = $id;";
        cmd.Parameters.AddWithValue("$n", name);
        cmd.Parameters.AddWithValue("$id", groupId);
        cmd.ExecuteNonQuery();
    }

    public void DeleteGroup(long groupId)
    {
        using var connection = DatabaseFactory.Open();
        using (var cmd = connection.CreateCommand())
        {
            cmd.CommandText = "UPDATE folders SET group_id = NULL WHERE group_id = $id;";
            cmd.Parameters.AddWithValue("$id", groupId);
            cmd.ExecuteNonQuery();
        }
        using (var cmd = connection.CreateCommand())
        {
            cmd.CommandText = "DELETE FROM groups WHERE id = $id;";
            cmd.Parameters.AddWithValue("$id", groupId);
            cmd.ExecuteNonQuery();
        }
    }

    public void SetGroupPosition(long groupId, int position)
    {
        using var connection = DatabaseFactory.Open();
        using var cmd = connection.CreateCommand();
        cmd.CommandText = "UPDATE groups SET position = $p WHERE id = $id;";
        cmd.Parameters.AddWithValue("$p", position);
        cmd.Parameters.AddWithValue("$id", groupId);
        cmd.ExecuteNonQuery();
    }

    public void SetFolderGroup(long folderId, long? groupId)
    {
        using var connection = DatabaseFactory.Open();
        using var cmd = connection.CreateCommand();
        cmd.CommandText = "UPDATE folders SET group_id = $g WHERE id = $id;";
        cmd.Parameters.AddWithValue("$g", (object?)groupId ?? DBNull.Value);
        cmd.Parameters.AddWithValue("$id", folderId);
        cmd.ExecuteNonQuery();
    }

    public void HideImage(string path)
    {
        using var connection = DatabaseFactory.Open();
        using var cmd = connection.CreateCommand();
        cmd.CommandText = "UPDATE images SET hidden = 1 WHERE path = $p;";
        cmd.Parameters.AddWithValue("$p", Path.GetFullPath(path));
        if (cmd.ExecuteNonQuery() == 0) throw new InvalidOperationException("素材不存在或已从索引移除。");
    }

    public void UnhideImage(string path)
    {
        using var connection = DatabaseFactory.Open();
        using var cmd = connection.CreateCommand();
        cmd.CommandText = "UPDATE images SET hidden = 0 WHERE path = $p;";
        cmd.Parameters.AddWithValue("$p", Path.GetFullPath(path));
        if (cmd.ExecuteNonQuery() == 0) throw new InvalidOperationException("素材不存在或已从索引移除。");
    }

    public IReadOnlyList<ImageItem> GetHiddenImages()
    {
        var list = new List<ImageItem>();
        using var connection = DatabaseFactory.Open();
        using var cmd = connection.CreateCommand();
        cmd.CommandText = """
            SELECT id, path, file_name, ext, size_bytes, mtime, width, height, folder_id, thumb_state, status, favorite, indexed_at, display_name, note
            FROM images
            WHERE hidden = 1
            ORDER BY file_name COLLATE NOCASE;
            """;
        using var reader = cmd.ExecuteReader();
        while (reader.Read())
        {
            list.Add(new ImageItem
            {
                Id = reader.GetInt64(0),
                Path = reader.GetString(1),
                FileName = reader.GetString(2),
                Extension = reader.GetString(3),
                SizeBytes = reader.GetInt64(4),
                ModifiedAt = reader.GetInt64(5),
                Width = reader.IsDBNull(6) ? null : reader.GetInt32(6),
                Height = reader.IsDBNull(7) ? null : reader.GetInt32(7),
                FolderId = reader.GetInt64(8),
                ThumbState = reader.GetInt32(9),
                Status = reader.GetInt32(10),
                Favorite = reader.GetInt32(11),
                IndexedAt = reader.GetInt64(12),
                DisplayName = reader.IsDBNull(13) ? null : reader.GetString(13),
                Note = reader.IsDBNull(14) ? null : reader.GetString(14),
            });
        }
        return list;
    }

    public void SetFavorite(string path, bool favorite)
    {
        using var connection = DatabaseFactory.Open();
        using var cmd = connection.CreateCommand();
        cmd.CommandText = "UPDATE images SET favorite = $f WHERE path = $p;";
        cmd.Parameters.AddWithValue("$f", favorite ? 1 : 0);
        cmd.Parameters.AddWithValue("$p", Path.GetFullPath(path));
        if (cmd.ExecuteNonQuery() == 0) throw new InvalidOperationException("素材不存在或已从索引移除。");
    }

    public void SetImageInfo(string path, string? displayName, string? note)
    {
        using var connection = DatabaseFactory.Open();
        using var cmd = connection.CreateCommand();
        cmd.CommandText = "UPDATE images SET display_name = $d, note = $n WHERE path = $p;";
        cmd.Parameters.AddWithValue("$d", string.IsNullOrWhiteSpace(displayName) ? (object?)null : displayName!.Trim());
        cmd.Parameters.AddWithValue("$n", string.IsNullOrWhiteSpace(note) ? (object?)null : note!.Trim());
        cmd.Parameters.AddWithValue("$p", Path.GetFullPath(path));
        cmd.ExecuteNonQuery();
    }

    public bool IsFavorite(string path)
    {
        using var connection = DatabaseFactory.Open();
        using var cmd = connection.CreateCommand();
        cmd.CommandText = "SELECT favorite FROM images WHERE path = $p;";
        cmd.Parameters.AddWithValue("$p", Path.GetFullPath(path));
        return (long?)cmd.ExecuteScalar() == 1;
    }

    public IReadOnlyList<ImageItem> GetFavoriteImages()
    {
        var list = new List<ImageItem>();
        using var connection = DatabaseFactory.Open();
        using var cmd = connection.CreateCommand();
        cmd.CommandText = """
            SELECT id, path, file_name, ext, size_bytes, mtime, width, height, folder_id, thumb_state, status, favorite, indexed_at, display_name, note
            FROM images
            WHERE favorite = 1 AND hidden = 0
            ORDER BY file_name COLLATE NOCASE;
            """;
        using var reader = cmd.ExecuteReader();
        while (reader.Read())
        {
            list.Add(MapImage(reader));
        }
        return list;
    }

    public ImageItem? GetImageById(long id, bool availableOnly = false)
    {
        using var connection = DatabaseFactory.Open();
        using var command = connection.CreateCommand();
        command.CommandText = """
            SELECT id, path, file_name, ext, size_bytes, mtime, width, height, folder_id, thumb_state, status, favorite, indexed_at, display_name, note
            FROM images
            WHERE id = $id AND ($availableOnly = 0 OR (
                hidden = 0 AND EXISTS (SELECT 1 FROM folders WHERE folders.id = images.folder_id AND is_enabled = 1)
            ));
            """;
        command.Parameters.AddWithValue("$id", id);
        command.Parameters.AddWithValue("$availableOnly", availableOnly);
        using var reader = command.ExecuteReader();
        return reader.Read() ? MapImage(reader) : null;
    }

    public (ImageItem Item, bool Hidden)? FindGalleryAsset(string path)
    {
        using var connection = DatabaseFactory.Open();
        using var command = connection.CreateCommand();
        command.CommandText = """
            SELECT id, path, file_name, ext, size_bytes, mtime, width, height, folder_id,
                   thumb_state, status, favorite, indexed_at, display_name, note, hidden
            FROM images WHERE path = $path AND
                (hidden = 1 OR EXISTS (SELECT 1 FROM folders WHERE folders.id = images.folder_id));
            """;
        command.Parameters.AddWithValue("$path", path);
        using var reader = command.ExecuteReader();
        return reader.Read() ? (MapImage(reader), reader.GetInt64(15) == 1) : null;
    }

    public long GetImageId(string path)
    {
        using var connection = DatabaseFactory.Open();
        using var cmd = connection.CreateCommand();
        cmd.CommandText = "SELECT id FROM images WHERE path = $p;";
        cmd.Parameters.AddWithValue("$p", Path.GetFullPath(path));
        return (long?)cmd.ExecuteScalar() ?? 0;
    }

    public Category AddCategory(string name)
    {
        using var connection = DatabaseFactory.Open();
        int nextPos;
        using (var q = connection.CreateCommand())
        {
            q.CommandText = "SELECT COALESCE(MAX(position), -1) + 1 FROM categories;";
            nextPos = (int)(long)q.ExecuteScalar()!;
        }
        using (var cmd = connection.CreateCommand())
        {
            cmd.CommandText = "INSERT INTO categories (name, position) VALUES ($n, $p);";
            cmd.Parameters.AddWithValue("$n", name);
            cmd.Parameters.AddWithValue("$p", nextPos);
            cmd.ExecuteNonQuery();
        }
        using (var sel = connection.CreateCommand())
        {
            sel.CommandText = "SELECT id, name, position FROM categories WHERE id = last_insert_rowid();";
            using var reader = sel.ExecuteReader();
            if (reader.Read())
            {
                return new Category
                {
                    Id = reader.GetInt64(0),
                    Name = reader.GetString(1),
                    Position = reader.GetInt32(2),
                };
            }
        }
        throw new InvalidOperationException("创建分类失败");
    }

    public IReadOnlyList<Category> GetCategories()
    {
        var list = new List<Category>();
        using var connection = DatabaseFactory.Open();
        using var cmd = connection.CreateCommand();
        cmd.CommandText = """
            SELECT c.id, c.name, c.position,
                   (SELECT COUNT(*) FROM image_categories ic WHERE ic.category_id = c.id) AS cnt
            FROM categories c
            ORDER BY c.position, c.id;
            """;
        using var reader = cmd.ExecuteReader();
        while (reader.Read())
        {
            list.Add(new Category
            {
                Id = reader.GetInt64(0),
                Name = reader.GetString(1),
                Position = reader.GetInt32(2),
                Count = reader.GetInt32(3),
            });
        }
        return list;
    }

    public void RenameCategory(long categoryId, string name)
    {
        using var connection = DatabaseFactory.Open();
        using var cmd = connection.CreateCommand();
        cmd.CommandText = "UPDATE categories SET name = $n WHERE id = $id;";
        cmd.Parameters.AddWithValue("$n", name);
        cmd.Parameters.AddWithValue("$id", categoryId);
        cmd.ExecuteNonQuery();
    }

    public void DeleteCategory(long categoryId)
    {
        using var connection = DatabaseFactory.Open();
        using (var cmd = connection.CreateCommand())
        {
            cmd.CommandText = "DELETE FROM image_categories WHERE category_id = $id;";
            cmd.Parameters.AddWithValue("$id", categoryId);
            cmd.ExecuteNonQuery();
        }
        using (var cmd = connection.CreateCommand())
        {
            cmd.CommandText = "DELETE FROM categories WHERE id = $id;";
            cmd.Parameters.AddWithValue("$id", categoryId);
            cmd.ExecuteNonQuery();
        }
    }

    public void SetCategoryPosition(long categoryId, int position)
    {
        using var connection = DatabaseFactory.Open();
        using var cmd = connection.CreateCommand();
        cmd.CommandText = "UPDATE categories SET position = $p WHERE id = $id;";
        cmd.Parameters.AddWithValue("$p", position);
        cmd.Parameters.AddWithValue("$id", categoryId);
        cmd.ExecuteNonQuery();
    }

    public void AddImageToCategory(long imageId, long categoryId)
    {
        if (imageId <= 0) return;
        using var connection = DatabaseFactory.Open();
        using var cmd = connection.CreateCommand();
        cmd.CommandText = "INSERT OR IGNORE INTO image_categories (image_id, category_id) VALUES ($i, $c);";
        cmd.Parameters.AddWithValue("$i", imageId);
        cmd.Parameters.AddWithValue("$c", categoryId);
        cmd.ExecuteNonQuery();
    }

    public void RemoveImageFromCategory(long imageId, long categoryId)
    {
        if (imageId <= 0) return;
        using var connection = DatabaseFactory.Open();
        using var cmd = connection.CreateCommand();
        cmd.CommandText = "DELETE FROM image_categories WHERE image_id = $i AND category_id = $c;";
        cmd.Parameters.AddWithValue("$i", imageId);
        cmd.Parameters.AddWithValue("$c", categoryId);
        cmd.ExecuteNonQuery();
    }

    public IReadOnlyList<ImageItem> GetImagesByCategory(long categoryId, bool includeHidden = false)
    {
        var list = new List<ImageItem>();
        using var connection = DatabaseFactory.Open();
        using var cmd = connection.CreateCommand();
        cmd.CommandText = $"""
            SELECT i.id, i.path, i.file_name, i.ext, i.size_bytes, i.mtime, i.width, i.height, i.folder_id, i.thumb_state, i.status, i.favorite, i.indexed_at, i.display_name, i.note
            FROM images i
            JOIN image_categories ic ON ic.image_id = i.id
            WHERE ic.category_id = $c {(includeHidden ? "" : "AND i.hidden = 0")}
            ORDER BY i.file_name COLLATE NOCASE;
            """;
        cmd.Parameters.AddWithValue("$c", categoryId);
        using var reader = cmd.ExecuteReader();
        while (reader.Read())
        {
            list.Add(MapImage(reader));
        }
        return list;
    }

    private static ImageItem MapImage(Microsoft.Data.Sqlite.SqliteDataReader reader)
    {
        return new ImageItem
        {
            Id = reader.GetInt64(0),
            Path = reader.GetString(1),
            FileName = reader.GetString(2),
            Extension = reader.GetString(3),
            SizeBytes = reader.GetInt64(4),
            ModifiedAt = reader.GetInt64(5),
            Width = reader.IsDBNull(6) ? null : reader.GetInt32(6),
            Height = reader.IsDBNull(7) ? null : reader.GetInt32(7),
            FolderId = reader.GetInt64(8),
            ThumbState = reader.GetInt32(9),
            Status = reader.GetInt32(10),
            Favorite = reader.GetInt32(11),
            IndexedAt = reader.GetInt64(12),
                DisplayName = reader.IsDBNull(13) ? null : reader.GetString(13),
                Note = reader.IsDBNull(14) ? null : reader.GetString(14),
        };
    }
}
