namespace RI.Core.Entities;

/// <summary>图片分类（多对多关系，仅 ri 内部数据，不影响磁盘）。</summary>
public sealed class Category
{
    public long Id { get; set; }
    public required string Name { get; set; }
    public int Position { get; set; }
    public int Count { get; set; }
}
