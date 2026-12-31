namespace IRSnap;

internal static partial class NativeStrings
{
    private static void AddTemplates(Dictionary<string, Translation> rows)
    {
        rows.Add("IR 为保护现有数据，已停止启动。\n\n{0}\n\n原数据库不会被自动覆盖。请检查数据目录和备份目录后重试。", new("IR stopped to protect existing data.\n\n{0}\n\nYour database is safe. Check data and backup folders.", "IR 為保護現有資料，已停止啟動。\n\n{0}\n\n原資料庫不會被自動覆蓋。請檢查資料目錄和備份目錄後重試。", "データを保護するため起動を停止しました。\n\n{0}\n\n元のデータベースは変更されません。保存先とバックアップをご確認ください。"));
        rows.Add("IR 启动失败。\n\n{0}\n\n详细信息已写入启动日志。", new("IR startup failed.\n\n{0}\n\nSee the startup log for details.", "IR 啟動失敗。\n\n{0}\n\n詳細資訊已寫入啟動日志。", "IR を起動できません。\n\n{0}\n\n詳細は起動ログをご覧ください。"));
        rows.Add("旧数据已复制并通过完整性校验。\n\n新数据目录：\n{0}\n\n", new("Data copied and verified.\n\nNew folder\n{0}\n\n", "舊資料已複製並通過完整性校驗。\n\n新資料目錄：\n{0}\n\n", "データをコピーして検証しました。\n\n新しい保存先\n{0}\n\n"));
        rows.Add("迁移安全备份：\n{0}\n\n旧数据目录保持不变。", new("Backup\n{0}\n\nOriginal folder kept.", "遷移安全備份：\n{0}\n\n舊資料目錄保持不變。", "移行前のバックアップ\n{0}\n\n元のフォルダーは保持されます。"));
        rows.Add("图片与视频|{0};{1}|图片|{0}|视频|{1}", new("Images and videos|{0};{1}|Images|{0}|Videos|{1}", "圖片與影片|{0};{1}|圖片|{0}|影片|{1}", "画像と動画|{0};{1}|画像|{0}|動画|{1}"));
        rows.Add("图片|{0}|所有文件|*.*", new("Images|{0}|All files|*.*", "圖片|{0}|所有檔案|*.*", "画像|{0}|すべてのファイル|*.*"));
        rows.Add("图片文件|{0}", new("Images|{0}", "圖片檔案|{0}", "画像|{0}"));
        rows.Add("缺少歌曲信息字段：{0}", new("Missing track field · {0}", "缺少歌曲資訊字段：{0}", "曲情報の項目がありません：{0}"));
        rows.Add("移入系统回收站失败（错误码 {0}）：{1}", new("Recycle Bin error {0} · {1}", "移入資源回收筒失敗（錯誤碼 {0}）：{1}", "ごみ箱に移動できませんでした（エラー {0}）：{1}"));
        rows.Add("未知操作：{0}", new("Unknown operation · {0}", "未知操作：{0}", "不明な操作：{0}"));
        rows.Add("缺少参数：{0}", new("Missing argument · {0}", "缺少參數：{0}", "引数がありません：{0}"));
        rows.Add("缺少布尔参数：{0}", new("Missing Boolean · {0}", "缺少布爾參數：{0}", "真偽値を指定してください：{0}"));
        rows.Add("参数必须大于 0：{0}", new("Value must be positive · {0}", "參數必須大于 0：{0}", "0 より大きい値を指定してください：{0}"));
        rows.Add("IR Studio 为保护现有数据已停止启动：{0}", new("IR stopped to protect your data · {0}", "IR Studio 為保護現有資料已停止啟動：{0}", "データを保護するため起動を停止しました：{0}"));
        rows.Add("IR Studio 启动失败：{0}", new("IR startup failed · {0}", "IR Studio 啟動失敗：{0}", "IR Studio を起動できません：{0}"));
        rows.Add("无效的{0}标识。", new("Invalid {0} ID.", "無效的{0}標識。", "{0} の ID が無効です。"));
        rows.Add("生成 GIF 调色板失败：{0}", new("GIF palette failed · {0}", "產生 GIF 調色板失敗：{0}", "GIF パレットを作成できません：{0}"));
        rows.Add("导出 GIF 失败：{0}", new("GIF export failed · {0}", "匯出 GIF 失敗：{0}", "GIF を書き出せません：{0}"));
        rows.Add("FFprobe 解析视频失败：{0}", new("FFprobe failed · {0}", "FFprobe 解析影片失敗：{0}", "FFprobe で動画を解析できません：{0}"));
        rows.Add("FFmpeg 视频导出失败 (exit={0})：{1}", new("FFmpeg failed ({0}) · {1}", "FFmpeg 影片匯出失敗 (exit={0})：{1}", "FFmpeg の書き出しに失敗しました（終了コード {0}）：{1}"));
        rows.Add("外部命令执行超时：{0}", new("Timed out · {0}", "外部命令執行超時：{0}", "外部コマンドがタイムアウトしました：{0}"));
        rows.Add(" ADB 退出码 {0}。", new(" ADB exit code {0}.", " ADB 結束碼 {0}。", " ADB 終了コード {0}。"));
        rows.Add("请输入手机显示的 IP:{0}端口。IPv6 地址请使用 [地址]:端口。", new("Enter the IP and {0} port. For IPv6 use [address]:port.", "請輸入手機顯示的 IP:{0}端口。IPv6 地址請使用 [地址]:端口。", "端末の IP と{0}ポートを入力してください。IPv6 は [アドレス]:ポート の形式です。"));
        rows.Add("{0} · {1} 已被其他程序（或旧版 IR Snap）占用，请关闭占用程序或在 设置 → 截图与贴图 中更换/重试。", new("{0} · {1} is in use. Change it or retry in Preferences → Capture & pin.", "{0} · {1} 已被其他程式（或舊版 IR Snap）佔用，請關閉佔用程式或在 設定 → 截圖與貼圖 中更換/重試。", "{0} · {1} は使用中です。「設定 → キャプチャとピン」で変更するか再試行してください。"));
        rows.Add("{0} · {1} 注册失败（Win32={2}），请更换组合或重试。", new("{0} · {1} failed (Win32 {2}). Retry or choose another combination.", "{0} · {1} 注冊失敗（Win32={2}），請更換組合或重試。", "{0} · {1} の登録に失敗しました（Win32={2}）。変更するか再試行してください。"));
        rows.Add("{0} · 系统保留键，请换组合", new("{0} · Reserved shortcut", "{0} · 系統保留鍵，請換組合", "{0} · システムの予約キーです"));
        rows.Add("{0} · 请加 Ctrl 或 Alt，避免占用输入键", new("{0} · Include Ctrl or Alt", "{0} · 請加 Ctrl 或 Alt，避免佔用輸入鍵", "{0} · Ctrl または Alt を含めてください"));
        rows.Add("{0} 与 {1} 重复，请改绑或禁用其中之一", new("{0} conflicts with {1}. Reassign or disable one.", "{0} 與 {1} 重復，請改綁或禁用其中之一", "{0} と {1} が重複しています。どちらかを変更または無効にしてください"));
        rows.Add("{0} {1} ms 成功", new("{0} {1} ms OK", "{0} {1} ms 成功", "{0} {1} ms 成功"));
        rows.Add("已复制色值 {0}", new("Copied {0}", "已複製色值 {0}", "色をコピーしました：{0}"));
        rows.Add("\n\n另外还检测到：\n{0}\n本次不会处理这些目录。", new("\n\nAlso found:\n{0}\nThese folders will not be changed.", "\n\n另外還檢測到：\n{0}\n本次不會處理這些目錄。", "\n\n次のフォルダーも見つかりました。\n{0}\n今回は変更しません。"));
        rows.Add("检测到旧版 IR Studio 数据库：\n{0}\n\n新版本将使用独立数据目录：\n{1}\n\n选择“是”：复制并校验旧数据，旧目录和旧数据库保持不变。\n选择“否”：本次继续使用旧目录，下次启动时再次询问。\n选择“取消”：退出，不创建或修改数据库。\n\n", new("An earlier IR Studio database was found:\n{0}\n\nNew data folder:\n{1}\n\nYes: Copy and verify the data. Keep the original folder unchanged.\nNo: Use the previous folder for now and ask again next time.\nCancel: Quit without creating or modifying a database.\n\n", "檢測到舊版 IR Studio 資料庫：\n{0}\n\n新版本將使用獨立資料目錄：\n{1}\n\n選擇“是”：複製並校驗舊資料，舊目錄和舊資料庫保持不變。\n選擇“否”：本次繼續使用舊目錄，下次啟動時再次詢問。\n選擇“取消”：結束，不創建或修改資料庫。\n\n", "以前の IR Studio データベースが見つかりました。\n{0}\n\n新しい保存先\n{1}\n\n「はい」データをコピーして検証します。元のフォルダーは保持されます。\n「いいえ」今回は元のフォルダーを使用し、次回の起動時に再度確認します。\n「キャンセル」データベースを作成・変更せずに終了します。\n\n"));
    }
}
