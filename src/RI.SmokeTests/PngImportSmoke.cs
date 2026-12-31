using System.Buffers.Binary;
using System.IO.Compression;
using System.Text;
using RI.DesktopHost;
using RI.Infrastructure.Data;
using RI.Infrastructure.Imaging;

internal static class PngImportSmoke
{
    private static readonly byte[] Pixel = Convert.FromBase64String(
        "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=");

    public static void Run()
    {
        using var run = TestRunDirectory.Create("png-import");
        run.UseAsDatabaseDirectory();
        DatabaseFactory.Initialize();
        VerifyReader(Path.Combine(run.Root, "reader.png"));
        ComfyMediaSmoke.VerifyTaggedFiles(run.Root);
        VerifyImport(Directory.CreateDirectory(Path.Combine(run.Root, "images")).FullName);
    }

    private static void VerifyReader(string path)
    {
        var parser = new ComfyMetadataParser();
        const string workflow = """{"nodes":[{"title":"书架"}],"links":[]}""";
        const string tags = "ink\nSteps: 18, Seed: 66";
        var text = Chunk("tEXt", Encoding.Latin1.GetBytes("parameters\0" + tags));
        var compressed = Chunk("zTXt", [.. "parameters\0\0"u8, .. Compress(tags)]);
        var international = Chunk("iTXt", [.. "workflow\0\u0001\0\0\0"u8, .. Compress(workflow)]);
        File.WriteAllBytes(path, [.. Pixel[..^12], .. compressed, .. international, .. Pixel[^12..]]);
        var parsed = parser.Parse(path);
        Check(parsed.Seed == "66" && parsed.WorkflowJson == workflow, "compressed text after IDAT");

        // A synthetic skip-only stream exercises the chunk reader, not pixel decoding.
        const int size = 8 * 1024 * 1024;
        using (var stream = File.Create(path))
        {
            stream.Write(Pixel.AsSpan(0, 33));
            stream.Write([0, 128, 0, 0]);
            stream.Write("IDAT"u8);
            stream.Seek(size + 4L, SeekOrigin.Current);
            stream.Write(text);
            stream.Write(Pixel.AsSpan(Pixel.Length - 12));
        }
        var start = GC.GetAllocatedBytesForCurrentThread();
        var large = parser.Parse(path);
        long bytes = GC.GetAllocatedBytesForCurrentThread() - start;
        Console.WriteLine($"PNG_IDAT_SKIP_BYTES={size} MANAGED_BYTES={bytes}");
        Check(large.Seed == "66" && bytes < size / 2, "skip large binary chunk without allocating its payload");

        foreach (var broken in new byte[][] {
            Pixel[..^1], Pixel[..^12], Pixel[..^14], Pixel[..^20],
            [.. Pixel[..33], 0x7f, 0xff, 0xff, 0xff, .. "IDAT"u8],
            [.. Pixel[..33], 0xff, 0xff, 0xff, 0xff, .. "tEXt"u8],
            [.. Pixel[..^12], .. text[..^2]],
            [.. Pixel[..^12], .. Chunk("IEND", [1])]
        })
        {
            File.WriteAllBytes(path, broken);
            Check(parser.Parse(path).ParseStatus == "failed", "truncated/invalid PNG must not become a cache hit");
        }
    }

