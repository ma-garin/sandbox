# AGENTS.md — aidd-assurance-gui

> 共通規約は親フォルダの `sandbox/AGENTS.md` を参照。

## このプロジェクトの概要

AIを使う開発案件の品質保証とPMOを支援する単一HTMLのツール。APIキー不要。

## 対象ファイル

```
aidd-assurance-gui/
├── index.html            # 配布物。直接編集しない（build.mjs が作る）
├── build.mjs             # src/ と data/ を1ファイルにまとめる
├── src/engine.js         # 判定処理。画面・通信・時刻に依存しない純粋関数
├── src/io.js             # ファイルの読込みと書出し
├── src/report.js         # 報告書とPMOエージェントの応答
├── src/samples.js        # 架空の案件3件
├── src/lib/              # 何にも依存しない部品（旧形式とPDFの読取り、保存先、ハッシュなど）
├── src/mod/              # 判定・入出力・報告書を使う機能（履歴、証跡、会議、網羅表、対応表、AIの受渡しなど）
├── src/ui/*.js *.css     # 画面。番号順につないで1つの範囲にする
├── src/style.css template.html
├── data/catalog.json     # 判定規則（診断設問・関門・役割・事例・しきい値）
├── data/standards.json   # AI指針との対応表
├── data/golden*.json     # 計算例。期待値を実装に合わせて変えない
├── test/                 # 試験。test/tools/ は突合せと測定の道具
├── tools/supply.py       # 依存部品の検査（3フォルダで同じ内容）
└── quality/              # 要求・必須試験・実行結果・開発の記録と、自己照合の道具
```

## 対象外ファイル

- `quality/plan.json`・`quality/plan-add.json`・`quality/plan-3.json` の必須試験は、依頼者の承認なしに削除・緩和しない。

## 画面の足し方

- `src/ui/*.js` は番号順につないで同じ範囲になる。`import` は `01-parts.js` にまとめ、他の画面の追加は新しいファイルで `ACT`・`FORM`・`V`・`NAV` に足す。`90-start.js` より前の番号にする。
- `src/lib`・`src/mod` のファイルは `build.mjs` が自動で拾う。`import` は既存と同じ1行の形だけを変換できる。
- 案件データに項目を足すときは、項目のない古い案件で止まらないこと、書き出して取り込み直しても残ること、Python版が読んでも止まらないことを試験する。記録だけの項目は `common/handoff.py`（両版）と `src/mod/aifindings.js` の入力ハッシュから除く項目もそろえる。

## 使用技術・制約

- 外部ライブラリと外部通信を使わない。画面の値は必ず `html` テンプレートで文字として出力する。データは元のオブジェクトを変えずに作り直す。
- 同じ画面の描き直しは、前に描いた内容と比べて変わった部品だけを入れ替える（`src/ui/31-render.js` の `draw`）。描いた後に画面の部品を直接書き換える欄は、`APART` に足す。
- 幅360〜1440pxで画面全体が横にはみ出さない。押せる部品には名前を付ける。
- 判定を変えるときは `data/golden.json`・`data/golden-add.json`・`data/golden-3.json` の計算例と必須試験をすべて通し、`aidd-assurance-openai/`・`aidd-assurance-adk/` の `assurance/engine.py` にも同じ変更を入れる。
- `engine.js` 以外の `src/` の JavaScript は Prettier 3.10.3（`--single-quote --print-width 140 --embedded-language-formatting=off`）で整形する。`engine.js` は `test/mutation.mjs` が文の並びを照合するため、整形しない。

## 試験の動かし方と注意

- 準備と全試験の手順は `README.md` の「開発と試験」。一部だけなら `node --test --test-concurrency=2 test/<ファイル>`。
- 画面試験は `index.html` を開くので、`src/` を変えたら先に `node build.mjs` を実行する。
- 一部の試験は Python を起動し、隣の `aidd-assurance-openai/` の共通部品を使う。Python は環境変数 `PYTHON` で指定する。
- 性能の試験は端末がほかの処理で塞がると不合格になり得る。単独で動かして確かめる。
- `engine.js` を変えたら `node test/mutation.mjs` で `quality/mutation.json` を作り直す。
- 対象版が変わると `quality/` の実行記録は使われない。作り直す順は `README.md` の「開発と試験」。

## 現在のタスク

→ `CURRENT_STATE.md` を参照
