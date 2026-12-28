# IR Sync for Android

IR Studio 的局域网相册伴侣，支持 Android 10 及以上。包名 `app.irsync`，当前版本 1.2.1，内部版本号 4。桌面端在「导入手机相册 → IR Sync」开启接收。手机扫码或手动填写桌面端显示的地址、端口与会话令牌，授权媒体访问，勾选相册后开始增量同步。

## 从旧测试签名迁移 / Switching signing certificates

从旧测试签名过渡时，请先保留旧版。只有核实正式签名的 APK 已就绪，并在电脑上逐项确认重要文件已安全保存、能正常打开且另有备份，才可继续。签名不兼容时手动卸载旧测试版，安装已核验的正式版，重新授权和配对。先用一个文件检查同步结果。卸载可能清除应用私有数据及配对记录。正式签名相同的更新优先覆盖安装。

When moving from a test certificate, keep your old app until you have the verified production APK and have opened and backed up important files on your computer. If the certificates are incompatible, manually remove the old test app, install the verified release, grant access and pair again. Check one file first. Uninstalling can erase local app data and pairing records. Prefer in-place updates for matching release certificates.

## 隐私边界

请只在可信任的同一局域网中使用。设备之间通过 HTTP 明文传输，会话令牌也在明文请求中。不要公开连接二维码。接收端会收到应用随机生成并保存在本机的安装标识、相对路径、大小、修改时间和需要传输的媒体内容。后台停止当前同步。原始位置信息是可选权限，Android 14 以上可仅授权选定的媒体。单元测试内出现的 IP 地址和令牌只用作合成样本。

## 独立构建

使用本机 JDK、Android SDK 37 和 Build Tools 37.0.0。设置 JAVA_HOME 与 ANDROID_HOME。已测试 Microsoft OpenJDK 25、Gradle 9.7.1、Android Gradle Plugin 9.4.0。首次运行可能下载 Gradle 及构建依赖。先核对 [Gradle 官方校验表](https://gradle.org/release-checksums/)，Wrapper JAR SHA-256 应为 7a9ce74cff467ca1bf60a4fcd9f05185acceda4d0f382434d393e17864262c5d。发行 ZIP 的摘要已写入 Wrapper 配置。

Windows PowerShell 在本目录执行下列命令。仅当 Wrapper、SDK 和依赖缓存已就绪时使用 --offline。

```powershell
.\gradlew.bat --no-daemon :app:testDebugUnitTest :app:assembleRelease
.\gradlew.bat --offline --no-daemon :app:dependencies --configuration releaseRuntimeClasspath
Get-FileHash .\app\build\outputs\apk\release\app-release-unsigned.apk -Algorithm SHA256
```

Release 默认输出未签名 APK，不需要原作者密钥。该文件不能直接安装。仅在隔离设备上测试时可运行 :app:assembleDebug，调试证书由本地 Android 工具链管理。不同签名不能直接覆盖原安装，请保留原有安装和数据。不要把私钥、签名配置、调试包或本地日志放入源码仓库。[Android 签名说明](https://developer.android.com/studio/publish/app-signing)

本模块不会自动覆盖桌面端 APK。只有经过签名、版本和授权审查的 APK，才可通过桌面发行流程集成到 IR Studio。依赖与声明见 [第三方说明](THIRD-PARTY.md)。

## English quick start

Pair with the PC receiver on a trusted LAN, allow access to the photos or videos you want to share, and choose albums to sync. Traffic is unencrypted HTTP, including the session token. The PC receives an app-generated installation ID, file paths relative to the selected media folders, sizes, modification times and transferred media. Keep pairing codes private. Moving the app to the background stops the current sync.

Run the Gradle commands above from this directory. An offline build requires a populated cache and the Android SDK. The release APK is unsigned and cannot be installed until signed. Keep signing keys outside this source tree. Desktop embedding is a separate release step.
