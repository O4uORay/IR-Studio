using System.Text.Json;
using RI.DesktopHost;
using RI.Infrastructure.Imaging;

internal static class ComfyMetadataBridgeSmoke
{
    public static int Run()
    {
        var fixtureDirectory = Path.Combine(AppContext.BaseDirectory, "Fixtures", "ComfyMetadata");
        var analyzer = new ComfyMetadataAnalyzer();
        var jsonOptions = new JsonSerializerOptions(JsonSerializerDefaults.Web);
        var checks = new List<object>();

        void Check(string name, bool passed, object? detail = null)
        {
            checks.Add(new { name, passed, detail });
            if (!passed)
                throw new InvalidOperationException($"Bridge transport 验收失败：{name}；{detail}");
        }

        ComfyWorkflowAnalysisDto Analyze(string fileName)
        {
            var path = Path.Combine(fixtureDirectory, fileName);
            Check($"Fixture 存在：{fileName}", File.Exists(path), path);
            return ComfyWorkflowAnalysisDto.From(analyzer.Analyze(File.ReadAllText(path)));
        }

        JsonElement Serialize(ComfyWorkflowAnalysisDto analysis)
            => JsonSerializer.SerializeToElement(analysis, jsonOptions);

        var basic = Analyze("real-shape-basic-k-sampler.json");
        var basicJson = Serialize(basic);
        Check("合法 RawJson 返回有效状态", basicJson.GetProperty("isValidApiPrompt").GetBoolean());
        Check("Model kind 使用稳定字符串",
            basicJson.GetProperty("models")[0].GetProperty("kind").GetString() == "checkpoint");
        Check("Model outputs 使用稳定字符串",
            basicJson.GetProperty("models")[0].GetProperty("outputs")[0].GetString() == "model");
        Check("Positive role 使用稳定字符串",
            basicJson.GetProperty("prompts").EnumerateArray().Any(x => x.GetProperty("role").GetString() == "positive"));
        Check("Negative role 使用稳定字符串",
            basicJson.GetProperty("prompts").EnumerateArray().Any(x => x.GetProperty("role").GetString() == "negative"));
        Check("Resolution scope 使用稳定字符串",
            basicJson.GetProperty("resolutions")[0].GetProperty("scope").GetString() == "generation");
        Check("Sampler 连接字段完整",
            basicJson.GetProperty("samplers")[0].GetProperty("modelInputNodeId").GetString() == "1"
            && basicJson.GetProperty("samplers")[0].GetProperty("positiveInputNodeId").GetString() == "2"
            && basicJson.GetProperty("samplers")[0].GetProperty("negativeInputNodeId").GetString() == "3"
            && basicJson.GetProperty("samplers")[0].GetProperty("latentOrImageInputNodeId").GetString() == "4");

        var independent = Serialize(Analyze("real-shape-independent-loaders.json"));
        var lora = independent.GetProperty("loras")[0];
        Check("LoRA 名称与双强度传输",
            lora.GetProperty("name").GetString() == "style.safetensors"
            && lora.GetProperty("modelStrength").GetDouble() == 0.8
            && lora.GetProperty("clipStrength").GetDouble() == 0.65);

        var modelOnly = Serialize(Analyze("real-shape-lora-model-only.json"));
        Check("null strength 保持 null",
            modelOnly.GetProperty("loras")[0].GetProperty("clipStrength").ValueKind == JsonValueKind.Null);

        var multipleLoras = Serialize(Analyze("synthetic-multiple-loras.json"));
        Check("多 LoRA 数组不被压缩", multipleLoras.GetProperty("loras").GetArrayLength() == 2);

        var multipleSamplers = Serialize(Analyze("synthetic-multiple-samplers.json"));
        Check("多 Sampler 数组不被压缩", multipleSamplers.GetProperty("samplers").GetArrayLength() == 2);

        var partial = Serialize(Analyze("synthetic-unknown-partial.json"));
        Check("Unknown 和 warning 不导致 reject",
            partial.GetProperty("isValidApiPrompt").GetBoolean()
            && partial.GetProperty("unknownNodes").GetArrayLength() > 0
            && partial.GetProperty("warnings").GetArrayLength() > 0);

        var noRawJson = Serialize(ComfyWorkflowAnalysisDto.From(analyzer.Analyze(null)));
        Check("无 RawJson 返回稳定无效分析",
            !noRawJson.GetProperty("isValidApiPrompt").GetBoolean()
            && noRawJson.GetProperty("models").GetArrayLength() == 0
            && noRawJson.GetProperty("warnings")[0].GetProperty("code").GetString() == "empty_json");

        var invalid = Serialize(Analyze("invalid-json.json"));
        Check("非法 RawJson 状态可传输",
            !invalid.GetProperty("isValidApiPrompt").GetBoolean()
            && invalid.GetProperty("warnings")[0].GetProperty("code").GetString() == "invalid_json");

        Console.WriteLine(JsonSerializer.Serialize(new
        {
            passed = true,
            fixtureDirectory,
            checks
        }, new JsonSerializerOptions { WriteIndented = true }));
        return 0;
    }
}
