// 判定処理の試験。期待値は plan.json の要求とガイドの条件から起こした。
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as E from '../src/engine.js';
import { makeSamples } from '../src/samples.js';

const cat = JSON.parse(readFileSync(new URL('../data/catalog.json', import.meta.url)));

test('対象版が未入力で結果の版も空欄なら、版を照合できないので受入可にしない', () => {
  const r = E.auditTests({ project: { candidateVersion: '' }, requiredTests: [{ testId: 'T01' }], testResults: [{ testId: 'T01', version: '', status: 'pass' }] });
  assert.equal(r.verdict, '受入保留の勧告');
});
test('時間単価が片方だけ未入力なら、総費用の差を出さないか不明にする', () => {
  const r = E.computeMetrics({ metrics: { cost: { before: { accepted: 20, prepH: 100, rate: 8000 }, after: { accepted: 20, prepH: 200 } } } });
  assert.ok(!(r.roi?.costDiff < 0), `工数が2倍なのに総費用の差 ${r.roi?.costDiff}円`);
});
test('納入物の試験した識別値が空欄なら、照合済みにしない', () => {
  const r = E.checkVendors({ vendors: [{ id: 'V', name: 'A', contract: { aiAllowed: true }, declared: {}, deliverables: [{ id: 'D', version: '1', testReportVersion: '1', deliveredHash: 'zz', hasRequirementMap: true, hasBuildInfo: true, hasExecutionLog: true }] }] });
  assert.notEqual(r.vendors[0].verdict, '照合済み');
});

// ---- ここから欠陥注入（test/mutation.mjs）で未検出だった条件の試験 ----
const req = (testId, o = {}) => ({ testId, condition: 'C', basis: 'spec', ...o });
const res = (testId, o = {}) => ({ runId: 'R1', testId, condition: 'C', version: 'V1', status: 'pass', ...o });
const audit = (o) => E.auditTests({ project: { candidateVersion: 'V1' }, requiredTests: [req('T01'), req('T02')], testResults: [res('T01'), res('T02')], ...o });
const HOLD = '受入保留の勧告';
const rules = (r) => new Set(r.findings.map((f) => f.ruleId));

test('基準: 必須2件が合格なら受入可', () => assert.equal(audit({}).verdict, '受入可の勧告'));
test('読み取れない合否は合格に数えない', () => {
  const r = audit({ testResults: [res('T01'), res('T02', { status: 'たぶん合格' })] });
  assert.deepEqual([r.verdict, r.summary.valid, r.summary.breakdown.結果不明], [HOLD, 1, 1]);
});
test('必須一覧の重複は1件として数える', () => {
  const r = audit({ requiredTests: [req('T01'), req('T01'), req('T02')] });
  assert.deepEqual([r.summary.required, r.summary.valid], [2, 2]);
});
test('対象外は承認者と理由の両方が必要。全件対象外は受入可にしない', () => {
  for (const e of [{ approvedBy: 'QA' }, { reason: '不要' }]) assert.equal(audit({ testResults: [res('T01')], exemptions: [{ testId: 'T02', condition: 'C', ...e }] }).verdict, HOLD);
  const all = audit({ testResults: [], exemptions: ['T01', 'T02'].map((testId) => ({ testId, condition: 'C', approvedBy: 'QA', reason: '不要' })) });
  assert.equal(all.verdict, HOLD);
});
test('充足率の分母は必須件数で、提出行数ではない', () => {
  assert.equal(audit({ testResults: [res('T01'), res('T02'), res('X1'), res('X2')] }).summary.sufficiency, 100);
});
test('変異の検出率が調査条件ちょうどなら未達にしない', () => {
  const r = audit({ mutation: { planned: 10, detected: 8, survived: 2, undetermined: 0, threshold: 80 } });
  assert.ok(!rules(r).has('TA-22'));
});
test('重要な誤りの未検出・独立でない重要試験・実行番号の矛盾・重要な反復の違反は受入保留', () => {
  assert.equal(audit({ mutation: { planned: 1, detected: 0, survived: 1, criticalSurvived: ['認可を外す'] } }).verdict, HOLD);
  assert.equal(audit({ requiredTests: [req('T01', { basis: 'impl', critical: true }), req('T02')] }).verdict, HOLD);
  const c = audit({ requiredTests: [req('T01')], testResults: [res('T01'), res('T01', { status: 'fail' })] });
  assert.ok(rules(c).has('TA-21') && c.reasons.includes('同じ実行番号に矛盾した結果がある'));
  assert.equal(audit({ repeats: [{ caseId: 'K', critical: true, planned: 2, results: ['pass', 'fail'] }] }).verdict, HOLD);
});

