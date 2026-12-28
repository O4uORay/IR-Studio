using System.Globalization;
using System.Text.Json;
using RI.Core.Entities;

namespace RI.Infrastructure.Imaging;

public sealed class ComfyMetadataAnalyzer
{
    private const int MaxTraversalDepth = 64;

    private static readonly HashSet<string> PromptNodeTypes = new(StringComparer.OrdinalIgnoreCase)
    {
        "CLIPTextEncode",
        "CLIPTextEncodeSDXL",
        "CLIPTextEncodeSDXLRefiner",
        "CLIPTextEncodeFlux",
    };

    private static readonly HashSet<string> ConditioningPassthroughTypes = new(StringComparer.OrdinalIgnoreCase)
    {
        "ConditioningAverage",
        "ConditioningCombine",
        "ConditioningConcat",
        "ConditioningSetArea",
        "ConditioningSetMask",
        "ConditioningSetTimestepRange",
        "ConditioningZeroOut",
    };

    private static readonly HashSet<string> ResolutionNodeTypes = new(StringComparer.OrdinalIgnoreCase)
    {
        "EmptyLatentImage",
        "EmptySD3LatentImage",
        "EmptyFluxLatentImage",
    };

    private static readonly HashSet<string> NeutralKnownNodeTypes = new(StringComparer.OrdinalIgnoreCase)
    {
        "VAEDecode",
        "VAEEncode",
        "SaveImage",
        "PreviewImage",
    };

    public ComfyWorkflowAnalysis Analyze(string? rawJson)
    {
        var warnings = new List<ComfyAnalysisWarning>();
        if (string.IsNullOrWhiteSpace(rawJson))
        {
            warnings.Add(new("empty_json", null, "API Prompt JSON 为空。"));
            return Empty(false, warnings);
        }

        JsonDocument document;
        try
        {
            document = JsonDocument.Parse(rawJson);
        }
        catch (JsonException ex)
        {
            warnings.Add(new("invalid_json", null, $"API Prompt JSON 无法解析：{ex.Message}"));
            return Empty(false, warnings);
        }

        using (document)
        {
            if (document.RootElement.ValueKind != JsonValueKind.Object)
            {
                warnings.Add(new("invalid_root", null, "API Prompt 顶层必须是节点对象。"));
                return Empty(false, warnings);
            }

            var graph = BuildGraph(document.RootElement, warnings);
            if (graph.Nodes.Count == 0)
            {
                warnings.Add(new("invalid_root", null, "API Prompt 中没有可分析的节点。"));
                return Empty(false, warnings);
            }

            var models = AnalyzeModels(graph);
            var loras = AnalyzeLoras(graph, warnings);
            var samplers = AnalyzeSamplers(graph, warnings);
            var prompts = AnalyzePrompts(graph, samplers, warnings);
            var resolutions = AnalyzeResolutions(graph, samplers, warnings);
            var recognizedNodeIds = BuildRecognizedNodeIds(graph, models, loras, samplers, prompts, resolutions);
            var unknownNodes = AnalyzeUnknownNodes(graph, recognizedNodeIds, warnings);

            return new ComfyWorkflowAnalysis(
                true,
                models,
                loras,
                samplers,
                prompts,
                resolutions,
                unknownNodes,
                SortWarnings(warnings));
        }
    }

    private static ComfyWorkflowAnalysis Empty(bool valid, IReadOnlyList<ComfyAnalysisWarning> warnings)
        => new(
            valid,
            Array.Empty<ComfyModelInfo>(),
            Array.Empty<ComfyLoraInfo>(),
            Array.Empty<ComfySamplerInfo>(),
            Array.Empty<ComfyPromptInfo>(),
            Array.Empty<ComfyResolutionInfo>(),
            Array.Empty<ComfyUnknownNodeInfo>(),
            warnings);

