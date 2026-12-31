using System.Buffers.Binary;
using System.IO;
using System.IO.Compression;
using System.Text;
using System.Text.Json;
using RI.Core.Entities;

namespace RI.Infrastructure.Imaging;

/// <summary>Reads embedded PNG text only. Never writes to the original file.</summary>
public sealed partial class ComfyMetadataParser
{
    private const int MaxChunkBytes = 128 * 1024 * 1024;

    public StudioMetadata Parse(string path, long imageId = 0)
    {
        if (!string.Equals(System.IO.Path.GetExtension(path), ".png", StringComparison.OrdinalIgnoreCase))
            return NewMetadata(path, imageId, "unsupported");
        try
        {
            var chunks = ReadPngTextChunks(path);
            return ParseEmbedded(path, imageId, chunks.GetValueOrDefault("prompt") ?? chunks.GetValueOrDefault("parameters"),
                chunks.GetValueOrDefault("workflow"));
        }
        catch (Exception ex) when (ex is not OutOfMemoryException)
        {
            var failed = NewMetadata(path, imageId, "failed");
            failed.ParseError = ex.Message;
            return failed;
        }
    }

    private static StudioMetadata NewMetadata(string path, long imageId, string status) =>
        new() { ImageId = imageId, Path = path, ParsedAt = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds(), ParseStatus = status };

    public static StudioMetadata ParseEmbedded(string path, long imageId, string? prompt, string? workflow)
    {
        var result = NewMetadata(path, imageId, "no_metadata");
        if (!string.IsNullOrWhiteSpace(prompt))
        {
            result.RawJson = prompt;
            if (LooksLikeJson(prompt)) ParseJson(prompt, result);
            else ParseParameters(prompt, result);
        }
        if (!string.IsNullOrWhiteSpace(workflow) && LooksLikeJson(workflow)) result.WorkflowJson = workflow;
        if (result.ParseError is not null) result.ParseStatus = "failed";
        else if (HasAnyValue(result)) result.ParseStatus = "success";
        return result;
    }

    private static Dictionary<string, string> ReadPngTextChunks(string path)
    {
        var result = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
        using var stream = new FileStream(path, FileMode.Open, FileAccess.Read, FileShare.ReadWrite | FileShare.Delete);
        Span<byte> signature = stackalloc byte[8];
        stream.ReadExactly(signature);
        if (!signature.SequenceEqual(new byte[] { 137,80,78,71,13,10,26,10 })) throw new InvalidDataException("Invalid PNG signature.");
        Span<byte> header = stackalloc byte[8];
        // IDAT may be split across many chunks, and metadata may follow the image.
        // FileStream can seek past EOF, so validate the payload and CRC before moving.
        while (true)
        {
            stream.ReadExactly(header);
            int length = BinaryPrimitives.ReadInt32BigEndian(header[..4]);
            if (length < 0 || length > MaxChunkBytes) throw new InvalidDataException("Invalid PNG chunk length.");
            if (stream.Length - stream.Position < length + 4L) throw new EndOfStreamException("Truncated PNG chunk.");
            var type = header[4..];
            if (type.SequenceEqual("IEND"u8))
            {
                if (length != 0) throw new InvalidDataException("Invalid IEND length.");
                return result;
            }
            if (!type.SequenceEqual("tEXt"u8) && !type.SequenceEqual("iTXt"u8) && !type.SequenceEqual("zTXt"u8))
            {
                stream.Seek(length + 4L, SeekOrigin.Current);
                continue;
            }
            var data = new byte[length];
            stream.ReadExactly(data);
            stream.Seek(4, SeekOrigin.Current);
            int first = Array.IndexOf(data, (byte)0);
            if (first < 1 || first > 79) continue;
            string key = Encoding.Latin1.GetString(data, 0, first);
            if (!key.Equals("prompt", StringComparison.OrdinalIgnoreCase) &&
                !key.Equals("parameters", StringComparison.OrdinalIgnoreCase) &&
                !key.Equals("workflow", StringComparison.OrdinalIgnoreCase)) continue;
            int cursor = first + 1;
            if (type.SequenceEqual("tEXt"u8))
                result[key] = Encoding.Latin1.GetString(data, cursor, length - cursor);
            else if (type.SequenceEqual("zTXt"u8))
            {
                if (cursor >= length || data[cursor++] != 0) throw new InvalidDataException("Invalid zTXt method.");
                result[key] = InflateText(data, cursor, Encoding.Latin1);
            }
            else
            {
                if (length - cursor < 4 || data[cursor] > 1 || data[cursor+1] != 0)
                    throw new InvalidDataException("Invalid iTXt header.");
                bool compressed = data[cursor] == 1;
                cursor += 2;
                for (int i = 0; i < 2; i++) // language and translated keyword
                {
                    int end = Array.IndexOf(data, (byte)0, cursor);
                    if (end < 0) throw new InvalidDataException("Invalid iTXt field.");
                    cursor = end + 1;
                }
                result[key] = compressed ? InflateText(data, cursor, Encoding.UTF8) : Encoding.UTF8.GetString(data, cursor, length - cursor);
            }
        }
    }

