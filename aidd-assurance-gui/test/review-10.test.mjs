// 10回目の確認で見つかった誤りの再発防止（判定と取込み）。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as E from '../src/engine.js';
import { IMPORTS, guessTable, mapRows, mergeRow, parseCsv, rowKey } from '../src/io.js';
import { patch } from './golden-util.mjs';

const load = (n) => JSON.parse(readFileSync(new URL(`../data/${n}`, import.meta.url)));
const { base } = load('golden-add.json');
const cat = load('catalog.json');
const run = (...ops) => E.analyze(patch(base, ops), cat).release.recommendation;
const OK = '出荷可の勧告';

test('要求の本文、AIモデル名、残留リスク名が「×」「済」「対象外」だけなら、空欄と同じに扱う', () => {
  assert.equal(run(), OK);
  for (const path of ['requirements.0.text', 'aiRuns.0.model', 'release.residualRisks.0.title']) {
    const blank = run(['set', path, '']);
    assert.notEqual(blank, OK, path);
    for (const v of ['×', '済', '対象外', ' ○ ']) assert.equal(run(['set', path, v]), blank, `${path} ${v}`);
  }
  assert.equal(run(['set', 'aiRuns.0.model', 'NG-1']), run(), '印を含むだけの名前は残す');
});

test('記録を2つ同時に欠かしても、出荷可の勧告に変わらない', () => {
  const paths = ['requirements.0.approvedBy', 'requiredBaseline.at', 'aiPolicy.validUntil', 'controlTests.0.outcome', 'testResults.0.version', 'release.residualRisks.0.acceptedBy', 'changes.0.reviewer', 'project.asOf', 'project.candidateVersion', 'gates.G0-1.note', 'people', 'vendors', 'designs', 'requiredTests.0.testId'];
  for (const a of paths) {
    if (run(['set', a, '']) === OK) continue;
    for (const b of paths) if (a !== b && !b.startsWith(`${a}.`)) assert.notEqual(run(['set', a, ''], ['set', b, '']), OK, `${a} ${b}`);
  }
});

/** 画面と同じ順に、取込み先の推定・行の読取り・同じ番号の行との合成を行う */
const guess = (csv) => guessTable(parseCsv(csv));
const take = (p, csv) => {
  const g = guess(csv);
  const olds = g.target.split('.').reduce((x, k) => x?.[k], p) || [];
  const m = mapRows(parseCsv(csv).slice(g.headerRow + 1), g.target, g.mapping, { headerRow: g.headerRow, olds });
  const mapped = Object.keys(IMPORTS[g.target].cols).filter((c) => g.mapping[c] !== undefined);
  const key = rowKey(g.target);
  const rows = m.items.map((o) => mergeRow(olds.filter((y) => key(y) === key(o)), o, g.target, mapped));
  const next = [...olds.map((y) => rows.find((x) => key(x) === key(y)) || y), ...rows.filter((x) => !olds.some((y) => key(y) === key(x)))];
  const project = patch(p, [['set', g.target, next]]);
  return { ...m, target: g.target, rows, project, rec: E.analyze(project, cat).release.recommendation };
};
const NG = '出荷保留の勧告';

test('取込み先は、種類の分かる番号のうち、いちばん左の列で決める', () => {
  for (const [head, want] of [
    ['No,変更ID,件名,要求ID,作成者,審査者,審査した版', 'changes'],
    ['項番,変更ID,変更内容,対応する要求,実装者,レビュアー,AI利用', 'changes'],
    ['管理番号,変更ID,件名,審査者', 'changes'],
    ['設計ID,対応する要求,承認者', 'designs'],
    ['不具合ID,件名,重大度,要求ID', 'defects'],
    ['不具合ID,件名,重大度,状態,変更ID,レビュー担当', 'defects'],
    ['課題ID,件名,担当,期限,変更ID,レビュー担当', 'issues'],
    ['試験ID,試験名,要求ID,変更ID,レビュー担当', 'requiredTests'],
    ['要求ID,試験ID,試験名', 'requiredTests'],
    ['リスクID,残留リスク,受容者,期限', 'release.residualRisks'],
    ['リスクID,リスク,発生確率,対策期限', 'risks'],
    ['要求ID,要求内容,版,承認者', 'requirements'],
  ])
    assert.equal(guess(`${head}\n${head.split(',').map((_, i) => `x${i}`).join(',')}\n`)?.target, want, head);
  const self = take(base, 'No,変更ID,件名,要求ID,作成者,審査者,審査した版\n1,C2,自己審査の変更,R1,dev-01,dev-01,V2\n');
  assert.deepEqual([self.target, self.rec], ['changes', NG]);
});