    private static Graph BuildGraph(JsonElement root, List<ComfyAnalysisWarning> warnings)
    {
        var nodes = new Dictionary<string, Node>(StringComparer.Ordinal);
        foreach (var property in root.EnumerateObject().OrderBy(x => x.Name, StringComparer.Ordinal))
        {
            if (property.Value.ValueKind != JsonValueKind.Object
                || !property.Value.TryGetProperty("class_type", out var classTypeElement)
                || classTypeElement.ValueKind != JsonValueKind.String
                || string.IsNullOrWhiteSpace(classTypeElement.GetString())
                || !property.Value.TryGetProperty("inputs", out var inputs)
                || inputs.ValueKind != JsonValueKind.Object)
            {
                warnings.Add(new("invalid_node_shape", property.Name, "节点缺少有效的 class_type 或 inputs。"));
                continue;
            }

            nodes[property.Name] = new Node(property.Name, classTypeElement.GetString()!, inputs);
        }

        return new Graph(nodes);
    }

    private static IReadOnlyList<ComfyModelInfo> AnalyzeModels(Graph graph)
    {
        var result = new List<ComfyModelInfo>();
        foreach (var node in graph.OrderedNodes)
        {
            if (IsType(node, "CheckpointLoaderSimple", "CheckpointLoader"))
            {
                AddModel(result, node, ComfyModelKind.Checkpoint, graph.GetString(node, "ckpt_name", "checkpoint"),
                    ComfyModelOutputKind.Model, ComfyModelOutputKind.Clip, ComfyModelOutputKind.Vae);
            }
            else if (IsType(node, "UNETLoader"))
            {
                AddModel(result, node, ComfyModelKind.Unet, graph.GetString(node, "unet_name"),
                    ComfyModelOutputKind.Model);
            }
            else if (IsType(node, "CLIPLoader", "DualCLIPLoader", "TripleCLIPLoader"))
            {
                foreach (var name in graph.GetStrings(node, "clip_name", "clip_name1", "clip_name2", "clip_name3"))
                    AddModel(result, node, ComfyModelKind.Clip, name, ComfyModelOutputKind.Clip);
            }
            else if (IsType(node, "VAELoader"))
            {
                AddModel(result, node, ComfyModelKind.Vae, graph.GetString(node, "vae_name"),
                    ComfyModelOutputKind.Vae);
            }
        }

        return result
            .OrderBy(x => x.SourceNodeId, StringComparer.Ordinal)
            .ThenBy(x => x.Kind)
            .ThenBy(x => x.Name, StringComparer.Ordinal)
            .ToArray();
    }

    private static void AddModel(
        List<ComfyModelInfo> models,
        Node node,
        ComfyModelKind kind,
        string? name,
        params ComfyModelOutputKind[] outputs)
    {
        if (!string.IsNullOrWhiteSpace(name))
            models.Add(new(kind, name, node.Id, node.ClassType, outputs));
    }

    private static IReadOnlyList<ComfyLoraInfo> AnalyzeLoras(
        Graph graph,
        List<ComfyAnalysisWarning> warnings)
    {
        var result = new List<ComfyLoraInfo>();
        foreach (var node in graph.OrderedNodes.Where(IsLoraNode))
        {
            var name = graph.GetString(node, "lora_name");
            if (string.IsNullOrWhiteSpace(name))
            {
                warnings.Add(new("dynamic_value_unresolved", node.Id, "LoRA 节点的 lora_name 无法解析。"));
                continue;
            }

            result.Add(new ComfyLoraInfo(
                name,
                graph.GetDouble(node, warnings, "strength_model", "strength"),
                graph.GetDouble(node, warnings, "strength_clip"),
                node.Id,
                node.ClassType,
                graph.GetConnectedNodeId(node, "model"),
                graph.GetConnectedNodeId(node, "clip")));
        }

        return result;
    }

    private static IReadOnlyList<ComfySamplerInfo> AnalyzeSamplers(
        Graph graph,
        List<ComfyAnalysisWarning> warnings)
    {
        var result = new List<ComfySamplerInfo>();
        foreach (var node in graph.OrderedNodes.Where(IsSamplerNode))
        {
            result.Add(new ComfySamplerInfo(
                node.Id,
                node.ClassType,
                graph.GetIntegerString(node, warnings, "seed", "noise_seed"),
                graph.GetInt(node, warnings, "steps"),
                graph.GetDouble(node, warnings, "cfg", "cfg_scale"),
                graph.GetString(node, "sampler_name"),
                graph.GetString(node, "scheduler"),
                graph.GetDouble(node, warnings, "denoise"),
                graph.GetConnectedNodeId(node, "model"),
                graph.GetConnectedNodeId(node, "positive"),
                graph.GetConnectedNodeId(node, "negative"),
                graph.GetConnectedNodeId(node, "latent_image", "image")));
        }

        return result;
    }

