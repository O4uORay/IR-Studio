namespace RI.Core.Entities;

/// <summary>索引中的一张图片（原图路径为唯一键）。</summary>
public sealed class ImageItem
{
    public long Id { get; set; }
    public required string Path { get; set; }
    public required string FileName { get; set; }
    public required string Extension { get; set; }
    public long SizeBytes { get; set; }
    public long ModifiedAt { get; set; }
    public int? Width { get; set; }
    public int? Height { get; set; }
    public long FolderId { get; set; }
    public int ThumbState { get; set; }
    public int Status { get; set; }
    public int Hidden { get; set; }
    public int Favorite { get; set; }
    public long IndexedAt { get; set; }
    public string? DisplayName { get; set; }
    public string? Note { get; set; }
}
