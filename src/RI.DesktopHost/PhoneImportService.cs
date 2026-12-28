using System.Collections.Concurrent;
using System.IO;
using System.Windows.Media.Imaging;
using RI.Infrastructure.Data;
using RI.Infrastructure.Imaging;

namespace RI.DesktopHost;

internal sealed record PhoneScanOptions(string Mode, string DeviceId, string DeviceName, bool Downloads);
internal sealed record PhoneAlbum(string Path, string Name, int Total, int NewCount, long Bytes);
internal sealed record PhoneJobState(string Phase, string Album, int Completed, int Total,
    int Imported, int Skipped, int Failed, string Message, PhoneAlbum[]? Albums, string[] Errors,
    long ImportedBytes = 0, long TotalBytes = 0);

internal sealed class PhoneImportService(Func<string, (int? Width, int? Height)> dimensions)
{
    private const string DestinationKey = "PhoneImportDestinationV1";
    private const string AdbKey = "PhoneAdbPathV1";
    private readonly SettingsStore _settings = new();
    private readonly WirelessPhoneHistory _wirelessHistory = new(new SettingsStore());
    private CancellationTokenSource? _wirelessOperation;

    private readonly object _gate = new();
    private Task<PhoneDevice[]>? _mtpEnumeration;
    private Manifest? _manifest;
    private Job? _job;
    private bool _removingAlbum;

    internal string ImportDestination => _settings.Get(DestinationKey) ?? Path.Combine(DatabaseFactory.DataDirectory, "Phone");

    internal object Settings() => new
    {
        destination = ImportDestination,
        adbPath = _settings.Get(AdbKey) ?? "",
        lastWireless = _wirelessHistory.Read() is { } recent ? new { recent.Endpoint, recent.Name } : null
    };

    internal Task<object?> PairWireless(string endpoint, string code) => RunWireless<object?>(async (adb, token) =>
    {
        await adb.Pair(endpoint, code, token);
        return true;
    });

    internal Task<WirelessConnection?> DiscoverWireless() => RunWireless<WirelessConnection?>(async (adb, token) =>
    {
        var online = await adb.Discover(_wirelessHistory.Read(), token);
        token.ThrowIfCancellationRequested();
        return online is { } result ? RememberWireless(result.Device, result.Phone) : null;
    });

    internal Task<WirelessConnection> ConnectWireless(string? endpoint) => RunWireless(async (adb, token) =>
    {
        var saved = endpoint is null ? _wirelessHistory.Read() ??
            throw new InvalidOperationException(global::IRSnap.InterfaceLanguage.Text("暂无已记住的无线设备。", "No paired wireless devices.")) : null;
        var result = await adb.Connect(endpoint ?? saved!.Endpoint, saved, token);
        token.ThrowIfCancellationRequested();
        return RememberWireless(result.Device, result.Phone);
    });

    internal Task<bool> LinkWireless(string transportId, string legacyId) => RunWireless(async (adb, token) =>
    {
        var saved = _wirelessHistory.Read() ?? throw new InvalidOperationException(global::IRSnap.InterfaceLanguage.Text("请先连接无线设备。", "Connect wirelessly first."));
        if (!WirelessAdb.IsWirelessTransport(transportId) || await adb.Serial(transportId, token) != saved.Serial)
            throw new InvalidOperationException(global::IRSnap.InterfaceLanguage.Text("无线设备已变化，请重新连接后再关联。", "Device changed. Reconnect before linking."));
        token.ThrowIfCancellationRequested();
        PhoneImportStore.LinkDevice("adb:" + saved.Serial, legacyId);
        return true;
    });

    private WirelessConnection RememberWireless(PhoneDevice device, WirelessPhone phone)
    {
        _wirelessHistory.Save(phone);
        return new WirelessConnection(device, phone, PhoneImportStore.LegacyDevices("adb:" + phone.Serial));
    }

    internal void CancelWireless()
    {
        lock (_gate) if (_wirelessOperation is not null) _ = _wirelessOperation.CancelAsync();
    }

    private async Task<T> RunWireless<T>(Func<WirelessAdb, CancellationToken, Task<T>> action)
    {
        CancellationTokenSource current;
        lock (_gate)
        {
            if (_wirelessOperation is not null || _job is { Finished: false } || _removingAlbum)
                throw new InvalidOperationException(global::IRSnap.InterfaceLanguage.Text("请等待当前手机任务结束。", "Wait for phone tasks to finish."));
            _wirelessOperation = current = new CancellationTokenSource();
        }
        try
        {
            return await Task.Run(async () =>
            {
                var adb = WirelessAdb.ForExecutable(AdbPhoneTransport.ResolveExecutable(_settings.Get(AdbKey)));
                return await WirelessAdb.WithTimeout(token => action(adb, token),
                    TimeSpan.FromSeconds(14), current.Token);
            });
        }
        catch (OperationCanceledException) { throw new InvalidOperationException(global::IRSnap.InterfaceLanguage.Text("已取消无线 ADB 操作。", "Wireless ADB canceled.")); }
        catch (Exception ex) when (ex is System.ComponentModel.Win32Exception or UnauthorizedAccessException)
        {
            throw new IOException(global::IRSnap.InterfaceLanguage.Text("无法启动本机 adb.exe。请检查 Platform-Tools 路径和文件权限。", "Check Platform-Tools path and permissions."));
        }
        finally
        {
            lock (_gate)
            {
                _wirelessOperation = null;
                current.Dispose();
            }
        }
    }

