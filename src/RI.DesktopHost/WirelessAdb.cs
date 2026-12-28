using System.Globalization;
using System.IO;
using System.Net;
using System.Net.Sockets;
using System.Text.Json;
using RI.Infrastructure.Data;

namespace RI.DesktopHost;

internal sealed record AdbCommandResult(int ExitCode, string Output, string Error)
{
    internal bool Ok => ExitCode == 0;
}

internal sealed record WirelessPhone(string Endpoint, string Name, string Serial, string? Service);
internal sealed record WirelessConnection(PhoneDevice Device, WirelessPhone Remembered, LegacyPhoneDevice[] LegacyDevices);
internal sealed record LegacyPhoneDevice(string Id, string Name);

internal sealed class WirelessPhoneHistory(SettingsStore settings)
{
    private const string Key = "PhoneLastWirelessAdbV1";
    internal WirelessPhone? Read()
    {
        var value = settings.Get(Key);
        if (value is null) return null;
        try
        {
            var phone = JsonSerializer.Deserialize<WirelessPhone>(value);
            return phone is not null && WirelessAdb.TryEndpoint(phone.Endpoint, out _) &&
                WirelessAdb.IsStableSerial(phone.Serial) ? phone : null;
        }
        catch (JsonException) { return null; }
    }

    internal void Save(WirelessPhone phone) => settings.Set(Key, JsonSerializer.Serialize(phone));
}

internal sealed class WirelessAdb(Func<string[], string?, CancellationToken, Task<AdbCommandResult>> run)
{
    internal static string ConnectionHelp => global::IRSnap.InterfaceLanguage.Text("无线 ADB 连接不可用。请确认手机与电脑在同一局域网、无线调试已开启，并核对手机显示的连接端口。", "Check that both devices are on the same network, wireless debugging is enabled, and the port matches your phone.");

    internal static WirelessAdb ForExecutable(string executable)
        => new((args, stdin, token) => AdbPhoneTransport.RunCommand(executable, args, stdin, token));

    internal static bool TryEndpoint(string? input, out string endpoint)
    {
        endpoint = "";
        if (string.IsNullOrWhiteSpace(input) || input.Length > 100) return false;
        var value = input.Trim();
        var split = value.LastIndexOf(':');
        if (split <= 0 || !ushort.TryParse(value.AsSpan(split + 1), NumberStyles.None,
            CultureInfo.InvariantCulture, out var port) || port == 0) return false;
        var host = value[..split];
        var bracketed = host.StartsWith('[') && host.EndsWith(']');
        if (bracketed) host = host[1..^1];
        if (!IPAddress.TryParse(host, out var address)) return false;
        if (address.AddressFamily == AddressFamily.InterNetwork)
        {
            if (bracketed || host != address.ToString() || address.Equals(IPAddress.Any) ||
                address.Equals(IPAddress.Broadcast) || address.GetAddressBytes()[0] >= 224) return false;
            endpoint = address + ":" + port.ToString(CultureInfo.InvariantCulture);
            return true;
        }
        if (!bracketed || address.IsIPv6Multicast || address.Equals(IPAddress.IPv6Any) || address.IsIPv4MappedToIPv6) return false;
        endpoint = "[" + address + "]:" + port.ToString(CultureInfo.InvariantCulture);
        return true;
    }

    internal static bool IsWirelessTransport(string id)
        => TryEndpoint(id, out _) || id.Contains("._adb-tls-connect._tcp", StringComparison.OrdinalIgnoreCase);

    internal static bool IsStableSerial(string? serial) => serial is { Length: >= 4 and <= 128 } &&
        serial.All(ch => char.IsAsciiLetterOrDigit(ch) || ch is '_' or '-') &&
        !serial.Equals("unknown", StringComparison.OrdinalIgnoreCase) &&
        !serial.Equals("0123456789ABCDEF", StringComparison.OrdinalIgnoreCase) &&
        serial.Any(ch => ch != '0');

    internal async Task<string?> Serial(string transportId, CancellationToken token)
    {
        foreach (var property in new[] { "ro.serialno", "ro.boot.serialno" })
        {
            var result = await run(["-s", transportId, "shell", "getprop", property], null, token);
            var serial = result.Output.Trim();
            if (result.Ok && IsStableSerial(serial)) return serial;
        }
        return null;
    }

    internal async Task Pair(string address, string code, CancellationToken token)
    {
        var endpoint = RequireEndpoint(address, global::IRSnap.InterfaceLanguage.Text("配对", "Pair"));
        if (code.Length != 6 || !code.All(char.IsAsciiDigit))
            throw new ArgumentException(global::IRSnap.InterfaceLanguage.Text("请输入手机上显示的 6 位无线配对码。", "Enter the six-digit code from your phone."));
        await PairEndpoint(endpoint, code, token);
    }

