# U²-NetP 来源与复核

**IR Studio 1.0.0 R2 · 2026-12-28**　候选模型可从作者公布的原始权重独立生成。旧版 ONNX 仅供对照，构建无需读取它。复核工具和结果在本目录，模型本体、训练图片和数据标注均未随本目录提供。

| 文件 | 字节数 | SHA-256 |
| --- | ---: | --- |
| 作者原件 u2netp.pth | 4,683,258 | E7567CDE013FB64813973CE6E1ECC25A80C05C3CA7ADBC5A54F3C3D90991B854 |
| R2 新导出 u2netp.onnx | 4,575,318 | 8ADC5371EEE513F4E40898A5FBE7FC5E7094E1466BD970A3AE77967A842D5193 |

## 来源与变更

Xuebin Qin 等人在 [U²-Net 论文](https://doi.org/10.1016/j.patcog.2020.107404)中介绍了该网络。[2021 年 5 月的项目说明第 112 行](https://github.com/xuebinqin/U-2-Net/blob/d9b090276dd7606276b44446ed9a1653d489db8d/README.md#L112)和[转换参考版本第 144 行](https://github.com/xuebinqin/U-2-Net/blob/1948f813aa3be6da6162f8a408518c926f4f223f/README.md#L144)均指向同一份[原作者小模型](https://drive.google.com/file/d/1rbSTGKAE-MTxBYHd-51l2hMOQPT_7EPy/view?usp=sharing)。上表记录本次从该地址取得文件的实测摘要。[早期使用记录](https://github.com/danielgatis/rembg/blob/1ab362eb3860d7785d46d19a5a2cd09e21e9d921/rembg/detect.py#L58-L71)中的文件 ID 和 MD5 也吻合。

转换脚本依照[公开架构](https://github.com/xuebinqin/U-2-Net/blob/1948f813aa3be6da6162f8a408518c926f4f223f/model/u2net.py#L423-L525)独立构建 FP32 推理图。先检查原件长度与 SHA-256，再静态读取 686 个张量，不执行权重中的对象或上游脚本。将 112 组卷积与批归一化合并，固定输入为 1 × 3 × 320 × 320，保留 7 路输出。文件含 1,055 个节点、238 个参数张量以及来源、变更和转换工具信息。未重新训练或量化。

## 复建和核验

以下命令在 Windows x64、CPython 3.14.7 环境中使用。先将官方小模型保存为 `u2netp.pth`。依赖准备好后，转换和核验均可离线进行。不要在正式发布目录中测试。首个导出命令拒绝覆盖现有文件。已有输出时只需执行带 `--check` 的命令。

```powershell
python -m venv .venv
.\.venv\Scripts\python.exe -m pip install --only-binary=:all: -r requirements.txt
.\.venv\Scripts\python.exe -I -B export_u2netp.py u2netp.pth u2netp.onnx
.\.venv\Scripts\python.exe -I -B export_u2netp.py u2netp.pth u2netp.onnx --check
```

[来源及验证清单](provenance.json)列出固定依赖、参考版本和对照结果。独立环境仅用五个固定依赖成功复建，生成文件逐字节一致。修改原件或输出任一测试位都会触发拒绝。另测过拒绝覆盖。

## 实测范围

- 新旧 ONNX 的图节点、连接、张量、输入输出逐项相同。排除生成工具、说明、来源字段和图名后，序列化内容逐字节相同。旧文件由 [rembg](https://github.com/danielgatis/rembg/issues/837#issuecomment-5172958667) 托管，其代码 MIT 许可不作为模型授权依据。
- ONNX Runtime 1.32.0 CPU 在 10 组纯合成输入上产生的 70 个新旧输出均逐字节相同。另用保留批归一化的原始参数图对照，首路最大绝对差约 0.0000713。10 组空遮罩判定一致，噪声样本有 1 个像素跨过 0.5 阈值。该对照图的一路辅助输出曾达到 1.000000119，按单精度一个最小间距核对。没有裁掉差异后再比较。
- 验证覆盖模型接口、推理和 320 像素遮罩归一化。未运行桌面应用、读取用户图片或验证最终放大与保存流程，不能据此评价实际抠图质量或速度。

## 权利边界

[原作者答复](https://github.com/xuebinqin/U-2-Net/issues/208#issuecomment-847883906)明确当时发布的代码和模型采用同一许可。当时已列出小模型，[对应 Apache 2.0 许可](https://github.com/xuebinqin/U-2-Net/blob/d9b090276dd7606276b44446ed9a1653d489db8d/LICENSE)与随包 U-2-Net-LICENSE.txt 逐字节一致。两个参考版本均未发现另附 NOTICE。按 [Apache 2.0 第 1、2、4 条](https://www.apache.org/licenses/LICENSE-2.0)保留许可、适用署名及变更说明，有直接依据分发此转换件。IR Studio 自有代码的商业限制不适用于模型。

[作者另确认使用 DUTS 训练](https://github.com/xuebinqin/U-2-Net/issues/208#issuecomment-848093240)。[DUTS](https://saliencydetection.net/duts/)保留标注版权，训练图来自 ImageNet DET。[ImageNet](https://www.image-net.org/about)的[访问条款](https://www.image-net.org/download)限制数据库用于非商业研究和教育。公开资料中未查到明确把该限制延伸至仅使用已发布权重的下游应用的条文。本次只转换现成权重，未获取或分发数据集。上游训练时的单独约定仍无法核实，[针对小模型的进一步问询](https://github.com/xuebinqin/U-2-Net/issues/409)截至复核未见答复。模型来源问题已经解决，不能据此保证训练数据涉及的全部第三方权利。
