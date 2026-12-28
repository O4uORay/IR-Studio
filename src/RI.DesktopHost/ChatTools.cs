using System.IO;
using System.Text.Json;

namespace RI.DesktopHost;

internal static class ChatTools
{
    private static readonly JsonSerializerOptions Wire = new(JsonSerializerDefaults.Web);
    private static object Tool(string name, string description, object properties, params string[] required) =>
        new { type = "function", function = new { name, description, parameters = new { type = "object", properties, required, additionalProperties = false } } };
    private static readonly object Id = new { type = "integer", minimum = 1 };
    private static readonly object Limit = new { type = "integer", minimum = 1, maximum = 100 };
    private static readonly object Offset = new { type = "integer", minimum = 0 };
    private static readonly object Flag = new { type = "boolean" };
    private static readonly object Text = new { type = "string" };
    internal static readonly object[] Definitions =
    [
        Tool("ir_status", "授权范围内的 IR 素材数量、类别和选中情况。", new { }),
        Tool("ir_search", "按已有元数据、标签、角色等查询素材，返回 ID。可筛选当前选择、无标签、最低宽高和最短时长（秒）。", new
        {
            query = Text, kind = new { type = "string", @enum = new[] { "all", "image", "audio", "video" } },
            selected = Flag, untagged = Flag, offset = Offset, limit = Limit,
            minWidth = Offset, minHeight = Offset, minDuration = new { type = "number", minimum = 0 }
        }),
        Tool("ir_inspect", "读取授权素材元数据。", new { id = Id }, "id"),
        Tool("ir_albums", "分页列出授权范围中的分类相册和音乐分组。", new { offset = Offset, limit = Limit }),
        Tool("ir_preview", "仅在用户要求看图且已授权时读取指定素材预览图。每轮最多三张。", new { id = Id }, "id"),
        Tool("ir_organize", "仅按明确请求创建一份待审核草稿，无法实际写入。album 按名称归类，music 归入音乐，artist 按歌手，musicAlbum 按专辑，note 追加备注，tag 追加标签。album/note/tag 需 value，其余可留空。", new
        {
            ids = new { type = "array", items = Id, minItems = 1, maxItems = 100 },
            action = new { type = "string", @enum = new[] { "album", "music", "artist", "musicAlbum", "note", "tag" } },
            value = Text
        }, "ids", "action")
    ];

    // Request-time allowlist is independent from the model's advertised tools and from the UI.
    internal static JsonElement Validate(ChatCompletionStream.Tool call, string? secret)
    {
        var raw = call.Arguments.ToString();
        if (!string.IsNullOrEmpty(secret) && raw.Contains(secret, StringComparison.Ordinal)) throw ChatCompletionStream.Invalid();
        var args = JsonSerializer.Deserialize<JsonElement>(string.IsNullOrWhiteSpace(raw) ? "{}" : raw);
        string[] allowed = call.Name switch
        {
            "ir_status" => [],
            "ir_search" => ["query", "kind", "selected", "untagged", "offset", "limit", "minWidth", "minHeight", "minDuration"],
            "ir_inspect" or "ir_preview" => ["id"],
            "ir_albums" => ["offset","limit"],
            "ir_organize" => ["ids", "action", "value"],
            _ => throw new InvalidDataException(global::IRSnap.InterfaceLanguage.Text("模型请求了未开放的操作，已拒绝。", "Unsupported model action denied."))
        };
        if (args.ValueKind != JsonValueKind.Object) throw ChatCompletionStream.Invalid();
        var names = new HashSet<string>(StringComparer.Ordinal);
        foreach (var field in args.EnumerateObject())
        {
            if (!allowed.Contains(field.Name) || !names.Add(field.Name) ||
                field.Value.ValueKind == JsonValueKind.Object ||
                field.Value.ValueKind == JsonValueKind.Array && field.Name != "ids")
                throw ChatCompletionStream.Invalid();
        }
        if (call.Name == "ir_organize" &&
            (!args.TryGetProperty("ids", out var ids) || ids.ValueKind != JsonValueKind.Array ||
             ids.GetArrayLength() is < 1 or > 100 || ids.EnumerateArray().Any(i => i.ValueKind != JsonValueKind.Number || !i.TryGetInt64(out var id) || id < 1) ||
             !args.TryGetProperty("action", out var action) || action.ValueKind != JsonValueKind.String ||
             action.GetString() is not ("album" or "music" or "artist" or "musicAlbum" or "note" or "tag")))
            throw ChatCompletionStream.Invalid();
        return args;
    }

    internal static string Pack(string name, object result, List<object> images)
    {
        if (name == "ir_preview")
        {
            var p = JsonSerializer.SerializeToElement(result, Wire);
            var mime = p.GetProperty("mimeType").GetString();
            var bytes = p.GetProperty("data").GetString();
            if (mime is not ("image/png" or "image/jpeg" or "image/webp") || bytes is not {Length: > 0 and <= 1024 * 1024})
                throw ChatCompletionStream.Invalid();
            var index = images.Count + 1;
            images.Add(new { type = "image_url", image_url = new { url = "data:" + mime + ";base64," + bytes } });
            return "已附上第 " + index + " 张授权缩略图。";
        }
        var value = JsonSerializer.Serialize(result, Wire);
        return value.Length > 65536 ? "{\"error\":\"数据过多，请缩小范围或减少 limit。\"}" : value;
    }

    // Avoid reflecting the literal credential even when a server echoes it across stream chunks.
    internal sealed class Output(string? secret, Action<string> publish)
    {
        private string _pending = "";
        internal void Push(string part)
        {
            if (string.IsNullOrEmpty(secret)) { publish(part); return; }
            string text = (_pending + part).Replace(secret, "•••", StringComparison.Ordinal);
            int end = text.Length;
            int start = Math.Max(0, end - secret.Length + 1);
            for (int i = start; i < end; i++)
            {
                if (text[i] != secret[0] || !secret.AsSpan().StartsWith(text.AsSpan(i), StringComparison.Ordinal)) continue;
                end = i;
                break;
            }
            _pending = text[end..];
            if (end > 0) publish(text[..end]);
        }
        internal void Complete()
        {
            if (_pending.Length > 0) publish(_pending);
            _pending = "";
        }
    }
}