    internal object SetAdbPath(string selected)
    {
        if (!string.IsNullOrWhiteSpace(selected)) _ = AdbPhoneTransport.ResolveExecutable(selected);
        _settings.Set(AdbKey, selected);
        return Settings();
    }

    internal object SetDestination(string parent)
    {
        var root = PhoneImportRules.DestinationRoot(parent);
        CheckImportRoot(root);
        _settings.Set(DestinationKey, root);
        return Settings();
    }

    internal async Task<PhoneDevice[]> Devices(string mode)
    {
        using var stop = new CancellationTokenSource(TimeSpan.FromSeconds(12));
        try
        {
            if (mode == "mtp")
            {
                Task<PhoneDevice[]> enumeration;
                lock (_gate)
                {
                    if (_mtpEnumeration is null || _mtpEnumeration.IsCompleted)
                        _mtpEnumeration = Task.Run(WpdPhoneTransport.ListDevices);
                    enumeration = _mtpEnumeration;
                }
                return await enumeration.WaitAsync(stop.Token);
            }
            if (mode == "adb")
                return await AdbPhoneTransport.ListDevices(AdbPhoneTransport.ResolveExecutable(_settings.Get(AdbKey)), stop.Token);
            throw new ArgumentException(global::IRSnap.InterfaceLanguage.Text("请选择 MTP 或 ADB。", "Select MTP or ADB."));
        }
        catch (OperationCanceledException)
        {
            throw new IOException(global::IRSnap.InterfaceLanguage.Text("等待设备超时。请解锁手机、重新插线并确认 USB 传输模式。", "Device timeout. Unlock, reconnect and select file transfer."));
        }
        catch (System.Runtime.InteropServices.COMException)
        {
            throw new IOException(global::IRSnap.InterfaceLanguage.Text("Windows 未能枚举 MTP 设备。请解锁手机并切换到“文件传输”。", "Windows couldn’t find MTP devices. Unlock and select file transfer."));
        }
    }

    internal PhoneJobState? Current
    {
        get { lock (_gate) return _job?.Snapshot(); }
    }

    internal void StartScan(PhoneScanOptions options)
    {
        if (options.Mode is not ("mtp" or "adb") || string.IsNullOrWhiteSpace(options.DeviceId))
            throw new ArgumentException(global::IRSnap.InterfaceLanguage.Text("请先选择已连接的手机。", "Select a connected phone."));
        Begin("scanning", async job =>
        {
            using var transport = await Open(options, job.Token, job);
            var previous = PhoneImportStore.ReadCompatibleFingerprints(transport.DeviceKey);
            var albums = new Dictionary<string, AlbumBuilder>(StringComparer.Ordinal);
            var pending = new HashSet<PhoneFingerprint>();
            var seen = new HashSet<string>(StringComparer.Ordinal);
            await foreach (var file in transport.Scan(options.Downloads, job.Activity, job.Token))
            {
                job.Token.ThrowIfCancellationRequested();
                if (!seen.Add(file.RelativePath)) continue;
                if (!albums.TryGetValue(file.Album, out var album)) albums[file.Album] = album = new AlbumBuilder();
                album.Total++;
                var fingerprint = Fingerprint(transport, file);
                var isPending = false;
                if (file.Size <= 0) job.FileError(file.RelativePath, global::IRSnap.InterfaceLanguage.Text("大小为零，已跳过。", "Skipped empty file."));
                else if (!previous.ContainsExisting(fingerprint))
                {
                    album.Pending++;
                    album.Bytes += file.Size;
                    pending.Add(fingerprint);
                    isPending = true;
                }
                album.RecordPreviewCandidate(file, isPending);
                job.AdvanceScan(file.Album);
            }
            var summary = albums.Where(pair => PhoneImportRules.HasImportableBytes(pair.Value.Bytes)).OrderBy(pair => pair.Key, StringComparer.OrdinalIgnoreCase)
                .Select(pair => new PhoneAlbum(pair.Key, pair.Key.Split('/')[^1], pair.Value.Total, pair.Value.Pending, pair.Value.Bytes))
                .ToArray();
            var previewCandidates = summary.ToDictionary(
                album => album.Path,
                album => albums[album.Path].BuildPreviewCandidates(3),
                StringComparer.Ordinal);
            lock (_gate)
            {
                job.Token.ThrowIfCancellationRequested();
                _manifest?.CancelPreviews();
                _manifest = new Manifest(options, transport.DeviceKey, summary, pending, previewCandidates);
                job.ScanComplete(summary);
            }
        }, resetManifest: true, wireless: options.Mode == "adb" && WirelessAdb.IsWirelessTransport(options.DeviceId));
    }

