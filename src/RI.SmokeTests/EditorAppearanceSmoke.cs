using System.Text.Json;
using RI.DesktopHost;

internal static class EditorAppearanceSmoke
{
    internal static void AssertPersistence(DesktopBridge bridge)
    {
        Task Save(object settings) =>
            bridge.InvokeAsync("saveUiSettings", JsonSerializer.SerializeToElement(settings));
        void Require(bool check, string description)
        {
            if (!check) throw new InvalidOperationException("Editor appearance: " + description);
        }
        EditorAppearance Reopen()
        {
            var startup = DesktopBridge.PreloadUiSettings(Task.CompletedTask).GetAwaiter().GetResult();
            var reopened = new DesktopBridge(null!);
            reopened.LoadAppearance(startup);
            return reopened.EditorPreferences;
        }

        Require(JsonSerializer.Serialize(Reopen()) == "{}", "clean profile retains legacy/default choice");
        var first = Save(new { editorAppearanceV1 = new { cut = "dark" } });
        var second = Save(new { editorAppearanceV1 = new { prism = "light" } });
        var last = Save(new { editorAppearanceV1 = new { cut = "follow" } });
        bridge.AppearanceFlush.GetAwaiter().GetResult();
        Require(Reopen() == new EditorAppearance("light", "follow"), "rapid switch and close");
        Task.WhenAll(first, second, last).GetAwaiter().GetResult();
        Require(bridge.EditorPreferences == Reopen(), "memory and database agree");
        Require(!EditorAppearance.ValidPatch(JsonSerializer.SerializeToElement(new { cut = "dark" }), "prism"),
            "a caller cannot overwrite the other editor");
        foreach (var bad in new object[] { new { }, "light", new { cut = 1 }, new { prism = "system" },
                     new { cut = "light", injected = "script" }, new { cut = "dark", prism = "invalid" } })
        {
            try { Save(new { editorAppearanceV1 = bad }).GetAwaiter().GetResult(); }
            catch (ArgumentException) { continue; }
            throw new InvalidOperationException("Malformed editor appearance accepted");
        }
        Require(Reopen() == new EditorAppearance("light", "follow"), "invalid batch altered one preference");
        Save(new { editorAppearanceV1 = new { prism = "follow" } }).GetAwaiter().GetResult();
        Require(Reopen() == new EditorAppearance("follow", "follow"), "explicit follow persists independently");
        bridge.SetEditorFrame("dark", JsonSerializer.SerializeToElement(new { mode = "light", skin = "obsidian" }));
        Require(bridge.EditorFrame.Effective == "dark", "fixed skin");
        bridge.SetEditorFrame("light", JsonSerializer.SerializeToElement(new { mode = "system", skin = "mellow" }));
        Require(bridge.EditorFrame.Mode == "system" && bridge.EditorFrame.Skin == "mellow", "system mode");
        Console.WriteLine("EDITOR_APPEARANCE=PASS");
    }
}
