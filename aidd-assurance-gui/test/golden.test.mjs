import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as E from '../src/engine.js';
import { expand, pick } from './golden-util.mjs';

const read = (f) => JSON.parse(readFileSync(new URL(`../data/${f}`, import.meta.url)));
const cat = read('catalog.json');
const { cases } = read('golden.json');
test('TG29 計算例は32件あり、どれも比較する期待値を持つ', () => {
  assert.equal(cases.length, 32);
  assert.equal(new Set(cases.map((c) => c.id)).size, 32, '計算例のIDが重複');
  const idle = cases.filter((c) => !('value' in c) && ![c.expect, c.states].some((o) => Object.keys(o || {}).length) && !(c.rules || []).length);
  assert.deepEqual(idle.map((c) => c.id), []);
});
for (const c of cases) {
  test(`TG29 ${c.id}（ガイド ${c.section}）`, () => {
    const p = c.project && expand(c.project);
    const r = c.args ? E[c.fn](...c.args) : c.fn === 'checkGuardrails' ? E[c.fn](p, cat) : E[c.fn](p);
    if ('value' in c) assert.equal(r, c.value);
    for (const [k, v] of Object.entries(c.expect || {})) assert.equal(pick(r, k), v, k);
    for (const [id, s] of Object.entries(c.states || {})) assert.equal(r.items.find((i) => i.testId === id).state, s, id);
    for (const id of c.rules || []) assert.ok(r.findings.some((f) => f.ruleId === id), id);
  });
}
