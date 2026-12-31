using System.Buffers.Binary;
using System.Collections.Concurrent;
using System.IO;
using System.Text;
using System.Text.RegularExpressions;

namespace RI.DesktopHost;

internal sealed record AudioTrackMetadata(
    string? Title,
    string? Artist,
    string? Album,
    double? DurationSec, bool HasArtwork = false)
{
    internal AudioCoverRegion? Artwork { get; init; }
}

internal sealed record AudioCoverRegion(long Offset, int Length, bool Front, bool Unsync=false, int Skip=0, int Take=0);

/// <summary>
/// Lightweight, zero-dependency binary audio header tag reader (ID3v2, FLAC Vorbis, MP4/M4A ilst, WAV)
/// with bounded in-memory caching keyed by path + size + mtime.
/// </summary>
internal static partial class AudioMetadataReader
{
    private const int MaxTagBytes = 8 * 1024 * 1024;
    private const int MaxCacheEntries = 4096;
    private static readonly object[] ReadGates = Enumerable.Range(0,32).Select(_=>new object()).ToArray();
    private static readonly ConcurrentDictionary<string, AudioTrackMetadata> Cache = new(StringComparer.OrdinalIgnoreCase);

    internal static AudioTrackMetadata? TryGetCached(string path, long sizeBytes, long modifiedTicks)
    {
        var key = BuildCacheKey(path, sizeBytes, modifiedTicks);
        return Cache.TryGetValue(key, out var cached) ? cached : null;
    }