    private static void VerifyImport(string dir)
    {
        var path = Path.Combine(dir, "work.png");
        var bridge = new DesktopBridge(null!);
        var studio = new StudioRepository();
        var library = new LibraryRepository();
        void WriteSeed(int seed)
        {
            var data = Chunk("tEXt", Encoding.Latin1.GetBytes($"parameters\0ink\nSteps: 18, Seed: {seed}"));
            File.WriteAllBytes(path, [.. Pixel[..^12], .. data, .. Pixel[^12..]]);
        }
        void Sql(string sql)
        {
            using var db = DatabaseFactory.Open();
            using var cmd = db.CreateCommand();
            cmd.CommandText = sql;
            cmd.ExecuteNonQuery();
        }
        long Import(bool existing)
        {
            var ids = new List<long>();
            var result = bridge.ImportFolder(dir, new("png", dir, 0), CancellationToken.None, [path], "all", false, ids);
            Check(result.Phase == "completed" && result.Failed == 0 && result.Warnings == 0 &&
                result.Existing == (existing ? 1 : 0) && ids.Count == 1, "import classification");
            return ids.Single();
        }
        WriteSeed(42);
        var id = Import(false);
        Check(studio.GetMetadata(path)?.Seed == "42", "initial parameters");
        Sql("UPDATE image_metadata SET parsed_at=1;");
        Check(Import(true) == id && studio.GetMetadata(path)?.ParsedAt == 1, "unchanged PNG retains previous metadata row");
        var stamp = File.GetLastWriteTimeUtc(path);
        WriteSeed(43); // same length, different modification time
        File.SetLastWriteTimeUtc(path, stamp.AddSeconds(4));
        Check(Import(false) == id && studio.GetMetadata(path)?.Seed == "43", "modified content reindexed");

        // Simulate interruption after the image row committed, before the metadata upsert.
        var item = library.GetImageById(id)!;
        var previousStamp = File.GetLastWriteTimeUtc(path);
        WriteSeed(12345); // changed length, same timestamp
        File.SetLastWriteTimeUtc(path, previousStamp);
        item.SizeBytes = new FileInfo(path).Length;
        Check(library.ImportImage(item).Updated, "simulated image-only commit");
        Check(Import(true) == id && studio.GetMetadata(path)?.Seed == "12345", "stale revision repaired");
        foreach (var statement in new[] {
            "UPDATE image_metadata SET parsed_at=1, source_mtime=NULL, source_size=NULL;",
            "UPDATE image_metadata SET parsed_at=1, parse_status='failed';",
            "UPDATE image_metadata SET parsed_at=1, parse_error='retry';",
            "UPDATE image_metadata SET parsed_at=1, image_id=0;",
            "DELETE FROM image_metadata;"
        })
        {
            Sql(statement);
            Check(Import(true) == id && studio.GetMetadata(path) is { ParsedAt: > 1, Seed:"12345", ParseStatus:"success" },
                "missing, legacy or invalid metadata repaired");
        }
        File.WriteAllBytes(path, Pixel);
        Import(false);
        Sql("UPDATE image_metadata SET parsed_at=1;");
        Check(Import(true) == id && studio.GetMetadata(path) is { ParsedAt:1, ParseStatus:"no_metadata", Seed:null },
            "clean PNG clears stale fields and is reusable");
        Console.WriteLine("PNG_IMPORT_QA=PASS");
    }

    private static byte[] Compress(string text)
    {
        using var bytes = new MemoryStream();
        using (var z = new ZLibStream(bytes, CompressionLevel.Fastest, true)) z.Write(Encoding.UTF8.GetBytes(text));
        return bytes.ToArray();
    }

    private static byte[] Chunk(string name, byte[] data)
    {
        byte[] chunk = new byte[data.Length + 12];
        BinaryPrimitives.WriteInt32BigEndian(chunk, data.Length);
        Encoding.ASCII.GetBytes(name).CopyTo(chunk, 4);
        data.CopyTo(chunk, 8);
        uint crc = uint.MaxValue;
        foreach (var b in chunk.AsSpan(4, 4 + data.Length))
        {
            crc ^= b;
            for (var i = 0; i < 8; i++) crc = (crc >> 1) ^ ((crc & 1) == 1 ? 0xedb88320u : 0u);
        }
        BinaryPrimitives.WriteUInt32BigEndian(chunk.AsSpan(chunk.Length - 4), ~crc);
        return chunk;
    }

    private static void Check(bool ok, string message)
    {
        if (!ok) throw new InvalidOperationException("PNG import: " + message);
    }
}
