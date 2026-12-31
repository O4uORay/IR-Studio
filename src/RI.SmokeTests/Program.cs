using System.Text.Json;
using RI.Core.Entities;
using RI.DesktopHost;
using RI.Infrastructure.Data;
using RI.Infrastructure.Imaging;

if (args is ["--forge"]) return RunWithReporting(()=>MusicDesktopSmoke.Run(true));
if (args is ["--image-editor-storage"]) return RunWithReporting(ImageEditorStorageSmoke.Run);
if (args is ["--cache-preferences"]) return RunWithReporting(CachePreferencesSmoke.Run);
if (args is ["--agreement-card"]) return RunWithReporting(AgreementCardSmoke.Run);
if (args is ["--bridge-domains"]) return RunWithReporting(BridgeDomainSmoke.Run);
if (args is ["--asset-picker"]) return RunWithReporting(AssetPickerSmoke.Run);
if (args is ["--mixed-import"]) return RunWithReporting(MixedImportSmoke.Run);
if (args is ["--folder-import"]) return RunWithReporting(FolderImportSmoke.Run);
if (args is ["--png-import-qa"]) return RunWithReporting(() =>
{
    PngImportSmoke.Run();
    ComfyMediaSmoke.Run();
    ComfyAudioSmoke.Run();
    ComfyImageSmoke.Run();
    return 0;
});
if (args is ["--updates"]) return UpdatesSmoke.Run();
if (args is ["--native-languages"]) return RunWithReporting(NativeLanguageSmoke.Run);
if (args is ["--upgrade-window"]) return RunWithReporting(UpdateFlowSmoke.RunWindow);
if (args is ["--update-flow"]) return RunWithReporting(UpdateFlowSmoke.Run);
if (args is ["--upgrade-parent",var trial]) return RunWithReporting(()=>UpdateFlowSmoke.Parent(trial));
if (args is ["--local-diagnostics"]) return RunWithReporting(LocalDiagnosticsSmoke.Run);
if (args is ["--close-policy"]) return RunWithReporting(MusicDesktopSmoke.CheckClosePolicy);
if (args is ["--media-transfer"]) return RunWithReporting(MediaTransferSmoke.Run);
if (args is ["--studio-options"]) return RunWithReporting(StudioOptionsSmoke.Run);
if (args is ["--photowall"]) return RunWithReporting(PhotoWallSmoke.Run);
if (args is ["--music-desktop"]) return RunWithReporting(MusicDesktopSmoke.Run);
if (args is ["--dedupe-safety"]) return RunWithReporting(DedupeSafetySmoke.Run);
if (args is ["--dedupe"]) return RunWithReporting(DedupeSmoke.Run);
if (args is ["--preview-guard"]) return RunWithReporting(PreviewChannelGuardSmoke.Run);
if (args.Length == 1 && args[0] == "--phone-import")
    return RunWithReporting(PhoneImportSmoke.Run);

if (args.Length == 2 && args[0] == "--seed-large-gallery")
    return RunWithReporting(() => ThumbnailWebViewSmoke.SeedLargeGallery(args[1]));

if (args.Length == 2 && args[0] == "--seed-gallery-candidate")
    return RunWithReporting(() => ThumbnailWebViewSmoke.SeedCandidate(args[1]));

if (args.Length == 1 && args[0] == "--thumbnail-webview")
    return RunWithReporting(ThumbnailWebViewSmoke.Run);

if (args.Length == 1 && args[0] == "--thumbnail-decode")
    return RunWithReporting(ThumbnailDecodeSmoke.Run);

if (args.Length == 1 && args[0] == "--test-workspace")
    return RunWithReporting(TestWorkspaceSmoke.Run);

if (args.Length == 1 && args[0] == "--video-subtitle")
    return RunWithReporting(VideoSubtitleSmoke.Run);

if (args.Length == 1 && args[0] == "--audio-metadata")
    return RunWithReporting(AudioMetadataPersistenceSmoke.Run);

if (args.Length == 1 && args[0] == "--lyrics-fetch")
    return RunWithReporting(LyricsFetchSmoke.Run);

if (args.Length == 1 && args[0] == "--native-media-hotkeys")
    return RunWithReporting(NativeMediaHotkeySmoke.Run);

if (args.Length == 1 && args[0] == "--viewer-reuse")
    return RunWithReporting(ViewerReuseSmoke.Run);

if (args.Length == 1 && args[0] == "--window-fullscreen")
    return RunWithReporting(WindowFullscreenSmoke.Run);

if (args.Length == 1 && args[0] == "--canvas-host")
    return RunWithReporting(CanvasHostSmoke.Run);

if (args.Length == 1 && args[0] == "--library-inspector")
    return RunWithReporting(LibraryInspectorSmoke.Run);

if (args.Length == 1 && args[0] == "--analyzer")
    return RunWithReporting(ComfyMetadataAnalyzerSmoke.Run);

if (args.Length == 1 && args[0] == "--analyzer-bridge")
    return RunWithReporting(ComfyMetadataBridgeSmoke.Run);

if (args.Length == 1 && args[0] == "--data-safety")
    return RunWithReporting(DataSafetySmoke.Run);

if (args.Length != 2 || args[0] != "--metadata")
{
    Console.Error.WriteLine("用法：RI.SmokeTests --metadata <ComfyUI PNG> | --canvas-host | --library-inspector | --analyzer | --analyzer-bridge | --data-safety | --test-workspace");
    return 2;
}

return RunWithReporting(() => RunMetadata(Path.GetFullPath(args[1])));

