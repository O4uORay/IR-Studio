using RI.Core.Entities;

namespace RI.Core.Interfaces;

public interface ILibraryRepository
{
    LibraryFolder AddFolder(string path);
    IReadOnlyList<LibraryFolder> GetFolders();
    void RemoveFolder(long folderId);
    void SetFolderEnabled(long folderId, bool enabled);
    long UpsertImage(ImageItem item);
    IReadOnlyList<ImageItem> GetImagesByFolder(long folderId);
    IReadOnlyList<ImageItem> GetImagesByFolders(IReadOnlyCollection<long> folderIds);
    long RecordView(string path);
    IReadOnlyList<RecentView> GetRecentViews(int limit = 200);
    void DeleteImageByPath(string path);
    void UpdateImagePath(string oldPath, string newPath, string newFileName, string newExtension);
    Group AddGroup(string name);
    IReadOnlyList<Group> GetGroups();
    void RenameGroup(long groupId, string name);
    void DeleteGroup(long groupId);
    void SetGroupPosition(long groupId, int position);
    void SetFolderGroup(long folderId, long? groupId);
    void HideImage(string path);
    void UnhideImage(string path);
    IReadOnlyList<ImageItem> GetHiddenImages();
    void SetFavorite(string path, bool favorite);
    bool IsFavorite(string path);
    IReadOnlyList<ImageItem> GetFavoriteImages();
    long GetImageId(string path);
    Category AddCategory(string name);
    IReadOnlyList<Category> GetCategories();
    void RenameCategory(long categoryId, string name);
    void DeleteCategory(long categoryId);
    void SetCategoryPosition(long categoryId, int position);
    void AddImageToCategory(long imageId, long categoryId);
    void RemoveImageFromCategory(long imageId, long categoryId);
    IReadOnlyList<ImageItem> GetImagesByCategory(long categoryId, bool includeHidden = false);
    void SetImageInfo(string path, string? displayName, string? note);
}
