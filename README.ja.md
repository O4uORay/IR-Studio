<h1 align="center"><img src="docs/images/ir.png" width="44" alt="" align="absmiddle"> IR Studio</h1>

<p align="center"><a href="README.md">简体中文</a>　·　<a href="README.en.md">English</a>　·　<a href="README.zh-Hant.md">繁體中文</a>　·　<strong>日本語</strong></p>

<p align="center">
  <strong>素材を整理し、作品をつくるためのワークスペース</strong><br>
  写真、動画、音楽を一か所で管理。気づいたことをメモし、集めた素材で作品を作れます。
</p>

<p align="center"><strong>安定版 1.2.2</strong> · Windows x64 · 無料で利用可能 · ソースコード公開 · 简体中文 / English / 繁體中文 / 日本語</p>

<p align="center">
  <a href="https://github.com/O4uORay/IR-Studio/releases/download/v1.2.2/IR-Studio-Setup-1.2.2-x64.exe"><strong>インストーラー版 (.exe)</strong></a> ·
  <a href="https://github.com/O4uORay/IR-Studio/releases/download/v1.2.2/IR-Studio-Portable-1.2.2-x64.zip"><strong>ポータブル版 (.zip)</strong></a> ·
  <a href="https://o4uoray.github.io/IR-Studio/?lang=ja">公式サイト</a> ·
  <a href="docs/USER-GUIDE.ja.md">ユーザーガイド</a> ·
  <a href="#new-12">新機能を見る</a>
</p>

![IR Studio · Mellow](docs/images/gallery-en.jpg)

<a id="preview-12"></a>
<a id="new-12"></a>

## 1.2.2 の変更点 · エディターの外観

ギャラリーは明るく、タイムラインは暗く。IR Cut と IR Prism で外観を個別に設定し、次回も同じ設定で使えます。初期設定はどちらもダークです。旧版の Prism で選んだ設定は引き継がれます。

