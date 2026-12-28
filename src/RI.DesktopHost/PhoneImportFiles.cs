using System.IO;

namespace RI.DesktopHost;

public static class PhoneImportFiles
{
    public static void RejectLinks(string path)
    {
        for (var current = Path.GetFullPath(path); current is not null; current = Path.GetDirectoryName(current))
        {
            try
            {
                if ((File.GetAttributes(current) & FileAttributes.ReparsePoint) != 0)
                    throw new IOException(global::IRSnap.InterfaceLanguage.Text("导入或缓存路径不能通过符号链接、联接或挂载点。", "Import and cache paths cannot include links, junctions or mounts."));
            }
            catch (FileNotFoundException) { }
            catch (DirectoryNotFoundException) { }
        }
    }

    public static async Task<string> Stage(string directory, long expected,
        Func<Stream, CancellationToken, Task> transfer, CancellationToken cancellation)
    {
        var path = CreateStagePath(directory);
        var keep = false;
        var owned = false;
        try
        {
            using var stream = new FileStream(path, FileMode.CreateNew, FileAccess.Write, FileShare.Delete,
                128 * 1024, FileOptions.Asynchronous | FileOptions.SequentialScan);
            owned = true;
            using var stop = cancellation.Register(() =>
            {
                try { stream.Dispose(); }
                catch (Exception ex) when (ex is IOException or UnauthorizedAccessException) { }
                finally { TryDeleteOwned(path); }
            });
            using var bounded = new BoundedOutput(stream, expected);
            await transfer(bounded, cancellation).ConfigureAwait(false);
            cancellation.ThrowIfCancellationRequested();
            if (bounded.Length != expected || expected <= 0)
                throw new IOException(global::IRSnap.InterfaceLanguage.Text("传输字节数与手机清单不符，未写入索引。", "Transfer size mismatch. File not indexed."));
            await stream.FlushAsync(cancellation).ConfigureAwait(false);
            stream.Flush(flushToDisk: true);
            cancellation.ThrowIfCancellationRequested();
            keep = true;
            return path;
        }
        finally { if (owned && !keep) TryDeleteOwned(path); }
    }

    internal static async Task<string> StagePull(string directory, long expected,
        Func<string, CancellationToken, Task> pull, CancellationToken token)
    {
        var path = CreateStagePath(directory);
        var keep = false;
        var owned = false;
        try
        {
            using (File.Open(path, FileMode.CreateNew, FileAccess.Write, FileShare.None)) { owned = true; }
            await pull(path, token);
            token.ThrowIfCancellationRequested();
            RejectLinks(path);
            using var stream = new FileStream(path, FileMode.Open, FileAccess.Write, FileShare.None);
            if (expected <= 0 || stream.Length != expected)
                throw new IOException(global::IRSnap.InterfaceLanguage.Text("传输字节数与手机清单不符，未写入索引。", "Transfer size mismatch. File not indexed."));
            stream.Flush(flushToDisk: true);
            token.ThrowIfCancellationRequested();
            keep = true;
            return path;
        }
        finally { if (owned && !keep) TryDeleteOwned(path); }
    }

    private static string CreateStagePath(string directory)
    {
        RejectLinks(directory);
        Directory.CreateDirectory(directory);
        RejectLinks(directory);
        return Path.Combine(directory, ".ir-import-" + Guid.NewGuid().ToString("N") + ".part");
    }

    internal static void TryDeleteOwned(string path)
    {
        try { File.Delete(path); }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException)
        {
            App.Trace($"未能清理本次导入的临时文件：{ex.GetType().Name}");
        }
    }

    private sealed class BoundedOutput(Stream output, long expected) : Stream
    {
        private long _written;
        public override bool CanRead => false;
        public override bool CanSeek => false;
        public override bool CanWrite => true;
        public override long Length => _written;
        public override long Position { get => _written; set => throw new NotSupportedException(); }
        public override void Flush() => output.Flush();
        public override int Read(byte[] buffer, int offset, int count) => throw new NotSupportedException();
        public override long Seek(long offset, SeekOrigin origin) => throw new NotSupportedException();
        public override void SetLength(long value) => throw new NotSupportedException();

        private void Check(int count)
        {
            if (count > expected - _written) throw new IOException(global::IRSnap.InterfaceLanguage.Text("手机返回的数据超过清单中的文件大小。", "Phone returned too much data."));
        }

        public override void Write(byte[] buffer, int offset, int count)
        {
            Check(count);
            output.Write(buffer, offset, count);
            _written += count;
        }

        public override async ValueTask WriteAsync(ReadOnlyMemory<byte> buffer, CancellationToken cancellationToken = default)
        {
            Check(buffer.Length);
            await output.WriteAsync(buffer, cancellationToken).ConfigureAwait(false);
            _written += buffer.Length;
        }
    }
}
