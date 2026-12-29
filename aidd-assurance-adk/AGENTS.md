# AGENTS.md — aidd-assurance-adk

> 共通規約は親フォルダの `sandbox/AGENTS.md` を参照。
> このファイルにはプロジェクト固有の情報のみ記載する。

---

## このプロジェクトの概要

AI駆動開発の案件を判定処理で判定し、Google ADK のエージェントが解釈と決裁事項の案を加えて報告書を作る。

## 対象ファイル

```
aidd-assurance-adk/
├── assurance/            判定処理と同梱データ（決定的。AIなし）
├── common/               OpenAI版と同じ内容を保つ部品（終了コード、所見データ、伏せる語、費用、記録、再開、一括、評価）
├── pmo_agent/
│   ├── cli.py            コマンドライン
│   ├── agent.py          対話用の root_agent と app（adk web / adk run）
│   ├── workflow.py       一括分析の Workflow と実行
│   ├── case.py           判定の実行、AIに渡す範囲、専門担当の分担
│   ├── tools.py          読取り専用の道具
│   ├── prompts.py        指示文
│   ├── schemas.py        AIの出力の型
│   ├── plugin.py         伏せ字、道具の制限、トークン上限、記録
│   ├── verify.py         AIの出力の照合
│   ├── report.py         報告書と所見データ
│   ├── evaluate.py       所見の質と注入への耐性の評価
│   ├── redact.py         認証情報らしい文字列の検出
│   ├── models.py         モデルの接続
│   └── settings.py       環境変数の設定
├── tests/                gemini_server.py が模擬サーバー
└── quality/              plan.json が要求と必須試験、RESULT.md が直近の結果、DEVELOPMENT.md が開発の記録
```

## 対象外ファイル

- `quality/plan.json`、`assurance/data/golden.json`、`assurance/data/golden-add.json`、`assurance/data/golden-3.json`: 期待値。実装に合わせて変えない
- `assurance/` と `common/`: OpenAI版と同じ内容を保つ。片方だけを直さない
- `.env`: 読まない、コミットしない

## 使用技術・制約

- Python 3.13、google-adk 2.17.1、google-genai 3.12.0。版は `requirements.txt` で固定
- `SequentialAgent`・`ParallelAgent` は非推奨のため使わない。`google.adk.workflow` を使う
- 道具は読取り専用だけ。承認・出荷・書込みの道具を足さない
- 勧告・充足率・件数・重大度は `assurance/` の値だけを使う。AIの値で上書きしない
- AIに渡す項目を増やすときは `case.py` で項目名を列挙し、`--show-input` に出ることを確かめる
- 試験は模擬サーバーにつなぐ。SDK を差し替えない。実APIとキーを試験で使わない
- ほかのプロジェクトのフォルダのコードを import しない

## 現在のタスク

→ `CURRENT_STATE.md` を参照
