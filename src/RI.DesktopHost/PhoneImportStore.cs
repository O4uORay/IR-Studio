using System.IO;
using Microsoft.Data.Sqlite;
using RI.Infrastructure.Data;

namespace RI.DesktopHost;

internal sealed record PhoneIndexedAsset(long CaptureAt, string Device, string RemoteFolder)
{
    internal string AlbumKey => PhoneImportRules.AlbumKey(Device, RemoteFolder);
}

public sealed record PhoneAlbumRemoval(int Removed, int DeletedCopies, int KeptCopies);

public static class PhoneImportStore
{
    public static Dictionary<PhoneFingerprint, string> ReadFingerprints(string device)
    {
        using var connection = DatabaseFactory.Open();
        using var command = connection.CreateCommand();
        command.CommandText = """
            SELECT remote_path,source_size,source_modified_at,i.path
            FROM phone_imports p JOIN images i ON i.id=p.asset_id WHERE p.device_id=$device;
            """;
        command.Parameters.AddWithValue("$device", device);
        using var rows = command.ExecuteReader();
        var data = new Dictionary<PhoneFingerprint, string>();
        while (rows.Read()) data[new PhoneFingerprint(device, rows.GetString(0), rows.GetInt64(1), rows.GetInt64(2))] = rows.GetString(3);
        return data;
    }

    private static HashSet<string> CompatibleDevices(string device)
    {
        var ids = new HashSet<string>(StringComparer.Ordinal) { device };
        var split = device.IndexOf(':');
        if (split >= 0 && WirelessAdb.IsStableSerial(device[(split + 1)..]))
            ids.Add((device.StartsWith("adb:", StringComparison.Ordinal) ? "mtp:" : "adb:") + device[(split + 1)..]);

        using var connection = DatabaseFactory.Open();
        using var command = connection.CreateCommand();
        command.CommandText = "SELECT legacy_device_id,adb_device_id FROM phone_device_links";
        using var rows = command.ExecuteReader();
        var links = new List<(string Legacy, string Adb)>();
        while (rows.Read()) links.Add((rows.GetString(0), rows.GetString(1)));
        // Only accept explicit links or the matching serial reported by both transports.
        var adbIds = ids.Where(id => id.StartsWith("adb:", StringComparison.Ordinal)).ToHashSet(StringComparer.Ordinal);
        foreach (var link in links)
            if (ids.Contains(link.Legacy)) adbIds.Add(link.Adb);
        foreach (var adb in adbIds)
        {
            ids.Add(adb);
            if (WirelessAdb.IsStableSerial(adb[4..])) ids.Add("mtp:" + adb[4..]);
        }
        foreach (var link in links)
            if (adbIds.Contains(link.Adb)) ids.Add(link.Legacy);
        return ids;
    }

    internal static LegacyPhoneDevice[] LegacyDevices(string adbDevice)
    {
        var known = CompatibleDevices(adbDevice);
        using var connection = DatabaseFactory.Open();
        using var command = connection.CreateCommand();
        command.CommandText = """
            SELECT p.device_id,MIN(f.name) FROM phone_imports p
            JOIN images i ON i.id=p.asset_id JOIN folders f ON f.id=i.folder_id
            WHERE NOT EXISTS (SELECT 1 FROM phone_device_links l WHERE l.legacy_device_id=p.device_id)
            GROUP BY p.device_id ORDER BY MIN(f.name) COLLATE NOCASE;
            """;
        using var rows = command.ExecuteReader();
        var devices = new List<LegacyPhoneDevice>();
        while (rows.Read())
        {
            var id = rows.GetString(0);
            if (!known.Contains(id)) devices.Add(new LegacyPhoneDevice(id, rows.GetString(1)));
        }
        return devices.ToArray();
    }

    internal static void LinkDevice(string adbDevice, string legacy)
    {
        if (!adbDevice.StartsWith("adb:", StringComparison.Ordinal) || !WirelessAdb.IsStableSerial(adbDevice[4..]) ||
            !LegacyDevices(adbDevice).Any(device => device.Id == legacy))
            throw new ArgumentException(global::IRSnap.InterfaceLanguage.Text("这条旧导入记录不可关联，或已关联到其他手机。", "Import record unavailable or linked to a different device."));
        if (!TryLinkDevice(adbDevice, legacy))
            throw new InvalidOperationException(global::IRSnap.InterfaceLanguage.Text("这条旧导入记录已关联到其他手机。", "Import record already linked to another phone."));
    }

    internal static void LinkKnownUsbDevice(string adbDevice, string legacy)
        => _ = TryLinkDevice(adbDevice, legacy);

