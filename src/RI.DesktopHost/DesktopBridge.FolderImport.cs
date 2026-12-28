using System.IO;
using System.Text.Json;
using RI.Core.Entities;
using RI.Infrastructure.Scanning;

namespace RI.DesktopHost;

public sealed partial class DesktopBridge
{
    private sealed record ImportState(string Id, string Name, long Started)
    {
        public long[]? AssetIds {get;init;}
        public string Kind => "folder";
        public string Phase { get; init; } = "waiting";
        public bool CanCancel => Phase is "waiting" or "scanning" or "indexing";
        public long? Finished { get; init; }
        public long? FolderId { get; init; }
        public int Found { get; init; }
        public int Processed => Added + Existing + Updated + Failed;
        public int Added { get; init; }
        public int Existing { get; init; }
        public int Updated { get; init; }
        public int Skipped { get; init; }
        public int Failed { get; init; }
        public int DirectoryErrors { get; init; }
        public int Warnings { get; init; }
        public string? Error { get; init; }
    }

    private ImportState? _importStatus;
    private CancellationTokenSource? _importStop;
    private readonly object _importSync = new();

    internal bool CancelImport(string? id = null)
    {
        lock (_importSync)
        {
            if (_importStop == null || (id != null && id != _importStatus?.Id)) return false;
            _importStop.Cancel();
            return true;
        }
    }

    private ImportState ImportFolder(string path, ImportState s, CancellationToken token,
        List<string> paths, string mode, bool favorite, List<long>? ids)
    {
        long last = Environment.TickCount64;
        void Send(bool force = false)
        {
            var now = Environment.TickCount64;
            if (!force && now - last < 125) return;
            last = now;
            var snapshot = s;
            Volatile.Write(ref _importStatus, snapshot);
            _ = _window.Dispatcher.InvokeAsync(() => _window.ReportImport(snapshot));
        }
        try
        {
            token.ThrowIfCancellationRequested();
            var roots=_library.GetFolders();
            var existing=roots.FirstOrDefault(f=>string.Equals(f.Path,path,StringComparison.OrdinalIgnoreCase));
            var folder=existing??_library.AddFolder(path);
            if(existing!=null&&!existing.IsEnabled)folder=_library.AddFolder(path);
            if(mode!="files"||existing==null)_settings.Set(ScopeKey(folder.Id),mode);
            s = s with { Phase = "indexing", FolderId = folder.Id };
            Send(true);
            foreach (var pathItem in paths)
            {
                token.ThrowIfCancellationRequested();
                try
                {
                    var file = DescribeFile(pathItem);
                    var image = Kind(file.Extension) == "image";
                    var item = DescribeImage(file, folder.Id);
                    if (image && item.Width == null && file.Extension is ".jpg" or ".jpeg" or ".png" or ".bmp" or ".gif")
                        throw new InvalidDataException();
                    if (!image || item.Width == null)
                    {
                        using var stream = File.Open(file.Path, FileMode.Open, FileAccess.Read, FileShare.ReadWrite | FileShare.Delete);
                        if (stream.Length == 0) throw new InvalidDataException();
                    }
                    var row = _library.ImportImage(item);
                    ids?.Add(row.Id);
                    if(favorite)_library.SetFavorite(file.Path,true);
                    s = row.Inserted ? s with { Added = s.Added + 1 }
                        : row.Updated ? s with { Updated = s.Updated + 1 }
                        : s with { Existing = s.Existing + 1 };
                    try
                    {
                        if (!FinishIndex(file, row.Id)) throw new InvalidDataException();
                    }
                    catch (Exception ex) when (ex is not OutOfMemoryException)
                    {
                        s = s with { Warnings = s.Warnings + 1, Error = s.Error ?? global::IRSnap.InterfaceLanguage.Text("索引已保存，部分缩略图或元数据不可用", "Index saved. Some metadata or thumbnails unavailable") };
                    }
                }
                catch (Exception ex) when (ex is not OutOfMemoryException)
                {
                    s = s with { Failed = s.Failed + 1, Error = s.Error ?? (ex switch {
                        InvalidDataException => global::IRSnap.InterfaceLanguage.Text("文件为空或图像解码失败", "Empty or unreadable image"),
                        IOException or UnauthorizedAccessException => global::IRSnap.InterfaceLanguage.Text("素材无法读取，请检查文件与权限", "Check file permissions"),
                        _ => global::IRSnap.InterfaceLanguage.Text("写入索引失败，请检查磁盘和资料库", "Index write failed. Check disk and library.")
                    }) };
                }
                Send();
            }
            s = s with { Phase = s.Added + s.Updated + s.Existing == 0 && s.Failed + s.DirectoryErrors > 0 ? "failed" : "completed" };
        }
        catch (OperationCanceledException) when (token.IsCancellationRequested) { s = s with { Phase = "cancelled" }; }
        catch (Exception ex)
        {
            s = s with { Phase = "failed", Error = ex is UnauthorizedAccessException or IOException
                ? global::IRSnap.InterfaceLanguage.Text("无法读取所选文件夹，请检查权限或连接", "Folder unavailable. Check permissions and connection.") : global::IRSnap.InterfaceLanguage.Text("无法完成索引，请检查磁盘和资料库", "Index failed. Check disk and library.") };
        }
        return s with { Finished = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds() };
    }
}
