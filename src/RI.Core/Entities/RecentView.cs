namespace RI.Core.Entities;

/// <summary>最近查看过的一张图片（按路径记录，不要求必须存在于索引库）。</summary>
public sealed class RecentView
{
    public required string Path { get; set; }
    public long ViewedAt { get; set; }
}
