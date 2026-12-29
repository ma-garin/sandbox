// 第2段で追加した条件（quality/plan-add.json の RG-24〜RG-64）のうち、計算例だけでは観測できない違いの試験。
// 欠陥注入（test/mutation.mjs）で未検出だった誤りから作った。期待値は要求の文から決める。
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as E from '../src/engine.js';
import { patch, pick } from './golden-util.mjs';

const read = (f) => JSON.parse(readFileSync(new URL(`../data/${f}`, import.meta.url)));
const cat = read('catalog.json'); const { base } = read('golden-add.json');
/** すべての条件を満たす基準の案件に変更を当てて判定する。 */
const on = (...ops) => {
  const r = E.analyze(patch(base, ops), cat);
  const cond = Object.fromEntries(r.gates.gates.flatMap((g) => g.conditions).map((k) => [k.id, k.state]));
  const has = (rule, target, o = {}) => r.findings.some((f) => f.ruleId === rule && (target === undefined || f.target === target) && Object.entries(o).every(([k, v]) => f[k] === v));
  return { r, cond, has, rec: r.release.recommendation, rl: Object.fromEntries(r.release.checklist.map((k) => [k.id, k.state])), val: (path) => pick(r, path) };
};
const OK = '出荷可の勧告'; const WAIT = '出荷保留の勧告（確認待ち）';

// 重要でない試験 T5 を、残留リスクに載せたうえで対象外にした案件
const t5 = { testId: 'T5', condition: 'C', reqId: 'R1', title: '別の端末での照会', polarity: 'allow', critical: false };
const exempted = (o = {}, ...ops) => on(
  ['add', 'requiredTests', { ...t5, basis: 'spec', basisRef: '認可表v1', expectedBy: '業務責任者', expectedAt: '2026-04-10', reqVersion: 'v1' }],
  ['add', 'requiredBaseline.items', t5],
  ['add', 'exemptions', { testId: 'T5', condition: 'C', reason: '対象の端末を提供しない', approvedBy: 'QA責任者', version: 'V2', due: '2026-06-30', ...o }],
  ['set', 'release.residualRisks.0.refs', ['B1', 'T5@C']], ...ops);
const result = (testId, o = {}) => ['add', 'testResults', { runId: 'RUN-9', testId, version: 'V2', condition: 'C', status: 'pass', at: '2026-04-18', source: 'independent', ...o }];
const need = (id, text) => ['add', 'requirements', { id, text, version: 'v1', approvedBy: '業務責任者', critical: false }];

// ---- 第1段の条件のうち、第2段の変更で観測できなくなっていたもの ----
test('必須試験がすべて正しく承認された対象外でも、受入可にしない', () => {
  const ids = ['T1', 'T2'];
  const r = E.auditTests({ project: { candidateVersion: 'V2', asOf: '2026-04-20' }, requiredTests: ids.map((testId) => ({ testId, condition: 'C', basis: 'spec' })), testResults: [], exemptions: ids.map((testId) => ({ testId, condition: 'C', reason: '提供しない', approvedBy: 'QA責任者', version: 'V2', due: '2026-06-30' })) });
  assert.equal(r.exemptions.filter((e) => e.accepted).length, 2); assert.equal(r.verdict, '受入保留の勧告');
});
test('着手の関門: 申告なしと理由のない非該当は確認待ち。理由のある非該当は認める', () => {
  for (const v of [{}, { state: 'na', note: '' }]) { const x = on(['set', 'gates.G0-1', v]); assert.deepEqual([x.cond['G0-1'], x.rec], ['unknown', WAIT]); }
  assert.equal(on(['set', 'gates.G0-1', { state: 'na', note: '自社内の案件' }]).rec, OK);
});
test('確定した所見は、理由と判断者を付けて却下しても外れない', () => {
  const x = on(['set', 'requiredTests.3.critical', false], ['set', 'findingStatus', { 'TA-24|T4@C': { status: '却下', note: '影響なし', by: '業務責任者', basis: '' } }]);
  assert.ok(x.r.active.some((f) => f.key === 'TA-24|T4@C')); assert.notEqual(x.rec, OK);
});