    private static string InflateText(byte[] data, int offset, Encoding encoding)
    {
        if (data.Length - offset < 6) throw new InvalidDataException("Truncated compressed PNG text.");
        using var input = new MemoryStream(data, offset, data.Length - offset);
        using var zlib = new ZLibStream(input, CompressionMode.Decompress);
        using var output = new MemoryStream();
        Span<byte> buffer = stackalloc byte[8192];
        int n;
        while ((n = zlib.Read(buffer)) != 0)
        {
            if (output.Length + n > MaxChunkBytes) throw new InvalidDataException("PNG text too large.");
            output.Write(buffer[..n]);
        }
        return encoding.GetString(output.GetBuffer(), 0, (int)output.Length);
    }

    private static bool LooksLikeJson(string value) { var t = value.TrimStart(); return t.StartsWith("{") || t.StartsWith("["); }

    private static void ParseParameters(string text, StudioMetadata result)
    {
        var lines = text.Replace("\r", "").Split('\n'); var prompt = new StringBuilder(); var negative = false;
        foreach (var line in lines)
        {
            if (line.StartsWith("Negative prompt:", StringComparison.OrdinalIgnoreCase)) { negative = true; result.NegativePrompt = line["Negative prompt:".Length..].Trim(); }
            else if (line.StartsWith("Steps:", StringComparison.OrdinalIgnoreCase))
            {
                foreach (var part in line.Split(','))
                {
                    var kv = part.Split(':', 2); if (kv.Length != 2) continue; var key = kv[0].Trim(); var val = kv[1].Trim();
                    switch (key.ToLowerInvariant()) { case "steps": result.Steps = val; break; case "sampler": result.Sampler = val; break; case "cfg scale": result.Cfg = val; break; case "seed": result.Seed = val; break; case "model": case "model hash": result.Model = val; break; }
                }
            }
            else if (!negative && line.Trim().Length > 0) { if (prompt.Length > 0) prompt.AppendLine(); prompt.Append(line.Trim()); }
        }
        result.Prompt = prompt.Length == 0 ? null : prompt.ToString();
    }

    private static void ParseJson(string json, StudioMetadata result)
    {
        try
        {
            using var doc = JsonDocument.Parse(json); var loras = new HashSet<string>(StringComparer.OrdinalIgnoreCase); var models = new HashSet<string>(StringComparer.OrdinalIgnoreCase); var texts = new List<string>(); var negatives = new List<string>();
            if (doc.RootElement.ValueKind == JsonValueKind.Object && doc.RootElement.EnumerateObject().Any(p => p.Value.ValueKind == JsonValueKind.Object && p.Value.TryGetProperty("class_type", out _))) ParseComfyPrompt(doc.RootElement, loras, models, texts, negatives, result); else Walk(doc.RootElement, loras, models, texts, negatives, result);
            result.Model ??= models.FirstOrDefault(); result.Loras = loras.Count == 0 ? null : string.Join(", ", loras); result.Prompt = texts.Count == 0 ? null : string.Join("\n", texts.Distinct()); result.NegativePrompt = negatives.Count == 0 ? null : string.Join("\n", negatives.Distinct());
        }
        catch (Exception ex) { result.ParseError = ex.Message; }
    }

