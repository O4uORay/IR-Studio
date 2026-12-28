using System.Text.Json;
using RI.Core.Entities;
using RI.DesktopHost;
using RI.Infrastructure.Data;
using RI.Infrastructure.Imaging;

internal static class CanvasHostSmoke
{
    public static int Run()
    {
        using var run = TestRunDirectory.Create("canvas-host");
        var root = run.Root;
        run.UseAsDatabaseDirectory();
        DatabaseFactory.Initialize();
        var assetRoot = Directory.CreateDirectory(Path.Combine(root, "registered")).FullName;
        var folder = new LibraryRepository().AddFolder(assetRoot);
        var path = Path.Combine(assetRoot, "sample.png");
        var id = new LibraryRepository().UpsertImage(new ImageItem
        {
            FolderId = folder.Id, Path = path, FileName = "sample.png", Extension = ".png"
        });
        var bridge = new DesktopBridge(null!);
        JsonElement Call(string method, object args) => JsonSerializer.SerializeToElement(
            bridge.InvokeAsync(method, JsonSerializer.SerializeToElement(args)).GetAwaiter().GetResult(),
            new JsonSerializerOptions(JsonSerializerDefaults.Web));
        static void Check(bool result, string label)
        {
            if (!result) throw new InvalidOperationException(label);
            Console.WriteLine($"PASS {label}");
        }
        const string pixel = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";
        const string webp = "UklGRhwAAABXRUJQVlA4TA8AAAAvB8ABAAcQ0f/+ByKi/wEA";
        var webKey = Call("saveBookImage", new {name="journal.webp",base64=webp}).GetString()!;
        Check(webKey.EndsWith(".webp",StringComparison.Ordinal) && NotebookImages.Resolve(webKey) is { } wp &&
            File.ReadAllBytes(wp).SequenceEqual(Convert.FromBase64String(webp)), "WebP validated on save and read");
        foreach (var payload in new[]{pixel, webp[..24], webp[..16] + new string('A',webp.Length-16)})
        {
            try { NotebookImages.Save("invalid.webp",payload); throw new Exception("Invalid WebP accepted"); }
            catch (InvalidDataException) { }
        }
        File.WriteAllBytes(NotebookImages.Resolve(webKey)!,Convert.FromBase64String(pixel));
        Check(NotebookImages.Resolve(webKey) is null,"WebP spoof blocked on read");
        var bookKey = Call("saveBookImage",new { name="paste.png", base64=pixel }).GetString()!;
        var bookPath = NotebookImages.Resolve(bookKey);
        Check(bookPath != null && File.ReadAllBytes(bookPath).SequenceEqual(Convert.FromBase64String(pixel)), "Book clipboard/import bytes round-trip");
        Check(NotebookImages.Resolve("../"+bookKey) == null && NotebookImages.Resolve(bookKey+".exe") == null, "Book read guard");
        foreach (var bad in new[] {"../escape.png","x.exe","fake.jpg"})
        {
            try { NotebookImages.Save(bad,pixel); throw new Exception("Accepted "+bad); }
            catch (InvalidDataException) { }
        }
        try { NotebookImages.Save("too-big.png",new string('A',22_369_628)); throw new Exception("Oversize accepted"); }
        catch (InvalidDataException) { }
        File.WriteAllText(bookPath!, "corrupt");
        Check(NotebookImages.Resolve(bookKey) == null, "Corrupt stored image blocked at read");
        Call("saveUiSettings",new { bookshelfV1=new { version=1, books=Array.Empty<object>(), manualRemoved=true } });
        Check(Call("getUiSettings",new {}).GetProperty("bookshelfV1").GetProperty("manualRemoved").GetBoolean(), "Independent shelf persistence");

        Call("saveUiSettings",new { bookPositionsV1=new { sample=new { id="paragraph", offset=217 } } });
        Call("saveUiSettings",new { bookSoundV1=new { enabled=false,volume=33 } });
        var resumed = Call("getUiSettings",new {});
        Check(!resumed.GetProperty("bookSoundV1").GetProperty("enabled").GetBoolean() &&
              resumed.GetProperty("bookSoundV1").GetProperty("volume").GetInt32()==33, "Paper sound settings persist independently");
        Check(resumed.GetProperty("bookPositionsV1").GetProperty("sample").GetProperty("offset").GetInt32()==217 &&
              resumed.GetProperty("bookshelfV1").GetProperty("manualRemoved").GetBoolean(), "Reading position persists without changing books");

        static bool Reject(Action action)
        {
            try { action(); return false; }
            catch (ArgumentException) { return true; }
            catch (InvalidOperationException) { return true; }
        }
        foreach (var mediaType in new[] { "image", "video" })
        {
            Call("saveUiSettings", new { background = new { customPath = path, customMediaType = mediaType, blur = 18, accent = "#ffaa00" } });
            Call("saveUiSettings", new { layout = new { sidebarOpen = false } });
            Microsoft.Data.Sqlite.SqliteConnection.ClearAllPools();
            bridge = new DesktopBridge(null!);
            var settings = Call("getUiSettings", new {});
            var bg = settings.GetProperty("background");
            Check(bg.GetProperty("customPath").GetString() == path && bg.GetProperty("customMediaType").GetString() == mediaType
                && bg.GetProperty("accent").GetString() == "#ffaa00" && bg.GetProperty("blur").GetInt32() == 18
                && !settings.GetProperty("layout").GetProperty("sidebarOpen").GetBoolean(), mediaType + " settings round trip");
        }
        var albumOrder = new[] { "camera", "screenshots" };
        Call("saveUiSettings", new { phoneAlbumOrderV1 = new { ids = albumOrder }, cardFitModes = new { } });
        Call("saveUiSettings", new { layout = new { sidebarOpen = true } });
        bridge = new DesktopBridge(null!);
        var restoredOrder = Call("getUiSettings", new {}).GetProperty("phoneAlbumOrderV1").GetProperty("ids");
        Check(restoredOrder.EnumerateArray().Select(item => item.GetString()).SequenceEqual(albumOrder),
            "Phone order survives host reload and unrelated settings updates");

        var categoryAlbums = new object[]
        {
            new { id = "cat-legacy", name = "旧分类", assetIds = new[] { id }, createdAt = 1L, updatedAt = 1L },
            new { id = "cat-photo", name = "图片参考", mediaType = "image", assetIds = Array.Empty<long>(), createdAt = 2L, updatedAt = 2L },
            new { id = "cat-child", name = "角色参考", mediaType = "image", parentId = "cat-photo", assetIds = new[] { id }, createdAt = 3L, updatedAt = 3L }
        };
        Task.WaitAll(
            bridge.InvokeAsync("saveUiSettings", JsonSerializer.SerializeToElement(new { categoryAlbumsV1 = new { albums = categoryAlbums } })),
            bridge.InvokeAsync("saveUiSettings", JsonSerializer.SerializeToElement(new { mediaCategoryTreeV1 = new { collapsed = new[] { "cat-photo" } } })));
        Call("saveUiSettings", new { layout = new { sidebarOpen = false } });
        bridge = new DesktopBridge(null!);
        var restored = Call("getUiSettings", new {});
        var restoredAlbums = restored.GetProperty("categoryAlbumsV1").GetProperty("albums");
        Check(restoredAlbums.GetArrayLength() == 3
            && !restoredAlbums[0].TryGetProperty("mediaType", out _)
            && restoredAlbums[2].GetProperty("mediaType").GetString() == "image"
            && restoredAlbums[2].GetProperty("parentId").GetString() == "cat-photo"
            && restoredAlbums[2].GetProperty("assetIds")[0].GetInt64() == id
            && restored.GetProperty("mediaCategoryTreeV1").GetProperty("collapsed")[0].GetString() == "cat-photo",
            "Concurrent category album and collapsed tree patches survive host reload");

        Call("saveUiSettings", new { mediaPlayer = new { volume = 0.35, muted = true } });
        Call("saveUiSettings", new { layout = new { sidebarOpen = true } });
        bridge = new DesktopBridge(null!);
        var restoredPlayer = Call("getUiSettings", new {}).GetProperty("mediaPlayer");
        Check(Math.Abs(restoredPlayer.GetProperty("volume").GetDouble() - 0.35) < 0.001
            && restoredPlayer.GetProperty("muted").GetBoolean(),
            "Media player volume and mute survive host reload and unrelated settings updates");

        // Concurrent high-frequency SaveUiSettings coalescing stress test (20 parallel patches, zero data loss)
        {
            var burstTasks = Enumerable.Range(1, 20).Select(i => Task.Run(async () =>
            {
                using var doc = JsonDocument.Parse(JsonSerializer.Serialize(new
                {
                    mediaPlayer = new { volume = Math.Round(0.1 + i * 0.04, 3), muted = i % 2 == 0 },
                    layout = new { sidebarOpen = i % 3 == 0 },
                    motion = new { speed = 1 + (i % 2) * 0.2 }
                }));
                await bridge.InvokeAsync("saveUiSettings", doc.RootElement);
            })).ToArray();
            Task.WaitAll(burstTasks);
            using var finalDoc = JsonDocument.Parse(JsonSerializer.Serialize(new
            {
                mediaPlayer = new { volume = 0.42, muted = false },
                layout = new { sidebarOpen = true }
            }));
            bridge.InvokeAsync("saveUiSettings", finalDoc.RootElement).GetAwaiter().GetResult();
            Microsoft.Data.Sqlite.SqliteConnection.ClearAllPools();
            bridge = new DesktopBridge(null!);
            var afterBurst = Call("getUiSettings", new {});
            Check(Math.Abs(afterBurst.GetProperty("mediaPlayer").GetProperty("volume").GetDouble() - 0.42) < 0.001
                && !afterBurst.GetProperty("mediaPlayer").GetProperty("muted").GetBoolean()
                && afterBurst.GetProperty("layout").GetProperty("sidebarOpen").GetBoolean()
                && afterBurst.GetProperty("phoneAlbumOrderV1").GetProperty("ids").GetArrayLength() == 2,
                "20 concurrent SaveUiSettings patches coalesce cleanly with zero data loss across reload");
        }

        var nodes = new WorkspaceRepository();
        var registered = nodes.GetNodes().Single(n => n.LinkedFolderId == folder.Id);
        var virtualId = Call("createCollection", new { name = "Before" }).GetInt64();
        Call("renameWorkspaceNode", new { workspaceNodeId = registered.Id, name = "Registered alias" });
        Call("renameWorkspaceNode", new { workspaceNodeId = virtualId, name = "Collection alias" });
        Check(nodes.GetNodes().Any(n => n.Id == registered.Id && n.Name == "Registered alias")
            && nodes.GetNodes().Any(n => n.Id == virtualId && n.Name == "Collection alias")
            && new LibraryRepository().GetFolders().Single().Path == assetRoot, "rename preserves registered physical path");
        Check(Reject(() => Call("renameWorkspaceNode", new { workspaceNodeId = virtualId, name = "   " })), "reject empty rename");
        Call("toggleFavorite", new { path, favorite = true });
        Check(Call("getAsset", new { path }).GetProperty("favorite").GetBoolean(), "favorite true");
        Check(Reject(() => Call("toggleFavorite", new { path }))
            && Call("getAsset", new { path }).GetProperty("favorite").GetBoolean(), "missing favorite cannot clear");
        Check(Reject(() => Call("setComfyMembership", new { path })), "missing membership rejected");
        Call("setComfyMembership", new { path, included = true });
        Check(nodes.GetComfyAssetPaths().Contains(path), "Comfy membership");
        Call("trashAsset", new { path });
        Check(Call("getAsset", new { path }).GetProperty("hidden").GetBoolean()
            && Reject(() => Call("trashAsset", new { path = Path.Combine(root, "missing.png") })), "trash reports per-item missing asset");
        Call("restoreAsset", new { path });
        Check(!Call("getAsset", new { path }).GetProperty("hidden").GetBoolean(), "restore asset");
        foreach (var method in new[] { "openAssetDefault", "openAssetWith", "revealAsset" })
            Check(Reject(() => Call(method, new { workspaceNodeId = id })), method + " validates assetId");
        foreach (var method in new[] { "openRegisteredFolder", "removeLibraryFolder", "deleteWorkspaceCollection" })
            Check(Reject(() => Call(method, new { assetId = id })), method + " validates workspaceNodeId");
        var picture = Path.Combine(root, "thumb.png");
        File.WriteAllBytes(picture, Convert.FromBase64String(
            "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jTuYAAAAASUVORK5CYII="));
        var thumbnails = new WicThumbnailService();
        var jpeg = thumbnails.GetOrCreateThumbnail(picture, 128)
            ?? throw new InvalidOperationException("Failed to create synthetic thumbnail.");
        var expectedThumb = File.ReadAllBytes(jpeg);
        File.WriteAllBytes(jpeg, expectedThumb[..4]);
        using (var staleReader = MediaFileResponse.Open(jpeg, null))
        {
            Check(thumbnails.GetOrCreateThumbnail(picture, 128, verify: true) == jpeg,
                "repair truncated thumbnail while a reader holds the old file");
            using var staleBytes = new MemoryStream();
            staleReader.Body.CopyTo(staleBytes);
            Check(staleBytes.Length == 4, "existing stream keeps its original file contents");
        }
        Check(thumbnails.GetCachedThumbnail(picture, 128) == jpeg
            && File.ReadAllBytes(jpeg).SequenceEqual(expectedThumb)
            && !Directory.EnumerateFiles(Path.GetDirectoryName(jpeg)!, "*.tmp").Any(),
            "cache hit exposes a complete JPEG with no staging residue");
        var undecodable = Path.Combine(root, "undecodable.jpg");
        File.WriteAllBytes(undecodable, [0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0]);
        Check(thumbnails.GetOrCreateThumbnail(undecodable, 128) is null &&
            thumbnails.HasRecentDecodeFailure(undecodable, 128) &&
            !thumbnails.HasRecentDecodeFailure(undecodable, 256),
            "thumbnail decode failures are remembered for the requested size");
        File.WriteAllBytes(undecodable, File.ReadAllBytes(picture));
        Check(!thumbnails.HasRecentDecodeFailure(undecodable, 128) &&
            thumbnails.GetOrCreateThumbnail(undecodable, 128) is not null,
            "replacing a broken image invalidates the decode failure entry");
        var disguisedWebp = Path.Combine(root, "mobile-webp.jpg");
        File.WriteAllBytes(disguisedWebp, Convert.FromBase64String(
            "UklGRjQAAABXRUJQVlA4TCcAAAAvH8N3AAdQpyL3o/8BAUnS//9kRP8z/vOf//znP//5z3/+85//Jw4A"));
        using (var source = File.OpenRead(disguisedWebp))
        {
            Check(ImagePreviewDecoder.GetContentType(source) == "image/webp" && source.Position == 0,
                "image magic detects WebP independently of suffix without consuming the stream");
        }
        var generated = thumbnails.GetOrCreateThumbnail(disguisedWebp, 128);
        Check(generated is not null && generated != disguisedWebp && new FileInfo(generated).Length < 64 * 1024,
            "WebP bytes with a JPG suffix produce a lightweight disk thumbnail");
        using (var stream = File.OpenRead(generated!))
        {
            var decoder = System.Windows.Media.Imaging.BitmapDecoder.Create(stream,
                System.Windows.Media.Imaging.BitmapCreateOptions.None, System.Windows.Media.Imaging.BitmapCacheOption.OnLoad);
            var frame = decoder.Frames[0];
            Check(decoder is System.Windows.Media.Imaging.JpegBitmapDecoder &&
                frame.PixelWidth == 128 && Math.Abs(frame.PixelHeight - 77) <= 1,
                "mobile WebP thumbnail stores an aspect-preserving JPEG with a bounded edge");
        }
        var highQuality = thumbnails.GetOrCreateThumbnail(disguisedWebp, 640);
        Check(highQuality is not null && highQuality != generated &&
            Path.GetDirectoryName(highQuality) == MediaCacheSettings.GetWebCache().Directory &&
            thumbnails.GetCachedThumbnail(disguisedWebp, 640) == highQuality,
            "large thumbnail cache is versioned and reusable");
        Check(thumbnails.GetCachedThumbnail(disguisedWebp, 128) == generated,
            "mobile WebP thumbnail is reused from the disk cache");
        using (var cachedResponse = MediaFileResponse.Open(generated!, null, bufferThumbnail: true))
        {
            Check(cachedResponse.Body is MemoryStream && cachedResponse.Status == 200 &&
                cachedResponse.Body.Length == new FileInfo(generated!).Length,
                "thumbnail response serves a buffered body without reading disk on WebView callback");
        }
        using (var oldCache = File.OpenWrite(generated!))
            oldCache.SetLength(WicThumbnailService.MaxCachedThumbnailBytes + 1L);
        Check(thumbnails.GetCachedThumbnail(disguisedWebp, 128) is null &&
            thumbnails.GetOrCreateThumbnail(disguisedWebp, 128) == generated &&
            new FileInfo(generated!).Length < 64 * 1024,
            "an oversized legacy cache is regenerated within the response budget");
        var disguisedPng = Path.Combine(root, "mobile-png.jpg");
        File.Copy(picture, disguisedPng);
        Check(thumbnails.GetOrCreateThumbnail(disguisedPng, 128) is not null,
            "PNG bytes with a JPG suffix produce a disk thumbnail");

        // Large lossless WebP (VP8L, 800x600) disguised with a .jpg suffix:
        // SKCodec.GetPixels rejects arbitrary scaled sizes on VP8L, so decoder must use native scale + Resize.
        var largeLosslessWebp = Path.Combine(root, "mobile-vp8l-large.jpg");
        using (var skBmp = new SkiaSharp.SKBitmap(800, 600, SkiaSharp.SKColorType.Bgra8888, SkiaSharp.SKAlphaType.Premul))
        {
            using (var canvas = new SkiaSharp.SKCanvas(skBmp))
            {
                canvas.Clear(new SkiaSharp.SKColor(220, 180, 130));
                using var paint = new SkiaSharp.SKPaint { Color = new SkiaSharp.SKColor(64, 96, 140), IsAntialias = true };
                canvas.DrawRect(100, 80, 560, 420, paint);
            }
            using var img = SkiaSharp.SKImage.FromBitmap(skBmp);
            using var encoded = img.Encode(SkiaSharp.SKEncodedImageFormat.Webp, 100);
            File.WriteAllBytes(largeLosslessWebp, encoded.ToArray());
        }
        using (var source = File.OpenRead(largeLosslessWebp))
        {
            Check(ImagePreviewDecoder.GetContentType(source) == "image/webp" &&
                ImagePreviewDecoder.TryGetDimensions(source, out var w, out var h) && w == 800 && h == 600,
                "disguised large lossless WebP reports true dimensions 800x600 via Skia fallback");
        }
        var vp8lThumb = thumbnails.GetOrCreateThumbnail(largeLosslessWebp, 128);
        Check(vp8lThumb is not null && vp8lThumb != largeLosslessWebp && new FileInfo(vp8lThumb).Length < 64 * 1024,
            "large lossless WebP with .jpg suffix generates a lightweight disk JPEG thumbnail");
        using (var stream = File.OpenRead(vp8lThumb!))
        {
            var dec = System.Windows.Media.Imaging.BitmapDecoder.Create(stream,
                System.Windows.Media.Imaging.BitmapCreateOptions.None, System.Windows.Media.Imaging.BitmapCacheOption.OnLoad);
            var f = dec.Frames[0];
            Check(dec is System.Windows.Media.Imaging.JpegBitmapDecoder && f.PixelWidth == 128 && f.PixelHeight == 96,
                "large lossless WebP thumbnail preserves 4:3 ratio at 128x96");
        }

        // Truncated-tail JPEG (common on mobile transfers): WIC may reject, Skia fallback tolerates IncompleteInput.
        var truncatedJpg = Path.Combine(root, "mobile-truncated.jpg");
        using (var skBmp = new SkiaSharp.SKBitmap(640, 480, SkiaSharp.SKColorType.Bgra8888, SkiaSharp.SKAlphaType.Opaque))
        {
            using (var canvas = new SkiaSharp.SKCanvas(skBmp))
                canvas.Clear(new SkiaSharp.SKColor(145, 110, 85));
            using var img = SkiaSharp.SKImage.FromBitmap(skBmp);
            using var encoded = img.Encode(SkiaSharp.SKEncodedImageFormat.Jpeg, 90);
            var rawJpeg = encoded.ToArray();
            File.WriteAllBytes(truncatedJpg, rawJpeg[..Math.Max(64, rawJpeg.Length - 24)]);
        }
        var truncatedThumb = thumbnails.GetOrCreateThumbnail(truncatedJpg, 128);
        Check(truncatedThumb is not null && new FileInfo(truncatedThumb).Length is > 100 and < 64 * 1024,
            "truncated-tail mobile JPEG still produces a valid lightweight disk thumbnail via Skia fallback");

        // Strong immutable cache headers, ETag matching & buffered hot-cache responses
        var etag = MediaFileResponse.BuildETag(4096, 123456789L);
        var thumbHeaders = MediaFileResponse.BuildCacheHeaders("image/jpeg", immutable: true, etag, "Access-Control-Allow-Origin: *", "Content-Length: 4096");
        Check(thumbHeaders.Contains("Cache-Control: public, max-age=31536000, immutable") &&
            thumbHeaders.Contains($"ETag: {etag}") &&
            MediaFileResponse.MatchesETag(etag, etag) &&
            MediaFileResponse.MatchesETag($"W/{etag}", etag) &&
            !MediaFileResponse.MatchesETag("\"other\"", etag),
            "immutable thumbnail response headers include strong Cache-Control and matching ETag");
        using (var hotWhole = MediaFileResponse.FromBufferedBytes([1, 2, 3, 4, 5, 6], null, "image/jpeg"))
        using (var hotRange = MediaFileResponse.FromBufferedBytes([1, 2, 3, 4, 5, 6], "bytes=2-4", "image/jpeg"))
        {
            using var ms = new MemoryStream();
            hotRange.Body.CopyTo(ms);
            Check(hotWhole.Status == 200 && hotRange.Status == 206 && ms.ToArray().SequenceEqual(new byte[] { 3, 4, 5 }),
                "in-memory hot thumbnail responses serve 200 and 206 slices without disk IO");
        }
        var file = Path.Combine(root, "range.bin");
        var data = Enumerable.Range(0, 100).Select(n => (byte)n).ToArray();
        File.WriteAllBytes(file, data);
        foreach (var (range, status, offset, length) in new (string?, int, int, int)[]
        {
            (null, 200, 0, 100), ("bytes=10-19", 206, 10, 10), ("bytes=90-", 206, 90, 10),
            ("bytes=-5", 206, 95, 5), ("bytes=95-999", 206, 95, 5), ("bytes=100-", 416, 0, 0),
            ("bytes=20-10", 416, 0, 0), ("bytes=0-1,3-4", 416, 0, 0)
        })
        {
            using var response = MediaFileResponse.Open(file, range);
            using var output = new MemoryStream();
            response.Body.CopyTo(output);
            Check(response.Status == status && output.ToArray().SequenceEqual(data.Skip(offset).Take(length))
                && response.Headers.Contains("Accept-Ranges: bytes")
                && response.Headers.Contains($"Content-Length: {length}")
                && (status != 206 || response.Headers.Contains($"Content-Range: bytes {offset}-{offset + length - 1}/100"))
                && (status != 416 || response.Headers.Contains("Content-Range: bytes */100")),
                range ?? "whole-file response");
        }

        // Large synthetic video (12 MiB) streaming range cap & concurrent cancellation handle safety
        var bigVideo = Path.Combine(root, "synthetic-4k-12mb.mp4");
        const int bigVideoSize = 12 * 1024 * 1024;
        {
            var chunk = new byte[64 * 1024];
            for (var i = 0; i < chunk.Length; i++) chunk[i] = (byte)((i * 31 + 7) & 0xff);
            using var writer = new FileStream(bigVideo, FileMode.Create, FileAccess.Write, FileShare.None);
            for (var written = 0; written < bigVideoSize; written += chunk.Length)
                writer.Write(chunk, 0, chunk.Length);
        }
        using (var openRange = MediaFileResponse.Open(bigVideo, "bytes=0-", maxChunkBytes: MediaFileResponse.DefaultMaxRangeChunkBytes))
        {
            Check(openRange.Status == 206
                && openRange.Body is not MemoryStream
                && openRange.ContentLength <= MediaFileResponse.DefaultMaxRangeChunkBytes
                && openRange.ContentLength == MediaFileResponse.DefaultOpenRangeMaxChunkBytes
                && openRange.Headers.Contains($"Content-Range: bytes 0-{MediaFileResponse.DefaultOpenRangeMaxChunkBytes - 1}/{bigVideoSize}"),
                "open-ended video Range: bytes=0- caps 206 chunk at <= 2 MiB using streaming FileStream");
            var probe = new byte[4096];
            var n = openRange.Body.Read(probe, 0, probe.Length);
            Check(n == probe.Length && probe[0] == 7 && probe[1] == 38, "streamed video chunk returns accurate file bytes");
        }
        using (var largeExplicitRange = MediaFileResponse.Open(bigVideo, "bytes=0-10485759", maxChunkBytes: MediaFileResponse.DefaultMaxRangeChunkBytes))
        {
            Check(largeExplicitRange.Status == 206
                && largeExplicitRange.Body is not MemoryStream
                && largeExplicitRange.ContentLength == MediaFileResponse.DefaultMaxRangeChunkBytes
                && largeExplicitRange.Headers.Contains($"Content-Range: bytes 0-{MediaFileResponse.DefaultMaxRangeChunkBytes - 1}/{bigVideoSize}"),
                "explicit oversized video Range is capped at <= 4 MiB");
        }
        using (var tailMoovRange = MediaFileResponse.Open(bigVideo, $"bytes={bigVideoSize - 65536}-", maxChunkBytes: MediaFileResponse.DefaultMaxRangeChunkBytes))
        {
            Check(tailMoovRange.Status == 206
                && tailMoovRange.Body is not MemoryStream
                && tailMoovRange.ContentLength == 65536
                && tailMoovRange.Headers.Contains($"Content-Range: bytes {bigVideoSize - 65536}-{bigVideoSize - 1}/{bigVideoSize}"),
                "tail moov open Range returns exact 206 tail slice");
        }
        {
            var hoverArgs = VideoCompatibility.HoverPreviewFfmpegArgs;
            var gIdx = Array.IndexOf(hoverArgs, "-g");
            var minIdx = Array.IndexOf(hoverArgs, "-keyint_min");
            var scIdx = Array.IndexOf(hoverArgs, "-sc_threshold");
            Check(gIdx >= 0 && gIdx + 1 < hoverArgs.Length && hoverArgs[gIdx + 1] == "24"
                && minIdx >= 0 && minIdx + 1 < hoverArgs.Length && hoverArgs[minIdx + 1] == "24"
                && scIdx >= 0 && scIdx + 1 < hoverArgs.Length && hoverArgs[scIdx + 1] == "0"
                && hoverArgs.Contains("-an") && hoverArgs.Contains("+faststart"),
                "HoverPreviewFfmpegArgs enforces dense 1s keyframes (-g 24 -keyint_min 24 -sc_threshold 0), audio-less faststart");
            var webCache = MediaCacheSettings.GetWebCache();
            var bigVideoInfo = new FileInfo(bigVideo);
            var fullCacheFile = MediaCacheSettings.GetVideoPreviewFile(webCache, bigVideoInfo);
            var hoverCacheFile = MediaCacheSettings.GetVideoHoverPreviewFile(webCache, bigVideoInfo);
            Check(!string.Equals(fullCacheFile, hoverCacheFile, StringComparison.OrdinalIgnoreCase)
                && Path.GetFileNameWithoutExtension(hoverCacheFile).Length == 40,
                "dense-keyframe hover preview cache key is isolated from full 1080p playback cache");
            using var canceledHover = new CancellationTokenSource();
            canceledHover.Cancel();
            var sw = System.Diagnostics.Stopwatch.StartNew();
            var hoverTask = VideoCompatibility.GetHoverPreviewAsync(bigVideo, canceledHover.Token);
            var result = hoverTask.GetAwaiter().GetResult();
            sw.Stop();
            Check(result is null && sw.ElapsedMilliseconds < 1000,
                "GetHoverPreviewAsync honors cancellation immediately without blocking caller thread");
        }
        {
            var tasks = Enumerable.Range(0, 12).Select(idx => Task.Run(() =>
            {
                using var cts = new CancellationTokenSource();
                var start = (long)idx * 512 * 1024;
                using var resp = MediaFileResponse.Open(bigVideo, $"bytes={start}-",
                    maxChunkBytes: MediaFileResponse.DefaultMaxRangeChunkBytes, cancellation: cts.Token);
                Check(resp.Status == 206 && resp.ContentLength <= MediaFileResponse.DefaultMaxRangeChunkBytes,
                    "concurrent video stream stays bounded");
                var buf = new byte[32 * 1024];
                var totalRead = 0;
                while (true)
                {
                    var got = resp.Body.Read(buf, 0, buf.Length);
                    if (got <= 0) break;
                    totalRead += got;
                    if ((idx % 2 == 0) && totalRead >= 64 * 1024)
                    {
                        cts.Cancel();
                        // Subsequent read after cancel must terminate cleanly without throwing or leaking handles
                        var afterCancel = resp.Body.Read(buf, 0, buf.Length);
                        Check(afterCancel == 0, "cancelled video stream stops immediately");
                        break;
                    }
                }
            })).ToArray();
            Task.WaitAll(tasks);
            // Deleting the file on Windows immediately proves ZERO leaked FileStream handles
            File.Delete(bigVideo);
            Check(!File.Exists(bigVideo), "12 concurrent video streams with mid-stream cancellations leave zero leaked file handles");
        }
        var library = new LibraryRepository();
        var liveRoot = Path.Combine(root, "still-there");
        var deletedRoot = Path.Combine(root, "gone");
        var subRoot = Path.Combine(liveRoot, "gone-subfolder");
        Directory.CreateDirectory(subRoot);
        Directory.CreateDirectory(deletedRoot);
        var liveFolder = library.AddFolder(liveRoot);
        var deletedFolder = library.AddFolder(deletedRoot);
        string Index(string directory, string name, long folderId)
        {
            var filePath = Path.Combine(directory, name);
            File.WriteAllText(filePath, "synthetic fixture");
            library.UpsertImage(new ImageItem { Path = filePath, FileName = name, Extension = ".png", FolderId = folderId });
            return filePath;
        }
        var kept = Index(liveRoot, "kept.png", liveFolder.Id);
        var watched = Index(liveRoot, "watched.png", liveFolder.Id);
        _ = Index(subRoot, "gone.png", liveFolder.Id);
        _ = Index(deletedRoot, "gone.png", deletedFolder.Id);
        using (var noticed = new ManualResetEventSlim())
        {
            var flags = System.Reflection.BindingFlags.Instance | System.Reflection.BindingFlags.NonPublic;
            typeof(DesktopBridge).GetMethod("StartLibraryWatcher", flags)!.Invoke(bridge, [(Action)(() => noticed.Set())]);
            try
            {
                Call("getSnapshot", new {});
                File.Move(watched, watched + ".renamed");
                Check(noticed.Wait(TimeSpan.FromSeconds(8)), "external rename triggers index refresh notification");
                Check(!library.GetImagesByFolder(liveFolder.Id).Any(image => image.Path == watched),
                    "watcher removes only the missing old path");
            }
            finally { typeof(DesktopBridge).GetMethod("StopLibraryWatcher", flags)!.Invoke(bridge, null); }
        }
        File.Delete(Path.Combine(subRoot, "gone.png"));
        Directory.Delete(subRoot);
        File.Delete(Path.Combine(deletedRoot, "gone.png"));
        Directory.Delete(deletedRoot);
        var refreshed = Call("refreshSnapshot", new {});
        var remaining = refreshed.GetProperty("assets").EnumerateArray().Select(asset => asset.GetProperty("path").GetString()).ToArray();
        var folderNodes = refreshed.GetProperty("folders").EnumerateArray().ToArray();
        Check(!folderNodes.Any(node => node.GetProperty("rootPath").GetString() == deletedRoot)
            && !library.GetFolders().Any(entry => entry.Id == deletedFolder.Id), "refresh removes missing registered folder");
        Check(!refreshed.GetProperty("subfolders").EnumerateArray().Any(node => node.GetProperty("path").GetString() == subRoot)
            && folderNodes.Single(node => node.GetProperty("rootPath").GetString() == liveRoot).GetProperty("count").GetInt32() == 1
            && remaining.SequenceEqual([kept]) && File.Exists(kept) && File.Exists(watched + ".renamed"),
            "refresh updates surviving parent count and keeps existing files intact");

        var deletions = new[] { Path.Combine(assetRoot, "permanent-a.png"), Path.Combine(assetRoot, "permanent-b.png") };
        foreach (var deletion in deletions)
        {
            File.Copy(picture, deletion);
            var info = new FileInfo(deletion);
            var deletionId = new LibraryRepository().UpsertImage(new ImageItem
            {
                FolderId = folder.Id, Path = deletion, FileName = info.Name, Extension = ".png",
                ModifiedAt = info.LastWriteTimeUtc.Ticks, SizeBytes = info.Length
            });
            var legacy = thumbnails.GetOrCreateThumbnail(deletion, 420)!;
            var web = thumbnails.GetOrCreateThumbnail(deletion, 640)!;
            Check(File.Exists(legacy) && File.Exists(web), "seed old and mapped thumbnail paths");
            Call("deleteAssetFile", new { assetId = deletionId, permanent = true });
            Check(!File.Exists(deletion) && new LibraryRepository().GetImageById(deletionId) is null &&
                !File.Exists(legacy) && !File.Exists(web), "permanent deletion removes file, index, and both cached renditions");
        }

        // Phase 2 Baton 2-A: videoPlayback whitelist coalescing, lossless screenshot indexing, and FFmpeg A->B GIF export to bqb
        {
            var videoPath = Path.Combine(assetRoot, "Anime.S01E01.mp4");
            var ffmpeg = VideoCompatibility.ResolveFfmpeg()
                ?? throw new InvalidOperationException("FFmpeg must be available to verify GIF export smoke.");
            using (var gen = System.Diagnostics.Process.Start(new System.Diagnostics.ProcessStartInfo(ffmpeg)
            {
                UseShellExecute = false,
                CreateNoWindow = true,
                ArgumentList =
                {
                    "-nostdin", "-loglevel", "error", "-y",
                    "-f", "lavfi", "-i", "testsrc=duration=3:size=320x180:rate=20",
                    "-c:v", "libx264", "-pix_fmt", "yuv420p", "-movflags", "+faststart",
                    videoPath
                }
            }))
            {
                gen!.WaitForExit(20_000);
                Check(gen.ExitCode == 0 && File.Exists(videoPath), "generate synthetic MP4 for Baton 2-A smoke");
            }

            var vInfo = new FileInfo(videoPath);
            var videoId = new LibraryRepository().UpsertImage(new ImageItem
            {
                FolderId = folder.Id,
                Path = videoPath,
                FileName = vInfo.Name,
                Extension = ".mp4",
                SizeBytes = vInfo.Length,
                ModifiedAt = vInfo.LastWriteTimeUtc.Ticks,
                Width = 320,
                Height = 180
            });

            // 1) videoPlayback & cardDisplay settings whitelist & concurrent coalescing round-trip
            var key = videoPath.ToLowerInvariant();
            var customGifDir = Path.Combine(root, "custom-gif-out");
            Task.WaitAll(
                bridge.InvokeAsync("saveUiSettings", JsonSerializer.SerializeToElement(new
                {
                    videoPlayback = new
                    {
                        playbackRate = 1.5,
                        autoPlayNext = true,
                        gifExportDir = customGifDir,
                        progressByKey = new Dictionary<string, object>
                        {
                            [key] = new { positionSec = 42.5, durationSec = 180.0, updatedAt = 1700000100000L }
                        }
                    }
                })),
                bridge.InvokeAsync("saveUiSettings", JsonSerializer.SerializeToElement(new
                {
                    viewerPreferences = new { target = "embedded" },
                    cardDisplay = new
                    {
                        hoverInfoImage = true,
                        hoverInfoVideo = false,
                        hoverInfoAudio = true,
                        showMediaBadges = false
                    }
                })),
                bridge.InvokeAsync("saveUiSettings", JsonSerializer.SerializeToElement(new
                {
                    layout = new { sidebarOpen = true }
                })));
            Microsoft.Data.Sqlite.SqliteConnection.ClearAllPools();
            bridge = new DesktopBridge(null!);
            var restoredAll = Call("getUiSettings", new { });
            Check(restoredAll.GetProperty("viewerPreferences").GetProperty("target").GetString() == "embedded",
                "Viewer preference survives batched save and host reload");
            var restoredVideoSettings = restoredAll.GetProperty("videoPlayback");
            var restoredCardDisplay = restoredAll.GetProperty("cardDisplay");
            Check(Math.Abs(restoredVideoSettings.GetProperty("playbackRate").GetDouble() - 1.5) < 0.001
                && restoredVideoSettings.GetProperty("autoPlayNext").GetBoolean()
                && Math.Abs(restoredVideoSettings.GetProperty("progressByKey").GetProperty(key).GetProperty("positionSec").GetDouble() - 42.5) < 0.01
                && restoredCardDisplay.GetProperty("hoverInfoImage").GetBoolean()
                && !restoredCardDisplay.GetProperty("hoverInfoVideo").GetBoolean()
                && !restoredCardDisplay.GetProperty("showMediaBadges").GetBoolean(),
                "videoPlayback and cardDisplay settings survive host reload");

            // 2) Default export directories strictly resolve under IR DataDirectory\Exports (never user source folder)
            var exportDefaults = Call("getExportDefaults", new { });
            var expectedShotDir = Path.Combine(DatabaseFactory.DataDirectory, "Exports", "Screenshots");
            var expectedGifDir = Path.Combine(DatabaseFactory.DataDirectory, "Exports", "GIF");
            Check(string.Equals(exportDefaults.GetProperty("screenshotDir").GetString(), expectedShotDir, StringComparison.OrdinalIgnoreCase)
                && string.Equals(exportDefaults.GetProperty("gifDir").GetString(), expectedGifDir, StringComparison.OrdinalIgnoreCase),
                "default export directories resolve inside IR DataDirectory\\Exports");

            // 3) Lossless PNG screenshot capture saves into IR Exports\Screenshots, avoids collision, auto-indexes, never pollutes user folder
            var pngDataUrl = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jTuYAAAAASUVORK5CYII=";
            var shot1 = Call("captureVideoScreenshot", new { assetId = videoId, dataUrl = pngDataUrl, timeSec = 1.25 });
            var shot2 = Call("captureVideoScreenshot", new { assetId = videoId, dataUrl = pngDataUrl, timeSec = 1.25 });
            var shot1Path = shot1.GetProperty("path").GetString()!;
            var shot2Path = shot2.GetProperty("path").GetString()!;
            Check(File.Exists(shot1Path) && File.Exists(shot2Path) && !string.Equals(shot1Path, shot2Path, StringComparison.OrdinalIgnoreCase)
                && string.Equals(Path.GetDirectoryName(shot1Path), expectedShotDir, StringComparison.OrdinalIgnoreCase)
                && !Directory.Exists(Path.Combine(assetRoot, "IR Screenshots"))
                && new LibraryRepository().GetImageById(shot1.GetProperty("assetId").GetInt64()) is not null
                && new LibraryRepository().GetImageById(shot2.GetProperty("assetId").GetInt64()) is not null,
                "captureVideoScreenshot writes unique lossless PNGs to IR Exports\\Screenshots without polluting user folder");
            Check(Reject(() => Call("captureVideoScreenshot", new { assetId = videoId, dataUrl = "data:image/png;base64,AAAA", timeSec = 1.0 })),
                "captureVideoScreenshot rejects non-PNG payload");

            // 4) Real FFmpeg two-pass palette GIF export to IR Exports\GIF + custom directory + GIF89a header + auto-indexing + >15s rejection
            Check(Reject(() => Call("exportVideoGif", new { exportId = "too-long", assetId = videoId, startSec = 0.0, endSec = 20.0 })),
                "exportVideoGif rejects intervals longer than 15 seconds");
            var gifRes = Call("exportVideoGif", new
            {
                exportId = "smoke-gif-1",
                assetId = videoId,
                startSec = 0.2,
                endSec = 2.0,
                maxWidth = 480,
                fps = 15
            });
            var gifPath = gifRes.GetProperty("path").GetString()!;
            var gifHeader = File.ReadAllBytes(gifPath)[..6];
            Check(File.Exists(gifPath)
                && string.Equals(Path.GetDirectoryName(gifPath), expectedGifDir, StringComparison.OrdinalIgnoreCase)
                && !Directory.Exists(Path.Combine(assetRoot, "bqb"))
                && gifHeader.SequenceEqual("GIF89a"u8.ToArray())
                && new LibraryRepository().GetImageById(gifRes.GetProperty("assetId").GetInt64()) is not null,
                "exportVideoGif produces valid GIF89a in IR Exports\\GIF without polluting user folder and auto-indexes it");

            var customGifRes = Call("exportVideoGif", new
            {
                exportId = "smoke-gif-custom",
                assetId = videoId,
                startSec = 0.2,
                endSec = 1.2,
                outputDir = customGifDir,
                maxWidth = 480,
                fps = 15
            });
            var customGifPath = customGifRes.GetProperty("path").GetString()!;
            Check(File.Exists(customGifPath)
                && string.Equals(Path.GetDirectoryName(customGifPath), customGifDir, StringComparison.OrdinalIgnoreCase)
                && File.ReadAllBytes(customGifPath)[..6].SequenceEqual("GIF89a"u8.ToArray())
                && new LibraryRepository().GetImageById(customGifRes.GetProperty("assetId").GetInt64()) is not null,
                "exportVideoGif honors custom outputDir and auto-indexes output");
        }

        // Baton 2-B: Audio metadata reader (ID3v2.3), multi-encoding .lrc (UTF-8 bilingual + GB18030), and mediaPlayer.playMode persistence
        {
            System.Text.Encoding.RegisterProvider(System.Text.CodePagesEncodingProvider.Instance);
            var musicDir = Directory.CreateDirectory(Path.Combine(assetRoot, "music")).FullName;
            var mp3Path = Path.Combine(musicDir, "track-id3.mp3");
            var mp3Bytes = BuildSyntheticId3v23Mp3("星屑の夜", "坂本龍一", "1996 Edition", 215_000);
            File.WriteAllBytes(mp3Path, mp3Bytes);

            var utf8LrcPath = Path.Combine(musicDir, "track-id3.lrc");
            File.WriteAllText(utf8LrcPath, "[00:01.00]Night falls softly\n[00:01.00]夜色轻柔降临\n[00:05.00]Echo in the vinyl\n", new System.Text.UTF8Encoding(encoderShouldEmitUTF8Identifier: true));

            var gbkMp3Path = Path.Combine(musicDir, "track-gbk.mp3");
            File.WriteAllBytes(gbkMp3Path, BuildSyntheticId3v23Mp3("月光奏鸣", "测试歌手", "东方选集", 180_000));
            var gbkLrcPath = Path.Combine(musicDir, "track-gbk.lrc");
            var gb18030 = System.Text.Encoding.GetEncoding(54936);
            File.WriteAllBytes(gbkLrcPath, gb18030.GetBytes("[00:02.00]明月几时有\r\n[00:06.00]把酒问青天\r\n"));

            var audioId1 = new LibraryRepository().UpsertImage(new ImageItem
            {
                FolderId = folder.Id, Path = mp3Path, FileName = "track-id3.mp3", Extension = ".mp3", SizeBytes = mp3Bytes.Length
            });
            var audioId2 = new LibraryRepository().UpsertImage(new ImageItem
            {
                FolderId = folder.Id, Path = gbkMp3Path, FileName = "track-gbk.mp3", Extension = ".mp3", SizeBytes = new FileInfo(gbkMp3Path).Length
            });

            var metaBatch = Call("getAudioMetadataBatch", new { assetIds = new[] { audioId1, audioId2 } });
            var m1 = metaBatch.GetProperty(audioId1.ToString());
            var m2 = metaBatch.GetProperty(audioId2.ToString());
            Check(m1.GetProperty("title").GetString() == "星屑の夜"
                && m1.GetProperty("artist").GetString() == "坂本龍一"
                && m1.GetProperty("album").GetString() == "1996 Edition"
                && Math.Abs(m1.GetProperty("durationSec").GetDouble() - 215.0) < 0.1
                && m2.GetProperty("title").GetString() == "月光奏鸣"
                && m2.GetProperty("album").GetString() == "东方选集",
                "getAudioMetadataBatch parses real ID3v2.3 UTF-16/UTF-8 title, artist, album, and duration");

            var assetDetail = Call("getAsset", new { path = mp3Path });
            Check(assetDetail.GetProperty("audioTitle").GetString() == "星屑の夜"
                && assetDetail.GetProperty("artist").GetString() == "坂本龍一"
                && assetDetail.GetProperty("album").GetString() == "1996 Edition",
                "getAsset includes parsed audio metadata fields");

            var utf8Lrc = Call("getAudioLyrics", new { assetId = audioId1 });
            Check(utf8Lrc.GetProperty("text").GetString()!.Contains("夜色轻柔降临")
                && utf8Lrc.GetProperty("source").GetString() == "sidecar",
                "getAudioLyrics reads UTF-8 BOM bilingual sidecar .lrc cleanly");

            var gbkLrc = Call("getAudioLyrics", new { assetId = audioId2 });
            Check(gbkLrc.GetProperty("text").GetString()!.Contains("明月几时有")
                && gbkLrc.GetProperty("text").GetString()!.Contains("把酒问青天"),
                "getAudioLyrics decodes GB18030 sidecar .lrc without mojibake");

            // Concurrent mediaPlayer.playMode save + restart persistence
            var modeTasks = new[]
            {
                bridge.InvokeAsync("saveUiSettings", JsonSerializer.SerializeToElement(new { mediaPlayer = new { volume = 0.64, muted = false, playMode = "shuffle" } })),
                bridge.InvokeAsync("saveUiSettings", JsonSerializer.SerializeToElement(new { layout = new { sidebarOpen = true } }))
            };
            Task.WhenAll(modeTasks).GetAwaiter().GetResult();
            Microsoft.Data.Sqlite.SqliteConnection.ClearAllPools();
            bridge = new DesktopBridge(null!);
            var persistedModeSettings = Call("getUiSettings", new { });
            var mp = persistedModeSettings.GetProperty("mediaPlayer");
            Check(Math.Abs(mp.GetProperty("volume").GetDouble() - 0.64) < 0.001
                && mp.GetProperty("playMode").GetString() == "shuffle",
                "mediaPlayer.playMode persists across restart with concurrent ui settings save");
        }

        // Baton 3: Notebook + Alarm persistence (unreadAlert across restart), resolveAlarmSound safety, syncNotebookAlarms
        {
            var alarmAudioPath = Path.Combine(assetRoot, "gentle-bell.mp3");
            File.WriteAllBytes(alarmAudioPath, BuildSyntheticId3v23Mp3("Bell", "IR", "Alarms", 5_000));
            var badExePath = Path.Combine(assetRoot, "not-audio.exe");
            File.WriteAllBytes(badExePath, [0x4D, 0x5A, 0x00, 0x00]);

            var validAudio = Call("resolveAlarmSound", new { path = alarmAudioPath });
            var invalidExt = Call("resolveAlarmSound", new { path = badExePath });
            var missingAudio = Call("resolveAlarmSound", new { path = Path.Combine(assetRoot, "ghost.wav") });
            Check(validAudio.GetProperty("valid").GetBoolean()
                && validAudio.GetProperty("url").GetString()!.Contains("ir-media.local/asset", StringComparison.OrdinalIgnoreCase)
                && !invalidExt.GetProperty("valid").GetBoolean()
                && !missingAudio.GetProperty("valid").GetBoolean(),
                "resolveAlarmSound allows valid local audio and safely rejects invalid extensions or missing files");

            var futureTrigger = DateTimeOffset.UtcNow.AddMinutes(30).ToUnixTimeMilliseconds();
            var syncRes = Call("syncNotebookAlarms", new
            {
                alarms = new[]
                {
                    new { alarmKey = "n-1::note::1", noteId = "n-1", categoryId = "cat-work", title = "备忘", detail = "核对交付包", triggerAt = futureTrigger }
                }
            });
            Check(syncRes.GetProperty("count").GetInt32() == 1, "syncNotebookAlarms accepts scheduled items");

            var notebookPayload = new
            {
                version = 1,
                categories = new[] { new { id = "cat-work", name = "工作手账", createdAt = 1000L, updatedAt = 1000L } },
                notes = new[]
                {
                    new
                    {
                        id = "n-1",
                        categoryId = "cat-work",
                        title = "阶段2验收清单",
                        content = "核对双语歌词与红点状态机",
                        todos = new[] { new { id = "t-1", text = "打包验收", done = false, createdAt = 1000L } },
                        images = Array.Empty<object>(),
                        unreadAlert = true,
                        autoSortTodos = true,
                        createdAt = 1000L,
                        updatedAt = 2000L
                    }
                },
                alarmSound = new { mode = "custom", customPath = alarmAudioPath, customName = "gentle-bell.mp3" }
            };

            var nbTasks = new[]
            {
                bridge.InvokeAsync("saveUiSettings", JsonSerializer.SerializeToElement(new { notebookV1 = notebookPayload })),
                bridge.InvokeAsync("saveUiSettings", JsonSerializer.SerializeToElement(new { layout = new { sidebarOpen = true } }))
            };
            Task.WhenAll(nbTasks).GetAwaiter().GetResult();
            Microsoft.Data.Sqlite.SqliteConnection.ClearAllPools();
            bridge = new DesktopBridge(null!);
            var reloaded = Call("getUiSettings", new { });
            var nb = reloaded.GetProperty("notebookV1");
            var savedNote = nb.GetProperty("notes")[0];
            Check(nb.GetProperty("categories")[0].GetProperty("name").GetString() == "工作手账"
                && savedNote.GetProperty("title").GetString() == "阶段2验收清单"
                && savedNote.GetProperty("unreadAlert").GetBoolean()
                && nb.GetProperty("alarmSound").GetProperty("customName").GetString() == "gentle-bell.mp3",
                "notebookV1 (including unreadAlert red dot and custom alarm sound) survives concurrent save and host restart");

            // External local notebook reference images: persist allowlist across restart & reject traversal/non-image/unregistered
            var externalDir = Directory.CreateDirectory(Path.Combine(root, "unimported-external")).FullName;
            var allowedExtPng = Path.Combine(externalDir, "desktop-ref.png");
            File.WriteAllBytes(allowedExtPng, Convert.FromBase64String(
                "iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAADklEQVR4nGP4z8DwHwwABQAB/3K3bAAAAABJRU5ErkJggg=="));
            var unregisteredExtPng = Path.Combine(externalDir, "not-registered.png");
            File.WriteAllBytes(unregisteredExtPng, File.ReadAllBytes(allowedExtPng));
            var badExtExe = Path.Combine(externalDir, "fake-ref.exe");
            File.WriteAllBytes(badExtExe, [0x4D, 0x5A, 0x90, 0x00]);
            var traversalPath = Path.Combine(externalDir, "..", "unimported-external", "desktop-ref.png");

            var notebookWithExtImg = new
            {
                version = 1,
                categories = new[] { new { id = "cat-work", name = "工作手账", createdAt = 1000L, updatedAt = 1000L } },
                notes = new[]
                {
                    new
                    {
                        id = "n-1",
                        categoryId = "cat-work",
                        title = "外部参考图验收",
                        content = "验证未导入主图库的本地图片跨重启放行",
                        todos = Array.Empty<object>(),
                        images = new object[]
                        {
                            new { external = true, path = allowedExtPng, name = "desktop-ref.png" }
                        },
                        unreadAlert = false,
                        autoSortTodos = false,
                        order = 0,
                        createdAt = 1000L,
                        updatedAt = 3000L
                    }
                },
                alarmSound = new { mode = "default" }
            };
            Call("saveUiSettings", new { notebookV1 = notebookWithExtImg });
            Microsoft.Data.Sqlite.SqliteConnection.ClearAllPools();
            bridge = new DesktopBridge(null!);

            var resolvedAllowed = Call("resolveNotebookRefImage", new { path = allowedExtPng });
            var resolvedTraversal = Call("resolveNotebookRefImage", new { path = traversalPath });
            var resolvedBadExe = Call("resolveNotebookRefImage", new { path = badExtExe });
            var resolvedUnregistered = Call("resolveNotebookRefImage", new { path = unregisteredExtPng });

            Check(resolvedAllowed.GetProperty("valid").GetBoolean()
                && resolvedAllowed.GetProperty("url").GetString()!.Contains("nbref=1", StringComparison.OrdinalIgnoreCase)
                && resolvedAllowed.GetProperty("thumbUrl").GetString()!.Contains("nbref=1", StringComparison.OrdinalIgnoreCase)
                && !resolvedTraversal.GetProperty("valid").GetBoolean()
                && !resolvedBadExe.GetProperty("valid").GetBoolean()
                && !resolvedUnregistered.GetProperty("valid").GetBoolean(),
                "resolveNotebookRefImage allows persisted external image across restart and strictly rejects traversal, non-image, and unregistered paths");
        }
        LyricsFetchSmoke.Verify(root);

        // Stream a real >=72 MB uncompressed 24-bit BMP through MediaFileResponse with zero ReadAllBytes / zero truncation
        {
            const int hugeW = 5200;
            const int hugeH = 5000;
            var hugePath = Path.Combine(root, "huge-74mb-original.bmp");
            try
            {
                WriteSyntheticUncompressedBmp(hugePath, hugeW, hugeH);
                var expectedBytes = new FileInfo(hugePath).Length;
                Check(expectedBytes >= 72L * 1024 * 1024, $"huge original fixture is >= 72 MB ({expectedBytes} bytes)");
                using var response = MediaFileResponse.Open(hugePath, null, detectImageType: true, bufferThumbnail: false, maxChunkBytes: 0);
                Check(response.Status == 200
                    && response.ContentLength == expectedBytes
                    && string.Equals(response.DetectedContentType, "image/bmp", StringComparison.Ordinal),
                    $"MediaFileResponse streams full {expectedBytes}-byte original BMP with HTTP 200 and detected image/bmp");
                var buffer = new byte[256 * 1024];
                long streamed = 0;
                int read;
                while ((read = response.Body.Read(buffer, 0, buffer.Length)) > 0)
                    streamed += read;
                Check(streamed == expectedBytes, $"streamed byte count ({streamed}) matches full original file size ({expectedBytes})");
            }
            finally
            {
                if (File.Exists(hugePath)) File.Delete(hugePath);
            }
        }
        // Exercise the actual PNG reader, SQLite round-trip and UI bridge together, offline.
        var embeddedPath = Path.Combine(assetRoot, "embedded.png");
        var graph = System.Text.Json.Nodes.JsonNode.Parse(File.ReadAllText(Path.Combine(
            AppContext.BaseDirectory,"Fixtures","ComfyMetadata","real-shape-basic-k-sampler.json")))!;
        graph["8"] = JsonSerializer.SerializeToNode(new {
            class_type="LoraLoader",inputs=new {model=new object[]{"1",0},clip=new object[]{"1",1},lora_name="ink.safetensors",strength_model=0.8,strength_clip=1.0}
        });
        graph["5"]!["inputs"]!["model"] = JsonSerializer.SerializeToNode(new object[]{"8",0});
        var rawGraph = graph.ToJsonString();
        const string workflow = """{"nodes":[{"id":8,"title":"水墨"}],"links":[]}""";
        static void WriteTextChunk(Stream output,string key,string text)
        {
            var bytes = System.Text.Encoding.UTF8.GetBytes("iTXt"+key+"\0\0\0\0\0"+text);
            Span<byte> word = stackalloc byte[4];
            System.Buffers.Binary.BinaryPrimitives.WriteInt32BigEndian(word,bytes.Length-4);
            output.Write(word);
            output.Write(bytes);
            uint crc=uint.MaxValue;
            foreach(var b in bytes)
            {
                crc^=b;
                for(int i=0;i<8;i++)crc=(crc>>1)^((crc&1)==1?0xEDB88320u:0);
            }
            System.Buffers.Binary.BinaryPrimitives.WriteUInt32BigEndian(word,~crc);
            output.Write(word);
        }
        var basePng=Convert.FromBase64String(pixel);
        using(var output=File.Create(embeddedPath))
        {
            output.Write(basePng.AsSpan(0,33));
            WriteTextChunk(output,"prompt",rawGraph);
            WriteTextChunk(output,"workflow",workflow);
            output.Write(basePng.AsSpan(33));
        }
        var originalBytes=File.ReadAllBytes(embeddedPath);
        var embeddedId=new LibraryRepository().UpsertImage(new ImageItem {
            FolderId=folder.Id,Path=embeddedPath,FileName="embedded.png",Extension=".png",SizeBytes=originalBytes.Length
        });
        var parsedPng=new ComfyMetadataParser().Parse(embeddedPath,embeddedId);
        var offlineStudio=new StudioRepository();
        offlineStudio.SaveMetadata(parsedPng);
        var argsPng=new {path=embeddedPath};
        var pngDetail=Call("getAsset",argsPng);
        string? FieldOfPng(string key)=>pngDetail.GetProperty(key).GetString();
        Check(pngDetail.GetProperty("hasAi").GetBoolean() && FieldOfPng("prompt")=="portrait, studio light" &&
            FieldOfPng("negativePrompt")=="blur, artifact" && FieldOfPng("workflowJson")==workflow,"PNG embedded bilingual workflow and prompts");
        Check(FieldOfPng("model")=="base-model.safetensors" && FieldOfPng("loras")=="ink.safetensors" &&
            FieldOfPng("seed")=="123456789012345" && FieldOfPng("sampler")=="dpmpp_2m" && FieldOfPng("scheduler")=="karras",
            "PNG embedded model, LoRA, seed, sampler and scheduler");
        var analysisPng=Call("getComfyAnalysis",argsPng);
        Check(analysisPng.GetProperty("isValidApiPrompt").GetBoolean() && analysisPng.GetProperty("loras").GetArrayLength()==1 &&
            analysisPng.GetProperty("samplers").GetArrayLength()==1,"PNG offline graph analysis");
        Check(Call("saveSelectedWorkflow",argsPng).GetBoolean() && offlineStudio.GetWorkflows().Any(x=>x.Json==workflow) &&
            File.ReadAllBytes(embeddedPath).SequenceEqual(originalBytes),"local workflow saved without modifying image");
        foreach(var removed in new[]{"launchComfy","sendToComfy"})
        {
            // An empty payload can never identify a user asset. This host uses a synthetic database.
            bool unknown=false;
            try { Call(removed,new {}); }
            catch(InvalidOperationException ex) when(ex.Message=="未知操作："+removed){unknown=true;}
            Check(unknown,"removed bridge method rejected: "+removed);
        }
        using(var db=DatabaseFactory.Open())
        using(var sql=db.CreateCommand())
        {
            sql.CommandText="SELECT COUNT(*) FROM sqlite_master WHERE name IN ('comfy_profiles','comfy_jobs')";
            Check(Convert.ToInt32(sql.ExecuteScalar())==0,"fresh schema omits external service tables");
            sql.CommandText="CREATE TABLE comfy_profiles(id INTEGER); INSERT INTO comfy_profiles VALUES(41); CREATE TABLE comfy_jobs(id INTEGER); INSERT INTO comfy_jobs VALUES(42);";
            sql.ExecuteNonQuery();
            DatabaseFactory.Initialize();
            sql.CommandText="SELECT (SELECT id FROM comfy_profiles)+(SELECT id FROM comfy_jobs)";
            Check(Convert.ToInt32(sql.ExecuteScalar())==83 && offlineStudio.GetWorkflows().Any(x=>x.Json==workflow),"historical service records and workflow retained");
        }
        return 0;
    }

