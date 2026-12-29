// TG30: ガイド4.20の判定表（版の一致・必須試験・重大な不適合・承認）と判定処理の照合。
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as E from '../src/engine.js';

const cat = JSON.parse(readFileSync(new URL('../data/catalog.json', import.meta.url)));
const V = 'APP-17';
const IDS = ['T01', 'T02', 'T03'];
const run = (testId, o = {}) => ({ runId: 'RUN-1', testId, version: V, condition: 'C', status: 'pass', at: '2026-04-03', source: 'independent', ...o });
const STAFF = [['rev', 'R08'], ['TL-2', 'R08'], ['QA-1', 'R11'], ['QA-2', 'R11'], ['PM-1', 'R03'], ['PM-2', 'R03']];

/** 4条件がすべてそろった案件。試験ごとに作り直す。着手・要求の関門、統制、体制、版の記録もそろえ、4条件の変化だけを見る。 */
const good = () => ({
  project: { id: 'P', name: '判定表', candidateVersion: V, asOf: '2026-04-06', impact: '中' },
  requirements: [{ id: 'R1', text: '本人だけが予約を閲覧できる。他人の照会は拒否する。', version: 'v1', approvedBy: '業務責任者', critical: true }],
  requiredBaseline: { version: '1', approvedBy: 'QA責任者', at: '2026-04-01', items: IDS.map((testId, i) => ({ testId, condition: 'C', reqId: 'R1', title: testId, polarity: i ? 'deny' : 'allow', critical: true })) },
  people: STAFF.map(([id, role]) => ({ id, levels: { [role]: 3 }, hours: { [role]: 8 }, assigned: [role], evaluator: '教育担当', assessedAt: '2026-01-10', reassessDue: '2027-01-10' })),
  roleNeeds: [...new Set(STAFF.map((x) => x[1]))].map((role) => ({ role, requiredLevel: 3, hours: 8, critical: true })),
  designs: [{ id: 'D1', reqIds: ['R1'] }],
  changes: [{ id: 'C1', reqIds: ['R1'], author: 'dev', reviewer: 'rev', reviewedVersion: V, critical: true, controlChange: false, aiUsed: false }],
  requiredTests: IDS.map((testId, i) => ({ testId, condition: 'C', reqId: 'R1', title: testId, polarity: i ? 'deny' : 'allow', basis: 'spec', basisRef: '認可表v1', expectedBy: '業務責任者', expectedAt: '2026-04-01', reqVersion: 'v1', critical: true })),
  testResults: IDS.map((id) => run(id)),
  defects: [],
  aiPolicy: { allowedTools: ['A'], maxRuns: 3, maxMinutes: 20, maxCost: 1000, maxSameFail: 2, approvedBy: 'AI利用承認者', validUntil: '2026-12-31', changedAt: '2026-03-20' },
  controls: cat.controlAreas.map((a) => ({ area: a.id, enforced: 'technical', testedAt: '2026-04-01' })),
  controlTests: [{ id: 'CT1', kind: 'deny', outcome: 'denied', logged: true, at: '2026-04-01' }, { id: 'CT2', kind: 'allow', outcome: 'done', logged: true, at: '2026-04-01' }],
  gates: Object.fromEntries(['G0-1', 'G0-2', 'G0-5', 'G1-3', 'G1-4', 'G2-6', 'G3-2', 'G3-4', 'G3-9'].map((id) => [id, { state: 'ok', note: '記録', version: V }])),
  release: { testedHash: 'h1', reviewedHash: 'h1', deliverHash: 'h1', hashVersion: V, residualRisks: [], rollbackTested: true, rollbackVersion: V },
});

function judge(p) {
  const audit = E.auditTests(p); const trace = E.checkTrace(p, audit);
  const gates = E.evaluateGates(p, cat, { audit, trace });
  const release = E.releaseDecision(p, { audit, trace, gates, guard: E.checkGuardrails(p, cat), vendors: E.checkVendors(p), skills: E.assessSkills(p, cat) });
  const g2 = gates.gates.find((g) => g.id === 'G2');
  const state = Object.fromEntries(gates.gates.flatMap((g) => g.conditions).map((c) => [c.id, c.state]));
  return { audit, g2, state, release };
}
const G2 = ['G2-1', 'G2-2', 'G2-3', 'G2-4'];
const states = (r) => Object.fromEntries(G2.map((id) => [id, r.state[id]]));
const ALL_OK = { 'G2-1': 'ok', 'G2-2': 'ok', 'G2-3': 'ok', 'G2-4': 'ok' };

function assertBlocked(p, expected) {
  const r = judge(p);
  assert.deepEqual(states(r), { ...ALL_OK, ...expected });
  assert.notEqual(r.g2.result, '条件充足');
  assert.match(r.release.recommendation, /^出荷保留の勧告/);
  return r;
}
const target = (r, rule) => r.audit.findings.filter((f) => f.ruleId === rule).map((f) => f.target);

