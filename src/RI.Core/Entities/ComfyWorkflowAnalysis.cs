namespace RI.Core.Entities;

public enum ComfyModelKind
{
    Checkpoint,
    Unet,
    Clip,
    Vae,
}

public enum ComfyModelOutputKind
{
    Model,
    Clip,
    Vae,
}

public enum ComfyPromptRole
{
    Positive,
    Negative,
    Unknown,
}

public enum ComfyResolutionScope
{
    Generation,
    Candidate,
}

public sealed record ComfyWorkflowAnalysis(
    bool IsValidApiPrompt,
    IReadOnlyList<ComfyModelInfo> Models,
    IReadOnlyList<ComfyLoraInfo> Loras,
    IReadOnlyList<ComfySamplerInfo> Samplers,
    IReadOnlyList<ComfyPromptInfo> Prompts,
    IReadOnlyList<ComfyResolutionInfo> Resolutions,
    IReadOnlyList<ComfyUnknownNodeInfo> UnknownNodes,
    IReadOnlyList<ComfyAnalysisWarning> Warnings);

public sealed record ComfyModelInfo(
    ComfyModelKind Kind,
    string Name,
    string SourceNodeId,
    string ClassType,
    IReadOnlyList<ComfyModelOutputKind> Outputs);

public sealed record ComfyLoraInfo(
    string Name,
    double? ModelStrength,
    double? ClipStrength,
    string SourceNodeId,
    string ClassType,
    string? ModelInputNodeId,
    string? ClipInputNodeId);

public sealed record ComfySamplerInfo(
    string SourceNodeId,
    string ClassType,
    string? Seed,
    int? Steps,
    double? Cfg,
    string? SamplerName,
    string? Scheduler,
    double? Denoise,
    string? ModelInputNodeId,
    string? PositiveInputNodeId,
    string? NegativeInputNodeId,
    string? LatentOrImageInputNodeId);

public sealed record ComfyPromptInfo(
    ComfyPromptRole Role,
    string Text,
    string SourceNodeId,
    string ClassType,
    IReadOnlyList<string> SamplerNodeIds);

public sealed record ComfyResolutionInfo(
    int Width,
    int Height,
    ComfyResolutionScope Scope,
    string SourceNodeId,
    string ClassType,
    IReadOnlyList<string> SamplerNodeIds);

public sealed record ComfyUnknownNodeInfo(string NodeId, string ClassType);

public sealed record ComfyAnalysisWarning(string Code, string? NodeId, string Message);
