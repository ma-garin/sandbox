// 第3段の審査で見つかった誤りの再発防止（判定）。入力と期待は、審査の担当が書いた再現手順から取った。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as E from '../src/engine.js';
import { mergeCases } from '../src/io.js';
import { roiText } from '../src/report.js';
import { patch } from './golden-util.mjs';

const load = (n) => JSON.parse(readFileSync(new URL(`../data/${n}`, import.meta.url))); const { base } = load('golden-add.json'); const cat = load('catalog.json');
const run = (...ops) => { const p = patch(base, ops); const r = E.analyze(p, cat); const of = (id) => r.findings.filter((f) => f.ruleId === id); return { p, r, of, rec: r.release.recommendation }; };
const OK = '出荷可の勧告'; const NG = '出荷保留の勧告'; const WAIT = '出荷保留の勧告（確認待ち）';
const LEVELS = ['premise', 'verify', 'authority', 'incident', 'handover']; const by = { evaluator: '評価者-1', assessedAt: '2026-01-15' };
const assess = (...v) => ({ ...Object.fromEntries(LEVELS.map((k, i) => [k, v[i] ?? v[0]])), ...by });
const at = (id) => base.people.findIndex((x) => x.id === id);
const design = (more) => Object.entries({ text: '本人の予約だけを返し、他人の照会は拒否する。', version: 'd1', approvedBy: 'TL-1', reqVersion: 'v1', ...more }).map(([k, v]) => ['set', `designs.0.${k}`, v]);
const v2 = [['set', 'requirements.0.version', 'v2'], ['set', 'requirements.1.version', 'v2'], ...base.requiredTests.map((_, i) => ['set', `requiredTests.${i}.reqVersion`, 'v2'])];
const simple = (text) => [['add', 'requirements', { id: 'R3', text, version: 'v1', approvedBy: '業務責任者', critical: false }], ['add', 'designs.0.reqIds', 'R3'], ['add', 'changes.0.reqIds', 'R3'],
  ['add', 'requiredTests', { ...base.requiredTests[0], testId: 'T-R3', title: '許可', reqId: 'R3', polarity: 'allow', critical: false, reqVersion: 'v1' }], ['add', 'testResults', { ...base.testResults[0], testId: 'T-R3' }]];