    internal void StartImport(IReadOnlyList<string> selection)
    {
        Manifest manifest;
        lock (_gate) manifest = _manifest ?? throw new InvalidOperationException(global::IRSnap.InterfaceLanguage.Text("请先扫描手机相册。", "Scan phone albums first."));
        var selected = selection.ToHashSet(StringComparer.Ordinal);
        var total = manifest.Albums.Where(album => selected.Contains(album.Path)).Sum(album => album.NewCount);
        var totalBytes = manifest.Albums.Where(album => selected.Contains(album.Path)).Sum(album => album.Bytes);
        if (total == 0) throw new ArgumentException(global::IRSnap.InterfaceLanguage.Text("所选相册没有待导入文件。", "No new files in selected albums."));
        lock (_gate)
        {
            if (!ReferenceEquals(_manifest, manifest)) throw new InvalidOperationException(global::IRSnap.InterfaceLanguage.Text("导入清单已变化，请重新扫描。", "File list changed. Rescan."));
            manifest.CancelPreviews();
            Begin("importing", job => Import(manifest, selected, total, totalBytes, job),
                wireless: manifest.Options.Mode == "adb" && WirelessAdb.IsWirelessTransport(manifest.Options.DeviceId));
        }
    }

    internal void CancelPreviews()
    {
        lock (_gate) _manifest?.CancelPreviews();
    }

    internal async Task<string[]> GetAlbumPreviewsAsync(string albumPath, int limit = 3)
    {
        if (string.IsNullOrWhiteSpace(albumPath)) return [];
        Manifest? manifest;
        lock (_gate)
        {
            if (_job is { Finished: false } || _removingAlbum || _wirelessOperation is not null) return [];
            manifest = _manifest;
        }
        if (manifest is null) return [];
        if (manifest.PreviewCache.TryGetValue(albumPath, out var cached)) return cached;
        if (!manifest.PreviewCandidates.TryGetValue(albumPath, out var candidates) || candidates.Length == 0)
        {
            manifest.PreviewCache.TryAdd(albumPath, []);
            return [];
        }

        var token = manifest.PreviewToken;
        if (token.IsCancellationRequested) return [];
        var targetCount = Math.Clamp(limit, 1, 3);
        var entered = false;
        try
        {
            await manifest.PreviewSlots.WaitAsync(token).ConfigureAwait(false);
            entered = true;
            if (token.IsCancellationRequested) return [];
            if (manifest.PreviewCache.TryGetValue(albumPath, out cached)) return cached;

            using var transport = await Open(manifest.Options, token).ConfigureAwait(false);
            var results = new List<string>(targetCount);
            foreach (var candidate in candidates)
            {
                if (results.Count >= targetCount || token.IsCancellationRequested) break;
                var encoded = await FetchSinglePreviewAsync(transport, candidate, token).ConfigureAwait(false);
                if (!string.IsNullOrEmpty(encoded)) results.Add(encoded);
            }
            var finalArray = results.ToArray();
            if (!token.IsCancellationRequested)
                manifest.PreviewCache.TryAdd(albumPath, finalArray);
            return finalArray;
        }
        catch
        {
            // Preview thumbnails are strictly best-effort and must never surface blocking errors.
            return [];
        }
        finally
        {
            if (entered)
            {
                try { manifest.PreviewSlots.Release(); }
                catch (ObjectDisposedException) { }
            }
        }
    }

    private const long MaxPreviewSourceBytes = 20L * 1024 * 1024;

    private static async Task<string?> FetchSinglePreviewAsync(IPhoneTransport transport, PhoneFile file, CancellationToken token)
    {
        if (file.Size <= 0 || file.Size > MaxPreviewSourceBytes) return null;
        using var singleTimeout = CancellationTokenSource.CreateLinkedTokenSource(token);
        singleTimeout.CancelAfter(TimeSpan.FromMilliseconds(4500));
        try
        {
            using var buffer = new MemoryStream((int)Math.Min(file.Size, 512 * 1024));
            await transport.Copy(file, buffer, () => { }, singleTimeout.Token).ConfigureAwait(false);
            if (buffer.Length == 0 || singleTimeout.IsCancellationRequested) return null;
            buffer.Position = 0;
            return EncodePreviewDataUrl(buffer, 240);
        }
        catch
        {
            return null;
        }
    }

