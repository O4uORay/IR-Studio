using System.IO;

namespace RI.Infrastructure.Data;

/// <summary>Locates the checkout and confines test paths to its scratch directory.</summary>
public static class TestWorkspacePaths
{
    public static string FindRoot()
    {
        foreach (var start in new[] { AppContext.BaseDirectory, Environment.CurrentDirectory })
        {
            for (var directory = new DirectoryInfo(start); directory is not null; directory = directory.Parent)
            {
                var path = directory.FullName;
                // A source-only research checkout has no Git metadata. Keep all test
                // writes behind the same .tmp-test, junction and seeded-data guards.
                var research = File.Exists(Path.Combine(path, ".ir-cut-research-root")) &&
                    File.Exists(Path.Combine(path, "AGENTS.md")) && File.Exists(Path.Combine(path, "MODULE_INDEX.md")) &&
                    File.Exists(Path.Combine(path, "tools", "check-module-map.mjs"));
                var sourceBundle = File.Exists(Path.Combine(path, "eng", "inputs.json")) &&
                    File.Exists(Path.Combine(path, "scripts", "Build-Local.ps1")) &&
                    File.Exists(Path.Combine(path, "src", "RI.Web", "pnpm-lock.yaml"));
                if ((sourceBundle || Directory.Exists(Path.Combine(path, ".git")) || File.Exists(Path.Combine(path, ".git")) || research) &&
                    File.Exists(Path.Combine(path, "src", "RI.DesktopHost", "RI.DesktopHost.csproj")) &&
                    File.Exists(Path.Combine(path, "src", "RI.SmokeTests", "RI.SmokeTests.csproj")))
                    return path;
            }
        }
        throw new ArgumentException("Run the isolated test from an IR Studio checkout.");
    }

    public static string ScratchRoot => Path.Combine(FindRoot(), ".tmp-test");

    public static string ValidatePath(string root, string path)
    {
        if (!Path.IsPathFullyQualified(path))
            throw new ArgumentException("The isolated test path must be absolute.");

        var fullPath = Path.TrimEndingDirectorySeparator(Path.GetFullPath(path));
        var relative = Path.GetRelativePath(root, fullPath);
        if (relative is "." or ".." || relative.StartsWith(".." + Path.DirectorySeparatorChar, StringComparison.Ordinal)
            || Path.IsPathRooted(relative))
            throw new ArgumentException("The path must be inside the test workspace.");

        var current = root;
        RejectLink(current);
        foreach (var segment in relative.Split(Path.DirectorySeparatorChar))
        {
            current = Path.Combine(current, segment);
            RejectLink(current);
        }
        return fullPath;
    }

    public static string ValidateSeededDataDirectory(string path)
    {
        var directory = ValidatePath(ScratchRoot, path);
        var marker = ValidatePath(directory, Path.Combine(directory, ".ir-studio-isolated-test"));
        var database = ValidatePath(directory, Path.Combine(directory, "ri.db"));
        if (!File.Exists(marker) || !File.Exists(database))
            throw new ArgumentException("Isolated tests require a marked, seeded directory under .tmp-test.");
        foreach (var name in new[] { "ri.db-wal", "ri.db-shm", "ri.db-journal", "backups", "ThumbCache",
            "webview2-startup.log", "main-window-placement.json" })
            ValidatePath(directory, Path.Combine(directory, name));
        return directory;
    }

    private static void RejectLink(string path)
    {
        try
        {
            if ((File.GetAttributes(path) & FileAttributes.ReparsePoint) != 0)
                throw new ArgumentException("Reparse points are not allowed in isolated test paths.");
        }
        catch (FileNotFoundException) { }
        catch (DirectoryNotFoundException) { }
    }
}
