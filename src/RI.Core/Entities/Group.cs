namespace RI.Core.Entities;

/// <summary>文件夹组（仅 ri 内部的分类关系，不移动硬盘上的任何文件）。</summary>
public sealed class Group
{
    public long Id { get; set; }
    public required string Name { get; set; }
    public int Position { get; set; }
}
