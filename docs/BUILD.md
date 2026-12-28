# Windows 本地构建

[English](BUILD.en.md) · [产品使用说明书](USER-GUIDE.zh-CN.md)

## 环境

使用 Windows x64、PowerShell 7.2 或以上版本、.NET 10 SDK、Node.js 24 和 pnpm 11。已验证的组合为 .NET SDK 10.0.400、Node.js 24.19.0 和 pnpm 11.25.0。请在仓库根目录运行下列命令。建议使用新的可写目录，路径可含空格和中文。

## 构建输入

请在仓库外准备 [eng/inputs.json](../eng/inputs.json) 列出的文件，保持相对目录结构，以环境变量 `IRReleaseInputs` 指定父目录。也可放在本地忽略目录 `.local/inputs`。脚本会逐项核对 SHA-256，输入缺失或不符即停止。不要提交该目录、签名材料、账号资料或任何应用的用户数据。

| 输入 | 用途 | 状态 |
| --- | --- | --- |
| IR-Sync.apk | 桌面端手机安装入口 | 仅使用通过正式签名核验的 IR Sync 1.2.1（版本码 4）。Android 独立构建输出未签名文件，不能直接替换。 |
| Microsoft.ML.OnnxRuntime.dll、System.Numerics.Tensors.dll | 抠图托管接口 | 另行提供，保留对应声明。 |
| onnxruntime.dll、onnxruntime_providers_shared.dll | x64 推理组件 | 单独核对版本与摘要。 |
| u2netp.onnx | 嵌入 IR.exe 的抠图模型 | 使用原作者发布的小模型权重独立转换。首次抠图时读取，模型和数据集不在源码中。见[来源及变更](../tools/cutout/SOURCES.txt)。 |

当前源码单独检出后还需上述输入。脚本不会自动下载这六项，也不需要访问私有代码仓库。摘要只能用于比对文件。分发前仍需核对来源、许可、依赖和实际签名。

## 按需获取媒体工具

默认发布包不再包含 FFmpeg、FFprobe。系统检测同一目录中的兼容工具（版本 5 以上，含 libx264、AAC）。可在「状态与关于」中指定可信目录。缺少时可在安装完毕或偏好设置中下载 Windows x64 Essentials ZIP。固定版本和摘要见 [eng/media.json](../eng/media.json)。仅解压两个工具，存放在当前用户的本地应用数据目录 IR Studio/MediaTools 下，不改系统 PATH。开发者可用 scripts/Get-MediaTools.ps1 准备离线测试素材。

## 构建、测试与启动

```powershell
.\build.cmd
pwsh -NoProfile -File .\scripts\Build-Local.ps1 -Task Test
.\publish.cmd
.\run.cmd
```

- 默认恢复 npm 和 NuGet 依赖。首次联网构建前请检查本机的包源配置。Web 使用冻结的 pnpm 锁文件和禁用安装脚本的模式。
- 离线时设置 `IRNugetFeed` 指向本地 NuGet 包目录，设置 `IRPnpmStore` 指向预热过的 pnpm 存储，给前三条构建命令分别追加 `-Offline`。当前离线模式关闭 NuGet 在线审计，不能作为漏洞检查结果。
- Test 会检查类型、Web 测试、打包、桌面编译、隔离保护、歌词、元数据、手机导入、缓存和本地诊断。网络模拟仅使用本机服务，需允许本机回环通信。真机、不同 Windows 版本与缺失运行环境需另测。
- 本地预览发布创建新的 `release/local-<id>`，通过检查后才更新 `release/current.txt`。运行命令打开最近一次成功发布的本地预览。不要复制个人资料目录到构建目录。新版本不会自动继承前一份预览里的资料。
- 本地预览结果带有专用标记、空白数据库、第三方声明和存放原生运行库的 Models/Cutout 子目录。请整目录保留。工作目录 `.tmp-test` 包含临时构建文件和诊断信息，不应随产品发送。旧输出可能包含使用者导入的素材，清理前需独立核对和备份。

## 运行范围

Windows 包带 .NET 运行库，需系统具备 WebView2 Runtime。运行桌面应用无需安装开发工具。视频处理依赖已有或按需安装的 FFmpeg、FFprobe。ADB 导入仍依赖用户安装的 Android Platform Tools。IR Sync 只适合可信局域网，二维码和所选媒体通过 HTTP 传输，请勿公开二维码。

