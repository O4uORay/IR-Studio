using System.Collections.ObjectModel;
using System.Diagnostics;
using RI.DesktopHost;
using Microsoft.Data.Sqlite;
using RI.Core.Entities;
using RI.Infrastructure.Data;

internal static class FolderImportSmoke
{
    public static int Run()
    {
        using var run = TestRunDirectory.Create("folder-import");
        run.UseAsDatabaseDirectory();
        DatabaseFactory.Initialize();
        var library = new LibraryRepository();
        var studio = new StudioRepository();
        var folder = library.AddFolder(run.Root);

        ImageItem Item(string name, int? width = null) => new()
        {
            Path = Path.Combine(run.Root, name), FileName = name, Extension = ".jpg",
            FolderId = folder.Id, SizeBytes = 42, Width = width, Height = 120,
            ModifiedAt = 123, IndexedAt = 124
        };

        var original = Item("保留.jpg", 160);
        var id = library.ImportImage(original).Id;
        library.SetFavorite(original.Path, true);
        library.SetImageInfo(original.Path, "display", "note");
        library.HideImage(original.Path);
        var category = library.AddCategory("category");
        library.AddImageToCategory(id, category.Id);
        studio.SetTags(original.Path, ["tag"]);

        var changed = Item(original.FileName);
        var added = Item("new.jpg", 160);
        var results = library.ImportImages([original, changed, added, added], CancellationToken.None);
        Check(results.Length == 4 && results[0] == (id, false, false) && results[1] == (id, false, true)
            && results[2].Inserted && !results[2].Updated && results[2].Id != id
            && results[3] == (results[2].Id, false, false), "conflict classification and ID order");
        var saved = library.GetImagesByCategory(category.Id, includeHidden: true).Single();
        Check(saved.Id == id && saved.Width is null && saved.Height == 120 && saved.Favorite == 1
            && saved.Note == "note" && saved.DisplayName == "display"
            && library.GetImagesByCategory(category.Id).Count == 0
            && studio.GetTags(original.Path).SequenceEqual(["tag"]), "preserved metadata and visibility");

        var broken = Item("invalid.jpg");
        broken.FolderId = -1;
        var retry = Item("retry.jpg");
        try
        {
            library.ImportImages([retry, broken], CancellationToken.None);
            throw new InvalidOperationException("Foreign key failure was accepted.");
        }
        catch (SqliteException ex) when (ex.SqliteErrorCode == 19) { }
        Check(library.ImportImage(retry).Inserted, "constraint rollback and individual retry");

        using var stop = new CancellationTokenSource();
        var cancelled = Item("cancelled.jpg");
        try
        {
            library.ImportImages(new CancelOnSecondRead([cancelled, original], stop), stop.Token);
            throw new InvalidOperationException("Cancellation did not roll back the active transaction.");
        }
        catch (OperationCanceledException) when (stop.IsCancellationRequested) { }
        Check(library.ImportImage(cancelled).Inserted && library.ImportImage(changed) == (id, false, false)
            && library.GetImagesByFolder(folder.Id).Count == 4, "cancelled insert and update rolled back");
        CheckFinalBatch(run.Root, library, studio);
        CheckWriteFailures(run.Root);
        Console.WriteLine("FOLDER_IMPORT=PASS (classification, IDs, metadata, rollback, cancellation)");
        return 0;
    }