    private static bool TryLinkDevice(string adbDevice, string legacy)
    {
        if (adbDevice == legacy) return true;
        using var connection = DatabaseFactory.Open();
        using var transaction = connection.BeginTransaction();
        using var command = connection.CreateCommand();
        command.Transaction = transaction;
        command.CommandText = """
            INSERT OR IGNORE INTO phone_device_links(legacy_device_id,adb_device_id)
            SELECT $legacy,$adb WHERE EXISTS(SELECT 1 FROM phone_imports WHERE device_id=$legacy)
              AND NOT EXISTS (SELECT 1 FROM phone_device_links WHERE adb_device_id=$legacy);
            SELECT adb_device_id FROM phone_device_links WHERE legacy_device_id=$legacy;
            """;
        command.Parameters.AddWithValue("$legacy", legacy);
        command.Parameters.AddWithValue("$adb", adbDevice);
        var linked = command.ExecuteScalar() as string;
        transaction.Commit();
        return linked == adbDevice;
    }

    internal static PhoneFingerprintIndex ReadCompatibleFingerprints(string device)
    {
        var index = new PhoneFingerprintIndex();
        foreach (var id in CompatibleDevices(device))
        {
            var sameClock = id.StartsWith("mtp:", StringComparison.Ordinal) == device.StartsWith("mtp:", StringComparison.Ordinal);
            foreach (var (fingerprint, path) in ReadFingerprints(id)) index.Add(fingerprint, path, sameClock);
        }
        return index;
    }

    internal static HashSet<long> ReadFolderIds()
    {
        using var connection = DatabaseFactory.Open();
        using var command = connection.CreateCommand();
        command.CommandText = "SELECT folder_id FROM phone_import_roots";
        using var rows = command.ExecuteReader();
        var ids = new HashSet<long>();
        while (rows.Read()) ids.Add(rows.GetInt64(0));
        return ids;
    }

    internal static long? ReadCaptureTime(long asset)
    {
        using var connection = DatabaseFactory.Open();
        using var command = connection.CreateCommand();
        command.CommandText = "SELECT captured_at FROM phone_imports WHERE asset_id=$id";
        command.Parameters.AddWithValue("$id", asset);
        return command.ExecuteScalar() is long time ? time : null;
    }

    internal static Dictionary<long, PhoneIndexedAsset> ReadIndexedAssets()
    {
        using var connection = DatabaseFactory.Open();
        using var command = connection.CreateCommand();
        command.CommandText = "SELECT asset_id,captured_at,device_id,remote_path FROM phone_imports";
        using var rows = command.ExecuteReader();
        var imports = new Dictionary<long, PhoneIndexedAsset>();
        while (rows.Read())
        {
            var path = rows.GetString(3);
            var slash = path.LastIndexOf('/');
            if (slash <= 0) continue;
            imports[rows.GetInt64(0)] = new PhoneIndexedAsset(rows.GetInt64(1), rows.GetString(2), path[..slash]);
        }
        return imports;
    }

    public static PhoneAlbumRemoval RemoveAlbum(string key, bool deleteCopies)
    {
        if (key.Length != 64 || !key.All(Uri.IsHexDigit)) throw new ArgumentException(global::IRSnap.InterfaceLanguage.Text("无效的手机相册。", "Invalid phone album."));
        using var connection = DatabaseFactory.Open();
        using var transaction = connection.BeginTransaction();
        using var command = connection.CreateCommand();
        command.Transaction = transaction;
        command.CommandText = """
            SELECT i.id,i.path,i.size_bytes,i.mtime,f.path,p.device_id,p.remote_path
            FROM phone_imports p JOIN images i ON i.id=p.asset_id
            JOIN folders f ON f.id=i.folder_id JOIN phone_import_roots r ON r.folder_id=f.id;
            """;
        var entries = new List<(long Id, string Path, long Size, long Mtime, string Root, string Device, string RemoteFolder)>();
        using (var rows = command.ExecuteReader())
        {
            while (rows.Read())
            {
                var remote = rows.GetString(6);
                var slash = remote.LastIndexOf('/');
                if (slash <= 0) continue;
                var device = rows.GetString(5);
                var remoteFolder = remote[..slash];
                if (PhoneImportRules.AlbumKey(device, remoteFolder) != key) continue;
                entries.Add((rows.GetInt64(0), rows.GetString(1), rows.GetInt64(2), rows.GetInt64(3),
                    rows.GetString(4), device, remoteFolder));
            }
        }

        // Record ownership before releasing the write transaction. Foreign keys remove the fingerprints.
        command.CommandText = "DELETE FROM images WHERE id=$id;";
        var id = command.Parameters.Add("$id", SqliteType.Integer);
        foreach (var entry in entries)
        {
            id.Value = entry.Id;
            command.ExecuteNonQuery();
        }
        transaction.Commit();

        var deleted = 0;
        var kept = 0;
        if (deleteCopies)
        {
            foreach (var entry in entries)
            {
                try
                {
                    var full = Path.GetFullPath(entry.Path);
                    var root = Path.GetFullPath(entry.Root);
                    var expectedFolder = Path.Combine(root, Path.Combine(entry.RemoteFolder.Split('/')
                        .Select(part => PhoneImportRules.FileSegment(part)).ToArray()));
                    var markerPath = Path.Combine(root, ".ir-phone-owner");
                    PhoneImportFiles.RejectLinks(markerPath);
                    PhoneImportFiles.RejectLinks(full);
                    var file = new FileInfo(full);
                    if (!file.Exists) continue;
                    var marker = new FileInfo(markerPath);
                    var owner = PhoneImportRules.StableSuffix(entry.Device);
                    if (!MissingLibraryIndex.ContainsPath(root, full) ||
                        !string.Equals(Path.GetDirectoryName(full), expectedFolder, StringComparison.OrdinalIgnoreCase) ||
                        !marker.Exists || marker.Length != owner.Length || File.ReadAllText(markerPath) != owner ||
                        file.Length != entry.Size || file.LastWriteTimeUtc.Ticks != entry.Mtime)
                    {
                        kept++;
                        continue;
                    }
                    File.Delete(full);
                    deleted++;
                }
                catch (Exception ex) when (ex is IOException or UnauthorizedAccessException or ArgumentException or NotSupportedException)
                {
                    kept++;
                }
            }
        }

        return new PhoneAlbumRemoval(entries.Count, deleted, kept);
    }

