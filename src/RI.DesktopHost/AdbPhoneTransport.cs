using System.Diagnostics;
using System.Globalization;
using System.IO;
using System.Runtime.CompilerServices;
using System.Text;

namespace RI.DesktopHost;

internal sealed record PhoneDevice(string Id, string Name, string State);
internal sealed record PhoneFile(string Id, string RelativePath, long Size, long ModifiedAt, long CreatedAt)
{
    internal string Album => RelativePath[..RelativePath.LastIndexOf('/')];
}
internal sealed class PhoneDisconnectedException(string message) : IOException(message);

internal interface IPhoneTransport : IDisposable
{
    string DeviceKey { get; }
    IAsyncEnumerable<PhoneFile> Scan(bool downloads, Action activity, CancellationToken cancellation);
    Task Copy(PhoneFile file, Stream destination, Action activity, CancellationToken cancellation);
}

internal sealed class AdbPhoneTransport(string executable, string serial, string deviceKey,
    Action<PhoneFile>? observed = null, Action? useFallback = null) : IPhoneTransport
{
    public string DeviceKey => deviceKey;

    internal static string ResolveExecutable(string? preference)
    {
        if (!string.IsNullOrWhiteSpace(preference))
        {
            var path = Path.GetFullPath(preference);
            if (Path.GetFileName(path).Equals("adb.exe", StringComparison.OrdinalIgnoreCase) && File.Exists(path)) return path;
            throw new InvalidOperationException(global::IRSnap.InterfaceLanguage.Text("指定的 adb.exe 不可用。请选择 Android SDK Platform-Tools 中的 adb.exe。", "Choose adb.exe from Android SDK Platform-Tools."));
        }

        if (EmbeddedAdb.Available) return EmbeddedAdb.EnsureInstalled();

        // Distribution builds use an SDK installed by the device owner.
        foreach (var root in new[] { Environment.GetEnvironmentVariable("ANDROID_HOME"),
            Environment.GetEnvironmentVariable("ANDROID_SDK_ROOT"),
            Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "Android", "Sdk") })
        {
            if (string.IsNullOrWhiteSpace(root) || !Path.IsPathFullyQualified(root)) continue;
            var local = Path.Combine(root, "platform-tools", "adb.exe");
            if (File.Exists(local)) return local;
        }

        foreach (var directory in (Environment.GetEnvironmentVariable("PATH") ?? "").Split(Path.PathSeparator))
        {
            var location = directory.Trim().Trim('"');
            if (!Path.IsPathFullyQualified(location)) continue;
            var path = Path.Combine(location, "adb.exe");
            if (File.Exists(path)) return path;
        }
        throw new InvalidOperationException(global::IRSnap.InterfaceLanguage.Text("未找到 adb.exe。请在导入面板选择本机 Platform-Tools 的 adb.exe，或将其目录加入 PATH。", "ADB missing. Select adb.exe in Platform-Tools or add it to PATH."));
    }

    internal static async Task<PhoneDevice[]> ListDevices(string executable, CancellationToken cancellation)
    {
        using var process = Start(executable, "devices", "-l");
        using var stop = cancellation.Register(() => Stop(process));
        var errors = process.StandardError.ReadToEndAsync(cancellation);
        var output = await process.StandardOutput.ReadToEndAsync(cancellation);
        await Complete(process, errors, cancellation);
        return ParseDevices(output);
    }

    internal static PhoneDevice[] ParseDevices(string output) => output.Split('\n')
            .Select(line => line.Trim().Split((char[]?)null, StringSplitOptions.RemoveEmptyEntries))
            .Where(parts => parts.Length >= 2 && parts[0] is not ("List" or "*"))
            .Select(parts => new PhoneDevice(parts[0],
                parts.Skip(2).FirstOrDefault(part => part.StartsWith("model:", StringComparison.Ordinal))?[6..] ?? parts[0],
                parts[1] == "device" ? "ready" : parts[1])).ToArray();

    public IAsyncEnumerable<PhoneFile> Scan(bool downloads, Action activity, CancellationToken cancellation)
        => AdbBatchScan.Choose(
            () => TryScanBatch(downloads, activity, cancellation),
            () => ScanLegacy(downloads, activity, cancellation), cancellation);

    private async Task<List<PhoneFile>?> TryScanBatch(bool downloads, Action activity, CancellationToken token)
    {
        var command = "sh -c " + Quote(AdbBatchScan.Script.ReplaceLineEndings("\n")) + " sh DCIM Pictures Movies" + (downloads ? " Download" : "");
        var items = await TryBatchProcess(executable, ["-s", serial, "shell", "-T", command], downloads,
            activity, TimeSpan.FromSeconds(5), token, WirelessAdb.IsWirelessTransport(serial), observed);
        if (items is null) useFallback?.Invoke();
        return items;
    }

    internal static async Task<List<PhoneFile>?> TryBatchProcess(string executable, string[] arguments,
        bool downloads, Action activity, TimeSpan firstRecord, CancellationToken token, bool wireless,
        Action<PhoneFile>? observed = null)
    {
        try
        {
            return await RunScanProcess(executable, arguments,
                (output, progress, stop) => AdbBatchScan.Read(output, downloads, progress, stop, observed),
                activity, firstRecord, token, wireless);
        }
        catch (IOException ex) when (ex is not PhoneDisconnectedException && !token.IsCancellationRequested)
        {
            // A deadline or unsupported shell syntax falls back after this client's process tree is gone.
            return null;
        }
    }

    internal static async Task<List<PhoneFile>?> RunScanProcess(
        string executable, string[] arguments, Func<Stream, Action, CancellationToken, Task<List<PhoneFile>?>> read,
        Action activity, TimeSpan firstRecord, CancellationToken token, bool wireless = false)
    {
        token.ThrowIfCancellationRequested();
        using var total = CancellationTokenSource.CreateLinkedTokenSource(token);
        total.CancelAfter(TimeSpan.FromSeconds(120));
        using var idle = CancellationTokenSource.CreateLinkedTokenSource(total.Token);
        idle.CancelAfter(firstRecord);
        using var process = Start(executable, arguments);
        using var kill = idle.Token.Register(() => Stop(process));
        var error = process.StandardError.ReadToEndAsync(idle.Token);
        var result = read(process.StandardOutput.BaseStream, () =>
        {
            if (idle.IsCancellationRequested) return;
            idle.CancelAfter(TimeSpan.FromSeconds(15));
            activity();
        }, idle.Token);
        try
        {
            var files = await result.WaitAsync(idle.Token);
            if (files is null && !process.HasExited) return null;
            await Complete(process, error, idle.Token, wireless);
            return files;
        }
        catch (Exception) when (idle.IsCancellationRequested)
        {
            token.ThrowIfCancellationRequested();
            throw new IOException(global::IRSnap.InterfaceLanguage.Text("ADB 扫描没有收到有效记录，或扫描停滞超时。", "ADB scan stalled or returned no items."));
        }
        finally
        {
            // Do not leave a client waiting on a pipe after a parser rejection, timeout or cancellation.
            Stop(process);
            try
            {
                await process.WaitForExitAsync().WaitAsync(TimeSpan.FromSeconds(2));
                try { await Task.WhenAll((Task)result, error).WaitAsync(TimeSpan.FromSeconds(2)); }
                catch (Exception) when (result.IsCompleted && error.IsCompleted) { }
            }
            catch (TimeoutException) when (token.IsCancellationRequested)
            {
                token.ThrowIfCancellationRequested();
            }
        }
    }

    private async IAsyncEnumerable<PhoneFile> ScanLegacy(bool downloads, Action activity,
        [EnumeratorCancellation] CancellationToken cancellation)
    {
        // One root per call. NUL fields preserve filenames containing line breaks on older ROMs.
        const string script = """
            cd /storage/emulated/0 || exit 41
            [ -d "$1" ] || exit 0
            find "$1" \( -type d \( -name '.*' -o -iname 'cache' -o -exec sh -c 'test -e "$1/.nomedia"' sh {} \; \) -prune \) -o \
              -type f -exec sh -c 'for p; do
                info=$(stat -c "%s %Y" -- "$p" 2>/dev/null) || continue
                printf "%s\000%s\000" "$p" "$info"
              done' sh {} +
            """;
        foreach (var root in downloads ? new[] { "DCIM", "Pictures", "Movies", "Download" } : ["DCIM", "Pictures", "Movies"])
        {
            var command = "sh -c " + Quote(script.ReplaceLineEndings("\n")) + " sh " + root;
            var files = await RunScanProcess(executable, ["-s", serial, "exec-out", command],
                (output, progress, token) => ReadLegacy(output, downloads, progress, token),
                activity, TimeSpan.FromSeconds(12), cancellation, WirelessAdb.IsWirelessTransport(serial));
            foreach (var file in files ?? []) yield return file;
        }
    }

    private async Task<List<PhoneFile>?> ReadLegacy(Stream input, bool downloads, Action progress, CancellationToken token)
    {
        var buffer = new byte[64 * 1024];
        using var field = new MemoryStream();
        var files = new List<PhoneFile>();
        string? path = null;
        int read;
        while ((read = await input.ReadAsync(buffer, token)) != 0)
        {
            for (var index = 0; index < read; index++)
            {
                if (buffer[index] != 0)
                {
                    if (field.Length >= 64 * 1024) throw new IOException(global::IRSnap.InterfaceLanguage.Text("手机返回的文件路径过长。", "Phone path too long."));
                    field.WriteByte(buffer[index]);
                    continue;
                }
                var value = Encoding.UTF8.GetString(field.GetBuffer(), 0, checked((int)field.Length));
                field.SetLength(0);
                if (path is null) { path = value; continue; }
                var parts = value.Split(' ', StringSplitOptions.RemoveEmptyEntries);
                if (parts.Length == 2 && long.TryParse(parts[0], NumberStyles.None, CultureInfo.InvariantCulture, out var size)
                    && long.TryParse(parts[1], NumberStyles.Integer, CultureInfo.InvariantCulture, out var seconds))
                {
                    progress();
                    if (size > 0 && PhoneImportRules.AllowMediaPath(path, downloads))
                    {
                        var file = new PhoneFile("/storage/emulated/0/" + path, path, size,
                            seconds is >= 0 and <= 253402300799L ? seconds * 1000 : 0, 0);
                        files.Add(file);
                        observed?.Invoke(file);
                    }
                }
                path = null;
            }
        }
        if (path is not null || field.Length != 0) throw new IOException(global::IRSnap.InterfaceLanguage.Text("分目录扫描收到截断的数据。", "Incomplete folder listing."));
        return files;
    }

    public async Task Copy(PhoneFile file, Stream destination, Action activity, CancellationToken cancellation)
    {
        using var process = Start(executable, "-s", serial, "exec-out", "cat -- " + Quote(file.Id));
        using var stop = cancellation.Register(() => Stop(process));
        var errors = process.StandardError.ReadToEndAsync(cancellation);
        var buffer = new byte[256 * 1024];
        var input = process.StandardOutput.BaseStream;
        int read;
        while ((read = await input.ReadAsync(buffer, cancellation)) > 0)
        {
            await destination.WriteAsync(buffer.AsMemory(0, read), cancellation);
            activity();
        }
        await Complete(process, errors, cancellation, WirelessAdb.IsWirelessTransport(serial));
    }

    internal async Task Pull(PhoneFile file, string destination, Action activity, CancellationToken token)
    {
        token.ThrowIfCancellationRequested();
        using var process = Start(executable, "-s", serial, "pull", file.Id, destination);
        using var stop = token.Register(() => Stop(process));
        var errors = process.StandardError.ReadToEndAsync(token);
        var drain = process.StandardOutput.BaseStream.CopyToAsync(Stream.Null, token);
        var exit = process.WaitForExitAsync(token);
        var bytes = 0L;
        try
        {
            while (await Task.WhenAny(exit, Task.Delay(350, token)) != exit)
            {
                token.ThrowIfCancellationRequested();
                var length = new FileInfo(destination).Length;
                if (length > file.Size) throw new IOException(global::IRSnap.InterfaceLanguage.Text("手机文件已变化，请重新扫描。", "File changed on phone. Scan again."));
                if (length > bytes) { bytes = length; activity(); }
            }
            await Complete(process, errors, token, WirelessAdb.IsWirelessTransport(serial));
            await drain;
        }
        finally
        {
            Stop(process);
            await process.WaitForExitAsync().WaitAsync(TimeSpan.FromSeconds(2));
            try { await Task.WhenAll(drain, errors).WaitAsync(TimeSpan.FromSeconds(2)); }
            catch (OperationCanceledException) when (token.IsCancellationRequested) { }
        }
    }

    internal async Task CopyTar(IReadOnlyList<PhoneFile> files,
        Func<PhoneFile, Stream, Action, CancellationToken, Task> consume, Action activity, CancellationToken token)
    {
        var command = "cd /storage/emulated/0 && tar -cf - -- " +
            string.Join(' ', files.Select(file => Quote(file.RelativePath)));
        using var idle = CancellationTokenSource.CreateLinkedTokenSource(token);
        idle.CancelAfter(TimeSpan.FromSeconds(12));
        using var process = Start(executable, "-s", serial, "exec-out", command);
        using var stop = idle.Token.Register(() => Stop(process));
        var errors = process.StandardError.ReadToEndAsync(idle.Token);
        void Progress()
        {
            if (!idle.IsCancellationRequested) idle.CancelAfter(TimeSpan.FromSeconds(18));
            activity();
        }
        try
        {
            var output = process.StandardOutput.BaseStream;
            await AdbTarStream.Read(output, files, (file, data) => consume(file, data, Progress, idle.Token), Progress, idle.Token);
            // tar may pad the final record; drain the pipe before waiting for the CLI to exit.
            await output.CopyToAsync(Stream.Null, idle.Token);
            await Complete(process, errors, idle.Token, WirelessAdb.IsWirelessTransport(serial));
        }
        catch (Exception) when (idle.IsCancellationRequested && !token.IsCancellationRequested)
        {
            throw new IOException(global::IRSnap.InterfaceLanguage.Text("ADB tar 传输长时间未收到数据，正在切换为逐文件传输。", "ADB transfer stalled. Switching to individual files."));
        }
        finally
        {
            Stop(process);
            try
            {
                await process.WaitForExitAsync().WaitAsync(TimeSpan.FromSeconds(2));
                await errors.WaitAsync(TimeSpan.FromSeconds(2));
            }
            catch (OperationCanceledException) when (idle.IsCancellationRequested) { }
        }
    }

    private static string Quote(string value) => "'" + value.Replace("'", "'\\''", StringComparison.Ordinal) + "'";

    internal static async Task<AdbCommandResult> RunCommand(string executable, string[] args, string? stdin, CancellationToken token)
    {
        token.ThrowIfCancellationRequested();
        if (stdin is not null && stdin.Any(ch => !char.IsAscii(ch) || char.IsControl(ch)))
            throw new ArgumentException(global::IRSnap.InterfaceLanguage.Text("ADB 配对输入必须为单行 ASCII。", "Use one line of ASCII for ADB pairing."));
        using var process = Start(executable, stdin is not null, args);
        using var stop = token.Register(() => Stop(process, entireTree: false));
        var output = process.StandardOutput.ReadToEndAsync(token);
        var error = process.StandardError.ReadToEndAsync(token);
        try
        {
            if (stdin is not null)
            {
                // adb reads one line from stdin. Use LF even when the Windows CRT uses binary stdin.
                await process.StandardInput.WriteAsync((stdin + "\n").AsMemory(), token);
                process.StandardInput.Close();
            }
            await process.WaitForExitAsync(token);
            return new AdbCommandResult(process.ExitCode, await output, await error);
        }
        finally
        {
            Stop(process, entireTree: false);
            await process.WaitForExitAsync().WaitAsync(TimeSpan.FromSeconds(2));
            try { await Task.WhenAll(output, error).WaitAsync(TimeSpan.FromSeconds(2)); }
            catch (OperationCanceledException) when (token.IsCancellationRequested) { }
        }
    }

    private static Process Start(string executable, params string[] args) => Start(executable, false, args);

    private static Process Start(string executable, bool redirectInput, string[] args)
    {
        var info = new ProcessStartInfo(executable)
        {
            UseShellExecute = false, CreateNoWindow = true,
            RedirectStandardOutput = true, RedirectStandardError = true, RedirectStandardInput = redirectInput,
            StandardErrorEncoding = Encoding.UTF8, StandardOutputEncoding = Encoding.UTF8,
            StandardInputEncoding = redirectInput ? Encoding.ASCII : null
        };
        foreach (var arg in args) info.ArgumentList.Add(arg);
        return Process.Start(info) ?? throw new IOException(global::IRSnap.InterfaceLanguage.Text("无法启动 adb.exe。", "Couldn’t start adb.exe."));
    }

    private static void Stop(Process process, bool entireTree = true)
    {
        try { if (!process.HasExited) process.Kill(entireProcessTree: entireTree); }
        catch (Exception ex) when (ex is InvalidOperationException or System.ComponentModel.Win32Exception) { }
    }

    private static async Task Complete(Process process, Task<string> errors, CancellationToken token, bool wireless = false)
    {
        await process.WaitForExitAsync(token);
        var error = await errors;
        token.ThrowIfCancellationRequested();
        if (wireless && process.ExitCode != 41 &&
            (error.Contains("unauthorized", StringComparison.OrdinalIgnoreCase) ||
             error.Contains("offline", StringComparison.OrdinalIgnoreCase) ||
             error.Contains("not found", StringComparison.OrdinalIgnoreCase) && error.Contains("device", StringComparison.OrdinalIgnoreCase) ||
             error.Contains("transport", StringComparison.OrdinalIgnoreCase) ||
             error.Contains("closed", StringComparison.OrdinalIgnoreCase) ||
             error.Contains("protocol fault", StringComparison.OrdinalIgnoreCase) ||
             error.Contains("broken pipe", StringComparison.OrdinalIgnoreCase)))
            throw new PhoneDisconnectedException(WirelessAdb.ConnectionHelp);
        if (process.ExitCode == 0) return;
        if (wireless && process.ExitCode == 41)
            throw new PhoneDisconnectedException(global::IRSnap.InterfaceLanguage.Text("无法读取手机内部存储。请解锁手机并确认无线调试仍开启。", "Unlock the phone and check wireless debugging."));
        if (error.Contains("unauthorized", StringComparison.OrdinalIgnoreCase))
            throw new PhoneDisconnectedException(global::IRSnap.InterfaceLanguage.Text("ADB 尚未授权。请解锁手机，在弹窗中允许 USB 调试。", "Unlock the phone and authorize USB debugging."));
        if (process.ExitCode == 41 || error.Contains("offline", StringComparison.OrdinalIgnoreCase) ||
            error.Contains("device not found", StringComparison.OrdinalIgnoreCase) ||
            error.Contains("no devices", StringComparison.OrdinalIgnoreCase) ||
            error.Contains("closed", StringComparison.OrdinalIgnoreCase))
            throw new PhoneDisconnectedException(global::IRSnap.InterfaceLanguage.Text("无法读取手机内部存储。请重新连接数据线、解锁手机，并检查 USB 调试授权。", "Reconnect the cable, unlock and check USB debugging."));
        throw new IOException(global::IRSnap.InterfaceLanguage.Text("ADB 未能读取这个文件或目录。请检查连接后重试。", "ADB couldn’t read this item. Check the connection."));
    }

    public void Dispose() { }
}
