using System.IO;
using System.Runtime.CompilerServices;
using System.Runtime.InteropServices;
using System.Runtime.InteropServices.ComTypes;

namespace RI.DesktopHost;

internal sealed class WpdPhoneTransport : IPhoneTransport
{
    private static readonly Guid FolderType = new("27e2e392-a111-48e0-ab0c-e17705a05f85");
    private static readonly Guid StorageCategory = new("23f05bbc-15de-4c2a-a55b-a9af5ce412ef");
    private static readonly Guid ObjectFormat = new("ef6b490d-5cd8-437a-affc-da8b60ee4a3c");
    private static readonly Guid DeviceFormat = new("26d4979a-e643-4626-9e2b-736dc0c92fdc");
    private static readonly Guid ClientFormat = new("204d9f0c-2292-4080-9f42-40664e70f859");
    private static readonly PropertyKey Size = new(ObjectFormat, 11);
    private static readonly PropertyKey ContentType = new(ObjectFormat, 7);
    private static readonly PropertyKey Name = new(ObjectFormat, 4);
    private static readonly PropertyKey OriginalName = new(ObjectFormat, 12);
    private static readonly PropertyKey Created = new(ObjectFormat, 18);
    private static readonly PropertyKey Modified = new(ObjectFormat, 19);
    private static readonly PropertyKey Category = new(new Guid("8f052d93-abca-4fc5-a5ac-b01df4dbe598"), 2);
    private static readonly PropertyKey StorageType = new(new Guid("01a3057a-74d6-4e80-bea7-dc4c212ce50a"), 2);
    private static readonly PropertyKey Serial = new(DeviceFormat, 9);
    private static readonly PropertyKey Resource = new(new Guid("e81e79be-34f0-41bf-b53f-f1a06ae87842"), 0);
    private static string Guidance => global::IRSnap.InterfaceLanguage.Text("无法读取手机内部存储。请解锁手机，在 USB 选项中选择“文件传输 (MTP)”，然后刷新设备。", "Unlock your phone, select File transfer (MTP) under USB options, and refresh the device list.");
    private Device? _device;
    private Content? _content;
    private Properties? _properties;
    private Resources? _resources;
    private Keys? _keys;
    private bool _opened;

    public string DeviceKey { get; private set; }

    internal WpdPhoneTransport(string deviceId)
    {
        DeviceKey = "mtp:" + deviceId;
        try
        {
            _device = Create<Device>("f7c0039a-4762-488a-b4b3-760ef9a1ba9b");
            var client = Create<Values>("0c15d503-d017-47ce-9016-7b3f978721cc");
            try
            {
                client.SetStringValue(new PropertyKey(ClientFormat, 2), "IR");
                client.SetUnsignedIntegerValue(new PropertyKey(ClientFormat, 9), 0x80000000);
                _device.Open(deviceId, client);
                _opened = true;
            }
            finally { Release(client); }
            _device.Content(out var content);
            _content = content;
            content.Properties(out var properties);
            _properties = properties;
            content.Transfer(out var resources);
            _resources = resources;
            _keys = Create<Keys>("de2d022d-2480-43be-97f0-d1fa2cf98f4f");
            foreach (var key in new[] { Size, ContentType, Name, OriginalName, Created, Modified, Category, StorageType, Serial })
                _keys.Add(key);
            properties.GetValues("DEVICE", _keys, out var values);
            try
            {
                var serial = Read<string>(values, Serial);
                if (!string.IsNullOrWhiteSpace(serial)) DeviceKey = "mtp:" + serial;
            }
            finally { Release(values); }
        }
        catch (COMException)
        {
            Dispose();
            throw new PhoneDisconnectedException(Guidance);
        }
        catch
        {
            Dispose();
            throw;
        }
    }

