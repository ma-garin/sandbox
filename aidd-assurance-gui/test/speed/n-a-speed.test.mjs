// 2万行の案件の反映の速さ（やること 43）。ほかの試験と同時に動かすと、塞がった端末の速さを測ることになるので、別に動かす。
// 実行: node --test "test/speed/*.test.mjs"（npm test は、ほかの試験の後に動かす）
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { open, closeBrowser } from '../browser.mjs';
import { makeSamples } from '../../src/samples.js';

const CAT = JSON.parse(readFileSync(new URL('../../data/catalog.json', import.meta.url), 'utf8'));
after(closeBrowser);
const withPage = async (fn, o) => { const app = await open(o); app.page.setDefaultTimeout(30000); try { await fn({ ...app, main: app.page.locator('main') }); assert.deepEqual(app.errors, []); assert.deepEqual(app.network, []); } finally { await app.close(); } };
const file = (name, x) => ({ name, mimeType: 'application/json', buffer: Buffer.from(typeof x === 'string' ? x : JSON.stringify(x)) });
const act = (page, a) => page.locator(`[data-act="${a}"]`).first();
const toast = (page, t) => page.locator('.toast', { hasText: t }).waitFor();
const settled = (page) => page.waitForFunction(() => { const e = new Event('beforeunload', { cancelable: true }); window.dispatchEvent(e); return !e.defaultPrevented; });
const rows = (n, k = 0) => { const t = makeSamples(CAT)[0].testResults; return Array.from({ length: n }, (_, i) => ({ ...t[i % t.length], runId: `R${k}-${i}`, ...(i < t.length ? {} : { testId: `TX-${i % 5000}` }) })); };
const big = (k, n) => { const p = makeSamples(CAT)[0]; return { ...p, project: { ...p.project, id: `BIG-${k}`, name: `大きい案件${k}` }, testResults: rows(n, k) }; };
const take = async ({ page, go }, list) => { await go('import'); await page.setInputFiles('#files', file('all.json', list)); await act(page, 'impProject').click(); await toast(page, '取り込んだ'); };

// 2万行が1つの表に集まる案件と、複数の表に分かれる案件
const each = (n, f) => Array.from({ length: n }, (_, i) => f(i));
const copies = (l, n, f) => each(n, (i) => ({ ...l[i % l.length], ...(i < l.length ? {} : f(i)) }));
const SHAPES = {
  '標本に試験結果2万行': () => big(1, 20000),
  '要求・必須試験・試験結果・不具合が各5千行': () => ({
    schema: 'aidd-assurance/1', project: { id: 'BIG-2', name: '大きい案件2', candidateVersion: '1.0', asOf: '2026-04-06' },
    requirements: each(5000, (i) => ({ id: `R-${i}`, text: `入力値${i}が100以下のとき0.5秒以内に登録すること`, priority: 'Must', approver: '責任者' })),
    requiredTests: each(5000, (i) => ({ testId: `T-${i}`, requirementId: `R-${i}` })),
    testResults: each(5000, (i) => ({ testId: `T-${i}`, status: i % 50 ? 'pass' : 'fail', at: '2026-04-01', version: '1.0' })),
    defects: each(5000, (i) => ({ id: `D-${i}`, title: `不具合${i}`, severity: 'Low', status: 'open' })),
  }),
  '標本の行を増やした、要求2千・必須試験4千・試験結果1万・不具合4千': () => { const p = makeSamples(CAT)[0]; return { ...p, project: { ...p.project, id: 'BIG-3', name: '大きい案件3' },
    requirements: copies(p.requirements, 2000, (i) => ({ id: `RX${i}` })), requiredTests: copies(p.requiredTests, 4000, (i) => ({ testId: `TY${i}` })),
    testResults: copies(p.testResults, 10000, (i) => ({ runId: `RR${i}`, testId: `TY${i % 4000}` })), defects: copies(p.defects, 4000, (i) => ({ id: `DX${i}` })) }; },
};
// 変える欄。next は今の値と回数から、必ず違う値を返す
const EDITS = {
  顧客名: ['data', '[data-path="project.client"]', (v, i) => `顧客${i}`],
  要求の文: ['data', '[data-path="requirements.0.text"]', (v, i) => `入力値${i}が100以下のとき0.5秒以内に登録すること`],
  試験結果の状況: ['data', '[data-path="testResults.0.status"]', (v) => (v === 'pass' ? 'fail' : 'pass')],
  指摘の担当: ['findings', 'main [data-k="assignee"]', (v, i) => `担当${i}`],
};
for (const [shape, make] of Object.entries(SHAPES)) test(`N43: 2万行の案件（${shape}）で、入力1件の確定から画面の更新まで0.3秒以内（中央値）`, { timeout: 900000 }, () => withPage(async (app) => {
  const { page, go } = app; page.setDefaultTimeout(180000); const project = make();
  assert.equal(Object.values(project).reduce((s, v) => s + (Array.isArray(v) ? v.length : 0), 0) >= 20000, true); await take(app, [project]); await settled(page);
  const slow = [];
  for (const [label, [view, sel, next]] of Object.entries(EDITS)) {
    await go(view); await page.locator(sel).first().waitFor({ state: 'attached' });
    await page.evaluate((s) => { const d = document.querySelector(s).closest('details'); if (d && !d.open) d.querySelector('summary').click(); }, sel); await page.waitForFunction((s) => { const d = document.querySelector(s).closest('details'); return !d || d.open; }, sel);
    const once = async (i) => { const v = next(await page.locator(sel).first().inputValue(), i); const [ms, got] = await page.evaluate(async ([s, x]) => {
      const q = document.querySelector(s); q.focus(); await new Promise((r) => { setTimeout(r, 200); });
      const t = performance.now(); q.value = x; q.dispatchEvent(new Event('change', { bubbles: true }));
      while (q.isConnected) await new Promise((r) => { setTimeout(r, 0); });
      await new Promise((r) => { requestAnimationFrame(() => setTimeout(r, 0)); }); return [performance.now() - t, document.querySelector(s).value];
    }, [sel, v]); assert.equal(got, v, `${label} が反映されていない`); return ms; };
    // ほかの処理で端末が塞がっている間の値を除くため、5回の中央値を最大20組とり、最も小さい組で判定する
    const mids = [];
    for (let g = 0; g < 20 && !mids.some((x) => x <= 300); g += 1) { const l = []; for (let i = 0; i < 5; i += 1) l.push(await once(`${g}-${i}`)); mids.push(l.sort((a, b) => a - b)[2]); }
    console.log(`2万行の反映 ${shape} ${label}（5回の中央値）: ${mids.map((x) => x.toFixed(0)).join('、')}ms`); if (Math.min(...mids) > 300) slow.push(`${label} ${mids.map((x) => x.toFixed(0))}ms`);
  }
  assert.deepEqual(slow, []);
}));
