using System.Globalization;
using Microsoft.Data.Sqlite;

namespace RI.Infrastructure.Data;

/// <summary>应用设置（键值对，存 settings 表）。</summary>
public sealed class SettingsStore
{
    public string? Get(string key)
    {
        using var connection = DatabaseFactory.Open();
        using var cmd = connection.CreateCommand();
        cmd.CommandText = "SELECT value FROM settings WHERE key = $k;";
        cmd.Parameters.AddWithValue("$k", key);
        return cmd.ExecuteScalar() as string;
    }

    public void Set(string key, string value)
    {
        using var connection = DatabaseFactory.Open();
        using var cmd = connection.CreateCommand();
        cmd.CommandText = """
            INSERT INTO settings (key, value) VALUES ($k, $v)
            ON CONFLICT(key) DO UPDATE SET value = excluded.value;
            """;
        cmd.Parameters.AddWithValue("$k", key);
        cmd.Parameters.AddWithValue("$v", value);
        cmd.ExecuteNonQuery();
    }

    public bool GetBool(string key, bool def = false)
        => bool.TryParse(Get(key), out var b) ? b : def;

    public void SetBool(string key, bool value) => Set(key, value ? "True" : "False");

    public int GetInt(string key, int def = 0)
        => int.TryParse(Get(key), out var i) ? i : def;

    public void SetInt(string key, int value) => Set(key, value.ToString(CultureInfo.InvariantCulture));

    public double GetDouble(string key, double def = 0)
        => double.TryParse(Get(key), NumberStyles.Float, CultureInfo.InvariantCulture, out var d) ? d : def;

    public void SetDouble(string key, double value) => Set(key, value.ToString(CultureInfo.InvariantCulture));
}
