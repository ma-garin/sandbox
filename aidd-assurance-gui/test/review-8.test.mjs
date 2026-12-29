// 修正の確認で見つかった誤りの再発防止（判定と取込み）。入力と期待は、審査の担当が書いた再現手順から取った。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as E from '../src/engine.js';
import { IMPORTS, guessTable, mapRows, mergeRow, parseCsv } from '../src/io.js';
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
const at = (id) => base.people.findIndex((x) => x.id === id);
const simple = (text) => [
  ['add', 'requirements', { id: 'R3', text, version: 'v1', approvedBy: '業務責任者', critical: false }],
  ['add', 'designs.0.reqIds', 'R3'],
  ['add', 'changes.0.reqIds', 'R3'],
  ['add', 'requiredTests', { ...base.requiredTests[0], testId: 'T-R3', title: '許可', reqId: 'R3', polarity: 'allow', critical: false, reqVersion: 'v1' }],
  ['add', 'testResults', { ...base.testResults[0], testId: 'T-R3' }],
];
/** 表を取り込んだ後の案件。画面と同じ順に、見出しの推定・行の読取り・同じ番号の行との合成を行う */
const take = (p, target, csv, more = {}) => {
  const rows = parseCsv(csv);
  const guess = guessTable(rows);
  assert.equal(guess?.target, target, `取込み先の推定 ${guess?.target}`);
  const olds = target.split('.').reduce((x, k) => x?.[k], p) || [];
  const read = mapRows(rows.slice(guess.headerRow + 1), target, guess.mapping, { headerRow: guess.headerRow, header: rows[guess.headerRow], olds, ...more });
  const mapped = Object.keys(IMPORTS[target].cols).filter((c) => guess.mapping[c] !== undefined);
  const key = (x) => (target === 'requiredTests' ? `${x.testId}@${x.condition || ''}` : x.id);
  const items = read.items.map((o) => mergeRow(olds.filter((y) => key(y) === key(o)), o, target, mapped));
  const list = [...olds.filter((x) => !items.some((y) => key(y) === key(x))), ...items];
  return { ...read, items, project: patch(p, [['set', target, list]]) };
};

