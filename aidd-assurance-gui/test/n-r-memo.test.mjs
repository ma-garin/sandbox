// 画面の判定は、変わっていない部分の結果を使い回す。使い回した結果が、毎回すべて計算し直した結果と1字も違わないことを確かめる。
// 種を固定した乱数で案件を続けて変え、同じ memo を渡した analyze と、memo なしの analyze を突き合わせる。
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { analyze } from '../src/engine.js';
import { makeSamples } from '../src/samples.js';
import { patch } from './golden-util.mjs';

const load = (f) => JSON.parse(readFileSync(new URL(`../data/${f}`, import.meta.url), 'utf8'));
const CAT = load('catalog.json'); const add = load('golden-add.json');
const copy = (x) => JSON.parse(JSON.stringify(x));
const SAMPLES = copy(makeSamples(CAT));
const GOLDEN = add.cases.filter((_, i) => i % 9 === 0).map((c) => copy(patch(add.base, c.patch)));

const random = (seed) => { let x = seed; return (n) => { x = (Math.imul(x, 1103515245) + 12345) & 0x7fffffff; return Math.floor((x / 0x80000000) * n); }; };
const VALUES = ['', '-', '未定', '不明', 'na', 'none', null, 0, 1, 7, 100, true, false, 'v1', 'v2', 'v3', 'V1', 'V2', 'APP-17', 'REQ-01', 'REQ-02', 'R1', 'R2', 'T1', 'T01', 'pass', 'fail', 'error', 'closed', 'open', 'Critical', 'High', 'Low',
  'deny', 'allow', 'dev', 'independent', 'R08', 'R11', 'P-01', 'AI', '2026-04-20', '2026-01-01', '2027-01-01', '他人の予約は表示できない。', '予約の上限は5件とする。予約の上限は6件とする。', '迅速に適切な処理を行う。', [], ['REQ-01'], ['R1', 'R2']];
const LISTS = ['requirements', 'designs', 'changes', 'requiredTests', 'testResults', 'exemptions', 'samples', 'repeats', 'defects', 'controls', 'controlTests', 'aiRuns', 'scheduleTypes', 'capacityTypes', 'wbs', 'testSlots', 'risks', 'issues', 'vendors', 'people', 'roleNeeds', 'denyChoices', 'sourceFindings', 'aiFindings'];
const isBox = (v) => v !== null && typeof v === 'object';
const paths = (o, at = []) => Object.entries(o).flatMap(([k, v]) => (isBox(v) ? paths(v, [...at, k]) : [[...at, k]]));
const setIn = (o, [k, ...rest], v) => (Array.isArray(o) ? o.map((x, i) => (String(i) === k ? (rest.length ? setIn(x, rest, v) : v) : x)) : { ...o, [k]: rest.length ? setIn(o[k], rest, v) : v });

