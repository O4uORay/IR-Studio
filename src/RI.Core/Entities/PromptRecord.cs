namespace RI.Core.Entities;

public sealed class PromptGroup
{
    public long Id { get; set; }
    public required string Name { get; set; }
    public long? ParentId { get; set; }
    public int Position { get; set; }

    public override string ToString() => Name;
}

public sealed class PromptRecord
{
    public long Id { get; set; }
    public required string Title { get; set; }
    public string Prompt { get; set; } = "";
    public string NegativePrompt { get; set; } = "";
    public string Note { get; set; } = "";
    public long? GroupId { get; set; }
    public string? GroupName { get; set; }
    public string? ImagePath { get; set; }
    public string Visibility { get; set; } = "private";
    public bool IsPublic
    {
        get => string.Equals(Visibility, "public", StringComparison.OrdinalIgnoreCase);
        set => Visibility = value ? "public" : "private";
    }
    public long UpdatedAt { get; set; }
}