    private async Task PairEndpoint(string endpoint, string password, CancellationToken token)
    {
        var result = await run(["pair", endpoint], password, token);
        if (!result.Ok || !result.Output.Contains("Successfully paired to ", StringComparison.OrdinalIgnoreCase))
            throw new IOException(global::IRSnap.InterfaceLanguage.Text("无线配对失败。请保持手机配对界面打开并检查局域网。", "Keep the pairing screen open and check the network.") + CommandDetail(result, password));
    }

    private static string CommandDetail(AdbCommandResult result, string? secret = null)
    {
        var text = string.IsNullOrWhiteSpace(result.Error) ? result.Output : result.Error;
        if (secret is { Length: > 0 }) text = text.Replace(secret, global::IRSnap.InterfaceLanguage.Text("[已隐藏]", "[hidden]"), StringComparison.OrdinalIgnoreCase);
        text = new string(text.Select(ch => char.IsControl(ch) || char.GetUnicodeCategory(ch) == UnicodeCategory.Format
            ? ' ' : ch).ToArray()).Trim();
        if (text.Length > 400) text = text[..400] + "…";
        return (global::IRSnap.InterfaceLanguage.English ? $" ADB exit code {result.ExitCode}." : $" ADB 退出码 {result.ExitCode}。") + (text.Length == 0 ? "" : " " + text);
    }

    internal async Task<(PhoneDevice Device, WirelessPhone Phone)> Connect(string address, WirelessPhone? expected,
        CancellationToken token)
    {
        var endpoint = RequireEndpoint(address, global::IRSnap.InterfaceLanguage.Text("连接", "Connect"));
        var services = expected is null ? Array.Empty<(string, string)>() : await Services(token);
        if (expected is not null)
        {
            // Only follow a previously identified mDNS service or a service reporting this hardware serial.
            var discovered = services.Where(item => MatchesService(item.Item1, expected)).Select(item => item.Item2)
                .Distinct(StringComparer.OrdinalIgnoreCase).ToArray();
            if (discovered.Length == 1) endpoint = discovered[0];
        }

        var response = await run(["connect", endpoint], null, token);
        if (!response.Ok || !(response.Output.Contains("connected to ", StringComparison.OrdinalIgnoreCase) &&
            !response.Output.Contains("cannot", StringComparison.OrdinalIgnoreCase) &&
            !response.Output.Contains("failed", StringComparison.OrdinalIgnoreCase) &&
            !response.Output.Contains("unable", StringComparison.OrdinalIgnoreCase)))
            throw new PhoneDisconnectedException(ConnectionHelp + CommandDetail(response));

        PhoneDevice? device = null;
        for (var attempt = 0; attempt < 4; attempt++)
        {
            var devices = await List(token);
            device = devices.FirstOrDefault(item => item.Id.Equals(endpoint, StringComparison.OrdinalIgnoreCase)) ??
                devices.FirstOrDefault(item => IsWirelessTransport(item.Id) && services.Any(service =>
                    service.Item2 == endpoint && item.Id.StartsWith(service.Item1 + ".", StringComparison.OrdinalIgnoreCase)));
            if (device?.State == "ready") break;
            if (device?.State == "unauthorized")
                throw new PhoneDisconnectedException(global::IRSnap.InterfaceLanguage.Text("手机未授权。请在手机的无线调试界面重新配对此电脑。", "Authorize by pairing this PC again."));
            if (attempt < 3) await Task.Delay(250, token);
        }
        if (device?.State != "ready") throw new PhoneDisconnectedException(ConnectionHelp);
        return await Identify(device, endpoint, expected, services, token);
    }

    internal async Task<(PhoneDevice Device, WirelessPhone Phone)?> Discover(WirelessPhone? expected, CancellationToken token)
    {
        var devices = await List(token);
        var services = await Services(token);
        foreach (var device in devices.Where(item => item.State == "ready" && IsWirelessTransport(item.Id)))
        {
            var endpoint = TryEndpoint(device.Id, out var parsed) ? parsed : services
                .FirstOrDefault(item => device.Id.StartsWith(item.Item1 + ".", StringComparison.OrdinalIgnoreCase)).Item2;
            if (string.IsNullOrWhiteSpace(endpoint)) continue;
            // Do not auto-select another phone merely because it occupies the last endpoint.
            var serial = await Serial(device.Id, token);
            if (serial is null || expected is not null && serial != expected.Serial) continue;
            var service = services.FirstOrDefault(item => item.Item2 == endpoint &&
                item.Item1.StartsWith("adb-" + serial + "-", StringComparison.OrdinalIgnoreCase)).Item1;
            return (device, new WirelessPhone(endpoint, device.Name, serial, service ?? expected?.Service));
        }
        return null;
    }

