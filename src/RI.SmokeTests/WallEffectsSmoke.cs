using System.Text.Json;
using RI.DesktopHost;

internal static class WallEffectsSmoke
{
    // Uses the existing bridge-domain fixture, including its isolated database.
    internal static void AssertPersistence(DesktopBridge bridge)
    {
        void Save(object patch) =>
            bridge.InvokeAsync("saveUiSettings", JsonSerializer.SerializeToElement(patch)).GetAwaiter().GetResult();
        JsonElement Reopen() => JsonSerializer.SerializeToElement(new DesktopBridge(null!)
            .InvokeAsync("getUiSettings", JsonSerializer.SerializeToElement(new { })).GetAwaiter().GetResult());
        if (Reopen().TryGetProperty("wallEffectsV1", out _))
            throw new InvalidOperationException("Fresh profile is not empty");
        var effects = new {
            wallBlur = true, stageDimStrength = 0.12, maxOuterShade = 0.30, fisheyeStrength = 0.92,
            domeCurvature = 0.76, wallDensity = 0.78, maxVisibleCards = 56, magneticSnapEnabled = true,
            snapStiffness = 28, velocityTiltEnabled = true, enableHoverTilt = true, hoverTiltMaxDeg = 7,
            orbitAutoReturn = true, friction = 4.2
        };
        Save(new { background = new { blur = 7 }, wallEffectsV1 = effects });
        if (!JsonElement.DeepEquals(Reopen().GetProperty("wallEffectsV1"), JsonSerializer.SerializeToElement(effects)))
            throw new InvalidOperationException("Photo wall preferences did not round trip");
        foreach (var malformed in new object[] { new { wallBlur = "true" }, new { stageDimStrength = false },
            new { preset = new { } }, new { unknown = 1 }, new { } })
        {
            try { Save(new { wallEffectsV1 = malformed }); }
            catch (ArgumentException) { continue; }
            throw new InvalidOperationException("Unexpected photo wall setting accepted");
        }
        Save(new { wallEffectsV1 = new { wallBlur = false } });
        var restored = Reopen();
        var wall = restored.GetProperty("wallEffectsV1");
        if (wall.GetProperty("wallBlur").GetBoolean() || wall.GetProperty("maxVisibleCards").GetInt32() != 56 ||
            restored.GetProperty("background").GetProperty("blur").GetInt32() != 7)
            throw new InvalidOperationException("Wall preference changed other settings");
        if (restored.TryGetProperty("wallControlsV1", out _))
            throw new InvalidOperationException("Effects must not create an island preference");
        Save(new { wallControlsV1 = new { expanded = true } });
        Save(new { wallEffectsV1 = effects });
        var expanded = Reopen();
        if (!expanded.GetProperty("wallControlsV1").GetProperty("expanded").GetBoolean() ||
            !JsonElement.DeepEquals(expanded.GetProperty("wallEffectsV1"), JsonSerializer.SerializeToElement(effects)))
            throw new InvalidOperationException("Effects preset overwrote controls");
        foreach (var invalid in new object[] { new { expanded = 1 }, new { }, new { expanded = true, wallBlur = true } })
        {
            try { Save(new { wallControlsV1 = invalid }); }
            catch (ArgumentException) { continue; }
            throw new InvalidOperationException("Malformed island preference accepted");
        }
        Save(new { wallControlsV1 = new { expanded = false } });
        if (Reopen().GetProperty("wallControlsV1").GetProperty("expanded").GetBoolean())
            throw new InvalidOperationException("Island collapse did not persist");
        Console.WriteLine("PASS Photo wall controls persist separately from presets");
        Console.WriteLine("PASS Photo wall effect persistence and wallpaper isolation");
    }
}