请勿将测试工具、SDK 或缓存加入发行包。源码中的第三方声明分布于根目录、docs、字体、vendor、Android 和模型相关目录。它们有各自的适用范围。


## 本地安装与便携布局

应用版本与署名来自 RI.DesktopHost.csproj。about 页面从当前运行的宿主读取产品版本。手册的中英文截图按 eng/guide.json 核验并嵌入应用，只从应用的私有本地来源提供。作者、隐私与组件声明集中在 Licenses 文件夹中。安装版根目录的 Uninstall.exe 可安全卸载，安装记录和资料绑定文件默认隐藏。

新配置默认浅色 Mellow 和 0.5x 轻弹。程序目录可写时媒体缓存优先使用 Cache，隔离测试始终使用测试资料目录。正常退出后，下次启动保留使用者的设置。若工作台无法打开，可在正式便携版 Data/Diagnostics-v1 中查找已有的 IR-Report-*.zip，核对后再手动发送。不要打包整个资料目录。

## 窗口入口

构建脚本生成两份各自独立的内嵌页面。工作台、日程表单、Prism 和 Cut 使用默认入口，文件查看器使用 viewer 入口。它们共用主题、字形和编辑逻辑。两份页面均执行单文件检查，发布还会核对内嵌资源。调试时若只有默认页面，宿主仍可使用默认入口中的查看器。

## 跨目录复核

脚本在编译时统一标记仓库根目录和随机临时目录，减少编译器生成的标识随路径变化。若调用方已有 PathMap，或根目录含英文逗号或等号，则保留原环境。同一台机器、同一工具链和依赖下，可以将相同源码分别发布到两个新目录，用 Get-FileHash 比较 IR.exe。签名和更换工具链后的结果需独立确认。

## 上传前的本地复核

在 Git 工作区运行 `node scripts/Check-Source.mjs` 检查当前工作区 Git 已跟踪和未忽略的新文件。传入 `--json` 可读取清单、文件大小、SHA-256 和命中位置。清单可能包含本机路径或私人文件名，请将它存放在仓库外面。脚本不提交、不联网。它只检查工作区的常见风险，历史对象、图片、字体、二进制、签名和授权仍需单独复核。

要从刚才发布的预览直接测试媒体入口，在仓库根目录运行以下示例，替换媒体路径即可。

```powershell
$id = (Get-Content -LiteralPath .\release\current.txt -Raw).Trim()
$viewer = Join-Path $PWD "release\$id\IR.exe"
& $viewer --open "D:\Samples\First Light.png"
```

`--open-new` 用于另开图片或视频窗口，`--edit` 进入对应编辑器。试用前不需要设置系统默认应用。测试结束请保留个人文件，勿把预览资料目录、安装器或模型作为源码一并提交。


## 查看器专项

准备可信的 FFmpeg 和 FFprobe 后，可在本地 Test 流程生成的 RI.SmokeTests.exe 上运行 --viewer-reuse。它会创建隔离资料和合成媒体，检查隐藏预热、媒体切换、原图加载、全屏往返、缩放与旧文件的独占读取。此项会创建原生测试窗口，适合独立的 Windows 测试桌面。用 IR_TEST_VIEWER_SCALE 指定 1.25 或 1.5 可以模拟 WebView 缩放，但物理多屏仍需单独验证。


## 从作者权重复建 U²-NetP

[转换记录、工具和步骤](../tools/cutout/rebuild/U2NetP-来源与复核.md)列出来源和摘要。请用仓库外的独立 Python 环境与输入目录。按说明从原作者检查点生成推理文件并运行 --check。当前构建只接受 eng/inputs.json 中的结果。Python 与转换依赖不随桌面应用提供。

## 正式通道 / Official channel

默认本地发布只用于预览。正式构建使用 ./scripts/Build-Local.ps1 -Task Publish -Official，按上文提供受控输入。只将输出的 OFFICIAL_CORE 传给 src/IR.Setup/Build.ps1。安装包必须校验预览关闭、资料保护开启。安装绑定缺失时，退出程序，使用同一正式安装包选择原安装路径修复。请勿自行创建绑定文件、删除资料或复制数据库。

For official releases use the command above with the documented inputs. Setup accepts only the protected production channel. Repair a missing installation binding using the same installer and original location. Do not create binding files by hand. Portable ZIPs contain a complete core and IR.Portable.ini, with no database. After approval the application initializes Data beside the executable.
