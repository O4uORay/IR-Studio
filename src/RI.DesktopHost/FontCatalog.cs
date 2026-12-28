using System.Buffers.Binary;
using System.Runtime.InteropServices;
using System.Text;
using System.Text.Json.Serialization;

namespace RI.DesktopHost;

/// <summary>Local, visible Windows font families. No app files, cloud downloads or asset-library sources.</summary>
internal static class FontCatalog
{
    internal sealed record Row(string Family, string Name, string[] Aliases, int[] Weights, bool Cjk,
        [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] int[]? Variable, bool Italic, bool Latin);

    private static readonly object Gate = new();
    private static Task<IReadOnlyList<Row>>? _cache;

    // Share the in-flight request across gallery, Cut and Prism. No dispatcher, app startup
    // work, periodic scan or permanent font-face cache. The next request retries a failure.
    internal static Task<IReadOnlyList<Row>> ListAsync(bool refresh = false)
    {
        lock (Gate)
        {
            if (_cache is { IsCompleted: false } || (!refresh && _cache is { IsCompletedSuccessfully: true }))
                return _cache;
            return _cache = Task.Run(ReadCatalog);
        }
    }

    private static IReadOnlyList<Row> ReadCatalog()
    {
        var rows = new List<Row>();
        var id = typeof(IFactory).GUID;
        // Isolated DirectWrite factory. The system collection includes fonts installed
        // for the effective Windows user, including non-admin installations.
        Marshal.ThrowExceptionForHR(DWriteCreateFactory(1, ref id, out var factory));
        try
        {
            factory.GetSystemFontCollection(out var fonts, 1);
            try
            {
                uint count = fonts.GetFontFamilyCount();
                for (uint i = 0; i < count; ++i)
                {
                    try
                    {
                        fonts.GetFontFamily(i, out var family);
                        try
                        {
                            var row = ReadFamily(family);
                            if (row != null) rows.Add(row);
                        }
                        finally { Marshal.ReleaseComObject(family); }
                    }
                    catch (COMException) { /* A font can be uninstalled while enumerating. */ }
                }
            }
            finally { Marshal.ReleaseComObject(fonts); }
        }
        finally { Marshal.ReleaseComObject(factory); }

        if (rows.Count == 0) throw new InvalidOperationException(global::IRSnap.InterfaceLanguage.Text("无法读取 Windows 已安装字体，请刷新后重试。", "Cannot read installed fonts. Refresh and retry."));
        return rows.GroupBy(r => r.Family, StringComparer.OrdinalIgnoreCase)
            .Select(g => g.First()).OrderBy(r => r.Name, StringComparer.CurrentCultureIgnoreCase)
            .ThenBy(r => r.Family, StringComparer.OrdinalIgnoreCase).ToArray();
    }

    private static (string Family,string Name) PreferredNames(Dictionary<string,string> names)
    {
        var english = names.GetValueOrDefault("en-US") ?? names.GetValueOrDefault("en") ??
            names.FirstOrDefault(p => p.Key.StartsWith("en-", StringComparison.OrdinalIgnoreCase)).Value;
        var chinese = names.GetValueOrDefault("zh-CN") ?? names.GetValueOrDefault("zh-Hans") ??
            names.GetValueOrDefault("zh-SG") ?? names.GetValueOrDefault("zh") ??
            names.FirstOrDefault(p => p.Key.StartsWith("zh-", StringComparison.OrdinalIgnoreCase)).Value;
        var canonical = english ?? chinese ?? names.Values.First();
        return (canonical, chinese ?? canonical);
    }

    private static Row? ReadFamily(IFamily family)
    {
        family.GetFamilyNames(out var labels);
        var names = ReadNames(labels);
        if (names.Count == 0) return null;
        var (canonical,display) = PreferredNames(names);
        var aliases = new HashSet<string>(names.Values, StringComparer.OrdinalIgnoreCase);
        var weights = new SortedSet<int>();
        bool italic = false, han = false, sampled = false, latin = false;
        int[]? range = null;
        var count = family.GetFontCount();
        for (uint i = 0; i < count; i++)
        {
            family.GetFont(i, out var font);
            try
            {
                // Report physical faces, not Windows-synthesized bold/italic variants.
                if (font.GetSimulations() != 0) continue;
                int weight = font.GetWeight();
                if (weight is >= 1 and <= 1000) weights.Add(weight);
                italic |= font.GetStyle() is 1 or 2;
                if (!sampled)
                {
                    // DirectWrite checks cmap for two representative Han characters.
                    // Localized Win32 and typographic names are search keys, not file names.
                    font.HasCharacter('中', out var zhong);
                    font.HasCharacter('文', out var wen);
                    han = zhong != 0 && wen != 0;
                    font.HasCharacter('A', out var upper);
                    font.HasCharacter('z', out var lower);
                    latin = upper != 0 && lower != 0;
                    foreach (int key in new[] { 11, 13 })
                    {
                        font.GetInformationalStrings(key, out var alt, out var exists);
                        if (alt is null) continue;
                        if (exists != 0) aliases.UnionWith(ReadNames(alt).Values);
                        else Marshal.ReleaseComObject(alt);
                    }
                    sampled = true;
                }
                if (range == null)
                {
                    font.CreateFontFace(out var face);
                    try { range = WeightRange(face); }
                    finally { Marshal.ReleaseComObject(face); }
                }
            }
            catch (COMException) { /* Keep usable metadata from other faces in this family. */ }
            finally { Marshal.ReleaseComObject(font); }
        }
        if (weights.Count == 0) return null;
        return new Row(canonical, display, aliases.ToArray(), weights.ToArray(), han, range, italic, latin);
    }

