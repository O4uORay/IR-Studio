using System.Text.Json;
using RI.Infrastructure.Data;

namespace RI.DesktopHost;

// Journal records share the library database. Do not include journal prose in UI settings or startup snapshots.
internal static class JournalData
{
    internal static object Read(JsonElement args)
    {
        bool alerts = args.TryGetProperty("alarmsOnly", out var a) && a.GetBoolean();
        using var connection = DatabaseFactory.Open();
        using var cmd = connection.CreateCommand();
        cmd.CommandText = alerts
            ? "SELECT spec, revision, fired_at, '' FROM journal_entries WHERE has_alarm = 1"
            : "SELECT spec, revision, fired_at, body FROM journal_entries ORDER BY rowid DESC";
        var rows = new List<object>();
        using var reader = cmd.ExecuteReader();
        while (reader.Read())
            rows.Add(new { spec = JsonSerializer.Deserialize<JsonElement>(reader.GetString(0)),
                rev = reader.GetInt64(1), fired = reader.GetInt64(2), body = reader.GetString(3) });
        return rows;
    }

    // A single-occurrence edit changes the parent exceptions and inserts the override together.
    internal static object Write(JsonElement args)
    {
        var changes = args.GetProperty("changes");
        // Larger batches are allowed only for new drafts or their revision-checked undo.
        int count = changes.GetArrayLength();
        if (count is < 1 or > 32) throw new ArgumentException();
        if (count > 2)
        {
            bool undo = changes[0].GetProperty("remove").GetBoolean();
            foreach (var change in changes.EnumerateArray())
                if (change.GetProperty("remove").GetBoolean() != undo ||
                    change.GetProperty("rev").GetInt64() != (undo ? 1 : 0)) throw new ArgumentException();
        }
        using var connection = DatabaseFactory.Open();
        using var transaction = connection.BeginTransaction();
        foreach (var item in changes.EnumerateArray())
        {
            var id = item.GetProperty("id").GetString();
            var rev = item.GetProperty("rev").GetInt64();
            if (string.IsNullOrEmpty(id) || id.Length > 80 || rev < 0) throw new ArgumentException();
            using var cmd = connection.CreateCommand();
            cmd.Transaction = transaction;
            cmd.Parameters.AddWithValue("$id", id);
            if (rev != 0) cmd.Parameters.AddWithValue("$rev", rev);
            if (item.TryGetProperty("remove", out var remove) && remove.GetBoolean())
            {
                if (rev == 0) throw new ArgumentException();
                cmd.CommandText = "DELETE FROM journal_entries WHERE id=$id AND revision=$rev";
            }
            else
            {
                var spec = item.GetProperty("spec");
                if (spec.GetProperty("id").GetString() != id || spec.GetProperty("v").GetInt32() != 1)
                    throw new ArgumentException();
                cmd.Parameters.AddWithValue("$spec", spec.GetRawText());
                cmd.Parameters.AddWithValue("$body", item.GetProperty("body").GetString() ?? "");
                cmd.Parameters.AddWithValue("$alarm", spec.GetProperty("lead").GetInt32() >= 0 ? 1 : 0);
                cmd.CommandText = rev == 0
                    ? "INSERT OR IGNORE INTO journal_entries(id,revision,spec,body,has_alarm) VALUES($id,1,$spec,$body,$alarm)"
                    : "UPDATE journal_entries SET spec=$spec, body=$body, has_alarm=$alarm, revision=revision+1 WHERE id=$id AND revision=$rev";
            }
            if (cmd.ExecuteNonQuery() != 1) throw new InvalidOperationException("JOURNAL_CONFLICT");
        }
        transaction.Commit();
        return true;
    }

    // The host timer and the page ticker can wake simultaneously. Only one may claim a trigger.
    internal static bool Claim(JsonElement args)
    {
        var at = args.GetProperty("triggerAt").GetInt64();
        if (at <= 0 || at > DateTimeOffset.UtcNow.ToUnixTimeMilliseconds()) return false;
        using var connection = DatabaseFactory.Open();
        using var cmd = connection.CreateCommand();
        cmd.CommandText = """
            UPDATE journal_entries SET fired_at=$at
            WHERE id=$id AND revision=$rev AND has_alarm=1 AND fired_at < $at;
            """;
        cmd.Parameters.AddWithValue("$at", at);
        cmd.Parameters.AddWithValue("$id", args.GetProperty("id").GetString());
        cmd.Parameters.AddWithValue("$rev", args.GetProperty("rev").GetInt64());
        return cmd.ExecuteNonQuery() == 1;
    }
}
