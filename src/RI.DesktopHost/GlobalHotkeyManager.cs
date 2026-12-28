using System.Runtime.InteropServices;
using System.Text.Json;

namespace RI.DesktopHost;

internal sealed class GlobalHotkeyManager(IntPtr window) : IDisposable
{
    internal const int MessageId = 0x0312; // WM_HOTKEY
    internal const int FirstId = 0x4c10;
    private const uint NoRepeat = 0x4000;
    private const int AlreadyRegistered = 1409;
    private static readonly string[] Actions =
        ["global.playPause", "global.previous", "global.next", "global.toggleWindow"];

    private readonly Dictionary<int, Chord> _registered = new();
    private bool _disposed;

    private readonly record struct Chord(uint Modifiers, uint Key);
    internal sealed record Registration(string Status, int? ErrorCode = null);

    internal Dictionary<string, Registration> Apply(JsonElement args)
    {
        ObjectDisposedException.ThrowIf(_disposed, this);
        if (args.ValueKind != JsonValueKind.Object || !args.TryGetProperty("bindings", out var bindings) ||
            bindings.ValueKind != JsonValueKind.Object)
            throw new ArgumentException(global::IRSnap.InterfaceLanguage.Text("全局快捷键设置格式不正确。", "Invalid global shortcuts."));

        var desired = new Dictionary<int, Chord>();
        var result = new Dictionary<string, Registration>(StringComparer.Ordinal);
        var used = new HashSet<Chord>();
        for (var i = 0; i < Actions.Length; i++)
        {
            var action = Actions[i];
            if (!bindings.TryGetProperty(action, out var value) || value.ValueKind == JsonValueKind.Null)
            {
                result.Add(action, new("unbound"));
                continue;
            }

            if (value.ValueKind == JsonValueKind.String && TryParse(value.GetString(), out var mods, out var key) &&
                used.Add(new Chord(mods, key)))
                desired.Add(FirstId + i, new Chord(mods, key));
            else
                result.Add(action, new("invalid"));
        }

        // Release all changed chords first so moving a binding between actions works.
        foreach (var (id, chord) in _registered.ToArray())
        {
            if (desired.TryGetValue(id, out var next) && next == chord) continue;
            _ = UnregisterHotKey(window, id);
            _registered.Remove(id);
        }

        foreach (var (id, chord) in desired)
        {
            var action = Actions[id - FirstId];
            if (_registered.ContainsKey(id))
            {
                result.Add(action, new("registered"));
                continue;
            }

            if (RegisterHotKey(window, id, chord.Modifiers | NoRepeat, chord.Key))
            {
                _registered.Add(id, chord);
                result.Add(action, new("registered"));
            }
            else
            {
                var error = Marshal.GetLastPInvokeError();
                result.Add(action, new(error == AlreadyRegistered ? "occupied" : "invalid", error));
            }
        }

        return result;
    }

    internal bool TryResolveMessage(int message, int id, long lParam, out string? action)
    {
        action = null;
        if (message != MessageId || !_registered.TryGetValue(id, out var chord) ||
            (lParam & 0x0f) != chord.Modifiers || ((lParam >> 16) & 0xffff) != chord.Key)
            return false;
        action = Actions[id - FirstId];
        return true;
    }

    internal static bool TryParse(string? binding, out uint modifiers, out uint key)
    {
        modifiers = key = 0;
        if (binding is null || binding.Length > 64) return false;
        var parts = binding.Split('+');
        if (parts.Length is < 2 or > 5) return false;
        foreach (var token in parts[..^1])
        {
            var flag = token switch { "Ctrl" => 2u, "Alt" => 1u, "Shift" => 4u, "Win" => 8u, _ => 0u };
            if (flag == 0 || (modifiers & flag) != 0) return false;
            modifiers |= flag;
        }

        key = GetVirtualKey(parts[^1]);
        return (modifiers & 0x0b) != 0 && key != 0;
    }

    private static uint GetVirtualKey(string code)
    {
        if (code.Length == 4 && code.StartsWith("Key", StringComparison.Ordinal) && code[3] is >= 'A' and <= 'Z')
            return code[3];
        if (code.Length == 6 && code.StartsWith("Digit", StringComparison.Ordinal) && code[5] is >= '0' and <= '9')
            return code[5];
        if (code.Length == 7 && code.StartsWith("Numpad", StringComparison.Ordinal) && code[6] is >= '0' and <= '9')
            return (uint)(0x60 + code[6] - '0');
        if (code.Length is 2 or 3 && code[0] == 'F' && uint.TryParse(code.AsSpan(1), out var function) && function is >= 1 and <= 12)
            return 0x6f + function;
        return code switch
        {
            "Backspace" => 0x08,
            "Tab" => 0x09,
            "Enter" or "NumpadEnter" => 0x0d,
            "Escape" => 0x1b,
            "Space" => 0x20,
            "PageUp" => 0x21,
            "PageDown" => 0x22,
            "End" => 0x23,
            "Home" => 0x24,
            "ArrowLeft" => 0x25,
            "ArrowUp" => 0x26,
            "ArrowRight" => 0x27,
            "ArrowDown" => 0x28,
            "Insert" => 0x2d,
            "Delete" => 0x2e,
            "NumpadMultiply" => 0x6a,
            "NumpadAdd" => 0x6b,
            "NumpadSubtract" => 0x6d,
            "NumpadDecimal" => 0x6e,
            "NumpadDivide" => 0x6f,
            "Semicolon" => 0xba,
            "Equal" => 0xbb,
            "Comma" => 0xbc,
            "Minus" => 0xbd,
            "Period" => 0xbe,
            "Slash" => 0xbf,
            "Backquote" => 0xc0,
            "BracketLeft" => 0xdb,
            "Backslash" => 0xdc,
            "BracketRight" => 0xdd,
            "Quote" => 0xde,
            "IntlBackslash" => 0xe2,
            _ => 0
        };
    }

    public void Dispose()
    {
        if (_disposed) return;
        foreach (var id in _registered.Keys) _ = UnregisterHotKey(window, id);
        _registered.Clear();
        _disposed = true;
    }

    [DllImport("user32.dll", ExactSpelling = true, SetLastError = true)]
    [return: MarshalAs(UnmanagedType.Bool)]
    private static extern bool RegisterHotKey(IntPtr hwnd, int id, uint modifiers, uint virtualKey);

    [DllImport("user32.dll", ExactSpelling = true, SetLastError = true)]
    [return: MarshalAs(UnmanagedType.Bool)]
    private static extern bool UnregisterHotKey(IntPtr hwnd, int id);
}
