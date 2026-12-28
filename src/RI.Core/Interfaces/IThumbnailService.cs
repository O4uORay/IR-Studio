namespace RI.Core.Interfaces;

public interface IThumbnailService
{
    string ThumbnailCacheRoot { get; }

    /// <summary>返回缩略图缓存文件路径；不存在则生成（失败返回 null）。</summary>
    string? GetOrCreateThumbnail(string imagePath, int size = 256);
}
