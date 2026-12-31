using System.Text;
namespace IRSnap;

// One language preference in the active IR profile. Only the main window writes it.
internal static class InterfaceLanguage
{
    private static string? preference;
    internal static string Profile=>Path.GetDirectoryName(preference)??Options.Root;
    internal static string Code { get; private set; } = "zh";
    internal static bool English => Code == "en";
    internal static string HtmlTag => Code == "zh" ? "zh-CN" : Code;

    private static string? Resolve(string? code) => code switch
    {
        "zh" or "zh-CN" => "zh",
        "zh-TW" or "zh-HK" or "zh-MO" or "zh-Hant" => "zh-Hant",
        "en" => "en",
        "ja" or "ja-JP" => "ja",
        _ => null
    };
    internal static string Text(string zh, string en) => NativeStrings.For(Code, zh, en);
    internal static string CultureTag => Code switch { "en"=>"en-US", "ja"=>"ja-JP", "zh-Hant"=>"zh-TW", _=>"zh-CN" };
    internal static string SystemCode => System.Globalization.CultureInfo.CurrentUICulture.Name switch
    {
        "zh-Hant" or "zh-HK" or "zh-TW" or "zh-MO" => "zh-Hant",
        var name when name.StartsWith("zh", StringComparison.OrdinalIgnoreCase) => "zh",
        var name when name.StartsWith("ja", StringComparison.OrdinalIgnoreCase) => "ja",
        _ => "en"
    };
    internal static string? ReadProfile(string directory)
    {
        var file = Path.Combine(directory, "ui-language.txt");
        try { return File.Exists(file) ? Resolve(File.ReadAllText(file).Trim()) : null; }
        catch (Exception e) when (e is IOException or UnauthorizedAccessException) { return null; }
    }

    internal static void Initialize(string directory)
    {
        preference = Path.Combine(directory, "ui-language.txt");
        Reload();
    }

    internal static void Reload()
    {
        try { Code = preference != null && File.Exists(preference) ? Resolve(File.ReadAllText(preference).Trim()) ?? "zh" : "zh"; }
        catch (Exception e) when (e is IOException or UnauthorizedAccessException) { Code = "zh"; }
    }

    internal static string Save(string? code)
    {
        var language = Resolve(code);
        if (language == null || preference == null) throw new ArgumentException(nameof(code));
        var tmp = preference + "." + Guid.NewGuid().ToString("N") + ".tmp";
        try
        {
            File.WriteAllText(tmp, language, Encoding.UTF8);
            File.Move(tmp, preference, true);
        }
        finally { if (File.Exists(tmp)) File.Delete(tmp); }
        Code = language;
        return language;
    }
}
