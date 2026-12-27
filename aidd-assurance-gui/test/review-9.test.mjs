// 修正の再確認で見つかった誤りの再発防止（判定と取込み）。入力と期待は、審査の担当が書いた再現手順から取った。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as E from '../src/engine.js';
import { IMPORTS, guessTable, mapRows, mergeRow, parseCsv, rowKey } from '../src/io.js';
import { patch } from './golden-util.mjs';

const load = (n) => JSON.parse(readFileSync(new URL(`../data/${n}`, import.meta.url)));
const { base } = load('golden-add.json');
const cat = load('catalog.json');
const judge = (p) => {
  const r = E.analyze(p, cat);
  return { r, of: (id) => r.findings.filter((f) => f.ruleId === id), rec: r.release.recommendation };
};
const run = (...ops) => judge(patch(base, ops));
const OK = '出荷可の勧告';
const NG = '出荷保留の勧告';
const WAIT = '出荷保留の勧告（確認待ち）';
const simple = (text, more = {}) => [
  ['add', 'requirements', { id: 'R3', text, version: 'v1', approvedBy: '業務責任者', critical: false, ...more }],
  ['add', 'designs.0.reqIds', 'R3'],
  ['add', 'changes.0.reqIds', 'R3'],
  ['add', 'requiredTests', { ...base.requiredTests[0], testId: 'T-R3', title: '許可', reqId: 'R3', polarity: 'allow', critical: false, reqVersion: 'v1' }],
  ['add', 'testResults', { ...base.testResults[0], testId: 'T-R3' }],
];
const kind = (...ops) => { const x = run(...ops); return [x.of('TA-30').map((f) => `${f.severity} ${f.status}`).join(), x.rec]; };
/** 画面と同じ順に、取込み先の推定・行の読取り・同じ番号の行との合成を行う */
const take = (p, target, csv) => {
  const rows = parseCsv(csv);
  const guess = guessTable(rows);
  assert.equal(guess?.target, target, `取込み先の推定 ${guess?.target}`);
  const olds = target.split('.').reduce((x, k) => x?.[k], p) || [];
  const read = mapRows(rows.slice(guess.headerRow + 1), target, guess.mapping, { headerRow: guess.headerRow, header: rows[guess.headerRow], olds });
  const mapped = Object.keys(IMPORTS[target].cols).filter((c) => guess.mapping[c] !== undefined);
  const key = rowKey(target);
  const items = read.items.map((o) => mergeRow(olds.filter((y) => key(y) === key(o)), o, target, mapped));
  return { ...read, items, project: patch(p, [['set', target, [...olds.filter((x) => !items.some((y) => key(y) === key(x))), ...items]]]) };
};

