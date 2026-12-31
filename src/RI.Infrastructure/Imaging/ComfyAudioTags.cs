using System.Buffers.Binary;
using System.IO;
using System.Text;

namespace RI.Infrastructure.Imaging;

/// <summary>Read candidate text at the current stream position. Interpretation belongs to the metadata parser.</summary>
public static class ComfyAudioTags
{
    private const int MaxValue = 2 * 1024 * 1024;
    private const int MaxFields = 4096;

    public static void Read(Stream input, string extension, Action<string, string> accept)
    {
        if (!input.CanRead || !input.CanSeek) return;
        int budget = 2 * MaxValue;
        switch (extension.ToLowerInvariant())
        {
            case ".flac": ReadFlac(input, accept, ref budget); break;
            case ".mp3": ReadId3(input, accept, ref budget); break;
            case ".ogg":
            case ".opus": ReadOgg(input, accept, ref budget); break;
        }
    }

    private static string? Key(string name) => name.Trim().TrimStart('\uFEFF').ToLowerInvariant() switch
    {
        "prompt" => "prompt",
        "workflow" => "workflow",
        "comment" => "comment",
        "description" => "description",
        "parameters" => "parameters",
        "comfyui" => "comfyui",
        _ => null
    };

    private static int SyncSafe(ReadOnlySpan<byte> b) =>
        ((b[0] | b[1] | b[2] | b[3]) & 128) != 0 ? -1 :
        b[0] << 21 | b[1] << 14 | b[2] << 7 | b[3];

    private static void ReadId3(Stream input, Action<string, string> accept, ref int budget)
    {
        Span<byte> h = stackalloc byte[10];
        if (input.Length - input.Position < 10) return;
        input.ReadExactly(h);
        if (!h.StartsWith("ID3"u8) || h[3] is < 2 or > 4) return;
        int version = h[3], flags = h[5], size = SyncSafe(h[6..]);
        // In older globally unsynchronized tags raw offsets cannot safely skip artwork.
        if (size <= 0 || size > input.Length - input.Position ||
            version < 4 && (flags & 128) != 0 || version == 2 && (flags & 64) != 0) return;
        long end = input.Position + size;
        if ((flags & 64) != 0)
        {
            if (size < 4) return;
            input.ReadExactly(h[..4]);
            long ext = version == 3 ? BinaryPrimitives.ReadUInt32BigEndian(h) + 4L : SyncSafe(h);
            if (ext < 4 || ext > size) return;
            input.Position += ext - 4;
        }

        int header = version == 2 ? 6 : 10;
        for (int i = 0; i < MaxFields && end - input.Position >= header && budget > 0; i++)
        {
            input.ReadExactly(h[..header]);
            if (h[0] == 0) break;
            var id = h[..(version == 2 ? 3 : 4)];
            int n = version switch
            {
                2 => h[3] << 16 | h[4] << 8 | h[5],
                3 => BinaryPrimitives.ReadInt32BigEndian(h[4..]),
                _ => SyncSafe(h[4..])
            };
            if (n <= 0 || n > end - input.Position) break;
            bool comment = id.SequenceEqual("COMM"u8) || id.SequenceEqual("COM"u8);
            bool custom = id.SequenceEqual("TXXX"u8) || id.SequenceEqual("TXX"u8);
            int format = version == 2 ? 0 : h[9];
            if ((!comment && !custom) || n > MaxValue || n > budget ||
                (format & (version == 4 ? 0x0c : 0xc0)) != 0)
            {
                input.Position += n;
                continue;
            }
            budget -= n;
            Span<byte> data = new byte[n];
            input.ReadExactly(data);
            if (version == 4 && ((flags & 128) != 0 || (format & 2) != 0))
            {
                int written = 0;
                for (int j = 0; j < n; j++)
                {
                    byte b = data[j];
                    data[written++] = b;
                    if (b == 255 && j + 1 < n && data[j + 1] == 0) j++;
                }
                data = data[..written];
            }
            int prefix = (format & (version == 4 ? 64 : 32)) != 0 ? 1 : 0;
            if (version == 4 && (format & 1) != 0) prefix += 4;
            if (data.Length > prefix) Id3Text(data[prefix..], comment, accept);
        }
    }

    private static void Id3Text(ReadOnlySpan<byte> frame, bool comment, Action<string, string> accept)
    {
        int start = comment ? 4 : 1; // COMM carries a three-byte language code.
        if (frame.Length <= start || frame[0] > 3) return;
        var text = frame[start..];
        var encoding = frame[0] switch
        {
            0 => Encoding.Latin1,
            1 when !(text.Length >= 2 && text[0] == 254 && text[1] == 255) => Encoding.Unicode,
            1 or 2 => Encoding.BigEndianUnicode,
            _ => Encoding.UTF8
        };
        var value = encoding.GetString(text);
        int separator = value.IndexOf('\0');
        if (separator < 0) return;
        var key = separator > 64 ? null : Key(value[..separator]);
        if (key is null && !comment) return;
        var body = value[(separator + 1)..].TrimStart('\uFEFF').TrimEnd('\0');
        if (!string.IsNullOrWhiteSpace(body)) accept(key ?? "comment", body);
    }

