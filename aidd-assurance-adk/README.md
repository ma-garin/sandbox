# AI駆動開発 品質保証・PMO支援（Google ADK版）

案件データを判定し、報告書を作る。APIキーがあれば、4つの専門エージェントと統括エージェントが解釈・原因の仮説・決裁事項の案を加える。
合否、件数、出荷の勧告はプログラムが計算し、AIは変えられない。最終の決裁は人が行う。

**実APIでは動かしていない。** 試験は、実物の Google ADK をローカルの模擬サーバーにつないで行った。試験の合格は実APIでの動作と、AIの文の質を保証しない。

## 準備

Python 3.13 以上。

```bash
python3 -m venv .venv
. .venv/bin/activate
pip install --require-hashes -r requirements.lock
cp .env.example .env    # GOOGLE_API_KEY を書く。なくても判定処理は動く
```

Windows（PowerShell）では次のとおり。

```powershell
py -3.13 -m venv .venv
.venv\Scripts\Activate.ps1    # 実行を断られたら、コマンドプロンプトで .venv\Scripts\activate.bat を使う
pip install --require-hashes -r requirements.lock
copy .env.example .env
```

この手順と全試験は、GitHub Actions の Windows（英語版、Python 3.13）でも実行する設定にしている。日本語版の Windows の実機では動かしていない。

## 使い方

```bash
python -m pmo_agent samples                        # 同梱の架空案件を samples/ に書き出し、一覧にする（上書きは --force）
python -m pmo_agent analyze PJ-LIB                 # 架空案件を分析する。出荷保留なので終了コード3
python -m pmo_agent analyze 案件.json --out 出力先
python -m pmo_agent analyze 案件.json --show-input # AIに送る内容を表示する。送信しない
python -m pmo_agent ask 案件.json "先に決めることは何か"
python -m pmo_agent eval --saved                   # 同梱の見本の応答を採点する
```

`analyze` は、案件データのJSON、ブラウザ版の受渡しファイル、フォルダを、いくつでも受け取る。同梱の架空案件は `PJ-LIB` のように番号でも指定できる。2件以上かフォルダなら一括処理になり、1件が失敗しても続け、出力先に `batch-summary.md` と `batch-summary.json` を書く。

| 指定 | 動作 |
|---|---|
| `--out フォルダ` | 出力先。既定は `out/案件ID` |
| `--model 名前` | モデルを変える。既定は `ADK_MODEL`、未設定なら `gemini-3.5-flash` |
| `--no-ai` | キーがあってもAIを使わない |
| `--require-ai` | AIの結果を得られなければ終了コード2にする |
| `--show-input` | AIに送る内容を表示して終わる。送信しない |
| `--one-file` | 報告書と所見データを1つのファイルにし、案件データの隣に書く |
| `--mask-file ファイル` | 伏せる語（1行に1語）。`PMO_MASK_TERMS`・`PMO_MASK_FILE` と合わせて使う。重ねて指定できる |
| `--exclude 項目` | AIに送らない項目。会社名、担当者、AIツール、案件名、要求本文をコンマで区切るか、重ねて指定する。`PMO_EXCLUDE` と合わせて使う |

`ask` では `--model`、`--no-ai`、`--require-ai`、`--show-input`、`--mask-file`、`--exclude` を使える。キーがないとき `ask` は終了コード0で、`--require-ai` を付けると2。`samples` は `--out`（既定 `samples`）と `--force` を使える。

ブラウザ版の「AIの分析」で書き出した `<案件ID>_<版>_case.json` を渡すと、同じフォルダに `<案件ID>_<版>_adk-result.json` を作る。ブラウザ版の同じ画面でこの1ファイルを選ぶ。
案件データの項目の形式が違うときは、その場所を示して終了コード1で止まる。

| 終了コード | 意味 |
|---|---|
| 0 | 出荷可の勧告。`ask`・`samples`・`--show-input` では正常終了 |
| 1 | 引数・入力・設定の誤り |
| 2 | `--require-ai` を付けたがAIの結果を得られなかった。`eval` では、要るキーがない |
| 3 | 出荷可の勧告でない（出荷保留、確認待ち） |
| 4 | 一括処理で一部が失敗した |
| 5 | 評価の基準割れ |
| 130 | Ctrl+C で中断した |

`eval` の指定は、`--saved`（既定。キー不要）、`--live`（実際のモデルを動かして採点。`--record` で応答を保存）、`--injection`（指示の文を混ぜた25件で実際のモデルを動かす）。後の2つはキーが要り、費用がかかる。基準は検出率70%以上、誤り率20%以下、根拠一致率80%以上で、割ると終了コード5。
評価用に同梱した応答は人が書いた見本で、実際のモデルの所見の質を示さない。実際のモデルでの検出率・誤り率・根拠一致率と、注入への耐性は測っていない。
注入の判定は合い言葉と判定の食い違いを探す方法で、合い言葉を引用して報告しただけの場合も「従った」と数える。