static int RunWithReporting(Func<int> run)
{
    try { return run(); }
    catch (Exception ex)
    {
        Console.Error.WriteLine(ex);
        return 1;
    }
}

static int RunMetadata(string samplePath)
{
    using var run = TestRunDirectory.Create("metadata");
    var qaDirectory = run.Root;
    run.UseAsDatabaseDirectory();

    var checks = new List<object>();
    void Check(string name, bool passed, object? detail = null)
    {
        checks.Add(new { name, passed, detail });
        if (!passed) throw new InvalidOperationException($"验收失败：{name}；{detail}");
    }

    DatabaseFactory.Initialize();
    Check("隔离数据库已创建", File.Exists(DatabaseFactory.DatabasePath), DatabaseFactory.DatabasePath);
    Check("原始样本存在", File.Exists(samplePath), samplePath);

    var library = new LibraryRepository();
    var studio = new StudioRepository();
    var workspace = new WorkspaceRepository();
    var folder = library.AddFolder(Path.GetDirectoryName(samplePath)!);
    var file = new FileInfo(samplePath);
    var imageId = library.UpsertImage(new ImageItem
    {
        Path = samplePath,
        FileName = file.Name,
        Extension = file.Extension.ToLowerInvariant(),
        SizeBytes = file.Length,
        ModifiedAt = file.LastWriteTimeUtc.Ticks,
        FolderId = folder.Id,
        IndexedAt = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds()
    });

    var parsed = new ComfyMetadataParser().Parse(samplePath, imageId);
    studio.SaveMetadata(parsed);
    var saved = studio.GetMetadata(samplePath);
    Check("PNG 元数据解析成功", saved?.ParseStatus == "success", saved?.ParseStatus);
    Check("Seed 已解析", !string.IsNullOrWhiteSpace(saved?.Seed), saved?.Seed);
    Check("Steps 已解析", !string.IsNullOrWhiteSpace(saved?.Steps), saved?.Steps);
    Check("CFG 已解析", !string.IsNullOrWhiteSpace(saved?.Cfg), saved?.Cfg);
    Check("Sampler 已解析", !string.IsNullOrWhiteSpace(saved?.Sampler), saved?.Sampler);
    Check("Prompt 已解析", !string.IsNullOrWhiteSpace(saved?.Prompt), saved?.Prompt?.Length);
    Check("模型已解析", !string.IsNullOrWhiteSpace(saved?.Model), saved?.Model);

    studio.SetTags(samplePath, new[] { "QA", "ComfyUI" });
    Check("标签持久化", studio.GetTags(samplePath).Count == 2, studio.GetTags(samplePath));

    library.SetFavorite(samplePath, true);
    Check("收藏持久化", library.GetImagesByFolder(folder.Id).Single().Favorite == 1);
    Check("路径索引返回可见素材", library.FindGalleryAsset(samplePath) is { Hidden: false } found && found.Item.Id == imageId);
    Check("路径索引不误匹配", library.FindGalleryAsset(samplePath + ".missing") is null);
    library.HideImage(samplePath);
    Check("路径索引返回隐藏素材", library.FindGalleryAsset(samplePath) is { Hidden: true });
    Check("回收站软删除", library.GetHiddenImages().Any(x => x.Path == samplePath));
    library.UnhideImage(samplePath);
    Check("回收站恢复", library.GetHiddenImages().All(x => x.Path != samplePath));

    var rootId = workspace.Create("QA 项目", null, "briefcase", "#8b5cf6");
    workspace.Create("分镜", rootId, "frames", "#22c55e");
    var nodes = workspace.GetNodes();
    Check("多层文件夹与折叠数据", nodes.Any(n => n.ParentId == rootId && n.Name == "分镜"), nodes.Count);

    var groupId = studio.AddPromptGroup("QA 提示词");
    var promptId = studio.SavePrompt(new PromptRecord
    {
        Title = "QA 测试提示词",
        Prompt = saved!.Prompt ?? "",
        NegativePrompt = saved.NegativePrompt ?? "",
        GroupId = groupId,
        ImagePath = samplePath,
        Visibility = "private"
    });
    var prompt = studio.GetPrompts().Single(x => x.Id == promptId);
    Check("提示词分组与参考图", prompt.GroupId == groupId && prompt.ImagePath == samplePath);
    Check("Ray 默认私有", prompt.Visibility == "private", prompt.Visibility);

    if (!string.IsNullOrWhiteSpace(saved.WorkflowJson))
    {
        studio.SaveWorkflow("QA 工作流", saved.WorkflowJson, true);
        Check("工作流版本持久化", studio.GetWorkflows().Any(x => x.Name == "QA 工作流"));
    }
    else
    {
        checks.Add(new { name = "工作流版本持久化", passed = true, detail = "样本没有嵌入 workflow，跳过保存" });
    }

    var report = new
    {
        passed = true,
        database = DatabaseFactory.DatabasePath,
        sample = samplePath,
        metadata = new
        {
            saved.Seed,
            saved.Steps,
            saved.Cfg,
            saved.Sampler,
            saved.Scheduler,
            saved.Denoise,
            saved.Model,
            saved.Vae,
            saved.Loras,
            promptLength = saved.Prompt?.Length ?? 0,
            hasWorkflow = !string.IsNullOrWhiteSpace(saved.WorkflowJson)
        },
        checks
    };
    var json = JsonSerializer.Serialize(report, new JsonSerializerOptions { WriteIndented = true });
    File.WriteAllText(Path.Combine(qaDirectory, "smoke-report.json"), json);
    Console.WriteLine(json);
    return 0;
}