    private async Task<(PhoneDevice, WirelessPhone)> Identify(PhoneDevice device, string endpoint, WirelessPhone? expected,
        (string, string)[] services, CancellationToken token)
    {
        var serial = await Serial(device.Id, token);
        if (serial is null) throw new PhoneDisconnectedException(global::IRSnap.InterfaceLanguage.Text("已连接，但手机没有提供可核验的设备序列号。请重新配对或使用 USB 导入。", "Device identity unavailable. Pair again or use USB."));
        if (expected is not null && serial != expected.Serial)
            throw new PhoneDisconnectedException(global::IRSnap.InterfaceLanguage.Text("该地址返回了另一台手机，已停止自动重连。请在手机上核对连接地址后手动连接。", "Different phone detected. Check address and reconnect manually."));
        if (services.Length == 0) services = await Services(token);
        var service = services.FirstOrDefault(item => item.Item2 == endpoint &&
            item.Item1.StartsWith("adb-" + serial + "-", StringComparison.OrdinalIgnoreCase)).Item1;
        return (device, new WirelessPhone(endpoint, device.Name, serial, service ?? expected?.Service));
    }

    private async Task<PhoneDevice[]> List(CancellationToken token)
    {
        var result = await run(["devices", "-l"], null, token);
        if (!result.Ok) throw new PhoneDisconnectedException(ConnectionHelp);
        return AdbPhoneTransport.ParseDevices(result.Output);
    }

    private async Task<(string, string)[]> Services(CancellationToken token)
    {
        // mDNS is opportunistic. Broken discovery must leave time for connecting to the saved address.
        using var stop = CancellationTokenSource.CreateLinkedTokenSource(token);
        stop.CancelAfter(TimeSpan.FromSeconds(2));
        try
        {
            var reply = await run(["mdns", "services"], null, stop.Token);
            if (!reply.Ok) return [];
            var pairs = new List<(string, string)>();
            foreach (var line in reply.Output.Split('\n'))
            {
                var parts = line.Split((char[]?)null, StringSplitOptions.RemoveEmptyEntries);
                if (parts.Length != 3 || !parts[1].TrimEnd('.').Equals("_adb-tls-connect._tcp", StringComparison.OrdinalIgnoreCase) ||
                    !TryEndpoint(parts[2], out var endpoint)) continue;

                var service = parts[0];
                // ADB can quote the DNS-SD instance in CLI output. Keep the instance itself exact.
                if (service.Length > 2 && service[0] == '"' && service[^1] == '"')
                    service = service[1..^1];
                if (!service.Contains('"')) pairs.Add((service, endpoint));
            }
            return pairs.ToArray();
        }
        catch (Exception ex) when (!token.IsCancellationRequested && ex is OperationCanceledException or TimeoutException or IOException)
        { return []; }
    }

    private static bool MatchesService(string service, WirelessPhone expected)
        => service.Equals(expected.Service, StringComparison.OrdinalIgnoreCase) ||
           service.StartsWith("adb-" + expected.Serial + "-", StringComparison.OrdinalIgnoreCase);

    internal static string RequireEndpoint(string input, string action) => TryEndpoint(input, out var value)
        ? value : throw new ArgumentException((global::IRSnap.InterfaceLanguage.English ? $"Enter the IP and {action} port. For IPv6 use [address]:port." : $"请输入手机显示的 IP:{action}端口。IPv6 地址请使用 [地址]:端口。"));

    internal static async Task<T> WithTimeout<T>(Func<CancellationToken, Task<T>> operation, TimeSpan timeout, CancellationToken token)
    {
        using var stop = CancellationTokenSource.CreateLinkedTokenSource(token);
        stop.CancelAfter(timeout);
        try
        {
            var pending = operation(stop.Token);
            var result = await pending.WaitAsync(stop.Token);
            stop.Token.ThrowIfCancellationRequested();
            return result;
        }
        catch (OperationCanceledException) when (!token.IsCancellationRequested)
        {
            throw new TimeoutException(global::IRSnap.InterfaceLanguage.Text("等待无线 ADB 响应超时。请检查局域网和手机显示的当前端口。", "Wireless ADB timeout. Check network and port."));
        }
    }
}
