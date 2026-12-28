using System.Runtime.InteropServices;

namespace RI.DesktopHost;

// SDK ABI for TypedEventHandler<SystemMediaTransportControls, SystemMediaTransportControlsButtonPressedEventArgs>.
[ComVisible(true)]
[Guid("0557e996-7b23-5bae-aa81-ea0d671143a4")]
[InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
public interface ISmtcButtonPressedHandler
{
    [PreserveSig]
    int Invoke(IntPtr sender, IntPtr args);
}

internal sealed class NativeSystemMediaSession : IDisposable
{
    private static readonly Guid InteropId = new("ddb0472d-c911-4a1f-86d9-dc3d71a95f5a");
    private static readonly Guid ControlsId = new("99fa3ff4-1742-42a6-902e-087d41f965ec");
    private static readonly Guid MusicProperties2Id = new("00368462-97d3-44b9-b00f-008afcefaf18");

    // Mirrors Windows SDK windows.media.h and systemmediatransportcontrolsinterop.h.
    // IInspectable occupies slots 0–5 on each of these WinRT interfaces.
    private const int GetForWindow = 6;
    private const int ReadPlaybackStatus = 6;
    private const int WritePlaybackStatus = 7;
    private const int ReadDisplayUpdater = 8;
    private const int ReadIsEnabled = 10;
    private const int WriteIsEnabled = 11;
    private const int WritePlayEnabled = 13;
    private const int WriteStopEnabled = 15;
    private const int WritePauseEnabled = 17;
    private const int WritePreviousEnabled = 25;
    private const int WriteNextEnabled = 27;
    private const int AddButtonPressed = 32;
    private const int RemoveButtonPressed = 33;
    private const int WritePlaybackType = 7;
    private const int ReadMusicProperties = 12;
    private const int CommitDisplayMetadata = 17;
    private const int ReadTitle = 6;
    private const int WriteTitle = 7;
    private const int ReadArtist = 10;
    private const int WriteArtist = 11;
    private const int ReadAlbumTitle = 6;
    private const int WriteAlbumTitle = 7;
    private const int ReadButton = 6;

    private readonly Action<string> _onCommand;
    private IntPtr _controls;
    private long _buttonToken;
    private bool _subscribed;
    private bool _disposed;
    private Snapshot? _last;

    internal sealed record Snapshot(string Title, string Artist, string Album, string State, bool Enabled);

    private NativeSystemMediaSession(IntPtr controls, Action<string> onCommand)
    {
        _controls = controls;
        _onCommand = onCommand;
    }

    internal static NativeSystemMediaSession Create(IntPtr window, Action<string> onCommand)
    {
        // Only the small set of WinRT SDK interfaces used below is needed for this desktop app.
        Check(RoInitialize(0)); // RO_INIT_SINGLETHREADED, called on the HWND dispatcher thread
        IntPtr activationClass = IntPtr.Zero;
        IntPtr factory = IntPtr.Zero;
        NativeSystemMediaSession? session = null;
        try
        {
            activationClass = NewString("Windows.Media.SystemMediaTransportControls");
            Check(RoGetActivationFactory(activationClass, in InteropId, out factory));
            Check(Slot<GetForWindowCall>(factory, GetForWindow)(factory, window, in ControlsId, out var controls));
            session = new(controls, onCommand);
            session.Initialize();
            return session;
        }
        catch
        {
            if (session is not null) session.Dispose();
            else RoUninitialize();
            throw;
        }
        finally
        {
            if (factory != IntPtr.Zero) _ = Marshal.Release(factory);
            if (activationClass != IntPtr.Zero) _ = WindowsDeleteString(activationClass);
        }
    }

    private void Initialize()
    {
        SetBoolean(_controls, WriteIsEnabled, false);
        foreach (var slot in new[] { WritePlayEnabled, WriteStopEnabled, WritePauseEnabled, WritePreviousEnabled, WriteNextEnabled })
            SetBoolean(_controls, slot, true);
        Update("", "", "", "stopped");

        var sink = CreateButtonPressedHandler();
        var callback = Marshal.GetComInterfaceForObject(sink, typeof(ISmtcButtonPressedHandler));
        try
        {
            Check(Slot<AddHandlerCall>(_controls, AddButtonPressed)(_controls, callback, out _buttonToken));
            _subscribed = true;
        }
        finally
        {
            _ = Marshal.Release(callback);
        }
    }

    internal void Update(string title, string artist, string album, string state)
    {
        ObjectDisposedException.ThrowIf(_disposed, this);
        var playbackStatus = state switch
        {
            "playing" => 3,
            "paused" => 4,
            "stopped" => 2,
            _ => throw new ArgumentException(global::IRSnap.InterfaceLanguage.Text("播放状态无效。", "Invalid playback state."), nameof(state))
        };
        var enabled = title.Length != 0;
        var next = new Snapshot(title, artist, album, state, enabled);
        if (_last == next) return;
        if (_last is null || _last.Title != title || _last.Artist != artist || _last.Album != album)
            UseMusicProperties(initializeType: _last is null, (music, albumMusic, updater) =>
            {
                SetString(music, WriteTitle, title);
                SetString(music, WriteArtist, artist);
                SetString(albumMusic, WriteAlbumTitle, album);
                Check(Slot<Call>(updater, CommitDisplayMetadata)(updater));
            });

        Check(Slot<SetIntCall>(_controls, WritePlaybackStatus)(_controls, playbackStatus));
        SetBoolean(_controls, WriteIsEnabled, enabled);
        _last = next;
    }

    internal Snapshot ReadSnapshot()
    {
        Check(Slot<GetIntCall>(_controls, ReadPlaybackStatus)(_controls, out var playbackStatus));
        Check(Slot<GetBoolCall>(_controls, ReadIsEnabled)(_controls, out var enabled));
        var state = playbackStatus switch { 3 => "playing", 4 => "paused", _ => "stopped" };
        string title = "", artist = "", album = "";
        UseMusicProperties(initializeType: false, (music, albumMusic, _) =>
        {
            title = GetString(music, ReadTitle);
            artist = GetString(music, ReadArtist);
            album = GetString(albumMusic, ReadAlbumTitle);
        });
        return new(title, artist, album, state, enabled != 0);
    }

    private void UseMusicProperties(bool initializeType, Action<IntPtr, IntPtr, IntPtr> use)
    {
        var updater = GetPointer(_controls, ReadDisplayUpdater);
        try
        {
            if (initializeType) Check(Slot<SetIntCall>(updater, WritePlaybackType)(updater, 1)); // MediaPlaybackType.Music
            var music = GetPointer(updater, ReadMusicProperties);
            try
            {
                Check(Marshal.QueryInterface(music, in MusicProperties2Id, out var albumMusic));
                try { use(music, albumMusic, updater); }
                finally { _ = Marshal.Release(albumMusic); }
            }
            finally { _ = Marshal.Release(music); }
        }
        finally { _ = Marshal.Release(updater); }
    }

    internal ISmtcButtonPressedHandler CreateButtonPressedHandler() => new ButtonSink(this);

    private void DispatchButton(int button)
    {
        var command = button switch { 0 => "play", 1 => "pause", 2 => "stop", 6 => "next", 7 => "prev", _ => null };
        if (command is not null && !Volatile.Read(ref _disposed)) _onCommand(command);
    }

    [ComVisible(true)]
    [ClassInterface(ClassInterfaceType.None)]
    private sealed class ButtonSink(NativeSystemMediaSession session) : ISmtcButtonPressedHandler
    {
        public int Invoke(IntPtr sender, IntPtr args)
        {
            if (args == IntPtr.Zero) return unchecked((int)0x80004003); // E_POINTER
            try
            {
                var hr = Slot<GetIntCall>(args, ReadButton)(args, out var button);
                if (hr >= 0) session.DispatchButton(button);
                return hr;
            }
            catch (Exception ex) { return Marshal.GetHRForException(ex); }
        }
    }

    public void Dispose()
    {
        if (_disposed) return;
        Volatile.Write(ref _disposed, true);
        if (_controls != IntPtr.Zero)
        {
            if (_subscribed) _ = Slot<RemoveHandlerCall>(_controls, RemoveButtonPressed)(_controls, _buttonToken);
            _ = Slot<SetBoolCall>(_controls, WriteIsEnabled)(_controls, 0);
            _ = Marshal.Release(_controls);
            _controls = IntPtr.Zero;
        }
        RoUninitialize();
    }

    private static T Slot<T>(IntPtr instance, int index) where T : Delegate =>
        instance == IntPtr.Zero
            ? throw new COMException(global::IRSnap.InterfaceLanguage.Text("SMTC 接口指针为空。", "SMTC unavailable."), unchecked((int)0x80004003))
            : Marshal.GetDelegateForFunctionPointer<T>(Marshal.ReadIntPtr(Marshal.ReadIntPtr(instance), index * IntPtr.Size));

    private static void Check(int result) => Marshal.ThrowExceptionForHR(result);

    private static IntPtr NewString(string text)
    {
        Check(WindowsCreateString(text, text.Length, out var hString));
        return hString;
    }

    private static IntPtr GetPointer(IntPtr instance, int index)
    {
        Check(Slot<GetPointerCall>(instance, index)(instance, out var value));
        return value;
    }

    private static void SetBoolean(IntPtr instance, int index, bool value) =>
        Check(Slot<SetBoolCall>(instance, index)(instance, value ? (byte)1 : (byte)0));

    private static void SetString(IntPtr instance, int index, string value)
    {
        var hString = NewString(value);
        try { Check(Slot<SetPointerCall>(instance, index)(instance, hString)); }
        finally { _ = WindowsDeleteString(hString); }
    }

    private static string GetString(IntPtr instance, int index)
    {
        var hString = GetPointer(instance, index);
        try
        {
            var chars = WindowsGetStringRawBuffer(hString, out var length);
            return length == 0 ? "" : Marshal.PtrToStringUni(chars, length) ?? "";
        }
        finally { _ = WindowsDeleteString(hString); }
    }

    [UnmanagedFunctionPointer(CallingConvention.Winapi)] private delegate int GetForWindowCall(IntPtr self, IntPtr hwnd, in Guid iid, out IntPtr result);
    [UnmanagedFunctionPointer(CallingConvention.Winapi)] private delegate int Call(IntPtr self);
    [UnmanagedFunctionPointer(CallingConvention.Winapi)] private delegate int GetPointerCall(IntPtr self, out IntPtr value);
    [UnmanagedFunctionPointer(CallingConvention.Winapi)] private delegate int SetPointerCall(IntPtr self, IntPtr value);
    [UnmanagedFunctionPointer(CallingConvention.Winapi)] private delegate int GetBoolCall(IntPtr self, out byte value);
    [UnmanagedFunctionPointer(CallingConvention.Winapi)] private delegate int SetBoolCall(IntPtr self, byte value);
    [UnmanagedFunctionPointer(CallingConvention.Winapi)] private delegate int GetIntCall(IntPtr self, out int value);
    [UnmanagedFunctionPointer(CallingConvention.Winapi)] private delegate int SetIntCall(IntPtr self, int value);
    [UnmanagedFunctionPointer(CallingConvention.Winapi)] private delegate int AddHandlerCall(IntPtr self, IntPtr handler, out long token);
    [UnmanagedFunctionPointer(CallingConvention.Winapi)] private delegate int RemoveHandlerCall(IntPtr self, long token);

    [DllImport("combase.dll", ExactSpelling = true)] private static extern int RoInitialize(int initType);
    [DllImport("combase.dll", ExactSpelling = true)] private static extern void RoUninitialize();
    [DllImport("combase.dll", ExactSpelling = true)] private static extern int RoGetActivationFactory(IntPtr classId, in Guid iid, out IntPtr factory);
    [DllImport("combase.dll", ExactSpelling = true, CharSet = CharSet.Unicode)] private static extern int WindowsCreateString(string text, int length, out IntPtr result);
    [DllImport("combase.dll", ExactSpelling = true)] private static extern int WindowsDeleteString(IntPtr value);
    [DllImport("combase.dll", ExactSpelling = true)] private static extern IntPtr WindowsGetStringRawBuffer(IntPtr value, out int length);
}
