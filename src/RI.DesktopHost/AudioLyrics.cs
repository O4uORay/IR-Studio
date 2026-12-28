using System.Buffers.Binary;
using System.IO;
using System.Text;

namespace RI.DesktopHost;

internal static class AudioLyrics
{
    internal const int MaxTextLength = 256 * 1024;
    private const int MaxMetadataBytes = 8 * 1024 * 1024;
    private static readonly UTF8Encoding StrictUtf8 = new(encoderShouldEmitUTF8Identifier: false, throwOnInvalidBytes: true);

    internal static string? ReadSidecar(string assetPath)
    {
        try
        {
            var path = Path.ChangeExtension(assetPath, ".lrc");
            if (!File.Exists(path)) return null;
            using var stream = OpenShared(path);
            if (stream.Length > MaxMetadataBytes) return null;
            var bytes = new byte[(int)stream.Length];
            stream.ReadExactly(bytes);
            if (bytes.AsSpan().StartsWith(new byte[] { 0xFF, 0xFE })) return Clean(Encoding.Unicode.GetString(bytes, 2, bytes.Length - 2));
            if (bytes.AsSpan().StartsWith(new byte[] { 0xFE, 0xFF })) return Clean(Encoding.BigEndianUnicode.GetString(bytes, 2, bytes.Length - 2));
            if (bytes.AsSpan().StartsWith(new byte[] { 0xEF, 0xBB, 0xBF })) return Clean(Encoding.UTF8.GetString(bytes, 3, bytes.Length - 3));
            try { return Clean(StrictUtf8.GetString(bytes)); }
            catch (DecoderFallbackException)
            {
                return Clean(DecodeLegacyCodePage(bytes));
            }
        }
        catch (IOException) { return null; }
        catch (UnauthorizedAccessException) { return null; }
    }

    private static string? DecodeLegacyCodePage(byte[] bytes)
    {
        var gbk = TryDecodeStrict(bytes, 54936) ?? TryDecodeStrict(bytes, 936);
        var sjis = TryDecodeStrict(bytes, 932);
        if (gbk is null) return sjis ?? TryDecodeFallback(bytes, 54936);
        if (sjis is null) return gbk;

        // If Shift-JIS yields clear Japanese Kana characters while GBK does not, prefer Shift-JIS.
        var sjisKana = CountJapaneseKana(sjis);
        var gbkKana = CountJapaneseKana(gbk);
        if (sjisKana >= 4 && sjisKana > gbkKana * 2) return sjis;
        return gbk;
    }

    private static string? TryDecodeStrict(byte[] bytes, int codePage)
    {
        try
        {
            var raw = CodePagesEncodingProvider.Instance.GetEncoding(codePage);
            if (raw is null) return null;
            var strict = Encoding.GetEncoding(raw.CodePage, EncoderFallback.ExceptionFallback, DecoderFallback.ExceptionFallback);
            return strict.GetString(bytes);
        }
        catch (DecoderFallbackException) { return null; }
        catch (ArgumentException) { return null; }
    }

    private static string? TryDecodeFallback(byte[] bytes, int codePage)
    {
        var encoding = CodePagesEncodingProvider.Instance.GetEncoding(codePage);
        return encoding?.GetString(bytes);
    }

    private static int CountJapaneseKana(string text)
    {
        var count = 0;
        foreach (var ch in text)
        {
            if (ch is (>= '\u3040' and <= '\u309F') or (>= '\u30A0' and <= '\u30FF')) count++;
        }
        return count;
    }

    internal static string? ReadEmbedded(string assetPath)
    {
        var extension = Path.GetExtension(assetPath).ToLowerInvariant();
        try
        {
            if (extension is not (".mp3" or ".m4a" or ".flac")) return null;
            using var stream = OpenShared(assetPath);
            return Clean(extension switch
            {
                ".mp3" => ReadId3(stream),
                ".m4a" => ReadMp4(stream, stream.Length, 0),
                ".flac" => ReadFlac(stream),
                _ => null
            });
        }
        catch (IOException) { return null; }
        catch (UnauthorizedAccessException) { return null; }
    }

    internal static string? Clean(string? text)
    {
        if (string.IsNullOrWhiteSpace(text)) return null;
        var cleaned = text.TrimStart('\uFEFF').TrimEnd('\0').Replace("\r\n", "\n").Replace('\r', '\n');
        return string.IsNullOrWhiteSpace(cleaned) || cleaned.Length > MaxTextLength ? null : cleaned;
    }

    private static FileStream OpenShared(string path)
        => new(path, FileMode.Open, FileAccess.Read, FileShare.ReadWrite | FileShare.Delete);

