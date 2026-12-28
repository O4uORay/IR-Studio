using System.Security.Cryptography;
using System.Text.Json;
using Microsoft.Data.Sqlite;
using RI.Infrastructure.Data;

internal static class DataSafetySmoke
{
    public static int Run()
    {
        using var run = TestRunDirectory.Create("data-safety");
        var root = run.Root;
        var checks = new List<object>();

        try
        {
            void Check(string name, bool passed, object? detail = null)
            {
                checks.Add(new { name, passed, detail });
                if (!passed) throw new InvalidOperationException($"验收失败：{name}；{detail}");
            }

            var layoutRoot = Path.Combine(root, "legacy-layout", "project");
            var sourceData = Path.Combine(layoutRoot, "data");
            var appBase = Path.Combine(layoutRoot, "release", "IR Studio");
            var destinationData = Path.Combine(root, "stable", "Data");
            var migrationBackups = Path.Combine(root, "stable", "MigrationBackups");
            var isolatedLocalAppData = Path.Combine(root, "isolated-localappdata");
            Directory.CreateDirectory(sourceData);
            Directory.CreateDirectory(appBase);

            var originalAsset = Path.Combine(root, "user-assets", "original.png");
            WriteSampleFile(originalAsset, "ORIGINAL-ASSET-MUST-NOT-CHANGE");
            var originalAssetHash = HashFile(originalAsset);

            var sourceDatabase = Path.Combine(sourceData, "ri.db");
            CreateSeedDatabase(sourceDatabase);
            WriteSampleFile(Path.Combine(sourceData, "ThumbCache", "256", "sample.jpg"), "thumbnail-cache");
            WriteSampleFile(Path.Combine(sourceData, "backups", "historic-note.txt"), "historic-backup");
            WriteSampleFile(Path.Combine(sourceData, "webview2-startup.log"), "startup-log");
            var sourceBefore = CaptureTree(sourceData);

            var defaultDirectory = DataDirectoryManager.GetDefaultDataDirectory();
            Check(
                "默认数据目录位于 LocalAppData/IR Studio/Data",
                defaultDirectory.EndsWith(Path.Combine("IR Studio", "Data"), StringComparison.OrdinalIgnoreCase),
                defaultDirectory);

            var discovery = DataDirectoryManager.FindLegacyDataDirectories(appBase, destinationData, isolatedLocalAppData, legacySearchRoot: root);
            Check("发现最近的历史 data/ri.db", discovery.Count > 0 && PathsEqual(discovery[0], sourceData), discovery);

            var resolution = DataDirectoryManager.Resolve(appBase, null, destinationData, isolatedLocalAppData, legacySearchRoot: root);
            Check("默认解析不再使用可执行文件旁 data", !PathsEqual(resolution.DataDirectory, Path.Combine(appBase, "data")), resolution.DataDirectory);
            Check("默认解析保留历史候选供用户确认", resolution.LegacyDataDirectories.Any(path => PathsEqual(path, sourceData)), resolution.LegacyDataDirectories);
            Check("首次解析不创建或迁移目标", !Directory.Exists(destinationData));

            var overrideDirectory = Path.Combine(root, "explicit-override");
            var explicitResolution = DataDirectoryManager.Resolve(appBase, overrideDirectory);
            Check("RI_DATA_DIR 显式覆盖保持可用", explicitResolution.UsesEnvironmentOverride && PathsEqual(explicitResolution.DataDirectory, overrideDirectory));
            Check("显式覆盖不触发自动历史迁移", explicitResolution.LegacyDataDirectories.Count == 0);

            var conflictRoot = Path.Combine(root, "legacy-conflict");
            var conflictAppBase = Path.Combine(conflictRoot, "release", "IR Studio");
            var nearestLegacy = Path.Combine(conflictAppBase, "data");
            var outerLegacy = Path.Combine(conflictRoot, "data");
            var conflictDestination = Path.Combine(root, "conflict-stable", "Data");
            Directory.CreateDirectory(nearestLegacy);
            Directory.CreateDirectory(outerLegacy);
            CreateSeedDatabase(Path.Combine(nearestLegacy, "ri.db"));
            CreateSeedDatabase(Path.Combine(outerLegacy, "ri.db"));
            var conflictResolution = DataDirectoryManager.Resolve(conflictAppBase, null, conflictDestination, isolatedLocalAppData, legacySearchRoot: root);
            Check(
                "多个旧数据库按从近到远确定性报告",
                conflictResolution.LegacyDataDirectories.Count == 2
                && PathsEqual(conflictResolution.LegacyDataDirectories[0], nearestLegacy)
                && PathsEqual(conflictResolution.LegacyDataDirectories[1], outerLegacy),
                conflictResolution.LegacyDataDirectories);
            Check("多个旧数据库只报告候选且不自动迁移", !Directory.Exists(conflictDestination));

            var migration = DataDirectoryManager.MigrateLegacyData(sourceData, destinationData, migrationBackups);
            Check("迁移目标数据库已创建", File.Exists(Path.Combine(destinationData, "ri.db")), destinationData);
            Check("迁移安全备份已创建", File.Exists(Path.Combine(migration.SafetyBackupDirectory, "Data", "ri.db")), migration.SafetyBackupDirectory);
            Check("迁移报告已创建", File.Exists(Path.Combine(migration.SafetyBackupDirectory, "migration-report.json")));
            Check("缓存文件已复制", File.Exists(Path.Combine(destinationData, "ThumbCache", "256", "sample.jpg")));
            Check("历史备份文件已复制", File.Exists(Path.Combine(destinationData, "backups", "historic-note.txt")));
            Check("日志文件已复制", File.Exists(Path.Combine(destinationData, "webview2-startup.log")));

            var repeatedResolution = DataDirectoryManager.Resolve(appBase, null, destinationData, isolatedLocalAppData, legacySearchRoot: root);
            Check(
                "重复启动解析稳定目录且不再提示迁移",
                PathsEqual(repeatedResolution.DataDirectory, destinationData)
                && repeatedResolution.LegacyDataDirectories.Count == 0,
                repeatedResolution);

            var sourceAfter = CaptureTree(sourceData);
            Check(
                "迁移未修改旧数据文件集合",
                sourceBefore.Count == sourceAfter.Count && sourceBefore.Keys.All(sourceAfter.ContainsKey),
                new { before = sourceBefore.Keys.OrderBy(value => value), after = sourceAfter.Keys.OrderBy(value => value) });
            Check(
                "迁移未修改旧数据内容",
                sourceBefore.All(pair => sourceAfter.TryGetValue(pair.Key, out var hash) && hash == pair.Value));

            var sourceSnapshot = SqliteDatabaseSafety.Inspect(sourceDatabase);
            var destinationSnapshot = SqliteDatabaseSafety.Inspect(Path.Combine(destinationData, "ri.db"));
            Check("迁移数据库表和记录数一致", sourceSnapshot.HasSameRowsAs(destinationSnapshot), destinationSnapshot.TableRowCounts);

            var startupBackup = Path.Combine(root, "startup-backups", "ri-test.db");
            var startupSnapshot = SqliteDatabaseSafety.CreateVerifiedBackup(Path.Combine(destinationData, "ri.db"), startupBackup);
            Check("SQLite 一致性备份通过 quick_check", File.Exists(startupBackup) && destinationSnapshot.HasSameRowsAs(startupSnapshot));

            var walGenerator = Path.Combine(root, "wal-generator");
            var walSource = Path.Combine(root, "wal-source");
            var walDestination = Path.Combine(root, "wal-destination");
            Directory.CreateDirectory(walGenerator);
            var walDatabase = Path.Combine(walGenerator, "ri.db");
            using (var walConnection = new SqliteConnection(new SqliteConnectionStringBuilder
            {
                DataSource = walDatabase,
                Mode = SqliteOpenMode.ReadWriteCreate,
                Cache = SqliteCacheMode.Private,
                Pooling = false,
            }.ToString()))
            {
                walConnection.Open();
                using var walCommand = walConnection.CreateCommand();
                walCommand.CommandText = """
                    PRAGMA journal_mode=WAL;
                    PRAGMA wal_autocheckpoint=0;
                    CREATE TABLE wal_items(id INTEGER PRIMARY KEY, value TEXT NOT NULL);
                    INSERT INTO wal_items(value) VALUES('preserved-through-wal');
                    """;
                walCommand.ExecuteNonQuery();
                Check("活动 WAL 测试数据已建立", File.Exists(walDatabase + "-wal") && new FileInfo(walDatabase + "-wal").Length > 0);
                Directory.CreateDirectory(walSource);
                CopyOpenDatabaseFileSet(walDatabase, Path.Combine(walSource, "ri.db"));
            }
            SqliteConnection.ClearAllPools();
            var walSourceBefore = CaptureTree(walSource);
            DataDirectoryManager.MigrateLegacyData(walSource, walDestination, Path.Combine(root, "wal-backups"));
            var walSnapshot = SqliteDatabaseSafety.Inspect(Path.Combine(walDestination, "ri.db"));
            Check("活动 WAL 中的已提交记录完成迁移", walSnapshot.TableRowCounts.TryGetValue("wal_items", out var walRows) && walRows == 1, walSnapshot.TableRowCounts);
            var walSourceAfter = CaptureTree(walSource);
            Check(
                "活动 WAL 源文件未被迁移读取修改",
                walSourceBefore.Count == walSourceAfter.Count
                && walSourceBefore.All(pair => walSourceAfter.TryGetValue(pair.Key, out var hash) && hash == pair.Value));

            var occupiedTarget = Path.Combine(root, "occupied-target");
            Directory.CreateDirectory(occupiedTarget);
            WriteSampleFile(Path.Combine(occupiedTarget, "keep.txt"), "keep-me");
            var occupiedHash = HashFile(Path.Combine(occupiedTarget, "keep.txt"));
            Check("非空目标拒绝覆盖", ThrowsDataSafety(() => DataDirectoryManager.MigrateLegacyData(sourceData, occupiedTarget, Path.Combine(root, "occupied-backups"))));
            Check("拒绝覆盖后目标内容保持不变", HashFile(Path.Combine(occupiedTarget, "keep.txt")) == occupiedHash);

            var corruptSource = Path.Combine(root, "corrupt-source");
            Directory.CreateDirectory(corruptSource);
            File.WriteAllBytes(Path.Combine(corruptSource, "ri.db"), RandomNumberGenerator.GetBytes(256));
            var corruptTarget = Path.Combine(root, "corrupt-target");
            Check("损坏数据库迁移失败", ThrowsDataSafety(() => DataDirectoryManager.MigrateLegacyData(corruptSource, corruptTarget, Path.Combine(root, "corrupt-backups"))));
            Check("损坏数据库失败后不产生目标目录", !Directory.Exists(corruptTarget));

            var blockingFile = Path.Combine(root, "backup-parent-is-file");
            File.WriteAllText(blockingFile, "block-directory-creation");
            Check(
                "备份目录失败会显式上报",
                ThrowsDataSafety(() => SqliteDatabaseSafety.CreateVerifiedBackup(sourceDatabase, Path.Combine(blockingFile, "backup.db"))));

            Check(
                "源目录与目标目录互相包含时拒绝迁移",
                ThrowsDataSafety(() => DataDirectoryManager.MigrateLegacyData(sourceData, Path.Combine(sourceData, "nested"), Path.Combine(root, "nested-backups"))));

            var interruptedSource = Path.Combine(root, "interrupted-source");
            var interruptedTarget = Path.Combine(root, "interrupted-target");
            var interruptedBackups = Path.Combine(root, "interrupted-backups");
            Directory.CreateDirectory(interruptedSource);
            var interruptedDatabase = Path.Combine(interruptedSource, "ri.db");
            CreateSeedDatabase(interruptedDatabase);
            var lockedSupportingFile = Path.Combine(interruptedSource, "locked-supporting.bin");
            WriteSampleFile(lockedSupportingFile, "LOCKED-DURING-MIGRATION");
            var interruptedDatabaseHash = HashFile(interruptedDatabase);
            var interruptedFailed = false;
            using (var lockStream = new FileStream(lockedSupportingFile, FileMode.Open, FileAccess.ReadWrite, FileShare.None))
                interruptedFailed = ThrowsDataSafety(() => DataDirectoryManager.MigrateLegacyData(interruptedSource, interruptedTarget, interruptedBackups));
            Check("迁移中断会显式失败", interruptedFailed);
            Check("迁移中断后不产生目标目录", !Directory.Exists(interruptedTarget));
            Check("迁移中断后旧数据库保持不变", HashFile(interruptedDatabase) == interruptedDatabaseHash);
            Check(
                "迁移中断保留安全备份与失败记录",
                Directory.Exists(interruptedBackups)
                && Directory.EnumerateFiles(interruptedBackups, "ri.db", SearchOption.AllDirectories).Any()
                && Directory.EnumerateFiles(interruptedBackups, "migration-failed.txt", SearchOption.AllDirectories).Any());

            Check("原始素材文件内容未改变", HashFile(originalAsset) == originalAssetHash, originalAsset);

            var report = new
            {
                passed = true,
                isolatedRoot = root,
                sourceData,
                destinationData,
                migration.SafetyBackupDirectory,
                migration.CopiedSupportingFiles,
                migration.TableRowCounts,
                checks,
            };
            var json = JsonSerializer.Serialize(report, new JsonSerializerOptions { WriteIndented = true });
            File.WriteAllText(Path.Combine(root, "data-safety-report.json"), json);
            Console.WriteLine(json);
            return 0;
        }
        catch (Exception ex)
        {
            var failure = JsonSerializer.Serialize(new
            {
                passed = false,
                isolatedRoot = root,
                error = ex.ToString(),
                checks,
            }, new JsonSerializerOptions { WriteIndented = true });
            try
            {
                File.WriteAllText(Path.Combine(root, "data-safety-report.json"), failure);
            }
            catch { }
            Console.Error.WriteLine(failure);
            return 1;
        }
    }