// ---- 必須一覧・対象外・期待値 ----
test('RG-25 残留リスクの受容は期限の当日まで有効で、過ぎたら不成立', () => {
  assert.equal(on(['set', 'release.residualRisks.0.due', '2026-04-20']).cond['G3-5'], 'ok');
  assert.equal(on(['set', 'release.residualRisks.0.due', '2026-04-19']).cond['G3-5'], 'ng');
});
test('RG-26 確定後に試験の対応する要求を変えたら保留にする', () => {
  const x = on(['set', 'requiredBaseline.items.3.reqId', 'R1']); assert.ok(x.has('TA-24', 'T4@C')); assert.equal(x.cond['G1-6'], 'ng');
});
test('RG-27 対象外にした試験は、許可・拒否の対に数えない', () => {
  const x = on(['set', 'requiredTests.3.critical', false], ['set', 'requiredBaseline.items.3.critical', false], ['add', 'exemptions', { testId: 'T4', condition: 'C', reason: '提供しない', approvedBy: 'QA責任者', version: 'V2', due: '2026-06-30' }]);
  assert.ok(x.has('TA-25', 'R2', { severity: 'High' })); assert.equal(x.cond['G1-7'], 'ng');
});
test('RG-29 対象外は失効日の当日まで有効。失効日のないものは認めない', () => {
  assert.equal(exempted({ due: '2026-04-20' }).rec, OK);
  const x = exempted({ due: '' }); assert.ok(x.has('TA-19', 'T5@C')); assert.equal(x.cond['G2-1'], 'ng');
});
test('RG-29 QA責任者と確かめられない人・元請PMが承認した対象外は認めない', () => {
  for (const approvedBy of ['X-9', '元請PM']) { const x = exempted({ approvedBy }); assert.ok(x.has('TA-19', 'T5@C'), approvedBy); assert.equal(x.cond['G2-1'], 'ng'); }
});
test('RG-29 対象版で実行エラーの試験は対象外にできない。前の版の不合格は妨げない', () => {
  assert.ok(exempted({}, result('T5', { status: 'error' })).has('TA-19', 'T5@C'));
  assert.ok(!exempted({}, result('T5', { status: 'fail', version: 'V1' })).has('TA-19'));
});
test('RG-32 期待値の承認日は、最後ではなく最初の実行と比べる', () => {
  const x = on(result('T1', { at: '2026-04-09' })); assert.ok(x.has('TA-27', 'T1@C', { severity: 'High' })); assert.equal(x.cond['G1-5'], 'ng');
});
test('RG-32 AIが承認した期待値は認めず、承認日の空欄は確認待ちにする', () => {
  assert.equal(on(['set', 'requiredTests.0.expectedBy', 'review-bot']).cond['G1-5'], 'ng');
  const x = on(['set', 'requiredTests.0.expectedAt', '']); assert.ok(x.has('TA-27', 'T1@C', { status: '不明' })); assert.equal(x.cond['G1-5'], 'unknown');
});
test('RG-34 前の版で付けた非該当の申告も確認待ちに戻す', () => {
  assert.equal(on(['set', 'gates.G3-2', { state: 'na', note: '対象の機能なし', version: 'V1' }]).cond['G3-2'], 'unknown');
  assert.equal(on(['set', 'gates.G3-2', { state: 'na', note: '対象の機能なし', version: 'V2' }]).cond['G3-2'], 'na');
});

