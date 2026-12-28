namespace RI.Core.Interfaces;

public interface IImageScanner
{
    /// <summary>枚举目录下的受支持图片文件。</summary>
    IReadOnlyList<string> FindImages(string folderPath, bool recursive);
}
