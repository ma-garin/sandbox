# CURRENT_STATE.md

## プロジェクト名
aidd-assurance-gui（AI開発 品質保証PMO ブラウザ版）

## 最終更新
2026-12-29

## 現在のフェーズ
やること49件への対応を統合した。残りは実APIでの動作（3・40）、実案件のファイルの取込み（4）、タグからの配布物の作成（48）。人の審査と取込みの決裁を待っている。

## 直近の完了タスク
- 保存先に IndexedDB を追加し、一括の控え・復元、取消しとやり直し、全データの消去、通信の禁止（CSP）を加えた（版 1.1.0）
- 判定に、読み取れない要求文の人の選択、該当なしの申告、しきい値の変更、AI固有の品質を加えた
- .xls・.doc・文字の入ったPDFと、Jira・Redmine・TestRail の書き出しの取込み
- 版と変更履歴、証跡の照合、会議と催促、指摘一覧の一括編集と並べ替え、品質特性の網羅表、AI指針との対応表、報告書の設定と英語出力、用語一覧
- 「AIの分析」の画面（AI版との受渡しを1ファイルずつにした）
- 依存部品の固定と検査、欠陥注入の分割実行、判定の突き合わせ、自己照合に入れる再現試験と切戻しなどの記録

## 試験の結果
- 全試験1,115件と速さの試験3件が、Linux の Chromium・Firefox・WebKit と Windows の Chromium で合格（GitHub Actions）。macOS の Chromium・WebKit の結果は、GitHub Actions の最後の実行を見る
- 判定処理への欠陥注入586件: 検出584、等価2、未検出0（`quality/mutation.json`）
- JavaScript版とPython版の判定の突き合わせ: 差なし（GitHub Actions の compare）
- 自己照合（`quality/RESULT.md`）: 必須試験88/88。再現試験・依存部品・切戻しの3条件は成立。勧告は「出荷保留」（独立した審査、残留リスクの受容者と期限などの記録がないため）

## 確かめていないこと
- AI版は実APIで動かしていない
- タグの push から配布物を作る処理は、まだ一度も動かしていない（梱包の手順だけ、仮のSBOMで手元で確かめた）
- Jira と TestRail の日本語版の書き出し
- Word・Excel の製品版で作った日本語の .doc・.xls
- AI指針との対応表の、原典の本文との照合
- Safari の製品版、スマートフォンの実機、日本語版 Windows の実機
- 保存が別のタブに届かない場合の、実際の WebKit での動き

## 次のタスク（最優先）
1. 依頼者が `docs/CHECK.md` の手順で画面を操作し、要求（`quality/plan.json`、`quality/plan-add.json`、`quality/plan-3.json`）と合っているか確かめる
2. 実案件の Excel・Word・課題管理ツールの書き出しを取り込み、列の対応付けを確かめる
3. OpenAI版とADK版を実APIで動かし、質・費用・時間を測って上限値を見直す（APIキーが要る）
4. AI指針との対応表を原典と照合する

## 未解決の判断待ち事項
- mainへの取込み（決裁者: 依頼者）
- 必須一覧の確定日が基準日より後でも成立とする扱いの可否（`quality/DEVELOPMENT.md` の例外の表。固定した必須試験 TG72 に合わせている）
- 残留リスクの受容（`quality/evidence.json`）

## 既知の問題・技術的負債
- 要求文から拒否の条件を読み取れないことがある。読み取れない文は画面に並べ、人が選ぶまで「未確認」とする。表の取込み先は、見出しから決まらないことがある。値は `quality/DEVELOPMENT.md` にある
- 協力会社・課題・リスクなどの一覧を参照も含めて消した案件は、項目からは欠けを検出できない。「未確認」と申告で人が確かめる
- TestRail の書き出しには対象版がないため、取込みのときに1回入力する
- `src/engine.js` は1行が長い

## 重要な設計決定
- 判定は `src/engine.js` の純粋関数だけで行い、AIと画面は判定を変えられない
- 読み取れない値は「不明」とし、合格に数えない
- `aidd-assurance-openai/` と `aidd-assurance-adk/` は同じ規則をPythonで持つ。フォルダ間の依存は作らない

## セッション開始時の指示テンプレート
```
aidd-assurance-gui/AGENTS.md と CURRENT_STATE.md を読んでから作業する。
quality/plan.json・quality/plan-add.json・quality/plan-3.json の必須試験は変えない。終わったら npm run check、npm test、npm run quality を実行する（自己照合の記録の作り直しは README の「開発と試験」）。
```
