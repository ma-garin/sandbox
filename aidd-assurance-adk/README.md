# AI駆動開発 品質保証・PMO支援（Google ADK版）

案件データを判定し、報告書を作る。APIキーがあれば、4つの専門エージェントと統括エージェントが解釈・原因の仮説・決裁事項の案を加える。
合否、件数、出荷の勧告はプログラムが計算し、AIは変えられない。最終の決裁は人が行う。

**実APIでは動かしていない。** 試験は、実物の Google ADK をローカルの模擬サーバーにつないで行った。試験の合格は実APIでの動作と、AIの文の質を保証しない。

## 準備

Python 3.13 以上。

```bash
python3 -m venv .venv
. .venv/bin/activate
pip install -r requirements.txt
cp .env.example .env    # GOOGLE_API_KEY を書く。なくても判定処理は動く
```

Windows（PowerShell）では次のとおり。

```powershell
py -3.13 -m venv .venv
.venv\Scripts\Activate.ps1    # 実行を断られたら、コマンドプロンプトで .venv\Scripts\activate.bat を使う
pip install -r requirements.txt
copy .env.example .env
```

この手順と全試験は、GitHub Actions の Windows（英語版、Python 3.13）でも変更のたびに実行している。日本語版の Windows の実機では動かしていない。

## 使い方

```bash
python -m pmo_agent samples                        # 同梱の架空案件を一覧にする
python -m pmo_agent analyze PJ-LIB                 # 架空案件を分析する
python -m pmo_agent analyze 案件.json --out 出力先
python -m pmo_agent analyze 案件.json --show-input # AIに送る内容を表示する。送信しない
python -m pmo_agent ask 案件.json "先に決めることは何か"
```

| 指定 | 動作 |
|---|---|
| `--model 名前` | モデルを変える。既定は `ADK_MODEL`、未設定なら `gemini-3.5-flash` |
| `--no-ai` | キーがあってもAIを使わない |
| `--require-ai` | AIの結果が得られなければ終了コード2にする |

終了コードは、0が出力済み、1が引数・入力・設定の誤り、2が `--require-ai` の条件を満たさないか `ask` で回答できない場合。
案件データは、ブラウザ版の「案件データを書き出す」で作ったJSONを使う。項目の形式が違うときは、その場所を示して終了コード1で止まる。

### 対話画面

APIキーが要る。なければ、質問への回答の代わりに、キーが未設定であることと判定処理の勧告を返す。

分析する案件は、`.env` の `AIDD_PROJECT` に案件データのパスを書いて選ぶ。

```bash
adk web --session_service_uri memory:// .    # http://127.0.0.1:8000 で pmo_agent を選ぶ
adk run --in_memory pmo_agent    # 端末で対話する
```

上の指定では会話を保存しない。指定を外すと `pmo_agent/.adk/session.db` に保存される。伏せ字にしてから保存するが、氏名などは残る。消すときは `pmo_agent/.adk` を削除する。
`AIDD_PROJECT` が未設定なら PJ-LIB を読む。
AIの文は改行を除いて「AIの回答:」などの印を付け、末尾に照合できた根拠と判定処理の勧告を示す。途中まで届いた文は表示しない。

### Gemini 以外のモデル

`pip install "litellm==1.115.1"` のあと、`--model openai/モデル名` と、そのサービスのキー（`OPENAI_API_KEY` など）を指定する。

## 出力

| ファイル | 内容 |
|---|---|
| `report.md` | 判定処理の勧告、AIの要約、AIの所見、判定処理の所見、確認できていない事項、除外と警告 |
| `findings.json` | AIの所見（`aidd-findings/1`）。ブラウザ版の「取込み」で読み、人が採否を決める |

同じ案件の前回の出力は、作った日時を付けた名前（`report-20260406120000.md` など）に変えて残す。出力先にほかの案件の出力があるときは、上書きせずに終わる。

キーがないときと中断したときも両方を書き出す。その場合 `findings.json` の所見は0件になる。
AIの分析の状態は `findings.json` の `status` で分かる。`done` が完了、`partial` が一部の担当の失敗、`skipped` がキー未設定か `--no-ai`、`aborted` が上限到達、`failed` が失敗。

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

案件IDや対象IDに認証情報が入っていると、`findings.json` の `projectId` と `refs` も伏せ字になる。案件IDが変わるため、ブラウザ版には取り込めない。先に案件データから認証情報を除く。

## 上限

| 環境変数 | 既定 | 対象 |
|---|---|---|
| `AIDD_MAX_LLM_CALLS` | 30 | AIの呼出し回数の合計 |
| `AIDD_MAX_TOKENS` | 400000 | トークン数の合計 |
| `AIDD_TIMEOUT` | 300 | 全体の秒数 |
| `AIDD_AGENT_TIMEOUT` | 120 | 1担当の秒数。超えた担当だけ失敗とする |
| `AIDD_MAX_TOOL_CALLS` | 10 | 1担当が道具を呼ぶ回数 |
| `AIDD_HTTP_ATTEMPTS` | 2 | 429・500番台のときの送信回数。再送は呼出し回数に数えない |

上の3つに達すると中断し、判定処理だけの報告書を出す。`AIDD_MAX_TOKENS` は応答を受けた後に数えるため、並行中の分だけ超えることがある。
`adk web` と `adk run` では `AIDD_TIMEOUT` は働かない。呼出し回数は `ADK_MAX_LLM_CALLS` で決める。金額の上限はないため、APIの提供元の画面で設定する。

## 制約

- 要求文が拒否の条件かどうかは語と文の形で読むため、見落としがある。規則を確定した後に別の担当（AI）が作った300文では、拒否を定める150文のうち、断定か確認待ちが121文、候補の表示が12文、何も示さないものが17文だった。「無効とする」「停止する」「対象外とする」などは読まない。重要な要求は、文の読み方に関係なく、許可と拒否の両方の試験を求める。

## 開発

```bash
pip install -r requirements-dev.txt
pytest && ruff check . && mypy
python quality/collect.py   # 必須試験と照合し、quality/RESULT.md を作る
```

必須試験は `quality/plan.json` にあり、試験の関数名に試験IDを入れている（`tests/test_required.py`）。
