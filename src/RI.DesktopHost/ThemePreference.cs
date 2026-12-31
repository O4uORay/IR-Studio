using System.IO;
using System.Text.Json;
using RI.Infrastructure.Data;

namespace RI.DesktopHost;

// Only validated enum tokens ever enter the startup HTML or the portable preview hint.
internal sealed record ThemePreference
{
    internal string Mode { get; }
    internal string Skin { get; }
    internal SplashSettings Splash { get; }

    internal ThemePreference(string? mode, string? skin, SplashSettings? splash = null)
    {
        Splash = splash ?? new();
        Mode = mode is "dark" or "system" ? mode : "light";
        Skin = skin is "hearth" or "obsidian" or "sakura" or "classic" ? skin : "mellow";
    }

    internal static string? SkinId(JsonElement skin)
    {
        if (skin.ValueKind == JsonValueKind.Object) skin.TryGetProperty("id", out skin);
        return skin.ValueKind == JsonValueKind.String ? skin.GetString() : null;
    }

    internal string Effective => Skin switch {
        "hearth" or "obsidian" => "dark",
        _ => Mode == "system" ? WindowsMode() : Mode
    };

    private static string WindowsMode()
    {
        try
        {
            return Microsoft.Win32.Registry.GetValue(
                @"HKEY_CURRENT_USER\Software\Microsoft\Windows\CurrentVersion\Themes\Personalize",
                "AppsUseLightTheme", 1) is 0 ? "dark" : "light";
        }
        catch { return "light"; }
    }

    internal string Bootstrap =>
        $"document.documentElement.dataset.mode='{Mode}';document.documentElement.dataset.skin='{Skin}';document.documentElement.dataset.theme='{Effective}';";

    private static string Hint => Path.Combine(DatabaseFactory.DataDirectory, "startup-theme-hint.txt");
    private static string? _last;
    internal static bool HasHint => _last != null;
    internal static ThemePreference ReadHint()
    {
        try
        {
            if (new FileInfo(Hint) is { Exists:true, Length: <= 128 })
            {
                _last = File.ReadAllText(Hint).Trim().ToLowerInvariant();
                return ParseHint(_last);
            }
        }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException) { }
        return new(null, null);
    }

    internal static ThemePreference ParseHint(string text)
    {
        var parts = text.Split('|');
        if (parts is ["v3", var v3Mode, var v3Skin, var speed, "0" or "1", "0" or "1"] &&
            int.TryParse(speed, out var percent) && percent is >= 0 and <= 200)
            return new(v3Mode, v3Skin, new(percent, parts[4] == "1", parts[5] == "1"));
        if (parts is ["v2", var mode, var skin]) return new(mode, skin);
        if (text is "dark" or "light") return new(text, null);
        return new(null, null);
    }

    internal string ToHint() => FormattableString.Invariant($"v3|{Mode}|{Skin}|{Splash.SpeedPercent}|{(Splash.StillAurora ? 1 : 0)}|{(Splash.DecorOff ? 1 : 0)}");

    internal void UpdateHint()
    {
        var text = ToHint();
        if (_last == text) return;
        try
        {
            var tmp = Hint + ".tmp";
            File.WriteAllText(tmp, text);
            File.Move(tmp, Hint, true);
            _last = text;
        }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException)
        {
            App.Trace("外观提示更新失败，保留数据库配置");
        }
    }
}

public sealed partial class DesktopBridge
{
    private volatile ThemePreference _appearance = new(null, null);
    private string? _savedMode;
    internal ThemePreference Appearance => _appearance;
    internal Task AppearanceFlush { get; private set; } = Task.CompletedTask;

    internal void LoadAppearance(StartupSettings snapshot)
    {
        _startupSettings = snapshot.Fields;
        if (snapshot.Fields.IsCompletedSuccessfully)
            _editorPreferences = EditorAppearance.FromSettings(snapshot.Fields.Result);
        _savedMode = snapshot.Mode;
        _appearance = snapshot.Appearance;
        if (_savedMode != null || snapshot.Skin != null || snapshot.Splash is not null || ThemePreference.HasHint)
            _appearance.UpdateHint();
    }

    // Calls enter on the WebView dispatcher. Order writes before scheduling any worker.
    private Task QueueAppearance(string? mode, JsonElement? patch)
    {
        var previous = AppearanceFlush;
        return AppearanceFlush = Task.Run(async () =>
        {
            try { await previous.ConfigureAwait(false); }
            catch (Exception) { /* The originating Bridge request already reports its error. */ }
            var next = _appearance;
            if (mode != null && mode != _savedMode)
            {
                _settings.Set("ThemeModeV2", mode);
                _savedMode = mode;
                next = new(mode, next.Skin, next.Splash);
            }
            if (patch is { } fields)
            {
                await SaveUiSettingsAsync(fields).ConfigureAwait(false);
                fields.TryGetProperty("geminiSkinV1", out var skin);
                fields.TryGetProperty("motion", out var motion);
                fields.TryGetProperty("mellowConfigV1", out var mellow);
                next = new(next.Mode, ThemePreference.SkinId(skin) ?? next.Skin, next.Splash.Apply(skin, motion, mellow));
            }
            _appearance = next;
            next.UpdateHint();
        });
    }
}