test('名前と読めない語: 「要確認」「×」「済」を、承認者・確認者・判断者の名前とみなさない', () => {
  assert.equal(run().rec, OK);
  for (const v of ['要確認', '承認待ち', '申請中', '調整中', '対象外', '差戻し', '要承認', '×', '○', '済', '承認済み']) {
    assert.equal(run(['set', 'requirements.0.approvedBy', v]).rec, NG, v);
    assert.notEqual(run(['set', 'release.residualRisks.0.acceptedBy', v]).rec, OK, v);
    assert.equal(E.notName(v), true, v);
  }
  assert.equal(run(...base.requiredTests.map((_, i) => ['set', `requiredTests.${i}.expectedBy`, '要確認'])).rec, WAIT);
  const bug = { id: 'B2', title: '担当外に見える', severity: 'High', status: 'closed', closedAs: '却下' };
  assert.equal(run(['add', 'defects', { ...bug, closeReason: '仕様どおり', closedBy: '業務責任者' }]).rec, OK);
  assert.notEqual(run(['add', 'defects', { ...bug, closeReason: '要確認', closedBy: '業務責任者' }]).rec, OK);
  assert.notEqual(run(['add', 'defects', { ...bug, closeReason: '仕様どおり', closedBy: '要確認' }]).rec, OK);
  assert.equal(run(...['testedHash', 'reviewedHash', 'deliverHash'].map((k) => ['set', `release.${k}`, '確認中'])).rec, WAIT);
  for (const v of ['業務責任者', 'QA-1', '田中', '12345', '審査中央部']) assert.equal(E.notName(v), false, v);
});
test('「はい」だと厳しくなる項目: 「不明」は「はい」とみなし、「－」「なし」は「いいえ」とみなす', () => {
  for (const v of ['不明', '未確認', '未定', '要確認']) {
    assert.equal(run(['set', `people.${at('TL-1')}.trainee`, v]).rec, NG, v);
    assert.equal(run(['set', 'changes.0.controlChange', v]).rec === OK, run(['set', 'changes.0.controlChange', true]).rec === OK, v);
    assert.equal(run(['set', 'changes.0.aiUsed', v]).rec, run(['set', 'changes.0.aiUsed', true]).rec, v);
  }
  for (const v of ['－', 'なし', '', 'N/A', '該当しない']) assert.equal(run(['set', `people.${at('TL-1')}.trainee`, v]).rec, OK, v);
  // 協力会社の申告は、読めなければ確認待ちのままにする
  assert.equal(E.tidy({ vendors: [{ declared: { aiUsed: '不明' } }] }).vendors[0].declared.aiUsed, null);
});
test('拒否の条件: 物を指すだけか決められない文は確認待ち、役割や区分として定める文は拒否の条件とする', () => {
  const kind = (t) => { const x = run(...simple(t)); return [x.of('TA-30').map((f) => `${f.severity} ${f.status}`).join(), x.rec]; };
  for (const t of ['使えない端末がある場合は、予備の端末で受付できる。', '読めないバーコードは、番号を手で入力できる。', '使えなくなった端末を台帳から外す。', '開けられない箱は倉庫の担当へ回す。',
    '漢字が読めない子ども向けに、ふりがなを表示する。', '電話を断る患者には郵便で通知する。', '利用できない機能は灰色で表示する。', '進められない作業は、理由を付けて保留にする。'])
    assert.deepEqual(kind(t), ['Medium 不明', WAIT], t);
  for (const t of ['兼務の職員は、自分が起票した伝票を承認できない担当者として登録する。', '研修中の職員は、返金を実行できない職員として扱う。', '延滞中の会員は予約できない会員になる。', '延滞者は、貸出を許可しない者に含める。',
    '18時以降は受け付けない時間帯に設定する。', '本人以外は閲覧できない画面を用意する。', '締切後の申込みは断ります。', '締切後の申込みはお断りします。'])
    assert.deepEqual(kind(t), ['High 確定', NG], t);
  // 断る側と断られた側のどちらの連絡かは、文から決められない
  assert.deepEqual(kind('お断りの連絡を受けた取引先を一覧に示す。'), ['Medium 不明', WAIT]);
});
test('取込み: 内容か版が変わった行では、表にない承認・受容・確認の記録を空欄に戻す', () => {
  const v2 = patch(base, base.requiredTests.flatMap((t, i) => (t.reqId === 'R1' ? [['set', `requiredTests.${i}.reqVersion`, 'v2']] : [])));
  const req = take(v2, 'requirements', `要求ID,要求,版\nR1,${base.requirements[0].text},v2\n`);
  assert.deepEqual([req.items[0].version, req.items[0].approvedBy, req.items[0].critical, judge(req.project).rec], ['v2', '', true, NG]);
  const same = take(base, 'requirements', `要求ID,要求,版\nR1,${base.requirements[0].text},v1\n`);
  assert.deepEqual(same.items[0], base.requirements[0]);
  const deny = take(patch(base, [['set', 'controlTests.0.outcome', 'done']]), 'controlTests', '試験番号,操作の区分,結果\nK1,禁止,拒否\n');
  assert.deepEqual([deny.items[0].outcome, deny.items[0].logged, deny.items[0].at, judge(deny.project).rec], ['denied', '', '', WAIT]);
  const risk = mergeRow([base.release.residualRisks[0]], { id: 'RR-1', title: '個人情報の誤表示', refs: ['B1'] }, 'release.residualRisks', ['id', 'title', 'refs']);
  assert.deepEqual([risk.title, risk.acceptedBy, risk.due], ['個人情報の誤表示', '', '']);
  const late = mergeRow([base.release.residualRisks[0]], { id: 'RR-1', due: '2027-12-31' }, 'release.residualRisks', ['id', 'due']);
  assert.deepEqual([late.title, late.acceptedBy, late.due], [base.release.residualRisks[0].title, '', '2027-12-31']);
  const person = base.people[at('QA-1')];
  const merge = (row, cols) => mergeRow([{ ...person, levels: { R11: 3, R05: 1 }, trainee: true }], { id: person.id, ...row }, 'people', ['id', ...cols]);
  assert.deepEqual(merge({ levels: { R05: 1, R11: 3 } }, ['levels']).evaluator, person.evaluator, '順序だけの違い');
  assert.deepEqual([merge({ levels: { R11: 2 } }, ['levels']).evaluator, merge({ levels: { R11: 2 } }, ['levels']).trainee], ['', true]);
  assert.equal(merge({ weeklyHours: 20 }, ['weeklyHours']).evaluator, person.evaluator, '評価に関わらない列');
  const vendor = { id: 'VD-1', name: 'A社', contract: { aiAllowed: true, tools: [], approvedSubs: ['A2社'] }, declared: { aiUsed: false }, deliverables: [{ id: 'DL1' }] };
  const renamed = mergeRow([vendor], { id: 'VD-1', name: 'B社', contract: {} }, 'vendors', ['id', 'name']);
  assert.deepEqual([renamed.contract, renamed.declared, renamed.deliverables], [{ aiAllowed: '', tools: [], approvedSubs: [] }, { aiUsed: false }, [{ id: 'DL1' }]], '前の会社への許可だけを空欄に戻す');
});
test('取込み: 状態や結果から決まる項目も、表の値に合わせて変わる', () => {
  const bug = { id: 'B3', title: '集計の誤り', severity: 'High' };
  const rejected = patch(base, [['add', 'defects', { ...bug, status: 'closed', closedAs: '却下', closeReason: '仕様どおり', closedBy: '業務責任者' }]]);
  assert.equal(judge(rejected).rec, OK);
  const fixed = take(rejected, 'defects', '不具合ID,件名,重大度,状態\nB3,集計の誤り,High,解決\n');
  assert.deepEqual([fixed.items[0].closedAs, fixed.items[0].closeReason, fixed.items[0].closedBy, judge(fixed.project).rec], ['修正', '', '', WAIT]);
  const open = patch(base, [['add', 'defects', { ...bug, status: 'open' }]]);
  assert.equal(judge(take(open, 'defects', '不具合ID,件名,重大度,状態,閉じた理由,判断者\nB3,集計の誤り,High,却下,仕様どおり,業務責任者\n').project).rec, OK);
  const denied = { ...base.aiRuns[0], id: 'AI-2', result: 'denied', blocked: true };
  assert.deepEqual([mergeRow([denied], { id: 'AI-2', result: 'fail', blocked: false }, 'aiRuns', ['id', 'result'])].map((x) => [x.result, x.blocked]), [['fail', false]]);
});
test('取込み: 番号のない行には使っていない仮の番号を付け、同じ内容の行には前の番号を使う', () => {
  const one = take(base, 'requirements', '要求\n利用者は本を予約できる。\n');
  const two = take(one.project, 'requirements', '要求\n管理者は本を削除できる。\n利用者は本を予約できる。\n');
  assert.deepEqual(two.project.requirements.slice(2).map((x) => [x.id, x.text]), [['REQ-N2', '管理者は本を削除できる。'], ['REQ-N1', '利用者は本を予約できる。']]);
  const mixed = mapRows([['', '甲'], ['REQ-N1', '乙'], ['', '丙']], 'requirements', { id: 0, text: 1 });
  assert.deepEqual(mixed.items.map((x) => x.id), ['REQ-N2', 'REQ-N1', 'REQ-N3']);
});
test('取込み: 読めない書き方は行番号つきで知らせ、読める言い換えは読む', () => {
  const head = '試験ID,試験名,要求ID,条件,許可・拒否,期待値の根拠,期待値の承認者,重要\n';
  const read = (row) => take(base, 'requiredTests', head + row);
  assert.deepEqual(read('T1,照会,R1,C,正常,仕様書,業務責任者,○\n').items[0].basis, 'spec');
  assert.deepEqual(read('T1,照会,R1,C,正常,実行結果,業務責任者,○\n').items[0].basis, 'impl');
  assert.match(read('T1,照会,R1,C,正常,前回の打合せ,業務責任者,○\n').invalid.map((v) => `${v.row} ${v.column} ${v.value}`).join(), /2 期待値の根拠 前回の打合せ/);
  assert.match(read('T1,照会,"R1,R2",C,正常,仕様,業務責任者,○\n').invalid.map((v) => `${v.row} ${v.column} ${v.value}`).join(), /2 要求ID R1,R2（1つの行に書ける要求は1つ/);
  assert.match(read('T1,照会,R1,C,正常,仕様,要確認,○\n').invalid.map((v) => v.value).join(), /要確認（名前ではない/);
  const people = take(base, 'people', `要員ID,段階,育成中\n${base.people.map((x) => `${x.id},"${Object.entries(x.levels).map(([k, v]) => `${k}:${v}`).join('、')}",－`).join('\n')}\n`);
  assert.deepEqual([people.invalid.length, judge(people.project).rec], [0, OK]);
});
test('取込み: 変更の一覧を「変更」として読み、必須試験には入れない', () => {
  const head = '変更番号,件名,要求ID,作成者,審査者,審査した版,重要,制御の変更,AI利用,AI実行ID\n';
  const x = take(base, 'changes', `${head}C1,${base.changes[0].title || ''},"R1,R2",${base.changes[0].author},${base.changes[0].reviewer},V2,○,－,○,AI-1\n`);
  const c = x.items[0];
  assert.deepEqual([c.reqIds, c.critical, c.controlChange, c.aiUsed, c.aiRunIds], [['R1', 'R2'], true, false, true, ['AI-1']]);
  assert.equal(judge(x.project).rec, OK);
  assert.equal(judge(take(base, 'changes', `${head}C1,照会,"R1,R2",TL-1,TL-1,V2,○,－,○,AI-1\n`).project).rec, NG);
  // 作成者が変わった行は、前の作成者への審査を引き継がない
  const moved = mergeRow([base.changes[0]], { id: 'C1', author: 'dev-02' }, 'changes', ['id', 'author']);
  assert.deepEqual([moved.reviewer, moved.reviewedVersion], ['', '']);
});
