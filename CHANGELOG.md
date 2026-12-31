# 更新记录 / Changelog

## v1.2.2 · 2027-01-01

- IR Cut 和 IR Prism 分别记住界面外观，默认深色。升级时沿用之前为 Prism 选择的明暗模式。
- 在左上角的编辑器菜单中选择跟随 IR Studio、浅色或深色。右上角的太阳或月亮可直接切换到固定的浅色或深色。
- 从 Cut 打开的素材选择器与 Cut 保持一致。修复 IR Snap 首次连接或重新连接时可能与主窗口明暗不一致的问题。

IR Cut and IR Prism now save their themes separately. Both default to dark mode and Prism keeps your previous choice. Choose Follow IR Studio, Light or Dark in the editor menu, or use the sun or moon to set a fixed theme. Cut’s media picker follows Cut. IR Snap picks up the main window’s theme when it first connects or reconnects.

## v1.2.1 · 2026-12-31

- Windows 程序、托盘、安装和卸载图标统一为星尾小白猫，保留原有开场动画。
- 右侧检视器与画廊同步让位，缩放时复用相同布局。滚轮优先操作便签和歌词，减少大图库的预计算与重复保存。
- 加快 PNG 元数据读取，重新导入未变更的 PNG 时复用有效索引。右侧检视器只显示可识别的 ComfyUI 生成信息，支持带相应标签的图片、视频和音频。没有增加外部连接。
- 更新书架中的四语产品说明书，未编辑的原版手册可显示新说明，保留个人编辑与批注。

The Windows app, tray, installer and uninstaller now use the Starlight cat icon. The gallery and inspector move together, scrolling respects nested notes and lyrics, and large libraries reuse layout calculations and PNG metadata. View supported ComfyUI metadata from tagged images, videos and audio locally. The four-language bookshelf guide now explains these features and preserves personal edits.

## v1.2.0 · 2026-12-31

- 支持繁體中文和日本語，更新 Windows 安装与卸载界面。主窗口关闭行为移至常规设置。
- 文件夹与文件可一起选，后台导入时仍能浏览。增加中键轮盘、并排去重复核和新版 3D 照片墙。
- 改进书架窄窗目录、查看器切图、媒体组件下载和后台资源使用。Prism 与 Cut 按需加载。AI 与桌面组件可分别开关。
- 升级前请备份并完全退出 IR。已安装 1.0.0 的用户请运行新版安装程序。卸载默认保留资料，选择彻底卸载会永久删除整个安装目录。

Added Traditional Chinese and Japanese, mixed selection, background imports, a radial menu, side-by-side duplicate review and a redesigned 3D photo wall. Improved the reader, viewer, media downloads and resource use. Prism and Cut load on demand. AI and desktop widgets are optional.

Back up your data and exit IR before running Setup over an existing installation. Full removal deletes the entire installation directory. Keep data is selected by default.

## v1.0.0

### Windows 与组件

- 安装或修复前、便携版首次运行时，先阅读随附的 Windows 组件条件。不同意即可退出。可在「状态与关于」重新阅读。仅本机保留本次选择。
- 从作者发布的 U²-NetP 小模型独立转换。提供[来源与重建说明](tools/cutout/rebuild/U2NetP-来源与复核.md)，保留原有抠图、蒙版和画笔操作。
- 无封面的本地歌曲直接使用默认图案。外部客户端以字母和名称识别，连接方式不变。

### Windows and components

- Review the Windows component terms before setup or repair, or at first portable launch. Decline to exit. A local record keeps the decision. Reopen the terms from About.
- The bundled cutout model is independently converted from the U²-NetP authors' checkpoint. See [the conversion record](tools/cutout/rebuild/provenance.json).
- Local tracks without artwork use the fallback image. External clients are identified by letter badges and names.

### 工作台与编辑

- 查看器可在编辑中缩放、平移和管理图层，播放器的上下集及播放控制居中。Prism 与 Cut 提供本地草稿及工程恢复入口。
- 改进大图库中抽屉切换时的缩略图复用。补充格式工坊的英文结果、启动超时处理和旧版快捷方式迁移保护。
- 增加中英文图文手册、剪辑练习、快捷键、草稿与隐私提示。IR Sync 增加迁移确认。已换用正式签名的 1.2.1，迁移前请确认重要数据已保存。
- 自动检查更新默认关闭。可在「状态与关于」查看版本、联系方式、组件和本机诊断。

### English

- Zoom, pan and manage layers while editing. Video controls are centered. Reopen local drafts in Prism and Cut.
- Reuse thumbnail addresses as the inspector changes width. Improved startup timeout handling, English conversion results and upgrade protection for customized shortcuts.
- Added illustrated guides, a Cut exercise, shortcuts and guidance on drafts and privacy. IR Sync now prompts users to check backups before migration. The bundled 1.2.1 APK uses the release certificate. Back up before migration.
- Automatic update checks default to off. About lists version, contact details, components and local diagnostics.