    internal static bool IsPreviewableImagePath(string relativePath)
    {
        var ext = Path.GetExtension(relativePath);
        return ext.Equals(".jpg", StringComparison.OrdinalIgnoreCase)
            || ext.Equals(".jpeg", StringComparison.OrdinalIgnoreCase)
            || ext.Equals(".png", StringComparison.OrdinalIgnoreCase)
            || ext.Equals(".webp", StringComparison.OrdinalIgnoreCase)
            || ext.Equals(".bmp", StringComparison.OrdinalIgnoreCase)
            || ext.Equals(".gif", StringComparison.OrdinalIgnoreCase);
    }

    internal static PhoneFile[] SelectPreviewCandidates(IEnumerable<(PhoneFile File, bool IsPending)> items, int limit = 3)
    {
        var max = Math.Clamp(limit, 1, 6);
        return items
            .Where(item => item.File.Size > 0 && item.File.Size <= MaxPreviewSourceBytes && IsPreviewableImagePath(item.File.RelativePath))
            .OrderByDescending(item => item.IsPending)
            .ThenByDescending(item => item.File.ModifiedAt)
            .ThenByDescending(item => item.File.CreatedAt)
            .Take(max)
            .Select(item => item.File)
            .ToArray();
    }

    internal static string? EncodePreviewDataUrl(Stream input, int maxEdge = 240)
    {
        try
        {
            if (!input.CanSeek) return null;
            input.Position = 0;
            var contentType = ImagePreviewDecoder.GetContentType(input);
            var decoded = ImagePreviewDecoder.Decode(input, Math.Clamp(maxEdge, 96, 360), contentType, 48_000_000L);
            using var output = new MemoryStream(16 * 1024);
            var encoder = new JpegBitmapEncoder { QualityLevel = 76 };
            encoder.Frames.Add(BitmapFrame.Create(decoded));
            encoder.Save(output);
            if (output.Length == 0) return null;
            return "data:image/jpeg;base64," + Convert.ToBase64String(output.GetBuffer(), 0, (int)output.Length);
        }
        catch
        {
            return null;
        }
    }

    internal PhoneAlbumRemoval RemoveAlbum(string key, bool deleteCopies)
    {
        lock (_gate)
        {
            if (_job is { Finished: false } || _removingAlbum)
                throw new InvalidOperationException(global::IRSnap.InterfaceLanguage.Text("请等待当前手机相册任务结束后再删除。", "Wait for current import to finish before deleting."));
            _removingAlbum = true;
            _manifest?.CancelPreviews();
            _manifest = null;
        }
        try { return PhoneImportStore.RemoveAlbum(key, deleteCopies); }
        finally { lock (_gate) _removingAlbum = false; }
    }

    internal void Cancel()
    {
        lock (_gate)
        {
            _manifest?.CancelPreviews();
            _job?.Cancel();
        }
    }

    private void Begin(string phase, Func<Job, Task> work, bool resetManifest = false, bool wireless = false)
    {
        lock (_gate)
        {
            if (_job is { Finished: false } || _removingAlbum || _wirelessOperation is not null)
                throw new InvalidOperationException(global::IRSnap.InterfaceLanguage.Text("上一次任务正在结束，请稍后重试。", "Finishing previous task. Retry shortly."));
            if (resetManifest)
            {
                _manifest?.CancelPreviews();
                _manifest = null;
            }
            var job = new Job(phase, wireless);
            _job = job;
            _ = Task.Run(async () =>
            {
                try { await work(job); }
                catch (Exception ex)
                {
                    if (job.Token.IsCancellationRequested) job.End(job.UserCancelled ? "cancelled" : "error",
                        job.UserCancelled ? global::IRSnap.InterfaceLanguage.Text("已取消，已完成的文件已保留。", "Canceled. Completed files kept.") : job.ConnectionTimeout);
                    else job.End("error", ex switch
                    {
                        PhoneDisconnectedException or InvalidOperationException or ArgumentException or TimeoutException => ex.Message,
                        System.Runtime.InteropServices.COMException => global::IRSnap.InterfaceLanguage.Text("无法读取 MTP 设备。请解锁手机，选择“文件传输”，重新插线后再试。", "Unlock, select file transfer and reconnect the cable."),
                        _ => global::IRSnap.InterfaceLanguage.Text("手机或目标目录暂时无法访问。请检查连接和磁盘权限后重试。", "Check phone connection and destination permissions.")
                    });
                }
                finally { job.Finish(); }
            });
        }
    }

