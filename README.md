<h1 align="center"><img src="docs/images/ir.png" width="44" alt="" align="absmiddle"> IR Studio</h1>

<p align="center"><strong>简体中文</strong>　·　<a href="README.en.md">English</a>　·　<a href="README.zh-Hant.md">繁體中文</a>　·　<a href="README.ja.md">日本語</a></p>

<p align="center">
  <strong>个人素材管理与创作工作台</strong><br>
  整理照片、视频和音乐，随手记录灵感，动手创作。
</p>

<p align="center"><strong>稳定版 1.2.2</strong> · Windows x64 · 免费使用 · 源码可见 · 简体中文 / English / 繁體中文 / 日本語</p>

<p align="center">
  <a href="https://github.com/O4uORay/IR-Studio/releases/download/v1.2.2/IR-Studio-Setup-1.2.2-x64.exe"><strong>安装版 (.exe)</strong></a> ·
  <a href="https://github.com/O4uORay/IR-Studio/releases/download/v1.2.2/IR-Studio-Portable-1.2.2-x64.zip"><strong>便携版 (.zip)</strong></a> ·
  <a href="https://o4uoray.github.io/IR-Studio/?lang=zh">互动官网</a> ·
  <a href="docs/USER-GUIDE.zh-CN.md">产品使用说明书</a> ·
  <a href="#new-12">查看新功能</a>
</p>

![Mellow 柔光下的 IR Studio 素材库与瀑布流画廊](docs/images/gallery-zh.jpg)

<a id="preview-12"></a>
<a id="new-12"></a>

## 1.2.2 编辑器外观

画廊可以保持浅色，剪辑时仍用深色时间线。IR Cut 和 IR Prism 分别记住自己的界面外观。两个编辑器默认使用深色，升级时保留之前为 Prism 选过的明暗模式。

