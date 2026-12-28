using System.IO;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using RI.DesktopHost;
using RI.Infrastructure.Data;

internal static class ImageEditorStorageSmoke
{
    private static readonly byte[] MinimalPng =
    [
        137, 80, 78, 71, 13, 10, 26, 10,
        0, 0, 0, 13, 73, 72, 68, 82,
        0, 0, 0, 1, 0, 0, 0, 1, 8, 6, 0, 0, 0, 31, 21, 196, 137,
        0, 0, 0, 13, 73, 68, 65, 84, 120, 156, 99, 248, 255, 255, 63, 0, 5, 254, 2, 254, 167, 53, 129, 132,
        0, 0, 0, 0, 73, 69, 78, 68, 174, 66, 96, 130
    ];

    public static int Run() => RunInDirectory(null);

    public static int RunInDirectory(string? overrideRoot)
    {
        TestRunDirectory? run = null;
        var prevDataDir = Environment.GetEnvironmentVariable("RI_DATA_DIR");
        string root;
        if (string.IsNullOrWhiteSpace(overrideRoot))
        {
            run = TestRunDirectory.Create("image-editor-storage");
            run.UseAsDatabaseDirectory();
            root = run.Root;
        }
        else
        {
            root = Path.GetFullPath(overrideRoot);
            Directory.CreateDirectory(root);
            Environment.SetEnvironmentVariable("RI_DATA_DIR", root);
        }
        try
        {
            return RunCore(root);
        }
        finally
        {
            if (run is not null) run.Dispose();
            else Environment.SetEnvironmentVariable("RI_DATA_DIR", prevDataDir);
        }
    }