    private async Task<IPhoneTransport> Open(PhoneScanOptions options, CancellationToken token, Job? job = null)
    {
        if (options.Mode == "mtp") return new WpdPhoneTransport(options.DeviceId);
        var executable = AdbPhoneTransport.ResolveExecutable(_settings.Get(AdbKey));
        var wireless = WirelessAdb.IsWirelessTransport(options.DeviceId);
        var adb = WirelessAdb.ForExecutable(executable);
        var serial = await WirelessAdb.WithTimeout(stop => adb.Serial(options.DeviceId, stop), TimeSpan.FromSeconds(8), token);
        if (serial is null && wireless) throw new PhoneDisconnectedException(WirelessAdb.ConnectionHelp);
        var device = "adb:" + (serial ?? options.DeviceId);
        // An authorized USB transport proves that its old adb device ID and the current hardware serial belong together.
        if (!wireless && serial is not null && options.DeviceId != serial)
            PhoneImportStore.LinkKnownUsbDevice(device, "adb:" + options.DeviceId);
        return new AdbPhoneTransport(executable, options.DeviceId, device, job is null ? null : job.ObserveScan,
            job is null ? null : job.ScanFallback);
    }

    private static PhoneFingerprint Fingerprint(IPhoneTransport transport, PhoneFile file)
        => new(transport.DeviceKey, file.RelativePath, file.Size, file.ModifiedAt);

    private async Task Import(Manifest manifest, HashSet<string> selected, int total, long totalBytes, Job job)
    {
        job.StartImport(total, totalBytes);
        using var transport = await Open(manifest.Options, job.Token);
        if (!string.Equals(transport.DeviceKey, manifest.Device, StringComparison.Ordinal))
            throw new PhoneDisconnectedException(global::IRSnap.InterfaceLanguage.Text("连接的手机已变化，请重新扫描。", "Phone changed. Rescan."));
        var root = _settings.Get(DestinationKey) ?? Path.Combine(DatabaseFactory.DataDirectory, "Phone");
        CheckImportRoot(root);
        var deviceName = PhoneImportRules.FileSegment(manifest.Options.DeviceName);
        var target = DeviceDirectory(root, deviceName, manifest.Device);
        var imported = PhoneImportStore.ReadCompatibleFingerprints(transport.DeviceKey);
        var outstanding = manifest.Pending
            .Where(item => selected.Contains(item.RelativePath[..item.RelativePath.LastIndexOf('/')])).ToHashSet();
        var batch = transport is AdbPhoneTransport && total > 20 ? new List<PhoneFile>() : null;
        // Re-enumerating on import avoids keeping session-local WPD object IDs across disconnections.
        await foreach (var file in transport.Scan(manifest.Options.Downloads, job.Activity, job.Token))
        {
            var fingerprint = Fingerprint(transport, file);
            if (!outstanding.Remove(fingerprint)) continue;
            if (imported.ContainsExisting(fingerprint)) job.AdvanceImport("skipped", file.Size);
            else if (batch is not null) batch.Add(file);
            else await ImportOne(file, job.Token);
        }

        if (batch is { Count: > 0 } && transport is AdbPhoneTransport adb)
        {
            var archiveAvailable = true;
            foreach (var group in AdbTarStream.Group(batch))
            {
                var committed = new HashSet<string>(StringComparer.Ordinal);
                if (archiveAvailable && group.Count > 1)
                {
                    var prepared = new List<PhoneImportStore.ImportedFile>();
                    try
                    {
                        await adb.CopyTar(group, async (file, stream, progress, token) =>
                        {
                            job.BeginFile(file.Album);
                            prepared.Add(await PrepareFile(target, file, Fingerprint(transport, file),
                                (directory, stop) => PhoneImportFiles.Stage(directory, file.Size,
                                    (output, copyToken) => AdbTarStream.CopyEntry(stream, output, progress, copyToken), stop), token));
                            if (prepared.Count >= 24) Commit();
                        }, job.Activity, job.Token);
                        Commit();
                    }
                    catch (Exception ex) when (!job.Token.IsCancellationRequested && IsImportFailure(ex))
                    {
                        archiveAvailable = false;
                    }
                    finally
                    {
                        foreach (var item in prepared) PhoneImportFiles.TryDeleteOwned(item.Path);
                    }

                    void Commit()
                    {
                        job.Token.ThrowIfCancellationRequested();
                        PhoneImportStore.CommitBatch(target, deviceName, prepared);
                        foreach (var item in prepared)
                        {
                            committed.Add(item.Fingerprint.RelativePath);
                            job.AdvanceImport("imported", item.Fingerprint.Size);
                        }
                        prepared.Clear();
                    }
                }
                var remaining = AdbTarStream.Remaining(group, committed);
                await Parallel.ForEachAsync(remaining, new ParallelOptions
                {
                    MaxDegreeOfParallelism = 3,
                    CancellationToken = job.Token
                }, async (file, cancellation) => await ImportOne(file, cancellation));
            }
        }

        foreach (var missing in outstanding)
        {
            job.FileError(missing.RelativePath, global::IRSnap.InterfaceLanguage.Text("扫描后文件已修改或不再可读，请重新扫描。", "File changed or unavailable. Rescan."));
            job.AdvanceImport("failed");
        }
        job.End("complete", global::IRSnap.InterfaceLanguage.Text("导入结束。可在 Phone 中离线浏览已完成的文件。", "Import finished. Browse completed files offline in Phone."));

        async Task ImportOne(PhoneFile file, CancellationToken cancellation)
        {
            job.BeginFile(file.Album);
            PhoneImportStore.ImportedFile? prepared = null;
            try
            {
                prepared = await PrepareFile(target, file, Fingerprint(transport, file),
                    (directory, stop) => transport is AdbPhoneTransport client
                        ? PhoneImportFiles.StagePull(directory, file.Size, (path, token) => client.Pull(file, path, job.Activity, token), stop)
                        : PhoneImportFiles.Stage(directory, file.Size, (stream, token) => transport.Copy(file, stream, job.Activity, token), stop),
                    cancellation);
                cancellation.ThrowIfCancellationRequested();
                PhoneImportStore.CommitBatch(target, deviceName, [prepared]);
                prepared = null;
                job.AdvanceImport("imported", file.Size);
            }
            catch (PhoneDisconnectedException) { throw; }
            catch (Exception) when (cancellation.IsCancellationRequested) { cancellation.ThrowIfCancellationRequested(); }
            catch (Exception ex) when (IsImportFailure(ex))
            {
                job.FileError(file.RelativePath, ex is IOException && ex.Message is ("相册路径过长。" or "图片无法解码。" or "同名文件过多。" or "Album path too long." or "Image decoding failed." or "Too many duplicate names.")
                    ? ex.Message : global::IRSnap.InterfaceLanguage.Text("无法完整导入，请检查文件、目标路径或磁盘空间。", "Check files, destination and free space."));
                job.AdvanceImport("failed");
            }
            finally
            {
                if (prepared is not null) PhoneImportFiles.TryDeleteOwned(prepared.Path);
            }
        }
    }