    private static void CheckFinalBatch(string root, LibraryRepository library, StudioRepository studio)
    {
        var bridge = new DesktopBridge(null!);
        var dir = Directory.CreateDirectory(Path.Combine(root, "png")).FullName;
        var pixel = Convert.FromBase64String(
            "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=");
        var paths = Enumerable.Range(0, LibraryRepository.MaxImportBatchSize)
            .Select(i => Path.Combine(dir, $"{i}.png")).ToList();
        foreach (var path in paths) File.WriteAllBytes(path, pixel);
        using var stop = new CancellationTokenSource();
        var folder = library.AddFolder(dir);
        // A slow decoder can trigger an early partial flush. Cancel only after the final commit.
        var ids = new CancelOnFirstId(stop, () => library.GetImagesByFolder(folder.Id).Count == paths.Count);
        var result = bridge.ImportFolder(dir, new("last", dir, 0), stop.Token, paths, "all", true, ids);
        ids.Tail.Stop();
        Check(result.Phase == "cancelled" && result.Added == paths.Count && result.Processed == paths.Count
            && result.Warnings == 0 && ids.Distinct().Count() == paths.Count, "cancel during last batch");
        for (var i = 0; i < ids.Count; i++)
        {
            Check(library.GetImageById(ids[i])?.Path == paths[i] && library.IsFavorite(paths[i])
                && studio.GetMetadata(paths[i]) != null, "committed order, favorite and PNG metadata");
        }
        Console.WriteLine($"FOLDER_IMPORT_CANCEL_TAIL_MS={ids.Tail.Elapsed.TotalMilliseconds:F2}");
    }

    private static void CheckWriteFailures(string root)
    {
        var bridge = new DesktopBridge(null!);
        var dir = Directory.CreateDirectory(Path.Combine(root, "mixed")).FullName;
        var paths = new[] { "first.wav", "broken.wav", "last.wav" }
            .Select(name => Path.Combine(dir, name)).ToList();
        foreach (var path in paths) File.WriteAllBytes(path, [1]);
        using var connection = DatabaseFactory.Open();
        using var command = connection.CreateCommand();
        command.CommandText = """
            CREATE TRIGGER reject_test_row BEFORE INSERT ON images
            WHEN NEW.file_name='broken.wav' BEGIN SELECT RAISE(ABORT,'invalid row'); END;
            """;
        command.ExecuteNonQuery();
        var ids = new List<long>();
        var result = bridge.ImportFolder(dir, new("mixed", dir, 0), default, paths, "all", false, ids);
        Check(result.Phase == "completed" && result.Added == 2 && result.Failed == 1 && ids.Count == 2,
            "isolate one rejected row");
        using var stop = new CancellationTokenSource();
        var cancelled = new CancelOnFirstId(stop);
        var retry = bridge.ImportFolder(dir, new("retry", dir, 0), stop.Token, paths, "all", false, cancelled);
        Check(retry.Phase == "cancelled" && retry.Existing == 1 && retry.Failed == 0 && cancelled.Count == 1,
            "cancel individual retry");
        command.CommandText = "DROP TRIGGER reject_test_row";
        command.ExecuteNonQuery();
        foreach (var code in new[] { 5, 6, 10, 13 })
            Check(!DesktopBridge.IsRowError(new SqliteException("storage fault", code)), "no retry for storage failure");
    }

    private sealed class CancelOnFirstId(CancellationTokenSource stop, Func<bool>? ready = null) : Collection<long>
    {
        public Stopwatch Tail { get; } = new();
        protected override void InsertItem(int index, long item)
        {
            base.InsertItem(index, item);
            if (stop.IsCancellationRequested || ready?.Invoke() == false) return;
            Tail.Start();
            stop.Cancel();
        }
    }

    // Cancel after the first INSERT, without relying on scheduler timing.
    private sealed class CancelOnSecondRead(ImageItem[] items, CancellationTokenSource stop) : IReadOnlyList<ImageItem>
    {
        public int Count => items.Length;
        public ImageItem this[int index]
        {
            get
            {
                if (index == 1) stop.Cancel();
                return items[index];
            }
        }
        public IEnumerator<ImageItem> GetEnumerator() => ((IEnumerable<ImageItem>)items).GetEnumerator();
        System.Collections.IEnumerator System.Collections.IEnumerable.GetEnumerator() => GetEnumerator();
    }

    private static void Check(bool success, string message)
    {
        if (!success) throw new InvalidOperationException("Folder import failed: " + message);
    }
}
