using System.Text;
namespace IRSnap;

// One language preference in the active IR profile. Only the main window writes it.
internal static class InterfaceLanguage
{
    private static string? preference;
    internal static string Profile=>Path.GetDirectoryName(preference)??Options.Root;
    internal static bool English { get; private set; }
    internal static string Code => English ? "en" : "zh";
    internal static string Text(string zh, string en) => English ? en : zh;

    internal static void Initialize(string directory)
    {
        preference = Path.Combine(directory, "ui-language.txt");
        Reload();
    }

    internal static void Reload()
    {
        try { English = preference != null && File.Exists(preference) && File.ReadAllText(preference).Trim() == "en"; }
        catch (Exception e) when (e is IOException or UnauthorizedAccessException) { English = false; }
    }

    internal static string Save(string? code)
    {
        if (code is not ("zh" or "en") || preference == null) throw new ArgumentException(nameof(code));
        var tmp = preference + "." + Guid.NewGuid().ToString("N") + ".tmp";
        File.WriteAllText(tmp, code, Encoding.UTF8);
        File.Move(tmp, preference, true);
        English = code == "en";
        return code;
    }
}
