using Microsoft.Data.Sqlite;
using RI.Infrastructure.Data;

internal sealed class TestRunDirectory : IDisposable
{
    private readonly string _scratch;
    private readonly string? _originalDataDirectory = Environment.GetEnvironmentVariable("RI_DATA_DIR");

    private readonly string? _originalTemp = Environment.GetEnvironmentVariable("TEMP");
    private readonly string? _originalTmp = Environment.GetEnvironmentVariable("TMP");

    public string Root { get; }

    private TestRunDirectory(string name)
    {
        _scratch = TestWorkspacePaths.ScratchRoot;
        Root = TestWorkspacePaths.ValidatePath(_scratch, Path.Combine(_scratch, $"{name}-{Guid.NewGuid():N}"));
        if (Directory.Exists(Root) || File.Exists(Root))
            throw new IOException("The generated test directory already exists.");
        Directory.CreateDirectory(Root);
        Environment.SetEnvironmentVariable("TEMP", Root);
        Environment.SetEnvironmentVariable("TMP", Root);
        Console.WriteLine($"TEST_RUN_CREATED={Root}");
    }

    public static TestRunDirectory Create(string name) => new(name);

    public void UseAsDatabaseDirectory()
    {
        Environment.SetEnvironmentVariable("RI_DATA_DIR", Root);
        if (!string.Equals(DatabaseFactory.DataDirectory, Root, StringComparison.OrdinalIgnoreCase))
            throw new InvalidOperationException("The database did not resolve to the isolated test directory.");
    }

    public void Dispose()
    {
        Environment.SetEnvironmentVariable("RI_DATA_DIR", _originalDataDirectory);
        Environment.SetEnvironmentVariable("TEMP", _originalTemp);
        Environment.SetEnvironmentVariable("TMP", _originalTmp);
        SqliteConnection.ClearAllPools();
        var target = ValidateCleanupTarget(_scratch, Root);
        // The WebView process can exit just before Windows releases its last
        // temporary-file handle. Only retry transient sharing violations.
        for(int attempt=0;;attempt++)
        {
            try { Directory.Delete(target, recursive:true); break; }
            catch(IOException error) when (attempt<5 && (error.HResult & 0xffff) is 32 or 33)
            {
                Thread.Sleep(80 << attempt);
                target=ValidateCleanupTarget(_scratch,Root);
            }
        }
        Console.WriteLine($"TEST_RUN_CLEANED={target}");
    }

    internal static string ValidateCleanupTarget(string scratch, string runPath)
    {
        var target = TestWorkspacePaths.ValidatePath(scratch, runPath);
        if (!string.Equals(Path.GetDirectoryName(target), scratch, StringComparison.OrdinalIgnoreCase))
            throw new ArgumentException("Test cleanup requires a direct child of .tmp-test.", nameof(runPath));
        return target;
    }
}
