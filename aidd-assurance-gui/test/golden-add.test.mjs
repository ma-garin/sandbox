// TG31〜TG71: 第2段で追加した条件の計算例（data/golden-add.json）と判定処理の照合。
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as E from '../src/engine.js';
import { patch, pick } from './golden-util.mjs';

const read = (f) => JSON.parse(readFileSync(new URL(`../data/${f}`, import.meta.url)));
const cat = read('catalog.json'); const { base, cases } = read('golden-add.json');
const plan = JSON.parse(readFileSync(new URL('../quality/plan-add.json', import.meta.url)));

test('追加条件の計算例は固定した必須試験のすべてに対応し、番号が重複しない', () => {
  assert.equal(new Set(cases.map((c) => c.id)).size, cases.length);
  const calc = plan.requiredTests.filter((t) => t.title.startsWith('計算例')).map((t) => t.testId);
  assert.deepEqual([...new Set(cases.map((c) => c.testId))], calc);
  assert.deepEqual(cases.filter((c) => !Object.keys(c.expect).length).map((c) => c.id), []);
});
for (const c of cases) {
  test(`${c.testId} ${c.id} ${c.title}（ガイド ${c.section}）`, () => {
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
