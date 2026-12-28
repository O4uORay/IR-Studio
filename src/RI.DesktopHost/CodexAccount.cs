using System.Diagnostics;
using System.IO;
using System.Security.Cryptography;
using System.Text;

namespace RI.DesktopHost;

/// <summary>IR's own Codex app-server profile. The CLI owns sign-in, credentials and logout.</summary>
internal sealed class CodexAccount : IIrAccount, ILocalClient
{
    private readonly string _home;
    private readonly CancellationTokenSource _lifetime = new();
    private readonly SemaphoreSlim _gate = new(1, 1);
    private readonly CancellationToken _stop;
    internal CodexAccount(string root)
    {
        _home = Path.Combine(Path.GetFullPath(root), "codex");
        _stop = _lifetime.Token;
    }

    public ClientLocator Locator {get;set;}=new("codex");
    public bool Available => Locator.Available;
    public Task<AccountInfo> CheckAsync(CancellationToken ct) =>
        RunAsync(TimeSpan.FromSeconds(40), static (rpc, cancel) => rpc.AccountAsync(cancel), ct);
    public Task<AccountInfo> LoginAsync(Action<string> notice, CancellationToken ct) =>
        RunAsync(TimeSpan.FromMinutes(5), (rpc, cancel) => rpc.LoginAsync(OpenBrowser, notice, cancel), ct);
    public Task LogoutAsync(CancellationToken ct) =>
        RunAsync(TimeSpan.FromSeconds(25), static (rpc, cancel) => rpc.LogoutAsync(cancel), ct);
    public Task<string> AskAsync(AccountRequest request, CancellationToken ct) =>
        RunAsync(TimeSpan.FromMinutes(4), (rpc, cancel) => rpc.AskAsync(request, cancel), ct);

    private static void OpenBrowser(Uri uri)
    {
        // The only intentionally visible launch, reached after the user clicks sign-in.
        using var opener = Process.Start(new ProcessStartInfo(uri.AbsoluteUri) { UseShellExecute = true });
    }

    private Process Start()
    {
        using var file=Locator.OpenTrusted();
        var cli=file.Name;
        var work = Path.Combine(_home, "empty");
        var temp = Path.Combine(_home, "tmp");
        foreach (var dir in new[] { _home, work, temp })
        {
            var meta = Directory.CreateDirectory(dir);
            if (meta.Attributes.HasFlag(FileAttributes.ReparsePoint)) throw new IOException();
        }
        var start = new ProcessStartInfo(cli)
        {
            UseShellExecute = false, WorkingDirectory = work, CreateNoWindow = true,
            WindowStyle = ProcessWindowStyle.Hidden, RedirectStandardInput = true,
            RedirectStandardOutput = true, RedirectStandardError = true,
            StandardInputEncoding = new UTF8Encoding(false), StandardOutputEncoding = new UTF8Encoding(false, true)
        };
        // In particular, never inherit API keys, token overrides, plugin paths or provider endpoints.
        start.Environment.Clear();
        foreach (var key in new[] { "SystemRoot", "WINDIR", "USERPROFILE", "LOCALAPPDATA", "APPDATA", "PROGRAMFILES", "PROGRAMDATA", "COMSPEC", "PATHEXT" })
            if (Environment.GetEnvironmentVariable(key) is string value) start.Environment[key] = value;
        start.Environment["PATH"] = Environment.SystemDirectory;
        start.Environment["CODEX_HOME"] = _home;
        start.Environment["TEMP"] = start.Environment["TMP"] = temp;
        foreach (var arg in new[] {
            "app-server", "--listen", "stdio://", "--forced-login-method", "chatgpt",
            "-c", "cli_auth_credentials_store=\"keyring\"", "-c", "model_provider=\"openai\"",
            "-c", "analytics.enabled=false", "-c", "check_for_update_on_startup=false", "-c", "web_search=\"disabled\""
        }) start.ArgumentList.Add(arg);
        return Process.Start(start) ?? throw new IOException();
    }

    private async Task<T> RunAsync<T>(TimeSpan timeout, Func<CodexAccountProtocol, CancellationToken, Task<T>> task, CancellationToken ct)
    {
        using var linked = CancellationTokenSource.CreateLinkedTokenSource(_stop, ct);
        linked.CancelAfter(timeout);
        var cancel = linked.Token;
        await _gate.WaitAsync(cancel).ConfigureAwait(false);
        try
        {
            // WinVerifyTrust and disk access never occupy the WPF dispatcher.
            using var process = await Task.Run(Start, cancel).ConfigureAwait(false);
            try
            {
                _ = process.StandardError.BaseStream.CopyToAsync(Stream.Null, cancel);
                var rpc = new CodexAccountProtocol(process.StandardOutput, process.StandardInput);
                await rpc.StartAsync(cancel).ConfigureAwait(false);
                return await task(rpc, cancel).ConfigureAwait(false);
            }
            finally
            {
                try
                {
                    process.StandardInput.Close();
                    if (!process.WaitForExit(1200)) process.Kill(true);
                }
                catch (Exception ex) when (ex is InvalidOperationException or IOException or System.ComponentModel.Win32Exception)
                { try { if (!process.HasExited) process.Kill(true); } catch { } }
            }
        }
        catch (OperationCanceledException) when (!ct.IsCancellationRequested && !_stop.IsCancellationRequested)
        { throw new TimeoutException(global::IRSnap.InterfaceLanguage.Text("Codex 等待超时，请在 IR 里重试。", "Codex timed out. Try again in IR.")); }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException or CryptographicException
            or System.ComponentModel.Win32Exception or System.Text.Json.JsonException or DecoderFallbackException)
        { throw new InvalidOperationException(global::IRSnap.InterfaceLanguage.Text("无法完成 Codex 本机通信，请检查本机客户端和网络，或重新登录。", "Cannot reach local Codex. Check the client and network or sign in again.")); }
        finally { _gate.Release(); }
    }

    public void Dispose()
    {
        _lifetime.Cancel();
        _lifetime.Dispose();
    }

}