    private static string? ReadId3(Stream stream)
    {
        Span<byte> header = stackalloc byte[10];
        if (stream.Length < header.Length) return null;
        stream.ReadExactly(header);
        if (!header[..3].SequenceEqual("ID3"u8)) return null;
        var version = header[3];
        if (version is < 2 or > 4) return null;
        var flags = header[5];
        var tagSize = SyncSafe(header[6..10]);
        if (tagSize < 0 || tagSize > MaxMetadataBytes || tagSize > stream.Length - stream.Position) return null;
        var bytes = new byte[tagSize];
        stream.ReadExactly(bytes);
        if (version < 4 && (flags & 0x80) != 0) bytes = UndoUnsync(bytes);
        if (version == 2 && (flags & 0x40) != 0) return null;

        var cursor = 0;
        if (version >= 3 && (flags & 0x40) != 0)
        {
            if (bytes.Length < 4) return null;
            var extendedSize = version == 3
                ? BinaryPrimitives.ReadUInt32BigEndian(bytes) + 4L
                : SyncSafe(bytes.AsSpan(0, 4));
            if (extendedSize < 4 || extendedSize > bytes.Length) return null;
            cursor = (int)extendedSize;
        }
        var headerSize = version == 2 ? 6 : 10;
        while (cursor <= bytes.Length - headerSize)
        {
            var frame = bytes.AsSpan(cursor, headerSize);
            if (frame[0] == 0) break;
            var isLyrics = version == 2 ? frame[..3].SequenceEqual("ULT"u8) : frame[..4].SequenceEqual("USLT"u8);
            long frameSize = version switch
            {
                2 => ReadUInt24(frame[3..6]),
                3 => BinaryPrimitives.ReadUInt32BigEndian(frame[4..8]),
                _ => SyncSafe(frame[4..8])
            };
            cursor += headerSize;
            if (frameSize <= 0 || frameSize > bytes.Length - cursor) break;
            if (isLyrics)
            {
                var value = ReadId3Lyrics(bytes.AsSpan(cursor, (int)frameSize), version, flags, version == 2 ? (byte)0 : frame[9]);
                if (!string.IsNullOrWhiteSpace(value)) return value;
            }
            cursor += (int)frameSize;
        }
        return null;
    }

    private static string? ReadId3Lyrics(ReadOnlySpan<byte> data, int version, byte tagFlags, byte frameFlags)
    {
        if (version == 3)
        {
            if ((frameFlags & 0xC0) != 0) return null;
            if ((frameFlags & 0x20) != 0) data = data[1..];
        }
        if (version == 4)
        {
            if ((frameFlags & 0x0C) != 0) return null;
            if ((frameFlags & 0x02) != 0 || (tagFlags & 0x80) != 0) data = UndoUnsync(data);
            var prefix = ((frameFlags & 0x40) == 0 ? 0 : 1) + ((frameFlags & 0x01) == 0 ? 0 : 4);
            if (data.Length < prefix) return null;
            data = data[prefix..];
        }
        if (data.Length < 5) return null;
        var encodingFlag = data[0];
        if (encodingFlag > 3) return null;
        var text = data[4..]; // Skip text encoding and the three-character language.
        var unicode = encodingFlag is 1 or 2;
        var unitSize = unicode ? 2 : 1;
        var offset = 0;
        for (; offset <= text.Length - unitSize; offset += unitSize)
        {
            if (text[offset] == 0 && (!unicode || text[offset + 1] == 0)) break;
        }
        if (offset > text.Length - unitSize) return null;
        var lyrics = text[(offset + unitSize)..];
        var encoding = encodingFlag switch
        {
            0 => Encoding.Latin1,
            1 => lyrics.StartsWith(new byte[] { 0xFE, 0xFF })
                || (lyrics.Length < 2 || !lyrics[..2].SequenceEqual(new byte[] { 0xFF, 0xFE }))
                && text.StartsWith(new byte[] { 0xFE, 0xFF })
                ? Encoding.BigEndianUnicode : Encoding.Unicode,
            2 => Encoding.BigEndianUnicode,
            _ => Encoding.UTF8
        };
        return encoding.GetString(lyrics);
    }

    private static byte[] UndoUnsync(ReadOnlySpan<byte> source)
    {
        var result = new byte[source.Length];
        int written = 0;
        for (var i = 0; i < source.Length; i++)
        {
            var value = source[i];
            result[written++] = value;
            if (value == 0xFF && i + 1 < source.Length && source[i + 1] == 0) i++;
        }
        return result.AsSpan(0, written).ToArray();
    }

    private static int SyncSafe(ReadOnlySpan<byte> size)
    {
        if (((size[0] | size[1] | size[2] | size[3]) & 0x80) != 0) return -1;
        return size[0] << 21 | size[1] << 14 | size[2] << 7 | size[3];
    }

