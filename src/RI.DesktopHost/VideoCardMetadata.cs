using System.Runtime.InteropServices;

namespace RI.DesktopHost;

// Windows Shell reads metadata through its installed property handlers without starting a playback stream.
internal sealed record VideoCardMetadata(int Width, int Height, double Seconds)
{
    private static readonly Guid VideoFormat = new("64440491-4C8B-11D1-8B70-080036B11A03");
    private static readonly Guid MediaFormat = new("64440490-4C8B-11D1-8B70-080036B11A03");

    internal static VideoCardMetadata? Read(string path)
    {
        var iid = typeof(IPropertyStore).GUID;
        var status = SHGetPropertyStoreFromParsingName(path, IntPtr.Zero, 0, ref iid, out var properties);
        if (status < 0 || properties is null) return null;
        try
        {
            var width = Get(properties, VideoFormat, 3);
            var height = Get(properties, VideoFormat, 4);
            var ticks = Get(properties, MediaFormat, 3);
            if (width > int.MaxValue || height > int.MaxValue || width == 0 || height == 0) return null;
            return new VideoCardMetadata((int)width, (int)height, ticks / 10_000_000d);
        }
        finally { Marshal.ReleaseComObject(properties); }
    }

    private static ulong Get(IPropertyStore store, Guid format, uint id)
    {
        var key = new PropertyKey { Format = format, Id = id };
        var value = new PropVariant();
        try
        {
            if (store.GetValue(ref key, out value) < 0) return 0;
            return value.Type switch { 19 => value.Number & uint.MaxValue, 21 => value.Number, _ => 0 };
        }
        finally { PropVariantClear(ref value); }
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct PropertyKey
    {
        public Guid Format;
        public uint Id;
    }

    [StructLayout(LayoutKind.Explicit, Size = 24)]
    private struct PropVariant
    {
        [FieldOffset(0)] public ushort Type;
        [FieldOffset(8)] public ulong Number;
    }

    [ComImport, Guid("886D8EEB-8CF2-4446-8D02-CDBA1DBDCF99"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    private interface IPropertyStore
    {
        [PreserveSig] int GetCount(out uint count);
        [PreserveSig] int GetAt(uint index, out PropertyKey key);
        [PreserveSig] int GetValue(ref PropertyKey key, out PropVariant value);
    }

    [DllImport("shell32.dll", CharSet = CharSet.Unicode)]
    private static extern int SHGetPropertyStoreFromParsingName(string path, IntPtr context, uint flags,
        ref Guid iid, [MarshalAs(UnmanagedType.Interface)] out IPropertyStore? properties);

    [DllImport("ole32.dll")]
    private static extern int PropVariantClear(ref PropVariant value);
}