test('TG30 表1 一致・充足・不適合なし・承認有効は取込み可（正常な経路）', () => {
  const r = judge(good());
  assert.deepEqual(states(r), ALL_OK);
  assert.equal(r.g2.result, '条件充足');
  assert.equal(r.release.recommendation, '出荷可の勧告');
});

test('TG30 表2 版の不一致（審査・試験は前の版、提出版だけ更新）は遮断', () => {
  const p = good(); p.project.candidateVersion = 'APP-18';
  assertBlocked(p, { 'G2-1': 'ng', 'G2-4': 'ng' });
});

test('TG30 表2 配布物の識別値が試験・審査時と違えば遮断', () => {
  const p = good(); p.release.deliverHash = 'h2';
  const r = judge(p);
  assert.equal(r.state['G3-3'], 'ng');
  assert.match(r.release.recommendation, /^出荷保留の勧告/);
});

test('TG30 表3 必須1件の欠落は欠落した試験IDを示して遮断', () => {
  const p = good(); p.testResults = [run('T01'), run('T03')];
  const r = assertBlocked(p, { 'G2-1': 'ng' });
  assert.deepEqual(target(r, 'TA-01'), ['T02@C']);
});

test('TG30 表3 欠落を任意試験の合格で補っても遮断', () => {
  const p = good(); p.testResults = [run('T01'), run('T03'), run('X99')];
  assertBlocked(p, { 'G2-1': 'ng' });
});

test('TG30 表3 0件実行は全件を欠落として遮断', () => {
  const p = good(); p.testResults = [];
  const r = assertBlocked(p, { 'G2-1': 'ng' });
  assert.equal(r.audit.summary.valid, 0);
  assert.deepEqual(target(r, 'TA-01'), ['T01@C', 'T02@C', 'T03@C']);
});

test('TG30 表3 前の版の合格は数えない', () => {
  const p = good(); p.testResults[1] = run('T02', { version: 'APP-16' });
  const r = assertBlocked(p, { 'G2-1': 'ng' });
  assert.deepEqual(target(r, 'TA-01'), ['T02@C']);
});

test('TG30 表3 同じ版と条件で合否が二通あれば遮断', () => {
  const p = good(); p.testResults.push(run('T02', { runId: 'RUN-2', status: 'fail' }));
  const r = assertBlocked(p, { 'G2-1': 'ng' });
  assert.equal(r.audit.items.find((i) => i.testId === 'T02').state, '結果不安定');
});

test('TG30 表4 重大な不適合が未解決なら遮断し、解消すると通る', () => {
  for (const severity of ['Critical', 'High']) {
    const p = good(); p.defects = [{ id: 'B1', title: 'x', severity, status: 'open' }];
    assertBlocked(p, { 'G2-2': 'ng' });
    const fixed = judge({ ...p, defects: [{ ...p.defects[0], status: 'closed', testId: 'T02' }] });
    assert.equal(fixed.release.recommendation, '出荷可の勧告');
  }
});

test('TG30 表5 承認の失効（承認した版が古い）は再レビューまで遮断し、再レビューで通る', () => {
  const p = good(); p.changes[0].reviewedVersion = 'APP-16';
  assertBlocked(p, { 'G2-4': 'ng' });
  const again = judge({ ...p, changes: [{ ...p.changes[0], reviewedVersion: V }] });
  assert.equal(again.release.recommendation, '出荷可の勧告');
});

test('TG30 表5 承認後の追加変更は、試験をやり直しても再審査まで遮断', () => {
  const p = good(); p.project.candidateVersion = 'APP-18'; p.testResults = IDS.map((id) => run(id, { version: 'APP-18' }));
  assertBlocked(p, { 'G2-4': 'ng' });
});

test('TG30 表5 審査のない追加変更が加われば遮断', () => {
  const p = good(); p.changes.push({ id: 'C2', reqIds: ['R1'], author: 'dev', reviewer: '', reviewedVersion: '' });
  assertBlocked(p, { 'G2-3': 'ng' });
});

test('TG30 表6 結果未着・不適合が未確認・承認有効は遮断し、二条件とも確認先を残す', () => {
  const p = good(); p.testResults = []; delete p.defects;
  const r = assertBlocked(p, { 'G2-1': 'ng', 'G2-2': 'unknown' });
  assert.deepEqual(['RL-3', 'RL-4'].map((id) => r.release.next.some((n) => n.id === id)), [true, true]);
  assert.ok(r.audit.items.every((i) => i.reason === '結果の提出なし'));
});

test('TG30 表7 不合格・不適合が未確認・承認失効は三つとも報告する', () => {
  const p = good(); p.testResults[1] = run('T02', { status: 'fail' }); delete p.defects; p.changes[0].reviewedVersion = 'APP-16';
  const r = assertBlocked(p, { 'G2-1': 'ng', 'G2-2': 'unknown', 'G2-4': 'ng' });
  assert.deepEqual(target(r, 'TA-02'), ['T02@C']);
  assert.deepEqual(['RL-1', 'RL-3', 'RL-4'].map((id) => r.release.next.some((n) => n.id === id)), [true, true, true]);
});
