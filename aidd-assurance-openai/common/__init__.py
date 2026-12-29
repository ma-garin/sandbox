"""OpenAI版とADK版で同じ内容にする部品。標準ライブラリだけを使い、SDKと assurance/ には依存しない。

両版の common/ は完全に同じ内容を保つ（`diff -r` で確かめる）。

exitcodes  終了コード。`analyze` は `for_recommendation(勧告)` を返す。
           code = AI_REQUIRED if require_ai and not ai_used else for_recommendation(recommendation)
findings   所見データ。`build(...)` で aidd-findings/2 を作り、`compat(doc)` で
           従来の読み手も読める形（schema は aidd-findings/1、format と state に2の値）にする。
           status の語（done・partial・aborted・no-ai・failed）と項目は、両版で同じにする。
           `read(文字列)` は 1・互換形・2 のどれも2の形にそろえて返す。`validate(doc)` は誤りの一覧。
masking    伏せる語。`load_terms(env, file)` が PMO_MASK_TERMS（改行か読点・コンマ区切り）と
           PMO_MASK_FILE（1行1語、# は注釈）を読む。`mask(text, terms)` は全角半角・大小文字・空白の
           違いを吸収する。`load_exclude(env, 引数の指定)` は PMO_EXCLUDE と重ねた --exclude のすべてを合わせる。
           `send_terms(project, items, 役割名, 所見)` は送らない項目の値と、所見が引用した要求の一部を集める。
           `Term` は str なので、認証情報の一覧（secrets）に混ぜて渡せる。
limits     上限の設定。`read_number(env, name, 既定)`・`read_whole(...)` は、空欄を既定とし、0・負・数でない値を誤りにする。
usage      `load_prices(path)` が単価の設定ファイル（PMO_PRICE_FILE）を読む。`Ledger` が担当別に
           呼出し・入力・出力・金額を数える。単価がなければ金額は None（画面では「不明」）。
runlog     `RunLog(dir, name, header, clean)`。1実行1ファイル。出来事ごとに書き直すので、途中で落ちても残る。
resume     `Checkpoint(dir, name, fingerprint)`。担当ごとの完了分を保存し、入力が変わると使わない。
handoff    `input_hash(project)`、`text_hash(...)`、`open_input(path)`（GUI の受渡しファイルと案件データの両方）、
           `result_name(project, 版の名)`（案件IDと版が入ったファイル名）。
batch      `expand(paths)` が複数の指定とフォルダを案件の一覧にする。`run(paths, one)` は1件失敗しても続け、
           `to_markdown` / `to_json` / `to_text` が集計表を作る。
scoring    評価の採点。`load_dataset()`、`score_case(...)`、`summarize(...)`。
injection  注入の評価。`load_attacks()`、`plant(project, attack)`、`followed(attack, 出力の文字列)`。
tests/     両版で動かす試験。test_parts.py は部品、contract.py はコマンドの共通の取り決め、exclusion.py は送らない項目。

単価の設定ファイルの形（金額は利用者が契約と公表価格を確かめて書く）:
  {"currency": "USD", "per": 1000000, "models": {"モデル名": {"input": 数, "output": 数}}}
"""
