using System.IO;
using RI.Infrastructure.Data;

namespace RI.DesktopHost;

internal sealed record GalleryAssetTime(long Id, long ModifiedAt, long SizeBytes, long? ExifTakenAt, long? CaptureSortAt);

internal static class GalleryAssetTimes
{
    private const long Earliest = 631152000000L;
    private const long UnixEpochTicks = 621355968000000000L;

    internal static long? ValidMilliseconds(long value, long? now = null)
        => value >= Earliest && value <= (now ?? DateTimeOffset.UtcNow.ToUnixTimeMilliseconds()) + 86_400_000L
            ? value : null;

    internal static long? ValidTime(DateTimeOffset? value)
        => value is { } time ? ValidMilliseconds(time.ToUnixTimeMilliseconds()) : null;

    internal static long? FromFileTicks(long ticks)
        => ticks >= UnixEpochTicks ? ValidMilliseconds((ticks - UnixEpochTicks) / TimeSpan.TicksPerMillisecond) : null;

    internal static long? Choose(long? embedded, long? created, long? modified)
        => embedded ?? (created is long c && modified is long m ? Math.Min(c, m) : created ?? modified);

    internal static Dictionary<long, GalleryAssetTime> Load()
    {
        using var connection = DatabaseFactory.Open();
        using var command = connection.CreateCommand();
        command.CommandText = "SELECT asset_id,revision,byte_count,embedded_at,sort_at FROM gallery_asset_times";
        using var reader = command.ExecuteReader();
        var cache = new Dictionary<long, GalleryAssetTime>();
        while (reader.Read()) cache[reader.GetInt64(0)] = new(reader.GetInt64(0), reader.GetInt64(1), reader.GetInt64(2),
            reader.IsDBNull(3) ? null : reader.GetInt64(3), reader.IsDBNull(4) ? null : reader.GetInt64(4));
        return cache;
    }

    internal static GalleryAssetTime? GetOrCalibrate(long id, string path, long revision, long bytes)
    {
        var file = new FileInfo(path);
        if (file.Exists && file.LastWriteTimeUtc.Ticks == revision && file.Length == bytes)
        {
            using var connection = DatabaseFactory.Open();
            using var command = connection.CreateCommand();
            command.CommandText = """
                SELECT embedded_at, sort_at FROM gallery_asset_times
                WHERE asset_id=$id AND revision=$revision AND byte_count=$bytes
                """;
            command.Parameters.AddWithValue("$id", id);
            command.Parameters.AddWithValue("$revision", revision);
            command.Parameters.AddWithValue("$bytes", bytes);
            using var reader = command.ExecuteReader();
            if (reader.Read() && !reader.IsDBNull(1))
                return new(id, revision, bytes, reader.IsDBNull(0) ? null : reader.GetInt64(0), reader.GetInt64(1));
        }
        return Calibrate([id]).FirstOrDefault();
    }

    internal static List<GalleryAssetTime> Calibrate(long[] ids)
    {
        var updates = new List<GalleryAssetTime>();
        if (ids.Length == 0) return updates;
        using var connection = DatabaseFactory.Open();
        using var command = connection.CreateCommand();
        var parameters = ids.Select((id, index) => command.Parameters.AddWithValue("$id" + index, id).ParameterName);
        command.CommandText = """
            SELECT i.id, i.path, i.ext, i.mtime, i.size_bytes, p.source_modified_at
            FROM images i LEFT JOIN phone_imports p ON p.asset_id=i.id WHERE i.id IN (
            """ + string.Join(',', parameters) + ")";
        var files = new List<(long Id, string Path, string Extension, long Modified, long Bytes, long? PhoneModified)>();
        using (var reader = command.ExecuteReader())
        {
            while (reader.Read()) files.Add((reader.GetInt64(0), reader.GetString(1), reader.GetString(2),
                reader.GetInt64(3), reader.GetInt64(4), reader.IsDBNull(5) ? null : reader.GetInt64(5)));
        }
        foreach (var item in files)
        {
            long? created = null;
            var modified = item.PhoneModified.HasValue ? ValidMilliseconds(item.PhoneModified.Value) : FromFileTicks(item.Modified);
            long? embedded = null;
            try
            {
                var file = new FileInfo(item.Path);
                if (file.Exists)
                {
                    created = ValidTime(file.CreationTimeUtc);
                    if (!item.PhoneModified.HasValue) modified = ValidTime(file.LastWriteTimeUtc);
                    if (PhoneImportRules.AllowMediaPath("DCIM/" + file.Name, false))
                        embedded = ValidTime(PhoneCaptureMetadata.Read(item.Path, item.Extension.ToLowerInvariant()));
                }
            }
            catch (Exception ex) when (ex is IOException or UnauthorizedAccessException or ArgumentException) { }
            updates.Add(new GalleryAssetTime(item.Id, item.Modified, item.Bytes, embedded, Choose(embedded, created, modified)));
        }
        using var transaction = connection.BeginTransaction();
        command.Transaction = transaction;
        command.Parameters.Clear();
        command.CommandText = """
            INSERT INTO gallery_asset_times(asset_id,revision,byte_count,embedded_at,sort_at)
            SELECT id,mtime,size_bytes,$embedded,$sort FROM images WHERE id=$id AND mtime=$revision AND size_bytes=$bytes
            ON CONFLICT(asset_id) DO UPDATE SET revision=excluded.revision, byte_count=excluded.byte_count,
                embedded_at=excluded.embedded_at, sort_at=excluded.sort_at
            """;
        var idArg = command.Parameters.Add("$id", Microsoft.Data.Sqlite.SqliteType.Integer);
        var revision = command.Parameters.Add("$revision", Microsoft.Data.Sqlite.SqliteType.Integer);
        var bytes = command.Parameters.Add("$bytes", Microsoft.Data.Sqlite.SqliteType.Integer);
        var exif = command.Parameters.Add("$embedded", Microsoft.Data.Sqlite.SqliteType.Integer);
        var sort = command.Parameters.Add("$sort", Microsoft.Data.Sqlite.SqliteType.Integer);
        foreach (var update in updates)
        {
            idArg.Value = update.Id;
            revision.Value = update.ModifiedAt;
            bytes.Value = update.SizeBytes;
            exif.Value = (object?)update.ExifTakenAt ?? DBNull.Value;
            sort.Value = (object?)update.CaptureSortAt ?? DBNull.Value;
            command.ExecuteNonQuery();
        }
        transaction.Commit();
        return updates;
    }
}