/** 1回分の変更。元の案件は変えず、変えた案件を返す（画面と同じ） */
const STEPS = {
  '1つの欄': (p, n) => { const l = paths(p).filter((x) => x.join() !== 'project.id'); return setIn(p, l[n(l.length)], VALUES[n(VALUES.length)]); },
  行の追加: (p, n) => { const k = LISTS[n(LISTS.length)]; const l = Array.isArray(p[k]) ? p[k] : []; const row = l.length ? { ...l[n(l.length)], ...(n(2) ? { id: `N-${n(99)}` } : {}) } : { id: `N-${n(99)}`, feature: '追加', ruleId: 'SC-01', severity: 'High', title: '追加した行', target: 'x', status: 'open' }; const i = n(l.length + 1); return { ...p, [k]: [...l.slice(0, i), row, ...l.slice(i)] }; },
  行の削除: (p, n) => { const k = LISTS[n(LISTS.length)]; if (!p[k]?.length) return p; const i = n(p[k].length); return { ...p, [k]: p[k].filter((_, j) => j !== i) }; },
  並べ替え: (p, n) => { const k = LISTS[n(LISTS.length)]; if (!p[k]?.length) return p; const i = n(p[k].length); return { ...p, [k]: n(2) ? [...p[k]].reverse() : [...p[k].slice(i), ...p[k].slice(0, i)] }; },
  一覧を空か欠落に: (p, n) => { const k = LISTS[n(LISTS.length)]; const { [k]: gone, ...rest } = p; return [{ ...p, [k]: [] }, { ...p, [k]: null }, rest][n(3)]; },
  対象版と基準日: (p, n) => ({ ...p, project: { ...p.project, ...[{ candidateVersion: ['APP-17', 'APP-16', 'V2', 'V1', ''][n(5)] }, { asOf: ['2026-04-20', '2026-06-30', '2025-12-31', ''][n(4)] }, { client: `顧客${n(9)}` }, { impact: ['大', '中', '小', ''][n(4)] }][n(4)] } }),
  人: (p, n) => ({ ...p, people: [...(p.people || []), { id: ['P-01', 'P-02', '鈴木', 'Ｐ-01'][n(4)], name: '追加', assigned: [['R08'], ['R11', 'R05'], []][n(3)], levels: { R08: n(4), R11: n(4) } }] }),
  AIの利用条件: (p, n) => ({ ...p, aiPolicy: n(6) ? { ...p.aiPolicy, ...[{ allowedTools: [] }, { allowedModels: ['モデルA', '鈴木'] }, { maxRuns: n(5) }, { validUntil: ['2026-01-01', '2027-01-01', ''][n(3)] }, { approvedBy: ['', '鈴木', 'AI'][n(3)] }, { changedAt: ['2026-04-19', ''][n(2)] }][n(6)] } : null }),
  しきい値: (p, n) => { const t = CAT.thresholds[n(CAT.thresholds.length)]; return { ...p, thresholds: { ...p.thresholds, [t.id]: { value: [t.min, t.max, t.value, ''][n(4)], by: ['確認者', ''][n(2)], at: '2026-04-01', reason: '理由' } } }; },
  申告: (p, n) => ({ ...p, declarations: { ...p.declarations, [['designs', 'defects', 'vendors', 'aiRuns', 'risks', 'issues', 'residualRisks'][n(7)]]: { none: n(3) > 0, by: ['確認者', ''][n(2)], at: '2026-04-01', version: p.project.candidateVersion } } }),
  AI固有の品質: (p, n) => { const t = { model: ['モデルA', ''][n(2)], modelVersion: '1', promptVersion: ['P1', 'P0'][n(2)], datasetVersion: 'D1' }; return { ...p, project: { ...p.project, hasAi: n(3) > 0 }, aiQuality: { ...t, evaluations: [{ id: 'EV-1', ...t, promptVersion: 'P1', evaluatedAt: '2026-04-19', evaluator: ['評価者', 'AI'][n(2)], metrics: ['accuracy', 'hallucination', 'bias'].map((kind) => ({ kind, value: kind === 'accuracy' ? 0.9 : n(9) / 100, limit: kind === 'accuracy' ? 0.8 : 0.05 })) }] } }; },
  処理状況: (p, n, r) => { const f = r.findings[n(r.findings.length)]; return f ? { ...p, findingStatus: { ...p.findingStatus, [f.key]: { status: ['未対応', '対応中', '解消', '却下', '採用'][n(5)], assignee: `担当${n(9)}`, note: ['理由', ''][n(2)], by: ['確認者', ''][n(2)], basis: n(3) ? f.basis : '' } } } : p; },
};
const CASES = [[], CAT.knowledge.slice(0, 2).map((k, i) => ({ ...k, id: `OWN-${i}` })), [{ id: 'OWN-9', title: '自社の事例', tags: ['スキル'], rules: ['TA-01', 'RQ-18'] }]];

test('N43: 前回の結果を使い回した判定が、毎回すべて計算し直した判定と一致する（種を固定した1,000回以上の変更）', () => {
  const n = random(20261229); const pool = [...SAMPLES, ...GOLDEN]; const memo = new Map(); const done = {}; let count = 0;
  const same = (p, own, what) => {
    const before = JSON.stringify(p); const a = analyze(p, CAT, own, memo); const text = JSON.stringify(a);
    const b = JSON.stringify(analyze(p, CAT, own)); count += 1;
    if (text !== b) { let i = 0; while (text[i] === b[i]) i += 1; assert.fail(`${count}回目（${what}）で違う: ${text.slice(Math.max(0, i - 80), i + 60)} ／ 正しくは ${b.slice(Math.max(0, i - 80), i + 60)}`); }
    assert.equal(JSON.stringify(p), before, '判定が元の案件を書き換えた'); return a;
  };
  let k = 0; let now = pool[0]; let own = CASES[0]; let past = []; let r = same(now, own, '最初'); const names = Object.keys(STEPS);
  while (count < 1050) {
    const pick = n(names.length + 4); let what = names[pick];
    if (what) { past = [...past.slice(-9), now]; now = STEPS[what](now, n, r); }
    else if (pick === names.length) { what = '取消し'; if (past.length) { now = past.at(-1); past = past.slice(0, -1); } }
    else if (pick === names.length + 1) { what = '事例の一覧'; own = CASES[n(CASES.length)]; }
    else if (pick === names.length + 2) { what = '別の案件に切り替えて戻る'; same(pool[n(pool.length)], own, what); }
    else { what = '別の案件へ移る'; if (count % 3 === 0) { pool[k] = now; k = n(pool.length); now = pool[k]; past = []; } }
    done[what] = (done[what] || 0) + 1; r = same(now, own, what);
  }
  for (const what of [...names, '取消し', '事例の一覧', '別の案件に切り替えて戻る', '別の案件へ移る']) assert.ok(done[what] >= 20, `${what}: ${done[what] || 0}回`);
});

