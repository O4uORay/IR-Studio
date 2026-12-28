using System.IO;
using System.Security.Cryptography;
using Microsoft.Data.Sqlite;

namespace RI.Infrastructure.Data;

public sealed class DataSafetyException : Exception
{
    public DataSafetyException(string message) : base(message) { }
    public DataSafetyException(string message, Exception innerException) : base(message, innerException) { }
}

public sealed record DatabaseSnapshot(IReadOnlyDictionary<string, long> TableRowCounts)
{
    public bool HasSameRowsAs(DatabaseSnapshot other)
        => TableRowCounts.Count == other.TableRowCounts.Count
           && TableRowCounts.All(pair => other.TableRowCounts.TryGetValue(pair.Key, out var count) && count == pair.Value);
}

public static class SqliteDatabaseSafety
{
    private sealed record SourceFileState(string FileName, long Length, DateTime LastWriteTimeUtc, string Sha256);

    public static DatabaseSnapshot Inspect(string databasePath)
    {
        var fullPath = Path.GetFullPath(databasePath);
        if (!File.Exists(fullPath))
            throw new DataSafetyException($"数据库不存在：{fullPath}");
        if (new FileInfo(fullPath).Length == 0)
            throw new DataSafetyException($"数据库为空：{fullPath}");

        try
        {
            using var connection = OpenReadOnly(fullPath);
            using (var check = connection.CreateCommand())
            {
                check.CommandText = "PRAGMA quick_check;";
                using var reader = check.ExecuteReader();
                var results = new List<string>();
                while (reader.Read()) results.Add(reader.GetString(0));
                if (results.Count != 1 || !string.Equals(results[0], "ok", StringComparison.OrdinalIgnoreCase))
                    throw new DataSafetyException($"数据库完整性检查失败：{string.Join("; ", results)}");
            }

            var tables = new List<string>();
            using (var command = connection.CreateCommand())
            {
                command.CommandText = "SELECT name FROM sqlite_schema WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name;";
                using var reader = command.ExecuteReader();
                while (reader.Read()) tables.Add(reader.GetString(0));
            }

            var counts = new SortedDictionary<string, long>(StringComparer.Ordinal);
            foreach (var table in tables)
            {
                using var command = connection.CreateCommand();
                command.CommandText = $"SELECT COUNT(*) FROM \"{table.Replace("\"", "\"\"")}\";";
                counts[table] = Convert.ToInt64(command.ExecuteScalar());
            }

