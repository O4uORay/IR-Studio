using System.IO;
using System.Text.Json;

namespace RI.Infrastructure.Data;

public sealed record DataDirectoryResolution(
    string DataDirectory,
    bool UsesEnvironmentOverride,
    IReadOnlyList<string> LegacyDataDirectories);

public sealed record DataMigrationResult(
    string SourceDataDirectory,
    string DestinationDataDirectory,
    string SafetyBackupDirectory,
    int CopiedSupportingFiles,
    IReadOnlyDictionary<string, long> TableRowCounts);

public static class DataDirectoryManager
{
    private static readonly StringComparer PathComparer = StringComparer.OrdinalIgnoreCase;

    public static string GetDefaultDataDirectory()
    {
        var localAppData = Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData);
        if (string.IsNullOrWhiteSpace(localAppData))
            throw new DataSafetyException("Windows LocalAppData 目录不可用，无法确定安全的数据目录。");
        return Path.GetFullPath(Path.Combine(localAppData, "IR Studio", "Data"));
    }

    public static DataDirectoryResolution Resolve(
        string applicationBaseDirectory,
        string? configuredDirectory,
        string? defaultDataDirectoryOverride = null,
        string? localAppDataOverride = null,
        string? legacySearchRoot = null)
    {
        if (!string.IsNullOrWhiteSpace(configuredDirectory))
        {
            var expanded = Environment.ExpandEnvironmentVariables(configuredDirectory.Trim());
            return new DataDirectoryResolution(Path.GetFullPath(expanded), true, Array.Empty<string>());
        }

        var destination = string.IsNullOrWhiteSpace(defaultDataDirectoryOverride)
            ? GetDefaultDataDirectory()
            : Normalize(defaultDataDirectoryOverride);
        var legacy = File.Exists(Path.Combine(destination, "ri.db"))
            ? Array.Empty<string>()
            : FindLegacyDataDirectories(applicationBaseDirectory, destination, localAppDataOverride, legacySearchRoot);
        return new DataDirectoryResolution(destination, false, legacy);
    }

    public static IReadOnlyList<string> FindLegacyDataDirectories(
        string applicationBaseDirectory,
        string destinationDataDirectory,
        string? localAppDataOverride = null,
        string? legacySearchRoot = null)
    {
        var destination = Normalize(destinationDataDirectory);
        var candidates = new List<string>();
        var seen = new HashSet<string>(PathComparer);

        var applicationDirectory = Normalize(applicationBaseDirectory);
        var searchRoot = legacySearchRoot is null ? null : Normalize(legacySearchRoot);
        if (searchRoot is not null && !IsSameOrInside(applicationDirectory, searchRoot))
            throw new ArgumentException("Legacy search root must contain the application directory.", nameof(legacySearchRoot));

        for (var current = new DirectoryInfo(applicationDirectory); current is not null; current = current.Parent)
        {
            AddIfDatabaseExists(Path.Combine(current.FullName, "data"));
            if (PathComparer.Equals(current.FullName, searchRoot)) break;
        }

        var localAppData = localAppDataOverride ?? Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData);
        if (!string.IsNullOrWhiteSpace(localAppData))
            AddIfDatabaseExists(Path.Combine(localAppData, "RI"));

        return candidates;

        void AddIfDatabaseExists(string path)
        {
            var normalized = Normalize(path);
            if (PathComparer.Equals(normalized, destination)) return;
            if (!File.Exists(Path.Combine(normalized, "ri.db"))) return;
            if (seen.Add(normalized)) candidates.Add(normalized);
        }
    }

    public static DataMigrationResult MigrateLegacyData(
        string sourceDataDirectory,
        string destinationDataDirectory,
        string? migrationBackupRoot = null)
    {
        var source = Normalize(sourceDataDirectory);
        var destination = Normalize(destinationDataDirectory);
        ValidateMigrationPaths(source, destination);

        var sourceDatabase = Path.Combine(source, "ri.db");
        if (!File.Exists(sourceDatabase))
            throw new DataSafetyException($"旧数据库不存在：{sourceDatabase}");

        EnsureDestinationIsUnused(destination);

        var destinationParent = Path.GetDirectoryName(destination)
            ?? throw new DataSafetyException($"无法确定新数据目录的父目录：{destination}");
        var backupRoot = Normalize(migrationBackupRoot ?? Path.Combine(destinationParent, "MigrationBackups"));
        if (IsSameOrInside(backupRoot, source))
            throw new DataSafetyException("迁移安全备份目录不能位于旧数据目录内。");

        var migrationId = $"{DateTime.UtcNow:yyyyMMdd-HHmmss-fff}-{Guid.NewGuid():N}";
        var safetyBackup = Path.Combine(backupRoot, migrationId);
        var safetyBackupData = Path.Combine(safetyBackup, "Data");
        var staging = Path.Combine(destinationParent, $".{Path.GetFileName(destination)}.migration-{migrationId}");

        try
        {
            Directory.CreateDirectory(safetyBackupData);
            var snapshot = SqliteDatabaseSafety.CreateVerifiedBackupFromStableFileSnapshot(
                sourceDatabase,
                Path.Combine(safetyBackupData, "ri.db"),
                Path.Combine(safetyBackup, ".source-snapshot"));
            var supportingFileCount = CopySupportingFiles(source, safetyBackupData, sourceDatabase);

            Directory.CreateDirectory(staging);
            CopyTreeVerified(safetyBackupData, staging);
            var stagedSnapshot = SqliteDatabaseSafety.Inspect(Path.Combine(staging, "ri.db"));
            if (!snapshot.HasSameRowsAs(stagedSnapshot))
                throw new DataSafetyException("迁移暂存数据库与安全备份的表或记录数不一致。");

            var report = new
            {
                validatedAtUtc = DateTime.UtcNow,
                sourceDataDirectory = source,
                destinationDataDirectory = destination,
                sourcePreserved = true,
                supportingFileCount,
                tableRowCounts = snapshot.TableRowCounts,
            };
            File.WriteAllText(
                Path.Combine(safetyBackup, "migration-report.json"),
                JsonSerializer.Serialize(report, new JsonSerializerOptions { WriteIndented = true }));

            if (Directory.Exists(destination))
            {
                EnsureDirectoryIsEmpty(destination);
                Directory.Delete(destination, recursive: false);
            }

            if (Directory.Exists(destination) || File.Exists(destination))
                throw new DataSafetyException($"新数据目录在迁移期间被占用：{destination}");
            Directory.Move(staging, destination);

            return new DataMigrationResult(source, destination, safetyBackup, supportingFileCount, snapshot.TableRowCounts);
        }
        catch (Exception ex)
        {
            TryDeleteGeneratedDirectory(staging);
            TryWriteFailureRecord(safetyBackup, source, destination, ex);
            if (ex is DataSafetyException) throw;
            throw new DataSafetyException("旧数据迁移失败。旧数据目录未被删除或覆盖。", ex);
        }
    }

    private static int CopySupportingFiles(string sourceRoot, string destinationRoot, string sourceDatabase)
    {
        var excluded = new HashSet<string>(PathComparer)
        {
            Normalize(sourceDatabase),
            Normalize(sourceDatabase + "-wal"),
            Normalize(sourceDatabase + "-shm"),
        };
        return CopyTreeVerified(sourceRoot, destinationRoot, excluded);
    }

    private static int CopyTreeVerified(string sourceRoot, string destinationRoot, HashSet<string>? excludedFiles = null)
    {
        var count = 0;
        var source = new DirectoryInfo(sourceRoot);
        if (!source.Exists) return count;
        CopyDirectory(source, Path.GetFullPath(destinationRoot));
        return count;

        void CopyDirectory(DirectoryInfo current, string target)
        {
            if ((current.Attributes & FileAttributes.ReparsePoint) != 0)
                throw new DataSafetyException($"数据目录包含不受支持的链接目录：{current.FullName}");
            Directory.CreateDirectory(target);

            foreach (var file in current.EnumerateFiles())
            {
                if ((file.Attributes & FileAttributes.ReparsePoint) != 0)
                    throw new DataSafetyException($"数据目录包含不受支持的链接文件：{file.FullName}");
                if (excludedFiles?.Contains(Normalize(file.FullName)) == true) continue;

                var targetFile = Path.Combine(target, file.Name);
                if (File.Exists(targetFile))
                    throw new DataSafetyException($"迁移目标文件已存在，拒绝覆盖：{targetFile}");
                File.Copy(file.FullName, targetFile, overwrite: false);
                File.SetLastWriteTimeUtc(targetFile, file.LastWriteTimeUtc);
                if (!string.Equals(
                        SqliteDatabaseSafety.ComputeSha256(file.FullName),
                        SqliteDatabaseSafety.ComputeSha256(targetFile),
                        StringComparison.Ordinal))
                    throw new DataSafetyException($"迁移文件校验失败：{file.FullName}");
                count++;
            }

            foreach (var directory in current.EnumerateDirectories())
                CopyDirectory(directory, Path.Combine(target, directory.Name));
        }
    }

    private static void ValidateMigrationPaths(string source, string destination)
    {
        if (PathComparer.Equals(source, destination))
            throw new DataSafetyException("旧数据目录与新数据目录不能相同。");
        if (IsSameOrInside(destination, source) || IsSameOrInside(source, destination))
            throw new DataSafetyException("旧数据目录与新数据目录不能互相包含。");
    }

    private static void EnsureDestinationIsUnused(string destination)
    {
        if (File.Exists(destination))
            throw new DataSafetyException($"新数据目录路径已被文件占用：{destination}");
        if (Directory.Exists(destination)) EnsureDirectoryIsEmpty(destination);
    }

    private static void EnsureDirectoryIsEmpty(string directory)
    {
        if (Directory.EnumerateFileSystemEntries(directory).Any())
            throw new DataSafetyException($"新数据目录已有内容，拒绝覆盖：{directory}");
    }

    private static bool IsSameOrInside(string candidate, string parent)
    {
        var relative = Path.GetRelativePath(Normalize(parent), Normalize(candidate));
        return relative == "."
               || (!relative.Equals("..", StringComparison.Ordinal)
                   && !relative.StartsWith(".." + Path.DirectorySeparatorChar, StringComparison.Ordinal)
                   && !Path.IsPathRooted(relative));
    }

    private static string Normalize(string path)
        => Path.TrimEndingDirectorySeparator(Path.GetFullPath(path));

    private static void TryDeleteGeneratedDirectory(string path)
    {
        try
        {
            if (Directory.Exists(path)) Directory.Delete(path, recursive: true);
        }
        catch
        {
            // Keep the original migration failure. The directory name is generated for this migration only.
        }
    }

    private static void TryWriteFailureRecord(string safetyBackup, string source, string destination, Exception exception)
    {
        try
        {
            if (!Directory.Exists(safetyBackup)) return;
            File.WriteAllText(
                Path.Combine(safetyBackup, "migration-failed.txt"),
                $"UTC: {DateTime.UtcNow:O}{Environment.NewLine}Source: {source}{Environment.NewLine}Destination: {destination}{Environment.NewLine}{exception}");
        }
        catch
        {
            // Reporting failure must not replace the migration exception.
        }
    }
}
