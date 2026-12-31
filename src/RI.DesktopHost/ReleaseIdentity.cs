using System.Diagnostics;
using System.IO;
using System.Reflection;

namespace RI.DesktopHost;

internal static class ReleaseIdentity
{
    private const string Repository = "https://github.com/O4uORay/IR-Studio";
    private const string Contact = "O4uO127@gmail.com";

    internal static object Read()
    {
        var app = typeof(ReleaseIdentity).Assembly;
        return new
        {
            channel = UpdateTrust.BuildChannel,
            version = app.GetCustomAttribute<AssemblyInformationalVersionAttribute>()?.InformationalVersion
                ?? app.GetName().Version?.ToString(),
            author = app.GetCustomAttribute<AssemblyCompanyAttribute>()?.Company,
            copyright = app.GetCustomAttribute<AssemblyCopyrightAttribute>()?.Copyright,
            repository = Repository,
            contact = Contact
        };
    }

    // No arbitrary URI or executable may be supplied by the WebView.
    internal static string? Destination(string page)
    {
        string recipient = Uri.EscapeDataString(Contact);
        return page switch
        {
            "repo" => Repository,
            "releases" => Repository + "/releases",
            "issues" => Repository + "/issues",
            "mail" => $"mailto:{Contact}?subject=IR%20Studio",
            "gmail" => $"https://mail.google.com/mail/?view=cm&fs=1&to={recipient}&su=IR%20Studio",
            "outlook" => $"https://outlook.live.com/mail/0/deeplink/compose?to={recipient}&subject=IR%20Studio",
            "authors" => Path.Combine(AppContext.BaseDirectory, "Licenses", "AUTHORS.txt"),
            "privacy" => Path.Combine(AppContext.BaseDirectory, "Licenses", "PRIVACY.txt"),
            "components" => Path.Combine(AppContext.BaseDirectory, "Licenses", "WINDOWS-COMPONENTS.txt"),
            "notices" => Path.Combine(AppContext.BaseDirectory, "Licenses", "THIRD-PARTY-NOTICES.txt"),
            _ => null
        };
    }

    internal static bool Open(string page)
    {
        var destination = Destination(page);
        if (destination is null) return false;
        try
        {
            if (page is "authors" or "privacy" or "notices" or "components")
            {
                var directory = Path.GetDirectoryName(destination)!;
                if (!File.Exists(destination) || File.GetAttributes(directory).HasFlag(FileAttributes.ReparsePoint) ||
                    File.GetAttributes(destination).HasFlag(FileAttributes.ReparsePoint)) return false;
            }
            using var opened = Process.Start(new ProcessStartInfo(destination) { UseShellExecute = true });
            return true;
        }
        catch (Exception ex) when (ex is System.ComponentModel.Win32Exception or InvalidOperationException or IOException or UnauthorizedAccessException)
        {
            return false;
        }
    }
}