    private static void ReadFlac(Stream input, Action<string, string> accept, ref int budget)
    {
        Span<byte> h = stackalloc byte[4];
        if (input.Length - input.Position < 4) return;
        input.ReadExactly(h);
        if (!h.SequenceEqual("fLaC"u8)) return;
        for (int i = 0; i < 256 && input.Length - input.Position >= 4; i++)
        {
            input.ReadExactly(h);
            int size = h[1] << 16 | h[2] << 8 | h[3];
            if (size > input.Length - input.Position) return;
            if ((h[0] & 127) == 4)
            {
                ReadComments(input, size, null, accept, ref budget);
                return;
            }
            if ((h[0] & 128) != 0) return;
            input.Position += size;
        }
    }

    // The identification packet precedes the comment packet. Lacing bounds
    // each page, including any audio packets that may share the last page.
    private static void ReadOgg(Stream input, Action<string, string> accept, ref int budget)
    {
        int pages = 0;
        uint serial = 0, sequence = 0;
        bool continued = false, opus = false;
        int ReadPage()
        {
            if (pages >= 128 || input.Length - input.Position < 27) return 0;
            Span<byte> h = stackalloc byte[27];
            input.ReadExactly(h);
            if (!h.StartsWith("OggS"u8) || h[4] != 0 || h[26] == 0 || h[26] > input.Length - input.Position) return 0;
            uint id = BinaryPrimitives.ReadUInt32LittleEndian(h[14..]);
            uint seq = BinaryPrimitives.ReadUInt32LittleEndian(h[18..]);
            if (pages == 0)
            {
                if ((h[5] & 3) != 2) return 0;
                serial = id;
            }
            else if (id != serial || seq != sequence || ((h[5] & 1) != 0) != continued) return 0;
            sequence = unchecked(seq + 1);
            Span<byte> lace = stackalloc byte[h[26]];
            input.ReadExactly(lace);
            int offset = 0;
            if (pages++ == 0)
            {
                int headSize = 0;
                do { headSize += lace[offset++]; } while (offset < lace.Length && lace[offset - 1] == 255);
                if (lace[offset - 1] == 255 || headSize < 8 || headSize > 512 || headSize > input.Length - input.Position) return 0;
                input.ReadExactly(h[..8]);
                opus = h[..8].SequenceEqual("OpusHead"u8);
                if (!opus && !h.StartsWith("\u0001vorbis"u8)) return 0;
                input.Position += headSize - 8;
                if (offset == lace.Length) return ReadPage();
            }
            int count = 0;
            do { count += lace[offset++]; } while (offset < lace.Length && lace[offset - 1] == 255);
            continued = lace[offset - 1] == 255;
            return count <= input.Length - input.Position ? count : 0;
        }

        int first = ReadPage(), skip = opus ? 8 : 7;
        if (first < skip) return;
        Span<byte> prefix = stackalloc byte[skip];
        input.ReadExactly(prefix);
        if (!prefix.SequenceEqual(opus ? "OpusTags"u8 : "\u0003vorbis"u8)) return;
        ReadComments(input, first - skip, () => continued ? ReadPage() : 0, accept, ref budget);
    }

    // Parse FLAC and Ogg Vorbis comments without buffering pictures, unknown
    // values or vendor strings. Only selected text may allocate a value buffer.
    private static void ReadComments(Stream input, int available, Func<int>? next, Action<string, string> accept, ref int budget)
    {
        bool Take(int count, Span<byte> dest = default)
        {
            while (count > 0)
            {
                if (available == 0 && (available = next?.Invoke() ?? 0) == 0) return false;
                int n = Math.Min(available, count);
                if (dest.IsEmpty) input.Position += n;
                else { input.ReadExactly(dest[..n]); dest = dest[n..]; }
                count -= n;
                available -= n;
            }
            return true;
        }
        int Number()
        {
            Span<byte> b = stackalloc byte[4];
            return Take(4, b) ? BinaryPrimitives.ReadInt32LittleEndian(b) : -1;
        }
        int vendor = Number();
        if (vendor < 0 || !Take(vendor)) return;
        int count = Number();
        if (count < 0 || count > MaxFields) return;
        Span<byte> prefix = stackalloc byte[32];
        for (int i = 0; i < count && budget > 0; i++)
        {
            int length = Number();
            if (length < 0) return;
            int head = Math.Min(prefix.Length, length);
            if (!Take(head, prefix)) return;
            int eq = prefix[..head].IndexOf((byte)'=');
            string? key = eq > 0 ? Key(Encoding.ASCII.GetString(prefix[..eq])) : null;
            int size = length - eq - 1;
            if (key is null || size > MaxValue || size > budget)
            {
                if (!Take(length - head)) return;
                continue;
            }
            budget -= size;
            var value = new byte[size];
            prefix[(eq + 1)..head].CopyTo(value);
            if (!Take(length - head, value.AsSpan(head - eq - 1))) return;
            if (value.Length > 0) accept(key, Encoding.UTF8.GetString(value));
        }
    }
}
