// 第3段の修正に対する審査で見つかった誤りの再発防止（判定）。入力と期待は、審査の担当が書いた再現手順から取った。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as E from '../src/engine.js';
import { mergeCases } from '../src/io.js';
import { patch } from './golden-util.mjs';

const load = (n) => JSON.parse(readFileSync(new URL(`../data/${n}`, import.meta.url)));
const { base } = load('golden-add.json');
const cat = load('catalog.json');
const run = (...ops) => {
  const p = patch(base, ops);
  const r = E.analyze(p, cat);
  return { r, of: (id) => r.findings.filter((f) => f.ruleId === id), rec: r.release.recommendation };
};
const OK = '出荷可の勧告';
const NG = '出荷保留の勧告';
const WAIT = '出荷保留の勧告（確認待ち）';
const leaves = (x, p = []) => (x !== null && typeof x === 'object' ? Object.entries(x).flatMap(([k, v]) => leaves(v, [...p, k])) : [[p, x]]);
const simple = (text, more = {}) => [
  ['add', 'requirements', { id: 'R3', text, version: 'v1', approvedBy: '業務責任者', critical: false, ...more }],
  ['add', 'designs.0.reqIds', 'R3'],
  ['add', 'changes.0.reqIds', 'R3'],
  ['add', 'requiredTests', { ...base.requiredTests[0], testId: 'T-R3', title: '許可', reqId: 'R3', polarity: 'allow', critical: false, reqVersion: 'v1' }],
  ['add', 'testResults', { ...base.testResults[0], testId: 'T-R3' }],
];
const design = (more) => Object.entries({ text: '本人の予約だけを返し、他人の照会は拒否する。', version: 'd1', approvedBy: 'TL-1', reqVersion: 'v1', ...more }).map(([k, v]) => ['set', `designs.0.${k}`, v]);
const v2 = [['set', 'requirements.0.version', 'v2'], ['set', 'requirements.1.version', 'v2'], ...base.requiredTests.map((_, i) => ['set', `requiredTests.${i}.reqVersion`, 'v2'])];
const at = (id) => base.people.findIndex((x) => x.id === id);

