// 11回目の確認で見つかった誤りの再発防止（要求文の読み方と、取込み先の推定）。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as E from '../src/engine.js';
import { IMPORTS, guessColumns, guessTable, leftOut, mapRows, mergeRow, parseCsv, rowKey } from '../src/io.js';
import { patch } from './golden-util.mjs';

const load = (n) => JSON.parse(readFileSync(new URL(`../data/${n}`, import.meta.url)));
const { base } = load('golden-add.json');
const cat = load('catalog.json');
const judge = (p) => E.analyze(p, cat);
const [OK, WAIT, NG] = ['出荷可の勧告', '出荷保留の勧告（確認待ち）', '出荷保留の勧告'];

// 文ごとの区分は、判定処理を動かす前に文の意味だけで決めた
const TEXTS = {
  sure: [
    "期限後は登録できない。",
    "締切後の申込みは断ります。",
    "兼務の職員は、自分が起票した伝票を承認できない担当者として登録する。",
    "研修中の職員は、返金を実行できない職員として扱う。",
    "延滞中の会員は予約できない会員になる。",
    "延滞者は、貸出を許可しない者に含める。",
    "18時以降は受け付けない時間帯に設定する。",
    "本人以外は閲覧できない画面を用意する。",
    "担当外の職員は、カルテを閲覧できない職員とみなす。",
    "滞納のある会員は、新しい本を予約できない会員となる。",
    "休会中の会員は施設を予約できない会員と判定する。",
    "卒業生は図書を予約できない利用者に変更する。",
    "閉館後は入館できない時間となる。",
    "期限後の申請は登録でき\nない。",
    "期限後の申請は受け\n付けない。",
    "入力に誤りがあればエラーメッセージを表示する。",
    "権限のない利用者は管理画面を開けない。",
    "利用停止中の会員は、予約できない会員だ。",
  ],
  doubt: [
    "面会時間外は病棟に入れない。",
    "未収金のある患者は予約を取れない。",
    "20歳未満の会員は、酒類を買えない。",
    "限度額に達した口座からは、振り込めない。",
    "限度額に達したカードでは支払えない。",
    "入館証のない人は、ゲートを通れない。",
    "検査中のロットは、次の工程へ流せない。",
    "締切後は、質問を書き込めない。",
    "不正なファイルは取り込めず、処理を終える。",
    "利用を止めた職員は、明細の画面を開けずにログイン画面へ戻る。",
    "権限のない職員は、カルテの画面を開けずに終わる。",
    "利用停止中の会員は、予約できない会員に位置付ける。",
    "利用停止中の会員は、予約できない会員へ変更する。",
    "利用停止中の会員は、予約できない会員の扱いとする。",
    "利用停止中の会員は、予約できない会員と同じ扱いにする。",
    "利用停止中の会員は、予約できない会員と記録する。",
    "期限後は申込みを受け\n付けない\n利用者には、電話で案内する。",
    "申請後は宛先を書き\n換えられない\n利用者は窓口で手続をする。",
    "印鑑を持参できない\n場合は、署名で受け付ける。",
    "来館できない\n利用者は、電話で申し込める。",
    "来 館 で き な い 利 用 者 は、電 話 で 申 し 込 め る。",
    "使えない端末は台帳から外す。",
    "使えない端末と判断した理由を記録する。",
    "お断りの返信を送る。",
    "エラーの件数を月ごとに集計する。",
    "禁止事項の一覧を印刷する。",
    "拒否理由の統計をグラフで示す。",
    "期限後は申請できずに終了する。",
    "通信できないときに変更した内容を後で反映する。",
    "診察を受けられない場合に変更する日時を選べる。",
    "通信できない場合と判断したときは、控えを端末に保存する。",
    "高さ2メートルを超す車は駐車場に入れない。",
    "受け付けない箱は倉庫へ回す。",
  ],
  maybe: [
    "来院できないときに切り替える電話診療の番号を示す。",
    "来館できない人に変わり、家族が申し込める。",
    "予約できない会員に登録の案内を送る。",
    "予約できない会員に電話番号を案内する。",
    "来館できない利用者は電話で申し込める。",
    "受け取れなくても、画面で結果を確認できる。",
    "他人の予約を表示しない。",
    "取消分は合計に含めない。",
    "担当外の職員には通知されない。",
    "管理者でない利用者にも同じ画面を示す。",
    "過去の履歴は変えない。",
    "1回の貸出しは5冊までとし、その数を超えない。",
    "合言葉の答えは画面で教えない。",
    "住所の表記はそろえない。",
    "控えの記録は集めない。",
    "操作を妨げない位置に案内を出す。",
    "未登録の端末には控えを送らない。",
  ],
  none: [
    "在庫照会は店舗業務に必要不可\n欠なので、最初の画面に置く。",
    "点検の記録は不 可 欠 で あ る。",
    "エラーがなければ、登録を完了する。",
    "エラーが発生しなければ、完了を知らせる。",
    "エラーが出なければ、次の画面へ進む。",
    "1件も拒否されなかった場合は、完了を示す。",
    "少なくとも1件を表示する。",
    "予約の一覧を日付の順に表示する。",
    "欠かせない項目を必須にする。",
    "問い合わせの受付番号を発行し、必ず控えを残す。",
    "作業は遅くとも翌日に終える。",
  ],
};
test('拒否の条件: 言い切る文は保留、文から決められない文は確認待ち、人や場合を指すだけの文と打消しは候補にとどめる', () => {
  const want = { sure: ['High 確定', NG], doubt: ['Medium 不明', WAIT], maybe: ['Medium 候補', OK], none: ['', OK] };
  for (const [k, texts] of Object.entries(TEXTS))
    for (const text of texts) {
      const p = patch(base, [
        ['add', 'requirements', { id: 'R3', text, version: 'v1', approvedBy: '業務責任者', critical: false }],
        ['add', 'designs.0.reqIds', 'R3'],
        ['add', 'changes.0.reqIds', 'R3'],
        ['add', 'requiredTests', { ...base.requiredTests[0], testId: 'T-R3', title: '許可', reqId: 'R3', polarity: 'allow', critical: false, reqVersion: 'v1' }],
        ['add', 'testResults', { ...base.testResults[0], testId: 'T-R3' }],
      ]);
      const r = judge(p);
      assert.deepEqual([r.findings.filter((f) => f.ruleId === 'TA-30').map((f) => `${f.severity} ${f.status}`).join(), r.release.recommendation], want[k], text);
    }
});