    private static int ReadUInt24(ReadOnlySpan<byte> bytes) => bytes[0] << 16 | bytes[1] << 8 | bytes[2];

    private static string? ReadMp4(Stream stream, long limit, int depth)
    {
        if (depth >= 8) return null;
        Span<byte> header = stackalloc byte[8];
        Span<byte> tagHeader = stackalloc byte[8];
        for (var count = 0; count < 20000 && stream.Position <= limit - 8; count++)
        {
            var atomStart = stream.Position;
            stream.ReadExactly(header);
            long atomSize = BinaryPrimitives.ReadUInt32BigEndian(header);
            var type = BinaryPrimitives.ReadUInt32BigEndian(header[4..]);
            var headerSize = 8;
            if (atomSize == 1)
            {
                if (stream.Position > limit - 8) return null;
                stream.ReadExactly(header);
                atomSize = BinaryPrimitives.ReadInt64BigEndian(header);
                headerSize = 16;
            }
            else if (atomSize == 0) atomSize = limit - atomStart;
            if (atomSize < headerSize || atomSize > limit - atomStart) return null;

            var atomEnd = atomStart + atomSize;
            if (type == 0xA96C7972) // ©lyr
            {
                while (stream.Position <= atomEnd - 16)
                {
                    var childStart = stream.Position;
                    stream.ReadExactly(header);
                    var childSize = BinaryPrimitives.ReadUInt32BigEndian(header);
                    var childType = BinaryPrimitives.ReadUInt32BigEndian(header[4..]);
                    if (childSize < 8 || childSize > atomEnd - childStart) break;
                    if (childType == 0x64617461 && childSize >= 16 && childSize - 16 <= MaxMetadataBytes) // data
                    {
                        stream.ReadExactly(tagHeader);
                        var value = new byte[(int)childSize - 16];
                        stream.ReadExactly(value);
                        var encoding = BinaryPrimitives.ReadUInt32BigEndian(tagHeader) == 2
                            ? Encoding.BigEndianUnicode : Encoding.UTF8;
                        var text = Clean(encoding.GetString(value));
                        if (text is not null) return text;
                    }
                    stream.Position = childStart + childSize;
                }
            }
            else if (type is 0x6D6F6F76 or 0x75647461 or 0x6D657461 or 0x696C7374) // moov, udta, meta, ilst
            {
                if (type == 0x6D657461) stream.Position += 4; // meta is a full box with version and flags.
                if (stream.Position < atomEnd && ReadMp4(stream, atomEnd, depth + 1) is { } text) return text;
            }
            stream.Position = atomEnd;
        }
        return null;
    }

    private static string? ReadFlac(Stream stream)
    {
        Span<byte> header = stackalloc byte[4];
        stream.ReadExactly(header);
        if (!header.SequenceEqual("fLaC"u8)) return null;
        while (stream.Position <= stream.Length - 4)
        {
            stream.ReadExactly(header);
            var descriptor = header[0];
            var length = ReadUInt24(header[1..]);
            if (length > stream.Length - stream.Position) return null;
            if ((descriptor & 0x7F) == 4 && length <= MaxMetadataBytes)
            {
                var bytes = new byte[length];
                stream.ReadExactly(bytes);
                if (ReadVorbisComments(bytes) is { } lyrics) return lyrics;
            }
            else stream.Position += length;
            if ((descriptor & 0x80) != 0) break;
        }
        return null;
    }

    private static string? ReadVorbisComments(ReadOnlySpan<byte> comments)
    {
        if (!TryReadVorbisField(ref comments, out _) || comments.Length < 4) return null;
        var count = BinaryPrimitives.ReadUInt32LittleEndian(comments);
        comments = comments[4..];
        for (uint i = 0; i < count && TryReadVorbisField(ref comments, out var field); i++)
        {
            var eq = field.IndexOf((byte)'=');
            if (eq <= 0 || eq >= field.Length - 1) continue;
            var key = Encoding.ASCII.GetString(field[..eq]);
            if ((key.Equals("LYRICS", StringComparison.OrdinalIgnoreCase)
                 || key.Equals("UNSYNCEDLYRICS", StringComparison.OrdinalIgnoreCase))
                && Clean(Encoding.UTF8.GetString(field[(eq + 1)..])) is { } text) return text;
        }
        return null;
    }

    private static bool TryReadVorbisField(ref ReadOnlySpan<byte> record, out ReadOnlySpan<byte> field)
    {
        field = default;
        if (record.Length < 4) return false;
        var length = BinaryPrimitives.ReadUInt32LittleEndian(record);
        if (length > record.Length - 4) return false;
        field = record.Slice(4, (int)length);
        record = record[(4 + (int)length)..];
        return true;
    }
}