点编辑器左上角的名称，打开「界面外观」，选择「跟随 IR Studio」「浅色」或「深色」。右上角的太阳或月亮可直接切换为固定的浅色或深色。 [编辑器外观与升级说明](docs/USER-GUIDE.zh-CN.md#new-12)

### 1.2.1 回顾

星尾小白猫成为 Windows 程序图标。打开右侧检视器时，画廊和面板一起移动。滚动长便签、歌词时，图库留在原位。

在书架上打开《IR Studio 产品使用说明书》，切换语言或从目录跳到「生成信息与 ComfyUI 工作区」。未编辑的旧版说明书会显示更新后的内容。你写过的笔记和批注不会被替换。 [书架和检视器](docs/USER-GUIDE.zh-CN.md#new-12)

_部分截图取自早期版本，界面以当前版本为准。_

<table>
  <tr>
    <td align="center" width="50%"><a href="https://youtu.be/3Efi1UPnhBc"><img src="docs/images/window-seat.jpg" alt="Window Seat — Official Launch Film"></a></td>
    <td align="center" width="50%"><a href="https://youtu.be/TLhjMbZb0RM"><img src="docs/images/sunbound.jpg" alt="Sunbound — Official Product Demo"></a></td>
  </tr>
  <tr>
    <td align="center"><a href="https://youtu.be/3Efi1UPnhBc">Window Seat · 官方发布影片</a></td>
    <td align="center"><a href="https://youtu.be/TLhjMbZb0RM">Sunbound · 官方产品演示</a></td>
  </tr>
</table>

点击封面在 YouTube 观看。两部影片各 50 秒，产品演示含动画呈现。

## 查看 ComfyUI 生图信息

选中图片、视频或音频，IR 会在本机读取文件中保留的 ComfyUI 生图信息。可用字段会显示在右侧检视器。 [查看操作步骤](docs/USER-GUIDE.zh-CN.md#comfy)

## 整理与查找素材

把素材按文件夹或相册分类。点选图片，在右侧查看尺寸、取色、添加标签和笔记。试着搜索「海岸」，把分散在不同文件夹里的海浪、列车和旅行海报放到一起看。

<table>
  <tr>
    <td align="center" width="50%"><a href="docs/images/inspector-zh.jpg"><img src="docs/images/inspector-zh.jpg" alt="右侧检视 · 颜色、标签与笔记"></a></td>
    <td align="center" width="50%"><a href="docs/images/search-zh.jpg"><img src="docs/images/search-zh.jpg" alt="按标签搜索「海岸」"></a></td>
  </tr>
  <tr>
    <td align="center">右侧检视 · 颜色、标签与笔记</td>
    <td align="center">按标签搜索「海岸」</td>
  </tr>
</table>

### 同一份收藏，三种主题

<table>
  <tr>
    <td align="center" width="33%"><a href="docs/images/gallery-zh.jpg"><img src="docs/images/gallery-zh.jpg" alt="Mellow · 柔光"></a></td>
    <td align="center" width="33%"><a href="docs/images/obsidian-zh.jpg"><img src="docs/images/obsidian-zh.jpg" alt="赛博黑枢"></a></td>
    <td align="center" width="33%"><a href="docs/images/sakura-zh.jpg"><img src="docs/images/sakura-zh.jpg" alt="花见樱雪"></a></td>
  </tr>
  <tr>
    <td align="center">Mellow · 柔光</td>
    <td align="center">赛博黑枢</td>
    <td align="center">花见樱雪</td>
  </tr>
</table>

## 从浏览到创作

双击外部图片可以直接看图，无需先导入。用 IR Snap 截取局部，或在 IR Prism 里裁剪、调色、编辑文字和图层。

<table>
  <tr>
    <td align="center" width="50%"><a href="docs/images/viewer-zh.jpg"><img src="docs/images/viewer-zh.jpg" alt="独立图片查看器"></a></td>
    <td align="center" width="50%"><a href="src/RI.DesktopHost/Assets/Guide/zh-prism-2.jpg"><img src="src/RI.DesktopHost/Assets/Guide/zh-prism-2.jpg" alt="IR Prism · 图层与调色"></a></td>
  </tr>
  <tr>
    <td align="center">独立图片查看器</td>
    <td align="center">IR Prism · 图层与调色</td>
  </tr>
</table>

播放时切换剧集、音轨和字幕。把喜欢的一帧送到 Prism，或把一段视频送到 IR Cut，分割片段、调整音量和添加字幕。

<table>
  <tr>
    <td align="center" width="50%"><a href="docs/images/series-zh.jpg"><img src="docs/images/series-zh.jpg" alt="视频播放与选集"></a></td>
    <td align="center" width="50%"><a href="src/RI.DesktopHost/Assets/Guide/zh-cut-2.jpg"><img src="src/RI.DesktopHost/Assets/Guide/zh-cut-2.jpg" alt="IR Cut · 剪辑时间线"></a></td>
  </tr>
  <tr>
    <td align="center">视频播放与选集</td>
    <td align="center">IR Cut · 剪辑时间线</td>
  </tr>
</table>

## 书架、笔记与画册

把一组旅行照片编成图文书，在笔记里摆放参考图和待办事项，或在[画册](docs/USER-GUIDE.zh-CN.md#draw)中新建画本，用画笔和图层继续创作。

<table>
  <tr>
    <td align="center" width="50%"><a href="docs/images/bookshelf-zh.jpg"><img src="docs/images/bookshelf-zh.jpg" alt="书架 · 图文书与封面"></a></td>
    <td align="center" width="50%"><a href="docs/images/notebook-zh.jpg"><img src="docs/images/notebook-zh.jpg" alt="笔记本 · 分镜与待办"></a></td>
  </tr>
  <tr>
    <td align="center">书架 · 图文书与封面</td>
    <td align="center">笔记本 · 分镜与待办</td>
  </tr>
</table>

### 本地音乐与手机导入

管理本地曲库和播放队列，在迷你播放器与黑胶模式间切换。通过 [Phone](docs/USER-GUIDE.zh-CN.md#phone) 和 IR Sync 从安卓手机导入选中的相册。

![黑胶播放台与本地歌词](docs/images/music-zh.jpg)

## 安装与使用

支持 Windows 10 版本 2004 及以上的 x64 系统。Windows 程序未做数字签名，系统可能提示未知发布者。请从[正式发行页](https://github.com/O4uORay/IR-Studio/releases/tag/v1.2.2)下载，并核对 SHA256SUMS.txt。

- **安装版** · 卸载默认保留资料。彻底卸载会永久删除整个安装目录，请先移走个人文件。
- **便携版** · 完整解压到可写目录，保留 `IR.Portable.ini` 和配套文件，再运行 `IR.exe`。首次同意组件条款后，程序在同级 `Data` 目录创建资料库。
- **运行环境** · 按 `Ctrl+,` 打开偏好设置，在「状态与关于」检查 WebView2 与 Visual C++。剪辑和转码需另行准备 FFmpeg 与 FFprobe。

[图文手册](docs/USER-GUIDE.zh-CN.md) · [更新记录](CHANGELOG.md) · [Windows 组件说明](docs/WINDOWS-DISTRIBUTION.md)

## 隐私、安全与许可

私密相册只隐藏素材，不提供加密。Android 端的 IR Sync 1.2.1 使用明文 HTTP，请只在可信局域网配对。迁移旧测试客户端前，先确认重要资料已备份。分享工程或提交反馈前，请检查原图、隐藏图层和个人信息。

自有代码采用 [Apache 2.0 加 Commons Clause 1.0](LICENSE)，属于源码可见。正常商业创作无需额外付费或强制署名。美术、品牌和第三方组件各有独立条款。

[商业使用](docs/legal/COMMERCIAL.md) · [美术资源](docs/legal/ASSETS.md) · [第三方声明](docs/THIRD-PARTY-NOTICES.md) · [隐私说明](docs/PRIVACY.txt) · [私下报告安全问题](.github/SECURITY.md)

<details>
<summary>构建与贡献</summary>

构建依赖六项外部输入。仓库不含 APK、模型权重和推理库。

[构建说明](docs/BUILD.md) · [外部输入](eng/inputs.json) · [贡献指南](.github/CONTRIBUTING.md) · [组件说明](docs/legal/COMPONENTS.md)

</details>

---

Designed & Developed by **Ray** · [O4uO127@gmail.com](mailto:O4uO127@gmail.com) · Copyright © 2026 Ray
