using System.IO;
using System.Text.Json;
using RI.Infrastructure.Data;

namespace RI.DesktopHost;

// Kept outside the broad UI patch endpoint. Only the workbench can change
// capabilities, and the durable value takes priority over legacy file presence.
internal sealed record StudioOptions(bool Assistant = false, bool Widgets = false)
{
    private const string Key = "StudioOptionsV1";
    private static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web);

    internal static StudioOptions Legacy(string root) => new(
        File.Exists(Path.Combine(root, "assistant-access-v1.json")) ||
        File.Exists(Path.Combine(root, "assistant-chat-v1.json")) ||
        File.Exists(Path.Combine(root, "assistant-history-v1.bin")) ||
        File.Exists(Path.Combine(root, "AssistantClients", "profiles.json")),
        File.Exists(Path.Combine(root, "desktop-widgets-v1.json")));

    internal static StudioOptions Load()
    {
        var settings = new SettingsStore();
        var saved = settings.Get(Key);
        if (saved != null)
            return JsonSerializer.Deserialize<StudioOptions>(saved, Json) ?? throw new InvalidDataException();
        var result = Legacy(DatabaseFactory.DataDirectory);
        settings.Set(Key, JsonSerializer.Serialize(result, Json));
        return result;
    }

    internal void Save() => new SettingsStore().Set(Key, JsonSerializer.Serialize(this, Json));
}

public partial class MainWindow
{
    private readonly SemaphoreSlim _studioOptionLock = new(1,1);
    private StudioOptions? _studioOptions;
    internal bool AssistantEnabled => !_closed && _studioOptions?.Assistant == true;
    internal bool WidgetsEnabled => !_closed && _studioOptions?.Widgets == true;
    internal bool AssistantCreated => _assistant != null;

    private async Task<StudioOptions> StudioOptionsRequest(JsonElement args, bool write)
    {
        await _studioOptionLock.WaitAsync();
        try
        {
            _studioOptions ??= await Task.Run(StudioOptions.Load);
            if (!write) return _studioOptions;
            if (_closed) throw new OperationCanceledException();
            var enabled = args.GetProperty("enabled").GetBoolean();
            var previous = _studioOptions;
            var next = args.GetProperty("feature").GetString() switch
            {
                "assistant" => previous with { Assistant = enabled },
                "widgets" => previous with { Widgets = enabled },
                _ => throw new ArgumentException("INVALID_STUDIO_OPTION")
            };
            if (next == previous) return previous;
            var stopWidgets = previous.Widgets && !next.Widgets;
            if (stopWidgets) _widgets?.PrepareDisable();
            await Task.Run(() =>
            {
                // Preserve the original explicit grant on upgrade. After a manual
                // disable, turning the assistant back on never opens an MCP port.
                if (next.Assistant && !previous.Assistant) IrAssistantHost.PrepareManualEnable();
                next.Save();
            });
            if (_closed) return next;
            if (stopWidgets)
            {
                // A native note can become dirty while the preference was being saved.
                try { _widgets?.PrepareDisable(); }
                catch
                {
                    await Task.Run(previous.Save);
                    throw;
                }
            }
            _studioOptions = next;
            if (previous.Assistant && !next.Assistant)
            {
                var assistant = _assistant;
                _assistant = null;
                if (assistant != null) await assistant.ShutdownAsync();
            }
            if (stopWidgets)
            {
                var widgets = _widgets;
                _widgets = null;
                widgets?.Dispose();
                lastLibraryMusic = null;
                PushIslandAvailability();
                musicOwner?.Send("audioDuck",new {duck=false});
            }
            return next;
        }
        finally { _studioOptionLock.Release(); }
    }
}
