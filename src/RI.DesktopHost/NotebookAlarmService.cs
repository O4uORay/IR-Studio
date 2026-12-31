using System.Text.Json;

namespace RI.DesktopHost;

internal sealed record NotebookAlarmItem(
    string AlarmKey,
    string NoteId,
    string CategoryId,
    string? TodoId,
    string Title,
    string Detail,
    long TriggerAt);

/// <summary>
/// Lightweight background daemon timer that tracks scheduled notebook alarms in memory
/// and fires host-to-WebView notifications even while the window is minimized or user is browsing gallery/media.
/// </summary>
internal sealed class NotebookAlarmService : IDisposable
{
    private readonly object _gate = new();
    private readonly Action<NotebookAlarmItem> _onTriggered;
    private readonly List<NotebookAlarmItem> _scheduled = new();
    private readonly HashSet<string> _firedKeys = new(StringComparer.Ordinal);
    private readonly System.Threading.Timer _timer;
    private bool _disposed;

    public NotebookAlarmService(Action<NotebookAlarmItem> onTriggered)
    {
        _onTriggered = onTriggered;
        _timer = new System.Threading.Timer(OnTick, null, Timeout.Infinite, Timeout.Infinite);
    }

    public void UpdateSchedule(IEnumerable<NotebookAlarmItem> items)
    {
        lock (_gate)
        {
            if (_disposed) return;
            var wasEmpty = _scheduled.Count == 0;
            _scheduled.Clear();
            var activeKeys = new HashSet<string>(StringComparer.Ordinal);
            foreach (var item in items)
            {
                if (string.IsNullOrWhiteSpace(item.AlarmKey) || string.IsNullOrWhiteSpace(item.NoteId) || item.TriggerAt <= 0)
                    continue;
                _scheduled.Add(item);
                activeKeys.Add(item.AlarmKey);
            }
            // Never reset an armed clock during ordinary edits: that could postpone a reminder.
            if (wasEmpty && _scheduled.Count > 0) _timer.Change(1000, 1000);
            else if (!wasEmpty && _scheduled.Count == 0) _timer.Change(Timeout.Infinite, Timeout.Infinite);
            // Keep fired keys bounded to currently relevant entries to avoid unbounded growth
            if (_firedKeys.Count > 512)
            {
                _firedKeys.IntersectWith(activeKeys);
            }
        }
    }

    internal static IReadOnlyList<NotebookAlarmItem> ParseSchedule(JsonElement args)
    {
        var list = new List<NotebookAlarmItem>();
        if (args.ValueKind != JsonValueKind.Object || !args.TryGetProperty("alarms", out var arr) || arr.ValueKind != JsonValueKind.Array)
            return list;
        foreach (var el in arr.EnumerateArray())
        {
            if (el.ValueKind != JsonValueKind.Object) continue;
            var alarmKey = el.TryGetProperty("alarmKey", out var k) && k.ValueKind == JsonValueKind.String ? k.GetString() : null;
            var noteId = el.TryGetProperty("noteId", out var n) && n.ValueKind == JsonValueKind.String ? n.GetString() : null;
            var categoryId = el.TryGetProperty("categoryId", out var c) && c.ValueKind == JsonValueKind.String ? c.GetString() : "";
            var todoId = el.TryGetProperty("todoId", out var td) && td.ValueKind == JsonValueKind.String ? td.GetString() : null;
            var title = el.TryGetProperty("title", out var t) && t.ValueKind == JsonValueKind.String ? t.GetString() ?? "" : "";
            var detail = el.TryGetProperty("detail", out var d) && d.ValueKind == JsonValueKind.String ? d.GetString() ?? "" : "";
            var triggerAt = el.TryGetProperty("triggerAt", out var tr) && tr.ValueKind == JsonValueKind.Number && tr.TryGetInt64(out var ms) ? ms : 0;
            if (!string.IsNullOrWhiteSpace(alarmKey) && !string.IsNullOrWhiteSpace(noteId) && triggerAt > 0)
            {
                list.Add(new NotebookAlarmItem(alarmKey, noteId, categoryId ?? "", todoId, title, detail, triggerAt));
            }
        }
        return list;
    }

    private void OnTick(object? state)
    {
        List<NotebookAlarmItem>? due = null;
        var nowMs = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
        lock (_gate)
        {
            if (_disposed || _scheduled.Count == 0) return;
            for (var i = 0; i < _scheduled.Count; i++)
            {
                var item = _scheduled[i];
                if (item.TriggerAt <= nowMs && _firedKeys.Add(item.AlarmKey))
                {
                    due ??= new List<NotebookAlarmItem>();
                    due.Add(item);
                }
            }
        }

        if (due is null) return;
        foreach (var item in due)
        {
            try { _onTriggered(item); }
            catch { /* Ignore transient UI dispatch error */ }
        }
    }

    public void Dispose()
    {
        lock (_gate)
        {
            if (_disposed) return;
            _disposed = true;
            _scheduled.Clear();
        }
        _timer.Dispose();
    }
}