    private static void ParseComfyPrompt(JsonElement root, HashSet<string> loras, HashSet<string> models, List<string> prompts, List<string> negatives, StudioMetadata result)
    {
        var nodes = root.EnumerateObject().Where(p => p.Value.ValueKind == JsonValueKind.Object).ToDictionary(p => p.Name, p => p.Value);
        var positiveIds = new HashSet<string>(); var negativeIds = new HashSet<string>();
        foreach (var node in nodes)
        {
            if (!node.Value.TryGetProperty("class_type", out var typeEl)) continue; var type = typeEl.GetString() ?? "";
            if (!(type.Contains("KSampler", StringComparison.OrdinalIgnoreCase) || type.Contains("Sampler", StringComparison.OrdinalIgnoreCase))) continue;
            if (!node.Value.TryGetProperty("inputs", out var inputs) || inputs.ValueKind != JsonValueKind.Object) continue;
            ReadInput(inputs, "positive", id => positiveIds.Add(id)); ReadInput(inputs, "negative", id => negativeIds.Add(id));
            foreach (var key in new[] { "seed", "noise_seed", "steps", "cfg", "sampler_name", "scheduler", "denoise" }) if (inputs.TryGetProperty(key, out var value)) AssignParameter(key, value, result);
        }
        foreach (var node in nodes)
        {
            if (!node.Value.TryGetProperty("class_type", out var typeEl)) continue; var type = typeEl.GetString() ?? "";
            if (!node.Value.TryGetProperty("inputs", out var inputs) || inputs.ValueKind != JsonValueKind.Object) continue;
            foreach (var p in inputs.EnumerateObject())
            {
                var key = p.Name.ToLowerInvariant();
                if (p.Value.ValueKind == JsonValueKind.String)
                {
                    var value = p.Value.GetString(); if (string.IsNullOrWhiteSpace(value)) continue;
                    if (key.Contains("ckpt") || key.Contains("checkpoint") || key is "model_name" or "unet_name") models.Add(value!);
                    if (key.Contains("lora")) loras.Add(value!);
                    if (key is "width" or "w") result.Width ??= value;
                    if (key is "height" or "h") result.Height ??= value;
                }
                if (key is "text" or "prompt")
                {
                    var value = ResolveString(node.Key, nodes, new HashSet<string>());
                    if (!string.IsNullOrWhiteSpace(value)) { if (negativeIds.Contains(node.Key) || type.Contains("Negative", StringComparison.OrdinalIgnoreCase)) negatives.Add(value); else if (positiveIds.Contains(node.Key) || type.Contains("CLIPTextEncode", StringComparison.OrdinalIgnoreCase)) prompts.Add(value); }
                }
            }
            if (type.Contains("LoraLoader", StringComparison.OrdinalIgnoreCase) && inputs.TryGetProperty("lora_name", out var lora) && lora.ValueKind == JsonValueKind.String) loras.Add(lora.GetString()!);
            if (type.Contains("VAE", StringComparison.OrdinalIgnoreCase) && inputs.TryGetProperty("vae_name", out var vae) && vae.ValueKind == JsonValueKind.String) result.Vae ??= vae.GetString();
            if (inputs.TryGetProperty("width", out var width)) result.Width ??= Scalar(width); if (inputs.TryGetProperty("height", out var height)) result.Height ??= Scalar(height);
        }
        ExpandLinkedText(nodes, positiveIds, prompts); ExpandLinkedText(nodes, negativeIds, negatives);
    }

