using System;
using System.Collections.Generic;
using System.Globalization;

namespace IR.Setup
{
    // Each entry holds all four display strings. The language written to a new
    // profile uses the app's canonical tag, never a translated label.
    internal static class SetupText
    {
        internal static readonly string[] Tags={"zh","en","zh-Hant","ja"};
        internal static string Resolve(string tag)
        {
            var name=(tag??CultureInfo.CurrentUICulture.Name).Replace('_','-').ToLowerInvariant();
            if(name=="ja"||name.StartsWith("ja-",StringComparison.Ordinal))return "ja";
            if(name!="zh"&&!name.StartsWith("zh-",StringComparison.Ordinal))return "en";
            foreach(var part in name.Split('-')){
                if(part=="hans"||part=="chs")return "zh";
                if(part=="hant"||part=="cht"||part=="tw"||part=="hk"||part=="mo")return "zh-Hant";
            }
            return "zh";
        }
        internal static string Get(string key,string language)
        {
            var values=Entries[key];
            return values[Array.IndexOf(Tags,Resolve(language))];
        }
        static string[] Row(string zh,string en,string hant,string ja)=>new[]{zh,en,hant,ja};
        static readonly Dictionary<string,string[]> Entries=new Dictionary<string,string[]>(StringComparer.Ordinal) {
            ["updateFailed"]=Row("更新未完成。个人资料已保留，请重新运行安装程序。","The update did not finish. Your data is preserved. Run the installer again.","更新未完成。個人資料已保留，請重新執行安裝程式。","更新できませんでした。データは保持されています。インストーラーをもう一度実行してください。"),
            ["alreadyOpen"]=Row("IR 安装程序已经打开。","IR Studio Setup is already open.","IR 安裝程式已開啟。","IR Studio のセットアップは既に起動しています。"),
            ["cannotStart"]=Row("无法启动，请重新运行原安装包。","Setup could not start. Run the original installer again.","無法啟動，請重新執行原始安裝程式。","起動できませんでした。元のインストーラーをもう一度実行してください。"),
            ["title"]=Row("IR Studio · 安装程序","IR Studio · Setup","IR Studio · 安裝程式","IR Studio · セットアップ"),
            ["minimize"]=Row("最小化","Minimize","最小化","最小化"),
            ["back"]=Row("‹  返回","‹  Back","‹  返回","‹  戻る"),
            ["cancel"]=Row("取消","Cancel","取消","キャンセル"),
            ["close"]=Row("关闭","Close","關閉","閉じる"),
            ["browse"]=Row("选择文件夹","Browse…","選擇資料夾","フォルダーを選択"),
            ["registerCompact"]=Row("注册打开方式及右键菜单","Register Open with and file menus","註冊開啟方式與快顯功能表","開き方と右クリックメニューを登録"),
            ["register"]=Row("将 IR 加入默认应用列表和右键菜单","Register IR for default apps and file menus","將 IR 加入預設應用程式清單和快顯功能表","IR を既定のアプリ一覧と右クリックメニューに追加"),
            ["replaceCompact"]=Row("接管旧版打开方式","Switch IR file menus","接管舊版的開啟方式","旧版の関連付けを引き継ぐ"),
            ["replace"]=Row("接管旧版 IR 的打开方式和右键菜单","Use this IR copy for Open with and file menus","接管舊版 IR 的開啟方式和快顯功能表","旧版 IR の関連付けと右クリックメニューを引き継ぐ"),
            ["integrationHint"]=Row("安装后在 Windows 里选择图片、视频和音乐的默认应用。","After setup, choose defaults for each file type in Windows.","安裝後，請在 Windows 中選擇圖片、影片和音樂的預設應用程式。","インストール後、Windows で画像、動画、音楽の既定のアプリを選べます。"),
            ["previous"]=Row("保留系统默认选择。旧入口为 ","Keep Windows defaults. Previous copy ","保留 Windows 預設設定。先前使用的程式 ","Windows の既定の設定は維持されます。以前の場所 "),
            ["subtitle"]=Row("个人素材管理与创作工作台","A Personal Media Workspace","個人素材管理與創作工作臺","素材の管理と創作のためのワークスペース"),
            ["location"]=Row("安装位置","Install location","安裝位置","インストール先"),
            ["options"]=Row("数据与集成  ›","Data & shell  ›","資料與整合  ›","データと連携  ›"),
            ["desktop"]=Row("创建桌面快捷方式","Desktop shortcut","建立桌面捷徑","デスクトップにショートカットを作成"),
            ["startMenu"]=Row("添加到开始菜单","Add to Start menu","加入開始功能表","スタートメニューに追加"),
            ["defaultHint"]=Row("安装后可在 Windows 中选择默认打开的文件类型。","Choose file types in Windows after installation.","安裝後，可在 Windows 中選擇預設使用 IR 開啟的檔案類型。","インストール後、Windows で IR を使って開くファイルの種類を選べます。"),
            ["ready"]=Row("运行环境已就绪","System ready","執行環境已就緒","動作環境を確認しました"),
            ["missing"]=Row("需要补齐运行组件","Components needed","需要安裝執行元件","必要なコンポーネントが不足しています"),
            ["compatibility"]=Row("请检查系统兼容性","Compatibility issue","請檢查系統相容性","システムの互換性を確認してください"),
            ["repair"]=Row("更新或修复","Update or repair","更新或修復","更新または修復"),
            ["install"]=Row("立即安装","Install now","立即安裝","インストール"),
            ["uninstall"]=Row("卸载","Uninstall","解除安裝","アンインストール"),
            ["optionsTitle"]=Row("数据与系统集成","Data & integration","資料與系統整合","データとシステム連携"),
            ["data"]=Row("数据目录","Data folder","資料目錄","データフォルダー"),
            ["cache"]=Row("缓存目录","Cache folder","快取目錄","キャッシュフォルダー"),
            ["emptyFolders"]=Row("请选择独立的空目录。卸载时保留资料和缓存。","Use separate empty folders. Your data and cache survive uninstall.","請分別選擇不同的空資料夾。解除安裝時將保留資料與快取。","それぞれ別の空のフォルダーを選んでください。アンインストールしてもデータとキャッシュは残ります。"),
            ["upgradeHint"]=Row("更新或修复时会保留素材库、笔记和设置。","Updating or repairing keeps your library, notes and settings.","更新或修復時會保留素材庫、筆記和偏好設定。","更新・修復してもライブラリ、ノート、設定は保持されます。"),
            ["keepExisting"]=Row("将保留原有资料和语言。缓存可在 IR 的设置里更改。","Existing data and language will be kept. Change cache in Preferences.","將保留既有資料和語言設定。快取位置可在 IR 偏好設定中變更。","既存のデータと言語設定は維持されます。キャッシュの場所は IR の環境設定で変更できます。"),
            ["reset"]=Row("恢复默认","Reset folders","還原預設值","既定に戻す"),
            ["done"]=Row("完成","Done","完成","完了"),
            ["keepData"]=Row("保留我的数据和缓存（推荐）","Keep my data and cache (recommended)","保留我的資料和快取（建議）","データとキャッシュを残す（推奨）"),
            ["removeWarning"]=Row("将删除整个 IR 安装目录，包括里面的素材、笔记和个人文件。请先备份。下一步可单独选择外置目录。","The entire installation folder will be deleted, including any files you put there. Back up first. Review external folders on the next screen.","將刪除整個 IR 安裝資料夾，包括其中的素材、筆記和個人檔案。請先備份。下一步可另選外部資料夾。","インストール先のフォルダー内にある素材やノート、個人ファイルもすべて削除します。先にバックアップしてください。外部フォルダーは次の画面で選べます。"),
            ["reviewRemoval"]=Row("核对要删除的目录","Review folders to delete","確認要刪除的資料夾","削除するフォルダーを確認"),
            ["deleteWarning"]=Row("安装目录和选中的外置目录会被永久删除。请先移走里面的个人文件。","The installation folder and any external folders you select will be permanently deleted, including all personal files inside. Unchecked folders are kept.","將永久刪除安裝資料夾和選取的外部資料夾。請先移出其中的個人檔案。","インストール先と選択した外部フォルダーを、個人ファイルも含めて完全に削除します。未選択の外部フォルダーは残ります。"),
            ["deleteHome"]=Row("整个安装目录（必删）","Entire installation folder (always deleted)","整個安裝資料夾（將刪除）","インストール先全体（削除対象）"),
            ["externalData"]=Row("同时删除外置数据","Also delete external data","一併刪除外部資料","外部データも削除"),
            ["externalCache"]=Row("同时删除外置缓存","Also delete external cache","一併刪除外部快取","外部キャッシュも削除"),
            ["notVerified"]=Row("归属无法核实，已保留","Unverified, will be kept","無法確認歸屬，將保留","所有を確認できないため保持"),
            ["understand"]=Row("我已核对以上路径，知道删除后无法恢复","I checked the paths and understand deletion is permanent","我已確認上述路徑，瞭解刪除後無法復原","パスを確認しました。削除後は元に戻せません"),
            ["eraseNow"]=Row("卸载并永久删除","Uninstall and delete permanently","解除安裝並永久刪除","アンインストールして完全に削除"),
            ["removedFolders"]=Row("已清理安装目录和选中的外置目录。其他位置的文件保持不变。","The installation folder and selected external folders were removed. Other locations were left alone.","已清除安裝資料夾與選取的外部資料夾。其他位置的檔案未變更。","インストール先と選択した外部フォルダーを削除しました。他の場所のファイルは変更していません。"),
            ["unsafeCleanup"]=Row("无法确认目录归属，或目录内有链接或其他安装。已停止彻底清理，请检查路径。","Cleanup stopped. Check the folder ownership, linked folders and other installations.","無法確認資料夾歸屬，或內含連結或其他安裝。已停止清除，請檢查路徑。","所有が確認できないか、リンクや他のインストールが含まれています。削除を中止しました。"),
            ["cleanupBusy"]=Row("文件正在使用或没有删除权限。请关闭相关程序并检查权限后重试。","A file is in use or cannot be removed. Close other programs and check permissions before retrying.","檔案使用中或沒有刪除權限。請關閉相關程式並檢查權限後重試。","使用中のファイルがあるか、削除権限がありません。関連するアプリを閉じて権限を確認してください。"),
            ["partialCleanup"]=Row("程序已卸载，以下目录未完全清理，请检查剩余文件。","IR was uninstalled. Check these folders for remaining files.","程式已解除安裝，請檢查以下資料夾的剩餘檔案。","アンインストールしましたが、次のフォルダーにファイルが残っています。"),
            ["removeTitle"]=Row("卸载 IR Studio？","Uninstall IR Studio?","要解除安裝 IR Studio 嗎？","IR Studio をアンインストールしますか？"),
            ["removeHint"]=Row("只移除已登记的程序文件和快捷方式。素材、数据库、作品与缓存都会保留。","Only tracked program files and shortcuts are removed. Media, databases, projects and cache stay in place.","只會移除已登錄的程式檔案與捷徑。素材、資料庫、作品與快取都會保留。","登録済みのプログラムファイルとショートカットだけを削除します。素材、データベース、作品、キャッシュはすべて残ります。"),
            ["confirmRemove"]=Row("确认卸载","Uninstall","確認解除安裝","アンインストール"),
            ["checkTitle"]=Row("运行环境检查","System check","系統環境檢查","システムの確認"),
            ["windows"]=Row("Windows 系统","Windows","Windows 系統","Windows"),
            ["needsUpdate"]=Row("需要安装或更新","Install or update","需要安裝或更新","インストールまたは更新が必要"),
            ["webView"]=Row("界面显示 · WebView2","Interface · WebView2","介面顯示 · WebView2","画面表示 · WebView2"),
            ["cpp"]=Row("图像处理 · Visual C++","Imaging · Visual C++","影像處理 · Visual C++","画像処理 · Visual C++"),
            ["runtime"]=Row("应用运行库 · .NET 10","App runtime · .NET 10","應用程式執行階段 · .NET 10","アプリのランタイム · .NET 10"),
            ["included"]=Row("已随 IR 提供","Included","已隨附於 IR","IR に同梱"),
            ["unsupported"]=Row("此版本适用于 Windows 10 版本 2004（19041）或更新的 x64 系统。暂不支持 32 位或 ARM 设备。","IR Studio needs Windows 10 build 19041 or later on x64. 32-bit and ARM devices are not supported.","本版本適用於 x64 的 Windows 10 版本 2004（組建 19041）或更新版本。目前不支援 32 位元或 ARM 裝置。","Windows 10 バージョン 2004（ビルド 19041）以降の x64 版が必要です。32 ビット版および ARM デバイスには対応していません。"),
            ["return"]=Row("返回","Back","返回","戻る"),
            ["useExisting"]=Row("复用可用的媒体工具，缺少时可在安装后下载。","Use existing media tools or download them after setup.","會使用現有的媒體工具。若尚未安裝，可於安裝完成後下載。","既存のメディアツールを使用します。見つからない場合は後からダウンロードできます。"),
            ["detected"]=Row("已检测到","Detected","已偵測到","検出済み"),
            ["website"]=Row("官方网站 ↗","Official site ↗","官方網站 ↗","公式サイト ↗"),
            ["mediaFound"]=Row("媒体工具 · 检测到文件","Media · Files detected","媒體工具 · 已偵測到檔案","メディアツール · 検出済み"),
            ["mediaOptional"]=Row("媒体工具 · 按需下载","Media · Optional download","媒體工具 · 按需下載","メディアツール · 任意でダウンロード"),
            ["prerequisites"]=Row("将从微软下载上方缺少的组件，验证后安装。可能需要管理员确认。","Setup will download the missing components from Microsoft, verify them and install them. Windows may request approval.","安裝程式將向 Microsoft 下載缺少的元件，通過驗證後再安裝。可能需要系統管理員核准。","不足しているコンポーネントを Microsoft からダウンロードし、検証してからインストールします。管理者の承認が必要な場合があります。"),
            ["offline"]=Row("使用离线安装文件","Use an offline file","使用離線安裝檔","オフラインファイルを使用"),
            ["getOffline"]=Row("获取离线文件 ↗","Get offline file ↗","取得離線檔案 ↗","オフライン版を入手 ↗"),
            ["recheck"]=Row("重新检测","Recheck","重新檢查","再確認"),
            ["downloadInstall"]=Row("下载并继续安装","Download & install","下載並繼續安裝","ダウンロードして続行"),
            ["retryInstall"]=Row("重试并继续安装","Retry & install","重試並繼續安裝","再試行して続行"),
            ["launchFailed"]=Row("启动失败，请从安装目录打开 IR。","Could not launch. Open IR in its folder.","啟動失敗。請從安裝資料夾開啟 IR。","起動できませんでした。インストール先から IR を開いてください。"),
            ["pause"]=Row("暂停","Pause","暫停","一時停止"),
            ["openNow"]=Row("先启动 IR，后台下载","Open IR and continue","先啟動 IR，於背景下載","IR を起動して続行"),
            ["verifyOffline"]=Row("正在验证离线组件","Verifying offline media tools","正在驗證離線元件","オフラインファイルを検証中"),
            ["connecting"]=Row("正在连接媒体组件源","Connecting to media source","正在連線至媒體元件來源","メディアツールの配布元に接続中"),
            ["verifying"]=Row("正在验证媒体组件","Verifying media tools","正在驗證媒體元件","メディアツールを検証中"),
            ["parallel"]=Row("下载媒体组件 · 分段加速","Downloading media tools · parallel","下載媒體元件 · 分段加速","メディアツールを並列ダウンロード中"),
            ["downloading"]=Row("下载媒体组件","Downloading media tools","下載媒體元件","メディアツールをダウンロード中"),
            ["remaining"]=Row("剩余约 ","About ","約剩 ","残り約 "),
            ["paused"]=Row("下载已暂停。支持分段时，下次可继续。","Paused. Resumable parts are kept.","下載已暫停。若支援分段下載，下次可繼續。","ダウンロードを一時停止しました。分割ダウンロード対応時は次回再開できます。"),
            ["verificationFailed"]=Row("校验失败，未使用此组件。","Verification failed. The component was not used.","驗證失敗，未使用此元件。","検証に失敗したため、このコンポーネントは使用しません。"),
            ["downloadFailed"]=Row("下载未完成。可在设置中重试或选择本地 ZIP。","Retry in Settings or select a local ZIP.","下載未完成。可在偏好設定中重試或選擇本機 ZIP 檔案。","ダウンロードできませんでした。環境設定で再試行するか、ローカルの ZIP ファイルを選んでください。"),
            ["installed"]=Row("本体已安装。","IR is installed. ","IR 已安裝。","IR のインストールは完了しました。"),
            ["removed"]=Row("已卸载 IR Studio","IR Studio removed","已解除安裝 IR Studio","IR Studio をアンインストールしました"),
            ["complete"]=Row("安装完成","Installation complete","安裝完成","インストールが完了しました"),
            ["kept"]=Row("资料和缓存已保留。","Your data and cache were kept.","已保留資料與快取。","データとキャッシュは保持されています。"),
            ["appReady"]=Row("IR Studio 已准备好。","IR Studio is ready.","IR Studio 已準備就緒。","IR Studio を使用できます。"),
            ["launch"]=Row("启动 IR Studio","Launch IR Studio","啟動 IR Studio","IR Studio を起動"),
            ["manageDefaults"]=Row("管理默认应用","Manage default apps","管理預設應用程式","既定のアプリを管理"),
            ["openDefaults"]=Row("请在 Windows 设置中打开“默认应用”。","Open Default apps in Windows Settings.","請在 Windows 設定中開啟「預設應用程式」。","Windows の設定で「既定のアプリ」を開いてください。"),
            ["later"]=Row("稍后","Later","稍後","後で"),
            ["canceled"]=Row("已取消","Canceled","已取消","キャンセルしました"),
            ["failure"]=Row("未能完成操作","Could not finish","未能完成操作","操作を完了できませんでした"),
            ["running"]=Row("请先退出正在运行的 IR Studio，然后重试。","Exit IR Studio and try again.","請先結束執行中的 IR Studio，再重試。","IR Studio を終了してから、もう一度お試しください。"),
            ["link"]=Row("同名快捷方式已存在。请取消创建该快捷方式或更换名称后重试。","An unrelated shortcut already exists. Clear that shortcut option or rename the existing link.","已有同名捷徑。請取消勾選該捷徑或重新命名現有捷徑後再試。","同じ名前のショートカットが既にあります。作成のチェックを外すか、既存のものの名前を変更してから、もう一度お試しください。"),
            ["invalidDesktop"]=Row("请使用独立安装目录。勾选「创建桌面快捷方式」即可从桌面启动。","Choose a separate installation folder and select Desktop shortcut.","請選擇獨立的安裝資料夾。勾選「建立桌面捷徑」即可從桌面啟動。","専用のインストール先を選んでください。ショートカットの作成を選ぶとデスクトップから起動できます。"),
            ["occupied"]=Row("目录中已有其他文件。请为 IR 选择独立的空文件夹。","Choose separate empty folders. Existing files will be left alone.","資料夾中已有其他檔案。請為 IR 選擇獨立的空資料夾。","他のファイルがあるため、IR 専用の空のフォルダーを選んでください。"),
            ["overlap"]=Row("程序、资料与缓存目录相互重叠，请改用独立目录。","Choose non-overlapping locations for the program, data and cache.","程式、資料與快取資料夾互相重疊，請改用彼此獨立的資料夾。","プログラム、データ、キャッシュの保存先が重複しています。それぞれ別の場所を選んでください。"),
            ["registered"]=Row("检测到已安装的版本。请重开安装程序并使用原路径。","An installation already exists. Reopen setup and use its location.","偵測到已安裝的版本。請重新開啟安裝程式，並使用原安裝位置。","インストール済みのバージョンが見つかりました。インストーラーを開き直し、元の場所を使用してください。"),
            ["modified"]=Row("发现被改动的文件。为了保护你的内容，已停止覆盖。","A file has been modified. It will not be overwritten.","偵測到已變更的檔案。為保護您的內容，已停止覆寫。","変更されたファイルが見つかったため、上書きを中止しました。"),
            ["existing"]=Row("这里已有安装。返回后将显示原资料位置，请确认再更新。","Existing installation detected. Review its existing folders before continuing.","這裡已有安裝記錄。返回後會顯示原本的資料位置，請確認後再更新。","既存のインストールが見つかりました。前の画面で元のデータの場所を確認してから更新してください。"),
            ["owner"]=Row("资料目录或安装记录不匹配，请检查原路径。","Check the original paths. The installation record and data do not match.","資料目錄與安裝記錄不符，請檢查原本的路徑。","データの場所とインストール記録が一致しません。元のパスを確認してください。"),
            ["space"]=Row("可用空间不足，请清理空间或选择其他磁盘。","Not enough free space. Free up space or choose another drive.","可用空間不足，請釋出空間或選擇其他磁碟。","空き容量が不足しています。空き容量を増やすか、別のドライブを選んでください。"),
            ["rollback"]=Row("部分文件未能恢复。请保留安装目录和备份文件。","Rollback was incomplete. Keep the installation folder and backup files.","部分檔案無法還原。請保留安裝目錄與備份檔案。","一部のファイルを復元できませんでした。インストール先のフォルダーとバックアップを残してください。"),
            ["payload"]=Row("内置文件未通过校验，请重新获取安装包。","An embedded file failed verification. Get a fresh installer.","內含的檔案未通過驗證，請重新取得安裝程式。","同梱ファイルの検証に失敗しました。インストーラーを再入手してください。"),
            ["fileError"]=Row("请检查路径、磁盘写入权限及文件占用。使用本地磁盘的可写文件夹。","Check the path, write access and open files. Choose a writable local folder.","請檢查路徑、磁碟寫入權限及檔案是否正在使用。請選擇本機磁碟中可寫入的資料夾。","パス、書き込み権限、ファイルの使用状況を確認し、ローカルドライブにある書き込み可能なフォルダーを選んでください。"),
            ["rolledBack"]=Row("已撤回本次对 IR 程序文件的更改。","Setup changes to IR files have been rolled back.","已復原本次對 IR 程式檔案的變更。","今回の IR プログラムファイルへの変更を元に戻しました。"),
            ["review"]=Row("返回修改","Review settings","返回修改","設定を見直す"),
            ["checking"]=Row("检查安装位置","Checking folders","檢查安裝位置","インストール先を確認中"),
            ["fetch"]=Row("正在下载 {0}","Downloading {0}","正在下載 {0}","{0} をダウンロード中"),
            ["installing"]=Row("正在安装 {0}","Installing {0}","正在安裝 {0}","{0} をインストール中"),
            ["removing"]=Row("正在卸载 IR Studio","Removing IR Studio","正在解除安裝 IR Studio","IR Studio をアンインストール中"),
            ["installingApp"]=Row("正在安装 IR Studio","Installing IR Studio","正在安裝 IR Studio","IR Studio をインストール中"),
            ["registrationIssue"]=Row("安装已完成，但注册入口有冲突或不可写。请在新版的“状态与关于”重新检测。","Installed, but file registration conflicted or was blocked. Rescan in About.","已完成安裝，但登錄項目衝突或無法寫入。請在新版的「狀態與關於」中重新檢查。","インストールは完了しましたが、登録内容の競合または書き込み制限があります。「状態とバージョン情報」で再確認してください。"),
            ["checkTools"]=Row("检查音视频工具","Checking media tools","檢查音訊與視訊工具","音声・動画ツールを確認中"),
            ["verifyLocal"]=Row("发现安装包旁的 FFmpeg 离线包。现在校验并安装？原文件会保留。","Verify and install the FFmpeg ZIP beside Setup? The original archive will be kept.","在安裝程式旁找到 FFmpeg 離線壓縮檔。要立即驗證並安裝嗎？原始檔案會保留。","インストーラーと同じ場所に FFmpeg のオフラインパッケージが見つかりました。検証してインストールしますか？ 元のファイルは残ります。"),
            ["askDownload"]=Row("未检测到兼容的 FFmpeg 和 FFprobe。现在下载约 119 MB？支持边用边下，也可以稍后在设置中导入离线 ZIP。","Download FFmpeg and FFprobe (about 119 MB)? You can open IR while downloading or import a ZIP in Settings later.","未偵測到相容的 FFmpeg 和 FFprobe。要立即下載約 119 MB 的元件嗎？您可在下載時使用 IR，也可稍後在偏好設定中匯入離線 ZIP 檔案。","互換性のある FFmpeg と FFprobe が見つかりません。今すぐダウンロードしますか（約 119 MB）？ ダウンロード中も IR を使えます。後で環境設定からオフライン ZIP を読み込むこともできます。"),
            ["shortcutIssue"]=Row("快捷方式未能更新，请从安装目录打开 IR。","Shortcut unavailable. Open IR in its folder.","捷徑未能更新。請從安裝資料夾開啟 IR。","ショートカットを更新できませんでした。インストール先から IR を開いてください。"),
            ["reboot"]=Row("请先重启 Windows，再运行安装程序。","Restart Windows, then run setup again.","請先重新啟動 Windows，再執行安裝程式。","Windows を再起動してからインストーラーを実行してください。"),
            ["unsigned"]=Row("文件版本或签名不匹配，未运行。请使用对应的微软离线文件，或更新 IR 安装包。","Version or signature mismatch. Nothing ran. Use the matching Microsoft offline file or a newer IR installer.","版本或簽章不符，未執行檔案。請使用相符的 Microsoft 離線檔案，或更新 IR 安裝程式。","バージョンまたは署名が一致しないため、実行しませんでした。対応する Microsoft のオフラインファイルを使用するか、IR のインストーラーを更新してください。"),
            ["permission"]=Row("系统未允许安装，请重试或使用离线文件。","Windows did not allow the installation. Retry or use an offline file.","系統未允許安裝，請重試或使用離線檔案。","インストールが許可されませんでした。再試行するか、オフラインファイルを使用してください。"),
            ["prerequisiteFailure"]=Row("未能下载或安装组件。请检查网络并重试，或使用离线文件。","Could not download or install the component. Check the connection and retry, or use an offline file.","無法下載或安裝元件。請檢查網路後重試，或使用離線檔案。","コンポーネントをダウンロードまたはインストールできませんでした。接続を確認して再試行するか、オフラインファイルを使用してください。"),
        };
    }
}
