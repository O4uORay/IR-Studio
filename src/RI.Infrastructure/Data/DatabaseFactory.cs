using System.IO;
using Microsoft.Data.Sqlite;

namespace RI.Infrastructure.Data;

/// <summary>数据库位置、连接串与初始化（建库建表）。</summary>
public static class DatabaseFactory
{
    public static string DataDirectory { get; } = ResolveDataDirectory();

    private static string ResolveDataDirectory()
    {
        var env = Environment.GetEnvironmentVariable("RI_DATA_DIR");
        if (!string.IsNullOrWhiteSpace(env))
            return Path.GetFullPath(Environment.ExpandEnvironmentVariables(env.Trim()));

        return DataDirectoryManager.GetDefaultDataDirectory();
    }

    public static string DatabasePath => Path.Combine(DataDirectory, "ri.db");

    public static string ConnectionString => new SqliteConnectionStringBuilder
    {
        DataSource = DatabasePath,
        Mode = SqliteOpenMode.ReadWriteCreate,
        Cache = SqliteCacheMode.Shared,
        ForeignKeys = true,
    }.ToString();

    public static SqliteConnection Open()
    {
        var connection = new SqliteConnection(ConnectionString);
        connection.Open();
        return connection;
    }

    public static void Initialize()
    {
        Directory.CreateDirectory(DataDirectory);
        BackupDatabase();
        using var connection = Open();
        using var command = connection.CreateCommand();
        command.CommandText = """
            PRAGMA journal_mode=WAL;
            PRAGMA synchronous=NORMAL;

            CREATE TABLE IF NOT EXISTS folders (
                id         INTEGER PRIMARY KEY AUTOINCREMENT,
                path       TEXT NOT NULL UNIQUE,
                name       TEXT NOT NULL,
                added_at   INTEGER NOT NULL,
                is_enabled INTEGER NOT NULL DEFAULT 1,
                group_id   INTEGER
            );

            CREATE TABLE IF NOT EXISTS groups (
                id       INTEGER PRIMARY KEY AUTOINCREMENT,
                name     TEXT NOT NULL,
                position INTEGER NOT NULL DEFAULT 0
            );

            CREATE TABLE IF NOT EXISTS categories (
                id       INTEGER PRIMARY KEY AUTOINCREMENT,
                name     TEXT NOT NULL,
                position INTEGER NOT NULL DEFAULT 0
            );

            CREATE TABLE IF NOT EXISTS image_categories (
                image_id    INTEGER NOT NULL REFERENCES images(id) ON DELETE CASCADE,
                category_id INTEGER NOT NULL REFERENCES categories(id) ON DELETE CASCADE,
                PRIMARY KEY (image_id, category_id)
            );
            CREATE INDEX IF NOT EXISTS idx_image_categories_cat ON image_categories(category_id);

            CREATE TABLE IF NOT EXISTS images (
                id          INTEGER PRIMARY KEY AUTOINCREMENT,
                path        TEXT NOT NULL UNIQUE,
                file_name   TEXT NOT NULL,
                ext         TEXT NOT NULL,
                size_bytes  INTEGER NOT NULL,
                mtime       INTEGER NOT NULL,
                width       INTEGER,
                height      INTEGER,
                folder_id   INTEGER NOT NULL REFERENCES folders(id) ON DELETE CASCADE,
                thumb_state INTEGER NOT NULL DEFAULT 0,
                status      INTEGER NOT NULL DEFAULT 0,
                indexed_at  INTEGER NOT NULL
            );

            CREATE INDEX IF NOT EXISTS idx_images_folder ON images(folder_id);
            CREATE INDEX IF NOT EXISTS idx_images_status ON images(status);

            CREATE TABLE IF NOT EXISTS audio_metadata_overrides (
                asset_id INTEGER PRIMARY KEY REFERENCES images(id) ON DELETE CASCADE,
                title TEXT,
                artist TEXT,
                album TEXT,
                cover_path TEXT,
                CHECK (cover_path IS NOT NULL OR title IS NOT NULL OR artist IS NOT NULL OR album IS NOT NULL)
            );

            CREATE TABLE IF NOT EXISTS gallery_asset_times (
                asset_id INTEGER PRIMARY KEY REFERENCES images(id) ON DELETE CASCADE,
                revision INTEGER NOT NULL,
                byte_count INTEGER NOT NULL,
                embedded_at INTEGER,
                sort_at INTEGER
            );

            CREATE TABLE IF NOT EXISTS phone_imports (
                device_id TEXT NOT NULL,
                remote_path TEXT NOT NULL,
                source_size INTEGER NOT NULL,
                source_modified_at INTEGER NOT NULL,
                asset_id INTEGER NOT NULL UNIQUE REFERENCES images(id) ON DELETE CASCADE,
                captured_at INTEGER NOT NULL,
                PRIMARY KEY(device_id,remote_path,source_size,source_modified_at)
            );

            CREATE TABLE IF NOT EXISTS phone_device_links (
                legacy_device_id TEXT PRIMARY KEY,
                adb_device_id TEXT NOT NULL
            );
            CREATE INDEX IF NOT EXISTS idx_phone_device_links_adb ON phone_device_links(adb_device_id);

            CREATE TABLE IF NOT EXISTS phone_import_roots (
                folder_id INTEGER PRIMARY KEY REFERENCES folders(id) ON DELETE CASCADE
            );
            INSERT OR IGNORE INTO phone_import_roots(folder_id)
                SELECT DISTINCT i.folder_id FROM phone_imports p JOIN images i ON i.id=p.asset_id;

            CREATE TABLE IF NOT EXISTS schema_version (
                id INTEGER PRIMARY KEY CHECK (id = 1),
                version INTEGER NOT NULL,
                applied_at INTEGER NOT NULL
            );
            CREATE TABLE IF NOT EXISTS settings (
                key   TEXT PRIMARY KEY,
                value TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS journal_entries (
                id TEXT PRIMARY KEY NOT NULL,
                revision INTEGER NOT NULL,
                spec TEXT NOT NULL,
                body TEXT NOT NULL,
                has_alarm INTEGER NOT NULL,
                fired_at INTEGER NOT NULL DEFAULT 0
            );
            CREATE INDEX IF NOT EXISTS idx_journal_alarm ON journal_entries(has_alarm) WHERE has_alarm = 1;

            CREATE TABLE IF NOT EXISTS view_history (
                id        INTEGER PRIMARY KEY AUTOINCREMENT,
                path      TEXT NOT NULL,
                viewed_at INTEGER NOT NULL
            );
            CREATE INDEX IF NOT EXISTS idx_view_history_time ON view_history(viewed_at);

            -- IR Studio 扩展：与原图隔离的创作资料和私有资源
            CREATE TABLE IF NOT EXISTS image_metadata (
                image_id INTEGER NOT NULL DEFAULT 0,
                path TEXT NOT NULL UNIQUE,
                prompt TEXT, negative_prompt TEXT, workflow_json TEXT,
                model TEXT, loras TEXT, vae TEXT, sampler TEXT, scheduler TEXT, denoise TEXT, seed TEXT, steps TEXT, cfg TEXT, width TEXT, height TEXT,
                raw_json TEXT, parse_status TEXT, parse_error TEXT, parsed_at INTEGER NOT NULL
            );
            CREATE TABLE IF NOT EXISTS tags (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                name TEXT NOT NULL UNIQUE
            );
            CREATE TABLE IF NOT EXISTS image_tags (
                image_id INTEGER NOT NULL REFERENCES images(id) ON DELETE CASCADE,
                tag_id INTEGER NOT NULL REFERENCES tags(id) ON DELETE CASCADE,
                PRIMARY KEY(image_id, tag_id)
            );
            CREATE TABLE IF NOT EXISTS asset_colors (
                image_id INTEGER PRIMARY KEY REFERENCES images(id) ON DELETE CASCADE,
                color TEXT NOT NULL CHECK (length(color) = 7 AND substr(color, 1, 1) = '#' AND substr(color, 2) NOT GLOB '*[^0-9a-f]*')
            );
            CREATE TABLE IF NOT EXISTS workflow_versions (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                workflow_id INTEGER NOT NULL REFERENCES workflows(id) ON DELETE CASCADE,
                version INTEGER NOT NULL,
                json TEXT NOT NULL,
                json_hash TEXT,
                created_at INTEGER NOT NULL,
                UNIQUE(workflow_id, version)
            );
            CREATE TABLE IF NOT EXISTS resources (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                kind TEXT NOT NULL,
                path TEXT,
                title TEXT,
                visibility TEXT NOT NULL DEFAULT 'private',
                is_ray_private INTEGER NOT NULL DEFAULT 1,
                created_at INTEGER NOT NULL
            );
            CREATE TABLE IF NOT EXISTS resource_tags (resource_id INTEGER NOT NULL, tag_id INTEGER NOT NULL, PRIMARY KEY(resource_id,tag_id));
            CREATE TABLE IF NOT EXISTS resource_relations (source_id INTEGER NOT NULL, target_id INTEGER NOT NULL, relation TEXT NOT NULL, PRIMARY KEY(source_id,target_id,relation));
            CREATE TABLE IF NOT EXISTS monitored_folders (id INTEGER PRIMARY KEY AUTOINCREMENT, path TEXT NOT NULL UNIQUE, kind TEXT NOT NULL DEFAULT 'library', enabled INTEGER NOT NULL DEFAULT 1, created_at INTEGER NOT NULL);            CREATE TABLE IF NOT EXISTS workflows (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                name TEXT NOT NULL UNIQUE,
                json TEXT NOT NULL,
                json_hash TEXT,
                visibility TEXT NOT NULL DEFAULT 'private',
                is_ray_private INTEGER NOT NULL DEFAULT 1,
                updated_at INTEGER NOT NULL
            );
            CREATE TABLE IF NOT EXISTS projects (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                name TEXT NOT NULL UNIQUE,
                visibility TEXT NOT NULL DEFAULT 'private',
                is_ray_private INTEGER NOT NULL DEFAULT 1,
                created_at INTEGER NOT NULL
            );
            CREATE TABLE IF NOT EXISTS characters (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                name TEXT NOT NULL UNIQUE,
                visibility TEXT NOT NULL DEFAULT 'private',
                is_ray_private INTEGER NOT NULL DEFAULT 1,
                created_at INTEGER NOT NULL
            );
            CREATE TABLE IF NOT EXISTS prompt_groups (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                name TEXT NOT NULL,
                parent_id INTEGER,
                position INTEGER NOT NULL DEFAULT 0,
                visibility TEXT NOT NULL DEFAULT 'private',
                is_ray_private INTEGER NOT NULL DEFAULT 1,
                UNIQUE(name, parent_id)
            );
            CREATE TABLE IF NOT EXISTS prompts (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                title TEXT NOT NULL,
                prompt TEXT NOT NULL DEFAULT '',
                negative_prompt TEXT NOT NULL DEFAULT '',
                note TEXT NOT NULL DEFAULT '',
                image_path TEXT,
                group_id INTEGER REFERENCES prompt_groups(id) ON DELETE SET NULL,
                visibility TEXT NOT NULL DEFAULT 'private',
                is_ray_private INTEGER NOT NULL DEFAULT 1,
                created_at INTEGER NOT NULL,
                updated_at INTEGER NOT NULL
            );
            CREATE INDEX IF NOT EXISTS idx_prompts_group ON prompts(group_id);
            CREATE TABLE IF NOT EXISTS model_categories (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                name TEXT NOT NULL UNIQUE,
                model_kind TEXT NOT NULL DEFAULT 'model',
                visibility TEXT NOT NULL DEFAULT 'private',
                is_ray_private INTEGER NOT NULL DEFAULT 1
            );
            CREATE TABLE IF NOT EXISTS comfy_folders (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                path TEXT NOT NULL UNIQUE,
                enabled INTEGER NOT NULL DEFAULT 1,
                added_at INTEGER NOT NULL
            );            CREATE TABLE IF NOT EXISTS share_tokens (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                token TEXT NOT NULL UNIQUE,
                name TEXT NOT NULL DEFAULT 'default',
                enabled INTEGER NOT NULL DEFAULT 1,
                created_at INTEGER NOT NULL,
                expires_at INTEGER
            );
            CREATE TABLE IF NOT EXISTS share_permissions (
                token_id INTEGER NOT NULL REFERENCES share_tokens(id) ON DELETE CASCADE,
                permission TEXT NOT NULL,
                PRIMARY KEY(token_id, permission)
            );
            CREATE TABLE IF NOT EXISTS shared_resources (
                token_id INTEGER NOT NULL REFERENCES share_tokens(id) ON DELETE CASCADE,
                resource_path TEXT NOT NULL,
                PRIMARY KEY(token_id, resource_path)
            );
            CREATE TABLE IF NOT EXISTS model_assets (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                path TEXT NOT NULL UNIQUE,
                name TEXT NOT NULL,
                kind TEXT NOT NULL,
                size_bytes INTEGER NOT NULL,
                sha256 TEXT,
                base_model TEXT,
                trigger_words TEXT,
                category TEXT,
                visibility TEXT NOT NULL DEFAULT 'private',
                is_ray_private INTEGER NOT NULL DEFAULT 1,
                indexed_at INTEGER NOT NULL
            );
            CREATE INDEX IF NOT EXISTS idx_model_assets_kind ON model_assets(kind);            CREATE TABLE IF NOT EXISTS access_logs (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                token_id INTEGER,
                path TEXT NOT NULL,
                remote TEXT,
                accessed_at INTEGER NOT NULL
            );
            """;
        command.ExecuteNonQuery();
        using (var checkWorkflow = connection.CreateCommand()) { checkWorkflow.CommandText = "SELECT COUNT(*) FROM pragma_table_info('workflows') WHERE name = 'json_hash';"; if ((long)checkWorkflow.ExecuteScalar()! == 0) { using var alterWorkflow = connection.CreateCommand(); alterWorkflow.CommandText = "ALTER TABLE workflows ADD COLUMN json_hash TEXT;"; alterWorkflow.ExecuteNonQuery(); } }
        using (var schema = connection.CreateCommand()) { schema.CommandText = "INSERT INTO schema_version(id,version,applied_at) VALUES(1,4,$t) ON CONFLICT(id) DO UPDATE SET version=4, applied_at=$t"; schema.Parameters.AddWithValue("$t", DateTimeOffset.UtcNow.ToUnixTimeMilliseconds()); schema.ExecuteNonQuery(); }
        // 鍏冩暟鎹瓧娈佃縼绉伙細鏀寔 ComfyUI 閲囨牱鍣ㄥ畬鏁村弬鏁颁笌瑙ｆ瀽鐘舵€?
        // SQLite cannot extend the old CHECK constraint with ALTER ADD COLUMN.
        using (var cover = connection.CreateCommand())
        {
            cover.CommandText = "SELECT COUNT(*) FROM pragma_table_info('audio_metadata_overrides') WHERE name = 'cover_path'";
            if ((long)cover.ExecuteScalar()! == 0)
            {
                using var migration = connection.BeginTransaction();
                cover.Transaction = migration;
                cover.CommandText = """
                    CREATE TABLE audio_metadata_next (
                        asset_id INTEGER PRIMARY KEY REFERENCES images(id) ON DELETE CASCADE,
                        title TEXT, artist TEXT, album TEXT, cover_path TEXT,
                        CHECK (cover_path IS NOT NULL OR title IS NOT NULL OR artist IS NOT NULL OR album IS NOT NULL)
                    );
                    INSERT INTO audio_metadata_next (asset_id,title,artist,album)
                        SELECT asset_id,title,artist,album FROM audio_metadata_overrides;
                    DROP TABLE audio_metadata_overrides;
                    ALTER TABLE audio_metadata_next RENAME TO audio_metadata_overrides;
                    """;
                cover.ExecuteNonQuery();
                migration.Commit();
            }
        }

        var metadataColumns = new Dictionary<string, string> { ["vae"] = "TEXT", ["scheduler"] = "TEXT", ["denoise"] = "TEXT", ["width"] = "TEXT", ["height"] = "TEXT", ["parse_status"] = "TEXT", ["parse_error"] = "TEXT",
            // Old, unstamped rows are reparsed once, on their next import.
            ["source_mtime"] = "INTEGER", ["source_size"] = "INTEGER" };
        foreach (var pair in metadataColumns)
        {
            using var checkMeta = connection.CreateCommand();
            checkMeta.CommandText = $"SELECT COUNT(*) FROM pragma_table_info('image_metadata') WHERE name = '{pair.Key}';";
            if ((long)checkMeta.ExecuteScalar()! == 0)
            {
                using var alterMeta = connection.CreateCommand();
                alterMeta.CommandText = $"ALTER TABLE image_metadata ADD COLUMN {pair.Key} {pair.Value};";
                alterMeta.ExecuteNonQuery();
            }
        }

        using (var checkPromptImage = connection.CreateCommand())
        {
            checkPromptImage.CommandText = "SELECT COUNT(*) FROM pragma_table_info('prompts') WHERE name = 'image_path';";
            if ((long)checkPromptImage.ExecuteScalar()! == 0)
            {
                using var alterPrompt = connection.CreateCommand();
                alterPrompt.CommandText = "ALTER TABLE prompts ADD COLUMN image_path TEXT;";
                alterPrompt.ExecuteNonQuery();
            }
        }

        // 迁移：老库的 folders 表没有 is_enabled 列时补上（默认启用，不影响已有数据）
        using (var check = connection.CreateCommand())
        {
            check.CommandText = "SELECT COUNT(*) FROM pragma_table_info('folders') WHERE name = 'is_enabled';";
            var exists = (long)check.ExecuteScalar()!;
            if (exists == 0)
            {
                using var alter = connection.CreateCommand();
                alter.CommandText = "ALTER TABLE folders ADD COLUMN is_enabled INTEGER NOT NULL DEFAULT 1;";
                alter.ExecuteNonQuery();
            }
        }

        using (var check = connection.CreateCommand())
        {
            check.CommandText = "SELECT COUNT(*) FROM pragma_table_info('folders') WHERE name = 'group_id';";
            var exists = (long)check.ExecuteScalar()!;
            if (exists == 0)
            {
                using var alter = connection.CreateCommand();
                alter.CommandText = "ALTER TABLE folders ADD COLUMN group_id INTEGER;";
                alter.ExecuteNonQuery();
            }
        }

        using (var check = connection.CreateCommand())
        {
            check.CommandText = "SELECT COUNT(*) FROM pragma_table_info('images') WHERE name = 'hidden';";
            var exists = (long)check.ExecuteScalar()!;
            if (exists == 0)
            {
                using var alter = connection.CreateCommand();
                alter.CommandText = "ALTER TABLE images ADD COLUMN hidden INTEGER NOT NULL DEFAULT 0;";
                alter.ExecuteNonQuery();
            }
        }

        using (var check = connection.CreateCommand())
        {
            check.CommandText = "SELECT COUNT(*) FROM pragma_table_info('images') WHERE name = 'favorite';";
            var exists = (long)check.ExecuteScalar()!;
            if (exists == 0)
            {
                using var alter = connection.CreateCommand();
                alter.CommandText = "ALTER TABLE images ADD COLUMN favorite INTEGER NOT NULL DEFAULT 0;";
                alter.ExecuteNonQuery();
            }
        }

        using (var check = connection.CreateCommand())
        {
            check.CommandText = "SELECT COUNT(*) FROM pragma_table_info('images') WHERE name = 'display_name';";
            var exists = (long)check.ExecuteScalar()!;
            if (exists == 0)
            {
                using var alter = connection.CreateCommand();
                alter.CommandText = "ALTER TABLE images ADD COLUMN display_name TEXT;";
                alter.ExecuteNonQuery();
            }
        }

        using (var check = connection.CreateCommand())
        {
            check.CommandText = "SELECT COUNT(*) FROM pragma_table_info('images') WHERE name = 'note';";
            var exists = (long)check.ExecuteScalar()!;
            if (exists == 0)
            {
                using var alter = connection.CreateCommand();
                alter.CommandText = "ALTER TABLE images ADD COLUMN note TEXT;";
                alter.ExecuteNonQuery();
            }
        }
    }

    private static void BackupDatabase()
    {
        if (!File.Exists(DatabasePath) || new FileInfo(DatabasePath).Length == 0) return;
        RecoveryBackups.Create(false);
    }

    public static string CreateManualBackup()
    {
        if (!File.Exists(DatabasePath) || new FileInfo(DatabasePath).Length == 0)
            throw new DataSafetyException("当前数据库不存在，无法创建手动备份。");
        return RecoveryBackups.Create(true);
    }
}