    private static IReadOnlyList<ComfyPromptInfo> AnalyzePrompts(
        Graph graph,
        IReadOnlyList<ComfySamplerInfo> samplers,
        List<ComfyAnalysisWarning> warnings)
    {
        var found = new Dictionary<PromptKey, HashSet<string>>();
        foreach (var sampler in samplers)
        {
            CollectPrompts(graph, sampler.PositiveInputNodeId, sampler.SourceNodeId, ComfyPromptRole.Positive,
                found, warnings, new HashSet<string>(StringComparer.Ordinal), 0);
            CollectPrompts(graph, sampler.NegativeInputNodeId, sampler.SourceNodeId, ComfyPromptRole.Negative,
                found, warnings, new HashSet<string>(StringComparer.Ordinal), 0);
        }

        foreach (var node in graph.OrderedNodes.Where(IsPromptNode))
        {
            if (found.Keys.Any(x => x.NodeId == node.Id))
                continue;

            foreach (var text in ReadPromptTexts(graph, node, warnings))
                found.TryAdd(new(node.Id, node.ClassType, ComfyPromptRole.Unknown, text), new(StringComparer.Ordinal));
        }

        return found
            .OrderBy(x => x.Key.NodeId, StringComparer.Ordinal)
            .ThenBy(x => x.Key.Role)
            .ThenBy(x => x.Key.Text, StringComparer.Ordinal)
            .Select(x => new ComfyPromptInfo(
                x.Key.Role,
                x.Key.Text,
                x.Key.NodeId,
                x.Key.ClassType,
                x.Value.OrderBy(id => id, StringComparer.Ordinal).ToArray()))
            .ToArray();
    }

    private static void CollectPrompts(
        Graph graph,
        string? nodeId,
        string samplerId,
        ComfyPromptRole role,
        Dictionary<PromptKey, HashSet<string>> found,
        List<ComfyAnalysisWarning> warnings,
        HashSet<string> visited,
        int depth)
    {
        if (string.IsNullOrWhiteSpace(nodeId))
            return;
        if (depth > MaxTraversalDepth)
        {
            warnings.Add(new("max_depth", nodeId, "Prompt 连接遍历超过最大深度。"));
            return;
        }
        if (!visited.Add(nodeId))
        {
            warnings.Add(new("cycle_detected", nodeId, "Prompt 连接中检测到循环。"));
            return;
        }
        if (!graph.Nodes.TryGetValue(nodeId, out var node))
        {
            warnings.Add(new("missing_link_source", nodeId, "Prompt 连接指向不存在的节点。"));
            return;
        }

        if (IsPromptNode(node))
        {
            foreach (var text in ReadPromptTexts(graph, node, warnings))
            {
                var key = new PromptKey(node.Id, node.ClassType, role, text);
                if (!found.TryGetValue(key, out var samplerIds))
                    found[key] = samplerIds = new(StringComparer.Ordinal);
                samplerIds.Add(samplerId);
            }
            return;
        }

        if (ConditioningPassthroughTypes.Contains(node.ClassType))
        {
            foreach (var upstreamId in graph.GetAllConnectedNodeIds(node))
                CollectPrompts(graph, upstreamId, samplerId, role, found, warnings,
                    new HashSet<string>(visited, StringComparer.Ordinal), depth + 1);
            return;
        }

        warnings.Add(new("unsupported_prompt_path", node.Id,
            $"无法通过节点 {node.ClassType} 继续判断 Prompt 角色。"));
    }

