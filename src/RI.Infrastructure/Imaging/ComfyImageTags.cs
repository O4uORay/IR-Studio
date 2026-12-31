using System.Buffers.Binary;
using System.IO;
using System.Text;

namespace RI.Infrastructure.Imaging;

// Classic TIFF IFD0 and its one EXIF child. Offsets are relative to the bounded
// EXIF payload, never to the containing file. Do not follow GPS or image links.
public static class ComfyImageTags
{
    public static void Read(Stream input, string extension, Action<string, string> accept)
    {
        if (!input.CanRead || !input.CanSeek) return;
        long start = input.Position;
        try
        {
            long end = input.Length;
            int budget = 4 * 1024 * 1024;
            input.Position = 0;
            switch (extension.ToLowerInvariant())
            {
                case ".tif": case ".tiff":
                    ReadExif(input, 0, end, accept, ref budget);
                    break;
                case ".webp":
                    Span<byte> head = stackalloc byte[12];
                    input.ReadExactly(head);
                    long limit = BinaryPrimitives.ReadUInt32LittleEndian(head[4..]) + 8L;
                    if (!head[..4].SequenceEqual("RIFF"u8) || !head[8..].SequenceEqual("WEBP"u8) || limit > end) return;
                    for (int count = 0; count < 512 && input.Position <= limit - 8; count++)
                    {
                        input.ReadExactly(head[..8]);
                        long size = BinaryPrimitives.ReadUInt32LittleEndian(head[4..]);
                        long next = input.Position + size + (size & 1);
                        if (next > limit) return;
                        if (head[..4].SequenceEqual("EXIF"u8))
                        {
                            ReadExif(input, input.Position, size, accept, ref budget);
                            return;
                        }
                        input.Position = next;
                    }
                    break;
                case ".jpg": case ".jpeg":
                    if (input.ReadByte() != 255 || input.ReadByte() != 216) return;
                    Span<byte> segment = stackalloc byte[2];
                    for (int count = 0; count < 256; count++)
                    {
                        if (input.ReadByte() != 255) return;
                        int marker = input.ReadByte();
                        for (int n = 0; n < 32 && marker == 255; n++) marker = input.ReadByte();
                        if (marker is <= 0 or 0xff or 0xda or 0xd9) return;
                        if (marker is 1 or >= 0xd0 and <= 0xd7) continue;
                        input.ReadExactly(segment);
                        int size = BinaryPrimitives.ReadUInt16BigEndian(segment) - 2;
                        if (size < 0 || size > end - input.Position) return;
                        long next = input.Position + size;
                        if (marker == 0xe1) ReadExif(input, input.Position, size, accept, ref budget);
                        input.Position = next;
                    }
                    break;
            }
        }
        catch (EndOfStreamException) { } // Truncated container or concurrently replaced file.
        finally { input.Position = start; }
    }

    private static void ReadExif(Stream input, long origin, long length, Action<string, string> accept, ref int budget)
    {
        if (length < 8) return;
        Span<byte> h = stackalloc byte[12];
        input.Position = origin;
        input.ReadExactly(h[..8]);
        if (h[..6].SequenceEqual("Exif\0\0"u8))
        {
            if (length < 14) return;
            origin += 6;
            length -= 6;
            input.Position = origin;
            input.ReadExactly(h[..8]);
        }
        bool le = h[..2].SequenceEqual("II"u8);
        if (!le && !h[..2].SequenceEqual("MM"u8)) return;
        ushort U16(ReadOnlySpan<byte> b) => le ? BinaryPrimitives.ReadUInt16LittleEndian(b) : BinaryPrimitives.ReadUInt16BigEndian(b);
        uint U32(ReadOnlySpan<byte> b) => le ? BinaryPrimitives.ReadUInt32LittleEndian(b) : BinaryPrimitives.ReadUInt32BigEndian(b);
        if (U16(h[2..]) != 42) return;
        long first = U32(h[4..]), offset = first;
        for (int level = 0; level < 2 && offset >= 8 && offset <= length - 2; level++)
        {
            input.Position = origin + offset;
            input.ReadExactly(h[..2]);
            int entries = U16(h);
            if (entries > 512 || 2 + entries * 12 > length - offset) return;
            long child = 0;
            for (int i = 0; i < entries; i++)
            {
                input.Position = origin + offset + 2 + i * 12;
                input.ReadExactly(h);
                int tag = U16(h), type = U16(h[2..]);
                uint count = U32(h[4..]);
                if (tag == 0x8769 && type == 4 && count == 1 && level == 0) child = U32(h[8..]);
                if (tag is not (0x010e or 0x010f or 0x0110 or 0x9286) ||
                    type is not (1 or 2 or 7) || count <= 4 || count > budget) continue;
                long value = U32(h[8..]);
                if (value < 8 || count > length - value) continue;
                budget -= (int)count;
                input.Position = origin + value;
                byte[] data = new byte[(int)count];
                input.ReadExactly(data);
                string text = Decode(data, le).Trim('\0', ' ', '\r', '\n', '\t', '\ufeff');
                foreach (var key in Keys)
                {
                    if (text.StartsWith(key + ":", StringComparison.OrdinalIgnoreCase))
                    {
                        string payload = text[(key.Length + 1)..].TrimStart();
                        if (payload.StartsWith('{') || payload.StartsWith('[')) accept(key, payload);
                        break;
                    }
                }
                if (text.StartsWith('{') && (text.Contains("\"class_type\"") || text.Contains("\"nodes\"") ||
                    text.Contains("\"workflow\"") || text.Contains("\"prompt\""))) accept("comment", text);
            }
            if (child == first) return;
            offset = child;
        }
    }

    private static readonly string[] Keys = ["prompt", "workflow"];

    private static string Decode(ReadOnlySpan<byte> b, bool le)
    {
        if (b.StartsWith("ASCII\0\0\0"u8)) b = b[8..];
        if (b.StartsWith("UNICODE\0"u8))
        {
            b = b[8..];
            if (b.StartsWith(new byte[]{0xfe,0xff})) le = false;
            if (b.StartsWith(new byte[]{0xff,0xfe})) le = true;
            return (le ? Encoding.Unicode : Encoding.BigEndianUnicode).GetString(b);
        }
        return Encoding.UTF8.GetString(b);
    }
}
