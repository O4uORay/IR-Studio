# Windows 组件分发核对 / Windows distribution

IR Studio 1.2.2 · Windows x64

[随附组件条件 / Component terms](WINDOWS-COMPONENTS.txt) · [微软 Windows SDK 许可](https://aka.ms/WinSDKLicenseURL) · [可分发清单](https://learn.microsoft.com/en-us/legal/windows-sdk/redist#microsoftwindowssdknetref)

## 分发者

在取得分发许可并同意保护这些组件的条款前，请勿对外提供安装程序、解压包或其他含运行库的构建。IR Studio 的使用者确认窗口不能代替分发者自己的同意。通过第三方渠道转交前，分发者还应记录对方的主体、同意日期、条款版本、分发范围及证据，并保留下游的同意步骤。单独的源代码分发不随附 Windows SDK 二进制，自己编译仍须核实相应 SDK 与依赖许可。

Microsoft.Windows.SDK.NET.Ref 10.0.19041.57 中 lib/net8.0 下的 Microsoft.Windows.SDK.NET.dll 和 WinRT.Runtime.dll 是本次核对的对象。核对许可、原文件及二进制、有效版权声明、应用的主要功能、分发和保护义务、出口、赔偿和抗辩义务。不得假设重新打包、托管或分发单个 DLL 已获准。所有第三方条款保持独立。若使用新运行库、改动组件或条款，重新核对清单、通知与分发流程。

安装程序和桌面程序使用同一份随附条件。安装、更新或修复前需主动勾选并确认。已完成安装的同一账户、同一路径和条款修订可免重复提示。正式便携 ZIP 不含资料库或同意记录。请完整解压并保留 `IR.Portable.ini`。首次启动并同意条款后，程序在可写的应用目录下创建 `Data/ri.db`。使用其他账户或资料位置、移动程序、缺失记录、记录无效或条款发生变化时须重新确认。拒绝不影响卸载。资料目录的 .ir-component-terms-*.txt 是本机便利记录，不是签名、外部身份验证或不可抵赖的证明。

WebView2 SDK、WebView2 Runtime 与 Visual C++ 分开核对。缺少运行环境时，安装器在选择下载或提供离线文件后显示对应提示，校验后才开始安装。WebView2 由微软程序后台安装，Visual C++ 由微软程序交互安装。无须或不希望自动安装时，先自行在微软网站审阅相应条款和安装，再返回检查。请查阅[WebView2 部署说明](https://learn.microsoft.com/en-us/microsoft-edge/webview2/concepts/distribution)、[诊断与隐私](https://learn.microsoft.com/en-us/microsoft-edge/webview2/concepts/data-privacy)和 [VC++ 部署要求](https://learn.microsoft.com/en-us/cpp/windows/redistributing-visual-cpp-files)。

## Distributors

Obtain distribution rights and agree to the applicable component protections before supplying binaries. An end user's click cannot satisfy the distributor’s own obligations. Record the entity, revision, scope, date and evidence of each distributor’s agreement. Preserve the acceptance flow for downstream distributors and external users. The SDK binaries are excluded from the source archive. Check SDK and dependency terms when building from source.

Verify authenticity and the listed, unmodified net8.0 DLLs above. Review SDK requirements on primary functionality, attribution, scope, export, defense and indemnity. Do not assume stand-alone redistribution or repackaging is permitted. Repeat review for different components, licenses or channels.

The installer and desktop application present the same embedded terms. Setup and repair require an affirmative choice. The portable ZIP ships without a database or consent receipt. Extract all files, including `IR.Portable.ini`, to a writable folder. On first launch, after acceptance, IR Studio creates `Data/ri.db` beside the executable. A revision change, different Windows account, moved application or missing or invalid local receipt requires a new decision. The local receipt is a convenience, not a digital signature. Never include receipts or used profiles in a portable archive. Uninstallation remains available if the user declines.

When a runtime is missing, review Microsoft’s separate WebView2 and Visual C++ terms. Setup verifies the provided or downloaded installers before use. WebView2 installs in the background. The Visual C++ installer displays its own user interface. Alternatively, install the required runtimes from Microsoft first and run the check again.
