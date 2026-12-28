using System.Globalization;
using System.IO;
using RI.Infrastructure.Imaging;

namespace RI.DesktopHost;

public sealed class MediaFileResponse : IDisposable
{
    /// <summary>Cap for open-ended Range requests (e.g. bytes=0-) so 4K video probing never pumps 160MB+ at once.</summary>
    public const long DefaultOpenRangeMaxChunkBytes = 2L * 1024 * 1024;
    /// <summary>Hard ceiling for any single 206 streaming media chunk response.</summary>
    public const long DefaultMaxRangeChunkBytes = 4L * 1024 * 1024;
    private const int StreamFileBufferBytes = 64 * 1024;

    private bool _ownsBody = true;

    private MediaFileResponse(Stream body, int status, string reason, long length, string? range = null, string? contentType = null)
    {
        Body = body;
        Status = status;
        Reason = reason;
        ContentLength = length;
        DetectedContentType = contentType;
        Headers = FormattableString.Invariant($"Accept-Ranges: bytes\r\nContent-Length: {length}")
            + (range is null ? "" : $"\r\nContent-Range: {range}");
    }

    public Stream Body { get; }
    public int Status { get; }
    public string Reason { get; }
    public long ContentLength { get; }
    public string Headers { get; }
    internal string? DetectedContentType { get; }

    public static MediaFileResponse Open(
        string path,
        string? range,
        bool detectImageType = false,
        bool bufferThumbnail = false,
        long maxChunkBytes = 0,
        CancellationToken cancellation = default)
    {
        cancellation.ThrowIfCancellationRequested();
        Stream file = new FileStream(
            path,
            FileMode.Open,
            FileAccess.Read,
            FileShare.ReadWrite | FileShare.Delete,
            StreamFileBufferBytes,
            FileOptions.SequentialScan);
        try
        {
            var total = file.Length;
            var contentType = detectImageType ? ImagePreviewDecoder.GetContentType(file) : null;
            long start = 0, end = total - 1;
            var openEnded = false;
            if (range is not null && !TryRange(range, total, out start, out end, out openEnded))
            {
                file.Dispose();
                return new(Stream.Null, 416, "Range Not Satisfiable", 0, FormattableString.Invariant($"bytes */{total}"));
            }
            if (bufferThumbnail)
            {
                if (total > WicThumbnailService.MaxCachedThumbnailBytes) throw new IOException(global::IRSnap.InterfaceLanguage.Text("缩略图文件超过读取上限。", "Thumbnail too large."));
                var bytes = new byte[(int)total];
                file.ReadExactly(bytes);
                file.Dispose();
                file = new MemoryStream(bytes, writable: false);
            }
            if (range is null)
            {
                // Per RFC 9110, never answer a non-Range request with unsolicited 206 Partial Content;
                // stream via SliceStream with Accept-Ranges: bytes so Chromium immediately upgrades to Range requests.
                return new(cancellation.CanBeCanceled && !bufferThumbnail
                    ? new SliceStream(file, 0, total, cancellation)
                    : file, 200, "OK", total, contentType: contentType);
            }
            if (maxChunkBytes > 0 && total > 0)
            {
                var effectiveCap = openEnded
                    ? Math.Min(maxChunkBytes, DefaultOpenRangeMaxChunkBytes)
                    : Math.Min(maxChunkBytes, DefaultMaxRangeChunkBytes);
                if (effectiveCap > 0)
                {
                    var maxEnd = start + effectiveCap - 1;
                    if (maxEnd >= start && end > maxEnd) end = maxEnd;
                }
            }
            var length = end - start + 1;
            return new(new SliceStream(file, start, length, cancellation), 206, "Partial Content", length,
                FormattableString.Invariant($"bytes {start}-{end}/{total}"), contentType);
        }
        catch
        {
            file.Dispose();
            throw;
        }
    }

    public static MediaFileResponse FromBufferedBytes(byte[] bytes, string? range, string? contentType = null)
    {
        var total = bytes.LongLength;
        if (range is null)
            return new(new MemoryStream(bytes, writable: false), 200, "OK", total, contentType: contentType);
        if (!TryRange(range, total, out var start, out var end, out _))
            return new(Stream.Null, 416, "Range Not Satisfiable", 0, FormattableString.Invariant($"bytes */{total}"), contentType);
        var length = (int)(end - start + 1);
        return new(new MemoryStream(bytes, (int)start, length, writable: false), 206, "Partial Content", length,
            FormattableString.Invariant($"bytes {start}-{end}/{total}"), contentType);
    }

    public static string BuildETag(long length, long writeTicks)
        => $"\"{length:x}-{writeTicks:x}\"";

    public static bool MatchesETag(string? ifNoneMatch, string etag)
    {
        if (string.IsNullOrWhiteSpace(ifNoneMatch)) return false;
        foreach (var candidate in ifNoneMatch.Split(','))
        {
            var trimmed = candidate.Trim();
            if (trimmed == "*" || trimmed.Equals(etag, StringComparison.Ordinal) ||
                (trimmed.StartsWith("W/", StringComparison.OrdinalIgnoreCase) && trimmed[2..].Equals(etag, StringComparison.Ordinal)))
                return true;
        }
        return false;
    }

