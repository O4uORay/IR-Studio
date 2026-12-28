# IR Studio · 个人素材管理与创作工作台

[English](README.en.md)　·　[中文手册](docs/USER-GUIDE.zh-CN.md)　·　[更新记录](CHANGELOG.md)　·　[构建指南](docs/BUILD.md)

**Windows x64　/　v1.0.0　/　简体中文、English**

用 IR Studio 整理照片、视频和音乐，给收藏加上标签和笔记，或从一段视频里截一帧继续画。双击打开外部文件时，默认只浏览。把它收进素材库后，才能在工作台里按标签或收藏查找。

![独立查看器里的夜行列车](docs/images/viewer-zh.jpg)

## 从一份副本开始

[下载 v1.0.0 安装版或便携版](https://github.com/O4uORay/IR-Studio/releases/tag/v1.0.0) · [Windows 组件说明](docs/WINDOWS-DISTRIBUTION.md)

请选择发行附件中的 Setup 或 Portable。GitHub 自动生成的源码包用于开发。

1. 使用 Windows 10 版本 2004 或更新的 x64 系统。安装版运行安装程序，确认程序、资料和缓存位置。便携版先完整解压到可写目录，再运行 `IR.exe`。保留 `IR.Portable.ini` 和全部配套文件。首次启动并同意组件条款后，程序在同级 `Data` 目录创建资料库。手册中关于便携版隐藏标记的旧说明不适用于此版本。
2. 按 `Ctrl+,` 打开「偏好设置 → 状态与关于」。确认 WebView2 与 Visual C++ 运行环境。需要剪辑或转码时，在这里检测或准备 FFmpeg 与 FFprobe。它们不随基础包提供。
3. 从资源管理器拖入几份副本，检查预览后再导入。给一张图片设标签，按 `Ctrl+K` 搜索。需要注册打开方式时，在「状态与关于」启用 Windows 集成，然后到系统默认应用中选择格式。
4. 展开「笔记本 → 书架」阅读图文说明书。第一次剪辑可从[六秒练习](docs/USER-GUIDE.zh-CN.md#cut)开始。

安装版在安装或修复前显示 Windows 组件条件。便携版在首次运行时显示，换用账户、移动目录或条款更新后会再次询问。可在「偏好设置 → 状态与关于 → 隐私、使用许可与致谢」重新阅读。不同意可以直接退出，卸载无需同意。

## 看图、标注和调色

同一画布可放大、平移、裁剪和编辑图层。用 IR Snap 截取局部，交给 IR Prism 处理文字、蒙版、调色与抠图。导出副本用于分享，保存 `.irprism` 以便继续编辑。完整工程可能含原图和隐藏图层，分享前要检查。

![Prism 基础调色](src/RI.DesktopHost/Assets/Guide/zh-prism-2.jpg)

## 看视频和剪辑

在播放器中切换剧集、音轨和字幕，把当前帧送到 Prism，或把片段送到 IR Cut。剪辑时可分割、移动、调节音量和添加字幕。`.ircut` 保存时间线和素材引用。移动文件前先备份工程及素材。

![选集与居中的播放控制](docs/images/series-zh.jpg)

![Cut 时间线与片段属性](src/RI.DesktopHost/Assets/Guide/zh-cut-2.jpg)

## 音乐、笔记和手机

播放本地歌曲，调整队列，在迷你窗口与黑胶播放台间切换。工作台还提供书架、画册、随手记和日程。[IR Sync](android/IR-Sync/README.md) 可在可信局域网内传输所选相册，传输使用明文 HTTP。请勿公开配对码。**内嵌正式签名 IR Sync 1.2.1。旧测试版用户请先备份再迁移。**

![黑胶播放台和本地歌词](docs/images/music-zh.jpg)

## 隐私与使用范围

卸载会保留资料。移动、永久删除或清理前先核对原件和备份。私密相册用于隐藏，不能替代磁盘加密。请勿把个人资料目录、完整工程或未检查的报告发到公开问题区。

自有代码采用 [Apache 2.0 加 Commons Clause 1.0](LICENSE)，属于源码可见。另见[商业创作说明](COMMERCIAL.md)与[美术及品牌许可](ASSETS.md)。第三方组件适用各自许可。构建需要[六项外部输入](eng/inputs.json)，仓库未包含 APK、模型权重和推理库。

[隐私说明](docs/PRIVACY.txt)　·　[第三方声明](THIRD-PARTY-NOTICES.md)　·　[反馈](CONTRIBUTING.md)　·　[私下报告安全问题](SECURITY.md)

Designed & Developed by Ray

[官方项目](https://github.com/O4uORay/IR-Studio)　·　[联系作者与商业合作](mailto:O4uO127@gmail.com)

Copyright © 2026 Ray