    internal static PhoneDevice[] ListDevices()
    {
        var manager = Create<Manager>("0af10cec-2ecd-4b92-9581-34f6ae0637f3");
        try
        {
            manager.RefreshDeviceList();
            uint count = 0;
            manager.GetDevices(IntPtr.Zero, ref count);
            if (count == 0) return [];
            var capacity = checked((int)count);
            var ids = Marshal.AllocCoTaskMem(checked(capacity * IntPtr.Size));
            try
            {
                for (var index = 0; index < capacity; index++) Marshal.WriteIntPtr(ids, index * IntPtr.Size, IntPtr.Zero);
                manager.GetDevices(ids, ref count);
                var result = new List<PhoneDevice>();
                for (var index = 0; index < Math.Min(capacity, (int)count); index++)
                {
                    var id = Marshal.PtrToStringUni(Marshal.ReadIntPtr(ids, index * IntPtr.Size));
                    if (string.IsNullOrWhiteSpace(id)) continue;
                    uint characters = 0;
                    string? label = null;
                    try
                    {
                        manager.GetDeviceFriendlyName(id, IntPtr.Zero, ref characters);
                        if (characters is > 0 and < 4096)
                        {
                            var labelBuffer = Marshal.AllocCoTaskMem((int)characters * 2);
                            try { manager.GetDeviceFriendlyName(id, labelBuffer, ref characters); label = Marshal.PtrToStringUni(labelBuffer); }
                            finally { Marshal.FreeCoTaskMem(labelBuffer); }
                        }
                    }
                    catch (COMException) { }
                    result.Add(new PhoneDevice(id, string.IsNullOrWhiteSpace(label) ? global::IRSnap.InterfaceLanguage.Text("MTP 设备", "MTP device") : label, "ready"));
                }
                return result.ToArray();
            }
            finally
            {
                for (var index = 0; index < capacity; index++)
                    Marshal.FreeCoTaskMem(Marshal.ReadIntPtr(ids, index * IntPtr.Size));
                Marshal.FreeCoTaskMem(ids);
            }
        }
        finally { Release(manager); }
    }

    public async IAsyncEnumerable<PhoneFile> Scan(bool downloads, Action activity,
        [EnumeratorCancellation] CancellationToken cancellation)
    {
        using var stop = cancellation.Register(() => _ = Task.Run(Cancel));
        var availableStorage = ReadChildren("DEVICE", activity, cancellation)
            .Where(item => item.Category == StorageCategory).ToArray();
        var internalStorage = availableStorage.Where(item => item.StorageType is 1 or 3).ToArray();
        if (internalStorage.Length == 0 && availableStorage.Length == 1 &&
            availableStorage[0].StorageType == 0 &&
            (availableStorage[0].Name.Contains("internal", StringComparison.OrdinalIgnoreCase) ||
             availableStorage[0].Name.Contains("内部", StringComparison.Ordinal))) internalStorage = availableStorage;
        if (internalStorage.Length == 0) throw new PhoneDisconnectedException(Guidance);

        var folders = new Stack<(string Id, string Path, int Depth)>();
        foreach (var storage in internalStorage.Take(1))
        foreach (var root in ReadChildren(storage.Id, activity, cancellation))
            if (root.IsFolder && PhoneImportRules.AllowRoot(root.Name, downloads)) folders.Push((root.Id, root.Name, 1));

        var visited = new HashSet<string>(StringComparer.Ordinal);
        while (folders.TryPop(out var folder))
        {
            cancellation.ThrowIfCancellationRequested();
            if (folder.Depth > 64 || !visited.Add(folder.Id)) continue;
            var children = ReadChildren(folder.Id, activity, cancellation).ToList();
            if (PhoneImportRules.HasNoMedia(children.Select(child => child.Name))) continue;
            foreach (var child in children)
            {
                cancellation.ThrowIfCancellationRequested();
                var path = folder.Path + "/" + child.Name;
                if (child.IsFolder && !PhoneImportRules.SkipDirectory(child.Name))
                    folders.Push((child.Id, path, folder.Depth + 1));
                else if (!child.IsFolder && child.Size is >= 0 && PhoneImportRules.AllowMediaPath(path, downloads))
                    yield return new PhoneFile(child.Id, path, child.Size, child.ModifiedAt, child.CreatedAt);
            }
            await Task.Yield();
        }
    }

