using System.Collections.Concurrent;
using System.Diagnostics;
using System.IO;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using RI.Infrastructure.Data;
using static IRSnap.InterfaceLanguage;

namespace RI.DesktopHost;

internal sealed partial class CutService
{
    private const long ProxyLimit = 2L * 1024 * 1024 * 1024;
    private readonly SemaphoreSlim _proxyGate = new(1);
    private readonly ConcurrentDictionary<string, CancellationTokenSource> _proxyJobs = new(StringComparer.Ordinal);

    // Cut may need source-size media (the same decoder feeds export). The gallery's
    // HEVC preview is scaled to 1920; never substitute it for a source-resolution render.
    private static string ProxyDirectory(bool create)
    {
        var root = DatabaseFactory.DataDirectory;
        foreach (var part in new[] { "Cut", "Proxy-v1" })
        {
            root = Path.Combine(root, part);
            if (create) Directory.CreateDirectory(root);
            if (Directory.Exists(root) && (File.GetAttributes(root) & FileAttributes.ReparsePoint) != 0)
                throw new IOException(global::IRSnap.InterfaceLanguage.Text("IR Cut 兼容缓存不支持链接目录。", "IR Cut cache cannot use linked folders."));
        }
        return root;
    }

    private static IEnumerable<FileInfo> ProxyFiles()
    {
        var root = new DirectoryInfo(ProxyDirectory(false));
        if (!root.Exists) yield break;
        foreach (var entry in root.EnumerateFiles("cut-*", SearchOption.TopDirectoryOnly))
        {
            if (entry.Extension is not (".mp4" or ".m4a" or ".png" or ".webm") ||
                (entry.Attributes & FileAttributes.ReparsePoint) != 0) continue;
            var stem = Path.GetFileNameWithoutExtension(entry.Name);
            if (stem.Length == 68 && stem[4..].All(Uri.IsHexDigit)) yield return entry;
        }
    }

    internal object ProxyStatus()
    {
        long bytes = 0;
        int files = 0;
        foreach (var file in ProxyFiles())
        {
            try { bytes += file.Length; files++; }
            catch (FileNotFoundException) { }
        }
        return new { bytes, files, limit = ProxyLimit, running = _proxyJobs.Count };
    }

    internal object ClearProxies()
    {
        if (!_proxyGate.Wait(0)) throw new InvalidOperationException(global::IRSnap.InterfaceLanguage.Text("请先取消或完成兼容转换。", "Cancel or finish conversion first."));
        try
        {
            foreach (var entry in ProxyFiles()) RemoveTemp(entry.FullName);
            return ProxyStatus();
        }
        finally { _proxyGate.Release(); }
    }

    internal bool CancelProxy(string requestId)
    {
        if (!_proxyJobs.TryGetValue(requestId, out var job)) return false;
        try { job.Cancel(); return true; }
        catch (ObjectDisposedException) { return false; }
    }

