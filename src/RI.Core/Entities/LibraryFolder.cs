using System.ComponentModel;

namespace RI.Core.Entities;

/// <summary>已加入图库的文件夹（仅记录路径，不移动原图）。</summary>
public sealed class LibraryFolder : INotifyPropertyChanged
{
    public long Id { get; set; }
    public required string Path { get; set; }
    public required string Name { get; set; }
    public long AddedAt { get; set; }
    public long? GroupId { get; set; }

    private bool _isEnabled = true;
    public bool IsEnabled
    {
        get => _isEnabled;
        set
        {
            if (_isEnabled == value) return;
            _isEnabled = value;
            PropertyChanged?.Invoke(this, new PropertyChangedEventArgs(nameof(IsEnabled)));
        }
    }

    private bool _isExpanded;
    public bool IsExpanded
    {
        get => _isExpanded;
        set
        {
            if (_isExpanded == value) return;
            _isExpanded = value;
            PropertyChanged?.Invoke(this, new PropertyChangedEventArgs(nameof(IsExpanded)));
        }
    }

    public event PropertyChangedEventHandler? PropertyChanged;
}