// ---- 人・権限・体制 ----
const control = (by) => on(['set', 'changes.0.controlChange', true], ['set', 'changes.0.controlApprovedBy', by]);
test('RG-36 要員表にいても、割当ての役割に権限がなければ制御の変更の承認を認めない', () => {
  const x = control('TL-2'); assert.ok(x.has('TR-09', 'C1', { severity: 'Critical' })); assert.equal(x.cond['G2-5'], 'ng');
});
test('RG-36 どの役割か決められない承認者は確認待ちにする', () => {
  const x = control('責任者'); assert.ok(x.has('TR-09', 'C1', { status: '不明' })); assert.equal(x.cond['G2-5'], 'unknown');
});
test('RG-36 QA責任者は、出荷の決裁と残留リスクの受容の権限を持たない', () => {
  const x = on(['set', 'release.decision', { result: '出荷可', by: 'QA責任者', version: 'V2', reason: '条件成立', at: '2026-04-20' }]); assert.ok(x.has('RL-22', 'decision', { severity: 'High' }));
  assert.equal(on(['set', 'release.residualRisks.0.acceptedBy', 'QA責任者']).cond['G3-5'], 'ng');
});
test('RG-37 重要な役割の担当が全員、必要な段階に届かなければ出荷可にしない', () => {
  const x = on(['set', 'people.2.levels', { R11: 2 }], ['set', 'people.3.levels', { R11: 2 }]); assert.equal(x.rl['RL-11'], 'ng'); assert.notEqual(x.rec, OK);
});
test('RG-38 影響が大きい案件のセキュリティ担当と、AIを使う案件の利用承認者の漏れを示す', () => {
  assert.ok(on(['del', 'roleNeeds.4']).has('SK-06', 'R12'));
  assert.ok(on(['del', 'roleNeeds.1']).has('SK-06', 'R05'));
  assert.ok(on(['del', 'roleNeeds.1'], ['set', 'aiRuns', []]).has('SK-06', 'R05'), '実行記録がなくても、変更の申告があればAIを使う案件');
});
test('RG-39 再評価日と代行の期限は、当日まで有効', () => {
  assert.ok(!on(['set', 'people.2.reassessDue', '2026-04-20']).has('SK-08'));
  assert.ok(!on(['set', 'people.1.deputyFor', 'R08'], ['set', 'people.1.deputyUntil', '2026-04-20']).has('SK-03', 'R08'));
});

// ---- AI利用と制御 ----
test('RG-41 AI利用の承認は期限の当日まで有効で、当日の実行も期限内', () => {
  const x = on(['set', 'aiPolicy.validUntil', '2026-04-20'], ['set', 'aiRuns.0.at', '2026-04-20']); assert.equal(x.cond['G0-6'], 'ok'); assert.ok(!x.has('GR-18'));
});
test('RG-41 承認者のないAI利用の承認は確認待ちにする', () => {
  const x = on(['set', 'aiPolicy.approvedBy', '']); assert.deepEqual([x.cond['G0-6'], x.rec], ['unknown', WAIT]);
});
const aiRuns = (l) => [['set', 'changes.0.aiRunIds', l.map((_, i) => `AI-${i + 1}`)], ['set', 'aiRuns', l.map((o, i) => ({ ...base.aiRuns[0], id: `AI-${i + 1}`, ...o }))]];
test('RG-42 費用の上限を超えたあとの実行と、同じ失敗の上限を超えたあとの実行を示す', () => {
  assert.deepEqual(on(...aiRuns([{ cost: 600 }, { cost: 600 }, { cost: 100 }])).val('guard.usage.0.after'), ['AI-2', 'AI-3']);
  const fail = { result: 'fail', failReason: '型の不一致' };
  assert.ok(on(['set', 'aiPolicy.maxRuns', 10], ...aiRuns([fail, fail, fail, fail])).val('guard.usage.0.after').includes('AI-4'));
});
test('RG-43 基準日と同じ日の実証は数え、読めない日付の実証は数えない', () => {
  assert.equal(on(['set', 'controls.0.testedAt', '2026-04-20']).val('guard.areas.0.state'), '強制・実証済み');
  assert.equal(on(['set', 'controls.0.testedAt', '2026-04-1?']).val('guard.areas.0.state'), '強制・未実証');
});
test('RG-43 基準日より後の日付の遮断試験では関門を成立にしない', () => {
  const x = on(['set', 'controlTests.0.at', '2099-01-01']); assert.deepEqual([x.cond['G0-4'], x.rec], ['unknown', WAIT]);
});
test('RG-46 「できる」と「できない」で書かれた要求も矛盾の候補にする', () => {
  assert.ok(on(need('R3', '利用者は履歴を印刷できる。'), need('R4', '利用者は履歴を印刷できない。')).has('RQ-22', 'R3・R4'));
});