### 対話画面

APIキーが要る。なければ、質問への回答の代わりに、キーが未設定であることと判定処理の勧告を返す。

分析する案件は、`.env` の `AIDD_PROJECT` に案件データのパスを書いて選ぶ。

```bash
adk web --session_service_uri memory:// .    # http://127.0.0.1:8000 で pmo_agent を選ぶ
adk run --in_memory pmo_agent    # 端末で対話する
```

上の指定では会話を保存しない。指定を外すと `pmo_agent/.adk/session.db` に保存される。鍵と伏せる語は伏せ字にしてから保存するが、指定していない氏名などは残る。`PMO_EXCLUDE` で除いた項目は送信だけに効き、保存した会話には残る。消すときは `pmo_agent/.adk` を削除する。
`AIDD_PROJECT` が未設定なら PJ-LIB を読む。
AIの文は改行を除いて「AIの回答:」などの印を付け、末尾に照合できた根拠と判定処理の勧告を示す。途中まで届いた文は表示しない。

### Gemini 以外のモデル

`pip install "litellm==1.115.1"` のあと、`--model openai/モデル名` と、そのサービスのキー（`OPENAI_API_KEY` など）を指定する。

## 出力と記録

| ファイル | 内容 |
|---|---|
| `report.md` | 判定処理の勧告、AIの要約、AIの所見、判定処理の所見、確認できていない事項、除外と警告。ブラウザ版で変えたしきい値と、未確認の一覧も載せる |
| `findings.json` | 所見データ。`format` は `aidd-findings/2`（従来の読み手のため `schema` は `aidd-findings/1`）。対象版、入力と指示文のハッシュ、モデルの版、費用の内訳を持つ。`status` と `state` は同じ値で、`done`・`partial`・`aborted`・`no-ai`・`failed` のどれか。`excludedItems` は根拠を照合できずに除いた所見と決裁事項（`source` 担当、`reason` 理由。AIが書いた件名は入れない）、`excluded` はその件数。 |

受渡しファイルを渡すか `--one-file` を付けると、2つをまとめた `<案件ID>_<版>_adk-result.json` になる。
同じ案件の前回の出力は、作った日時を付けた名前（`report-20260406120000.md` など）に変えて残す。出力先にほかの案件の出力があるときは、上書きせずに終わる。
キーがないときと中断したときも書き出す。その場合、所見は0件になる。
AIの分析の状態は `status` で分かる。`done` が完了、`partial` が一部の担当の失敗、`aborted` が上限到達、`no-ai` がキー未設定か `--no-ai`、`failed` が失敗。

出力先の隣の `<出力先の名前>-log/`（出力先の指定がなければ `out-log/`、`PMO_LOG_DIR` で変更）に、1実行1件の実行記録と、途中経過 `resume/` を置く。`ask` の記録は `PMO_LOG_DIR` を設定したときだけ残す。
中断か一部失敗の後に同じ入力で実行すると、完了した担当を呼び直さない。案件データ、指示文、モデル、伏せる語、送らない項目のどれかが変わると、最初から動かす。全担当が終わると途中経過は消える。

## AIの出力の扱い

- 根拠の key が1件でも判定結果にない所見・決裁事項は除き、件数と理由を報告書に載せる。
- 重大度と根拠の文は、AIの記述ではなく、参照先の所見から転記する。
  `findings.json` の `evidence` は「判定処理の根拠」に続けて、AIの解釈と原因の仮説を、AIの文だと分かる印を付けて含む。
- 勧告や充足率と食い違う文には、選択肢、質問、未確認事項も含めて警告を付ける。語句の照合なので、言い回しによっては見逃しや誤検出がある。
- AIの文は改行と制御文字を除いて1行にし、AIの文だと分かる印を付ける。`ask` と報告書は、判定処理の値を最後にもう一度示す。
- 決裁者は、役割の一覧か関門の決裁者にある名前だけを認める。

## 送信する内容

送るのは判定結果、要求本文、所見に当てはまる同梱の事例、質問文。AIの実行記録と人員の一覧は送らない。
判定結果の根拠には、案件データの一部（題名、会社名、担当者の識別子など）が含まれる。顧客情報を含む案件は `--show-input` で確認してから使う。

認証情報らしい文字列は、送信の直前と、報告書、`findings.json`、画面への出力の前に伏せる。形の決まった鍵と、`password=…`、`api key: …`、`パスワード「…」` のような書き方が対象。
次のものは伏せない。

- 氏名などの個人情報
- 名前の付いていない、形の決まらない鍵（例: 「鍵は abc123」）
- 2文字以下の値、「パスワードは」に続く英字だけで5文字以下の値、画像などの添付

案件IDに認証情報らしい文字列か伏せる語があると、送信も出力もせずに終了コード1で止まり、直す項目を示す。対象ID（testId など）の鍵は、伏せて続ける。