            return new DatabaseSnapshot(counts);
        }
        catch (DataSafetyException)
        {
            throw;
        }
        catch (Exception ex)
        {
            throw new DataSafetyException($"数据库安全检查失败：{fullPath}", ex);
        }
    }

    public static DatabaseSnapshot CreateVerifiedBackup(string sourceDatabasePath, string destinationDatabasePath)
    {
        var sourcePath = Path.GetFullPath(sourceDatabasePath);
        var destinationPath = Path.GetFullPath(destinationDatabasePath);
        if (PathsEqual(sourcePath, destinationPath))
            throw new DataSafetyException("备份目标不能与源数据库相同。");
        if (File.Exists(destinationPath))
            throw new DataSafetyException($"备份目标已存在，拒绝覆盖：{destinationPath}");

        var sourceSnapshot = Inspect(sourcePath);

        try
        {
            var parent = Path.GetDirectoryName(destinationPath)
                ?? throw new DataSafetyException($"无法确定备份目录：{destinationPath}");
            Directory.CreateDirectory(parent);

            using (var source = OpenReadOnly(sourcePath))
            using (var destination = new SqliteConnection(new SqliteConnectionStringBuilder
            {
                DataSource = destinationPath,
                Mode = SqliteOpenMode.ReadWriteCreate,
                Cache = SqliteCacheMode.Private,
                ForeignKeys = true,
                Pooling = false,
            }.ToString()))
            {
                destination.Open();
                source.BackupDatabase(destination);
                // The new copy must be self-contained, including committed WAL pages.
                using var journal = destination.CreateCommand();
                journal.CommandText = "PRAGMA journal_mode=DELETE;";
                if (!string.Equals(journal.ExecuteScalar() as string,"delete",StringComparison.OrdinalIgnoreCase))
                    throw new DataSafetyException("无法生成独立数据库备份。");
            }

            var destinationSnapshot = Inspect(destinationPath);
            if (!sourceSnapshot.HasSameRowsAs(destinationSnapshot))
                throw new DataSafetyException("备份数据库与源数据库的表或记录数不一致。");

            return destinationSnapshot;
        }
        catch (Exception ex)
        {
            TryDeleteGeneratedFile(destinationPath);
            if (ex is DataSafetyException) throw;
            throw new DataSafetyException($"无法创建经过验证的数据库备份：{destinationPath}", ex);
        }
    }

    public static DatabaseSnapshot CreateVerifiedBackupFromStableFileSnapshot(
        string sourceDatabasePath,
        string destinationDatabasePath,
        string snapshotWorkingDirectory)
    {
        var sourcePath = Path.GetFullPath(sourceDatabasePath);
        var destinationPath = Path.GetFullPath(destinationDatabasePath);
        var workingDirectory = Path.GetFullPath(snapshotWorkingDirectory);
        var sourceDirectory = Path.GetDirectoryName(sourcePath)
            ?? throw new DataSafetyException($"无法确定旧数据库目录：{sourcePath}");

        if (IsSameOrInside(workingDirectory, sourceDirectory))
            throw new DataSafetyException("迁移工作目录不能位于旧数据目录内。");
        if (Directory.Exists(workingDirectory) || File.Exists(workingDirectory))
            throw new DataSafetyException($"迁移工作目录已存在：{workingDirectory}");

        try
        {
            var before = CaptureSourceFiles(sourcePath);
            Directory.CreateDirectory(workingDirectory);
            foreach (var state in before.Values)
            {
                var sourceFile = Path.Combine(sourceDirectory, state.FileName);
                var targetFile = Path.Combine(workingDirectory, state.FileName);
                File.Copy(sourceFile, targetFile, overwrite: false);
                File.SetLastWriteTimeUtc(targetFile, state.LastWriteTimeUtc);
                if (!string.Equals(state.Sha256, ComputeSha256(targetFile), StringComparison.Ordinal))
                    throw new DataSafetyException($"旧数据库文件快照校验失败：{sourceFile}");
            }

            var after = CaptureSourceFiles(sourcePath);
            if (!SourceStatesEqual(before, after))
                throw new DataSafetyException("旧数据库在生成迁移快照期间发生变化。请关闭其他 IR Studio 窗口后重试。");

            return CreateVerifiedBackup(
                Path.Combine(workingDirectory, Path.GetFileName(sourcePath)),
                destinationPath);
        }
        catch (DataSafetyException)
        {
            throw;
        }
        catch (Exception ex)
        {
            throw new DataSafetyException("无法从旧数据库创建稳定的只读文件快照。旧目录未被修改。", ex);
        }
        finally
        {
            TryDeleteGeneratedDirectory(workingDirectory);
        }
    }

    public static string ComputeSha256(string path)
    {
        using var stream = File.OpenRead(path);
        return Convert.ToHexString(SHA256.HashData(stream));
    }

    private static SqliteConnection OpenReadOnly(string path)
    {
        var connection = new SqliteConnection(new SqliteConnectionStringBuilder
        {
            DataSource = path,
            Mode = SqliteOpenMode.ReadOnly,
            Cache = SqliteCacheMode.Private,
            ForeignKeys = true,
            DefaultTimeout = 5,
            Pooling = false,
        }.ToString());
        connection.Open();
        return connection;
    }

    private static bool PathsEqual(string left, string right)
        => string.Equals(
            Path.TrimEndingDirectorySeparator(Path.GetFullPath(left)),
            Path.TrimEndingDirectorySeparator(Path.GetFullPath(right)),
            StringComparison.OrdinalIgnoreCase);

    private static Dictionary<string, SourceFileState> CaptureSourceFiles(string databasePath)
    {
        var files = new[] { databasePath, databasePath + "-wal", databasePath + "-shm" };
        var states = new Dictionary<string, SourceFileState>(StringComparer.OrdinalIgnoreCase);
        foreach (var path in files)
        {
            if (!File.Exists(path)) continue;
            var info = new FileInfo(path);
            states[info.Name] = new SourceFileState(info.Name, info.Length, info.LastWriteTimeUtc, ComputeSha256(path));
        }

        if (!states.ContainsKey(Path.GetFileName(databasePath)))
            throw new DataSafetyException($"旧数据库不存在：{databasePath}");
        return states;
    }

    private static bool SourceStatesEqual(
        IReadOnlyDictionary<string, SourceFileState> before,
        IReadOnlyDictionary<string, SourceFileState> after)
        => before.Count == after.Count
           && before.All(pair => after.TryGetValue(pair.Key, out var state) && pair.Value == state);

    private static bool IsSameOrInside(string candidate, string parent)
    {
        var relative = Path.GetRelativePath(
            Path.TrimEndingDirectorySeparator(Path.GetFullPath(parent)),
            Path.TrimEndingDirectorySeparator(Path.GetFullPath(candidate)));
        return relative == "."
               || (!relative.Equals("..", StringComparison.Ordinal)
                   && !relative.StartsWith(".." + Path.DirectorySeparatorChar, StringComparison.Ordinal)
                   && !Path.IsPathRooted(relative));
    }

    private static void TryDeleteGeneratedFile(string path)
    {
        try
        {
            if (File.Exists(path)) File.Delete(path);
        }
        catch
        {
            // The original exception remains the actionable failure. This path is generated only for the failed backup.
        }
    }

    private static void TryDeleteGeneratedDirectory(string path)
    {
        try
        {
            if (Directory.Exists(path)) Directory.Delete(path, recursive: true);
        }
        catch
        {
            // The original exception remains the actionable failure. This directory was created by this operation.
        }
    }
}