    public static string BuildCacheHeaders(string contentType, bool immutable, string? etag, string corsHeaders, string extraHeaders)
    {
        var cacheControl = immutable
            ? "public, max-age=31536000, immutable"
            : "private, max-age=3600";
        var etagLine = string.IsNullOrEmpty(etag) ? "" : $"ETag: {etag}\r\n";
        return $"Content-Type: {contentType}\r\nCache-Control: {cacheControl}\r\n{etagLine}{corsHeaders}\r\n{extraHeaders}";
    }

    private static bool TryRange(string input, long total, out long start, out long end, out bool openEnded)
    {
        start = end = 0;
        openEnded = false;
        input = input.Trim();
        if (total == 0 || !input.StartsWith("bytes=", StringComparison.OrdinalIgnoreCase) || input.Contains(',')) return false;
        var bounds = input[6..].Split('-', 2);
        if (bounds.Length != 2) return false;
        static bool Number(string value, out long number)
            => long.TryParse(value, NumberStyles.None, CultureInfo.InvariantCulture, out number);
        if (bounds[0].Length == 0)
        {
            if (!Number(bounds[1], out var suffix) || suffix == 0) return false;
            start = total - Math.Min(total, suffix);
            end = total - 1;
            return true;
        }
        if (!Number(bounds[0], out start) || start >= total) return false;
        if (bounds[1].Length == 0)
        {
            end = total - 1;
            openEnded = true;
        }
        else if (!Number(bounds[1], out end) || end < start) return false;
        end = Math.Min(end, total - 1);
        return true;
    }

    public void TransferBodyOwnership() => _ownsBody = false;

    public void Dispose()
    {
        if (_ownsBody) Body.Dispose();
    }

    private sealed class SliceStream : Stream
    {
        private readonly Stream _file;
        private readonly long _start;
        private readonly CancellationToken _cancellation;
        private readonly CancellationTokenRegistration _cancelRegistration;
        private long _position;
        private int _disposed;

        public SliceStream(Stream file, long start, long length, CancellationToken cancellation = default)
        {
            _file = file;
            _start = start;
            Length = length;
            _cancellation = cancellation;
            if (start > 0) _file.Position = start;
            if (cancellation.CanBeCanceled)
            {
                // A long-lived window must not own every completed byte range.
                // The reader owns the stream. Cancellation can still interrupt
                // the active read without retaining a dead WebView response.
                _cancelRegistration = cancellation.UnsafeRegister(static state =>
                {
                    if (((WeakReference<SliceStream>)state!).TryGetTarget(out var stream)) stream.CloseUnderlying();
                }, new WeakReference<SliceStream>(this));
            }
        }

        private void CloseUnderlying()
        {
            if (Interlocked.Exchange(ref _disposed, 1) == 0)
            {
                try { _file.Dispose(); }
                catch { }
            }
        }

        public override bool CanRead => Volatile.Read(ref _disposed) == 0;
        public override bool CanSeek => Volatile.Read(ref _disposed) == 0;
        public override bool CanWrite => false;
        public override long Length { get; }
        public override long Position { get => _position; set => Seek(value, SeekOrigin.Begin); }
        public override int Read(byte[] buffer, int offset, int count) => Read(buffer.AsSpan(offset, count));
        public override int Read(Span<byte> buffer)
        {
            if (Volatile.Read(ref _disposed) != 0 || _cancellation.IsCancellationRequested)
            {
                CloseUnderlying();
                return 0;
            }
            var remaining = Length - _position;
            if (remaining <= 0) return 0;
            var count = (int)Math.Min(buffer.Length, remaining);
            try
            {
                var read = _file.Read(buffer[..count]);
                _position += read;
                return read;
            }
            catch (ObjectDisposedException) when (_cancellation.IsCancellationRequested || Volatile.Read(ref _disposed) != 0)
            {
                return 0;
            }
            catch
            {
                CloseUnderlying();
                throw;
            }
        }
        public override long Seek(long offset, SeekOrigin origin)
        {
            if (Volatile.Read(ref _disposed) != 0 || _cancellation.IsCancellationRequested)
                throw new ObjectDisposedException(nameof(SliceStream));
            var next = checked(offset + (origin switch
            {
                SeekOrigin.Begin => 0,
                SeekOrigin.Current => _position,
                SeekOrigin.End => Length,
                _ => throw new ArgumentOutOfRangeException(nameof(origin))
            }));
            if (next < 0 || next > Length) throw new IOException("Seek outside media range.");
            _file.Position = _start + next;
            return _position = next;
        }
        public override void Flush() { }
        public override void SetLength(long value) => throw new NotSupportedException();
        public override void Write(byte[] buffer, int offset, int count) => throw new NotSupportedException();
        protected override void Dispose(bool disposing)
        {
            if (disposing)
            {
                _cancelRegistration.Dispose();
                CloseUnderlying();
            }
            base.Dispose(disposing);
        }
    }
}