    internal static void WriteSyntheticUncompressedBmp(string path, int width, int height)
    {
        var stride = ((width * 3) + 3) & ~3;
        var pixelBytes = (long)stride * height;
        var fileBytes = 54L + pixelBytes;
        if (fileBytes > uint.MaxValue) throw new ArgumentOutOfRangeException(nameof(height));

        var header = new byte[54];
        header[0] = (byte)'B';
        header[1] = (byte)'M';
        BitConverter.TryWriteBytes(header.AsSpan(2, 4), (uint)fileBytes);
        BitConverter.TryWriteBytes(header.AsSpan(10, 4), 54u);
        BitConverter.TryWriteBytes(header.AsSpan(14, 4), 40u);
        BitConverter.TryWriteBytes(header.AsSpan(18, 4), width);
        BitConverter.TryWriteBytes(header.AsSpan(22, 4), height);
        BitConverter.TryWriteBytes(header.AsSpan(26, 2), (ushort)1);
        BitConverter.TryWriteBytes(header.AsSpan(28, 2), (ushort)24);
        BitConverter.TryWriteBytes(header.AsSpan(34, 4), (uint)pixelBytes);

        var row = new byte[stride];
        for (int x = 0; x < width; x++)
        {
            row[x * 3] = (byte)(x & 0xFF);
            row[x * 3 + 1] = (byte)((x * 3) & 0xFF);
            row[x * 3 + 2] = (byte)(0xC0 - ((x >> 4) & 0x7F));
        }

        using var fs = new FileStream(path, FileMode.Create, FileAccess.Write, FileShare.None, 256 * 1024, FileOptions.SequentialScan);
        fs.Write(header, 0, header.Length);
        for (int y = 0; y < height; y++)
        {
            row[0] = (byte)(y & 0xFF);
            fs.Write(row, 0, row.Length);
        }
    }

