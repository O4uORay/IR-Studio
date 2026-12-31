using System.Text.Json;
using RI.DesktopHost;
using RI.Infrastructure.Data;

internal static class BridgeDomainSmoke
{
    internal static int Run()
    {
        using var run = TestRunDirectory.Create("bridge-domains");
        var data = Directory.CreateDirectory(Path.Combine(run.Root, "data")).FullName;
        Environment.SetEnvironmentVariable("RI_DATA_DIR", data);
        if (DatabaseFactory.DataDirectory != data) throw new InvalidOperationException("Isolation failed");
        DatabaseFactory.Initialize();
        var bridge = new DesktopBridge(null!);
        object? Invoke(string name, object? payload = null) =>
            bridge.InvokeAsync(name, JsonSerializer.SerializeToElement(payload ?? new { })).GetAwaiter().GetResult();
        void Check(bool condition, string name)
        {
            if (!condition) throw new InvalidOperationException(name);
            Console.WriteLine("PASS " + name);
        }
        foreach (var method in new[] { "phoneUnknown", "irSyncUnknown", "cutUnknown", "videoStudioUnknown", "imageEditorUnknown", "PhoneSettings", "noMethod" })
        {
            try { Invoke(method); }
            catch (InvalidOperationException ex) when (ex.Message.Contains(method, StringComparison.Ordinal)) { continue; }
            throw new InvalidOperationException("Unexpected dispatch " + method);
        }
        var empty = JsonSerializer.SerializeToElement(IrAssistantHost.InitialBootstrap());
        Check(!empty.GetProperty("enabled").GetBoolean() && empty.GetProperty("scope").GetString() == "selection",
            "fresh profile keeps assistant inactive");
        File.WriteAllText(Path.Combine(data, "assistant-access-v1.json"), "{}");
        Check(IrAssistantHost.InitialBootstrap() is null, "existing profile uses full restore");
        Check(Invoke("phoneProgress") is null && Invoke("irSyncStatus") is null, "idle Phone and Sync");
        Check(Invoke("imageEditorLoadPresets") is not null, "Prism preset read");
        Check(Invoke("setPrismChainHeight", new { height = 180 }) is true, "Prism preference");
        Check(Invoke("setCutTimelineHeight", new { height = 200 }) is true &&
            Invoke("cutTimelineHeight") is 200, "Cut preference round trip");
        foreach (var method in new[] { "setCutTimelineHeight", "setPrismChainHeight" })
        {
            try { Invoke(method, new { height = 1 }); }
            catch (ArgumentOutOfRangeException) { continue; }
            throw new InvalidOperationException("Invalid height accepted");
        }
        Check(Invoke("dedupeProgress") is not null, "idle dedupe");
        WallEffectsSmoke.AssertPersistence(bridge);
        PickerViewSmoke.AssertPersistence(bridge);
        EditorAppearanceSmoke.AssertPersistence(bridge);
        SnapAppearanceSmoke.Verify();
        bridge.StopBackgroundWork();
        bridge.StopBackgroundWork();
        Console.WriteLine("BRIDGE_DOMAINS=PASS");
        return 0;
    }
}