    private static void CreateSeedDatabase(string path)
    {
        using var connection = new SqliteConnection(new SqliteConnectionStringBuilder
        {
            DataSource = path,
            Mode = SqliteOpenMode.ReadWriteCreate,
            Cache = SqliteCacheMode.Private,
        }.ToString());
        connection.Open();
        using var command = connection.CreateCommand();
        command.CommandText = """
            PRAGMA journal_mode=WAL;
            CREATE TABLE folders(id INTEGER PRIMARY KEY, path TEXT NOT NULL, name TEXT NOT NULL);
            CREATE TABLE images(id INTEGER PRIMARY KEY, path TEXT NOT NULL, favorite INTEGER NOT NULL DEFAULT 0);
            CREATE TABLE tags(id INTEGER PRIMARY KEY, name TEXT NOT NULL);
            CREATE TABLE settings(key TEXT PRIMARY KEY, value TEXT NOT NULL);
            INSERT INTO folders(id,path,name) VALUES(1,'C:\\Sample','Sample');
            INSERT INTO images(id,path,favorite) VALUES(1,'C:\\Sample\\image.png',1);
            INSERT INTO tags(id,name) VALUES(1,'Migration QA');
            INSERT INTO settings(key,value) VALUES('theme','dark');
            PRAGMA wal_checkpoint(TRUNCATE);
            """;
        command.ExecuteNonQuery();
        connection.Close();
        SqliteConnection.ClearAllPools();
    }

