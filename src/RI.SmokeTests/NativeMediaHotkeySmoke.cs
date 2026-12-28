using System.Runtime.InteropServices;
using System.Text.Json;
using System.Windows.Interop;
using RI.DesktopHost;
using RI.Infrastructure.Data;

internal static class NativeMediaHotkeySmoke
{
    internal static int Run()
    {
        using var run = TestRunDirectory.Create("native-media-hotkeys");
        run.UseAsDatabaseDirectory();
        DatabaseFactory.Initialize();
        VerifyPersistence().GetAwaiter().GetResult();
        Exception? failure = null;
        var thread = new Thread(() =>
        {
            try { Verify(); }
            catch (Exception ex) { failure = ex; }
        });
        thread.SetApartmentState(ApartmentState.STA);
        thread.Start();
        thread.Join();
        if (failure is not null) throw new AggregateException(failure);
        return 0;
    }

    private static async Task VerifyPersistence()
    {
        var bridge = new DesktopBridge(null!);
        var patch = JsonSerializer.SerializeToElement(new
        {
            hotkeysV1 = new { bindings = new Dictionary<string, string?>
            {
                ["global.playPause"] = "Ctrl+Alt+Shift+F9",
                ["global.previous"] = null
            } }
        });
        var unrelated = JsonSerializer.SerializeToElement(new
        {
            mediaPlayer = new { volume = 0.34 }
        });
        await Task.WhenAll(bridge.InvokeAsync("saveUiSettings", patch), bridge.InvokeAsync("saveUiSettings", unrelated));
        var freshBridge = new DesktopBridge(null!);
        var settings = JsonSerializer.SerializeToElement(await freshBridge.InvokeAsync("getUiSettings", default));
        var bindings = settings.GetProperty("hotkeysV1").GetProperty("bindings");
        Check(bindings.GetProperty("global.playPause").GetString() == "Ctrl+Alt+Shift+F9" &&
            bindings.GetProperty("global.previous").ValueKind == JsonValueKind.Null &&
            settings.GetProperty("mediaPlayer").GetProperty("volume").GetDouble() == 0.34,
            "host round trip preserves global binding and explicit unbind in the same flush as other settings");
    }

    private static void Verify()
    {
        Check(GlobalHotkeyManager.TryParse("Ctrl+Alt+KeyP", out var modifiers, out var key)
            && modifiers == 0x0003 && key == 0x50, "Ctrl+Alt+KeyP maps to native modifiers and virtual key");
        Check(GlobalHotkeyManager.TryParse("Win+NumpadAdd", out modifiers, out key)
            && modifiers == 0x0008 && key == 0x6b, "Win and a numpad key map to native values");
        Check(GlobalHotkeyManager.TryParse("Ctrl+BracketLeft", out _, out key) && key == 0xdb,
            "OEM punctuation key maps to native VK");
        Check(!GlobalHotkeyManager.TryParse("Shift+KeyP", out _, out _), "Plain or shift-only keys are rejected for global shortcuts");
        Check(!GlobalHotkeyManager.TryParse("Ctrl+Ctrl+KeyP", out _, out _), "Duplicate modifiers are rejected");

        using var window = new HwndSource(Params("IR isolated hotkey smoke"));
        using var blockerWindow = new HwndSource(Params("IR isolated hotkey collision"));
        using var manager = new GlobalHotkeyManager(window.Handle);
        using var blocker = new GlobalHotkeyManager(blockerWindow.Handle);
        var binding = JsonSerializer.SerializeToElement(new { bindings = new Dictionary<string, string?>
        {
            ["global.playPause"] = "Ctrl+Alt+Shift+F9",
        } });
        var unbound = JsonSerializer.SerializeToElement(new { bindings = new Dictionary<string, string?>() });
        Check(blocker.Apply(binding)["global.playPause"].Status == "registered", "native RegisterHotKey succeeds");
        Check(manager.Apply(binding)["global.playPause"] is { Status: "occupied", ErrorCode: 1409 },
            "native occupancy returns ERROR_HOTKEY_ALREADY_REGISTERED");
        Check(blocker.Apply(unbound)["global.playPause"].Status == "unbound", "removed key is unregistered");
        Check(manager.Apply(binding)["global.playPause"].Status == "registered",
            "freed key registers again");
        Check(manager.TryResolveMessage(GlobalHotkeyManager.MessageId, GlobalHotkeyManager.FirstId, 0x780007, out var action)
            && action == "global.playPause", "WM_HOTKEY maps to exactly the registered action");
        Check(!manager.TryResolveMessage(GlobalHotkeyManager.MessageId, GlobalHotkeyManager.FirstId, 0x790007, out _),
            "stale message does not dispatch a replacement");

        var commands = new List<string>();
        using var media = NativeSystemMediaSession.Create(window.Handle, commands.Add);
        Check(media.ReadSnapshot().State == "stopped", "native SMTC initially hidden and closed");
        media.Update("测试曲目", "Fixture Artist", "Fixture Album", "playing");
        Check(media.ReadSnapshot() == new NativeSystemMediaSession.Snapshot("测试曲目", "Fixture Artist", "Fixture Album", "playing", true),
            "native SMTC writes UTF-16 title, artist, album and playing state");
        media.Update("测试曲目", "Fixture Artist", "Fixture Album", "paused");
        Check(media.ReadSnapshot().State == "paused", "native SMTC pause state updates");
        var sink = media.CreateButtonPressedHandler();
        foreach (var button in new[] { 0, 1, 2, 6, 7, 9 })
        {
            var args = Marshal.GetComInterfaceForObject(new ButtonPressedFixture(button), typeof(IButtonPressedFixture));
            try { Marshal.ThrowExceptionForHR(sink.Invoke(IntPtr.Zero, args)); }
            finally { _ = Marshal.Release(args); }
        }
        Check(commands.SequenceEqual(new[] { "play", "pause", "stop", "next", "prev" }), "SMTC event dispatcher maps play/pause/stop/next/previous");
        media.Update("", "", "", "stopped");
        Check(!media.ReadSnapshot().Enabled && media.ReadSnapshot().State == "stopped", "stopped session no longer advertises media");
        manager.Dispose();
        Check(blocker.Apply(binding)["global.playPause"].Status == "registered", "process cleanup releases native registration");
    }

    private static HwndSourceParameters Params(string title) => new(title) { Width = 1, Height = 1, WindowStyle = 0 };

    private static void Check(bool result, string label)
    {
        if (!result) throw new InvalidOperationException(label);
        Console.WriteLine("PASS " + label);
    }
}

// This mock exposes the WinRT event arguments ABI to the production event callback.
[ComVisible(true)]
[Guid("b7f47116-a56f-4dc8-9e11-92031f4a87c2")]
[InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
public interface IButtonPressedFixture
{
    [PreserveSig] int GetIids(out uint count, out IntPtr iids);
    [PreserveSig] int GetRuntimeClassName(out IntPtr name);
    [PreserveSig] int GetTrustLevel(out int trustLevel);
    [PreserveSig] int GetButton(out int button);
}

[ComVisible(true)]
[ClassInterface(ClassInterfaceType.None)]
internal sealed class ButtonPressedFixture(int value) : IButtonPressedFixture
{
    public int GetIids(out uint count, out IntPtr iids) { count = 0; iids = IntPtr.Zero; return 0; }
    public int GetRuntimeClassName(out IntPtr name) { name = IntPtr.Zero; return 0; }
    public int GetTrustLevel(out int trustLevel) { trustLevel = 0; return 0; }
    public int GetButton(out int button) { button = value; return 0; }
}
