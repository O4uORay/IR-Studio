using System.Text.Json;
using System.Text.Json.Serialization;

namespace RI.DesktopHost;

// Missing is meaningful: the web client can still honour an old Prism-only choice.
// Never copy arbitrary values from a restored settings file into startup JavaScript.
internal sealed record EditorAppearance(
    [property: JsonPropertyName("prism"), JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] string? Prism = null,
    [property: JsonPropertyName("cut"), JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] string? Cut = null)
{
    internal const string Section = "editorAppearanceV1";

    private static string? Mode(JsonElement value) =>
        value.ValueKind == JsonValueKind.String && value.GetString() is "light" or "dark" or "follow"
            ? value.GetString() : null;

    internal static EditorAppearance FromSettings(Dictionary<string, JsonElement> settings)
    {
        if (!settings.TryGetValue(Section, out var section) || section.ValueKind != JsonValueKind.Object) return new();
        section.TryGetProperty("prism", out var prism);
        section.TryGetProperty("cut", out var cut);
        return new(Mode(prism), Mode(cut));
    }

    internal static bool ValidPatch(JsonElement section, string? owner = null)
    {
        if (section.ValueKind != JsonValueKind.Object) return false;
        var keys = new HashSet<string>(StringComparer.Ordinal);
        foreach (var field in section.EnumerateObject())
        {
            if (field.Name is not ("prism" or "cut") || owner != null && field.Name != owner ||
                !keys.Add(field.Name) || Mode(field.Value) is null) return false;
        }
        return keys.Count != 0;
    }
}

public sealed partial class DesktopBridge
{
    private volatile EditorAppearance _editorPreferences = new();
    internal EditorAppearance EditorPreferences => _editorPreferences;

    // syncWindowFrame can arrive before the coalesced SQLite write. Keep the
    // frame actually on screen separate from the last successfully saved mode.
    private ThemePreference? _editorFrame;
    internal ThemePreference EditorFrame => _editorFrame ?? Appearance;

    internal void SetEditorFrame(string tone, JsonElement frame)
    {
        var mode = frame.TryGetProperty("mode", out var m) && m.ValueKind == JsonValueKind.String
            && m.GetString() is "light" or "dark" or "system" ? m.GetString() : tone;
        var skin = frame.TryGetProperty("skin", out var s) ? ThemePreference.SkinId(s) : Appearance.Skin;
        _editorFrame = new(mode, skin);
        _window?.PostEditorAppearance(tone);
    }
}

public partial class MainWindow
{
    internal void PostEditorAppearance(string? tone = null)
    {
        if (_closed) return;
        _cutWindow?.PostAppearance(tone);
        _prismWindow?.PostAppearance(tone);
    }
}

public partial class PrismEditorWindow
{
    private string EditorOwner => _cut || (_picker && !_forCreative) ? "cut" : "prism";

    private string EditorBootstrap(string mode) =>
        _bridge.EditorFrame.Bootstrap + $"window.__IR_WINDOW_MODE__='{mode}';" +
        $"window.__IR_EDITOR_OWNER__='{EditorOwner}';" +
        $"window.__IR_EDITOR_APPEARANCE__={JsonSerializer.Serialize(_bridge.EditorPreferences)};";

    internal void PostAppearance(string? tone = null)
    {
        if (_closed) return;
        _library?.PostAppearance(tone);
        if (!_webReady || _core is null || _browserGone || _cutInterrupted) return;
        var frame = _bridge.EditorFrame;
        var args = new { theme = tone ?? frame.Effective, frame.Mode, frame.Skin, editorAppearanceV1 = _bridge.EditorPreferences };
        try
        {
            ApplyKnownEditorBacking(tone);
            _core.PostWebMessageAsJson(JsonSerializer.Serialize(new { @event = "prismEvent", action = "appearanceChanged", args }, _json));
        }
        catch (InvalidOperationException)
        {
            // A crashed or closing WebView must not make a committed preferences write fail.
            App.Trace("Editor unavailable for appearance update");
        }
    }

    private bool? _lightBacking;

    // Match the neutral editor canvas even while the WebView is being created
    // or resized. A legacy Prism preference can only be resolved in the page.
    private bool ApplyEditorBacking(string? preferred, string? applicationTone = null)
    {
        bool light = preferred == "light" || (preferred == "follow" && (applicationTone ?? _bridge.EditorFrame.Effective) == "light");
        if (_lightBacking == light) return true;
        var rgb = EditorOwner == "cut"
            ? (light ? 0xdcdfe5 : 0x181818)
            : (light ? 0xf0f1f3 : 0x111215);
        var color = System.Drawing.Color.FromArgb(255, rgb >> 16, (rgb >> 8) & 255, rgb & 255);
        PrismWebView.DefaultBackgroundColor = color;
        Background = new System.Windows.Media.SolidColorBrush(System.Windows.Media.Color.FromRgb(color.R, color.G, color.B));
        _lightBacking = light;
        return true;
    }

    private void ApplyKnownEditorBacking(string? tone = null)
    {
        var settings = _bridge.EditorPreferences;
        var choice = EditorOwner == "cut" ? settings.Cut : settings.Prism;
        if (choice != null || _lightBacking == null) ApplyEditorBacking(choice, tone);
    }

    private bool SyncEditorFrame(JsonElement args) =>
        args.ValueKind == JsonValueKind.Object && args.TryGetProperty("theme", out var value) &&
        value.ValueKind == JsonValueKind.String && value.GetString() is "light" or "dark" &&
        ApplyEditorBacking(value.GetString());

    private Task<object?> SaveEditorSettings(JsonElement args)
    {
        if (args.ValueKind == JsonValueKind.Object)
        {
            foreach (var field in args.EnumerateObject())
                if (field.Name == EditorAppearance.Section && (_picker || !EditorAppearance.ValidPatch(field.Value, EditorOwner)))
                    throw new ArgumentException(global::IRSnap.InterfaceLanguage.Text("无效的编辑器外观。", "Invalid editor appearance."));
        }
        return _bridge.InvokeAsync("saveUiSettings", args);
    }
}
