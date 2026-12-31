using RI.Core.Entities;
using RI.Infrastructure.Imaging;
using System.Text.Json;

namespace RI.DesktopHost;

public sealed partial class DesktopBridge
{
    // Only resolve tags for an asset already admitted by the gallery. PNG has
    // a persistent index. Other containers are inspected on selection only.
    private (StudioMetadata? Metadata, ComfyWorkflowAnalysisDto? Analysis) ReadComfyDetails(ImageItem item)
    {
        var meta = item.Extension.Equals(".png", StringComparison.OrdinalIgnoreCase)
            ? _studio.GetMetadata(item.Path)
            : EmbeddedComfyTags.Read(item.Path, item.Id);
        return InspectorMetadata(meta, _comfyAnalyzer);
    }

    internal static (StudioMetadata? Metadata, ComfyWorkflowAnalysisDto? Analysis) InspectorMetadata(
        StudioMetadata? meta, ComfyMetadataAnalyzer analyzer)
    {
        if (meta is null) return default;
        // An arbitrary comment or A1111 parameters alone are not a ComfyUI graph.
        var workflow = EmbeddedComfyTags.HasWorkflow(meta.WorkflowJson);
        ComfyWorkflowAnalysisDto? graph = null;
        if (meta.RawJson is { } raw && raw.AsSpan().TrimStart().StartsWith("{"))
        {
            try
            {
                var analysis = analyzer.Analyze(meta.RawJson);
                if (analysis.IsValidApiPrompt) graph = ComfyWorkflowAnalysisDto.From(analysis);
            }
            catch (Exception error) when (error is JsonException or InvalidOperationException or FormatException or OverflowException or ArgumentException)
            {
                // Unsupported node shape. A separately validated workflow is still usable.
            }
        }
        if (graph is null)
        {
            if (!workflow) return default;
            // Don't label unrelated parameters as belonging to a workflow.
            return (new StudioMetadata { Path = meta.Path, ImageId = meta.ImageId, WorkflowJson = meta.WorkflowJson,
                ParseStatus = "success", ParsedAt = meta.ParsedAt }, null);
        }
        if (!workflow) meta.WorkflowJson = null;
        return (meta, graph);
    }
}
