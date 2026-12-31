using System.IO;
using System.Text.Json;
using RI.Core.Entities;

namespace RI.Infrastructure.Imaging;

/// Reads tagged data only. Never decodes media, opens a sidecar or invokes another program.
public static class EmbeddedComfyTags
{
    public static StudioMetadata? Read(string path, long id)
    {
        var extension = Path.GetExtension(path).ToLowerInvariant();
        if (extension is not (".jpg" or ".jpeg" or ".webp" or ".tif" or ".tiff" or
            ".mp3" or ".flac" or ".ogg" or ".mp4" or ".mov" or ".m4a" or ".webm" or ".mkv" or ".wav" or ".avi"))
            return null;
        try
        {
            using var stream = new FileStream(path, FileMode.Open, FileAccess.Read, FileShare.ReadWrite | FileShare.Delete);
            return Read(stream, extension, path, id);
        }
        catch (Exception error) when (error is IOException or InvalidDataException or UnauthorizedAccessException or ArgumentException or
            InvalidOperationException or OverflowException or FormatException or JsonException or NotSupportedException)
        {
            // A missing, unsupported or damaged metadata block must not break ordinary details.
            return null;
        }
    }

    public static StudioMetadata? Read(Stream input, string extension, string path, long id)
    {
        string? prompt = null, workflow = null;
        int budget = 4 * 1024 * 1024;
        void Accept(string key, string value)
        {
            if (value.Length > budget || (prompt != null && workflow != null)) return;
            budget -= value.Length;
            var text = value.Trim('\0', '\r', '\n', '\t', ' ', '\uFEFF');
            if (text.Length == 0) return;
            foreach (var prefix in new[] { "prompt:", "workflow:" })
                if (text.StartsWith(prefix, StringComparison.OrdinalIgnoreCase))
                {
                    key = prefix[..^1];
                    text = text[prefix.Length..].TrimStart();
                    break;
                }
            if (!text.StartsWith('{')) return;
            try
            {
                using var doc = JsonDocument.Parse(text);
                var obj = doc.RootElement;
                void Inspect(JsonElement item, bool namedWorkflow)
                {
                    if (item.ValueKind != JsonValueKind.Object) return;
                    if (IsWorkflow(item)) workflow ??= item.GetRawText();
                    else if (!namedWorkflow && IsPrompt(item)) prompt ??= item.GetRawText();
                }
                Inspect(obj, key.Equals("workflow", StringComparison.OrdinalIgnoreCase));
                // VideoHelperSuite and other exporters wrap tags in a JSON comment.
                foreach (var field in obj.EnumerateObject())
                {
                    var name = field.Name.ToLowerInvariant();
                    if (name is not ("prompt" or "workflow" or "extra_pnginfo")) continue;
                    var item = field.Value;
                    if (name == "extra_pnginfo" && item.ValueKind == JsonValueKind.Object &&
                        item.TryGetProperty("workflow", out var nested)) Inspect(nested, true);
                    else if (item.ValueKind == JsonValueKind.String)
                    {
                        try
                        {
                            using var inner = JsonDocument.Parse(item.GetString()!);
                            Inspect(inner.RootElement, name == "workflow");
                        }
                        catch (JsonException) { }
                    }
                    else Inspect(item, name == "workflow");
                }
            }
            catch (JsonException) { }
        }

        switch (extension)
        {
            case ".mp3": case ".flac": case ".ogg": ComfyAudioTags.Read(input, extension, Accept); break;
            case ".jpg": case ".jpeg": case ".webp": case ".tif": case ".tiff": ComfyImageTags.Read(input, extension, Accept); break;
            default: ComfyContainerTags.Read(input, extension, Accept); break;
        }
        return prompt is null && workflow is null ? null : ComfyMetadataParser.ParseEmbedded(path, id, prompt, workflow);
    }

    private static bool IsPrompt(JsonElement obj)
        => obj.EnumerateObject().Any(p => p.Value.ValueKind == JsonValueKind.Object &&
            p.Value.TryGetProperty("class_type", out var type) && type.ValueKind == JsonValueKind.String &&
            !string.IsNullOrWhiteSpace(type.GetString()) &&
            p.Value.TryGetProperty("inputs", out var inputs) && inputs.ValueKind == JsonValueKind.Object);

    private static bool IsWorkflow(JsonElement obj)
        => obj.ValueKind == JsonValueKind.Object && obj.TryGetProperty("nodes", out var nodes) &&
            nodes.ValueKind == JsonValueKind.Array &&
            nodes.EnumerateArray().Any(node => node.ValueKind == JsonValueKind.Object &&
                node.TryGetProperty("id", out _) && (node.TryGetProperty("type", out _) || node.TryGetProperty("title", out _))) &&
            (obj.TryGetProperty("links", out _) || obj.TryGetProperty("last_node_id", out _) || obj.TryGetProperty("version", out _));

    public static bool HasWorkflow(string? json)
    {
        if (string.IsNullOrWhiteSpace(json)) return false;
        try { using var doc = JsonDocument.Parse(json); return IsWorkflow(doc.RootElement); }
        catch (JsonException) { return false; }
    }
}