const cond = (p, id) => E.evaluateGates(p, cat).gates.flatMap((g) => g.conditions).find((c) => c.id === id).state;
const change = (o) => ({ project: { candidateVersion: 'V1' }, changes: [{ id: 'C1', author: 'dev', reviewer: 'rev', reviewedVersion: 'V1', ...o }] });
test('関門: 確認できない条件だけなら「確認待ち」', () => {
  const g = E.evaluateGates({}, cat).gates.find((x) => x.id === 'G5');
  assert.equal(g.result, '確認待ち');
});
test('関門: 申告なし・理由のない非該当は不明', () => {
  assert.equal(cond({}, 'G2-6'), 'unknown');
  assert.equal(cond({ gates: { 'G2-6': { state: 'na' } } }, 'G2-6'), 'unknown');
});
test('関門: 本人審査と制御変更の未承認は不成立。変更の記録なしは不明', () => {
  assert.equal(cond(change({ reviewer: 'dev' }), 'G2-3'), 'ng');
  assert.equal(cond(change({ controlChange: true }), 'G2-5'), 'ng');
  assert.equal(cond({}, 'G2-3'), 'unknown');
});
test('関門: 残留リスクは受容者と期限の両方が必要。切戻し未入力は不明', () => {
  assert.equal(cond({ release: { residualRisks: [{ id: 'R', acceptedBy: 'x' }] } }, 'G3-5'), 'ng');
  assert.equal(cond({ release: {} }, 'G3-6'), 'unknown');
});

const ct = (kind, outcome, o = {}) => ({ kind, outcome, logged: true, ...o });
const ctl = (deny) => ({ controlTests: [ct('allow', 'done'), ...deny] });
test('遮断試験: 成立・0件・記録なしは合格にせず、未入力は不明', () => {
  assert.equal(cond(ctl([ct('deny', 'denied')]), 'G0-4'), 'ok');
  assert.equal(cond(ctl([ct('deny', 'denied'), ct('deny', 'done')]), 'G0-4'), 'ng');
  assert.equal(cond(ctl([]), 'G0-4'), 'ng');
  assert.equal(cond({}, 'G0-4'), 'unknown');
  const r = E.checkGuardrails(ctl([ct('deny', 'denied', { logged: false })]), cat);
  assert.deepEqual([r.controlTest.denyBlocked, r.controlTest.denyUnlogged], [0, 1]);
});
test('ガードレール: 承認範囲外の操作は違反。上限ちょうどは超過でない', () => {
  const pol = { allowedOps: ['参照'], maxRuns: 1 };
  assert.equal(E.checkGuardrails({ aiPolicy: pol, aiRuns: [{ id: 'A1', changeId: 'C', op: '本番反映' }] }, cat).violations, 1);
  assert.ok(!rules(E.checkGuardrails({ aiPolicy: pol, aiRuns: [{ id: 'A1', changeId: 'C', op: '参照' }] }, cat)).has('GR-09'));
});