// 見出しは、修正した担当とは別の担当が業務の台帳や課題管理ツールの書き出しを想定して作った
const HEADS = {
  changes: [
    "変更ID,件名,要求ID,作成者,審査者,審査した版",
    "PR番号,タイトル,作成者,レビュアー,マージ日",
    "PR,概要,担当者,レビュー担当",
    "変更番号,要件番号,変更内容,実装者,レビュー者,重要",
    "No,変更ID,件名,要求ID,作成者,審査者",
    "要求ID,変更ID,件名,作成者,審査者",
    "要件番号,変更番号,変更内容,担当者,レビュー担当",
    "課題ID,変更ID,件名,作成者,審査者",
    "課題番号,PR番号,件名,作成者,レビュアー",
    "課題キー,PR番号,件名,担当者,レビュアー",
    "Issue Key,PR,件名,作成者,reviewer",
    "設計ID,変更ID,件名,要求ID,作成者,審査者",
    "チケット番号,PR番号,件名,作成者,レビュアー",
    "変更管理番号,プルリクエスト,件名,作成者,レビュアー",
    "コミット,件名,作成者,レビュー担当",
    "試験ID,変更ID,件名,作成者,審査者",
    "案件コード,変更ID,変更内容,作成者,審査者,審査した版",
    "PR #,概要,作成者,レビュアー",
    "リスクID,変更ID,件名,作成者,審査者",
    "変更要求番号,PR番号,変更内容,作成者,レビュアー",
    "変更要求ID,コミット,変更内容,作成者,レビュアー",
  ],
  defects: [
    "不具合ID,件名,重大度,状態,再現試験ID,変更ID,レビュー担当",
    "管理番号,件名,重大度,状態,変更ID,レビュー担当",
    "管理番号,件名,重大度,状態,変更番号,レビュー担当,再現試験",
    "キー,要約,優先度,状態,変更ID,レビュー担当",
    "No,件名,重大度,状態,変更ID,レビュー担当",
    "No,不具合ID,試験ID,件名,重大度,状態",
    "試験ID,不具合ID,件名,重大度,状態",
    "テストケースID,バグID,概要,重要度,ステータス",
    "要求ID,不具合ID,件名,重大度,状態",
    "変更ID,不具合ID,件名,重大度,状態",
    "変更番号,不具合番号,件名,深刻度,状況,レビュー担当",
    "課題番号,不具合内容,重大度,状態,担当者",
    "課題キー,要約,優先度,ステータス,担当者",
    "課題キー,件名,優先度,状態,担当者,期限日",
    "Issue key,Issue Type,Summary,Priority,Status,Assignee",
    "Issue id,Summary,Severity,Status",
    "Bug ID,Title,Severity,Status",
    "Defect ID,Summary,Priority,Status,Test Case ID",
    "ID,Title,Severity,Status",
    "障害番号,件名,重大度,状態,担当者,期限",
    "障害管理番号,概要,重要度,状況,対応者,期日",
    "バグ番号,不具合内容,深刻度,状態,試験番号,要件番号",
    "課題ID,件名,重大度,状態,再現試験",
    "チケット番号,概要,重大度,状態,変更番号",
    "リリース番号,不具合番号,件名,重大度,状態",
    "設計ID,不具合ID,件名,重大度,状態",
    "リスクID,不具合ID,件名,重大度,状態",
    "テスト番号,障害番号,概要,重要度,ステータス,変更番号",
    "案件コード,障害ID,件名,重大度,状態",
    "コード,件名,重大度,状態",
  ],
  issues: [
    "課題ID,課題,種別,担当,期限,状態",
    "課題番号,件名,担当者,期限,状態",
    "No,課題,担当者,期限,状況",
    "課題管理番号,内容,区分,担当,期日,ステータス",
    "リスクID,課題ID,件名,担当,期限,状態",
    "不具合ID,課題ID,課題,担当者,期限,状態",
    "変更ID,課題ID,課題,担当者,期限,状態",
    "Issue ID,Title,Owner,Due,Status",
    "要求ID,課題ID,課題,担当,期限,状態",
    "課題ID,課題,担当,期限,状態,元のリスクID",
  ],
  risks: [
    "リスクID,リスク,発生確率,影響額,対策費,担当,対策期限,対策の状況",
    "No,リスク,確率,影響額,対策費,担当",
    "課題ID,リスクID,リスク,発生確率,影響額,対策費,担当",
    "要求ID,リスクID,リスク,発生確率,影響額,担当",
    "Risk ID,Title,Probability,Impact,Owner,Due",
    "管理番号,リスク内容,発生確率,損失,対策費用,期限",
    "変更ID,リスクID,リスク,発生確率,影響額,対策費",
  ],
  "release.residualRisks": [
    "リスクID,残留リスク,受容者,期限,対応する不具合",
    "番号,残留リスク,受容者,受容の期限,代替策",
    "不具合番号,残留リスク,受容者,期限,代替策",
    "残留リスク番号,残留リスク,受容者,受容の期限,対応する不具合",
    "不具合ID,リスクID,残留リスク,受容者,期限",
    "課題番号,残留リスク,受容者,期限,代替策",
  ],
  designs: [
    "設計ID,設計名,要求ID,設計内容,設計の版,承認者",
    "要求ID,設計ID,設計名,設計内容,版,承認者",
    "設計番号,件名,対応する要求,版,承認者,根拠の版",
    "変更ID,設計ID,件名,要求ID,設計内容,版",
    "設計ID,件名,要求ID,変更ID,レビュー担当",
    "設計書番号,設計ID,件名,要求ID,承認者",
  ],
  requirements: [
    "要求ID,要求内容,出典,版,承認者",
    "要件番号,要件,根拠資料,版数,承認者,重要",
    "要求ID,要求,版,承認者,設計ID",
    "要求ID,要求,設計ID,試験ID",
    "要求ID,要求内容,設計ID,試験ID,変更ID",
    "No,要求ID,要求内容,出典",
    "設計ID,要求ID,要求内容,承認者",
    "変更ID,要求ID,要求内容,版,承認者",
    "課題ID,要求ID,要求内容,版,承認者",
    "Requirement ID,Description,Version,Approver",
    "課題番号,要件番号,要件内容,出典,承認者",
    "管理番号,要求内容,出典,版",
    "機能番号,仕様,版,承認者",
    "試験ID,要求ID,要求内容",
  ],
  requiredTests: [
    "試験ID,試験名,要求ID,期待結果,期待値の根拠",
    "要求ID,試験ID,試験名,期待値の根拠,期待値の承認者",
    "テストケースID,テスト名,要件ID,重要",
    "項番,試験項目番号,試験内容,期待結果",
    "設計ID,試験ID,試験内容,要求ID",
    "変更ID,試験ID,試験名,要求ID,重要",
    "不具合ID,試験ID,試験名,要求ID,条件",
    "課題ID,試験ID,試験名,要求ID",
    "リスクID,試験ID,試験名,要求ID,重要",
    "Test Case ID,Title,Requirement,Condition",
  ],
  testResults: [
    "試験ID,結果,対象版,実施日",
    "実行番号,テストケースID,合否,版,実行日",
    "テスト番号,テスト名,結果,実施日,担当者,不具合番号",
    "Test ID,Result,Version,Date",
    "要求ID,試験ID,試験名,結果,実施日",
    "不具合ID,試験ID,結果,対象版,実施日",
    "不具合番号,試験番号,確認内容,結果,実施日",
    "試験ID,試験名,結果,不具合ID,重大度",
    "試験ID,件名,結果,不具合ID,変更ID,レビュー担当",
    "試験ID,判定,対象版,変更ID,レビュー担当",
    "変更ID,試験ID,結果,対象版,実施日,レビュー担当",
    "変更番号,試験番号,結果,実施日,審査者",
    "課題番号,試験番号,概要,結果,実施日",
    "設計ID,試験ID,要求ID,結果,実施日",
    "リスクID,試験ID,試験内容,結果,実施日",
    "不具合ID,試験ID,概要,結果,実施日",
    "不具合ID,試験ID,試験名,概要,結果,実施日",
    "Defect ID,Test ID,Title,Status,Version,Date",
    "課題ID,試験ID,内容,結果,対象版,実行日",
    "Case ID,Title,Status,Build",
    "Run ID,Case ID,Status,Date",
  ],
  aiRuns: [
    "実行ID,変更ID,会社,利用者,ツール,モデル,操作,結果",
    "作業ID,利用者,ツール,送信先,情報区分,結果",
    "変更ID,実行ID,ツール,モデル,結果,レビュー担当",
    "変更番号,ツール,モデル,利用者,実行日,レビュー担当",
    "課題ID,実行ID,ツール,モデル,件名,結果",
    "変更ID,ツール,モデル,利用者,結果",
  ],
  exemptions: [
    "試験ID,理由,承認者,対象版,失効日",
    "要求ID,試験ID,対象外の理由,承認者,有効期限",
    "課題番号,試験ID,理由,承認者,期限,件名",
    "不具合ID,試験ID,理由,承認者,期限,件名",
  ],
  people: [
    "要員ID,所属,段階,確保時間,担当する役割",
    "社員番号,氏名,段階,評価日",
  ],
  samples: [
    "標本ID,確認内容,試行回数,失敗件数",
  ],
  wbs: [
    "作業ID,作業名,日数,先行作業",
    "課題番号,作業ID,作業名,日数,件名",
  ],
  controlTests: [
    "試験番号,操作の区分,結果,記録,実施日",
    "番号,操作,結果,実施日",
  ],
  vendors: [
    "会社番号,会社名,AI利用可,再委託先",
  ],
};
// ほかの一覧にもありそうな列（優先度、理由、AIツール、影響額など）を混ぜた見出し
const MIXED = {
  defects: [
    "不具合ID,件名,重大度,状態,再現試験ID,却下の理由,判断者",
    "不具合ID,件名,重大度,状態,影響額",
    "不具合ID,試験ID,件名,重大度,状態,閉じた理由",
    "障害番号,概要,重要度,状況,発生日,対応しない理由",
    "不具合ID,件名,優先度,状態,AIモデル",
    "不具合ID,件名,重大度,状態,再現結果",
    "不具合ID,件名,重大度,状態,再試験結果,担当者",
    "不具合番号,件名,ステータス,担当者",
    "バグID,タイトル,件名,Severity,Status,Test ID",
    "件名,不具合ID,重大度,状態",
    "No,不具合の概要,状態,変更ID,レビュー担当,優先度",
  ],
  changes: [
    "変更ID,件名,優先度,作成者,審査者",
    "変更ID,変更内容,重要度,実装者,レビュアー,審査した版",
    "変更ID,件名,要求ID,作成者,審査者,変更理由",
    "変更ID,変更理由,変更内容,作成者,審査者",
    "変更ID,件名,要求ID,作成者,審査者,試験結果",
    "変更ID,件名,作成者,審査者,AIツール",
    "PR番号,件名,作成者,レビュアー,テスト結果",
    "件名,変更ID,作成者,審査者",
    "No,件名,変更ID,作成者,審査者",
    "管理番号,変更内容,変更ID,要求ID,実装者,レビュアー",
  ],
  designs: [
    "設計ID,設計名,要求ID,設計理由,承認者",
    "設計ID,件名,要求ID,優先度,承認者",
    "No,件名,設計ID,要求ID,承認者",
  ],
  requirements: [
    "要求ID,要求内容,優先度,承認者",
    "要求ID,要求内容,重要度,版,承認者,試験ID",
    "要求ID,要求,理由,出典,承認者",
    "要求ID,要件,優先度,状態",
    "要求ID,要求内容,片方だけでよい理由,承認者",
    "No,要求内容,要求ID,版,承認者,変更ID,レビュー担当",
  ],
  requiredTests: [
    "試験ID,試験名,要求ID,優先度,条件",
    "試験ID,試験名,要求ID,要求内容,期待結果",
    "試験ID,試験内容,要求ID,重要度,期待値の根拠",
    "試験ID,試験名,前提条件,手順,期待結果",
    "No,試験名,試験ID,要求ID",
  ],
  testResults: [
    "試験ID,試験名,要求内容,結果,実施日",
    "試験ID,試験名,優先度,結果,対象版",
    "試験ID,試験名,期待結果,実際の結果,合否,実施日",
    "試験ID,試験名,期待結果,結果,不合格の理由",
    "試験ID,概要,重要度,結果,対象版,担当者",
    "試験ID,試験名,1回目,2回目,最終結果",
    "試験番号,確認項目,判定,備考",
    "No,試験名,試験ID,結果,実施日",
  ],
  risks: [
    "リスクID,リスク,発生確率,重大度,対策費,担当",
    "リスクID,リスク,影響額,対策費,優先度,担当",
    "リスクID,件名,確率,優先度,状態",
    "リスクID,リスク内容,対策,担当,期限",
    "No,リスク内容,発生確率,影響額,変更ID,レビュー担当",
  ],
  issues: [
    "課題ID,課題,優先度,担当,期限,状態",
    "課題ID,課題内容,担当,期限,対応結果",
    "課題ID,件名,担当,期限,状態,影響額",
    "課題ID,課題,担当,期限,延期の理由",
    "No,課題,担当,期限,状態,変更ID,レビュー担当",
  ],
  wbs: [
    "作業ID,作業名,日数,担当,優先度",
    "作業ID,作業名,開始日,終了日,日数,先行作業,状態",
  ],
  aiRuns: [
    "実行ID,変更ID,ツール,モデル,操作,結果,失敗理由",
    "実行番号,利用者,ツール,モデル,送信先,費用",
  ],
  exemptions: [
    "試験ID,件名,対象外の理由,承認者,失効日",
    "試験ID,条件,除外理由,承認者",
  ],
  "release.residualRisks": [
    "リスクID,残留リスク,影響額,受容者,期限,理由",
  ],
  controlTests: [
    "試験番号,操作の区分,結果,実施日,理由",
  ],
};
const guess = (csv) => guessTable(parseCsv(csv));
// 12回目の審査で別の担当が作った見出し。課題管理・試験管理ツールの書き出しと英語の見出しを含む
const HEADS_12 = {
  changes: [
    "PR番号,ブランチ,タイトル,作成者,レビュアー,ステータス",
    "変更ID,変更内容,対応する不具合ID,作成者,審査者,状態",
    "変更番号,対象機能,変更内容,重大度,実装者,レビュー者",
    "変更管理番号,申請日,変更内容,リスク,優先度,担当者,レビュー担当",
    "ID,変更ID,変更名,作成者,審査者,マージ日",
    "変更ID,件名,要求ID,作成者,審査者,却下の理由",
    "変更ID,件名,重大,作成者,審査者,審査した版",
    "変更ID,件名,作成者,審査者,テスト結果,テストID",
    "PR番号,タイトル,作成者,レビュアー,CI結果",
    "変更ID,件名,作成者,審査者,AI利用,モデル",
    "変更ID,件名,作成者,審査者,リスクID,発生確率",
    "変更ID,変更内容,深刻度,作成者,審査者",
    "変更ID,変更内容,理由,作成者,審査者,試験ID",
    "レビュー担当,変更ID,件名,作成者",
    "件名,作成者,レビュアー,PR番号",
    "変更ID,件名,要求ID,作成者,審査者,工数日数",
    "コミット,PR番号,要約,作成者,レビュアー,重要度",
    "変更ID,作成者,審査者,審査した版,審査結果",
    "プルリクエスト,説明,担当者,レビュアー,ツール",
    "変更番号,仕様,作成者,レビュアー",
  ],
  defects: [
    "#,トラッカー,ステータス,優先度,題名,担当者,更新日",
    "#,プロジェクト,トラッカー,親チケット,ステータス,優先度,題名,作成者,担当者,更新日,カテゴリ,対象バージョン,開始日,期日,予定工数",
    "種別,キー,件名,担当者,状態,優先度,登録日,期限日,更新日,登録者",
    "ID,プロジェクトID,プロジェクト名,キー,種別ID,種別,カテゴリー名,バージョン,発生バージョン,マイルストーン,件名,詳細,状態,優先度,完了理由,担当者,登録者",
    "Issue key,Issue id,Summary,Issue Type,Status,Priority,Resolution,Assignee,Reporter,Created",
    "ID,Work Item Type,Title,Assigned To,State,Severity,Priority,Tags",
    "Work Item Type,ID,Title,State,Severity",
    "Summary,Issue key,Issue id,Status,Priority,Assignee",
    "不具合No,発見日,発見者,現象,概要,重大度,原因,対策,状態",
    "障害No.,発生日時,件名,影響,重要度,対応状況,完了日",
    "不具合ID,発見した試験ID,件名,重大度,状態,発生確率",
    "不具合ID,件名,重大度,状態,修正した変更ID,レビュー担当,修正日",
    "バグID,件名,重要度,再現手順,期待結果,実際の結果,ステータス,テストケースID",
    "Bug ID,Summary,Steps,Expected Result,Actual Result,Severity,Status,Test Case ID",
    "不具合ID,件名,重大度,状態,対応日数",
    "不具合ID,件名,重大度,モデル,状態",
    "不具合ID,件名,重大度,状態,理由,試験ID",
    "不具合ID,件名,重大度,状態,残留リスク",
    "障害ID,件名,重大度,状態,確認結果,確認試験番号",
    "状態,重大度,件名,不具合ID",
    "No.,機能名,不具合内容,重大度,試験番号,判定",
    "管理番号,件名,深刻度,ステータス,変更番号,審査者,再試験結果,試験ID",
  ],
  issues: [
    "課題ID,課題内容,優先度,担当者,期限,状態",
    "課題No,起票日,起票者,課題,対応方針,担当,期限,状況",
    "課題番号,件名,影響額,担当者,期限,状態",
    "課題ID,課題,リスクID,担当,期限,状態",
    "課題ID,件名,理由,担当者,期限,状態",
  ],
  risks: [
    "リスクID,リスク,影響度,発生確率,対応策,担当,期限",
    "リスクNo,リスク内容,発生確率,影響額,優先度,担当者,状況",
    "リスクID,分類,リスク,発生確率,影響額,対策費,許容しない,残留リスク",
    "リスク番号,リスク事象,発生可能性,影響額,対策,担当",
    "Risk ID,Description,Probability,Impact,Mitigation Cost,Owner,Status",
    "リスクID,内容,確率,損失,重要度,担当,変更ID,レビュー担当",
    "ID,Risk,Probability,Impact,Owner",
  ],
  "release.residualRisks": [
    "番号,残留リスク,発生確率,受容者,期限",
    "リスクID,内容,受容者,受容日,期限",
    "不具合ID,件名,残留リスク,受容者,受容の期限",
  ],
  designs: [
    "設計ID,設計名,対応する要求ID,版,承認者,重要度",
    "設計ID,設計内容,要求ID,要求の版,設計理由",
    "設計書ID,設計ID,設計名,要求ID,試験ID",
    "設計番号,題名,要求ID,モデル,承認者",
    "要求ID,要求内容,設計ID,設計名,設計内容,承認者",
    "設計ID,件名,要求ID,変更ID,作成者,審査者",
    "設計ID,設計名,要求ID,レビュー結果,承認者",
    "設計ID,要求ID,仕様,版",
  ],
  requirements: [
    "要求ID,要求内容,優先度,版,承認者",
    "要件ID,要件名,要件内容,重要度,承認者",
    "要求ID,分類,要求,理由,出典,承認者",
    "要求ID,要求内容,試験ID,試験結果",
    "要求ID,要求内容,試験ID,期待結果",
    "ID,Requirement,Description,Priority,Version,Approver",
    "要求ID,要求内容,不具合ID,状態",
    "No,機能,要件,優先度,版",
    "要件番号,件名,要件内容,優先度",
    "要求ID,要求内容,変更理由,版",
    "要求ID,仕様,試験ID,試験名",
  ],
  requiredTests: [
    "試験ID,要求ID,試験名,前提条件,手順,期待結果,優先度",
    "試験ID,試験名,要求ID,重要度,期待値の根拠",
    "ID,Title,Section,Priority,Type,Expected Result",
    "テストケースID,テスト名,手順,期待結果,優先度,作成者,レビュアー",
    "試験ID,試験内容,要求ID,理由",
    "試験ID,試験名,要求ID,要求内容,期待結果",
    "試験番号,大項目,中項目,確認内容,期待結果,重要度",
    "試験ID,試験名,要求内容,要求ID",
    "Test Case ID,Title,Steps,Expected Result,Priority",
    "試験ID,試験観点,要求ID,重大度,条件",
  ],
  testResults: [
    "ID,Title,Status,Tested By,Tested On,Version,Defects",
    "Case ID,Title,Priority,Status,Run,Defects",
    "試験ID,試験名,期待結果,結果,実施日,実施者,不具合番号",
    "No.,試験項目,期待結果,判定,実施日,備考",
    "Test Case Id,Title,Outcome,Result,Run By",
    "実施日,試験ID,試験名,合否,対象版",
    "試験ID,試験名,モデル,結果,対象版",
    "試験ID,試験名,結果,不合格の理由,不具合ID",
    "試験ID,試験名,重要度,結果,実施日",
    "テストケースID,1回目,2回目,実施日",
    "試験ID,操作,結果,実施日",
    "試験番号,操作,結果,記録,実施日",
    "試験ID,要求内容,要求ID,結果,実施日",
    "試験ID,結果,変更ID,作成者,審査者",
    "Test ID,Test Name,Severity,Status,Build,Date",
    "試験ID,ツール,結果,対象版,実施日",
    "テストID,テスト名,優先度,テスト結果,バージョン",
    "試験ID,リスク,発生確率,結果,対象版",
    "試験ID,試験名,所要日数,結果,対象版",
    "対象版,試験ID,試験名,実行結果",
  ],
  aiRuns: [
    "実行ID,変更ID,利用者,AIツール,モデル,費用,結果",
    "作業ID,ツール名,利用者,日時,送信先",
    "日時,利用者,ツール,操作,結果,費用",
    "実行ID,変更ID,ツール,モデル,作成者,審査者",
    "実行ID,ツール,モデル,試験ID,結果",
    "Run ID,User,Tool,Model,Result,Cost",
  ],
  exemptions: [
    "試験ID,試験名,対象外の理由,承認者,失効日",
    "テストケースID,除外理由,承認者,対象版,期限",
    "試験ID,条件,理由,承認者,失効日,残留リスク",
    "試験ID,要求ID,対象外理由,承認者,重要度",
    "試験ID,試験名,理由,承認者,対象版,状態",
  ],
  wbs: [
    "作業ID,作業名,担当者,日数,先行作業,優先度",
    "番号,作業,所要日数,先行作業,状態",
  ],
  vendors: [
    "番号,会社名,AI利用可,契約: ツール,再委託先,承認済み再委託先",
  ],
  people: [
    "氏名,所属,段階,確保時間,担当する役割,ツール",
  ],
  samples: [
    "標本ID,確認内容,試行回数,失敗件数,結果",
  ],
  controlTests: [
    "番号,操作の区分,結果,記録,理由",
    "試験番号,許可・禁止,結果,記録あり,実施日",
  ],
};
test('取込み先の推定: 手がかりが1つの一覧を指すときだけ決め、食い違うときは候補を示して選んでもらう', () => {
  let asked = 0;
  let all = 0;
  for (const [want, heads] of [HEADS, MIXED, HEADS_12].flatMap(Object.entries))
    for (const head of heads) {
      const g = guess(`${head}\n${head.split(',').map(() => 'x').join(',')}\n`);
      all += 1;
      if (!g || g.rivals) {
        assert.ok(!g || (g.target === '' && Object.keys(g.mapping).length === 0), head);
        asked += 1;
      } else assert.equal(g.target, want, head);
    }
  assert.ok(asked / all < 0.2, `選んでもらう割合 ${asked}/${all}`);
  // 食い違う手がかり
  assert.deepEqual(guess('変更ID,件名,作成者,審査者,テスト結果,テストID\nx,x,x,x,x,x\n').rivals.toSorted(), ['changes', 'testResults']);
  assert.deepEqual(guess('設計ID,要求ID,仕様,版\nx,x,x,x\n').rivals.toSorted(), ['designs', 'requirements']);
});

