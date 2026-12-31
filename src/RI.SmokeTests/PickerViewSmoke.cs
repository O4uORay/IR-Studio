using System.Text.Json;
using RI.DesktopHost;

internal static class PickerViewSmoke
{
    // Runs only inside the existing, isolated --bridge-domains fixture.
    internal static void AssertPersistence(DesktopBridge bridge)
    {
        void Save(object patch) =>
            bridge.InvokeAsync("saveUiSettings", JsonSerializer.SerializeToElement(patch)).GetAwaiter().GetResult();
        JsonElement Read() => JsonSerializer.SerializeToElement(new DesktopBridge(null!)
            .InvokeAsync("getUiSettings", JsonSerializer.SerializeToElement(new { })).GetAwaiter().GetResult());
        if (Read().TryGetProperty("pickerViewV1", out _))
            throw new InvalidOperationException("Unexpected picker preference in clean profile");

        Save(new { addFlowV1 = new { mode = "mixed" } });
        Save(new { pickerViewV1 = new { mode = "grid" } });
        var restored = Read();
        if (restored.GetProperty("addFlowV1").GetProperty("mode").GetString() != "mixed" ||
            restored.GetProperty("pickerViewV1").GetProperty("mode").GetString() != "grid")
            throw new InvalidOperationException("Picker view changed the default add action");

        foreach (var malformed in new object[] { "grid", new { }, new { mode = 1 }, new { mode = "mixed" },
                    new { mode = "list", path = "private" } })
        {
            try { Save(new { addFlowV1 = new { mode = "files" }, pickerViewV1 = malformed }); }
            catch (ArgumentException) { continue; }
            throw new InvalidOperationException("Malformed picker preference accepted");
        }
        restored = Read();
        if (restored.GetProperty("addFlowV1").GetProperty("mode").GetString() != "mixed" ||
            restored.GetProperty("pickerViewV1").GetProperty("mode").GetString() != "grid")
            throw new InvalidOperationException("Invalid patch partially changed preferences");

        Save(new { pickerViewV1 = new { mode = "list" } });
        Save(new { addFlowV1 = new { mode = "direct" } });
        if (Read().GetProperty("pickerViewV1").GetProperty("mode").GetString() != "list")
            throw new InvalidOperationException("Native entry preference changed the picker layout");
        Console.WriteLine("PASS Independent picker view and add behavior preferences");
    }
}