    private static int RunCore(string root)
    {
        var passed = 0;
        void Assert(string name, bool condition, string? detail = null)
        {
            if (!condition) throw new InvalidOperationException($"FAIL [{name}]: {detail}");
            passed++;
            Console.WriteLine($"PASS [{passed:D2}] {name}");
        }

        void AssertThrows<TEx>(string name, Action action) where TEx : Exception
        {
            try
            {
                action();
            }
            catch (TEx)
            {
                passed++;
                Console.WriteLine($"PASS [{passed:D2}] {name}");
                return;
            }
            throw new InvalidOperationException($"FAIL [{name}]: expected {typeof(TEx).Name}");
        }

        var source = Path.Combine(root, "sample.png");
        File.WriteAllBytes(source, MinimalPng);
        var sourceVersion = ImageEditorStorage.ReadSourceVersion(source);
        Assert("Supports png/jpg/bmp and rejects svg",
            ImageEditorStorage.Supports(".png") && ImageEditorStorage.Supports(".JPG") && !ImageEditorStorage.Supports(".svg"));

        // 1. Absent project loads as null / absent
        var absent = ImageEditorStorage.Load(source, sourceVersion, out var absentVer);
        Assert("Absent project returns null and absent version", absent is null && absentVer == "absent");

        // 2. Write synthetic legacy V1 project and load it
        var editsDir = Path.Combine(DatabaseFactory.DataDirectory, "ImageEdits");
        Directory.CreateDirectory(editsDir);
        var key = Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(source.ToUpperInvariant())));
        var projPath = Path.Combine(editsDir, key + ".json");
        var v1Json = JsonSerializer.Serialize(new
        {
            version = 1,
            sourceVersion,
            recipe = new
            {
                angle = 1,
                flipX = false,
                flipY = false,
                top = 5,
                right = 5,
                bottom = 5,
                left = 5,
                brightness = 12,
                contrast = 5,
                saturation = -8
            }
        });
        File.WriteAllText(projPath, v1Json, Encoding.UTF8);

        var loadedV1 = ImageEditorStorage.Load(source, sourceVersion, out var v1Ver);
        Assert("Load legacy V1 project succeeds", loadedV1.HasValue && loadedV1.Value.GetProperty("angle").GetInt32() == 1);

        // 3. Upgrade V1 -> V3 creates .v1.bak backup and saves version 3
        using var v3Doc = JsonDocument.Parse("""
        {
          "angle": 1,
          "flipX": false,
          "flipY": false,
          "straighten": -3.5,
          "top": 5, "right": 5, "bottom": 5, "left": 5,
          "cropRect": { "x": 10, "y": 12, "width": 640, "height": 480 },
          "brightness": 0,
          "contrast": 0,
          "saturation": 0,
          "effects": [
            { "id": "fx-1", "type": "colorBasic", "name": "基础调色", "enabled": true, "strength": 85, "params": { "exposure": 0.4, "contrast": 12 } },
            { "id": "fx-2", "type": "grain", "name": "电影颗粒", "enabled": true, "strength": 70, "params": { "amount": 28, "seed": 42 } },
            { "id": "fx-3", "type": "hsl", "name": "HSL 分区调色", "enabled": true, "strength": 100, "params": { "bands": { "reds": { "h": 6, "s": 14, "l": -4 } }, "lumaSat": [-20, -8, 0, 12, 18, 8, -10], "satSat": [15, 8, 0, -5, -12, -18, -24] } }
          ]
        }
        """);
        var v3Ver = ImageEditorStorage.Save(source, sourceVersion, v1Ver, v3Doc.RootElement);
        Assert("V1 -> V3 upgrade succeeds and updates projectVersion", !string.IsNullOrEmpty(v3Ver) && v3Ver != v1Ver);
        Assert("V1 -> V3 upgrade preserves .v1.bak backup", File.Exists(projPath + ".v1.bak"));

        using (var savedDoc = JsonDocument.Parse(File.ReadAllBytes(projPath)))
        {
            Assert("Saved project version upgraded to 3", savedDoc.RootElement.GetProperty("version").GetInt32() == 3);
        }

        // 4. Reload V3 project preserves straighten, cropRect and effects (including HSL lumaSat/satSat)
        var loadedV3 = ImageEditorStorage.Load(source, sourceVersion, out var v3ReloadVer);
        Assert("Reload V3 project matches version and fields",
            loadedV3.HasValue &&
            v3ReloadVer == v3Ver &&
            Math.Abs(loadedV3.Value.GetProperty("straighten").GetDouble() - (-3.5)) < 1e-6 &&
            loadedV3.Value.GetProperty("cropRect").GetProperty("width").GetInt32() == 640 &&
            loadedV3.Value.GetProperty("effects").GetArrayLength() == 3 &&
            loadedV3.Value.GetProperty("effects")[2].GetProperty("params").GetProperty("lumaSat").GetArrayLength() == 7 &&
            loadedV3.Value.GetProperty("effects")[2].GetProperty("params").GetProperty("satSat").GetArrayLength() == 7);

        // 5. Conflict protection rejects stale expectedProject without overwriting file
        var beforeConflict = File.ReadAllBytes(projPath);
        AssertThrows<IOException>("Version conflict rejects stale expectedProject", () =>
            ImageEditorStorage.Save(source, sourceVersion, v1Ver, v3Doc.RootElement));
        Assert("Conflict leaves disk project untouched", beforeConflict.SequenceEqual(File.ReadAllBytes(projPath)));

        // 6. V2 -> V3 upgrade preserves .v2.bak backup on a second source image
        var source2 = Path.Combine(root, "sample2.png");
        File.WriteAllBytes(source2, MinimalPng);
        var source2Ver = ImageEditorStorage.ReadSourceVersion(source2);
        using var v2Doc = JsonDocument.Parse("""
        {
          "angle": 0,
          "flipX": true,
          "flipY": false,
          "top": 0, "right": 0, "bottom": 0, "left": 0,
          "brightness": 10,
          "contrast": 0,
          "saturation": 0,
          "grade": {
            "levels": [
              [0, 1.0, 255, 0, 255],
              [0, 1.0, 255, 0, 255],
              [0, 1.0, 255, 0, 255],
              [0, 1.0, 255, 0, 255]
            ],
            "curves": [
              [[0, 0], [128, 140], [255, 255]],
              [[0, 0], [255, 255]],
              [[0, 0], [255, 255]],
              [[0, 0], [255, 255]]
            ]
          }
        }
        """);
        var v2Ver = ImageEditorStorage.Save(source2, source2Ver, "absent", v2Doc.RootElement);
        var key2 = Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(source2.ToUpperInvariant())));
        var projPath2 = Path.Combine(editsDir, key2 + ".json");
        using (var doc2 = JsonDocument.Parse(File.ReadAllBytes(projPath2)))
            Assert("Recipe without V3 fields saves as V2", doc2.RootElement.GetProperty("version").GetInt32() == 2);

        ImageEditorStorage.Save(source2, source2Ver, v2Ver, v3Doc.RootElement);
        Assert("V2 -> V3 upgrade preserves .v2.bak backup", File.Exists(projPath2 + ".v2.bak"));

        // 7. Reject unknown effect type & out-of-range straighten
        using var badEffectDoc = JsonDocument.Parse("""
        {
          "angle": 0, "flipX": false, "flipY": false,
          "top": 0, "right": 0, "bottom": 0, "left": 0,
          "brightness": 0, "contrast": 0, "saturation": 0,
          "effects": [{ "id": "bad", "type": "unknownHack", "name": "Bad", "enabled": true, "strength": 100, "params": {} }]
        }
        """);
        AssertThrows<InvalidDataException>("Rejects unknown effect type", () =>
            ImageEditorStorage.Save(source, sourceVersion, v3Ver, badEffectDoc.RootElement));

        using var badStraightenDoc = JsonDocument.Parse("""
        {
          "angle": 0, "flipX": false, "flipY": false, "straighten": 75,
          "top": 0, "right": 0, "bottom": 0, "left": 0,
          "brightness": 0, "contrast": 0, "saturation": 0
        }
        """);
        AssertThrows<InvalidDataException>("Rejects straighten outside [-45, 45]", () =>
            ImageEditorStorage.Save(source, sourceVersion, v3Ver, badStraightenDoc.RootElement));

        // 8. Reject source image changed during edit
        File.WriteAllBytes(source2, MinimalPng.Concat(new byte[] { 0 }).ToArray());
        AssertThrows<IOException>("Rejects save when source image changed", () =>
            ImageEditorStorage.Save(source2, source2Ver, v2Ver, v3Doc.RootElement));

        // 9. .cube LUT import, cache deduplication, load, missing recovery, and invalid file rejection
        var validCube = Path.Combine(root, "CinemaWarm.cube");
        File.WriteAllText(validCube, "TITLE \"Warm\"\nLUT_3D_SIZE 2\n0 0 0\n1 0 0\n0 1 0\n1 1 0\n0 0 1\n1 0 1\n0 1 1\n1 1 1\n", Encoding.UTF8);
        var lutResult = JsonSerializer.SerializeToElement(ImageEditorStorage.ImportLutFromPath(validCube));
        var lutId = lutResult.GetProperty("lutId").GetString()!;
        Assert("Valid .cube LUT imports and caches by SHA-256",
            lutId.Length == 64 && lutResult.GetProperty("name").GetString() == "CinemaWarm");

        var cachedLut = ImageEditorStorage.LoadCachedLut(lutId);
        Assert("Cached LUT reloads cleanly", cachedLut is not null);

        var missingLut = ImageEditorStorage.LoadCachedLut(new string('0', 64));
        Assert("Missing cached LUT returns null without throwing", missingLut is null);

        AssertThrows<InvalidDataException>("Invalid LUT ID is rejected", () =>
            ImageEditorStorage.LoadCachedLut("../evil"));

        var badCube = Path.Combine(root, "broken.cube");
        File.WriteAllText(badCube, "NOT A LUT FILE", Encoding.UTF8);
        AssertThrows<InvalidDataException>("Invalid .cube without size header is rejected", () =>
            ImageEditorStorage.ImportLutFromPath(badCube));

        // 10. User presets persistence round-trip
        var emptyPresets = ImageEditorStorage.LoadUserPresets();
        Assert("Empty user presets returns empty array", emptyPresets.ValueKind == JsonValueKind.Array && emptyPresets.GetArrayLength() == 0);

        using var presetPayload = JsonDocument.Parse("""
        [
          {
            "id": "user-look-1",
            "name": "日光柔和胶片",
            "category": "mine",
            "effects": [
              { "id": "e1", "type": "film", "enabled": true, "intensity": 80, "params": { "stock": "daylightSoft" } }
            ]
          }
        ]
        """);
        Assert("Save user presets succeeds", ImageEditorStorage.SaveUserPresets(presetPayload.RootElement));
        var reloadedPresets = ImageEditorStorage.LoadUserPresets();
        Assert("Reload user presets preserves saved items",
            reloadedPresets.GetArrayLength() == 1 &&
            reloadedPresets[0].GetProperty("name").GetString() == "日光柔和胶片");

        // 11. Export PNG write safety: never overwrite existing file
        var sibling = ImageEditorStorage.ResolveSiblingPng(source, "sample-edited.png");
        var encoded = Convert.ToBase64String(MinimalPng);
        var written = ImageEditorStorage.WriteNewPng(sibling, encoded);
        Assert("WriteNewPng creates new PNG file", File.Exists(written));
        AssertThrows<IOException>("WriteNewPng refuses to overwrite existing PNG", () =>
            ImageEditorStorage.WriteNewPng(sibling, encoded));
        AssertThrows<InvalidDataException>("ResolveSiblingPng rejects reserved device name CON.png", () =>
            ImageEditorStorage.ResolveSiblingPng(source, "CON.png"));

        // 12. V3 Non-destructive creative layers (adjustment layer with effects + text layer) round-trip
        var source3 = Path.Combine(root, "layered-sample.png");
        File.WriteAllBytes(source3, MinimalPng);
        var source3Ver = ImageEditorStorage.ReadSourceVersion(source3);
        using var layeredDoc = JsonDocument.Parse("""
        {
          "angle": 0, "flipX": false, "flipY": false,
          "top": 0, "right": 0, "bottom": 0, "left": 0,
          "brightness": 0, "contrast": 0, "saturation": 0,
          "effects": [],
          "layers": [
            { "id": "layer-base", "kind": "base", "name": "原图图层", "visible": true, "locked": false, "opacity": 100, "blendMode": "source-over" },
            { "id": "layer-text-1", "kind": "text", "name": "主标题", "visible": true, "locked": false, "opacity": 95, "blendMode": "source-over", "x": 0.5, "y": 0.4, "text": { "content": "IR STUDIO", "fontSize": 64 } },
            {
              "id": "layer-adj-1", "kind": "adjustment", "name": "胶片调色调整层", "visible": true, "locked": false, "opacity": 88, "blendMode": "source-over",
              "effects": [
                { "id": "adj-fx-1", "type": "colorWheels", "name": "三向色轮", "enabled": true, "strength": 85, "params": {} },
                { "id": "adj-fx-2", "type": "optics", "name": "光学扩散", "enabled": true, "strength": 60, "params": {} }
              ]
            }
          ]
        }
        """);
        var layeredVer = ImageEditorStorage.Save(source3, source3Ver, "absent", layeredDoc.RootElement);
        var loadedLayered = ImageEditorStorage.Load(source3, source3Ver, out var reloadedLayeredVer);
        Assert("V3 layered project round-trips 3 layers including adjustment & text",
            reloadedLayeredVer == layeredVer &&
            loadedLayered.HasValue &&
            loadedLayered.Value.GetProperty("layers").GetArrayLength() == 3 &&
            loadedLayered.Value.GetProperty("layers")[2].GetProperty("effects").GetArrayLength() == 2);

        using var badLayerDoc = JsonDocument.Parse("""
        {
          "angle": 0, "flipX": false, "flipY": false,
          "top": 0, "right": 0, "bottom": 0, "left": 0,
          "brightness": 0, "contrast": 0, "saturation": 0,
          "layers": [
            { "id": "bad-layer", "kind": "evilScript", "name": "Bad", "visible": true, "opacity": 100 }
          ]
        }
        """);
        AssertThrows<InvalidDataException>("Rejects unknown creative layer kind", () =>
            ImageEditorStorage.Save(source3, source3Ver, layeredVer, badLayerDoc.RootElement));

        Console.WriteLine($"IMAGE_EDITOR_STORAGE_SMOKE_PASS={passed}");
        return 0;
    }
}
