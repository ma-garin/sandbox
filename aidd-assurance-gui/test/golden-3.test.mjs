// TG79〜TG86: 第3段で追加した条件の計算例（data/golden-3.json）と判定処理の照合。
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as E from '../src/engine.js';
import { patch, pick } from './golden-util.mjs';

const read = (f) => JSON.parse(readFileSync(new URL(`../data/${f}`, import.meta.url)));
const cat = read('catalog.json'); const { base } = read('golden-add.json'); const { cases } = read('golden-3.json');
const plan = JSON.parse(readFileSync(new URL('../quality/plan-3.json', import.meta.url)));

test('第3段の計算例は固定した必須試験に対応し、番号が重複しない', () => {
  assert.equal(new Set(cases.map((c) => c.id)).size, cases.length);
  const used = new Set(cases.map((c) => c.testId)); const planned = plan.requiredTests.map((t) => t.testId);
  assert.deepEqual([...used].filter((t) => !planned.includes(t)), []);
  for (const t of plan.requiredTests.filter((x) => x.title.startsWith('計算例'))) assert.equal(Number(t.title.match(/^計算例(\d+)件/)[1]), cases.filter((c) => c.testId === t.testId).length, t.testId);
  assert.deepEqual(cases.filter((c) => !Object.keys(c.expect).length).map((c) => c.id), []);
});
// 関数を直接呼ぶ例。未実装なら、読込みではなくこの例だけが不合格になる
const callFn = (c) => {
  assert.equal(typeof E[c.fn], 'function', `${c.fn} が実装されていない`);
  const got = E[c.fn](...structuredClone(c.args)); const want = c.expect.value;
  if (c.fn === 'prepareCases') return assert.deepEqual(got.map((k) => k.id), want);
  assert.deepEqual(Object.fromEntries(Object.keys(want).map((k) => [k, got?.[k]])), want);
};
for (const c of cases) {
  test(`${c.testId} ${c.id} ${c.title}（ガイド ${c.section}）`, () => {
    if (c.fn) return callFn(c);
    const r = E.analyze(patch(base, c.patch), cat); const x = c.expect; const got = {}; const want = {};
    const cond = Object.fromEntries(r.gates.gates.flatMap((g) => g.conditions).map((k) => [k.id, k.state]));
    const rl = Object.fromEntries(r.release.checklist.map((k) => [k.id, k.state]));
    const find = ([rule, target, severity]) => r.findings.filter((f) => f.ruleId === rule && (target === undefined || f.target === target) && (severity === undefined || f.severity === severity));
    if (x.rec) { want.rec = x.rec; got.rec = r.release.recommendation; }
    for (const [k, v] of Object.entries(x.gates || {})) { want[k] = v; got[k] = cond[k]; }
    for (const [k, v] of Object.entries(x.rl || {})) { want[k] = v; got[k] = rl[k]; }
    for (const [k, v] of Object.entries(x.val || {})) { want[k] = v; got[k] = pick(r, k); }
    for (const k of x.has || []) { want[`有 ${k}`] = true; got[`有 ${k}`] = find(k).length > 0; }
    for (const k of x.none || []) { want[`無 ${k}`] = 0; got[`無 ${k}`] = find(k).length; }
    for (const [word, table] of [[true, x.evidence], [false, x.absent]]) for (const [k, l] of Object.entries(table || {})) { const t = find(k.split('|')).map((f) => f.evidence).join(' '); for (const w of l) { want[`${k} ${w}`] = word; got[`${k} ${w}`] = t.includes(w); } }
    assert.deepEqual(got, want);
  });
}
