using RI.DesktopHost;
using RI.Infrastructure.Data;

internal static class WirelessAdbSmoke
{
    internal static async Task Run(string root)
    {
        const string serial = "TEST-PHONE-123";
        const string oldAddress = "192.168.1.8:39000";
        const string newAddress = "192.168.1.8:42000";
        const string service = "adb-TEST-PHONE-123-Lan";
        const string code = "123456";
        var arguments = new List<(string[] Args, string? Input)>();
        var observedSerial = serial;
        var adb = new WirelessAdb((args, input, _) =>
        {
            arguments.Add((args, input));
            var response = args[0] switch
            {
                "pair" => "Successfully paired to 192.168.1.8:37000",
                "mdns" => $"List of discovered mdns services\n\"{service}\"\t_adb-tls-connect._tcp.\t{newAddress}\n",
                "connect" => "already connected to " + args[1],
                "devices" => $"List of devices attached\n{newAddress} device model:TestPhone\n",
                "-s" => observedSerial + "\n",
                _ => ""
            };
            return Task.FromResult(new AdbCommandResult(0, response, ""));
        });
        using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(5));

        Check(WirelessAdb.TryEndpoint("[fe80::1]:12345", out _) &&
            !WirelessAdb.TryEndpoint("192.168.1.8:33 && calc", out _) &&
            !WirelessAdb.TryEndpoint("192.168.1.8:0", out _) &&
            !WirelessAdb.TryEndpoint("bad-host.example:123", out _), "validated literal endpoints");
        await adb.Pair("192.168.1.8:37000", code, timeout.Token);
        Check(arguments[0].Args.SequenceEqual(["pair", "192.168.1.8:37000"]) && arguments[0].Input == code,
            "pairing code is sent via stdin and never placed on the command line");
        var powershell = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.System),
            "WindowsPowerShell", "v1.0", "powershell.exe");
        var captured = await AdbPhoneTransport.RunCommand(powershell,
            ["-NoProfile", "-NonInteractive", "-Command",
                "$stream=[Console]::OpenStandardInput(); $buffer=New-Object IO.MemoryStream; $stream.CopyTo($buffer); [Convert]::ToBase64String($buffer.ToArray())"],
            code, timeout.Token);
        Check(captured.Ok && Convert.FromBase64String(captured.Output.Trim()).SequenceEqual(
            System.Text.Encoding.ASCII.GetBytes(code + "\n")), "manual pairing writes a single ASCII line with LF");
        var failure = new WirelessAdb((_, _, _) => Task.FromResult(new AdbCommandResult(1, "", "invalid pairing code " + code)));
        try
        {
            await failure.Pair("192.168.1.8:37000", code, timeout.Token);
            throw new InvalidOperationException("Pair error was swallowed");
        }
        catch (IOException error)
        {
            Check(error.Message.Contains("invalid pairing code") && !error.Message.Contains(code), "manual pair errors hide the secret");
        }
        var remembered = new WirelessPhone(oldAddress, "TestPhone", serial, service);
        var result = await adb.Connect(oldAddress, remembered, timeout.Token);
        Check(result.Phone.Endpoint == newAddress && result.Phone.Serial == serial &&
            arguments.Any(entry => entry.Args.SequenceEqual(["connect", newAddress])),
            "a known mDNS service reconnects after the port changes");
        Check((await adb.Discover(remembered, timeout.Token))?.Device.Id == newAddress, "already connected device discovery");
        observedSerial = "ANOTHER-PHONE";
        await Reject<PhoneDisconnectedException>(() => adb.Connect(oldAddress, remembered, timeout.Token), "reject changed physical identity");

        var store = new WirelessPhoneHistory(new SettingsStore());
        store.Save(result.Phone);
        Check(new WirelessPhoneHistory(new SettingsStore()).Read() == result.Phone &&
            !(new SettingsStore().Get("PhoneLastWirelessAdbV1") ?? "").Contains(code),
            "last device persists without the pairing code");

        var offline = new WirelessAdb((_, _, _) => Task.FromResult(new AdbCommandResult(0, "failed to connect", "")));
        await Reject<PhoneDisconnectedException>(() => offline.Connect(oldAddress, null, timeout.Token), "offline adb exit code can still be zero");
        var stalled = new WirelessAdb((_, _, token) => Task.Delay(Timeout.Infinite, token)
            .ContinueWith<AdbCommandResult>(_ => throw new InvalidOperationException(), token));
        await Reject<TimeoutException>(() => WirelessAdb.WithTimeout(
            token => stalled.Connect(oldAddress, null, token), TimeSpan.FromMilliseconds(50), timeout.Token),
            "wireless CLI cannot hold UI pending indefinitely");
        using var cancelled = new CancellationTokenSource();
        cancelled.Cancel();
        await Reject<OperationCanceledException>(() => WirelessAdb.WithTimeout(
            token => stalled.Connect(oldAddress, null, token), TimeSpan.FromSeconds(5), cancelled.Token),
            "explicit cancellation remains distinct from timeout");

        var folder = Directory.CreateDirectory(Path.Combine(root, "Phone", "Wireless Test")).FullName;
        var path = Path.Combine(folder, "camera.jpg");
        var legacyPath = Path.Combine(folder, "old-camera.jpg");
        File.WriteAllBytes(path, [1, 2, 3]);
        File.WriteAllBytes(legacyPath, [3, 2, 1]);
        var usb = new PhoneFingerprint("adb:" + serial, "DCIM/Camera/camera.jpg", 3, 120_000);
        var wpd = new PhoneFingerprint("mtp:" + serial, "DCIM/Camera/mtp.jpg", 3, 120_321);
        var legacy = new PhoneFingerprint("mtp:opaque-test-hardware-id", "Pictures/Camera/legacy.jpg", 3, 220_020);
        PhoneImportStore.CommitFile(folder, "TestPhone", path, usb, DateTimeOffset.UtcNow, 1, 1);
        var wpdPath = Path.Combine(folder, "wpd-camera.jpg");
        File.WriteAllBytes(wpdPath, [4, 5, 6]);
        PhoneImportStore.CommitFile(folder, "TestPhone", wpdPath, wpd, DateTimeOffset.UtcNow, 1, 1);
        PhoneImportStore.CommitFile(folder, "Legacy Phone", legacyPath, legacy, DateTimeOffset.UtcNow, 1, 1);

        var wirelessDevice = "adb:" + result.Phone.Serial;
        var index = PhoneImportStore.ReadCompatibleFingerprints(wirelessDevice);
        Check(index.ContainsExisting(usb) &&
            index.ContainsExisting(wpd with { Device = wirelessDevice, ModifiedAt = 120_000 }) &&
            !index.ContainsExisting(usb with { ModifiedAt = 121_000 }) &&
            !index.ContainsExisting(usb with { Size = 4 }), "USB and MTP dedup against stable identity and source revision");
        Check(!index.ContainsExisting(legacy with { Device = wirelessDevice, ModifiedAt = 220_000 }),
            "opaque MTP IDs are isolated until explicitly linked");
        PhoneImportStore.LinkDevice(wirelessDevice, legacy.Device);
        Check(PhoneImportStore.ReadCompatibleFingerprints(wirelessDevice)
            .ContainsExisting(legacy with { Device = wirelessDevice, ModifiedAt = 220_000 }) &&
            PhoneImportStore.ReadCompatibleFingerprints(legacy.Device)
            .ContainsExisting(usb with { Device = legacy.Device, ModifiedAt = 120_999 }),
            "explicit legacy link shares fingerprints in both directions");
        Check(!PhoneImportStore.ReadCompatibleFingerprints("adb:DIFFERENT-HARDWARE").ContainsExisting(usb),
            "different devices never share by path or model name");
        Console.WriteLine("WIRELESS_ADB=PASS (pair stdin, discovery, changed port, persistence, cancellation, stable and linked fingerprints)");
    }

    private static async Task Reject<T>(Func<Task> operation, string label) where T : Exception
    {
        try { await operation(); }
        catch (T) { return; }
        throw new InvalidOperationException("Wireless ADB check failed: " + label);
    }

    private static void Check(bool passed, string label)
    {
        if (!passed) throw new InvalidOperationException("Wireless ADB check failed: " + label);
    }
}
