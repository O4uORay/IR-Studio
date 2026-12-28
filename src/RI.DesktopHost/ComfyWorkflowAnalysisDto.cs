using RI.Core.Entities;

namespace RI.DesktopHost;

public sealed record ComfyWorkflowAnalysisDto(
    bool IsValidApiPrompt,
    IReadOnlyList<ComfyModelInfoDto> Models,
    IReadOnlyList<ComfyLoraInfoDto> Loras,
    IReadOnlyList<ComfySamplerInfoDto> Samplers,
    IReadOnlyList<ComfyPromptInfoDto> Prompts,
    IReadOnlyList<ComfyResolutionInfoDto> Resolutions,
    IReadOnlyList<ComfyUnknownNodeInfoDto> UnknownNodes,
    IReadOnlyList<ComfyAnalysisWarningDto> Warnings)
{
    public static ComfyWorkflowAnalysisDto From(ComfyWorkflowAnalysis analysis)
        => new(
            analysis.IsValidApiPrompt,
            analysis.Models.Select(model => new ComfyModelInfoDto(
                ModelKind(model.Kind),
                model.Name,
                model.SourceNodeId,
                model.ClassType,
                model.Outputs.Select(ModelOutputKind).ToArray())).ToArray(),
            analysis.Loras.Select(lora => new ComfyLoraInfoDto(
                lora.Name,
                lora.ModelStrength,
                lora.ClipStrength,
                lora.SourceNodeId,
                lora.ClassType,
                lora.ModelInputNodeId,
                lora.ClipInputNodeId)).ToArray(),
            analysis.Samplers.Select(sampler => new ComfySamplerInfoDto(
                sampler.SourceNodeId,
                sampler.ClassType,
                sampler.Seed,
                sampler.Steps,
                sampler.Cfg,
                sampler.SamplerName,
                sampler.Scheduler,
                sampler.Denoise,
                sampler.ModelInputNodeId,
                sampler.PositiveInputNodeId,
                sampler.NegativeInputNodeId,
                sampler.LatentOrImageInputNodeId)).ToArray(),
            analysis.Prompts.Select(prompt => new ComfyPromptInfoDto(
                PromptRole(prompt.Role),
                prompt.Text,
                prompt.SourceNodeId,
                prompt.ClassType,
                prompt.SamplerNodeIds)).ToArray(),
            analysis.Resolutions.Select(resolution => new ComfyResolutionInfoDto(
                resolution.Width,
                resolution.Height,
                ResolutionScope(resolution.Scope),
                resolution.SourceNodeId,
                resolution.ClassType,
                resolution.SamplerNodeIds)).ToArray(),
            analysis.UnknownNodes.Select(node => new ComfyUnknownNodeInfoDto(
                node.NodeId,
                node.ClassType)).ToArray(),
            analysis.Warnings.Select(warning => new ComfyAnalysisWarningDto(
                warning.Code,
                warning.NodeId,
                warning.Message)).ToArray());

    private static string ModelKind(ComfyModelKind kind) => kind switch
    {
        ComfyModelKind.Checkpoint => "checkpoint",
        ComfyModelKind.Unet => "unet",
        ComfyModelKind.Clip => "clip",
        ComfyModelKind.Vae => "vae",
        _ => throw new ArgumentOutOfRangeException(nameof(kind), kind, null),
    };

    private static string ModelOutputKind(ComfyModelOutputKind kind) => kind switch
    {
        ComfyModelOutputKind.Model => "model",
        ComfyModelOutputKind.Clip => "clip",
        ComfyModelOutputKind.Vae => "vae",
        _ => throw new ArgumentOutOfRangeException(nameof(kind), kind, null),
    };

    private static string PromptRole(ComfyPromptRole role) => role switch
    {
        ComfyPromptRole.Positive => "positive",
        ComfyPromptRole.Negative => "negative",
        ComfyPromptRole.Unknown => "unknown",
        _ => throw new ArgumentOutOfRangeException(nameof(role), role, null),
    };

    private static string ResolutionScope(ComfyResolutionScope scope) => scope switch
    {
        ComfyResolutionScope.Generation => "generation",
        ComfyResolutionScope.Candidate => "candidate",
        _ => throw new ArgumentOutOfRangeException(nameof(scope), scope, null),
    };
}

public sealed record ComfyModelInfoDto(
    string Kind,
    string Name,
    string SourceNodeId,
    string ClassType,
    IReadOnlyList<string> Outputs);

public sealed record ComfyLoraInfoDto(
    string Name,
    double? ModelStrength,
    double? ClipStrength,
    string SourceNodeId,
    string ClassType,
    string? ModelInputNodeId,
    string? ClipInputNodeId);

public sealed record ComfySamplerInfoDto(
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

public sealed record ComfyPromptInfoDto(
    string Role,
    string Text,
    string SourceNodeId,
    string ClassType,
    IReadOnlyList<string> SamplerNodeIds);

public sealed record ComfyResolutionInfoDto(
    int Width,
    int Height,
    string Scope,
    string SourceNodeId,
    string ClassType,
    IReadOnlyList<string> SamplerNodeIds);

public sealed record ComfyUnknownNodeInfoDto(string NodeId, string ClassType);

public sealed record ComfyAnalysisWarningDto(string Code, string? NodeId, string Message);
