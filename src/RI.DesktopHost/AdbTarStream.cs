using System.Buffers;
using System.Formats.Tar;
using System.IO;
using System.Text;

namespace RI.DesktopHost;

internal static class AdbTarStream
{
    // Keep the shell command comfortably below process argument limits, including quoted Unicode paths.
    internal static IEnumerable<IReadOnlyList<PhoneFile>> Group(IEnumerable<PhoneFile> files)
    {
        var group = new List<PhoneFile>();
        var bytes = 0;
        foreach (var file in files)
        {
            var length = Encoding.UTF8.GetByteCount(file.RelativePath) + 4 + file.RelativePath.Count(ch => ch == '\'') * 3;
            if (group.Count > 0 && (bytes + length > 12_000 || group.Count >= 256))
            {
                yield return group;
                group = [];
                bytes = 0;
            }
            group.Add(file);
            bytes += length;
        }
        if (group.Count > 0) yield return group;
    }

    internal static IEnumerable<PhoneFile> Remaining(IEnumerable<PhoneFile> files, IReadOnlySet<string> committed)
        => files.Where(file => !committed.Contains(file.RelativePath));

    internal static async Task Read(Stream input, IReadOnlyList<PhoneFile> expected,
        Func<PhoneFile, Stream, Task> consume, Action activity, CancellationToken token)
    {
        var pending = expected.ToDictionary(file => file.RelativePath, StringComparer.Ordinal);
        await using var reader = new TarReader(input, leaveOpen: true);
        while (await reader.GetNextEntryAsync(copyData: false, token) is { } entry)
        {
            var name = entry.Name.StartsWith("./", StringComparison.Ordinal) ? entry.Name[2..] : entry.Name;
            if (entry.EntryType is not (TarEntryType.RegularFile or TarEntryType.V7RegularFile) ||
                !pending.Remove(name, out var file) || entry.Length != file.Size ||
                (file.ModifiedAt > 0 && entry.ModificationTime.ToUnixTimeSeconds() != file.ModifiedAt / 1000) ||
                entry.DataStream is not { } data)
                throw new InvalidDataException(global::IRSnap.InterfaceLanguage.Text("手机 tar 流与扫描清单不符。", "Phone archive differs from scan."));
            activity();
            await consume(file, data);
        }
        if (pending.Count > 0) throw new EndOfStreamException(global::IRSnap.InterfaceLanguage.Text("手机 tar 流未包含全部待导入文件。", "Files missing from phone archive."));
    }

    internal static async Task CopyEntry(Stream source, Stream destination, Action activity, CancellationToken token)
    {
        var buffer = ArrayPool<byte>.Shared.Rent(256 * 1024);
        try
        {
            int count;
            while ((count = await source.ReadAsync(buffer.AsMemory(), token)) > 0)
            {
                await destination.WriteAsync(buffer.AsMemory(0, count), token);
                activity();
            }
        }
        finally { ArrayPool<byte>.Shared.Return(buffer); }
    }
}