    private static bool IsImportFailure(Exception ex) => ex is IOException or UnauthorizedAccessException or ArgumentException
        or InvalidOperationException or Microsoft.Data.Sqlite.SqliteException or NotSupportedException or FormatException
        or TimeoutException or InvalidDataException;

    internal async Task<PhoneImportStore.ImportedFile> PrepareFile(string root, PhoneFile file,
        PhoneFingerprint fingerprint, Func<string, CancellationToken, Task<string>> stage, CancellationToken cancellation)
    {
        var parts = file.RelativePath.Split('/').Select(part => PhoneImportRules.FileSegment(part)).ToArray();
        var directory = Path.Combine(root, Path.Combine(parts[..^1]));
        if (directory.Length > 760) throw new IOException(global::IRSnap.InterfaceLanguage.Text("相册路径过长。", "Album path too long."));
        var name = parts[^1];
        var extension = Path.GetExtension(name).ToLowerInvariant();
        var pending = await stage(directory, cancellation);
        string? moved = null;
        var prepared = false;
        try
        {
            var embedded = GalleryAssetTimes.ValidTime(PhoneCaptureMetadata.Read(pending, extension));
            var modified = GalleryAssetTimes.ValidMilliseconds(file.ModifiedAt);
            var created = GalleryAssetTimes.ValidMilliseconds(file.CreatedAt);
            var capture = GalleryAssetTimes.Choose(embedded, created, modified);
            var captured = DateTimeOffset.FromUnixTimeMilliseconds(capture ?? 0);
            if ((modified ?? created ?? embedded) is long supplied)
                File.SetLastWriteTimeUtc(pending, DateTimeOffset.FromUnixTimeMilliseconds(supplied).UtcDateTime);
            if (created is long birth) File.SetCreationTimeUtc(pending, DateTimeOffset.FromUnixTimeMilliseconds(birth).UtcDateTime);
            cancellation.ThrowIfCancellationRequested();
            for (var attempt = 0; attempt < 100; attempt++)
            {
                var leaf = attempt == 0 ? name : Path.GetFileNameWithoutExtension(name) + "~" +
                    PhoneImportRules.StableSuffix(fingerprint.ToString() + ":" + attempt) + extension;
                var destination = Path.Combine(directory, leaf);
                try { File.Move(pending, destination); moved = destination; break; }
                catch (IOException) when (File.Exists(destination) || Directory.Exists(destination)) { }
            }
            if (moved is null) throw new IOException(global::IRSnap.InterfaceLanguage.Text("同名文件过多。", "Too many duplicate names."));
            cancellation.ThrowIfCancellationRequested();
            var (width, height) = dimensions(moved);
            if ((extension is ".jpg" or ".jpeg" or ".png" or ".gif" or ".bmp" or ".tif" or ".tiff") &&
                (width is null or <= 0 || height is null or <= 0) && !PhoneImportRules.HasWebpSignature(moved))
                throw new IOException(global::IRSnap.InterfaceLanguage.Text("图片无法解码。", "Image decoding failed."));
            prepared = true;
            return new PhoneImportStore.ImportedFile(moved, fingerprint, captured, width, height);
        }
        finally
        {
            PhoneImportFiles.TryDeleteOwned(pending);
            if (!prepared && moved is not null) PhoneImportFiles.TryDeleteOwned(moved);
        }
    }

