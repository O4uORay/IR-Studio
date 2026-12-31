using System.IO;
using Microsoft.Data.Sqlite;
using RI.Core.Entities;
using RI.Infrastructure.Data;

namespace RI.DesktopHost;

public sealed partial class DesktopBridge
{
    internal sealed record ImportState(string Id, string Name, long Started)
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

    // SQLITE_TOOBIG, SQLITE_CONSTRAINT and SQLITE_MISMATCH can be specific to one record.
    internal static bool IsRowError(SqliteException ex) => ex.SqliteErrorCode is 18 or 19 or 20;

    internal ImportState ImportFolder(string path, ImportState s, CancellationToken token,
        List<string> paths, string mode, bool favorite, ICollection<long>? ids)
    {
        const int reportIntervalMs = 125;
        long last = Environment.TickCount64;
        void Send(bool force = false)
        {
            var now = Environment.TickCount64;
            if (!force && now - last < reportIntervalMs) return;
            last = now;
            var snapshot = s;
            Volatile.Write(ref _importStatus, snapshot);
            if (_window is not null) _ = _window.Dispatcher.InvokeAsync(() => _window.ReportImport(snapshot));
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
            // Bound the amount of committed thumbnail work before the next cancellation check.
            const int batchSize = LibraryRepository.MaxImportBatchSize;
            var pending = new List<(ScannedFile File, ImageItem Item)>(batchSize);
            void Failed(Exception ex)
            {
                s = s with { Failed = s.Failed + 1, Error = s.Error ?? (ex switch {
                    InvalidDataException => global::IRSnap.InterfaceLanguage.Text("文件为空或图像解码失败", "Empty or unreadable image"),
                    IOException or UnauthorizedAccessException => global::IRSnap.InterfaceLanguage.Text("素材无法读取，请检查文件与权限", "Check file permissions"),
                    _ => global::IRSnap.InterfaceLanguage.Text("写入索引失败，请检查磁盘和资料库", "Index write failed. Check disk and library.")
                }) };
            }
            void Complete(ScannedFile file, (long Id, bool Inserted, bool Updated) row)
            {
                ids?.Add(row.Id);
                s = row.Inserted ? s with { Added = s.Added + 1 }
                    : row.Updated ? s with { Updated = s.Updated + 1 }
                    : s with { Existing = s.Existing + 1 };
                try
                {
                    if (!FinishIndex(file, row.Id, unchanged: !row.Inserted && !row.Updated)) throw new InvalidDataException();
                }
                catch (Exception ex) when (ex is not OutOfMemoryException)
                {
                    s = s with { Warnings = s.Warnings + 1, Error = s.Error ?? global::IRSnap.InterfaceLanguage.Text("索引已保存，部分缩略图或元数据不可用", "Index saved. Some metadata or thumbnails unavailable") };
                }
            }
            void Flush()
            {
                if (pending.Count == 0) return;
                (long Id, bool Inserted, bool Updated)[]? rows;
                try
                {
                    rows = _library.ImportImages(pending.Select(p => p.Item).ToArray(), token, favorite);
                }
                catch (SqliteException ex) when (IsRowError(ex))
                {
                    if (pending.Count == 1)
                    {
                        Failed(ex);
                        pending.Clear();
                        Send();
                        return;
                    }
                    // Retry only row-local errors after rollback. A locked or full database aborts the import.
                    rows = null;
                }

                for (var i = 0; i < pending.Count; i++)
                {
                    var (file, item) = pending[i];
                    if (rows is not null) Complete(file, rows[i]);
                    else
                    {
                        try { Complete(file, _library.ImportImages([item], token, favorite)[0]); }
                        catch (SqliteException ex) when (IsRowError(ex)) { Failed(ex); }
                    }
                    Send();
                }
                pending.Clear();
                // Finish all committed IDs and PNG metadata before honoring a late cancel.
                token.ThrowIfCancellationRequested();
            }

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
                    pending.Add((file, item));
                }
                catch (Exception ex) when (ex is not (OutOfMemoryException or OperationCanceledException))
                {
                    Failed(ex);
                    Send();
                }
                if (pending.Count == batchSize || Environment.TickCount64 - last >= reportIntervalMs) Flush();
            }
            Flush();
            token.ThrowIfCancellationRequested();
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
