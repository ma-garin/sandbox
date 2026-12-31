# AGENTS.md — foldmirror

> 共通規約は親フォルダの `sandbox/AGENTS.md` を参照。

## このプロジェクトの概要

タブレットから Android スマホをミラーリング・操作するアプリ。

## 対象ファイル

```
foldmirror/
├── app/src/main/java/...  接続画面・操作画面・scrcpy クライアント
├── helper/                Fold8 側の設定アプリ
├── app/src/test/          操作メッセージの単体テスト
├── app/src/androidTest/   エミュレータ E2E
└── fetch-server.sh / ci-e2e.sh / ci-publish.sh
```

## 使用技術・制約

- Java（UI はフレームワーク標準のみ）、minSdk 30
- scrcpy サーバーの版（`fetch-server.sh` と `ScrcpySession.SERVER_VERSION`）とプロトコル実装は必ず揃える

## 現在のタスク

→ `CURRENT_STATE.md` を参照