test('力量: 未評価の観点を残しても、評価した観点の最低より上の段階には数えない', () => {
  const who = ['QA-1', 'QA-2', 'TL-1', 'TL-2'].filter((id) => at(id) >= 0); assert.ok(who.length >= 3);
  const set = (...v) => who.map((id) => ['set', `people.${at(id)}.assess.${id.startsWith('QA') ? 'R11' : 'R08'}`, assess(...v)]);
  const all = run(...set('支援付き')); const partly = run(...set('支援付き', '支援付き', '支援付き', '未評価', '支援付き')); assert.equal(all.rec, NG); assert.equal(partly.rec, NG);
  assert.deepEqual(partly.of('SK-10').map((f) => f.target).sort(), [...who].sort()); assert.match(partly.of('SK-10')[0].evidence, /第1段階まで/); assert.equal(partly.of('SK-11').length, who.length);
  const high = run(...set('審査', '審査', '審査', '未評価', '審査')); assert.equal(high.of('SK-10').length, 0); assert.equal(high.rec, OK);
});
test('力量: 実演の記録は役割ごとに見て、別の役割の評価者と評価日を流用しない', () => {
  const self = ['QA-1', 'QA-2'].flatMap((id) => [['set', `people.${at(id)}.evaluator`, id]]); assert.equal(run(...self).rec, WAIT);
  const other = run(...self, ...['QA-1', 'QA-2'].map((id) => ['set', `people.${at(id)}.assess.R08`, { ...assess('単独'), evaluator: '評価者-9', assessedAt: '2026-04-01' }])); assert.equal(other.rec, WAIT); assert.ok(other.of('SK-08').some((f) => f.target === 'QA-1'));
  const none = run(...['QA-1', 'QA-2'].map((id) => ['set', `people.${at(id)}.assess.R11`, { ...assess('審査'), evaluator: '', assessedAt: '' }])); assert.equal(none.rec, WAIT); assert.match(none.of('SK-08')[0].evidence, /評価日か評価者が空欄/);
  const part = run(...self, ...['QA-1', 'QA-2'].map((id) => ['set', `people.${at(id)}.assess.R11`, { ...assess('審査', '審査', '審査', '未評価', '審査'), evaluator: '評価者-9' }])); assert.equal(part.rec, WAIT); // 評価していない観点が残るうちは、役割ごとの評価者を実演の記録に使わない
  const right = run(...self, ...['QA-1', 'QA-2'].map((id) => ['set', `people.${at(id)}.assess.R11`, assess('審査')])); assert.equal(right.rec, OK);
});
test('設計: 根拠の版は、まとめた書き方と小文字の番号でも要求ごとに読み、前の版を見逃さない', () => {
  assert.equal(run(...v2, ...design({ reqVersion: 'v2' })).rec, OK);
  for (const reqVersion of ['R1・R2:v1', 'R1/R2:v1', 'R1、R2:v1', 'r1:v1、r2:v1', 'R1：ｖ１、R2：ｖ１', 'R1:v2、R1:v1、R2:v2']) { const x = run(...v2, ...design({ reqVersion })); assert.equal(x.rec, NG, reqVersion); assert.deepEqual(x.of('TR-22').map((f) => f.severity), ['Critical'], reqVersion); }
  const one = run(...v2.filter((x) => x[1] !== 'requirements.1.version'), ['set', 'requirements.1.version', 'v1'], ...design({ reqVersion: 'R1、R2:v1' })); assert.match(one.of('TR-22')[0].evidence, /R1 根拠 v1・現在 v2/); assert.doesNotMatch(one.of('TR-22')[0].evidence, /R2/); assert.equal(one.of('TR-23').length, 0);
  assert.match(run(...v2, ...design({ reqVersion: 'R1:v2、R1:v1、R2:v2' })).of('TR-22')[0].evidence, /R1 根拠 v2とv1・現在 v2/);
});
test('設計: 根拠の版を要求に割り当てられないときは、空欄とせず確認待ちにする', () => {
  for (const reqVersion of ['要求定義書:v1', '全要求:v1', 'R1〜R2:v1', '2026-04-01 10:00']) { const x = run(...v2, ...design({ reqVersion })); assert.equal(x.rec, WAIT, reqVersion); assert.deepEqual(x.of('TR-25').map((f) => [f.severity, f.status]), [['Medium', '不明']], reqVersion); assert.equal(x.of('TR-23').length, 0, reqVersion); }
  const lack = run(...design({ reqVersion: 'R1:v1' })); assert.equal(lack.of('TR-25').length, 0); assert.match(lack.of('TR-23')[0].evidence, /根拠にした要求の版/);
});
test('設計: 全角の版は同じ版とみなし、「-」「未記入」は空欄として扱う', () => {
  const wide = [['set', 'requirements.0.version', '第２版'], ['set', 'requirements.1.version', '第２版'], ...base.requiredTests.map((_, i) => ['set', `requiredTests.${i}.reqVersion`, '第２版'])];
  for (const reqVersion of ['第２版', '第2版', 'R1:第２版、R2:第2版']) { const x = run(...wide, ...design({ reqVersion })); assert.equal(x.of('TR-22').length, 0, reqVersion); assert.equal(x.rec, OK, reqVersion); }
  for (const reqVersion of ['-', '未記入', '不明']) { const x = run(...design({ reqVersion })); assert.equal(x.of('TR-22').length, 0, reqVersion); assert.equal(x.of('TR-23').length, 1, reqVersion); }
});
test('設計: 番号が重複している間は却下が効かず、番号に「・」があっても内容の変更で未処理に戻る', () => {
  const vague = '現行どおりの認可の処理を使い、他人の照会は拒否する。'; const twin = [...design({ text: vague }), ['add', 'designs', { ...base.designs[0], text: '督促の通知は従来どおりとする。', version: 'd1', approvedBy: 'TL-1', reqVersion: 'v1' }]];
  const a = run(...twin); assert.deepEqual(a.of('TR-26').map((f) => f.target), ['D1']); const f = a.of('RQ-01').find((x) => x.feature === '設計レビュー');
  const b = run(...twin, ['set', 'findingStatus', { [f.key]: { status: '却下', note: '別紙1で限定', by: '業務責任者', basis: f.basis } }]); assert.deepEqual(b.of('RQ-01').filter((x) => x.feature === '設計レビュー').map((x) => x.settled), [false, false]);
  const named = [...design({ text: vague }), ['set', 'designs.0.id', '照会・変更']]; const g = run(...named).of('RQ-01')[0]; const st = { [g.key]: { status: '却下', note: '別紙1で限定', by: '業務責任者', basis: g.basis } };
  assert.equal(run(...named, ['set', 'findingStatus', st]).of('RQ-01')[0].settled, true); assert.equal(run(...named, ['set', 'designs.0.text', '従来どおり、変更を受け付ける。'], ['set', 'findingStatus', st]).of('RQ-01')[0].settled, false);
});
test('拒否の条件: です・ます調と「〜せない」も拒否と読む', () => {
  for (const text of ['貸出停止中の会員は延長を申込みできません。', '未払いのある会員には新規の貸出を認めません。', '職員以外は予約を取り消せない。', '職員以外には一覧を見せない。', '期限を過ぎた申込みは受け付けない。', '期限を過ぎた申込みは受付けません。', '本人以外には変更を許可しません。']) {
    const x = run(...simple(text)); assert.deepEqual(x.of('TA-30').map((f) => f.severity), ['High'], text); assert.equal(x.rec, NG, text);
  }
});
test('拒否の条件: 否定の言い方は対象にせず、人や場合を指すだけの文は候補にとどめる', () => {
  for (const text of ['夜間バッチは、エラーなく完了し、結果を一覧に示す。', '予約の取消しを拒否しない。', '記録は監査に欠かせない。']) { const x = run(...simple(text)); assert.equal(x.of('TA-30').length, 0, text); assert.equal(x.rec, OK, text); }
  const x = run(...simple('来館できない利用者は、電話で予約を申し込める。')); assert.deepEqual(x.of('TA-30').map((f) => [f.severity, f.status]), [['Medium', '候補']]); assert.equal(x.rec, OK);
  assert.deepEqual(run(...simple('来館できない利用者の代理の申込みは拒否する。')).of('TA-30').map((f) => f.severity), ['High']);
});
test('拒否の条件: 候補を却下した後に要求の文が変われば、未処理に戻る', () => {
  const text = '来館できない利用者は、電話で予約を申し込める。'; const f = run(...simple(text)).of('TA-30')[0]; const st = ['set', 'findingStatus', { [f.key]: { status: '却下', note: '拒否の条件ではない', by: '業務責任者', basis: f.basis } }];
  assert.equal(run(...simple(text), st).of('TA-30')[0].settled, true); assert.equal(run(...simple('来館できない会員は、窓口へ案内する。'), st).of('TA-30')[0].settled, false);
});
test('境界: 単位の前後の空白と、長い単位も読む', () => {
  for (const text of ['添付できるファイルは 5 MB 以下とする。', '添付できるファイルは5メガバイト以下とする。', '荷物は30キログラム以下とする。']) assert.equal(run(...simple(text)).of('TA-31').length, 1, text);
});
test('投資対効果: 片方だけ空欄の「その他の費用」を0円とみなさない', () => {
  const side = (prepH, reviewH, retestH, fixH, ai, other) => ({ accepted: 20, prepH, reviewH, retestH, fixH, rate: 8000, ai, other }); const put = (before, after) => run(['set', 'metrics.cost', { before, after }]);
  const full = put(side(160, 40, 20, 20, 0, 0), side(100, 60, 30, 30, 150000, 50000)); assert.match(roiText(full.p, full.r).value, /-20%/); assert.equal(full.of('ME-05').length, 1);
  const lack = put(side(160, 40, 20, 20, 0, 0), side(100, 60, 30, 30, 150000, null)); assert.equal(lack.r.metrics.roi?.roi ?? null, null); assert.match(JSON.stringify(roiText(lack.p, lack.r)), /AI利用のその他の費用/);
  const unused = put(side(160, 40, 20, 20, 0, null), side(100, 60, 30, 30, 150000, null)); assert.match(roiText(unused.p, unused.r).value, /6\.7%/);
});
test('事例: 付け直す番号は、台帳が参照している番号を避ける。参照されていない番号はそのまま使う', () => {
  const k = (id, title) => ({ id, title, cause: '因', measure: '策', section: '', tags: [], rules: [] });
  assert.deepEqual(mergeCases([], [k('', '新しい事例')], [], ['KB-U01']).cases.map((x) => x.id), ['KB-U02']); assert.deepEqual(mergeCases([], [k('KB-U01', '元の事例')], [], ['KB-U09']).cases.map((x) => x.id), ['KB-U01']);
});