    private static IEnumerable<string> ReadPromptTexts(
        Graph graph,
        Node node,
        List<ComfyAnalysisWarning> warnings)
    {
        var values = new List<string>();
        foreach (var inputName in new[] { "text", "text_g", "text_l" })
        {
            if (!node.Inputs.TryGetProperty(inputName, out var value))
                continue;

            var resolved = graph.ResolveString(value, warnings, node.Id, new HashSet<string>(StringComparer.Ordinal), 0);
            if (!string.IsNullOrWhiteSpace(resolved) && !values.Contains(resolved, StringComparer.Ordinal))
                values.Add(resolved);
        }

        return values;
    }

    private static IReadOnlyList<ComfyResolutionInfo> AnalyzeResolutions(
        Graph graph,
        IReadOnlyList<ComfySamplerInfo> samplers,
        List<ComfyAnalysisWarning> warnings)
    {
        var result = new List<ComfyResolutionInfo>();
        foreach (var node in graph.OrderedNodes.Where(x => ResolutionNodeTypes.Contains(x.ClassType)))
        {
            var width = graph.GetInt(node, warnings, "width");
            var height = graph.GetInt(node, warnings, "height");
            if (width is not > 0 || height is not > 0)
                continue;

            var samplerIds = samplers
                .Where(x => x.LatentOrImageInputNodeId == node.Id)
                .Select(x => x.SourceNodeId)
                .OrderBy(x => x, StringComparer.Ordinal)
                .ToArray();
            result.Add(new(
                width.Value,
                height.Value,
                samplerIds.Length > 0 ? ComfyResolutionScope.Generation : ComfyResolutionScope.Candidate,
                node.Id,
                node.ClassType,
                samplerIds));
        }

        return result;
    }

    private static HashSet<string> BuildRecognizedNodeIds(
        Graph graph,
        IReadOnlyList<ComfyModelInfo> models,
        IReadOnlyList<ComfyLoraInfo> loras,
        IReadOnlyList<ComfySamplerInfo> samplers,
        IReadOnlyList<ComfyPromptInfo> prompts,
        IReadOnlyList<ComfyResolutionInfo> resolutions)
    {
        var ids = new HashSet<string>(StringComparer.Ordinal);
        ids.UnionWith(models.Select(x => x.SourceNodeId));
        ids.UnionWith(loras.Select(x => x.SourceNodeId));
        ids.UnionWith(samplers.Select(x => x.SourceNodeId));
        ids.UnionWith(prompts.Select(x => x.SourceNodeId));
        ids.UnionWith(resolutions.Select(x => x.SourceNodeId));
        ids.UnionWith(graph.OrderedNodes
            .Where(x => ConditioningPassthroughTypes.Contains(x.ClassType)
                || NeutralKnownNodeTypes.Contains(x.ClassType))
            .Select(x => x.Id));
        return ids;
    }

    private static IReadOnlyList<ComfyUnknownNodeInfo> AnalyzeUnknownNodes(
        Graph graph,
        HashSet<string> recognizedNodeIds,
        List<ComfyAnalysisWarning> warnings)
    {
        var result = graph.OrderedNodes
            .Where(x => !recognizedNodeIds.Contains(x.Id))
            .Select(x => new ComfyUnknownNodeInfo(x.Id, x.ClassType))
            .ToArray();
        foreach (var unknown in result)
            warnings.Add(new("unknown_node", unknown.NodeId, $"未识别节点类型：{unknown.ClassType}。"));
        return result;
    }

    private static IReadOnlyList<ComfyAnalysisWarning> SortWarnings(IEnumerable<ComfyAnalysisWarning> warnings)
        => warnings
            .Distinct()
            .OrderBy(x => x.NodeId ?? string.Empty, StringComparer.Ordinal)
            .ThenBy(x => x.Code, StringComparer.Ordinal)
            .ThenBy(x => x.Message, StringComparer.Ordinal)
            .ToArray();

    private static bool IsType(Node node, params string[] classTypes)
        => classTypes.Contains(node.ClassType, StringComparer.OrdinalIgnoreCase);

    private static bool IsPromptNode(Node node)
        => PromptNodeTypes.Contains(node.ClassType)
            || node.ClassType.StartsWith("CLIPTextEncode", StringComparison.OrdinalIgnoreCase);