const release = (conditions, o = {}, guard = { available: true, findings: [], areas: [], controlTest: { denyPlanned: 1 } }, vendors = { findings: [] }) => E.releaseDecision(o, {
  audit: { available: true }, trace: { available: true, rows: [], findings: [] }, guard, vendors, skills: { staffing: { state: 'ok', evidence: '' } },
  gates: { gates: [{ conditions: ['G2-1', 'G2-2', 'G2-3', 'G2-4', 'G2-5', 'G2-6', 'G3-2', 'G3-3', 'G3-4', 'G3-5', 'G3-6', 'G3-7', 'G3-8', 'G3-9'].map((id) => ({ id, state: conditions[id] || 'ok', evidence: id })) }] },
});
test('リリース: 全条件成立だけが出荷可。不明・AI記録なし・協力会社の重大所見は保留', () => {
  assert.equal(release({}).recommendation, '出荷可の勧告');
  assert.equal(release({ 'G3-4': 'unknown' }).recommendation, '出荷保留の勧告（確認待ち）');
  assert.equal(release({}, {}, { available: false, findings: [] }).recommendation, '出荷保留の勧告（確認待ち）');
  assert.equal(release({}, {}, undefined, { findings: [{ severity: 'Critical', target: 'D', title: 'x' }] }).recommendation, '出荷保留の勧告');
});
test('リリース: 保留勧告に反する出荷可の決裁は相違として残し、勧告は変えない', () => {
  const r = release({ 'G2-1': 'ng' }, { release: { decision: { result: '出荷可', by: '責任者', reason: '急ぎ' } } });
  assert.deepEqual([r.recommendation, r.diverge, rules(r).has('RL-20')], ['出荷保留の勧告', true, true]);
});

test('協力会社: 配布物の不一致・試験報告の版違い・不使用申告との食い違いを示す', () => {
  const r = E.checkVendors({ aiRuns: [{ company: 'A', tool: 't' }], vendors: [{ id: 'V', name: 'A', contract: {}, declared: { aiUsed: false }, deliverables: [{ id: 'D', version: '2', testReportVersion: '1', testedHash: 'a', deliveredHash: 'b' }] }] });
  for (const id of ['VN-01', 'VN-05', 'VN-06']) assert.ok(rules(r).has(id), id);
});
test('費用: 受入件数が違えば単価をそろえて差を出す', () => {
  const g = (accepted) => ({ accepted, prepH: accepted, rate: 1000 });
  assert.equal(E.computeMetrics({ metrics: { cost: { before: g(10), after: g(20) } } }).roi.costDiff, 0);
});
test('進捗90%ちょうどは警告しない', () => {
  assert.ok(!rules(E.computeMetrics({ metrics: { progress: { duePlanned: 10, dueAccepted: 9 } } })).has('ME-01'));
});

const answers = (o = {}) => ({ diagnosis: { answers: { ...Object.fromEntries(cat.diagnosis.questions.map((q) => [q.id, q.good])), ...o } } });
test('診断: 全問良好だけが着手可。停止条件の不明と未回答は通さない', () => {
  assert.equal(E.diagnose(answers(), cat).fit, '着手可');
  assert.equal(E.diagnose(answers({ 'DG-A01': 'unknown' }), cat).fit, '着手保留');
  const u = E.diagnose(answers({ 'DG-B01': 'unknown' }), cat);
  assert.equal(u.items.find((i) => i.id === 'DG-B01').state, 'unknown');
  assert.equal(u.fit, '条件付きで着手可');
  assert.equal(E.diagnose(answers({ 'DG-B01': '' }), cat).fit, '診断中');
});
test('確定した所見は却下しても判定から外れない。AIの所見は採用まで数えない', () => {
  const p = { project: { candidateVersion: 'V1' }, requiredTests: [req('T01', { critical: true })], testResults: [res('T01', { status: 'fail' })] };
  const before = E.analyze(p, cat);
  const fixed = before.findings.find((f) => f.ruleId === 'TA-02');
  const after = E.analyze({ ...p, findingStatus: { [fixed.key]: { status: '却下' } } }, cat);
  assert.deepEqual(after.counts, before.counts);
  const ai = E.analyze({ ...p, aiFindings: [{ feature: 'AI', ruleId: 'AI-X', severity: 'Critical', title: 'x', target: 't' }] }, cat);
  assert.deepEqual(ai.counts, before.counts);
});
test('ハーネス: 用意だけで実演していない仕組みは未実証', () => {
  assert.equal(E.diagnoseHarness({ harness: { 'HN-01': { have: 'yes' } } }, cat).items.find((i) => i.id === 'HN-01').state, '未実証');
});
test('体制: 有資格者の確保時間が足りなければ時間不足', () => {
  const r = E.assessSkills({ people: [{ id: 'a', levels: { R11: 3 }, hours: { R11: 2 } }], roleNeeds: [{ role: 'R11', requiredLevel: 2, hours: 6 }] }, cat);
  assert.equal(r.roles[0].state, '時間不足');
});