    internal static AudioTrackMetadata Read(string path)
    {
        try
        {
            var info = new FileInfo(path);
            if (!info.Exists) return new AudioTrackMetadata(null, null, null, null);
            var key = BuildCacheKey(info.FullName, info.Length, info.LastWriteTimeUtc.Ticks);
            if (Cache.TryGetValue(key, out var hit)) return hit;

            // The stats request and its visible cover can arrive in either order.
            lock (ReadGates[StringComparer.OrdinalIgnoreCase.GetHashCode(key) & (ReadGates.Length-1)])
            {
                if (Cache.TryGetValue(key, out hit)) return hit;
                using var stream = new FileStream(info.FullName, FileMode.Open, FileAccess.Read, FileShare.ReadWrite | FileShare.Delete);
                var parsed = info.Extension.ToLowerInvariant() switch
                {
                    ".mp3" => ReadMp3(stream),
                    ".flac" => ReadFlac(stream),
                    ".m4a" => ReadMp4(stream),
                    ".wav" => ReadWav(stream),
                    _ => new AudioTrackMetadata(null, null, null, null)
                };
                if (Cache.Count >= MaxCacheEntries) Cache.Clear();
                Cache[key] = parsed;
                return parsed;
            }
        }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException or NotSupportedException)
        {
            return new AudioTrackMetadata(null, null, null, null);
        }
    }

    internal static AudioTrackMetadata WithFilenameFallback(string path, AudioTrackMetadata? metadata)
    {
        if (metadata?.Title is not null && metadata.Artist is not null) return metadata;

        var stem = Path.GetFileNameWithoutExtension(path).Trim();
        var withoutNumber = TrackNumberPrefix().Replace(stem, "").Trim();
        var fallbackTitle = withoutNumber.Length > 0 ? withoutNumber : stem;
        string? fallbackArtist = null;
        var parts = ArtistTitle().Match(fallbackTitle);
        if (!parts.Success) parts = BracketTitle().Match(fallbackTitle);
        if (parts.Success)
        {
            fallbackArtist = parts.Groups[1].Value.Trim();
            fallbackTitle = parts.Groups[2].Value.Trim();
        }
        return new(
            metadata?.Title ?? CleanTag(fallbackTitle),
            metadata?.Artist ?? CleanTag(fallbackArtist),
            metadata?.Album,
            metadata?.DurationSec, metadata?.HasArtwork ?? false) { Artwork=metadata?.Artwork };
    }

    [GeneratedRegex(@"^\d{1,3}\s*[.)、]\s*", RegexOptions.CultureInvariant)]
    private static partial Regex TrackNumberPrefix();

    [GeneratedRegex(@"^(.+?)\s+[-–—]\s+(.+)$", RegexOptions.CultureInvariant)]
    private static partial Regex ArtistTitle();

    [GeneratedRegex(@"^【([^】]+)】(.+)$", RegexOptions.CultureInvariant)]
    private static partial Regex BracketTitle();

    private static string BuildCacheKey(string path, long size, long ticks) => $"{path}|{size}|{ticks}";

    private static string? CleanTag(string? raw)
    {
        if (string.IsNullOrWhiteSpace(raw)) return null;
        var s = raw.TrimStart('\uFEFF').Replace("\0", "").Trim();
        if (s.Length > 256) s = s[..256].Trim();
        return string.IsNullOrWhiteSpace(s) ? null : s;
    }

    private static AudioTrackMetadata ReadMp3(Stream stream)
    {
        Span<byte> header = stackalloc byte[10];
        if (stream.Length < 10) return new(null, null, null, null);
        stream.ReadExactly(header);
        AudioTrackMetadata tags = new(null, null, null, null);
        long start = 0;
        if (header.StartsWith("ID3"u8))
        {
            int size = SyncSafe(header[6..]);
            if (size < 0 || header[3] is < 2 or > 4) return tags;
            tags = ReadId3(stream, header);
            if (tags.DurationSec is > 0) return tags;
            start = 10L + size + (header[3] == 4 && (header[5] & 0x10) != 0 ? 10 : 0);
        }
        return tags with { DurationSec = ReadMp3Duration(stream, start) };
    }

    private readonly record struct Mp3Frame(int Rate, int Kbps, int Samples, int Size, int XingOffset);

    private static Mp3Frame ParseFrame(ReadOnlySpan<byte> bytes)
    {
        if (bytes.Length < 4 || bytes[0] != 255 || (bytes[1] & 0xe6) != 0xe2) return default; // Layer III
        int version = (bytes[1] >> 3) & 3;
        int rateIndex = (bytes[2] >> 2) & 3;
        int bitIndex = bytes[2] >> 4;
        if (version == 1 || rateIndex == 3 || bitIndex is 0 or 15) return default;
        ReadOnlySpan<int> rates = [44100, 48000, 32000];
        ReadOnlySpan<int> mpeg1 = [0,32,40,48,56,64,80,96,112,128,160,192,224,256,320];
        ReadOnlySpan<int> mpeg2 = [0,8,16,24,32,40,48,56,64,80,96,112,128,144,160];
        int rate = rates[rateIndex] / (version == 3 ? 1 : version == 2 ? 2 : 4);
        int kbps = version == 3 ? mpeg1[bitIndex] : mpeg2[bitIndex];
        int samples = version == 3 ? 1152 : 576;
        bool mono = (bytes[3] >> 6) == 3;
        int side = version == 3 ? (mono ? 17 : 32) : (mono ? 9 : 17);
        return new(rate, kbps, samples, samples * kbps * 125 / rate + ((bytes[2] >> 1) & 1), 4 + side);
    }

    // Inspect a bounded prefix and at most three tiny probes. No decode, shell tools or whole-track scan.
    private static double? ReadMp3Duration(Stream stream, long start)
    {
        long bytes = stream.Length - start;
        if (bytes < 8) return null;
        Span<byte> buffer = stackalloc byte[8192];
        var data = buffer[..(int)Math.Min(bytes, buffer.Length)];
        stream.Position = start;
        stream.ReadExactly(data);
        var first = ParseFrame(data);
        if (first.Size == 0 || first.Size + 4 > data.Length || ParseFrame(data[first.Size..]).Rate != first.Rate) return null;
        var frame = data[..first.Size];
        // Some CRC-protected streams place the marker after two additional CRC bytes.
        var xing = frame[first.XingOffset..];
        if ((frame[1] & 1) == 0 && (xing[2..].StartsWith("Xing"u8) || xing[2..].StartsWith("Info"u8))) xing = xing[2..];
        long frames;
        long declaredBytes = 0;
        int trim = 0;
        if (xing.StartsWith("Xing"u8) || xing.StartsWith("Info"u8))
        {
            if (xing.Length < 12) return null;
            uint flags = BinaryPrimitives.ReadUInt32BigEndian(xing[4..]);
            if ((flags & 1) == 0 || flags > 15) return null;
            frames = BinaryPrimitives.ReadUInt32BigEndian(xing[8..]);
            int len = 12 + ((flags & 2) != 0 ? 4 : 0) + ((flags & 4) != 0 ? 100 : 0) + ((flags & 8) != 0 ? 4 : 0);
            if (xing.Length < len) return null;
            if ((flags & 2) != 0) declaredBytes = BinaryPrimitives.ReadUInt32BigEndian(xing[12..]);
            var encoder = xing[len..];
            if (encoder.Length >= 24 && (encoder.StartsWith("LAME"u8) || encoder.StartsWith("Lavc"u8)))
                trim = (encoder[21] << 4) + (encoder[22] >> 4) + ((encoder[22] & 15) << 8) + encoder[23];
        }
        else if (frame.Length >= 54 && frame[36..].StartsWith("VBRI"u8))
        {
            if (BinaryPrimitives.ReadUInt16BigEndian(frame[40..]) != 1) return null;
            declaredBytes = BinaryPrimitives.ReadUInt32BigEndian(frame[46..]);
            frames = BinaryPrimitives.ReadUInt32BigEndian(frame[50..]);
        }
        else
        {
            // No frame index. Require a stable rate, valid frame alignment and matching file length.
            for (int i = 0, offset = 0; i < 4; i++)
            {
                if (offset + 4 > data.Length) return null;
                var next = ParseFrame(data[offset..]);
                if (next.Rate != first.Rate || next.Kbps != first.Kbps) return null;
                offset += next.Size;
            }
            Span<byte> probe = stackalloc byte[6];
            if (bytes >= 128)
            {
                stream.Position = stream.Length - 128;
                stream.ReadExactly(probe);
                if (probe.StartsWith("TAG"u8)) bytes -= 128;
            }
            double nominalSize = first.Samples * first.Kbps * 125d / first.Rate;
            frames = (long)Math.Round(bytes / nominalSize);
            if (frames < 4 || Math.Abs(bytes - frames * nominalSize) > 1) return null;
            foreach (long index in (ReadOnlySpan<long>)[frames / 2, frames - 1])
            {
                stream.Position = start + (long)Math.Round(index * nominalSize) - 1;
                stream.ReadExactly(probe);
                bool aligned = false;
                for (int i = 0; i <= 2; i++)
                {
                    var check = ParseFrame(probe[i..]);
                    aligned |= check.Rate == first.Rate && check.Kbps == first.Kbps;
                }
                if (!aligned) return null;
            }
        }
        if (declaredBytes > bytes || (declaredBytes > 0 && bytes - declaredBytes > MaxTagBytes)) return null;
        long payload = declaredBytes > 0 ? declaredBytes : bytes;
        int minSize = first.Samples * (first.Samples == 1152 ? 32 : 8) * 125 / first.Rate;
        int maxSize = first.Samples * (first.Samples == 1152 ? 320 : 160) * 125 / first.Rate + 1;
        if (frames == 0 || payload < frames * minSize || payload > (frames + 1) * maxSize) return null;
        long samples = frames * first.Samples - trim;
        return samples > 0 ? Math.Round(samples / (double)first.Rate, 2) : null;
    }

    // The metadata cache stores byte ranges, never full-size covers. Read the
    // bounded artwork payload only when a visible candidate requests a preview.
    internal static MemoryStream? OpenArtwork(string path, AudioTrackMetadata metadata, CancellationToken token)
    {
        if (metadata.Artwork is not { Length: > 0 and <= MaxTagBytes } art) return null;
        token.ThrowIfCancellationRequested();
        using var stream = new FileStream(path, FileMode.Open, FileAccess.Read, FileShare.ReadWrite | FileShare.Delete);
        if (art.Offset < 0 || art.Offset > stream.Length - art.Length) return null;
        stream.Position = art.Offset;
        var bytes = new byte[art.Length];
        stream.ReadExactly(bytes);
        token.ThrowIfCancellationRequested();
        if (art.Unsync) bytes = UndoUnsync(bytes);
        var length = art.Take > 0 ? art.Take : bytes.Length - art.Skip;
        if (length <= 0 || art.Skip < 0 || art.Skip > bytes.Length - length) return null;
        return new MemoryStream(bytes, art.Skip, length, writable:false);
    }

    private static AudioCoverRegion? PictureFrame(ReadOnlySpan<byte> payload, long tagOffset,
        int tagLength, int cursor, int version, byte tagFlags, byte frameFlags)
    {
        if (version == 3 && (frameFlags & 0xc0) != 0 || version == 4 && (frameFlags & 0x0c) != 0) return null;
        var rawLength = payload.Length;
        var frameUnsync = version == 4 && ((frameFlags & 2) != 0 || (tagFlags & 0x80) != 0);
        if (frameUnsync) payload = UndoUnsync(payload);
        var offset = version switch
        {
            3 => (frameFlags & 0x20) != 0 ? 1 : 0,
            4 => ((frameFlags & 0x40) != 0 ? 1 : 0) + ((frameFlags & 1) != 0 ? 4 : 0),
            _ => 0
        };
        if (payload.Length < offset + 5) return null;
        var encoding = payload[offset++];
        if (encoding > 3) return null;
        int mimeLength = version == 2 ? 3 : payload[offset..].IndexOf((byte)0);
        if (mimeLength < 0 || payload.Slice(offset,mimeLength).SequenceEqual("-->"u8)) return null;
        offset += mimeLength + (version == 2 ? 0 : 1);
        if (offset >= payload.Length) return null;
        bool front = payload[offset++] == 3;
        var step = encoding is 1 or 2 ? 2 : 1;
        while (offset <= payload.Length - step)
        {
            bool end = payload[offset] == 0 && (step == 1 || payload[offset+1] == 0);
            offset += step;
            if (!end) continue;
            int size = payload.Length - offset;
            if (size < 4) return null;
            if (frameUnsync) return new(tagOffset+cursor,rawLength,front,true,offset,size);
            if (version < 4 && (tagFlags & 0x80) != 0)
                return new(tagOffset,tagLength,front,true,cursor+offset,size);
            return new(tagOffset+cursor+offset,size,front);
        }
        return null;
    }

    private static AudioCoverRegion? FlacPicture(Stream stream, long end)
    {
        Span<byte> field=stackalloc byte[4];
        if (end - stream.Position < 32) return null;
        stream.ReadExactly(field);
        bool front=BinaryPrimitives.ReadUInt32BigEndian(field)==3;
        // Skip MIME and UTF-8 description. The image decoder determines the real format.
        for (int i=0; i<2; i++)
        {
            if (end-stream.Position<4) return null;
            stream.ReadExactly(field);
            var bytes=BinaryPrimitives.ReadUInt32BigEndian(field);
            if(bytes>end-stream.Position) return null;
            stream.Position+=bytes;
        }
        if(end-stream.Position<20)return null;
        stream.Position+=16;
        stream.ReadExactly(field);
        var length=BinaryPrimitives.ReadUInt32BigEndian(field);
        return length is >0 and <=MaxTagBytes && length<=end-stream.Position
            ? new AudioCoverRegion(stream.Position,(int)length,front) : null;
    }

    private static AudioTrackMetadata ReadId3(Stream stream, ReadOnlySpan<byte> header)
    {
        var version = header[3];
        if (version is < 2 or > 4) return new AudioTrackMetadata(null, null, null, null);
        var flags = header[5];
        var tagSize = SyncSafe(header[6..10]);
        if (tagSize <= 0 || tagSize > MaxTagBytes || tagSize > stream.Length - stream.Position)
            return new AudioTrackMetadata(null, null, null, null);

        var tagOffset = stream.Position;
        var bytes = new byte[tagSize];
        stream.ReadExactly(bytes);
        if (version < 4 && (flags & 0x80) != 0) bytes = UndoUnsync(bytes);
        if (version == 2 && (flags & 0x40) != 0) return new AudioTrackMetadata(null, null, null, null);

        var cursor = 0;
        if (version >= 3 && (flags & 0x40) != 0)
        {
            if (bytes.Length < 4) return new AudioTrackMetadata(null, null, null, null);
            var extSize = version == 3
                ? BinaryPrimitives.ReadUInt32BigEndian(bytes) + 4L
                : SyncSafe(bytes.AsSpan(0, 4));
            if (extSize < 4 || extSize > bytes.Length) return new AudioTrackMetadata(null, null, null, null);
            cursor = (int)extSize;
        }

        AudioCoverRegion? artwork = null;
        string? title = null, artist = null, albumArtist = null, album = null;
        double? durationSec = null;
        var headerSize = version == 2 ? 6 : 10;

        while (cursor <= bytes.Length - headerSize)
        {
            var frame = bytes.AsSpan(cursor, headerSize);
            if (frame[0] == 0) break;
            var frameId = version == 2
                ? Encoding.ASCII.GetString(frame[..3])
                : Encoding.ASCII.GetString(frame[..4]);
            long frameSize = version switch
            {
                2 => ReadUInt24(frame[3..6]),
                3 => BinaryPrimitives.ReadUInt32BigEndian(frame[4..8]),
                _ => SyncSafe(frame[4..8])
            };
            cursor += headerSize;
            if (frameSize <= 0 || frameSize > bytes.Length - cursor) break;

            if ((frameId is "APIC" or "PIC") && artwork?.Front!=true)
            {
                var region=PictureFrame(bytes.AsSpan(cursor,(int)frameSize),tagOffset,tagSize,cursor,
                    version,flags,version==2?(byte)0:frame[9]);
                if(region!=null && (region.Front || artwork==null))artwork=region;
            }
            if (frameId is "TIT2" or "TT2" or "TPE1" or "TP1" or "TPE2" or "TP2" or "TALB" or "TAL" or "TLEN" or "TLE")
            {
                var value = CleanTag(ReadId3TextFrame(bytes.AsSpan(cursor, (int)frameSize), version, flags, version == 2 ? (byte)0 : frame[9]));
                if (value is not null)
                {
                    switch (frameId)
                    {
                        case "TIT2" or "TT2": title ??= value; break;
                        case "TPE1" or "TP1": artist ??= value; break;
                        case "TPE2" or "TP2": albumArtist ??= value; break;
                        case "TALB" or "TAL": album ??= value; break;
                        case "TLEN" or "TLE":
                            if (double.TryParse(value, System.Globalization.NumberStyles.Float, System.Globalization.CultureInfo.InvariantCulture, out var ms) && double.IsFinite(ms) && ms > 0)
                                durationSec ??= Math.Round(ms / 1000.0, 2);
                            break;
                    }
                }
            }
            cursor += (int)frameSize;
        }

        return new AudioTrackMetadata(title, artist ?? albumArtist, album, durationSec, artwork!=null) { Artwork=artwork };
    }

    private static string? ReadId3TextFrame(ReadOnlySpan<byte> data, int version, byte tagFlags, byte frameFlags)
    {
        if (version == 3)
        {
            if ((frameFlags & 0xC0) != 0) return null;
            if ((frameFlags & 0x20) != 0 && data.Length > 0) data = data[1..];
        }
        if (version == 4)
        {
            if ((frameFlags & 0x0C) != 0) return null;
            if ((frameFlags & 0x02) != 0 || (tagFlags & 0x80) != 0) data = UndoUnsync(data);
            var prefix = ((frameFlags & 0x40) == 0 ? 0 : 1) + ((frameFlags & 0x01) == 0 ? 0 : 4);
            if (data.Length < prefix) return null;
            data = data[prefix..];
        }
        if (data.Length < 2) return null;
        var encFlag = data[0];
        var payload = data[1..];
        return encFlag switch
        {
            0 => DecodeId3LegacyBytes(payload),
            1 => DecodeUtf16WithBom(payload),
            2 => Encoding.BigEndianUnicode.GetString(payload),
            3 => Encoding.UTF8.GetString(payload),
            _ => null
        };
    }

    private static string DecodeId3LegacyBytes(ReadOnlySpan<byte> payload)
    {
        var bytes = payload.ToArray();
        try
        {
            return new UTF8Encoding(false, true).GetString(bytes);
        }
        catch (DecoderFallbackException)
        {
            var gbk = CodePagesEncodingProvider.Instance.GetEncoding(54936);
            return gbk is not null ? gbk.GetString(bytes) : Encoding.Latin1.GetString(bytes);
        }
    }

    private static string DecodeUtf16WithBom(ReadOnlySpan<byte> payload)
    {
        if (payload.Length >= 2 && payload[0] == 0xFE && payload[1] == 0xFF)
            return Encoding.BigEndianUnicode.GetString(payload[2..]);
        if (payload.Length >= 2 && payload[0] == 0xFF && payload[1] == 0xFE)
            return Encoding.Unicode.GetString(payload[2..]);
        return Encoding.Unicode.GetString(payload);
    }

    private static AudioTrackMetadata ReadFlac(Stream stream)
    {
        Span<byte> header = stackalloc byte[4];
        if (stream.Length < 8) return new AudioTrackMetadata(null, null, null, null);
        stream.ReadExactly(header);
        if (!header.SequenceEqual("fLaC"u8)) return new AudioTrackMetadata(null, null, null, null);

        AudioCoverRegion? artwork = null;
        string? title = null, artist = null, albumArtist = null, album = null;
        double? durationSec = null;

        while (stream.Position <= stream.Length - 4)
        {
            stream.ReadExactly(header);
            var descriptor = header[0];
            var blockType = descriptor & 0x7F;
            var length = ReadUInt24(header[1..]);
            if (length > stream.Length - stream.Position) break;

            if (blockType == 6 && length > 0 && artwork?.Front!=true)
            {
                var end=stream.Position+length;
                var region=FlacPicture(stream,end);
                if(region!=null && (region.Front || artwork==null))artwork=region;
                stream.Position=end;
            }
            else if (blockType == 0 && length >= 18) // STREAMINFO
            {
                var info = new byte[18];
                stream.ReadExactly(info);
                stream.Position+=length-info.Length;
                var sampleRate = (info[10] << 12) | (info[11] << 4) | (info[12] >> 4);
                ulong totalSamples = ((ulong)(info[13] & 0x0F) << 32)
                                     | ((ulong)info[14] << 24)
                                     | ((ulong)info[15] << 16)
                                     | ((ulong)info[16] << 8)
                                     | info[17];
                if (sampleRate > 0 && totalSamples > 0)
                    durationSec = Math.Round((double)totalSamples / sampleRate, 2);
            }
            else if (blockType == 4 && length <= MaxTagBytes) // VORBIS_COMMENT
            {
                var comments = new byte[length];
                stream.ReadExactly(comments);
                ParseVorbisComments(comments, ref title, ref artist, ref albumArtist, ref album);
            }
            else
            {
                stream.Position += length;
            }
            if ((descriptor & 0x80) != 0) break;
        }

        return new AudioTrackMetadata(title, artist ?? albumArtist, album, durationSec, artwork!=null) { Artwork=artwork };
    }

    private static void ParseVorbisComments(
        ReadOnlySpan<byte> span,
        ref string? title,
        ref string? artist,
        ref string? albumArtist,
        ref string? album)
    {
        if (!TryReadVorbisField(ref span, out _) || span.Length < 4) return;
        var count = BinaryPrimitives.ReadUInt32LittleEndian(span);
        span = span[4..];
        for (uint i = 0; i < count && TryReadVorbisField(ref span, out var field); i++)
        {
            var eq = field.IndexOf((byte)'=');
            if (eq <= 0 || eq >= field.Length - 1) continue;
            var key = Encoding.ASCII.GetString(field[..eq]);
            var val = CleanTag(Encoding.UTF8.GetString(field[(eq + 1)..]));
            if (val is null) continue;
            if (key.Equals("TITLE", StringComparison.OrdinalIgnoreCase)) title ??= val;
            else if (key.Equals("ARTIST", StringComparison.OrdinalIgnoreCase)) artist ??= val;
            else if (key.Equals("ALBUMARTIST", StringComparison.OrdinalIgnoreCase)) albumArtist ??= val;
            else if (key.Equals("ALBUM", StringComparison.OrdinalIgnoreCase)) album ??= val;
        }
    }

    private static AudioTrackMetadata ReadMp4(Stream stream)
    {
        AudioCoverRegion? artwork = null;
        string? title = null, artist = null, albumArtist = null, album = null;
        double? durationSec = null;
        ScanMp4(stream, stream.Length, 0, ref title, ref artist, ref albumArtist, ref album, ref durationSec, ref artwork);
        return new AudioTrackMetadata(title, artist ?? albumArtist, album, durationSec, artwork!=null) { Artwork=artwork };
    }

    private static void ScanMp4(
        Stream stream,
        long limit,
        int depth,
        ref string? title,
        ref string? artist,
        ref string? albumArtist,
        ref string? album,
        ref double? durationSec, ref AudioCoverRegion? artwork)
    {
        if (depth >= 8) return;
        Span<byte> header = stackalloc byte[8];
        Span<byte> tagHeader = stackalloc byte[8];
        Span<byte> mvhdBuf = stackalloc byte[31];
        for (var count = 0; count < 20_000 && stream.Position <= limit - 8; count++)
        {
            var atomStart = stream.Position;
            stream.ReadExactly(header);
            long atomSize = BinaryPrimitives.ReadUInt32BigEndian(header);
            var type = BinaryPrimitives.ReadUInt32BigEndian(header[4..]);
            var headerSize = 8;
            if (atomSize == 1)
            {
                if (stream.Position > limit - 8) return;
                stream.ReadExactly(header);
                atomSize = BinaryPrimitives.ReadInt64BigEndian(header);
                headerSize = 16;
            }
            else if (atomSize == 0) atomSize = limit - atomStart;
            if (atomSize < headerSize || atomSize > limit - atomStart) return;
            var atomEnd = atomStart + atomSize;

            if (type == 0x6D766864 && atomSize >= 28) // mvhd duration
            {
                var version = stream.ReadByte();
                if (version == 0 && atomEnd - stream.Position >= 19)
                {
                    var buf = mvhdBuf[..19];
                    stream.ReadExactly(buf);
                    var timescale = BinaryPrimitives.ReadUInt32BigEndian(buf[11..15]);
                    var dur = BinaryPrimitives.ReadUInt32BigEndian(buf[15..19]);
                    if (timescale > 0 && dur > 0) durationSec ??= Math.Round((double)dur / timescale, 2);
                }
                else if (version == 1 && atomEnd - stream.Position >= 31)
                {
                    var buf = mvhdBuf;
                    stream.ReadExactly(buf);
                    var timescale = BinaryPrimitives.ReadUInt32BigEndian(buf[19..23]);
                    var dur = BinaryPrimitives.ReadUInt64BigEndian(buf[23..31]);
                    if (timescale > 0 && dur > 0) durationSec ??= Math.Round((double)dur / timescale, 2);
                }
            }
            else if (type is 0x636F7672 or 0xA96E616D or 0xA9415254 or 0x61415254 or 0xA9616C62) // covr, ©nam, ©ART, aART, ©alb
            {
                while (stream.Position <= atomEnd - 16)
                {
                    var childStart = stream.Position;
                    stream.ReadExactly(header);
                    var childSize = BinaryPrimitives.ReadUInt32BigEndian(header);
                    var childType = BinaryPrimitives.ReadUInt32BigEndian(header[4..]);
                    if (childSize < 8 || childSize > atomEnd - childStart) break;
                    if (childType == 0x64617461 && childSize >= 16 && childSize - 16 <= MaxTagBytes)
                    {
                        stream.ReadExactly(tagHeader);
                        if (type==0x636F7672)
                        {
                            if(childSize>16) artwork ??= new AudioCoverRegion(stream.Position,(int)childSize-16,true);
                            stream.Position=childStart+childSize;
                            continue;
                        }
                        var value = new byte[(int)childSize - 16];
                        stream.ReadExactly(value);
                        var encoding = BinaryPrimitives.ReadUInt32BigEndian(tagHeader) == 2
                            ? Encoding.BigEndianUnicode : Encoding.UTF8;
                        var text = CleanTag(encoding.GetString(value));
                        if (text is not null)
                        {
                            if (type == 0xA96E616D) title ??= text;
                            else if (type == 0xA9415254) artist ??= text;
                            else if (type == 0x61415254) albumArtist ??= text;
                            else if (type == 0xA9616C62) album ??= text;
                        }
                    }
                    stream.Position = childStart + childSize;
                }
            }
            else if (type is 0x6D6F6F76 or 0x75647461 or 0x6D657461 or 0x696C7374) // moov, udta, meta, ilst
            {
                if (type == 0x6D657461) stream.Position += 4;
                if (stream.Position < atomEnd)
                    ScanMp4(stream, atomEnd, depth + 1, ref title, ref artist, ref albumArtist, ref album, ref durationSec, ref artwork);
            }

            stream.Position = atomEnd;
        }
    }

    private static AudioTrackMetadata ReadWav(Stream stream)
    {
        if (stream.Length < 44) return new AudioTrackMetadata(null, null, null, null);
        Span<byte> riff = stackalloc byte[12];
        stream.ReadExactly(riff);
        if (!riff[..4].SequenceEqual("RIFF"u8) || !riff[8..12].SequenceEqual("WAVE"u8))
            return new AudioTrackMetadata(null, null, null, null);

        uint byteRate = 0;
        uint dataBytes = 0;
        Span<byte> chunk = stackalloc byte[8];
        Span<byte> fmt = stackalloc byte[16];
        Span<byte> tagHeader = stackalloc byte[10];
        AudioTrackMetadata? tags=null;
        for (int chunks=0; chunks<4096 && stream.Position <= stream.Length - 8; chunks++)
        {
            stream.ReadExactly(chunk);
            var id = chunk[..4];
            var size = BinaryPrimitives.ReadUInt32LittleEndian(chunk[4..8]);
            if (size > stream.Length - stream.Position) break;
            var next = stream.Position + size + (size & 1);
            if (id.SequenceEqual("fmt "u8) && size >= 16 && stream.Position + 16 <= stream.Length)
            {
                stream.ReadExactly(fmt);
                byteRate = BinaryPrimitives.ReadUInt32LittleEndian(fmt[8..12]);
            }
            else if (id.SequenceEqual("data"u8))
            {
                dataBytes = size;
            }
            else if (tags==null && (id.SequenceEqual("ID3 "u8) || id.SequenceEqual("id3 "u8)) && size>=10)
            {
                // ID3 may follow a very large PCM payload. Seek across data rather than loading it.
                stream.ReadExactly(tagHeader);
                var tagSize=SyncSafe(tagHeader[6..]);
                if(tagHeader.StartsWith("ID3"u8) && tagSize is >0 and <=MaxTagBytes && tagSize<=size-10)
                    tags=ReadId3(stream,tagHeader);
            }
            if (byteRate > 0 && dataBytes > 0 && tags!=null) break;
            // Standard PCM has a 16-byte fmt payload. Reading it lands exactly on the
            // next chunk header. The 8-byte header already advanced even for an empty chunk.
            if (next < stream.Position || next > stream.Length) break;
            if (next != stream.Position) stream.Position = next;
        }

        double? durationSec = byteRate > 0 && dataBytes > 0 ? Math.Round((double)dataBytes / byteRate, 2) : null;
        return tags is null ? new AudioTrackMetadata(null, null, null, durationSec)
            : tags with { DurationSec=durationSec??tags.DurationSec };
    }

    private static byte[] UndoUnsync(ReadOnlySpan<byte> source)
    {
        var result = new byte[source.Length];
        var written = 0;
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
