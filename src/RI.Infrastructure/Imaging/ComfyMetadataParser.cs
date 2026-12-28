using System.Buffers.Binary;
using System.IO;
using System.IO.Compression;
using System.Text;
using System.Text.Json;
using RI.Core.Entities;

namespace RI.Infrastructure.Imaging;

/// <summary>璇诲彇 ComfyUI / A1111 甯歌 PNG 鏂囨湰鍧楋紱鍙鍘熸枃浠讹紝涓嶅洖鍐欍€?/summary>
public sealed class ComfyMetadataParser
{
    public StudioMetadata Parse(string path, long imageId = 0)
    {
        var result = new StudioMetadata { ImageId = imageId, Path = path, ParsedAt = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds() };
        if (!string.Equals(System.IO.Path.GetExtension(path), ".png", StringComparison.OrdinalIgnoreCase)) { result.ParseStatus = "unsupported"; return result; }
        try
        {
            var chunks = ReadPngTextChunks(path);
            result.RawJson = chunks.GetValueOrDefault("prompt") ?? chunks.GetValueOrDefault("parameters");
            result.WorkflowJson = chunks.GetValueOrDefault("workflow");
            if (!string.IsNullOrWhiteSpace(result.RawJson))
            {
                if (LooksLikeJson(result.RawJson)) ParseJson(result.RawJson, result); else ParseParameters(result.RawJson, result);
            }
            if (!string.IsNullOrWhiteSpace(result.WorkflowJson) && !LooksLikeJson(result.WorkflowJson)) result.WorkflowJson = null;
            result.ParseStatus = HasAnyValue(result) ? "success" : "no_metadata";
        }
        catch (Exception ex) { result.ParseStatus = "failed"; result.ParseError = ex.Message; }
        return result;
    }

    private static Dictionary<string, string> ReadPngTextChunks(string path)
    {
        var result = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
        using var stream = new FileStream(path, FileMode.Open, FileAccess.Read, FileShare.ReadWrite | FileShare.Delete);
        Span<byte> signature = stackalloc byte[8];
        if (stream.Read(signature) != 8 || !signature.SequenceEqual(new byte[] { 137,80,78,71,13,10,26,10 })) throw new InvalidDataException("涓嶆槸鏈夋晥 PNG 鏂囦欢");
        Span<byte> header = stackalloc byte[8];
        while (stream.Read(header) == 8)
        {
            var length = BinaryPrimitives.ReadInt32BigEndian(header[..4]);
            if (length < 0 || length > 128 * 1024 * 1024) throw new InvalidDataException("PNG chunk 闀垮害鏃犳晥");
            var type = Encoding.ASCII.GetString(header[4..]);
            var data = new byte[length];
            if (stream.Read(data, 0, length) != length) throw new EndOfStreamException();
            stream.Position += 4; // CRC
            if (type == "tEXt")
            {
                var zero = Array.IndexOf(data, (byte)0);
                if (zero > 0) result[Encoding.Latin1.GetString(data, 0, zero)] = Encoding.Latin1.GetString(data, zero + 1, data.Length - zero - 1);
            }
            else if (type == "zTXt")
            {
                var zero = Array.IndexOf(data, (byte)0);
                if (zero > 0 && zero + 2 <= data.Length)
                {
                    using var compressed = new MemoryStream(data, zero + 2, data.Length - zero - 2);
                    using var z = new DeflateStream(compressed, CompressionMode.Decompress);
                    using var output = new MemoryStream(); z.CopyTo(output);
                    result[Encoding.Latin1.GetString(data, 0, zero)] = Encoding.UTF8.GetString(output.ToArray());
                }
            }
            else if (type == "iTXt")
            {
                var first = Array.IndexOf(data, (byte)0);
                if (first > 0 && first + 2 < data.Length)
                {
                    var key = Encoding.UTF8.GetString(data, 0, first);
                    var compressionFlag = data[first + 1];
                    var cursor = first + 3;
                    var languageEnd = Array.IndexOf(data, (byte)0, cursor); if (languageEnd < 0) continue;
                    cursor = languageEnd + 1;
                    var translatedEnd = Array.IndexOf(data, (byte)0, cursor); if (translatedEnd < 0) continue;
                    cursor = translatedEnd + 1;
                    var valueBytes = data[cursor..];
                    if (compressionFlag == 1)
                    {
                        using var compressed = new MemoryStream(valueBytes); using var z = new DeflateStream(compressed, CompressionMode.Decompress); using var output = new MemoryStream(); z.CopyTo(output); valueBytes = output.ToArray();
                    }
                    result[key] = Encoding.UTF8.GetString(valueBytes);
                }
            }
            if (type == "IEND") break;
        }
        return result;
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