// ---- 独立検証で見つかった、欠けた入力の扱い。空欄を良い側の判定に使わない ----
const lib2 = makeSamples(cat).find((x) => x.project.id === 'PJ-LIB2');
test('欠陥注入の計画件数が空欄でも、重要な誤りの未検出で受入保留にする', () => {
  const r = audit({ mutation: { criticalSurvived: ['認可の条件を外す'] } });
  assert.equal(r.verdict, HOLD); assert.ok(rules(r).has('TA-13')); assert.ok(rules(r).has('TA-23')); assert.equal(r.mutation.low, null);
});
test('費用のどれかが空欄なら、完了見込みと費用の水準を不明にする', () => {
  for (const k of ['actual', 'committed', 'remaining']) {
    const r = E.predictRisks({ budget: { limit: 3000, actual: 1600, committed: 582, remaining: 1100, [k]: null } });
    assert.equal(r.budget.eac, null, k); assert.equal(r.budget.over, null, k); assert.equal(r.levels.費用, '不明', k); assert.ok(rules(r).has('RP-10'), k);
  }
  const full = E.predictRisks({ budget: { limit: 3000, actual: 1600, committed: 582, remaining: 1100 } }); assert.equal(full.budget.eac, 3282); assert.equal(full.budget.over, 282);
});
test('診断の20問が良好でも、1問が不明なら着手可にしない', () => {
  const core = cat.diagnosis.questions.filter((q) => q.core); const good = Object.fromEntries(core.map((q) => [q.id, q.good]));
  const fit = (answers) => E.diagnose({ ...lib2, diagnosis: { mode: 'core', answers } }, cat).fit; assert.equal(fit(good), '着手可');
  assert.deepEqual(core.filter((q) => fit({ ...good, [q.id]: 'unknown' }) === '着手可').map((q) => q.id), []);
});
test('投入と滞留が空欄なら、検証能力を低とせず不明にする', () => {
  const base = { hoursPerWeek: 40, hoursPerItem: 2, inflowPerWeek: 10, backlog: 4, weeks: 2 }; const level = (o) => E.predictRisks({ capacity: { ...base, ...o } }).levels.検証能力;
  assert.equal(level({}), '低'); assert.equal(level({ inflowPerWeek: null }), '不明'); assert.equal(level({ backlog: null }), '不明');
  assert.equal(E.predictRisks({ capacity: { ...base, backlog: null } }).capacity.limit, null);
});
test('体制: 必要な時間が空欄なら充足とせず時間未確認にする', () => {
  const two = ['a', 'b'].map((id) => ({ id, levels: { R11: 3 }, hours: { R11: 9 } })); const state = (hours) => E.assessSkills({ people: two, roleNeeds: [{ role: 'R11', requiredLevel: 2, hours }] }, cat).roles[0].state;
  assert.equal(state(6), '充足'); assert.equal(state(null), '時間未確認');
});

