using System.Text.Json;
using RI.Core.Entities;
using RI.Infrastructure.Imaging;

internal static class ComfyMetadataAnalyzerSmoke
{
    public static int Run()
    {
        var fixtureDirectory = Path.Combine(AppContext.BaseDirectory, "Fixtures", "ComfyMetadata");
        var analyzer = new ComfyMetadataAnalyzer();
        var checks = new List<object>();

        void Check(string name, bool passed, object? detail = null)
        {
            checks.Add(new { name, passed, detail });
            if (!passed)
                throw new InvalidOperationException($"Analyzer 验收失败：{name}；{detail}");
        }

        ComfyWorkflowAnalysis Analyze(string fileName)
        {
            var path = Path.Combine(fixtureDirectory, fileName);
            Check($"Fixture 存在：{fileName}", File.Exists(path), path);
            return analyzer.Analyze(File.ReadAllText(path));
        }

        var basic = Analyze("real-shape-basic-k-sampler.json");
        Check("基础 API Prompt 有效", basic.IsValidApiPrompt);
        Check("Checkpoint 解析", basic.Models.Any(x => x.Kind == ComfyModelKind.Checkpoint && x.Name == "base-model.safetensors"));
        Check("Sampler 参数解析", basic.Samplers is
        [
            {
                Seed: "123456789012345",
                Steps: 28,
                Cfg: 6.5,
                SamplerName: "dpmpp_2m",
                Scheduler: "karras",
                Denoise: 0.9
            }
        ]);
        Check("连接关系判断正向 Prompt", basic.Prompts.Any(x => x.Role == ComfyPromptRole.Positive && x.Text == "portrait, studio light"));
        Check("连接关系判断反向 Prompt", basic.Prompts.Any(x => x.Role == ComfyPromptRole.Negative && x.Text == "blur, artifact"));
        Check("生成尺寸解析", basic.Resolutions.Any(x => x.Width == 512 && x.Height == 768 && x.Scope == ComfyResolutionScope.Generation));

        var independent = Analyze("real-shape-independent-loaders.json");
        Check("独立 UNET 解析", independent.Models.Any(x => x.Kind == ComfyModelKind.Unet && x.Name == "unet-model.safetensors"));
        Check("独立 CLIP 解析", independent.Models.Any(x => x.Kind == ComfyModelKind.Clip && x.Name == "clip-model.safetensors"));
        Check("独立 VAE 解析", independent.Models.Any(x => x.Kind == ComfyModelKind.Vae && x.Name == "vae-model.safetensors"));
        Check("LoRA 双强度解析", independent.Loras.Any(x => x.Name == "style.safetensors" && x.ModelStrength == 0.8 && x.ClipStrength == 0.65));

        var modelOnly = Analyze("real-shape-lora-model-only.json");
        Check("Model-only LoRA 解析", modelOnly.Loras.Any(x =>
            x.ClassType == "LoraLoaderModelOnly"
            && x.ModelStrength == 0.55
            && x.ClipStrength is null));

        var multipleLoras = Analyze("synthetic-multiple-loras.json");
        Check("多个同名 LoRA 不被去重", multipleLoras.Loras.Count(x => x.Name == "repeat.safetensors") == 2, multipleLoras.Loras);
        Check("多个 LoRA 强度分别保留",
            multipleLoras.Loras.Any(x => x.ModelStrength == 0.8)
            && multipleLoras.Loras.Any(x => x.ModelStrength == 0.3));

        var multipleSamplers = Analyze("synthetic-multiple-samplers.json");
        Check("多个 Sampler 分别保留", multipleSamplers.Samplers.Count == 2, multipleSamplers.Samplers);
        Check("多个生成尺寸分别保留", multipleSamplers.Resolutions.Count(x => x.Scope == ComfyResolutionScope.Generation) == 2);
        Check("Prompt 角色按各 Sampler 连接判断",
            multipleSamplers.Prompts.Count(x => x.Role == ComfyPromptRole.Positive) == 2
            && multipleSamplers.Prompts.Count(x => x.Role == ComfyPromptRole.Negative) == 2);

        var partial = Analyze("synthetic-unknown-partial.json");
        Check("未知节点不使整个分析失败", partial.IsValidApiPrompt && partial.Samplers.Count == 1);
        Check("未知节点被保留", partial.UnknownNodes.Any(x => x.ClassType == "ThirdPartyMysteryNode"));
        Check("畸形节点产生 warning", partial.Warnings.Any(x => x.Code == "invalid_node_shape" && x.NodeId == "bad"));

        var invalid = Analyze("invalid-json.json");
        Check("无效 JSON 明确失败", !invalid.IsValidApiPrompt);
        Check("无效 JSON 产生 warning", invalid.Warnings.Any(x => x.Code == "invalid_json"));

        var basicAgain = Analyze("real-shape-basic-k-sampler.json");
        Check("相同输入结果确定", JsonSerializer.Serialize(basic) == JsonSerializer.Serialize(basicAgain));

        Console.WriteLine(JsonSerializer.Serialize(new
        {
            passed = true,
            fixtureDirectory,
            checks
        }, new JsonSerializerOptions { WriteIndented = true }));
        return 0;
    }
}
