using System.Runtime.InteropServices;
using System.Text.Json;

namespace RI.DesktopHost;

// Only a video viewer with an explicitly selected endpoint creates a sink.
// Audio is already decoded, rate-adjusted and mixed by the existing player.
internal sealed class VideoOutput : IDisposable
{
    private const int Bytes = 4096; // 1024 stereo PCM16 frames at 48 kHz
    private const int Done = 1, InQueue = 16;
    private static readonly uint HeaderSize = (uint)Marshal.SizeOf<Header>();
    private readonly List<(IntPtr Head, IntPtr Data)> slots = [];
    private int cursor;
    private IntPtr handle;
    private readonly string token = Guid.NewGuid().ToString("N");
    private int writes, signal;
    private static readonly int FlagOffset = (int)Marshal.OffsetOf<Header>(nameof(Header.Flags));

    [StructLayout(LayoutKind.Sequential, CharSet=CharSet.Unicode)]
    private struct Caps
    {
        public ushort Mid, Pid;
        public uint Version;
        [MarshalAs(UnmanagedType.ByValTStr, SizeConst=32)] public string Name;
        public uint Formats;
        public ushort Channels, Reserved;
        public uint Support;
    }
    [StructLayout(LayoutKind.Sequential, Pack=2)]
    private struct Format
    {
        public ushort Tag, Channels;
        public uint Rate, ByteRate;
        public ushort Align, Bits, Extra;
    }
    [StructLayout(LayoutKind.Sequential)]
    private struct Header
    {
        public IntPtr Data;
        public uint Size, Recorded;
        public IntPtr User;
        public uint Flags, Loops;
        public IntPtr Next, Reserved;
    }
    [DllImport("winmm.dll")] private static extern uint waveOutGetNumDevs();
    [DllImport("winmm.dll")] private static extern uint waveOutGetDevCapsW(nuint id, out Caps caps, uint size);
    [DllImport("winmm.dll")] private static extern uint waveOutOpen(out IntPtr handle, uint device, ref Format format, IntPtr callback, IntPtr instance, uint flags);
    [DllImport("winmm.dll")] private static extern uint waveOutPrepareHeader(IntPtr handle, IntPtr header, uint size);
    [DllImport("winmm.dll")] private static extern uint waveOutWrite(IntPtr handle, IntPtr header, uint size);
    [DllImport("winmm.dll")] private static extern uint waveOutReset(IntPtr handle);
    [DllImport("winmm.dll")] private static extern uint waveOutUnprepareHeader(IntPtr handle, IntPtr header, uint size);
    [DllImport("winmm.dll")] private static extern uint waveOutClose(IntPtr handle);

    private sealed record Device(string Id, string Name);
    private static IEnumerable<Device> Devices()
    {
        var count = waveOutGetNumDevs();
        for (uint n=0; n<count; n++)
            if (waveOutGetDevCapsW(n, out var caps, (uint)Marshal.SizeOf<Caps>())==0)
                yield return new(n.ToString(System.Globalization.CultureInfo.InvariantCulture), caps.Name);
    }

    internal static object Request(ref VideoOutput? output, JsonElement args)
    {
        switch(args.GetProperty("action").GetString())
        {
            case "list": return Devices().ToArray();
            case "open":
                var device = new Device(args.GetProperty("device").GetString()!,args.GetProperty("name").GetString()!);
                if (!Devices().Contains(device)) throw new InvalidOperationException("Device unavailable");
                var next = new VideoOutput(uint.Parse(device.Id, System.Globalization.CultureInfo.InvariantCulture));
                output?.Dispose();
                output=next;
                return next.token;
            case "inspect" when App.TestRunUsesIsolatedData: return new {active=output!=null, writes=output?.writes??0,signal=output?.signal??0};
        }
        if(output==null || args.GetProperty("token").GetString()!=output.token) return false;
        switch(args.GetProperty("action").GetString())
        {
            case "close": output.Dispose();output=null;return true;
            case "flush": return waveOutReset(output.handle)==0;
            case "pcm": return output.Write(args.GetProperty("data"));
            default: throw new ArgumentException();
        }
    }

    private VideoOutput(uint device)
    {
        Format format = new(){Tag=1,Channels=2,Rate=48000,ByteRate=192000,Align=4,Bits=16};
        if(waveOutOpen(out handle,device,ref format,0,0,0)!=0)throw new InvalidOperationException("Audio output unavailable");
        try
        {
            // Bounded ring. Never block the window thread or reuse an in-flight header.
            for(int i=0;i<5;i++)
            {
                var data=Marshal.AllocHGlobal(Bytes);
                var head=Marshal.AllocHGlobal((int)HeaderSize);
                Marshal.StructureToPtr(new Header{Data=data,Size=Bytes,Flags=0},head,false);
                if(waveOutPrepareHeader(handle,head,HeaderSize)!=0)
                {
                    Marshal.FreeHGlobal(data);Marshal.FreeHGlobal(head);
                    throw new InvalidOperationException("Audio format unavailable");
                }
                slots.Add((head,data));
            }
        }
        catch { Dispose();throw; }
    }

    private bool Write(JsonElement block)
    {
        var (head,data)=slots[cursor];
        var flags=Marshal.ReadInt32(head,FlagOffset);
        if((flags & InQueue)!=0 && (flags & Done)==0)return true;
        var bytes=block.GetBytesFromBase64();
        if(bytes.Length!=Bytes)return false;
        // Isolated desktop tests exercise the real renderer and device with silence.
        if(App.TestRunUsesIsolatedData)
        {
            if(bytes.AsSpan().ContainsAnyExcept((byte)0))signal++;
            Array.Clear(bytes);
        }
        Marshal.Copy(bytes,0,data,Bytes);
        if(waveOutWrite(handle,head,HeaderSize)!=0)return false;
        cursor=(cursor+1)%slots.Count;
        writes++;
        return true;
    }
    public void Dispose()
    {
        if(handle==0)return;
        waveOutReset(handle);
        foreach(var (head,data) in slots)
        {
            if(waveOutUnprepareHeader(handle,head,HeaderSize)!=0)continue;
            Marshal.FreeHGlobal(head);
            Marshal.FreeHGlobal(data);
        }
        slots.Clear();
        waveOutClose(handle);
        handle=0;
    }
}
