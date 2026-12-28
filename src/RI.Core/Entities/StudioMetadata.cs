namespace RI.Core.Entities;

/// <summary>浠庣敓鎴愬櫒 PNG 鍏冩暟鎹В鏋愬嚭鐨勫垱浣滃弬鏁帮紝鐙珛淇濆瓨浜庡師鍥句箣澶栥€?/summary>
public sealed class StudioMetadata
{
    public long ImageId { get; set; }
    public required string Path { get; set; }
    public string? Prompt { get; set; }
    public string? NegativePrompt { get; set; }
    public string? WorkflowJson { get; set; }
    public string? Model { get; set; }
    public string? Loras { get; set; }
    public string? Vae { get; set; }
    public string? Sampler { get; set; }
    public string? Scheduler { get; set; }
    public string? Denoise { get; set; }
    public string? Seed { get; set; }
    public string? Steps { get; set; }
    public string? Cfg { get; set; }
    public string? Width { get; set; }
    public string? Height { get; set; }
    public string? RawJson { get; set; }
    public string? ParseStatus { get; set; }
    public string? ParseError { get; set; }
    public long ParsedAt { get; set; }
}