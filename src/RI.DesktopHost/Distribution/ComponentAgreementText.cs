#nullable enable
using System;

namespace IR.Distribution
{
    // The desktop and setup bootstrapper compile this exact table together.
    // The two additional display translations never replace the canonical
    // embedded terms or change their receipt digest.
    internal static class ComponentAgreementText
    {
        internal static readonly string[] Tags = {"zh","en","zh-Hant","ja"};
        internal static readonly string[] Names = {"简体中文","English","繁體中文","日本語"};
        internal static int Index(string code)
        {
            var index=Array.IndexOf(Tags,code);
            return index<0?1:index;
        }

        internal static string Text(string key,string code)
        {
            int index=Index(code);
            string Pick(string zh,string en,string hant,string ja) => index switch {
                0 => zh, 1 => en, 2 => hant, _ => ja
            };
            return key switch {
                "title" => Pick("Windows 组件使用条件","Windows component terms","Windows 元件使用條款","Windows コンポーネントの使用条件"),
                "scope" => Pick("仅适用于随 IR Studio 提供的两个微软组件。请阅读后自行决定是否同意。",
                    "These terms apply only to the two Microsoft components included with IR Studio.",
                    "僅適用於 IR Studio 隨附的兩項 Microsoft 元件。請詳閱後再決定是否同意。",
                    "IR Studio に同梱される Microsoft 製の 2 つのコンポーネントのみに適用されます。"),
                "choice" => Pick("我同意以上 Windows 组件使用条件","I agree to the Windows component terms above",
                    "我同意上述 Windows 元件使用條款","上記の Windows コンポーネントの使用条件に同意します"),
                "installRuntime" => Pick("我同意以上 Windows 组件使用条件，并允许安装缺少的运行环境。",
                    "I agree to the Windows component terms above and allow setup to install missing runtimes.",
                    "我同意上述 Windows 元件使用條款，並允許安裝缺少的執行階段。",
                    "上記の Windows コンポーネントの使用条件に同意し、不足しているランタイムのインストールを許可します。"),
                "decline" => Pick("不同意，退出","Decline and exit","不同意並離開","同意せずに終了"),
                "install" => Pick("同意并安装","Agree and install","同意並安裝","同意してインストール"),
                "continue" => Pick("同意并继续","Agree and continue","同意並繼續","同意して続行"),
                "license" => Pick("微软 SDK 许可原文 ↗","Microsoft SDK license ↗","Microsoft SDK 授權條款 ↗","SDK ライセンス原文 ↗"),
                "runtime" => Pick(
                    "本机缺少或需要更新 {0}。继续后将从微软获取或使用所选离线文件，校验通过后启动安装。WebView2 会在后台安装。请先查看微软运行环境许可。如需自行安装，请返回后选择官网获取并重新检测。",
                    "Missing or outdated on this PC: {0}. After approval, setup will download from Microsoft or use your chosen offline file, verify it and start installation. WebView2 installs in the background. Review the runtime terms first. To install manually, return to the system check and choose the official download, then recheck.",
                    "此電腦缺少 {0} 或需要更新。繼續後，安裝程式會向 Microsoft 下載或使用所選的離線檔案，驗證通過後再安裝。WebView2 會在背景安裝。請先閱讀 Microsoft 的執行階段授權條款。如要自行安裝，請返回系統檢查頁面，從官網下載並安裝後再重新檢查。",
                    "{0} がインストールされていないか、更新が必要です。続行すると Microsoft からダウンロードしたファイル、または選択済みのオフラインファイルを検証してからインストールします。WebView2 はバックグラウンドでインストールされます。先に Microsoft のランタイム使用許諾条件をご確認ください。ご自身でインストールする場合は、システムの確認画面に戻って公式サイトから入手し、インストール後に再確認してください。"),
                _=>throw new ArgumentOutOfRangeException(nameof(key))
            };
        }

        // Keep the package identifier and the three links in sync with the
        // embedded original; only the translated prose is kept here.
        internal static string Body(string code)
        {
            if(code=="zh"||code=="en")return WindowsComponentTerms.Display(code=="en");
            string[] original=WindowsComponentTerms.Display(true).Split('\n');
            string[] links=Array.FindAll(original,s=>s.StartsWith("https://",StringComparison.Ordinal));
            if(links.Length!=3)throw new System.IO.InvalidDataException("Component links");
            return original[0]+"\n\n"+string.Format(code=="ja"?Japanese:Traditional,links[0],links[1],links[2]);
        }