test('空欄の列で、合わない記録（再委託先、根拠にした要求の版、「重要」）が消えて出荷可に変わらない', () => {
  const vendor = patch(base, [
    ['add', 'vendors', { id: 'V1', name: 'B社', contract: { aiAllowed: true, tools: ['ToolA'], subcontract: '要承認', approvedSubs: ['C社'] }, declared: { aiUsed: true, tools: ['ToolA'] }, subs: ['C社', 'D社'], deliverables: [] }],
  ]);
  const v = take(vendor, '番号,会社,AI利用可,再委託先\nV1,B社,可,\n');
  assert.deepEqual([v.target, v.rows[0].subs, v.rec], ['vendors', ['C社', 'D社'], NG]);
  assert.match(v.invalid.map((x) => `${x.row} ${x.column} ${x.value}`).join(), /2 再委託先 空欄（登録済みの「C社、D社」を残す/);
  assert.deepEqual(take(vendor, '番号,会社,AI利用可,再委託先\nV1,B社,可,なし\n').rows[0].subs, []);

  const design = { id: 'D1', title: '認可', reqIds: ['R1', 'R2'], text: '認可の方式', version: 'd1', approvedBy: 'TL-1', reqVersion: 'v0' };
  const old = patch(base, [['set', 'designs', [design]]]);
  assert.equal(E.analyze(old, cat).release.recommendation, NG);
  const kept = take(old, '設計ID,件名,要求ID,設計の内容,根拠にした要求の版\nD1,認可,"R1,R2",認可の方式,\n');
  assert.deepEqual([kept.rows[0].reqVersion, kept.rec, kept.invalid.length], ['v0', NG, 1]);
  const moved = take(old, '設計ID,件名,要求ID,設計の内容,根拠にした要求の版\nD1,認可,"R1,R2",認可の方式,v1\n');
  assert.deepEqual([moved.rows[0].reqVersion, moved.rows[0].approvedBy], ['v1', ''], '根拠の版が変われば、前の版に基づく承認は残さない');

  const { text } = base.requirements[0];
  const noId = take(base, `要求,版,重要\n${text},${base.requirements[0].version},\n`);
  assert.deepEqual([noId.rows[0].id, noId.rows[0].critical, noId.invalid.length], [base.requirements[0].id, true, 1], '番号の列がなくても同じ');
});

test('要員の「担当する役割」の空欄は、登録済みの割当てを残す', () => {
  const who = base.people[0];
  const r = take(base, `要員ID,段階,担当する役割\n${who.id},"${Object.entries(who.levels).map(([k, v]) => `${k}:${v}`).join('、')}",\n`);
  assert.deepEqual([r.target, r.rows[0].assigned, r.invalid.length], ['people', who.assigned, 1]);
});

test('空欄の列が登録済みの値を消すときは、行と列を知らせる', () => {
  const run1 = take(base, '実行ID,ツール,利用者\nAI-1,ToolA,\n');
  assert.deepEqual(run1.cleared.map((x) => [x.row, x.column, x.was]), [[2, '利用者', base.aiRuns[0].user]]);
  assert.deepEqual(take(base, `実行ID,ツール,利用者\nAI-1,ToolA,${base.aiRuns[0].user}\n`).cleared, []);
  assert.deepEqual(take(base, '実行ID,ツール,利用者\nAI-9,ToolA,\n').cleared, [], '新しい行は対象にしない');
});

test('拒否の条件: 区分として定める文と語の途中の改行は言い切り、断る側か決められない文は確認待ち、「できなくても」は候補とする', () => {
  const kind = (text) => {
    const p = patch(base, [
      ['add', 'requirements', { id: 'R3', text, version: 'v1', approvedBy: '業務責任者', critical: false }],
      ['add', 'designs.0.reqIds', 'R3'],
      ['add', 'changes.0.reqIds', 'R3'],
      ['add', 'requiredTests', { ...base.requiredTests[0], testId: 'T-R3', title: '許可', reqId: 'R3', polarity: 'allow', critical: false, reqVersion: 'v1' }],
      ['add', 'testResults', { ...base.testResults[0], testId: 'T-R3' }],
    ]);
    const r = E.analyze(p, cat);
    return [r.findings.filter((f) => f.ruleId === 'TA-30').map((f) => `${f.severity} ${f.status}`).join(), r.release.recommendation];
  };
  const table = [
    [['High 確定', NG], ['担当外の職員は、カルテを閲覧できない職員とみなす。', '滞納のある会員は、新しい本を予約できない会員となる。', '休会中の会員は施設を予約できない会員と判定する。', '卒業生は図書を予約できない利用者に変更する。', '閉館後は入館できない時間となる。', '期限後の申請は登録でき\nない。', '期限後は登録できない\n会員は窓口で申し込む。', '期限後の申込みはお断り致します。', '期限後は申請できず、窓口へ案内する。']],
    [['Medium 不明', '出荷保留の勧告（確認待ち）'], ['定員に達した講座の申込みには、お断りの返信を送る。', '期限後の申込みはお断りメールを送って終了する。', '採用のお断り状を印刷する。', '寄付のお断り件数を月ごとに集計する。', '期限後は申請できずに終了する。', '不在で荷物を受け取れず持ち戻った場合は、再配達を申し込める。']],
    [['Medium 候補', OK], ['通知メールを受け取れなくても、画面で結果を確認できる。', '患者が画面を開けなくても、窓口で予約を確認できる。', '行を開けずに明細を印刷する。', '来館できなくても電話で申し込める。', '予約できない会員に登録の案内を送る。']],
    [['', OK], ['少なくとも1件を表示する。', '断りなく住所を変更した会員を一覧で示す。']],
  ];
  for (const [want, texts] of table) for (const t of texts) assert.deepEqual(kind(t), want, t);
});