    private static bool IsSamplerNode(Node node)
        => node.ClassType.Equals("KSampler", StringComparison.OrdinalIgnoreCase)
            || node.ClassType.Equals("KSamplerAdvanced", StringComparison.OrdinalIgnoreCase)
            || (node.ClassType.StartsWith("KSampler", StringComparison.OrdinalIgnoreCase)
                && node.Inputs.TryGetProperty("steps", out _)
                && node.Inputs.TryGetProperty("model", out _));

    private static bool IsLoraNode(Node node)
    {
        if (IsType(node, "LoraLoader", "LoraLoaderModelOnly"))
            return true;
        if (!node.ClassType.StartsWith("LoraLoader", StringComparison.OrdinalIgnoreCase)
            || !node.Inputs.TryGetProperty("lora_name", out _))
            return false;
        return node.Inputs.TryGetProperty("strength_model", out _)
            || node.Inputs.TryGetProperty("strength_clip", out _)
            || node.Inputs.TryGetProperty("strength", out _)
            || node.Inputs.TryGetProperty("model", out _)
            || node.Inputs.TryGetProperty("clip", out _);
    }

    private sealed record Node(string Id, string ClassType, JsonElement Inputs);
    private sealed record PromptKey(string NodeId, string ClassType, ComfyPromptRole Role, string Text);

    private sealed class Graph(IReadOnlyDictionary<string, Node> nodes)
    {
        public IReadOnlyDictionary<string, Node> Nodes { get; } = nodes;
        public IEnumerable<Node> OrderedNodes => Nodes.Values.OrderBy(x => x.Id, StringComparer.Ordinal);

        public string? GetConnectedNodeId(Node node, params string[] inputNames)
        {
            foreach (var name in inputNames)
            {
                if (node.Inputs.TryGetProperty(name, out var value) && TryReadConnection(value, out var nodeId))
                    return nodeId;
            }
            return null;
        }

        public IEnumerable<string> GetAllConnectedNodeIds(Node node)
        {
            foreach (var property in node.Inputs.EnumerateObject().OrderBy(x => x.Name, StringComparer.Ordinal))
            {
                if (TryReadConnection(property.Value, out var nodeId))
                    yield return nodeId;
            }
        }

        public string? GetString(Node node, params string[] inputNames)
        {
            foreach (var name in inputNames)
            {
                if (node.Inputs.TryGetProperty(name, out var value) && value.ValueKind == JsonValueKind.String)
                    return value.GetString();
            }
            return null;
        }

        public IEnumerable<string> GetStrings(Node node, params string[] inputNames)
        {
            foreach (var name in inputNames)
            {
                if (node.Inputs.TryGetProperty(name, out var value)
                    && value.ValueKind == JsonValueKind.String
                    && !string.IsNullOrWhiteSpace(value.GetString()))
                    yield return value.GetString()!;
            }
        }

        public int? GetInt(Node node, List<ComfyAnalysisWarning> warnings, params string[] inputNames)
        {
            foreach (var name in inputNames)
            {
                if (!node.Inputs.TryGetProperty(name, out var value))
                    continue;
                var number = ResolveDouble(value, warnings, node.Id, new HashSet<string>(StringComparer.Ordinal), 0);
                if (number is >= int.MinValue and <= int.MaxValue && Math.Abs(number.Value % 1) < double.Epsilon)
                    return (int)number.Value;
            }
            return null;
        }

        public double? GetDouble(Node node, List<ComfyAnalysisWarning> warnings, params string[] inputNames)
        {
            foreach (var name in inputNames)
            {
                if (node.Inputs.TryGetProperty(name, out var value))
                    return ResolveDouble(value, warnings, node.Id, new HashSet<string>(StringComparer.Ordinal), 0);
            }
            return null;
        }

        public string? GetIntegerString(Node node, List<ComfyAnalysisWarning> warnings, params string[] inputNames)
        {
            foreach (var name in inputNames)
            {
                if (!node.Inputs.TryGetProperty(name, out var value))
                    continue;
                if (value.ValueKind == JsonValueKind.Number)
                    return value.GetRawText();
                if (value.ValueKind == JsonValueKind.String
                    && long.TryParse(value.GetString(), NumberStyles.Integer, CultureInfo.InvariantCulture, out _))
                    return value.GetString();
                var number = ResolveDouble(value, warnings, node.Id, new HashSet<string>(StringComparer.Ordinal), 0);
                if (number.HasValue && Math.Abs(number.Value % 1) < double.Epsilon)
                    return number.Value.ToString("0", CultureInfo.InvariantCulture);
            }
            return null;
        }

