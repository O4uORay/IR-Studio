using System.IO;
using RI.Infrastructure.Data;

namespace RI.DesktopHost;

/// <summary>Reconciles index records against disk without modifying the filesystem.</summary>
internal static class MissingLibraryIndex
{
    internal static bool ContainsPath(string root, string path)
    {
        root = Path.TrimEndingDirectorySeparator(root);
        return path.Equals(root, StringComparison.OrdinalIgnoreCase) ||
            path.StartsWith(Path.EndsInDirectorySeparator(root) ? root : root + Path.DirectorySeparatorChar,
                StringComparison.OrdinalIgnoreCase);
    }

    private static bool ConfirmMissing(string path)
    {
        try
        {
            var fullPath = Path.TrimEndingDirectorySeparator(Path.GetFullPath(path));
            var root = Path.GetPathRoot(fullPath);
            if (string.IsNullOrEmpty(root) || !Directory.Exists(root)) return false;
            _ = File.GetAttributes(fullPath);
            return false;
        }
        catch (Exception ex) when (ex is FileNotFoundException or DirectoryNotFoundException)
        {
            // Exists() alone treats unavailable drives and permission failures as absence.
            for (var parent = Path.GetDirectoryName(path); parent is not null; parent = Path.GetDirectoryName(parent))
            {
                try
                {
                    var attributes = File.GetAttributes(parent);
                    return (attributes & (FileAttributes.Directory | FileAttributes.ReparsePoint)) == FileAttributes.Directory;
                }
                catch (Exception missing) when (missing is FileNotFoundException or DirectoryNotFoundException) { }
                catch (Exception inaccessible) when (inaccessible is IOException or UnauthorizedAccessException
                    or ArgumentException or NotSupportedException) { return false; }
            }
            return false;
        }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException
            or ArgumentException or NotSupportedException)
        {
            return false;
        }
    }

    internal static bool Prune(IReadOnlyCollection<string>? affectedPaths)
    {
        bool InScope(string path) => affectedPaths is null || affectedPaths.Any(affected => ContainsPath(affected, path));
        using var connection = DatabaseFactory.Open();
        var missingImages = new List<(long Id, string Path, long ModifiedAt)>();
        var missingFolders = new List<(long Id, string Path)>();
        using (var probe = connection.CreateCommand())
        {
            probe.CommandText = "SELECT id,path,mtime FROM images";
            using (var rows = probe.ExecuteReader())
                while (rows.Read())
                {
                    var path = rows.GetString(1);
                    if (InScope(path) && ConfirmMissing(path)) missingImages.Add((rows.GetInt64(0), path, rows.GetInt64(2)));
                }

            probe.CommandText = "SELECT id,path FROM folders";
            using var folders = probe.ExecuteReader();
            while (folders.Read())
            {
                var path = folders.GetString(1);
                if (InScope(path) && ConfirmMissing(path)) missingFolders.Add((folders.GetInt64(0), path));
            }
        }
        if (missingImages.Count == 0 && missingFolders.Count == 0) return false;

        using var transaction = connection.BeginTransaction();
        using var command = connection.CreateCommand();
        command.Transaction = transaction;
        var id = command.Parameters.Add("$id", Microsoft.Data.Sqlite.SqliteType.Integer);
        var pathParam = command.Parameters.Add("$path", Microsoft.Data.Sqlite.SqliteType.Text);
        var stamp = command.Parameters.Add("$mtime", Microsoft.Data.Sqlite.SqliteType.Integer);
        stamp.Value = 0;
        var changed = false;
        foreach (var image in missingImages)
        {
            if (!ConfirmMissing(image.Path)) continue;
            id.Value = image.Id;
            pathParam.Value = image.Path;
            stamp.Value = image.ModifiedAt;
            command.CommandText = "DELETE FROM images WHERE id=$id AND path=$path AND mtime=$mtime";
            changed |= command.ExecuteNonQuery() != 0;
        }

        foreach (var folder in missingFolders)
        {
            if (!ConfirmMissing(folder.Path)) continue;
            id.Value = folder.Id;
            pathParam.Value = folder.Path;
            // Preserve surviving child collections and independently registered roots when the parent is gone.
            command.CommandText = """
                UPDATE workspace_nodes SET parent_id = (SELECT parent_id FROM workspace_nodes WHERE linked_folder_id=$id)
                WHERE parent_id = (SELECT id FROM workspace_nodes WHERE linked_folder_id=$id)
                  AND EXISTS (SELECT 1 FROM folders WHERE id=$id AND path=$path)
                  AND NOT EXISTS (SELECT 1 FROM images WHERE folder_id=$id);
                DELETE FROM folders WHERE id=$id AND path=$path AND NOT EXISTS (SELECT 1 FROM images WHERE folder_id=$id);
                """;
            changed |= command.ExecuteNonQuery() != 0;
        }
        transaction.Commit();
        return changed;
    }
}
