using System.IO;
using System.Text;
using System.Text.Json;

namespace RI.DesktopHost;

/// <summary>Decodes a single Chat Completions response. Only completed tool calls are executable.</summary>
internal sealed class ChatCompletionStream(Action<string> publish)
{
    internal sealed class Tool
    {
        internal string Id = "";
        internal string Name = "";
        internal StringBuilder Arguments { get; } = new();
        internal object Wire() => new { id = Id, type = "function", function = new { name = Name, arguments = Arguments.ToString() } };
    }

    private readonly StringBuilder _text = new();
    private readonly StringBuilder _reasoning = new();
    private readonly SortedDictionary<int, Tool> _calls = new();
    private string? _finish;

    internal IEnumerable<Tool> Calls => _calls.Values;
    internal bool HasTools => _calls.Count > 0;
    internal string Text => _text.ToString();

    // Some providers require reasoning_content back with a tool call in the same round.
    // Never include it in the chat transcript or return it to the UI.
    internal object Replay()
    {
        var message = new Dictionary<string, object?>
        {
            ["role"] = "assistant",
            ["content"] = _text.Length == 0 ? null : Text,
            ["tool_calls"] = Calls.Select(c => c.Wire()).ToArray()
        };
        if (_reasoning.Length > 0) message["reasoning_content"] = _reasoning.ToString();
        return message;
    }

    private static string Field(JsonElement value, string key) =>
        value.ValueKind == JsonValueKind.Object && value.TryGetProperty(key, out var result) && result.ValueKind == JsonValueKind.String
            ? result.GetString()! : "";

    private void Accept(string json)
    {
        using var doc = JsonDocument.Parse(json, new JsonDocumentOptions { MaxDepth = 32 });
        var root = doc.RootElement;
        if (root.ValueKind != JsonValueKind.Object) throw Invalid();
        if (root.TryGetProperty("error", out var error) && error.ValueKind is not JsonValueKind.Null)
            throw new InvalidDataException(global::IRSnap.InterfaceLanguage.Text("服务商返回错误，请检查模型、工具支持及可用额度。", "Provider error. Check model, tool support and quota."));
        if (!root.TryGetProperty("choices", out var choices) || choices.ValueKind != JsonValueKind.Array || choices.GetArrayLength() == 0)
            return; // heartbeat/usage
        var choice = choices[0];
        if (choice.ValueKind != JsonValueKind.Object) throw Invalid();
        string reason = Field(choice, "finish_reason");
        if (reason.Length != 0) _finish = reason;
        if (!choice.TryGetProperty("delta", out var message) && !choice.TryGetProperty("message", out message)) return;
        if (message.ValueKind != JsonValueKind.Object) return;
        var text = Field(message, "content");
        if (text.Length == 0) text = Field(message, "refusal");
        _text.Append(text);
        _reasoning.Append(Field(message, "reasoning_content"));
        if (_text.Length > 65536 || _reasoning.Length > 131072) throw Large();
        if (text.Length > 0) publish(text);
        if (!message.TryGetProperty("tool_calls", out var calls) || calls.ValueKind == JsonValueKind.Null) return;
        if (calls.ValueKind != JsonValueKind.Array) throw Invalid();
        int ordinal = 0;
        foreach (var part in calls.EnumerateArray())
        {
            if (part.ValueKind != JsonValueKind.Object) throw Invalid();
            var index = ordinal++;
            if (part.TryGetProperty("index", out var n) && (n.ValueKind != JsonValueKind.Number || !n.TryGetInt32(out index)))
                throw Invalid();
            if (index is < 0 or > 7) throw Large();
            if (!_calls.TryGetValue(index, out var call)) _calls[index] = call = new();
            var id = Field(part, "id");
            if (id.Length > 0 && id != call.Id) call.Id += id;
            if (!part.TryGetProperty("function", out var fn)) continue;
            var name = Field(fn, "name");
            if (name.Length > 0 && name != call.Name) call.Name += name;
            call.Arguments.Append(Field(fn, "arguments"));
            if (call.Arguments.Length > 16384 || call.Name.Length > 80 || call.Id.Length > 256) throw Large();
        }
    }

    internal static InvalidDataException Invalid() => new(global::IRSnap.InterfaceLanguage.Text("服务响应格式不兼容，请确认地址使用 Chat Completions 接口。", "Unsupported response format. Check the Chat Completions endpoint."));
    private static InvalidDataException Large() => new(global::IRSnap.InterfaceLanguage.Text("模型回复或工具数据量过大，请缩小查询范围。", "Response or tool output too large. Narrow the query."));
    private const int MaxChars = 4 * 1024 * 1024;

    internal async Task ReadAsync(Stream stream, bool events, CancellationToken token)
    {
        using var reader = new StreamReader(stream, new UTF8Encoding(false, true), true, 4096, true);
        // Bound even a response with no line breaks. Read pending SSE events as soon as a network chunk arrives.
        var chunk = new char[4096];
        var line = new StringBuilder();
        var payload = new StringBuilder();
        var done = false;
        var total = 0;
        var previousCr = false;
        void Dispatch()
        {
            if (payload.Length == 0) return;
            var json = payload.ToString().Trim();
            payload.Clear();
            if (json == "[DONE]") done = true;
            else if (json.Length > 0) Accept(json);
        }
        void EndLine()
        {
            if (line.Length == 0) { Dispatch(); return; }
            var value = line.ToString();
            line.Clear();
            if (!value.StartsWith("data:", StringComparison.Ordinal)) return;
            if (payload.Length > 0) payload.Append('\n');
            payload.Append(value.AsSpan(5).TrimStart());
            if (payload.Length > 384 * 1024) throw Large();
        }
        while (!done)
        {
            var count = await reader.ReadAsync(chunk.AsMemory(), token).ConfigureAwait(false);
            if (count == 0) break;
            total += count;
            if (total > MaxChars) throw Large();
            if (!events) { payload.Append(chunk, 0, count); continue; }
            for (var i = 0; i < count && !done; i++)
            {
                var c = chunk[i];
                if (c is '\n' or '\r')
                {
                    if (c != '\n' || !previousCr) EndLine();
                }
                else if (line.Append(c).Length > 384 * 1024) throw Large();
                previousCr = c == '\r';
            }
        }
        if (line.Length > 0) EndLine();
        Dispatch();
        if (events && !done && _finish == null) throw new InvalidDataException(global::IRSnap.InterfaceLanguage.Text("流式回复中断，未执行未完成的操作。", "Stream interrupted. Incomplete actions were not run."));
        if (_finish == "length") throw new InvalidDataException(global::IRSnap.InterfaceLanguage.Text("回复达到模型长度上限，请缩小查询范围后继续。", "Model response limit reached. Narrow your query."));
        if (_finish == "content_filter") throw new InvalidDataException(global::IRSnap.InterfaceLanguage.Text("模型未能完成本次回复。", "The model could not complete this response."));
        if (HasTools)
        {
            if (_finish is not (null or "tool_calls" or "stop") ||
                Calls.Any(c => string.IsNullOrWhiteSpace(c.Id) || string.IsNullOrWhiteSpace(c.Name)) ||
                Calls.Select(c => c.Id).Distinct(StringComparer.Ordinal).Count() != _calls.Count) throw Invalid();
        }
        else if (string.IsNullOrWhiteSpace(Text)) throw Invalid();
    }
}
