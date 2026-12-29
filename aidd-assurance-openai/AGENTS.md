# AGENTS.md — aidd-assurance-openai

> 共通規約は親フォルダの `sandbox/AGENTS.md` を参照。
> このファイルにはプロジェクト固有の情報のみ記載する。

---

## このプロジェクトの概要

AI開発案件の判定結果を、OpenAI Agents SDK の4担当と統括が読み解き、報告書と所見データにする。

## 対象ファイル

```
aidd-assurance-openai/
├── assurance/            判定処理と標本（AIなし）。ほかの2アプリと同じ内容
├── pmo_agents/
│   ├── __main__.py       コマンド行
│   ├── config.py         環境変数と上限
│   ├── redact.py         認証情報の伏せ字
│   ├── views.py          担当ごとに渡すデータの切出し
│   ├── tools.py          読取り専用の道具
│   ├── models.py         AIの出力の型
│   ├── team.py           エージェントの定義と指示文
│   ├── runner.py         実行、上限、失敗の扱い
│   ├── verify.py         AIの出力と判定結果の照合
│   ├── report.py         報告書と所見データ
│   ├── evaluate.py       eval コマンド。所見の採点と注入の評価
│   └── preview.py        --show-input の表示
├── common/               ADK版と同じ内容の部品（終了コード、所見データ、受渡し、伏せる語、費用、記録、再開、一括、評価）。使い方は common/__init__.py
├── tests/                test_required.py が必須試験、mock_openai.py が模擬サーバー
├── tools/                依存部品の検査
└── quality/              plan.json が必須試験の一覧、RESULT.md が直近の結果、DEVELOPMENT.md が開発の記録、*.py が自己照合の道具
```

## 対象外ファイル

- `quality/plan.json`、`assurance/data/golden.json`、`assurance/data/golden-add.json`、`assurance/data/golden-3.json`: 先に固定した期待値。実装に合わせて書き換えない。
- `assurance/`: ブラウザ版の判定処理の移植。変えるときは3アプリをそろえる。

## 使用技術・制約

- Python 3.13、`openai-agents` 0.30.0（Responses API）。版は `requirements.txt` と `requirements.lock` で固定。
- 勧告・充足率・件数・重大度は `assurance/` の値だけを使う。AIの出力で上書きしない。
- 道具は読取り専用。承認・出荷・書込みの道具を足さない。
- 送るデータを増やすときは `views.py` だけを変え、`--show-input` に出ることを確かめる。
- APIキーは環境変数からだけ受け取る。例外の本文は報告書や画面に出さない。
- 試験を減らさない。SDK を差し替えず、模擬サーバーに HTTP でつないで確かめる。

## 試験の動かし方と注意

- `pip install --require-hashes -r requirements-dev.lock` の後、`pytest && ruff check . && mypy`。一部だけなら `pytest tests/<ファイル>`。
- `common/` の共通の取り決めの試験は `common/tests/` にあり、`tests/` から動かす。
- `tools/` は3フォルダで同じ内容を保つ。`assurance/` と `common/` はOpenAI版とADK版で同じ内容を保つ（CI が比べる）。
- 終了コードは `common/exitcodes.py` の値を使う。
- 依存部品を変えるときは `requirements*.txt` と `requirements*.lock` をそろえる。
- 対象版が変わると `quality/` の実行記録は使われない。作り直す順は `README.md` の「開発と試験」。

## 現在のタスク

→ `CURRENT_STATE.md` を参照
