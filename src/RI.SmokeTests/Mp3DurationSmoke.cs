using RI.DesktopHost;
using System.Buffers.Binary;

internal static class Mp3DurationSmoke
{
    // Header-only fixtures. A 128 kbps MPEG-1 Layer III frame at 48 kHz has 384 bytes, 1152 samples.
    internal static void Verify(string directory)
    {
        const int size = 384, frames = 50;
        var stream = new byte[size * frames];
        for (int i = 0; i < stream.Length; i += size) new byte[] { 0xff, 0xfb, 0x94, 0 }.CopyTo(stream, i);
        void Check(string name, byte[] bytes, double? expected)
        {
            var path = Path.Combine(directory, name + ".mp3");
            File.WriteAllBytes(path, bytes);
            if (AudioMetadataReader.Read(path).DurationSec != expected)
                throw new InvalidOperationException("Unexpected MP3 duration: " + name);
        }
        Check("cbr", stream, 1.2);
        Check("cbr-tag", [..stream, .."TAG"u8, ..new byte[125]], 1.2);
        Check("truncated", stream[..^20], null);
        var broken = (byte[])stream.Clone();
        broken[25 * size + 2] = 0x84;
        Check("variable-without-frame-count", broken, null);
        var vbri = (byte[])stream.Clone();
        "VBRI"u8.CopyTo(vbri.AsSpan(36));
        vbri[41] = 1;
        BinaryPrimitives.WriteInt32BigEndian(vbri.AsSpan(46), stream.Length);
        BinaryPrimitives.WriteInt32BigEndian(vbri.AsSpan(50), frames);
        Check("vbri", vbri, 1.2);
        "Xing"u8.CopyTo(stream.AsSpan(36));
        stream[43] = 3;
        BinaryPrimitives.WriteInt32BigEndian(stream.AsSpan(44), frames - 1);
        BinaryPrimitives.WriteInt32BigEndian(stream.AsSpan(48), stream.Length);
        Check("xing", stream, 1.18);
        "Info"u8.CopyTo(stream.AsSpan(36));
        Check("info", stream, 1.18);
        Check("info-cut", stream[..^size], null);
        BinaryPrimitives.WriteInt32BigEndian(stream.AsSpan(44), int.MaxValue);
        Check("invalid-frame-count", stream, null);
    }
}
