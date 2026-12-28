using System.Text.Json;

namespace RI.DesktopHost;

// The small typed subset needed before React mounts. No paths, media, or user text enter the card.
internal sealed record SplashSettings(int SpeedPercent = 50, bool StillAurora = false, bool DecorOff = false)
{
    internal SplashSettings Apply(JsonElement skin, JsonElement motion, JsonElement mellow)
    {
        var speed = SpeedPercent;
        if (motion.ValueKind == JsonValueKind.Object && motion.TryGetProperty("speed", out var rate) &&
            rate.ValueKind == JsonValueKind.Number && rate.TryGetDouble(out var value) && double.IsFinite(value))
            speed = value <= 0 ? 0 : (int)Math.Round(Math.Clamp(value, .25, 2) * 100);

        var still = StillAurora;
        if (mellow.ValueKind == JsonValueKind.Object)
            still = (mellow.TryGetProperty("motion", out var preset) || mellow.TryGetProperty("speed", out preset)) &&
                preset.ValueKind == JsonValueKind.String && preset.GetString() == "static";

        var off = DecorOff;
        if (skin.ValueKind == JsonValueKind.Object)
            off = skin.TryGetProperty("decor", out var decor) && decor.ValueKind == JsonValueKind.String && decor.GetString() == "off";
        return new(speed, still, off);
    }
}