    public async Task Copy(PhoneFile file, Stream destination, Action activity, CancellationToken cancellation)
    {
        using var stop = cancellation.Register(() => _ = Task.Run(Cancel));
        IStream? source = null;
        var count = Marshal.AllocCoTaskMem(sizeof(int));
        try
        {
            uint suggested = 0;
            _resources!.GetStream(file.Id, Resource, 0, ref suggested, out source);
            var buffer = new byte[(int)Math.Clamp(suggested, 64 * 1024u, 512 * 1024u)];
            while (true)
            {
                cancellation.ThrowIfCancellationRequested();
                Marshal.WriteInt32(count, 0);
                source.Read(buffer, buffer.Length, count);
                var read = Marshal.ReadInt32(count);
                if (read == 0) return;
                if (read < 0 || read > buffer.Length) throw new IOException(global::IRSnap.InterfaceLanguage.Text("手机返回了无效的读取长度。", "Invalid length returned by phone."));
                await destination.WriteAsync(buffer.AsMemory(0, read), cancellation);
                activity();
            }
        }
        catch (COMException ex)
        {
            cancellation.ThrowIfCancellationRequested();
            if ((uint)ex.HResult is 0x8007048F or 0x800701B1 or 0x80070015 or 0x80010108 or 0x800706BA)
                throw new PhoneDisconnectedException(Guidance);
            throw new IOException(global::IRSnap.InterfaceLanguage.Text("无法读取手机上的这个文件。", "Cannot read phone file."));
        }
        finally { Marshal.FreeCoTaskMem(count); Release(source); }
    }

    private IEnumerable<Node> ReadChildren(string parent, Action activity, CancellationToken cancellation)
    {
        _content!.EnumObjects(0, parent, null, out var enumerator);
        var size = 32 * IntPtr.Size;
        var buffer = Marshal.AllocCoTaskMem(size);
        try
        {
            while (true)
            {
                cancellation.ThrowIfCancellationRequested();
                for (var i = 0; i < 32; i++) Marshal.WriteIntPtr(buffer, i * IntPtr.Size, IntPtr.Zero);
                var result = enumerator.Next(32, buffer, out var count);
                var ids = new string?[Math.Min(count, 32u)];
                for (var i = 0; i < ids.Length; i++)
                {
                    var ptr = Marshal.ReadIntPtr(buffer, i * IntPtr.Size);
                    ids[i] = Marshal.PtrToStringUni(ptr);
                    Marshal.FreeCoTaskMem(ptr);
                }
                if (result < 0) Marshal.ThrowExceptionForHR(result);
                if (count == 0) yield break;
                foreach (var id in ids)
                {
                    cancellation.ThrowIfCancellationRequested();
                    activity();
                    if (id is null) continue;
                    Node? child;
                    try { child = ReadNode(id); }
                    catch (COMException ex) when ((uint)ex.HResult is 0x80070002 or 0x80070490) { continue; }
                    if (child is not null) yield return child;
                }
            }
        }
        finally { Marshal.FreeCoTaskMem(buffer); Release(enumerator); }
    }

    private Node? ReadNode(string id)
    {
        _properties!.GetValues(id, _keys, out var values);
        try
        {
            var folder = Read<Guid>(values, ContentType) == FolderType;
            var name = folder ? Read<string>(values, Name) :
                Read<string>(values, OriginalName) ?? Read<string>(values, Name);
            if (string.IsNullOrEmpty(name) || name.Contains('/')) return null;
            return new Node(id, name, folder, Read<Guid>(values, Category), Read<uint>(values, StorageType),
                Read<ulong>(values, Size) is var size && size <= long.MaxValue ? (long)size : -1,
                ReadDate(values, Modified), ReadDate(values, Created));
        }
        finally { Release(values); }
    }

    private sealed record Node(string Id, string Name, bool IsFolder, Guid Category, uint StorageType,
        long Size, long ModifiedAt, long CreatedAt);

    private static long ReadDate(Values values, PropertyKey key)
    {
        if (values.GetValue(key, out var data) < 0) return 0;
        try
        {
            return data.Type switch
            {
                7 => new DateTimeOffset(DateTime.FromOADate(data.Date)).ToUnixTimeMilliseconds(),
                64 => DateTimeOffset.FromFileTime(unchecked((long)data.Unsigned)).ToUnixTimeMilliseconds(),
                _ => 0
            };
        }
        catch (ArgumentException) { return 0; }
        finally { PropVariantClear(ref data); }
    }