    private static Dictionary<string, string> CaptureTree(string root)
        => Directory.EnumerateFiles(root, "*", SearchOption.AllDirectories)
            .ToDictionary(
                path => Path.GetRelativePath(root, path),
                HashFile,
                StringComparer.OrdinalIgnoreCase);

    private static string HashFile(string path)
        => Convert.ToHexString(SHA256.HashData(File.ReadAllBytes(path)));

    private static void WriteSampleFile(string path, string content)
    {
        Directory.CreateDirectory(Path.GetDirectoryName(path)!);
        File.WriteAllText(path, content);
    }

    private static void CopyOpenDatabaseFileSet(string sourceDatabase, string destinationDatabase)
    {
        foreach (var suffix in new[] { "", "-wal", "-shm" })
        {
            var source = sourceDatabase + suffix;
            if (!File.Exists(source)) continue;
            var destination = destinationDatabase + suffix;
            using var input = new FileStream(source, FileMode.Open, FileAccess.Read, FileShare.ReadWrite | FileShare.Delete);
            using var output = new FileStream(destination, FileMode.CreateNew, FileAccess.Write, FileShare.None);
            input.CopyTo(output);
        }
    }

    private static bool ThrowsDataSafety(Action action)
    {
        try
        {
            action();
            return false;
        }
        catch (DataSafetyException)
        {
            return true;
        }
    }

    private static bool PathsEqual(string left, string right)
        => string.Equals(
            Path.TrimEndingDirectorySeparator(Path.GetFullPath(left)),
            Path.TrimEndingDirectorySeparator(Path.GetFullPath(right)),
            StringComparison.OrdinalIgnoreCase);
}