test('変更の「制御の変更」「AI利用」: 未記入は「なし」とみなさず、確認待ちにする', () => {
  for (const k of ['controlChange', 'aiUsed']) for (const v of ['', '  ', '-', null]) assert.equal(run(['set', `changes.0.${k}`, v]).rec === OK, false, `${k} ${v}`);
  assert.equal(run(['set', 'changes.0.controlChange', 'なし']).rec, OK);
  const added = take(base, 'changes', '変更ID,件名,要求ID,作成者,審査者,審査した版,重要,制御の変更,AI利用\nC2,設定の見直し,R1,dev-01,TL-1,V2,○,,\n');
  assert.deepEqual([added.items[0].controlChange, added.items[0].aiUsed], ['', '']);
  assert.deepEqual([judge(added.project).rec, judge(added.project).of('TR-12').length, judge(added.project).of('TR-14').length], [WAIT, 1, 1]);
});
test('取込み: 「○」の列の空欄は、登録済みの「はい」を消さず、行番号つきで知らせる', () => {
  const p = patch(base, [['set', 'changes.0.controlChange', true]]);
  assert.equal(judge(p).rec, NG);
  const head = '変更ID,件名,要求ID,作成者,審査者,審査した版,制御の変更\n';
  const blank = take(p, 'changes', `${head}C1,${base.changes[0].title || '照会'},"R1,R2",dev-01,TL-1,V2,\n`);
  assert.deepEqual([blank.items[0].controlChange, judge(blank.project).rec], [true, NG]);
  assert.match(blank.invalid.map((v) => `${v.row} ${v.column} ${v.value}`).join(), /2 制御の変更 空欄（登録済みの「はい」を残す/);
  assert.equal(take(p, 'changes', `${head}C1,照会,"R1,R2",dev-01,TL-1,V2,いいえ\n`).items[0].controlChange, false);
  const req = take(base, 'requirements', `要求ID,要求,版,重要\nR1,${base.requirements[0].text},v1,\n`);
  assert.equal(req.items[0].critical, true);
  const person = patch(base, [['set', 'people.0.trainee', true]]);
  assert.equal(take(person, 'people', `要員ID,段階,育成中\n${base.people[0].id},"R08:3",\n`).items[0].trainee, true);
});
test('取込み先の推定: 不具合や試験の一覧に変更IDとレビュー担当の列があっても、変更の一覧とはみなさない', () => {
  const bug = take(base, 'defects', '不具合ID,件名,重大度,状態,要求ID,変更ID,担当者,レビュー担当\nB9,他人の予約が見える,Critical,未対応,R1,C1,dev-01,TL-1\n');
  assert.deepEqual([bug.project.defects.length, bug.project.changes, judge(bug.project).rec], [base.defects.length + 1, base.changes, NG]);
  const guess = (head) => guessTable(parseCsv(`${head}\n${head.split(',').map(() => 'x').join(',')}\n`))?.target;
  assert.equal(guess('試験ID,要求ID,試験内容,作成者,レビュー者,変更ID,重要'), 'requiredTests');
  assert.equal(guess('変更ID,件名,要求ID,作成者,審査者,AI実行ID'), 'changes');
});
test('取込み: 内容が変わらない行の記録は消さない', () => {
  const bug = { id: 'B3', title: '集計の誤り', severity: 'High', status: 'closed', closedAs: '却下', closeReason: '仕様どおり', closedBy: '業務責任者' };
  const p = patch(base, [['add', 'defects', bug]]);
  for (const word of ['クローズ', '却下']) {
    const x = take(p, 'defects', `不具合ID,件名,重大度,状態\nB3,集計の誤り,High,${word}\n`);
    assert.deepEqual([x.items[0].closedAs, x.items[0].closeReason, x.items[0].closedBy, judge(x.project).rec], ['却下', '仕様どおり', '業務責任者', OK], word);
  }
  const reopened = take(p, 'defects', '不具合ID,件名,重大度,状態\nB3,集計の誤り,High,対応中\n').items[0];
  assert.deepEqual([reopened.status, reopened.closedAs, reopened.closeReason], ['open', '', '']);
  const order = take(base, 'changes', `変更ID,要求ID,作成者,審査者\nC1,"R2,R1",${base.changes[0].author},${base.changes[0].reviewer}\n`);
  assert.deepEqual([order.items[0].reviewedVersion, judge(order.project).rec], [base.changes[0].reviewedVersion, OK]);
  const risk = mergeRow([{ ...base.release.residualRisks[0], refs: ['B1', 'B2'] }], { id: 'RR-1', refs: ['B2', 'B1'] }, 'release.residualRisks', ['id', 'refs']);
  assert.equal(risk.acceptedBy, base.release.residualRisks[0].acceptedBy);
  const { blocked: _, ...ran } = base.aiRuns[0];
  const denied = { ...ran, id: 'AI-2', result: 'denied', failReason: '許可外の送信先' };
  assert.deepEqual(mergeRow([denied], { id: 'AI-2', result: 'denied', blocked: true }, 'aiRuns', ['id', 'result']), { ...denied, blocked: true });
});
test('取込み: 会社名の表記を直しても、納入物・申告・「不可」の契約は残し、前の会社への許可だけを空欄に戻す', () => {
  const vendor = (aiAllowed) => ({ id: 'V1', name: 'B社', contract: { aiAllowed, tools: [] }, declared: { aiUsed: false }, subs: [], deliverables: [{ id: 'DL1', name: '画面一式', hasRequirementMap: false }] });
  const no = take(patch(base, [['set', 'vendors', [vendor(false)]]]), 'vendors', '番号,会社名,契約: AI利用可\nV1,株式会社B,不可\n').items[0];
  assert.deepEqual([no.contract.aiAllowed, no.declared, no.deliverables.length], [false, { aiUsed: false }, 1]);
  const renamed = mergeRow([vendor(true)], { id: 'V1', name: '株式会社B' }, 'vendors', ['id', 'name']);
  assert.deepEqual([renamed.contract.aiAllowed, renamed.deliverables.length], ['', 1]);
});
test('拒否の条件: 「お断りとする」「できない扱いとする」は拒否の条件、物を指すだけか決められない文は確認待ちにする', () => {
  for (const t of ['営業時間外の来店予約はお断りとする。', '20歳未満の申込みはお断りです。', '定員に達した後の申込みは、お断り申し上げる。', 'お断りさせていただく場合がある。', '同意書のない手術は予約できない扱いとする。',
    '期限切れの切符は使えない扱いにする。', '滞納者の申込みは受け付けない決まりとする。', '配車できない運用とする。', '権限のない利用者は管理画面を開けない。', '担当者以外は薬を受け取れない。'])
    assert.deepEqual(kind(...simple(t)), ['High 確定', NG], t);
  for (const t of ['患者が閲覧できない所見を医師だけに表示する。', '監査の記録は削除できない保存先に書く。', '一般職員が編集できない項目は、給与と評価である。', '締切後は提出できない画面を表示する。', '出席できない日を登録できる。'])
    assert.deepEqual(kind(...simple(t)), ['Medium 不明', WAIT], t);
  for (const t of ['来館できない利用者は電話で申し込める。', '電話に出られない場合は、折り返す。']) assert.deepEqual(kind(...simple(t)), ['Medium 候補', OK], t);
  // 人が「許可だけでよい理由」と承認者を記録するか、拒否の試験を足せば進める
  const t = '使えない端末がある場合は、予備の端末で受付できる。';
  assert.deepEqual(kind(...simple(t, { pairReason: '端末の状態を述べた文で、拒否の条件ではない' })), ['', OK]);
  assert.deepEqual(kind(...simple(t, { pairReason: '要確認' })), ['Medium 不明', WAIT]);
});
test('名前と記録の欄: 姓の「Ng」は名前として読み、出典・利用者・関門の記録の「×」「対象外」は記録とみなさない', () => {
  assert.equal(run(['set', 'changes.0.reviewer', 'Ng'], ['set', `people.${base.people.findIndex((x) => x.id === base.changes[0].reviewer)}.id`, 'Ng']).rec, OK);
  assert.equal(E.notName('NG'), true);
  for (const v of ['×', '対象外', '済', '要確認']) {
    assert.equal(run(['set', 'requiredTests.0.basisRef', v]).rec, WAIT, v);
    assert.equal(run(['set', 'aiRuns.0.user', v]).rec, WAIT, v);
    assert.equal(run(['set', 'gates.G0-1.note', v]).rec, WAIT, v);
  }
  for (const v of ['2026-04-01 議事録', '認可表v1', 'OK判定の記録']) assert.deepEqual([run(['set', 'requiredTests.0.basisRef', v]).rec, run(['set', 'gates.G0-1.note', v]).rec], [OK, OK], v);
  const sub = (v) => E.tidy({ vendors: [{ contract: { subcontract: v } }] }).vendors[0].contract.subcontract;
  assert.deepEqual(['要承認', '禁止', '可', '要確認', '確認中'].map(sub), ['要承認', '禁止', '可', '', '']);
});
test('欄に合わない値: 真偽値・0・配列は記録とみなさず、範囲外の段階は認めない', () => {
  const paths = ['requirements.0.approvedBy', 'requiredTests.0.expectedBy', 'requiredTests.0.basisRef', 'changes.0.author', 'aiRuns.0.user', 'gates.G0-1.note', 'requirements.0.text'];
  for (const path of paths) for (const v of [false, true, 0, [], {}, ['x']]) assert.equal(run(['set', path, v]).rec === OK, false, `${path} ${JSON.stringify(v)}`);
  for (const v of [30, 20260420, -1, 4]) assert.equal(run(...base.people.map((x, i) => ['set', `people.${i}.levels`, Object.fromEntries(Object.keys(x.levels).map((k) => [k, v]))])).rec, NG, v);
});