    internal async Task<object> ProxyAsync(JsonElement args, Func<string,string> mediaUrl)
    {
        var requestId = Optional(args, "requestId");
        if (string.IsNullOrWhiteSpace(requestId) || requestId.Length > 128) throw new InvalidDataException(global::IRSnap.InterfaceLanguage.Text("兼容任务编号无效。", "Invalid conversion job ID."));
        var path = LocalMedia(Optional(args,"path"));
        var kind = MediaTypes[Path.GetExtension(path)];
        var alpha = kind == "video" && args.TryGetProperty("alpha", out var a) && a.GetBoolean();
        var stamp = Stamp(path);
        var digest = Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes($"{path.ToUpperInvariant()}|{stamp.Size}|{stamp.Stamp}|{kind}|{alpha}")));
        var suffix = kind == "image" ? ".png" : kind == "audio" ? ".m4a" : alpha ? ".webm" : ".mp4";
        using var shutdown = CancellationTokenSource.CreateLinkedTokenSource(_shutdown.Token);
        shutdown.CancelAfter(TimeSpan.FromMinutes(30));
        if (!_proxyJobs.TryAdd(requestId, shutdown)) throw new InvalidOperationException(global::IRSnap.InterfaceLanguage.Text("重复的兼容任务。", "Duplicate conversion job."));
        try
        {
            await _proxyGate.WaitAsync(shutdown.Token).ConfigureAwait(false);
            try
            {
                return await Task.Run(async () =>
                {
                    var folder = ProxyDirectory(true);
                    var target = Path.Combine(folder, "cut-" + digest + suffix);
                    var token = shutdown.Token;
                    var info = new FileInfo(target);
                    if (info.Exists && (info.Attributes & FileAttributes.ReparsePoint) != 0) throw new IOException(global::IRSnap.InterfaceLanguage.Text("兼容缓存不能是链接。", "Compatibility cache cannot be a link."));
                    if (info.Exists && info.Length > 0)
                    {
                        CheckUnchanged(path, stamp);
                        File.SetLastWriteTimeUtc(target, DateTime.UtcNow);
                        return new { mediaUrl = mediaUrl(target)+"&v="+digest, bytes=info.Length, cached=true };
                    }
                    if (info.Exists) RemoveTemp(target);
                    var temp = Temporary(target,suffix);
                    try
                    {
                        var options = new List<string> { "-hide_banner","-protocol_whitelist","file,pipe",
                            "-threads","2","-i",path,"-map_metadata","-1","-map_chapters","-1","-sn","-dn" };
                        if (kind == "image")
                            options.AddRange(["-map","0:v:0","-frames:v","1","-c:v","png","-update","1"]);
                        else
                        {
                            if (kind == "video")
                            {
                                options.AddRange(["-map","0:V:0","-map","0:a:0?","-vf","pad=ceil(iw/2)*2:ceil(ih/2)*2","-g","24","-threads:v","3"]);
                                if (alpha) options.AddRange(["-c:v","libvpx-vp9","-deadline","good","-cpu-used","5","-pix_fmt","yuva420p","-b:v","0","-crf","12","-auto-alt-ref","0"]);
                                else options.AddRange(["-c:v","libx264","-preset","veryfast","-pix_fmt","yuv420p","-crf","14","-bf","0"]);
                            }
                            else options.AddRange(["-map","0:a:0","-vn"]);
                            options.AddRange(["-c:a",alpha?"libopus":"aac","-ac","2","-ar","48000","-b:a","192k"]);
                            if(!alpha)options.AddRange(["-movflags","+faststart"]);
                        }
                        options.AddRange(["-fs", Number(ProxyLimit), temp]);
                        using (var pipe = new Pipe(Ffmpeg,false,options,token))
                        {
                            await pipe.Stream.CopyToAsync(Stream.Null, token);
                            await pipe.Complete(token);
                        }
                        token.ThrowIfCancellationRequested();
                        CheckUnchanged(path, stamp);
                        long size = new FileInfo(temp).Length;
                        if (size < 64 || size >= ProxyLimit - (1L<<20))
                            throw new IOException(global::IRSnap.InterfaceLanguage.Text("兼容副本为空或超过 2 GiB 上限，请用格式工坊处理后导入。", "Empty output or over 2 GiB. Convert in Forge before importing."));
                        var entries = ProxyFiles().OrderBy(f=>f.LastWriteTimeUtc).ToList();
                        long total = size + entries.Sum(f=>f.Length);
                        foreach(var entry in entries)
                        {
                            if(total<=ProxyLimit)break;
                            var length = entry.Length;
                            RemoveTemp(entry.FullName);
                            if(!File.Exists(entry.FullName))total-=length;
                        }
                        if (total > ProxyLimit)throw new IOException(global::IRSnap.InterfaceLanguage.Text("兼容缓存正在使用，请释放缓存后重试。", "Compatibility cache in use. Free it and try again."));
                        token.ThrowIfCancellationRequested();
                        File.Move(temp,target,overwrite:false);
                        return new { mediaUrl=mediaUrl(target)+"&v="+digest, bytes=size, cached=false };
                    }
                    finally { RemoveTemp(temp); }
                },shutdown.Token).ConfigureAwait(false);
            }
            finally { _proxyGate.Release(); }
        }
        finally { _proxyJobs.TryRemove(requestId,out _); }
    }
}
