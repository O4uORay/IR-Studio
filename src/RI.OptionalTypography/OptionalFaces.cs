using System.IO;

namespace RI.OptionalTypography;

public static class OptionalFaces
{
    public static Stream? Open(string face) =>
        typeof(OptionalFaces).Assembly.GetManifestResourceStream("IR.Fonts." + face);
}