    internal static void CheckImportRoot(string root)
    {
        PhoneImportFiles.RejectLinks(root);
        var full = Path.GetFullPath(root);
        var defaultRoot = Path.Combine(DatabaseFactory.DataDirectory, "Phone");
        if (!full.Equals(defaultRoot, StringComparison.OrdinalIgnoreCase) &&
            MissingLibraryIndex.ContainsPath(DatabaseFactory.DataDirectory, full))
            throw new IOException(global::IRSnap.InterfaceLanguage.Text("请选择数据目录以外的位置，或使用默认 Phone 路径。", "Choose a location outside app data or use the default Phone folder."));
        var phoneIds = PhoneImportStore.ReadFolderIds();
        if (new LibraryRepository().GetFolders().Any(folder => !phoneIds.Contains(folder.Id) &&
            (MissingLibraryIndex.ContainsPath(folder.Path, full) || MissingLibraryIndex.ContainsPath(full, folder.Path))))
            throw new IOException(global::IRSnap.InterfaceLanguage.Text("导入目标不能与已登记的原始素材目录重叠。", "Destination overlaps a source folder."));
    }

    internal static string DeviceDirectory(string root, string name, string device)
    {
        PhoneImportFiles.RejectLinks(root);
        var owner = PhoneImportRules.StableSuffix(device);
        foreach (var leaf in new[] { name, name + "~" + owner })
        {
            var directory = Path.Combine(root, leaf);
            PhoneImportFiles.RejectLinks(directory);
            var marker = Path.Combine(directory, ".ir-phone-owner");
            if (File.Exists(marker))
            {
                PhoneImportFiles.RejectLinks(marker);
                if (new FileInfo(marker).Length == owner.Length && File.ReadAllText(marker) == owner) return directory;
                continue;
            }
            if (Directory.Exists(directory) && Directory.EnumerateFileSystemEntries(directory).Any()) continue;
            Directory.CreateDirectory(directory);
            using var stream = new FileStream(marker, FileMode.CreateNew, FileAccess.Write, FileShare.Read);
            using var writer = new StreamWriter(stream);
            writer.Write(owner);
            return directory;
        }
        throw new IOException(global::IRSnap.InterfaceLanguage.Text("目标设备目录已被占用。请另选导入位置。", "Destination in use. Choose another."));
    }

    private sealed class Manifest(
        PhoneScanOptions options,
        string device,
        PhoneAlbum[] albums,
        HashSet<PhoneFingerprint> pending,
        IReadOnlyDictionary<string, PhoneFile[]> previewCandidates)
    {
        private readonly CancellationTokenSource _previewCts = new();
        internal PhoneScanOptions Options { get; } = options;
        internal string Device { get; } = device;
        internal PhoneAlbum[] Albums { get; } = albums;
        internal HashSet<PhoneFingerprint> Pending { get; } = pending;
        internal IReadOnlyDictionary<string, PhoneFile[]> PreviewCandidates { get; } = previewCandidates;
        internal ConcurrentDictionary<string, string[]> PreviewCache { get; } = new(StringComparer.Ordinal);
        internal SemaphoreSlim PreviewSlots { get; } = new(options.Mode == "mtp" ? 1 : 2, options.Mode == "mtp" ? 1 : 2);
        internal CancellationToken PreviewToken => _previewCts.Token;

        internal void CancelPreviews()
        {
            try { _previewCts.Cancel(); }
            catch (ObjectDisposedException) { }
        }
    }

    private sealed class AlbumBuilder
    {
        internal int Total;
        internal int Pending;
        internal long Bytes;
        private readonly List<(PhoneFile File, bool IsPending)> _previewPool = new(8);

        internal void RecordPreviewCandidate(PhoneFile file, bool isPending)
        {
            if (file.Size <= 0 || file.Size > MaxPreviewSourceBytes || !IsPreviewableImagePath(file.RelativePath))
                return;
            // Keep at most 6 top candidates in memory (prefer pending + newest ModifiedAt) with O(1) scan overhead.
            if (_previewPool.Count < 6)
            {
                _previewPool.Add((file, isPending));
                return;
            }
            var worstIdx = 0;
            for (var i = 1; i < _previewPool.Count; i++)
            {
                var cur = _previewPool[i];
                var worst = _previewPool[worstIdx];
                if ((cur.IsPending == worst.IsPending && cur.File.ModifiedAt < worst.File.ModifiedAt)
                    || (!cur.IsPending && worst.IsPending))
                    worstIdx = i;
            }
            var weakest = _previewPool[worstIdx];
            if ((isPending && !weakest.IsPending) || (isPending == weakest.IsPending && file.ModifiedAt > weakest.File.ModifiedAt))
                _previewPool[worstIdx] = (file, isPending);
        }

