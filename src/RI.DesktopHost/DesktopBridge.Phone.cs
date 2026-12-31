using System.IO;
using System.Text.Json;

namespace RI.DesktopHost;

public sealed partial class DesktopBridge
{
    private readonly Lazy<PhoneImportService> _phoneImport = new(() => new(Dimensions));
    private PhoneImportService Phone => _phoneImport.Value;
    private readonly SemaphoreSlim _syncGate = new(1);
    private IrSyncServer? _sync;

    private async Task<bool> ExportIrSyncApk()
    {
        var dialog = new Microsoft.Win32.SaveFileDialog
        {
            Title = global::IRSnap.InterfaceLanguage.Text("导出 IR Sync 安装包", "Export IR Sync installer"),
            FileName = IrSyncServer.ApkFileName,
            DefaultExt = ".apk",
            Filter = global::IRSnap.InterfaceLanguage.Text("Android 安装包 (*.apk)|*.apk", "Android package (*.apk)|*.apk")
        };
        if (dialog.ShowDialog(_window) != true) return false;
        using var apk = IrSyncServer.OpenApk();
        await using var output = new FileStream(dialog.FileName, FileMode.Create, FileAccess.Write, FileShare.None);
        await apk.CopyToAsync(output);
        return true;
    }

    private async Task<IrSyncConnection> StartIrSync(string sessionId)
    {
        await _syncGate.WaitAsync();
        try
        {
            if (_sync is not null) await _sync.DisposeAsync();
            _sync = null;
            // Keep isolated UI tests on loopback, never on the user's LAN.
            var server = await IrSyncServer.Start(Phone, sessionId,
                App.TestRunUsesIsolatedData ? System.Net.IPAddress.Loopback : null);
            _sync = server;
            return server.Connection;
        }
        finally { _syncGate.Release(); }
    }

    internal async Task<IrSyncStatus?> StopIrSync(string? sessionId)
    {
        await _syncGate.WaitAsync();
        try
        {
            var server = _sync;
            if (server is null || sessionId is not null && server.Id != sessionId) return null;
            _sync = null;
            await server.DisposeAsync();
            return server.Status;
        }
        finally { _syncGate.Release(); }
    }

    internal void StopPhoneImport()
    {
        if (_phoneImport.IsValueCreated)
        {
            Phone.CancelWireless();
            Phone.Cancel();
        }
        _ = StopIrSync(null);
    }

    private async Task<object?> InvokePhoneAsync(string method, JsonElement args)
    {
        switch (method)
        {
            case "irSyncExportApk": return await ExportIrSyncApk();
            case "irSyncStart": return await StartIrSync(RequiredString(args, "sessionId"));
            case "irSyncStatus": return _sync is { } sync && sync.Id == RequiredString(args, "sessionId") ? sync.Status : null;
            case "irSyncStop": return await StopIrSync(RequiredString(args, "sessionId"));
            case "phoneSettings": return await Task.Run(Phone.Settings);
            case "phoneWirelessPair": return await Task.Run(() => Phone.PairWireless(
                RequiredString(args, "endpoint"), RequiredString(args, "code")));
            case "phoneWirelessDiscover": return await Task.Run(Phone.DiscoverWireless);
            case "phoneWirelessConnect": return await Task.Run(() => Phone.ConnectWireless(
                OptionalBool(args, "reconnect", false) ? null : RequiredString(args, "endpoint")));
            case "phoneWirelessLink": return await Task.Run(() => Phone.LinkWireless(
                RequiredString(args, "deviceId"), RequiredString(args, "legacyId")));
            case "phoneWirelessCancel": Phone.CancelWireless(); return true;
            case "phoneDevices": return await Phone.Devices(RequiredString(args, "mode"));
            case "phoneScan":
                Phone.StartScan(new PhoneScanOptions(RequiredString(args, "mode"), RequiredString(args, "deviceId"),
                    RequiredString(args, "deviceName"), OptionalBool(args, "downloads", false)));
                return Phone.Current;
            case "phoneImport": Phone.StartImport(StringArray(args, "albums")); return Phone.Current;
            case "phoneAlbumPreview": return await Phone.GetAlbumPreviewsAsync(
                RequiredString(args, "albumPath"),
                (int)Math.Clamp(Long(args, "limit") is > 0 and var lim ? lim : 3, 1, 3));
            case "phonePreviewCancel": Phone.CancelPreviews(); return true;
            case "phoneRemoveAlbum": return await Task.Run(() => Phone.RemoveAlbum(
                RequiredString(args, "key"), OptionalBool(args, "deleteCopies", false)));
            case "phoneProgress": return Phone.Current;
            case "phoneCancel": Phone.Cancel(); return Phone.Current;
            case "phoneChooseAdb":
            {
                var dialog = new Microsoft.Win32.OpenFileDialog { Title = global::IRSnap.InterfaceLanguage.Text("选择本机 adb.exe", "Choose adb.exe"), Filter = global::IRSnap.InterfaceLanguage.Text("Android 调试桥|adb.exe", "Android Debug Bridge|adb.exe") };
                return dialog.ShowDialog(_window) == true ? await Task.Run(() => Phone.SetAdbPath(dialog.FileName)) : null;
            }
            case "phoneResetAdb": return await Task.Run(() => Phone.SetAdbPath(""));
            case "phoneChooseDestination":
            {
                var dialog = new Microsoft.Win32.OpenFolderDialog { Title = global::IRSnap.InterfaceLanguage.Text("选择导入位置（将在该位置新建 Phone）", "Choose import location for Phone") };
                return dialog.ShowDialog(_window) == true ? await Task.Run(() => Phone.SetDestination(dialog.FolderName)) : null;
            }
            default: throw UnknownOperation(method);
        }
    }
}