// ---- 不具合・日程・費用 ----
test('RG-48 前の版だけで合格した再現試験と、対象版で不合格もある再現試験では、解決とみなさない', () => {
  for (const [state, ...l] of [['unknown', result('X9', { version: 'V1' })], ['ng', result('X9'), result('X9', { status: 'fail' })]]) {
    const x = on(['set', 'defects.1.testId', 'X9'], ...l); assert.ok(x.has('DF-01', 'B2')); assert.equal(x.cond['G2-2'], state);
  }
  assert.equal(on(['set', 'defects.1.testId', 'X9'], result('X9')).cond['G2-2'], 'ok');
});
// 準備は12日目に終わる。試験は3日かかる
const slots = (...l) => on(['set', 'wbs', [{ id: 'W1', title: '準備', days: 12, deps: [] }, { id: 'W2', title: '試験', days: 3, deps: ['W1'], useSlot: true }]], ['set', 'testSlots', l]);
test('RG-51 準備の期限を過ぎた枠は使えず、期限ちょうどなら使える', () => {
  const late = slots({ id: '枠1', start: 14, readyBy: 11 }, { id: '枠2', start: 24, readyBy: 22 }); assert.deepEqual([late.val('risks.plan.finish'), late.val('risks.plan.slip')], [26, 10]);
  assert.equal(slots({ id: '枠1', start: 14, readyBy: 12 }, { id: '枠2', start: 24, readyBy: 22 }).val('risks.plan.finish'), 16);
});
test('RG-51 準備を終える日に始まる枠は使えず、翌日に始まる枠なら使える', () => {
  assert.equal(slots({ id: '枠1', start: 12 }, { id: '枠2', start: 20 }).val('risks.plan.finish'), 22);
  assert.equal(slots({ id: '枠1', start: 13 }, { id: '枠2', start: 20 }).val('risks.plan.finish'), 15);
});
test('RG-51 前後関係から求めた完了日が期限を超えたら示し、期限ちょうどなら示さない', () => {
  const wbs = ['set', 'wbs', [{ id: 'W1', title: '改修', days: 10, deps: [] }, { id: 'W2', title: '試験', days: 5, deps: ['W1'] }]];
  assert.ok(on(wbs, ['set', 'schedule', { dueDay: 14 }]).has('RP-12', 'wbs', { severity: 'High' }));
  assert.ok(!on(wbs, ['set', 'schedule', { dueDay: 15 }]).has('RP-12'));
});
test('RG-52 すでに起きたリスクは、起きた場合の超過額に重ねて入れない', () => {
  const risk = (id, state, avoidable) => ({ id, title: id, avoidable, mitigation: 10, probability: 50, owner: '元請PM', trigger: '枠を逃す', deadline: '2026-06-01', state });
  // 見込み 1598+582+940=3120。予算3000に対し、まだ起きていない60だけを足して180の超過
  assert.equal(on(['set', 'budget', { unit: '万円', limit: 3000, actual: 1598, committed: 582, remaining: 940, reserve: 120, price: 3600 }], ['set', 'risks', [risk('K1', '未着手', 60), risk('K2', '発生済み', 100)]]).val('risks.budget.overWithRisk'), 180);
});
test('RG-53 件数の矛盾は1つずつでも示し、同じ件数は矛盾にしない', () => {
  const x = (o) => on(['set', 'schedule', { acceptedPerWeek: 3, ...o }]);
  for (const o of [{ planned: 10, implemented: 3, accepted: 5 }, { planned: 10, accepted: 12 }, { planned: 10, implemented: 12, accepted: 5 }]) { const r = x(o); assert.ok(r.has('RP-15', 'schedule', { severity: 'High' }), JSON.stringify(o)); assert.equal(r.val('risks.levels.納期'), '不明'); }
  assert.ok(!x({ planned: 10, implemented: 10, accepted: 10 }).has('RP-15'));
});
test('RG-54 受入の実績がない形式が残れば、完了の時期を見積もらない', () => {
  const x = on(['set', 'schedule', { planned: 30, implemented: 30, accepted: 10, acceptedPerWeek: 5 }], ['set', 'scheduleTypes', [{ name: '通常', remaining: 10, weekly: [5, 5] }, { name: '例外', remaining: 10, weekly: [0, 0] }]]);
  assert.equal(x.val('risks.schedule.weeks'), null); assert.ok(x.has('RP-06', 'schedule', { status: '不明' }));
});
test('RG-56 現行の合意では遅れがなくても、当初の計画からの遅れを所見に残す', () => {
  const x = on(['set', 'metrics.progress', { originalPlanned: 20, originalAccepted: 17, postponed: 3, added: 0, addedAccepted: 0 }]);
  assert.deepEqual([x.val('metrics.progress.original'), x.val('metrics.progress.current')], [85, 100]); assert.ok(x.has('ME-01', 'M01'));
});
test('RG-58 計画外の配布と未復旧の空欄は0とせず、不明として示す', () => {
  const x = on(['set', 'metrics.dora', { weeks: 4, deploys: 6, failed: 1, leadHours: [10], recoveryHours: [3] }]);
  assert.deepEqual([x.val('metrics.dora.reworkRate'), x.val('metrics.dora.unrecovered')], [null, null]); assert.ok(x.has('ME-10', 'dora', { status: '不明' }));
});