左上のエディター名から「外観」を開き、「IR Studio に合わせる」「ライト」「ダーク」のいずれかを選びます。右上の太陽や月のアイコンを押すと、ライトまたはダークに固定されます。 [エディターの外観と更新手順](docs/USER-GUIDE.ja.md#new-12)

### 1.2.1 の主な変更点

Windows 版のアイコンが紫のしっぽの白猫に変わりました。右側のインスペクターとギャラリーが一緒に動きます。メモや歌詞をスクロールしても、ギャラリーの位置は変わりません。

本棚で IR Studio ユーザーガイドを開き、言語を選ぶか、目次から ComfyUI の章に移動してください。未編集の旧版ガイドには新しい説明が表示されます。編集した本や書き込んだ内容はそのまま残ります。 [本棚とインスペクター](docs/USER-GUIDE.ja.md#new-12)

_一部の画像は旧バージョンの英語画面です。_

<table>
  <tr>
    <td align="center" width="50%"><a href="https://youtu.be/3Efi1UPnhBc"><img src="docs/images/window-seat.jpg" alt="Window Seat · レコードプレーヤーと歌詞"></a></td>
    <td align="center" width="50%"><a href="https://youtu.be/TLhjMbZb0RM"><img src="docs/images/sunbound.jpg" alt="Sunbound · 公式リリース映像"></a></td>
  </tr>
  <tr>
    <td align="center" width="50%">Window Seat · レコードプレーヤーと歌詞</td>
    <td align="center" width="50%">Sunbound · 公式リリース映像</td>
  </tr>
</table>

2 本の映像はどちらも YouTube でご覧いただけます（各 50 秒）。製品デモにはアニメーションによる演出が含まれます。

## ComfyUI の生成情報を確認

画像、動画、音声に埋め込まれた ComfyUI の生成情報を端末上で読み取り、右側のインスペクターに表示します。 [操作方法を見る](docs/USER-GUIDE.ja.md#comfy)

## 素材を整理して探す

フォルダーやアルバムで素材を分類できます。画像を選ぶと、右側にサイズや色が表示されます。タグやメモを付けておくと、保存先が違っても、同じ旅の写真やポスターをまとめて探せます。

<table>
  <tr>
    <td align="center" width="50%"><a href="docs/images/inspector-en.jpg"><img src="docs/images/inspector-en.jpg" alt="色・タグ・メモの確認"></a></td>
    <td align="center" width="50%"><a href="docs/images/search-en.jpg"><img src="docs/images/search-en.jpg" alt="タグで検索"></a></td>
  </tr>
  <tr>
    <td align="center" width="50%">色・タグ・メモの確認</td>
    <td align="center" width="50%">タグで検索</td>
  </tr>
</table>

### 同じライブラリを 3 つのテーマで表示

<table>
  <tr>
    <td align="center" width="33%"><a href="docs/images/gallery-en.jpg"><img src="docs/images/gallery-en.jpg" alt="Mellow"></a></td>
    <td align="center" width="33%"><a href="docs/images/obsidian-en.jpg"><img src="docs/images/obsidian-en.jpg" alt="Obsidian"></a></td>
    <td align="center" width="33%"><a href="docs/images/sakura-en.jpg"><img src="docs/images/sakura-en.jpg" alt="Sakura"></a></td>
  </tr>
  <tr>
    <td align="center" width="33%">Mellow</td>
    <td align="center" width="33%">Obsidian</td>
    <td align="center" width="33%">Sakura</td>
  </tr>
</table>

## 閲覧から編集へ

画像はライブラリに登録せずに開けます。IR Snap で画面の一部を切り取り、IR Prism でトリミングや色調補正、文字とレイヤーの編集ができます。

<table>
  <tr>
    <td align="center" width="50%"><a href="docs/images/viewer-en.jpg"><img src="docs/images/viewer-en.jpg" alt="画像ビューアー"></a></td>
    <td align="center" width="50%"><a href="src/RI.DesktopHost/Assets/Guide/en-prism-2.jpg"><img src="src/RI.DesktopHost/Assets/Guide/en-prism-2.jpg" alt="IR Prism · レイヤーと色調補正"></a></td>
  </tr>
  <tr>
    <td align="center" width="50%">画像ビューアー</td>
    <td align="center" width="50%">IR Prism · レイヤーと色調補正</td>
  </tr>
</table>

動画の再生中はエピソード、音声トラック、字幕を切り替えられます。気に入ったフレームを Prism に送ったり、IR Cut でクリップを分割して音量や字幕を調整したりできます。

<table>
  <tr>
    <td align="center" width="50%"><a href="docs/images/series-en.jpg"><img src="docs/images/series-en.jpg" alt="動画再生とエピソードの選択"></a></td>
    <td align="center" width="50%"><a href="src/RI.DesktopHost/Assets/Guide/en-cut-2.jpg"><img src="src/RI.DesktopHost/Assets/Guide/en-cut-2.jpg" alt="IR Cut · タイムライン"></a></td>
  </tr>
  <tr>
    <td align="center" width="50%">動画再生とエピソードの選択</td>
    <td align="center" width="50%">IR Cut · タイムライン</td>
  </tr>
</table>

## 本棚、ノート、スケッチブック

旅の写真と文章を一冊の本にまとめたり、参考画像をタスクリストの横に置いたりできます。[スケッチブック](docs/USER-GUIDE.ja.md#draw)ではブラシとレイヤーを使って絵を描けます。

<table>
  <tr>
    <td align="center" width="50%"><a href="docs/images/bookshelf-en.jpg"><img src="docs/images/bookshelf-en.jpg" alt="本棚と表紙"></a></td>
    <td align="center" width="50%"><a href="docs/images/notebook-en.jpg"><img src="docs/images/notebook-en.jpg" alt="ノートとタスク"></a></td>
  </tr>
  <tr>
    <td align="center" width="50%">本棚と表紙</td>
    <td align="center" width="50%">ノートとタスク</td>
  </tr>
</table>

### 音楽の再生とスマートフォンからの取り込み

ローカルの楽曲を整理して再生キューを作り、ミニプレーヤーとレコードプレーヤーを切り替えられます。[Phone](docs/USER-GUIDE.ja.md#phone) と IR Sync で Android のアルバムを選んで取り込めます。

![IR Music](docs/images/music-en.jpg)

## インストールと使い方

Windows 10 バージョン 2004 以降の x64 環境に対応しています。Windows 版はコード署名を行っていないため、発行元が不明と表示される場合があります。[公式リリース](https://github.com/O4uORay/IR-Studio/releases/tag/v1.2.2)からダウンロードし、SHA256SUMS.txt で照合してください。

- **インストーラー版** · 通常のアンインストールではデータを残します。完全に削除するとインストール先の全ファイルが消去されるため、個人ファイルは事前に移動してください。
- **ポータブル版** · 書き込み可能なフォルダーにすべて展開します。IR.Portable.ini と付属ファイルを残し、IR.exe を起動します。初回起動時にコンポーネントの利用条件に同意すると、同じ場所の Data フォルダーにライブラリが作成されます。
- **実行環境** · Ctrl+, で環境設定を開き、アプリ情報で WebView2 と Visual C++ を確認します。動画編集や形式変換には FFmpeg と FFprobe が別途必要です。

[ユーザーガイド](docs/USER-GUIDE.ja.md) · [変更履歴](CHANGELOG.md) · [Windows コンポーネント](docs/WINDOWS-DISTRIBUTION.md)

## プライバシー、セキュリティ、ライセンス

非公開アルバムは素材を非表示にする機能で、暗号化は行いません。Android 用の IR Sync 1.2.1 は暗号化されていない HTTP を使います。信頼できる LAN 内でのみペアリングしてください。移行前にバックアップを取り、プロジェクトの共有や報告の前に元画像、非表示のレイヤー、個人情報を確認してください。

独自のソースコードには [Apache 2.0 と Commons Clause 1.0](LICENSE) が適用されます。通常の商用作品の制作に追加料金やクレジット表記は必要ありません。アートワーク、ブランド、サードパーティ製コンポーネントには別の条件が適用されます。

[商用利用](docs/legal/COMMERCIAL.md) · [アートワーク](docs/legal/ASSETS.md) · [第三者の権利表記](docs/THIRD-PARTY-NOTICES.md) · [プライバシー](docs/PRIVACY.txt) · [セキュリティ報告](.github/SECURITY.md)

<details>
<summary>ビルドと開発への参加</summary>

ビルドには外部リソースが 6 点必要です。APK、モデルの重み、推論ライブラリはリポジトリに含まれません。

[ビルド手順](docs/BUILD.en.md) · [外部リソース](eng/inputs.json) · [コントリビューション](.github/CONTRIBUTING.md) · [コンポーネント](docs/legal/COMPONENTS.md)

</details>

---

Designed & Developed by **Ray** · [O4uO127@gmail.com](mailto:O4uO127@gmail.com) · Copyright © 2026 Ray