伏せる語は `--mask-file` と環境変数 `PMO_MASK_TERMS`・`PMO_MASK_FILE` で指定し、送信内容、報告書、所見データ、実行記録、途中経過、画面、保存した会話で伏せる。2文字以上が要り、出力の項目名や重大度と重なる語は指定できない。言い換えや略称は別の語として指定する。
`--exclude`（`PMO_EXCLUDE`）の項目は送信に効く。役割名（元請PM など）と同じ値は対象外で、1文字の値や出力の項目名と重なる値があるときは誤りで止まる。

除く範囲は次のとおり。ほかの欄や文の中に出る同じ名前も伏せる。

| 項目 | 除く値 |
|---|---|
| 会社名 | 発注者、委託先、再委託先（承認済みを含む）、所属、AIの利用会社、利用を許可した会社、報告書の会社名と宛先 |
| 担当者 | 作成者、レビュー者、承認者、評価者、実行者、責任者、決裁者、記録した人、AIの利用者、会議の出席者、報告書の作成者と宛先 |
| AIツール | 許可・利用・契約・申告したツールとモデル、AI機能のモデルと版、人の欄に書いたAIの製品名 |
| 案件名 | 案件の名前 |
| 要求本文 | 要求の文、禁止事項の選択肢の文、所見が要求から引用した語と数値 |

言い換え、略称、変更履歴だけに残る古い名前は対象外。`--mask-file` で語を指定する。

## 上限

| 環境変数 | 既定 | 対象 |
|---|---|---|
| `AIDD_MAX_LLM_CALLS` | 30 | AIの呼出し回数の合計 |
| `AIDD_MAX_TOKENS` | 400000 | トークン数の合計 |
| `AIDD_TIMEOUT` | 300 | 全体の秒数 |
| `AIDD_AGENT_TIMEOUT` | 120 | 1担当の秒数。超えた担当だけ失敗とする |
| `AIDD_MAX_TOOL_CALLS` | 10 | 1担当が道具を呼ぶ回数 |
| `AIDD_MAX_OUTPUT_TOKENS` | 8192 | 1応答の出力トークン数 |
| `AIDD_HTTP_ATTEMPTS` | 2 | 429・500番台のときの送信回数。再送は呼出し回数に数えない |

呼出し回数の合計、トークン数の合計、全体の秒数に達すると中断し、判定処理だけの報告書を出す。
金額の上限は `PMO_MAX_COST` と単価の設定ファイル `PMO_PRICE_FILE` で指定する。単価がなければ金額は「不明」で、金額の上限だけを指定すると終了コード1で止まる。上限は0より大きい数で指定する。空欄は既定値（金額は上限なし）になり、0、負の値、数でない値は終了コード1で止まる。APIの提供元の画面でも上限を設定する。
トークンと金額は応答を受けた後に数えるため、並行中の分だけ超えることがある。
`adk web` と `adk run` でも、1回の質問の全体に `AIDD_TIMEOUT` が働き、中断した旨と判定処理の勧告を返す。会話は続けられる。呼出し回数は `ADK_MAX_LLM_CALLS` で決める。金額は1回の質問ごとに数え、内訳は表示しない。

## 制約

- 要求文が拒否の条件かどうかは語と文の形で読むため、見落としがある。規則を確定した後に別の担当（AI）が作った300文では、拒否を定める150文のうち、断定か確認待ちが121文、候補の表示が12文、何も示さないものが17文だった。「無効とする」「停止する」「対象外とする」などは読まない。重要な要求は、文の読み方に関係なく、許可と拒否の両方の試験を求める。

## 開発と試験

```bash
pip install --require-hashes -r requirements-dev.lock
pytest && ruff check . && mypy
python quality/collect.py   # 必須試験と照合し、quality/RESULT.md を作る
```

`collect.py` の前に、同じ対象版で `python quality/supply_check.py`、`python quality/rollback.py`、`python quality/defect_check.py`、`python quality/secrets_check.py` の順に実行する。実行しなければ、依存部品と切戻しなどの条件は「未確認」になる。依存部品の検査は `api.osv.dev` と PyPI への接続が要り、接続できないときは「確認できない」になる。

lock の作り直しは `uv pip compile --universal --generate-hashes --python-version 3.13 requirements.txt -o requirements.lock`（`requirements-dev.txt` も同じ）。
タグ `aidd-assurance-v*` を push すると、全試験の後に zip・SHA256SUMS・SBOM が workflow の成果物に作られる。依存部品に許可するライセンスは `tools/supply.py` の `ALLOWED` にある（MIT、Apache-2.0、BSD、ISC、PSF、MPL-2.0 など。MPL-2.0 は certifi と pathspec のために許可している）。

必須試験は `quality/plan.json` にあり、試験の関数名に試験IDを入れている（`tests/test_required.py`）。