// ---- 拡大の判断・標本・本番 ----
const expand = (o, ...ops) => on(['set', 'metrics.expansion', { primaryMet: true, qualityWithin: true, capacityOk: true, matured: 20, maturedPlan: 20, unitTarget: 100000, items: 24, spent: 2112000, ...o }], ...ops);
test('RG-59 未解決のCriticalがあれば停止、費用が空欄なら据え置きを勧告する', () => {
  assert.equal(expand({}, ['add', 'defects', { id: 'B9', title: '他人に見える', severity: 'Critical', status: 'open' }]).val('metrics.expansion.decision'), '停止');
  assert.equal(expand({ spent: null }).val('metrics.expansion.decision'), '据え置き');
});
const sample = (o) => on(['set', 'samples', [{ id: 'S1', title: '範囲外を断る', failures: 0, allowRate: 1, ...o }]]);
test('RG-60 必要な回数ちょうどの失敗0件なら満たすと言え、許容する率が空欄なら不明として示す', () => {
  // 0.99^299 ≦ 0.05 < 0.99^298 なので、1%以下と言うには299回必要
  const x = sample({ trials: 299 }); assert.deepEqual([x.val('audit.samples.0.needed'), x.val('audit.samples.0.ok')], [299, true]); assert.ok(!x.has('TA-29'));
  assert.ok(sample({ trials: 299, allowRate: null }).has('TA-29', 'S1', { status: '不明' }));
});
// 100万回の操作で目標99.9%なら、失敗の枠は1000件
const slo = (o) => on(['set', 'metrics.slo', { ops: 1000000, target: 99.9, failed: 100, unknown: 0, longOps: 50000, longFailed: 0, shortOps: 4000, shortFailed: 0, alertRate: 10, ...o }]);
test('RG-61 消費の速さは長い窓と短い窓の両方が基準に達したときだけ通知する', () => {
  // 長い窓 500/50000=1%、短い窓 40/4000=1%。許す率0.1%の10倍
  assert.ok(slo({ longFailed: 500, shortFailed: 40 }).has('ME-12', 'slo'));
  assert.ok(!slo({ longFailed: 500 }).has('ME-12')); assert.ok(!slo({ shortFailed: 40 }).has('ME-12'));
});
test('RG-61 失敗が枠を超えたら使い切り、枠ちょうどは目標を満たす。結果不明の空欄は0としない', () => {
  assert.ok(slo({ failed: 1001 }).has('ME-13', 'slo', { severity: 'High' })); assert.ok(!slo({ failed: 1000 }).has('ME-13'));
  assert.ok(slo({ unknown: null }).has('ME-13', 'slo', { status: '不明' }));
});
test('RG-63 担当と期限の片方でも空欄なら不成立。完了した課題には求めない', () => {
  const issue = (o) => ({ id: 'I1', title: '残件', status: 'open', owner: '運用担当', due: '2026-06-01', ...o });
  for (const o of [{ owner: '' }, { due: '' }]) assert.equal(on(['set', 'issues', [issue(o)]]).cond['G5-3'], 'ng');
  assert.equal(on(['set', 'issues', [issue({}), issue({ id: 'I2', status: 'closed', owner: '', due: '' })]]).cond['G5-3'], 'ok');
});
test('RG-64 流出の率が下がったときは劣化としない', () => {
  const x = on(['set', 'trend', { before: { escapedRate: 75 }, after: { escapedRate: 5 } }]); assert.ok(!x.has('RP-17')); assert.equal(x.val('risks.levels.品質'), '低');
});
test('RG-60 許容する率との比較は、表示用に丸める前の値で行う', () => {
  // 0.99^298 ≒ 0.05003 > 0.05。上限は1.0002…%で、表示は1%でも許容1%を超えている
  const x = sample({ trials: 298 }); assert.deepEqual([x.val('audit.samples.0.upper'), x.val('audit.samples.0.needed'), x.val('audit.samples.0.ok')], [1, 299, false]);
  assert.ok(x.has('TA-29', 'S1')); assert.match(x.r.findings.find((f) => f.ruleId === 'TA-29').evidence, /丸める前の値では許容を超える/);
  // 失敗がある場合も同じ。上限は表示の桁より細かく比べる
  // 400回中の失敗1件の上限は、判定処理とは別に計算して 1.40236…%
  assert.equal(sample({ trials: 400, failures: 1, allowRate: 1.4 }).val('audit.samples.0.ok'), false);
  assert.equal(sample({ trials: 400, failures: 1, allowRate: 1.41 }).val('audit.samples.0.ok'), true);
});
const even = (o) => on(['set', 'metrics.breakeven', { unitBefore: 36000, unitAfter: 26000, fixed: 1160000, volume: 180, reviewPerMonth: 15, months: 6, ...o }]);
test('RG-55 審査できる件数か期間の片方だけが空欄なら、上限なしで計算せず不明として示す', () => {
  for (const [o, name] of [[{ months: null }, /対象期間/], [{ reviewPerMonth: null }, /審査できる件数（月）/]]) {
    const x = even(o); assert.deepEqual(['cap', 'effective', 'diffAtVolume'].map((k) => x.val(`metrics.breakeven.${k}`)), [null, null, null]);
    assert.ok(x.has('ME-08', 'breakeven', { status: '不明' })); assert.match(x.r.findings.find((f) => f.ruleId === 'ME-08').evidence, name);
  }
  // 両方とも空欄の案件は、これまでどおり見込み件数で計算する
  const x = even({ reviewPerMonth: null, months: null }); assert.deepEqual([x.val('metrics.breakeven.effective'), x.val('metrics.breakeven.diffAtVolume')], [180, 640000]); assert.ok(!x.has('ME-08'));
});
test('RG-55 初期費用が空欄なら、0円とみなさず不明として示す', () => {
  const x = even({ fixed: null }); assert.deepEqual([x.val('metrics.breakeven.count'), x.val('metrics.breakeven.diffAtVolume')], [null, null]);
  assert.ok(x.has('ME-08', 'breakeven', { status: '不明' })); assert.equal(even({ fixed: 0 }).val('metrics.breakeven.count'), 0);
});
test('RG-60 上限が許容ちょうどなら満たすと言える', () => {
  // 1回で失敗0件なら上限は 100%−5%＝95%
  const x = sample({ trials: 1, allowRate: 95 }); assert.deepEqual([x.val('audit.samples.0.upper'), x.val('audit.samples.0.ok')], [95, true]);
});
test('AIの名前は、利用条件か実行記録が変わるとすぐに見分け直す', () => {
  const runs = [{ tool: 'Tool-X', model: 'Model-Y' }]; const withA = { allowedTools: ['Tool-A'] }; const none = { allowedTools: [] }; const is = (who, aiPolicy) => E.isAiName({ aiRuns: runs, aiPolicy }, who);
  assert.equal(is('Tool-A', withA), true); assert.equal(is('Tool-A', none), false); assert.equal(is('Model-Y', none), true);
  assert.equal(is('Tool-Z', none), false); runs.push({ tool: 'Tool-Z' }); assert.equal(is('Tool-Z', none), true); assert.equal(is('山田', none), false);
});
test('よく使われるAIの製品名は、登録がなくてもAIの名前と読む。人の名前は人のまま', () => {
  for (const n of ['Claude', 'claude code', 'ChatGPT', 'GPT-5', 'GPT5', 'Gemini 3 Pro', 'GitHub Copilot', 'Copilot', 'Ｃｌａｕｄｅ', 'Codex CLI', 'ＡＩ']) assert.equal(E.isAiName({}, n), true, n);
  for (const n of ['Claude Martin', '佐藤', 'Geminiani', 'Clauder', 'GPT担当の佐藤', 'Ng']) assert.equal(E.isAiName({}, n), false, n);
});
