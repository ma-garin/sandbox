# FoldMirror

Galaxy Z Fold8 Ultra の画面を Galaxy Tab A9+ に表示して操作する Android アプリ。
Fold8 側の準備用に「FoldMirror 設定」アプリ（`FoldMirrorSettings.apk`）がある（なくても接続はできる）。

## ダウンロード

- タブレット用：[FoldMirror.apk](https://github.com/ma-garin/sandbox/raw/claude/foldmirror-dist/FoldMirror.apk)
- Fold8 用（設定アプリ）：[FoldMirrorSettings.apk](https://github.com/ma-garin/sandbox/raw/claude/foldmirror-dist/FoldMirrorSettings.apk)

## 使い方

### 1. タブレット：アプリを入れる

1. 設定 → セキュリティおよびプライバシー → 自動ブロッカー を OFF
2. `FoldMirror.apk` を開き、「この提供元を許可」してインストール
3. 自動ブロッカーを ON に戻す

### 2. Fold8：ワイヤレスデバッグを ON（初回の準備）

1. 設定 → 端末情報 → ソフトウェア情報 → 「ビルド番号」を7回タップ
2. 設定 → 開発者向けオプション → ワイヤレスデバッグ を ON
   - グレーで押せないときは、Fold8 の自動ブロッカーを OFF

### 3. ペア設定（初回のみ）

1. Fold8：「ペア設定コードによるペア設定」を開いたままにする
2. タブレット：6桁のコードを入れて「ペア設定する」

### 4. 接続

タブレットの「接続する」を押す。2回目以降は 4 だけ。
Fold8 の再起動や Wi-Fi の切り替えでワイヤレスデバッグは OFF になるので、ON に戻す。

## Fold8 側の設定アプリ

- 状態の確認と、端末情報・開発者向けオプションへのジャンプ
- タブレットと一度つながると使える：ワイヤレスデバッグのワンタップ切替、クイック設定のボタン、
  ペア設定を7日で解除しない設定
- 一度つながると使える理由：接続時にタブレットがこのアプリへ `WRITE_SECURE_SETTINGS` 権限を付ける

## 操作

| 操作 | 方法 |
|---|---|
| タップ・スワイプ・ピンチ | 映像を直接触る |
| 日本語入力 | 「文字入力」→ 入力して「送信」（Fold8 の入力欄に貼り付け） |
| 戻る・ホーム・履歴・通知・音量・電源 | 右側のボタン |
| Fold8 の画面だけ消す | 「画面OFF」 |
| 終了 | 「切断」 |

## 制約

- 画面保護のあるアプリ（銀行・動画配信の一部）は黒く表示される
- 使わないときは Fold8 のワイヤレスデバッグを OFF。公衆 Wi-Fi では使わない
- APK の署名が変わった版に入れ替えるときは、一度アンインストールする

## 構成

- [scrcpy](https://github.com/Genymobile/scrcpy) v5.2 の公式サーバー（Apache-2.0）を ADB で送って起動
- ADB 接続：[libadb-android](https://github.com/MuntashirAkon/libadb-android) 3.1.1（接続が固まる競合を直して取り込み。`third_party/libadb-android`）
- 映像 H.264（長辺1600px・60fps・8Mbps）、音声 PCM 48kHz

## ビルドと検証

GitHub Actions（`.github/workflows/foldmirror.yml`）で、単体テスト → APK 作成 →
タブレット型エミュレータで E2E（映像受信・タップ・日本語入力・ホームボタン・6桁コードのペア設定・ワイヤレス接続）を実行し、
結果を `claude/foldmirror-dist` ブランチに置く。
