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
├── src/ui.js style.css template.html
├── data/catalog.json     # 判定規則（診断設問・関門・役割・事例）
├── data/golden.json      # ガイドの計算例32件。期待値を実装に合わせて変えない
├── test/                 # 試験
└── quality/              # 要求・必須試験・実行結果・開発の記録
```

## 対象外ファイル

- `quality/plan.json` の必須試験は、依頼者の承認なしに削除・緩和しない。

## 使用技術・制約

- 外部ライブラリと外部通信を使わない。画面の値は必ず `html` テンプレートで文字として出力する。
- 判定を変えるときは `data/golden.json` の計算例と必須試験30件をすべて通す。
- `engine.js` を変えたら、`aidd-assurance-openai/` と `aidd-assurance-adk/` の `assurance/engine.py` に同じ変更が要るか確かめる。

## 現在のタスク

→ `CURRENT_STATE.md` を参照