    private static T? Read<T>(Values values, PropertyKey key)
    {
        if (values.GetValue(key, out var data) < 0) return default;
        try
        {
            object? result = data.Type switch
            {
                19 => (uint)data.Unsigned, 21 => data.Unsigned,
                31 => Marshal.PtrToStringUni(data.Pointer),
                72 when data.Pointer != IntPtr.Zero => Marshal.PtrToStructure<Guid>(data.Pointer),
                _ => null
            };
            return result is T value ? value : default;
        }
        finally { PropVariantClear(ref data); }
    }

    private static T Create<T>(string id)
        => (T)Activator.CreateInstance(Type.GetTypeFromCLSID(new Guid(id), true)!)!;
    private static void Release(object? value) { if (value is not null) Marshal.ReleaseComObject(value); }
    private void Cancel()
    {
        try { _device?.Cancel(); } catch (Exception ex) when (ex is COMException or InvalidComObjectException) { }
    }

    public void Dispose()
    {
        Release(_keys); Release(_resources); Release(_properties); Release(_content);
        try { if (_opened) _device?.Close(); } catch (COMException) { }
        finally { Release(_device); _device = null; }
    }

    [StructLayout(LayoutKind.Sequential)]
    private readonly record struct PropertyKey(Guid Format, uint Id);

    [StructLayout(LayoutKind.Explicit, Size = 24)]
    private struct PropVariant
    {
        [FieldOffset(0)] internal ushort Type;
        [FieldOffset(8)] internal ulong Unsigned;
        [FieldOffset(8)] internal double Date;
        [FieldOffset(8)] internal IntPtr Pointer;
    }

    [DllImport("ole32.dll")]
    private static extern int PropVariantClear(ref PropVariant value);

    [ComImport, Guid("a1567595-4c2f-4574-a6fa-ecef917b9a40"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    private interface Manager
    {
        void GetDevices(IntPtr ids, ref uint count);
        void RefreshDeviceList();
        void GetDeviceFriendlyName([MarshalAs(UnmanagedType.LPWStr)] string id, IntPtr name, ref uint length);
    }

    [ComImport, Guid("625e2df8-6392-4cf0-9ad1-3cfa5f17775c"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    private interface Device
    {
        void Open([MarshalAs(UnmanagedType.LPWStr)] string id, Values client);
        void UnusedSendCommand();
        void Content(out Content content);
        void UnusedCapabilities();
        void Cancel();
        void Close();
    }

    [ComImport, Guid("6a96ed84-7c73-4480-9938-bf5af477d426"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    private interface Content
    {
        void EnumObjects(uint flags, [MarshalAs(UnmanagedType.LPWStr)] string parent, Values? filter, out ObjectIds enumerator);
        void Properties(out Properties properties);
        void Transfer(out Resources resources);
    }

    [ComImport, Guid("10ece955-cf41-4728-bfa0-41eedf1bbf19"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    private interface ObjectIds
    {
        [PreserveSig] int Next(uint size, IntPtr ids, out uint count);
    }

    [ComImport, Guid("7f6d695c-03df-4439-a809-59266beee3a6"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    private interface Properties
    {
        void UnusedGetSupported();
        void UnusedGetAttributes();
        void GetValues([MarshalAs(UnmanagedType.LPWStr)] string id, Keys? keys, out Values values);
    }

    [ComImport, Guid("fd8878ac-d841-4d17-891c-e6829cdb6934"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    private interface Resources
    {
        void UnusedGetSupported();
        void UnusedGetAttributes();
        void GetStream([MarshalAs(UnmanagedType.LPWStr)] string id, in PropertyKey key,
            uint mode, ref uint optimalBuffer, out IStream stream);
    }

    [ComImport, Guid("dada2357-e0ad-492e-98db-dd61c53ba353"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    private interface Keys
    {
        void UnusedCount();
        void UnusedGetAt();
        void Add(in PropertyKey key);
    }

    [ComImport, Guid("6848f6f2-3155-4f86-b6f5-263eeeab3143"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    private interface Values
    {
        void UnusedGetCount();
        void UnusedGetAt();
        void UnusedSetValue();
        [PreserveSig] int GetValue(in PropertyKey key, out PropVariant value);
        void SetStringValue(in PropertyKey key, [MarshalAs(UnmanagedType.LPWStr)] string value);
        void UnusedGetString();
        void SetUnsignedIntegerValue(in PropertyKey key, uint value);
    }
}