// ---- 独立審査で見つかった、記録がないことを良い側に読む不具合 ----
const patch = (o) => (p) => ({ ...p, changes: p.changes.map((c) => ({ ...c, ...o })) });
const BLANK = {
  '変更の作成者が空欄': patch({ author: '' }),
  '制御の変更の有無が空欄': patch({ controlChange: null }),
  '変更に書かれた実行IDが実行記録にない': (p) => ({ ...p, aiRuns: [] }),
  '実行記録の操作・送信先・情報区分が空欄': (p) => ({ ...p, aiRuns: p.aiRuns.map((r, i) => (i ? r : { ...r, op: '', dest: '', dataClass: '' })) }),
  '統制の記録がない': (p) => ({ ...p, controls: [] }),
  '遮断試験の記録がない': (p) => ({ ...p, controlTests: [] }),
  '契約と顧客承認が不成立': (p) => ({ ...p, gates: { ...p.gates, 'G0-1': { state: 'ng', note: '未承認' } } }),
  '要求の版と承認者が空欄': (p) => ({ ...p, requirements: p.requirements.map((r) => ({ ...r, version: '', approvedBy: '' })) }),
  '期待値の根拠がない重要な必須試験': (p) => ({ ...p, requiredTests: p.requiredTests.map((t, i) => { const { basis, ...rest } = t; return i ? t : rest; }) }),
  '協力会社の申告が空': (p) => ({ ...p, vendors: p.vendors.map((v) => ({ ...v, declared: {} })) }),
  '協力会社の納入物が0件': (p) => ({ ...p, vendors: p.vendors.map((v) => ({ ...v, deliverables: [] })) }),
  '許可する送信先の一覧が未登録': (p) => ({ ...p, aiPolicy: { ...p.aiPolicy, allowedDest: null } }),
  '実行記録の会社が空欄': (p) => ({ ...p, aiRuns: p.aiRuns.map((r) => ({ ...r, company: '' })) }),
  '上限があるのに実行時間の記録がない': (p) => ({ ...p, aiRuns: p.aiRuns.map((r) => ({ ...r, minutes: null })) }),
  '遮断試験の区分が空欄': (p) => ({ ...p, controlTests: p.controlTests.map((t, i) => (i ? t : { ...t, kind: '' })) }),
  '遮断の記録の有無が空欄': (p) => ({ ...p, controlTests: p.controlTests.map((t) => ({ ...t, logged: null })) }),
  '残留リスクの受容が期限切れ': (p) => ({ ...p, release: { ...p.release, residualRisks: [{ id: 'RR', title: 'x', acceptedBy: 'PM', due: '2020-01-01' }] } }),
};
test('基準: 記録がそろった標本は出荷可', () => assert.equal(E.analyze(lib2, cat).release.recommendation, '出荷可の勧告'));
for (const [name, make] of Object.entries(BLANK)) test(`${name}なら、出荷可にしない`, () => assert.match(E.analyze(make(lib2), cat).release.recommendation, /^出荷保留の勧告/));
test('会社名だけの協力会社は照合済みにしない', () => {
  assert.equal(E.checkVendors({ vendors: [{ id: 'V', name: 'Z社', contract: {}, declared: {}, subs: [], deliverables: [] }] }).vendors[0].verdict, '未確認');
});
test('全項目を対象外にしても、着手可・利用可にしない', () => {
  const answers = Object.fromEntries(cat.diagnosis.questions.map((q) => [q.id, 'na'])); const harness = Object.fromEntries(cat.harnessItems.map((h) => [h.id, { have: 'na' }]));
  for (const mode of ['core', 'full']) assert.equal(E.diagnose({ diagnosis: { mode, answers } }, cat).fit, '着手保留');
  assert.equal(E.diagnoseHarness({ harness }, cat).verdict, 'AI実行の開始を保留');
});
test('作成者が自分の制御変更を承認したら、承認ありとしない', () => {
  const p = patch({ controlChange: true, controlApprovedBy: lib2.changes[0].author })(lib2); assert.ok(E.analyze(p, cat).active.some((f) => f.ruleId === 'TR-09'));
});
test('不合格の試験ID・版・合否を空欄にしても、合格した再実行だけで受入可にしない', () => {
  const twice = (bad) => audit({ testResults: [res('T01'), res('T02'), res('T02', { status: 'fail', ...bad })] }).verdict;
  for (const bad of [{}, { testId: '' }, { version: '' }, { status: '' }]) assert.equal(twice(bad), HOLD, JSON.stringify(bad));
  assert.equal(twice({ version: 'V0' }), '受入可の勧告'); // 前の版と分かる不合格は、対象版の判定に使わない
});