test('空欄の代わりの語: どの項目に「-」「不明」と書いても、空欄のときより良い勧告にしない', () => {
  assert.equal(run().rec, OK);
  let seen = 0;
  for (const [path, v] of leaves(base)) {
    if (typeof v === 'boolean' || run(['set', path.join('.'), '']).rec === OK) continue;
    seen += 1;
    for (const w of ['-', '不明', ' 未記入 ', 'ＴＢＤ']) assert.notEqual(run(['set', path.join('.'), w]).rec, OK, `${path.join('.')} = ${w}`);
  }
  assert.ok(seen > 100, `空欄にすると止まる項目 ${seen}件`);
});
test('空欄の代わりの語: 識別値どうしの「-」は一致とみなさず、片方だけの理由と却下の理由にも使えない', () => {
  assert.equal(run(...['testedHash', 'reviewedHash', 'deliverHash'].map((k) => ['set', `release.${k}`, '-'])).rec, WAIT);
  assert.equal(run(['set', 'requirements.0.pairReason', 'なし'], ['set', 'requiredTests.1.polarity', 'allow'], ['set', 'requiredBaseline.items.1.polarity', 'allow']).rec, NG);
  assert.equal(run(...simple('他人の照会は拒否する。', { pairReason: '-' })).rec, NG);
  assert.equal(run(...simple('他人の照会は拒否する。', { pairReason: '拒否は R2 の試験で確かめる' })).rec, OK);
  const text = ['set', 'requirements.0.text', '現行どおり、本人の予約を返す。'];
  const f = run(text).of('RQ-01')[0];
  const put = (more) => run(text, ['set', 'findingStatus', { [f.key]: { status: '却下', note: '別紙で範囲を限定した', by: '業務責任者', basis: f.basis, ...more } }]).rec;
  assert.equal(put({}), OK);
  for (const more of [{ note: '-' }, { note: '要確認' }, { by: '未定' }, { by: '2026-04-01' }, { by: '済' }]) {
    assert.notEqual(put(more), OK, JSON.stringify(more));
    // 画面は、空欄に直す前の案件で処理済みかを見る
    const raw = patch(base, [text, ['set', 'findingStatus', { [f.key]: { status: '却下', note: '別紙', by: '業務責任者', basis: f.basis, ...more } }]]);
    assert.equal(E.settled(raw, f), false, JSON.stringify(more));
  }
});
test('選択肢の値の na と none は空欄にせず、自由に書く欄の na は空欄とみなす', () => {
  assert.equal(E.tidy({ controls: [{ area: 'GR-1', enforced: 'none' }], gates: { x: { state: 'na', note: 'N/A' } } }).controls[0].enforced, 'none');
  assert.deepEqual(E.tidy({ gates: { x: { state: 'na', note: 'na' } } }).gates.x, { state: 'na', note: '' });
  assert.equal(E.tidy({ release: { testedHash: 'none' } }).release.testedHash, '');
  assert.equal(E.tidy({ mutation: { criticalSurvived: '不明' } }).mutation.criticalSurvived.length, 1);
});
test('独立性: 作成者と審査者・承認者・評価者の違いが、全角や大文字だけなら同じ人とみなす', () => {
  for (const who of ['tl-1', 'ＴＬ－１', ' TL-1 ']) {
    const x = run(['set', 'changes.0.author', who]);
    assert.equal(x.rec, NG, who);
    assert.equal(x.of('TR-07').length, 1, who);
  }
  assert.equal(run(['set', 'requiredTests.0.expectedBy', 'DEV-01']).rec, NG);
  assert.equal(run(['set', 'requirements.0.approvedBy', 'DEV-01']).rec, NG);
  assert.equal(run(...['QA-1', 'QA-2'].map((id) => ['set', `people.${at(id)}.evaluator`, id.toLowerCase()])).rec, WAIT);
  assert.equal(E.isAiName({ aiPolicy: { allowedTools: ['ToolA'] } }, 'ＴＯＯＬＡ'), true);
});
test('重複した行: 食い違う要員・統制・必須試験・設計があれば、都合の良い行だけで判定しない', () => {
  const T = base.people[at('TL-1')];
  const both = run(['add', 'people', { ...T, levels: { R10: 3 }, assigned: ['R10'] }]);
  assert.equal(both.rec, NG);
  assert.equal(both.of('SK-04').length, 1);
  for (const more of [{ trainee: true }, { levels: { R08: 1 } }, { id: 'tl-1' }]) {
    const x = run(['add', 'people', { ...T, ...more }]);
    assert.equal(x.rec, WAIT, JSON.stringify(more));
    assert.equal(x.of('SK-12').length, 1);
  }
  for (const enforced of ['instruction', 'none']) {
    const bad = { area: 'GR-1', enforced, testedAt: '2026-04-05' };
    assert.equal(run(['add', 'controls', bad]).rec, NG);
    assert.equal(run(['set', 'controls', [bad, ...base.controls]]).rec, NG);
  }
  assert.equal(run(['add', 'requiredTests', { ...base.requiredTests[0], expectedBy: '' }]).rec, WAIT);
  assert.equal(run(['add', 'requiredTests', { ...base.requiredTests[0] }]).rec, OK);
  const twin = run(['add', 'designs', { ...base.designs[0], title: '別の設計' }]);
  assert.equal(twin.rec, WAIT);
  assert.equal(twin.of('TR-26')[0].status, '不明');
});
test('設計の番号が数値でも、文字列の番号と同じに扱い、重複した設計の指摘を1件の却下で外さない', () => {
  for (const id of [1, '1']) {
    const ops = [...design({ text: '現行どおりの認可の処理を使い、他人の照会は拒否する。' }), ['set', 'designs.0.id', id], ['add', 'designs', { ...base.designs[0], id, text: '督促の通知は従来どおりとする。', version: 'd1', approvedBy: 'TL-1', reqVersion: 'v1' }]];
    const l = run(...ops).r.findings.filter((f) => f.feature === '設計レビュー');
    assert.match(l[0].basis, /^d1\|/);
    const x = run(...ops, ['set', 'findingStatus', { [l[0].key]: { status: '却下', note: '別紙', by: '業務責任者', basis: l[0].basis } }]);
    assert.deepEqual(x.of('RQ-01').map((f) => f.settled), [false, false]);
  }
  assert.equal(run(['set', 'project.candidateVersion', 2], ...base.testResults.map((_, i) => ['set', `testResults.${i}.version`, '2']), ['set', 'changes.0.reviewedVersion', '2']).of('TR-08').length, 0);
});
test('日付: 実在しない日は、読めない日付として確認待ちにする', () => {
  for (const d of ['2026-06-31', '2027-02-29', '2026-13-01']) {
    assert.equal(run(['set', 'aiPolicy.validUntil', d]).rec, WAIT, d);
    assert.equal(run(['set', 'release.residualRisks.0.due', d]).rec === OK, false, d);
    const g5 = run(['set', 'issues', [{ id: 'I1', title: 'x', owner: 'PM-1', due: d, status: 'open' }]]).r.gates.gates.find((g) => g.id === 'G5');
    assert.equal(g5.conditions.find((c) => c.id === 'G5-3').state, 'unknown', d);
  }
  assert.equal(E.addDays('2028-02-29', 1), '2028-03-01');
  assert.equal(E.addDays('2026-02-29', 1), '');
});