    private static Dictionary<string, string> ReadNames(ILocalizedStrings labels)
    {
        var names = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
        try
        {
            uint count = labels.GetCount();
            for (uint i = 0; i < count; ++i)
            {
                labels.GetLocaleNameLength(i, out var localeLength);
                labels.GetStringLength(i, out var nameLength);
                if (localeLength > 128 || nameLength is 0 or > 512) continue;
                var locale = new StringBuilder((int)localeLength + 1);
                var value = new StringBuilder((int)nameLength + 1);
                labels.GetLocaleName(i, locale, localeLength + 1);
                labels.GetString(i, value, nameLength + 1);
                var name = value.ToString().Trim();
                if (name.Length > 0 && !name.StartsWith('@') && !name.Any(char.IsControl))
                    names.TryAdd(locale.ToString(), name);
            }
            return names;
        }
        finally { Marshal.ReleaseComObject(labels); }
    }

    private static int[]? WeightRange(IFace face)
    {
        const uint Fvar = 0x72617666; // DWRITE_MAKE_OPENTYPE_TAG('f','v','a','r')
        face.TryGetFontTable(Fvar, out var ptr, out var length, out var context, out var found);
        if (found == 0) return null;
        try
        {
            if (ptr == IntPtr.Zero || length is < 16 or > 65536) return null;
            var buffer = new byte[length];
            Marshal.Copy(ptr,buffer,0,buffer.Length);
            return ParseWeightAxis(buffer);
        }
        finally { face.ReleaseFontTable(context); }
    }

    private static int[]? ParseWeightAxis(byte[] data)
    {
        // OpenType fvar is big-endian. Validate bounds before reading each 16.16 value.
        int U16(int i) => BinaryPrimitives.ReadUInt16BigEndian(data.AsSpan(i));
        double Fixed(int i) => BinaryPrimitives.ReadInt32BigEndian(data.AsSpan(i)) / 65536.0;
        if (data.Length < 16 || U16(0) != 1) return null;
        int offset = U16(4), count = U16(8), stride = U16(10);
        if (offset < 16 || stride < 20 || count > 256 || offset + count * (long)stride > data.Length) return null;
        for (int i=0; i<count; i++, offset+=stride)
        {
            if (!data.AsSpan(offset,4).SequenceEqual("wght"u8)) continue;
            double min = Fixed(offset+4), normal = Fixed(offset+8), max = Fixed(offset+12);
            if (min < 1 || max > 1000 || min > normal || normal > max || Math.Ceiling(min) >= Math.Floor(max)) return null;
            return [(int)Math.Ceiling(min),(int)Math.Floor(max)];
        }
        return null;
    }

    // Small prefixes of the documented DirectWrite interfaces used by this catalog.
    // Members not invoked are declared for their inherited COM vtable positions.
    [DllImport("dwrite.dll", ExactSpelling=true)]
    [DefaultDllImportSearchPaths(DllImportSearchPath.System32)]
    private static extern int DWriteCreateFactory(int factoryType, ref Guid iid, out IFactory factory);

    [ComImport,Guid("B859EE5A-D838-4B5B-A2E8-1ADC7D93DB48"),InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    private interface IFactory
    {
        void GetSystemFontCollection(out ICollection collection,int checkForUpdates);
    }

    [ComImport,Guid("A84CEE02-3EEA-4EEE-A827-87C1A02A0FCC"),InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    private interface ICollection
    {
        [PreserveSig] uint GetFontFamilyCount();
        void GetFontFamily(uint index,out IFamily family);
    }

    [ComImport,Guid("DA20D8EF-812A-4C43-9802-62EC4ABD7ADD"),InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    private interface IFamily
    {
        void GetFontCollection();
        [PreserveSig] uint GetFontCount();
        void GetFont(uint index,out IFont font);
        void GetFamilyNames(out ILocalizedStrings names);
    }

    [ComImport,Guid("ACD16696-8C14-4F5D-877E-FE3FC1D32737"),InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    private interface IFont
    {
        void GetFontFamily();
        [PreserveSig] int GetWeight();
        [PreserveSig] int GetStretch();
        [PreserveSig] int GetStyle();
        [PreserveSig] int IsSymbolFont();
        void GetFaceNames();
        void GetInformationalStrings(int key,out ILocalizedStrings? names,out int exists);
        [PreserveSig] int GetSimulations();
        void GetMetrics();
        void HasCharacter(uint codePoint,out int exists);
        void CreateFontFace(out IFace face);
    }

    [ComImport,Guid("5F49804D-7024-4D43-BFA9-D25984F53849"),InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    private interface IFace
    {
        [PreserveSig] int GetFaceType();
        void GetFiles();
        [PreserveSig] uint GetIndex();
        [PreserveSig] int GetSimulations();
        [PreserveSig] int IsSymbolFont();
        void GetMetrics();
        [PreserveSig] ushort GetGlyphCount();
        void GetDesignGlyphMetrics();
        void GetGlyphIndices();
        void TryGetFontTable(uint tag,out IntPtr table,out uint size,out IntPtr context,out int exists);
        [PreserveSig] void ReleaseFontTable(IntPtr context);
    }

    [ComImport,Guid("08256209-099A-4B34-B86D-C22B110E7771"),InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    private interface ILocalizedStrings
    {
        [PreserveSig] uint GetCount();
        void FindLocaleName();
        void GetLocaleNameLength(uint index,out uint length);
        void GetLocaleName(uint index,[Out,MarshalAs(UnmanagedType.LPWStr)] StringBuilder name,uint size);
        void GetStringLength(uint index,out uint length);
        void GetString(uint index,[Out,MarshalAs(UnmanagedType.LPWStr)] StringBuilder name,uint size);
    }
}