        internal PhoneFile[] BuildPreviewCandidates(int limit) => SelectPreviewCandidates(_previewPool, limit);
    }

    private sealed class Job
    {
        private readonly object _gate = new();
        private readonly CancellationTokenSource _stop = new(TimeSpan.FromSeconds(45));
        private readonly List<string> _errors = [];
        private PhoneJobState _state;
        private int _observed;
        private string _observedAlbum = "";
        private volatile bool _finished;
        internal bool Finished => _finished;
        internal bool UserCancelled => _userCancelled;
        private volatile bool _userCancelled;

        internal string ConnectionTimeout { get; }

        internal Job(string phase, bool wireless)
        {
            ConnectionTimeout = wireless ? WirelessAdb.ConnectionHelp : global::IRSnap.InterfaceLanguage.Text("手机长时间无响应。请解锁、重新连接后再试。", "Phone unresponsive. Unlock and reconnect.");
            _state = new PhoneJobState(phase, "", 0, 0, 0, 0, 0, "", null, []);
        }
        internal CancellationToken Token => _stop.Token;

        internal PhoneJobState Snapshot()
        {
            lock (_gate)
            {
                if (!Finished && (UserCancelled || _stop.IsCancellationRequested) && _state.Phase is "scanning" or "importing")
                    return _state with { Phase = UserCancelled ? "cancelled" : "error",
                        Message = UserCancelled ? global::IRSnap.InterfaceLanguage.Text("已取消，已完成的文件会保留。", "Canceled. Completed files kept.") : ConnectionTimeout,
                        Errors = _errors.ToArray() };
                if (_state.Phase == "scanning" && _observed > _state.Completed)
                    return _state with { Album = _observedAlbum, Completed = _observed, Errors = _errors.ToArray() };
                return _state with { Errors = _errors.ToArray() };
            }
        }

        internal void Activity()
        {
            if (!_stop.IsCancellationRequested) _stop.CancelAfter(TimeSpan.FromSeconds(45));
        }
        internal void Cancel()
        {
            lock (_gate)
            {
                if (Finished) return;
                _userCancelled = true;
                _ = _stop.CancelAsync();
            }
        }
        internal void Finish() { lock (_gate) { _finished = true; _stop.Dispose(); } }
        internal void ObserveScan(PhoneFile file)
        {
            lock (_gate)
            {
                _observed++;
                _observedAlbum = file.Album;
            }
        }
        internal void ScanFallback()
        {
            lock (_gate)
            {
                _observed = 0;
                _observedAlbum = "";
                _state = _state with { Message = global::IRSnap.InterfaceLanguage.Text("批量扫描未完成，已切换至逐目录扫描。", "Scanning folders individually.") };
            }
        }
        internal void AdvanceScan(string album)
        {
            lock (_gate) _state = _state with { Album = album, Completed = _state.Completed + 1 };
        }
        internal void ScanComplete(PhoneAlbum[] albums)
        {
            lock (_gate) _state = _state with { Phase = "scanned", Albums = albums,
                Message = albums.Length == 0 ? global::IRSnap.InterfaceLanguage.Text("白名单目录中没有可导入的媒体。请解锁手机并确认内部存储可读。", "No supported media found. Unlock and check storage.") : "" };
        }
        internal void StartImport(int total, long totalBytes) { lock (_gate) _state = _state with { Total = total, TotalBytes = totalBytes, ImportedBytes = 0 }; }
        internal void BeginFile(string album) { lock (_gate) _state = _state with { Album = album }; }
        internal void FileError(string path, string reason)
        {
            lock (_gate)
            {
                if (_errors.Count < 100) _errors.Add(path + " · " + reason);
                _state = _state with { Failed = _state.Failed + 1 };
            }
        }
        internal void AdvanceImport(string kind, long bytes = 0)
        {
            lock (_gate) _state = _state with
            {
                Completed = _state.Completed + 1,
                Imported = _state.Imported + (kind == "imported" ? 1 : 0),
                Skipped = _state.Skipped + (kind == "skipped" ? 1 : 0),
                ImportedBytes = _state.ImportedBytes + (kind == "imported" && bytes > 0 ? bytes : 0)
            };
        }
        internal void End(string phase, string message)
        {
            lock (_gate) _state = _state with { Phase = phase, Message = message };
        }
    }
}