const SURE = ['他人の照会は拒否しなくてはならない。', '他人の照会は拒否しないといけない。', '会員以外の利用は禁止しなくてはならない。', '他人の照会は拒否しなければならない。', '本人以外は予約の内容を閲覧できない方式とする。',
  '延滞者の予約を認めない方針とする。', '締切後の申込みは許可しない方式とする。', '夜間は、予約を変更できない時間とする。', '延滞者は、予約できない者とする。', '延滞者の予約は認めず、窓口へ案内する。', '締切後の申込みは受け付けず、理由を示す。',
  '延滞者は予約できず、窓口へ案内される。', '締切後は予約を変更できなくなる。', '締切後は申し込めない。', '本人以外は予約を変えられません。', '延滞者の予約は認められない。', '本人以外は閲覧出来ない。', '本人以外は閲覧出来ません。',
  '他人の予約を表示してはならない。', '承認前は変更してはいけません。', '本人以外は閲覧できないこと。', '不正な日付はエラーを表示する。'];
const NONE = ['夜間処理は、エラーを出さずに完了する。', '夜間処理は、エラーが発生しません。', 'エラーがなく完了したことを一覧に示す。', '申込みを拒否せず、仮受付とする。', '夜間処理は、エラーなく完了する。', '正しい入力を拒否しない。',
  '通信は暗号化しなければならない。', '入力は必ず確認する。', '本人は予約を変更できる。', '欠かせない項目を示す。'];
const MAYBE = ['来館できない利用者は電話で申し込める。', '通信が切れても入力を失わせない。', '他人の予約は一覧に表示しない。', '予約できない時間帯は灰色で示す。', '予約できない場合は窓口へ案内する。'];
test('拒否の条件: 義務・活用・可能の打消しを読み、拒否の試験がなければ出荷保留にする', () => {
  for (const t of SURE) {
    const x = run(...simple(t));
    assert.deepEqual([x.of('TA-30').map((f) => f.severity), x.rec], [['High'], NG], t);
  }
});
test('拒否の条件: 拒否しない・エラーを出さない・義務の文には何も出さず、決められない文は候補として示す', () => {
  for (const t of NONE) {
    const x = run(...simple(t));
    assert.deepEqual([x.of('TA-30').length, x.rec], [0, OK], t);
  }
  for (const t of MAYBE) {
    const x = run(...simple(t));
    assert.deepEqual([x.of('TA-30').map((f) => `${f.severity} ${f.status}`), x.rec], [['Medium 候補'], OK], t);
  }
});
test('設計の根拠の版: 区切り方が違っても要求ごとに読み、古いと示せない書き方は確認待ちにする', () => {
  const kinds = (reqVersion) => { const x = run(...v2, ...design({ reqVersion })); return [['TR-22', 'TR-23', 'TR-25'].filter((k) => x.of(k).length).join(), x.rec]; };
  for (const v of ['R1:v2 R2:v2', 'R1:v2/R2:v2', 'R1:v2・R2:v2', 'R1 v2、R2 v2', 'R1 v2 R2 v2', 'R1・R2:v2', 'v2', 'ｖ２']) assert.deepEqual(kinds(v), ['', OK], v);
  for (const v of ['R1:v1 R2:v2', 'R1:v1/R2:v2', 'R1 v1、R2 v2', 'R1・R2:v1', 'v1']) assert.deepEqual(kinds(v), ['TR-22', NG], v);
  for (const v of ['R1:-、R2:-', 'R1:未記入、R2:v2', 'R1:要確認、R2:v2', '-']) assert.equal(kinds(v)[0], 'TR-23', v);
  for (const v of ['V2', '要求定義書:v2', '要求定義書 v2', 'v1、v2', 'R1:v2・追補、R2:v2']) assert.deepEqual(kinds(v), ['TR-25', WAIT], v);
});
test('事例の読込み: 台帳が参照している番号は、別の事例に使わない', () => {
  const k = { id: 'KB-U01', title: '他部門の別事例', cause: 'c', measure: 'm', section: '', tags: [], rules: [] };
  const r = mergeCases([], [k], [], ['KB-U01']);
  assert.deepEqual([r.cases[0].id, r.moved], ['KB-U02', 1]);
  assert.equal(mergeCases([], [k], [], []).cases[0].id, 'KB-U01');
});