/** 画面と同じ順に、取込み先の推定・行の読取り・同じ番号の行との合成を行う */
const take = (p, csv, target = guess(csv).target) => {
  const found = guess(csv);
  const g = found.target === target ? found : { headerRow: found.headerRow, ...guessColumns(parseCsv(csv), found.headerRow, target) };
  const olds = target.split('.').reduce((x, k) => x?.[k], p) || [];
  const m = mapRows(parseCsv(csv).slice(g.headerRow + 1), target, g.mapping, { headerRow: g.headerRow, olds });
  const mapped = Object.keys(IMPORTS[target].cols).filter((c) => g.mapping[c] !== undefined);
  const key = rowKey(target);
  const rows = m.items.map((o) => mergeRow(olds.filter((y) => key(y) === key(o)), o, target, mapped));
  const next = [...olds.filter((y) => !rows.some((x) => key(x) === key(y))), ...rows];
  const project = patch(p, [['set', target, next]]);
  return { ...m, target, rows, project, rec: judge(project).release.recommendation };
};
test('取込み: 不具合・不合格・自己審査の表を、別の一覧に決めつけて取り込まない', () => {
  for (const [target, csv, ask] of [
    ['defects', '課題キー,要約,優先度,ステータス,担当者\nPRJ-1,二重に請求される,Highest,進行中,dev-01\n'],
    ['defects', 'Issue key,Issue Type,Summary,Priority,Status,Assignee\nPRJ-1,Bug,double charge,Highest,Open,dev-01\n'],
    ['defects', 'No,件名,重大度,状態,変更ID,レビュー担当\n1,二重に請求される,Critical,未解決,C1,dev-09\n'],
    ['defects', '不具合ID,件名,重大度,状態,理由,試験ID\nB9,予約が消える,Critical,未対応,原因調査中,T1\n'],
    ['testResults', '変更ID,試験ID,結果,対象版,条件,実施日,審査者\nC1,T1,不合格,V2,C,2026-04-19,TL-1\n', true],
    ['testResults', '設計ID,試験ID,要求ID,結果,対象版,実施日\nD1,T1,R1,不合格,V2,2026-09-01\n', true],
    ['testResults', '不具合ID,試験ID,概要,結果,対象版,実施日\nBUG-1,T1,再確認,不合格,V2,2026-09-01\n'],
    ['changes', '変更ID,件名,作成者,審査者,テスト結果,テストID\nC2,自己審査,dev-01,dev-01,合格,T1\n', true],
    ['changes', '変更ID,件名,要求ID,作成者,審査者,工数日数\nC2,自己審査,R1,dev-01,dev-01,3\n', true],
  ]) {
    const g = guess(csv);
    assert.equal(g.target, ask ? '' : target, csv);
    if (ask) assert.ok(g.rivals.includes(target), csv);
    const x = take(base, csv, target);
    assert.notEqual(x.rec, OK, csv);
    if (target !== 'changes') assert.deepEqual([x.project.changes, x.project.designs], [base.changes, base.designs], csv);
  }
});
test('取込み: 同じ番号で内容の違う行が登録済みに2件あるときは、どちらも変えずに知らせる', () => {
  const [design, change, person] = [base.designs[0], base.changes[0], base.people.find((x) => x.id === 'TL-1')];
  const cases = [
    ['designs', { ...design, reqVersion: 'v0' }, '設計ID,対応する要求\nD1,"R1、R2"\n'],
    ['changes', { ...change, author: 'TL-1' }, '変更ID,件名,審査者,審査した版\nC1,照会の認可,TL-1,V2\n'],
    ['changes', { ...change, aiRunIds: ['AI-1', 'AI-99'] }, '変更ID,件名,審査者,審査した版\nC1,照会の認可,TL-1,V2\n'],
    ['people', { ...person, weeklyHours: 2 }, '要員ID,段階,評価者,評価日\nTL-1,R08:3,評価者-1,2026-01-15\n'],
    ['requirements', { ...base.requirements[0], pairReqIds: ['R77'] }, `要求ID,要求内容,版,承認者\nR1,${base.requirements[0].text},v1,業務責任者\n`],
  ];
  for (const [target, twin, csv] of cases) {
    const p = patch(base, [['set', target, [...base[target], twin]]]);
    const before = judge(p).release.recommendation;
    const x = take(p, csv, target);
    assert.deepEqual([x.rows, x.twins, x.project[target], x.rec], [[], [{ row: 2, id: twin.id }], p[target], before], target);
    // 内容まで同じ2行なら、どちらを直しても失う記録がない
    const y = take(patch(base, [['set', target, [...base[target], structuredClone(twin.id === 'D1' ? design : base[target].find((v) => v.id === twin.id))]]]), csv, target);
    assert.deepEqual([y.rows.length, y.twins], [1, []], target);
  }
  // 内容の同じ2行に、変わっていない行を取り込んでも、表にない承認の記録は消えない
  const [r1] = base.requirements;
  const same = take(patch(base, [['add', 'requirements', structuredClone(r1)]]), `要求ID,要求内容,版\nR1,${r1.text},${r1.version}\n`);
  assert.deepEqual(same.rows, [r1]);
});
test('取込み: 値があるのに取り込まない列を返し、別の一覧の中心になる列には一覧の名前を付ける', () => {
  const rows = parseCsv('不具合ID,件名,重大度,状態,備考,空の列\nB9,二重に請求される,Critical,未解決,至急,\n');
  const names = (target, mapping, choices) => leftOut(rows, 0, mapping, target, choices).map((x) => `${x.name}${x.of ? `→${x.of}` : ''}`);
  assert.deepEqual(names('defects', { id: 0, title: 1, severity: 2, status: 3 }), ['備考']);
  assert.deepEqual(names('issues', { title: 1, status: 3, id: '' }), ['不具合ID', '重大度→不具合', '備考']);
  assert.deepEqual(names('changes', { id: 0, title: 1 }, [3]), ['重大度→不具合', '備考']);
});