    private static string? ResolveString(string id, Dictionary<string, JsonElement> nodes, HashSet<string> visited)
    {
        if (!visited.Add(id) || !nodes.TryGetValue(id, out var node) || !node.TryGetProperty("inputs", out var inputs)) return null;
        var parts = new List<string>();
        foreach (var p in inputs.EnumerateObject())
        {
            if (p.Value.ValueKind == JsonValueKind.String && (p.Name.Equals("value", StringComparison.OrdinalIgnoreCase) || p.Name.StartsWith("string", StringComparison.OrdinalIgnoreCase) || p.Name.Equals("text", StringComparison.OrdinalIgnoreCase))) parts.Add(p.Value.GetString() ?? "");
            else if (p.Value.ValueKind == JsonValueKind.Array && p.Value.GetArrayLength() > 0 && p.Value[0].ValueKind == JsonValueKind.String)
            {
                var linked = ResolveString(p.Value[0].GetString()!, nodes, visited); if (!string.IsNullOrWhiteSpace(linked)) parts.Add(linked!);
            }
        }
        return parts.Count == 0 ? null : string.Join("", parts);
    }
    private static void ReadInput(JsonElement inputs, string key, Action<string> add) { if (inputs.TryGetProperty(key, out var value) && value.ValueKind == JsonValueKind.Array && value.GetArrayLength() > 0 && value[0].ValueKind == JsonValueKind.String) add(value[0].GetString()!); }
    private static void ExpandLinkedText(Dictionary<string, JsonElement> nodes, HashSet<string> ids, List<string> target) { foreach (var id in ids.ToArray()) if (nodes.TryGetValue(id, out var node) && node.TryGetProperty("inputs", out var inputs) && inputs.TryGetProperty("text", out var text) && text.ValueKind == JsonValueKind.String) target.Add(text.GetString()!); }
    private static string? Scalar(JsonElement value) => value.ValueKind switch { JsonValueKind.String => value.GetString(), JsonValueKind.Number => value.GetRawText(), JsonValueKind.True => "true", JsonValueKind.False => "false", _ => null };
    private static void AssignParameter(string key, JsonElement value, StudioMetadata result) { var s = Scalar(value); if (string.IsNullOrWhiteSpace(s)) return; switch (key) { case "seed": case "noise_seed": result.Seed ??= s; break; case "steps": result.Steps ??= s; break; case "cfg": case "cfg_scale": result.Cfg ??= s; break; case "sampler_name": result.Sampler ??= s; break; case "scheduler": result.Scheduler ??= s; break; case "denoise": result.Denoise ??= s; break; } }

    private static void Walk(JsonElement node, HashSet<string> loras, HashSet<string> models, List<string> prompts, List<string> negatives, StudioMetadata result)
    {
        if (node.ValueKind == JsonValueKind.Object) foreach (var p in node.EnumerateObject()) { var key = p.Name.ToLowerInvariant(); var value = Scalar(p.Value); if (!string.IsNullOrWhiteSpace(value)) { if (key.Contains("checkpoint") || key is "ckpt_name" or "model_name" or "unet_name") models.Add(value!); else if (key.Contains("lora")) loras.Add(value!); else if (key.Contains("negative") && key.Contains("prompt")) negatives.Add(value!); else if (key is "text" or "prompt" or "positive") prompts.Add(value!); else if (key is "seed" or "noise_seed") result.Seed ??= value; else if (key is "steps") result.Steps ??= value; else if (key is "cfg" or "cfg_scale") result.Cfg ??= value; else if (key.Contains("sampler")) result.Sampler ??= value; else if (key.Contains("scheduler")) result.Scheduler ??= value; else if (key is "denoise") result.Denoise ??= value; else if (key is "width" or "w") result.Width ??= value; else if (key is "height" or "h") result.Height ??= value; } Walk(p.Value, loras, models, prompts, negatives, result); }
        else if (node.ValueKind == JsonValueKind.Array) foreach (var child in node.EnumerateArray()) Walk(child, loras, models, prompts, negatives, result);
    }

    private static bool HasAnyValue(StudioMetadata m) => m.RawJson is not null || m.WorkflowJson is not null || m.Prompt is not null || m.Model is not null || m.Seed is not null;
}