test('N43: 変えていない案件の判定は、計算し直さずに同じ結果を返す', () => {
  const memo = new Map(); const p = SAMPLES[0]; const a = analyze(p, CAT, CASES[0], memo); const b = analyze({ ...p, project: { ...p.project, client: '別の顧客' } }, CAT, CASES[0], memo);
  assert.equal(b.audit, a.audit); assert.equal(b.findings, a.findings);
  const c = analyze({ ...p, project: { ...p.project, candidateVersion: 'APP-99' } }, CAT, CASES[0], memo); assert.notEqual(c.audit, a.audit); assert.equal(c.audit.version, 'APP-99');
});

test('N43: 行ごとに覚えた結果は、前提のほうが変わったときに使い回さない', () => {
  const memo = new Map(); const same = (p, what) => { const a = analyze(p, CAT, [], memo); assert.equal(JSON.stringify(a), JSON.stringify(analyze(p, CAT, [])), what); return a; };
  const base = { schema: 'aidd-assurance/1', project: { id: 'M-1', name: '覚え書き', candidateVersion: '2.0', asOf: '2026-04-20' }, people: [{ id: '確認者', name: '確認者', assigned: ['R11'] }],
    requirements: [{ id: 'A', text: '適切に処理する。', version: 'v1', approvedBy: '責任者' }, { id: 'B', text: '一覧を示す。', version: 'v2', approvedBy: '責任者' }], designs: [{ id: 'D', title: '設計', text: '表を使う', version: '1', approvedBy: '責任者', reqIds: ['A', 'B'], reqVersion: 'B:v2' }],
    requiredTests: [{ testId: 'T1', reqId: 'A', critical: true, polarity: 'allow', basis: 'spec', basisRef: '仕様書', expectedBy: '確認者', expectedAt: '2026-04-10', reqVersion: 'v1' }, { testId: 'T2', reqId: 'B', critical: false, polarity: 'allow', basis: 'spec', reqVersion: 'v2' }],
    testResults: [{ runId: '1', testId: 'T1', version: '2.0', status: 'pass', at: '2026-04-15', source: 'independent' }, { runId: '0', testId: 'T1', version: '1.0', status: 'pass', at: '2026-04-12', source: 'independent' }],
    exemptions: [{ testId: 'T2', reason: '廃止した', approvedBy: '確認者', version: '2.0', due: '2026-12-31' }] };
  const state = (r, id) => r.audit.items.find((i) => i.testId === id); const now = same(base, '最初'); assert.equal(state(now, 'T2').state, '対象外（承認済み）');
  // 対象外の理由だけが変わり、次に承認が消える
  assert.match(state(same({ ...base, exemptions: [{ ...base.exemptions[0], reason: '別の理由' }] }, '対象外の理由'), 'T2').reason, /別の理由/); assert.equal(state(same({ ...base, exemptions: [] }, '対象外の取下げ'), 'T2').state, '有効記録なし'); same(base, '元に戻す');
  // 前の版の実行日だけが、期待値の承認より前になる
  const early = same({ ...base, testResults: [base.testResults[0], { ...base.testResults[1], at: '2026-04-01' }] }, '前の版の実行日'); assert.ok(early.audit.findings.some((f) => f.ruleId === 'TA-27' && f.target === 'T1') && !now.audit.findings.some((f) => f.ruleId === 'TA-27')); same(base, '元に戻す');
  // 同じ設計が根拠にする、ほかの要求の版だけが変わる
  const other = same({ ...base, requirements: [base.requirements[0], { ...base.requirements[1], version: 'V2' }] }, 'ほかの要求の版'); assert.notEqual(other.trace.rows[0].unsure, now.trace.rows[0].unsure); same(base, '元に戻す');
  // 却下した指摘の、対象の文だけが変わる。指摘の内容は変わらない
  const hit = now.findings.find((f) => f.ruleId.startsWith('RQ-') && f.target === 'A' && f.status === '候補'); const done = { ...base, findingStatus: { [hit.key]: { status: '却下', note: '理由', by: '確認者', basis: hit.basis } } };
  const settled = (r) => r.findings.find((f) => f.key === hit.key).settled; assert.equal(settled(same(done, '却下')), true); assert.equal(settled(same({ ...done, requirements: [{ ...base.requirements[0], text: '適切に処理する。以上。' }, base.requirements[1]] }, '却下した後の文')), false);
  // 読めない合否は、不明として数える
  assert.ok(same({ ...base, testResults: [...base.testResults, { runId: '2', testId: 'T1', version: '2.0', status: '謎' }] }, '読めない合否').audit.findings.some((f) => f.ruleId === 'TA-24'));
});
