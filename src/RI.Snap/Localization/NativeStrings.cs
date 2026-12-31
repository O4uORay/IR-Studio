using System.Globalization;

namespace IRSnap;

// Resource owner shared by the native shell, widgets and the separate Snap process.
// Only source UI literals are keys. File names, user content and error details
// are passed to formatting after localization.
internal static partial class NativeStrings
{
    internal sealed record Translation(string English, string Traditional, string Japanese);
    internal static readonly IReadOnlyDictionary<string, Translation> Rows = Load();

    private static Dictionary<string, Translation> Load()
    {
        var rows = new Dictionary<string, Translation>(StringComparer.Ordinal);
        AddWorkbench(rows);
        AddMedia(rows);
        AddWidgets(rows);
        AddCapture(rows);
        AddTemplates(rows);
        AddDialogs(rows);
        return rows;
    }

    internal static string For(string code, string zh, string? english = null)
    {
        if (code == "zh") return zh;
        if (code == "en" && english != null) return english;
        if (!Rows.TryGetValue(zh, out var row)) return english ?? zh;
        return code switch { "zh-Hant" => row.Traditional, "ja" => row.Japanese, _ => row.English };
    }

    internal static string Get(string key) => For(InterfaceLanguage.Code, key);
    internal static string Format(string key, params object[] args) =>
        string.Format(CultureInfo.CurrentCulture, Get(key), args);
}
