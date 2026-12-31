using IRSnap;

internal static class SnapAppearanceSmoke
{
    internal static void Verify()
    {
        // No process, screenshot, clipboard, hotkey or desktop access.
        SnapVisualTokens.ResetThemeToSystem();
        var systemDark = SnapVisualTokens.IsDark;
        try
        {
            foreach (var dark in new[] { !systemDark, systemDark, !systemDark })
            {
                SnapVisualTokens.ApplyStudioTheme(dark ? "dark" : "light");
                if (SnapVisualTokens.Current.Dark != dark)
                    throw new InvalidOperationException("Snap did not apply the Studio tone");
                foreach (var value in new string?[] { null, "", "unknown" })
                {
                    SnapVisualTokens.ApplyStudioTheme(value);
                    if (SnapVisualTokens.Current.Dark != dark)
                        throw new InvalidOperationException("Legacy or invalid attach path changed the Snap tone");
                }
            }
        }
        finally { SnapVisualTokens.ResetThemeToSystem(); }
        if (SnapVisualTokens.IsDark != systemDark)
            throw new InvalidOperationException("Snap did not return to the system tone");
        Console.WriteLine("SNAP_APPEARANCE=PASS");
    }
}