        const string Traditional = @"適用範圍
本頁僅適用於 IR Studio 隨附的 Microsoft.Windows.SDK.NET.dll 和 WinRT.Runtime.dll。兩項元件的權利分屬各權利人。請在同意後再安裝或使用。如不同意，請離開。本頁條款不限制您使用 IR 創作、販售自己的作品，或行使其他元件的獨立授權所賦予的權利。您的素材與專案備份數量不受本頁限制。

使用與保護
您同意遵守本頁條款及 Microsoft Windows SDK 授權條款中適用於這兩項元件的保護規定，特別是第 2(a)、5、7、8 節。僅可在 Windows 上隨應用程式正常安裝及執行未經修改的元件。元件依授權提供，其他權利由權利人保留。您可以保留一份元件備份，僅供重新安裝。如適用法律或獨立授權另有規定，從其規定。

請保留著作權、專利及商標聲明，遵守技術限制與適用的出口管制規定，包括目的地、最終使用者及最終用途的限制。不得規避技術限制、修改、還原工程、反向編譯或反組譯這些元件。未經授權，不得額外複製、單獨發行、轉讓、出租或出借元件，亦不得用於商業軟體代管。向第三方揭露元件本身的效能評測結果時，請遵守 Microsoft 授權條款第 7 節有關事先書面核准的要求及適用例外。

轉交與散發
本頁未另行授予轉散發權。如另獲授權，僅可在 Microsoft 允許的範圍內，將未經修改的元件連同提供實質主要功能的 Windows 程式、原始聲明及保護條款一併提供。限於隨特定安裝程式散發的程式碼，必須保留在該安裝程式內。您須先接受適用的散發條款，並要求後續散發者及外部最終使用者同意至少提供同等保護的條款。不得讓這些元件受要求公開原始碼或允許修改元件的授權約束。不得隨惡意、詐騙或違法程式散發，不得以 Microsoft 商標命名程式或暗示獲得 Microsoft 認可。散發者仍須自行履行著作權聲明、抗辯與賠償等適用義務。

其他執行階段與隱私權
WebView2 執行階段和 Visual C++ 可轉散發套件各自適用其 Microsoft 條款。已有相容版本時，不會重複安裝。WebView2 可能依 Windows 設定將必要及選用診斷資料傳送給 Microsoft，並接收更新。您可以在 Windows 的「診斷與意見反應」設定中管理選用資料。IR 不會自動上傳本機問題報告。

本機只保留本次同意所需的版本摘要、時間及同意途徑，依目前的 Windows 使用者及這份程式分開記錄，不會傳送給作者。您可在 Licenses 資料夾再次閱讀原始條款。

Microsoft Windows SDK 授權條款
{0}
可轉散發的檔案清單
{1}
WebView2 隱私權說明
{2}";

        const string Japanese = @"適用範囲
本条件は IR Studio に同梱される Microsoft.Windows.SDK.NET.dll および WinRT.Runtime.dll のみに適用されます。各コンポーネントの権利はそれぞれの権利者に帰属します。同意のうえでインストールまたは使用してください。同意しない場合は終了してください。本条件は IR を使った創作、作品の販売、他のコンポーネントの個別ライセンスに基づく権利を制限しません。素材やプロジェクトのバックアップ数にも制限を設けません。

使用と保護
本条件および Microsoft Windows SDK ライセンスのうち、これら 2 つのコンポーネントに適用される保護規定、特に第 2(a)、5、7、8 条に従うことに同意するものとします。コンポーネントは変更せず、Windows 上で本アプリケーションとともにのみインストールおよび実行できます。コンポーネントはライセンスに基づき提供され、その他の権利は権利者に留保されます。再インストールのためにのみ、コンポーネントのバックアップを 1 部保管できます。適用法令または別途付与されたライセンスに異なる定めがある場合は、その定めが優先されます。

著作権、特許、商標の表示を保持し、技術的制限および適用される輸出管理規定を遵守してください。これには仕向地、最終使用者、最終用途に関する制限が含まれます。技術的制限の回避、コンポーネントの変更、リバースエンジニアリング、逆コンパイル、逆アセンブルは禁止されています。許可がない限り、追加の複製、単体での公開、譲渡、賃貸、貸与や、商用ソフトウェアホスティングへの使用はできません。コンポーネント自体のベンチマーク結果を第三者に開示する場合は、Microsoft のライセンス第 7 条に定める事前の書面による承認要件と適用される例外に従ってください。

譲渡と配布
本条件のみで再配布の権利が付与されることはありません。別途配布の許可を得た場合は、Microsoft が許可する範囲で、変更を加えずに、実質的な主要機能を提供する Windows プログラムとともに配布し、元の表示および保護条項を維持してください。特定のインストーラーでのみ配布できるコードは、そのインストーラー内に保持してください。適用される配布条件にあらかじめ同意し、後続の配布者および外部の最終使用者にも、少なくとも同等の保護を提供する条件への同意を求めてください。ソースコードの開示やコンポーネントの変更権の付与を要求するライセンスを適用することはできません。悪意のある、欺瞞的な、または違法なプログラムに含めて配布したり、Microsoft の商標をプログラム名に使用したり、Microsoft の承認を示唆したりしてはなりません。配布者は表示、法的防御、補償などに関する適用される義務を引き続き自ら負います。

その他のランタイムとプライバシー
WebView2 ランタイムと Visual C++ 再頒布可能パッケージには、それぞれ Microsoft の利用条件が適用されます。既に互換性のあるバージョンがインストールされている場合は再インストールしません。WebView2 は Windows の設定に応じ、必須およびオプションの診断データを Microsoft に送信したり、更新を受け取ったりすることがあります。オプションのデータは Windows の「診断とフィードバック」で管理できます。IR がローカルの問題レポートを自動的にアップロードすることはありません。

この PC には、現在の Windows ユーザーと本プログラムの組み合わせごとに、同意した条件のバージョンを示すダイジェスト、日時、同意した画面のみを記録します。作者には送信されません。原文は Licenses フォルダーで再度確認できます。

Microsoft Windows SDK ライセンス
{0}
再配布可能なファイルの一覧
{1}
WebView2 のプライバシー
{2}";
    }
}