    internal sealed record ImportedFile(string Path, PhoneFingerprint Fingerprint, DateTimeOffset CaptureTime, int? Width, int? Height);

    public static void CommitFile(string root, string deviceName, string path, PhoneFingerprint fingerprint,
        DateTimeOffset captureTime, int? width, int? height)
        => CommitBatch(root, deviceName, [new ImportedFile(path, fingerprint, captureTime, width, height)]);

    internal static void CommitBatch(string root, string deviceName, IReadOnlyList<ImportedFile> files)
    {
        if (files.Count == 0) return;
        using var connection = DatabaseFactory.Open();
        using var transaction = connection.BeginTransaction();
        using var command = connection.CreateCommand();
        command.Transaction = transaction;

        command.CommandText = """
            INSERT INTO folders(path,name,added_at) VALUES($root,$name,$now)
            ON CONFLICT(path) DO NOTHING;
            SELECT id FROM folders WHERE path=$root;
            """;
        command.Parameters.AddWithValue("$root", root);
        command.Parameters.AddWithValue("$name", deviceName);
        var now = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
        command.Parameters.AddWithValue("$now", now);
        var folder = (long)command.ExecuteScalar()!;
        command.Parameters.Clear();
        command.CommandText = "INSERT OR IGNORE INTO phone_import_roots(folder_id) VALUES($folder);";
        command.Parameters.AddWithValue("$folder", folder);
        command.ExecuteNonQuery();
        command.Parameters.Clear();

        foreach (var item in files)
        {
            var path = item.Path;
            var fingerprint = item.Fingerprint;
            var file = new FileInfo(path);
            command.CommandText = """
                INSERT INTO images(path,file_name,ext,size_bytes,mtime,width,height,folder_id,thumb_state,status,indexed_at)
                VALUES($path,$file,$ext,$size,$mtime,$width,$height,$folder,0,0,$now)
                RETURNING id;
                """;
            command.Parameters.AddWithValue("$path", path);
            command.Parameters.AddWithValue("$file", Path.GetFileName(path));
            command.Parameters.AddWithValue("$ext", file.Extension.ToLowerInvariant());
            command.Parameters.AddWithValue("$size", file.Length);
            command.Parameters.AddWithValue("$mtime", file.LastWriteTimeUtc.Ticks);
            command.Parameters.AddWithValue("$width", (object?)item.Width ?? DBNull.Value);
            command.Parameters.AddWithValue("$height", (object?)item.Height ?? DBNull.Value);
            command.Parameters.AddWithValue("$folder", folder);
            command.Parameters.AddWithValue("$now", now);
            var id = (long)command.ExecuteScalar()!;
            command.Parameters.Clear();

            command.CommandText = """
                INSERT INTO phone_imports(device_id,remote_path,source_size,source_modified_at,asset_id,captured_at)
                VALUES($device,$remote,$size,$modified,$asset,$capture)
                ON CONFLICT(device_id,remote_path,source_size,source_modified_at)
                DO UPDATE SET asset_id=excluded.asset_id,captured_at=excluded.captured_at;
                """;
            command.Parameters.AddWithValue("$device", fingerprint.Device);
            command.Parameters.AddWithValue("$remote", fingerprint.RelativePath);
            command.Parameters.AddWithValue("$size", fingerprint.Size);
            command.Parameters.AddWithValue("$modified", fingerprint.ModifiedAt);
            command.Parameters.AddWithValue("$asset", id);
            command.Parameters.AddWithValue("$capture", item.CaptureTime.ToUnixTimeMilliseconds());
            command.ExecuteNonQuery();
            command.Parameters.Clear();
        }
        transaction.Commit();
    }
}
