using System.Text;
using System.Text.Json;
using System.Buffers.Binary;
using RI.Infrastructure.Imaging;
using RI.DesktopHost;

internal static class ComfyMediaSmoke
{
    private static byte[] Join(params byte[][] items) => items.SelectMany(x => x).ToArray();
    private static byte[] Tag(string name) => Encoding.Latin1.GetBytes(name);
    private static byte[] Be(int size)
    {
        var value = new byte[4];
        BinaryPrimitives.WriteInt32BigEndian(value, size);
        return value;
    }
    private static byte[] Box(string code, params byte[][] payload)
    {
        var data=Join(payload);
        return Join(Be(data.Length + 8),Tag(code),data);
    }
    private static byte[] Riff(string code, byte[] data) =>
        Join(Tag(code), BitConverter.GetBytes(data.Length), data, new byte[data.Length % 2]);
    private static byte[] Element(string code, params byte[][] children)
    {
        var data=Join(children);
        return Join(Convert.FromHexString(code),[(byte)(0x40 | (data.Length >> 8)), (byte)data.Length],data);
    }
    private static void Check(bool ok, string message)
    {
        if (!ok) throw new InvalidDataException("Embedded tags: " + message);
        Console.WriteLine("PASS "+message);
    }
    internal static void Run()
    {
        const string prompt = """{"1":{"class_type":"CLIPTextEncode","inputs":{"text":"Hills"}},"2":{"class_type":"KSampler","inputs":{"seed":789,"steps":22,"positive":["1",0]}}}""";
        const string workflow = """{"nodes":[{"id":1,"type":"CLIPTextEncode"}],"links":[]}""";
        var json = Encoding.UTF8.GetBytes(JsonSerializer.Serialize(new {prompt,workflow}));
        byte[] Meta(byte[] text) => Box("moov",Box("udta",Box("meta",Be(0),Box("ilst",Box("©cmt",Box("data",Be(1),Be(0),text))))));
        var analyzer=new ComfyMetadataAnalyzer();
        void Verify(string ext,byte[] bytes, bool expected)
        {
            using var s=new MemoryStream(bytes, false);
            var row=EmbeddedComfyTags.Read(s,ext,"fixture"+ext,3);
            var (details,analysis)=DesktopBridge.InspectorMetadata(row,analyzer);
            Check(expected ? details?.Seed=="789" && analysis?.IsValidApiPrompt==true && analysis.Prompts.Any(p=>p.Text=="Hills")
                : details==null && analysis==null, ext+(expected?" prompt and seed":" no panel"));
            if (expected && ext==".mp4") Check(details?.WorkflowJson==workflow,"preserve workflow");
        }
        Verify(".mp4",Join(Box("mdat",new byte[8000]),Meta(json)),true);
        Verify(".mov",Meta(Encoding.UTF8.GetBytes("""{"comment":"just a camera","prompt":"blue"}""")),false);
        Verify(".m4a",Box("moov",Box("meta",Be(0),Box("keys",Be(0),Be(1),Box("mdta",Tag("prompt"))),
            Box("ilst",Box("\0\0\0\u0001",Box("data",Be(1),Be(0),Encoding.UTF8.GetBytes(prompt)))))),true);
        Verify(".mp4",Box("mdat",json),false);
        Verify(".mp4",Meta(json)[..^4],false);
        Verify(".mp4",Meta(Tag("not a JSON document")),false);
        var tags=Element("18538067",Element("1254C367",Element("7373",Element("67C8",
            Element("45A3",Tag("COMMENT")),Element("4487",json)))));
        Verify(".webm",tags,true);
        Verify(".mkv",tags,true);
        foreach (var ext in new[]{".wav",".avi"})
            Verify(ext,Riff("RIFF",Join(Tag(ext==".wav"?"WAVE":"AVI "),Riff("data",new byte[103]),Riff("LIST",Join(Tag("INFO"),Riff("ICMT",json))))),true);
        var plain=ComfyMetadataParser.ParseEmbedded("test.png",4,"cat\nSteps: 20, Seed: 999",null);
        Check(DesktopBridge.InspectorMetadata(plain,analyzer).Metadata==null,"unrelated parameters stay hidden");
        var graph=ComfyMetadataParser.ParseEmbedded("test.png",4,null,workflow);
        Check(DesktopBridge.InspectorMetadata(graph,analyzer).Metadata?.WorkflowJson==workflow,"workflow only");
        Check(!EmbeddedComfyTags.HasWorkflow("{}"),"empty workflow hidden");
    }

    // Optionally test externally encoded copies. Only material copied into
    // this run's isolated library is passed to the production bridge.
    internal static void VerifyTaggedFiles(string testRoot)
    {
        string invalid=Path.Combine(testRoot,"missing-tags.mkv");
        File.WriteAllBytes(invalid, [0,0,0]);
        Check(EmbeddedComfyTags.Read(invalid,1)==null,"malformed container stays silent");
        if (Environment.GetEnvironmentVariable("IR_COMFY_QA_FIXTURES") is not { Length:>0 } fixtures) return;
        var dir=Directory.CreateDirectory(Path.Combine(testRoot,"containers")).FullName;
        var repo = new RI.Infrastructure.Data.LibraryRepository();
        var folder=repo.AddFolder(dir);
        var bridge = new DesktopBridge(null!);
        var options=new JsonSerializerOptions(JsonSerializerDefaults.Web);
        foreach (var name in new[]{"tagged.mp4","tagged.mov","tagged.webm","tagged.mkv","tagged.wav","tagged.flac","tagged.ogg","tagged.mp3","tagged.m4a","ordinary.mp3","ordinary.mp4"})
        {
            string path=Path.Combine(dir,name);
            File.Copy(Path.Combine(fixtures,name),path);
            var file=new FileInfo(path);
            repo.UpsertImage(new RI.Core.Entities.ImageItem{
                Path=path,FileName=name,Extension=file.Extension,SizeBytes=file.Length,
                ModifiedAt=file.LastWriteTimeUtc.Ticks,FolderId=folder.Id
            });
            var args=JsonSerializer.SerializeToElement(new {path});
            var detail=JsonSerializer.SerializeToElement(bridge.InvokeAsync("getAsset",args).GetAwaiter().GetResult(),options);
            bool expected=name.StartsWith("tagged.",StringComparison.Ordinal);
            Check(detail.GetProperty("hasAi").GetBoolean()==expected &&
                (expected ? detail.GetProperty("seed").GetString()=="789" &&
                    detail.GetProperty("comfyAnalysis").GetProperty("isValidApiPrompt").GetBoolean() &&
                    !string.IsNullOrEmpty(detail.GetProperty("workflowJson").GetString())
                    : detail.GetProperty("comfyAnalysis").ValueKind==JsonValueKind.Null &&
                        detail.GetProperty("workflowJson").ValueKind==JsonValueKind.Null), "getAsset "+name);
            Check(File.ReadAllBytes(path).SequenceEqual(File.ReadAllBytes(Path.Combine(fixtures,name))),"original unchanged "+name);
        }
    }
}