        public string? ResolveString(
            JsonElement value,
            List<ComfyAnalysisWarning> warnings,
            string ownerNodeId,
            HashSet<string> visited,
            int depth)
        {
            if (value.ValueKind == JsonValueKind.String)
                return value.GetString();
            if (!TryReadConnection(value, out var sourceId))
                return null;
            if (depth > MaxTraversalDepth)
            {
                warnings.Add(new("max_depth", ownerNodeId, "动态字符串遍历超过最大深度。"));
                return null;
            }
            if (!visited.Add(sourceId))
            {
                warnings.Add(new("cycle_detected", sourceId, "动态字符串连接中检测到循环。"));
                return null;
            }
            if (!Nodes.TryGetValue(sourceId, out var source))
            {
                warnings.Add(new("missing_link_source", sourceId, "动态字符串连接指向不存在的节点。"));
                return null;
            }
            if (!IsStringPrimitive(source))
            {
                warnings.Add(new("dynamic_value_unresolved", source.Id,
                    $"不支持从节点 {source.ClassType} 解析动态字符串。"));
                return null;
            }
            foreach (var inputName in new[] { "value", "string", "text", "string_a", "string_b" })
            {
                if (source.Inputs.TryGetProperty(inputName, out var input))
                {
                    var resolved = ResolveString(input, warnings, source.Id, visited, depth + 1);
                    if (resolved is not null)
                        return resolved;
                }
            }
            return null;
        }

        private double? ResolveDouble(
            JsonElement value,
            List<ComfyAnalysisWarning> warnings,
            string ownerNodeId,
            HashSet<string> visited,
            int depth)
        {
            if (value.ValueKind == JsonValueKind.Number && value.TryGetDouble(out var number))
                return number;
            if (value.ValueKind == JsonValueKind.String
                && double.TryParse(value.GetString(), NumberStyles.Float, CultureInfo.InvariantCulture, out number))
                return number;
            if (!TryReadConnection(value, out var sourceId))
                return null;
            if (depth > MaxTraversalDepth)
            {
                warnings.Add(new("max_depth", ownerNodeId, "动态数值遍历超过最大深度。"));
                return null;
            }
            if (!visited.Add(sourceId))
            {
                warnings.Add(new("cycle_detected", sourceId, "动态数值连接中检测到循环。"));
                return null;
            }
            if (!Nodes.TryGetValue(sourceId, out var source))
            {
                warnings.Add(new("missing_link_source", sourceId, "动态数值连接指向不存在的节点。"));
                return null;
            }
            if (!IsNumericPrimitive(source))
            {
                warnings.Add(new("dynamic_value_unresolved", source.Id,
                    $"不支持从节点 {source.ClassType} 解析动态数值。"));
                return null;
            }
            foreach (var inputName in new[] { "value", "number", "float", "integer" })
            {
                if (source.Inputs.TryGetProperty(inputName, out var input))
                    return ResolveDouble(input, warnings, source.Id, visited, depth + 1);
            }
            return null;
        }

        private static bool TryReadConnection(JsonElement value, out string nodeId)
        {
            nodeId = string.Empty;
            if (value.ValueKind != JsonValueKind.Array || value.GetArrayLength() < 1)
                return false;
            var first = value[0];
            if (first.ValueKind == JsonValueKind.String)
                nodeId = first.GetString() ?? string.Empty;
            else if (first.ValueKind == JsonValueKind.Number)
                nodeId = first.GetRawText();
            return nodeId.Length > 0;
        }

        private static bool IsStringPrimitive(Node node)
            => IsType(node, "PrimitiveString", "PrimitiveStringMultiline", "String", "StringConcatenate");

        private static bool IsNumericPrimitive(Node node)
            => IsType(node, "Primitive", "PrimitiveNode", "PrimitiveFloat", "PrimitiveInt", "Float", "Integer");
    }
}