    internal static byte[] BuildSyntheticId3v23Mp3(string title, string artist, string album, int durationMs, string? lyrics = null)
    {
        static byte[] MakeUtf16Frame(string id, string text)
            => MakeFrame(id, [1, 0xFF, 0xFE, ..System.Text.Encoding.Unicode.GetBytes(text)]);

        static byte[] MakeFrame(string id, byte[] payload)
        {
            var frame = new byte[10 + payload.Length];
            System.Text.Encoding.ASCII.GetBytes(id, 0, 4, frame, 0);
            frame[4] = (byte)((payload.Length >> 24) & 0xFF);
            frame[5] = (byte)((payload.Length >> 16) & 0xFF);
            frame[6] = (byte)((payload.Length >> 8) & 0xFF);
            frame[7] = (byte)(payload.Length & 0xFF);
            Buffer.BlockCopy(payload, 0, frame, 10, payload.Length);
            return frame;
        }

        using var frames = new MemoryStream();
        frames.Write(MakeUtf16Frame("TIT2", title));
        frames.Write(MakeUtf16Frame("TPE1", artist));
        frames.Write(MakeUtf16Frame("TALB", album));
        frames.Write(MakeUtf16Frame("TLEN", durationMs.ToString()));
        if (lyrics is not null)
            frames.Write(MakeFrame("USLT", [1, (byte)'e', (byte)'n', (byte)'g', 0, 0, 0xFF, 0xFE,
                ..System.Text.Encoding.Unicode.GetBytes(lyrics)]));
        var body = frames.ToArray();

        var tagSize = body.Length;
        var header = new byte[10];
        header[0] = (byte)'I'; header[1] = (byte)'D'; header[2] = (byte)'3';
        header[3] = 3; header[4] = 0; header[5] = 0;
        header[6] = (byte)((tagSize >> 21) & 0x7F);
        header[7] = (byte)((tagSize >> 14) & 0x7F);
        header[8] = (byte)((tagSize >> 7) & 0x7F);
        header[9] = (byte)(tagSize & 0x7F);

        var result = new byte[header.Length + body.Length + 4];
        Buffer.BlockCopy(header, 0, result, 0, header.Length);
        Buffer.BlockCopy(body, 0, result, header.Length, body.Length);
        // Minimal MPEG frame sync footer
        result[^4] = 0xFF; result[^3] = 0xFB; result[^2] = 0x90; result[^1] = 0x00;
        return result;
    }
}
