using RI.Infrastructure.Data;

internal static class TestWorkspaceSmoke
{
    public static int Run()
    {
        var workspace = TestWorkspacePaths.FindRoot();
        var scratch = TestWorkspacePaths.ScratchRoot;
        MustReject(() => TestRunDirectory.ValidateCleanupTarget(scratch, scratch));
        MustReject(() => TestRunDirectory.ValidateCleanupTarget(scratch, Path.Combine(workspace, "src")));
        MustReject(() => TestRunDirectory.ValidateCleanupTarget(scratch, Path.Combine(scratch + "-other", "run")));

        using var sibling = TestRunDirectory.Create("workspace-sibling");
        MustReject(() => TestRunDirectory.ValidateCleanupTarget(scratch, Path.Combine(sibling.Root, "nested")));
        var sentinel = Path.Combine(sibling.Root, "keep.txt");
        File.WriteAllText(sentinel, "sibling data");
        string? failedRoot = null;
        try
        {
            using var failed = TestRunDirectory.Create("workspace-failure");
            failedRoot = failed.Root;
            var assets = Directory.CreateDirectory(Path.Combine(failed.Root, "synthetic-assets"));
            File.WriteAllBytes(Path.Combine(assets.FullName, "sample.png"), [1, 2, 3]);
            File.WriteAllBytes(Path.Combine(failed.Root, "ri.db"), [1, 2, 3]);
            MustReject(() => TestWorkspacePaths.ValidateSeededDataDirectory(failed.Root));
            File.WriteAllText(Path.Combine(failed.Root, ".ir-studio-isolated-test"), "test-only");
            if (TestWorkspacePaths.ValidateSeededDataDirectory(failed.Root) != failed.Root)
                throw new InvalidOperationException("A marked test database was not accepted.");
            MustReject(() => TestWorkspacePaths.ValidateSeededDataDirectory(TestWorkspacePaths.FindRoot()));
            throw new ExpectedFailure();
        }
        catch (ExpectedFailure)
        {
            if (failedRoot is null || Directory.Exists(failedRoot) || File.ReadAllText(sentinel) != "sibling data")
                throw new InvalidOperationException("Failed-run cleanup affected an unrelated directory or left its own files.");
        }
        Console.WriteLine("PASS cleanup boundary, isolated path and marker validation, exception cleanup, and sibling preservation");
        return 0;
    }

    private static void MustReject(Action action)
    {
        try { action(); }
        catch (ArgumentException) { return; }
        throw new InvalidOperationException("An unsafe test directory was accepted.");
    }

    private sealed class ExpectedFailure : Exception { }
}
