// 前回取り込んだ所見と、指定・応答したモデルが違うときの警告
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { open, closeBrowser } from './browser.mjs';
import * as AI from '../src/mod/aifindings.js';
import { makeSamples } from '../src/samples.js';

after(closeBrowser);
const CAT = JSON.parse(readFileSync(new URL('../data/catalog.json', import.meta.url)));
const RESULT = JSON.parse(readFileSync(new URL('./fixtures/ai-result.json', import.meta.url), 'utf8'));
test('N35: 前回の取込みと、指定したモデルか応答したモデルが違えば警告する。作成元が違う所見とは比べない', () => {
  const p = makeSamples(CAT).find((x) => x.project.id === 'PJ-LIB');
  const by = (generatedBy, requested, actual, more = {}) => ({ ...RESULT, generatedBy, model: requested, models: { requested, actual }, ...more });
  const past = (...l) => l.reduce((x, j) => ({ ...x, aiReports: AI.withRecord(x, j) }), p);
  const warn = (j, project) => AI.versionWarnings(j, project).join('\n');
  const first = by('openai', 'm-1', ['m-1-a']);
  assert.equal(warn(first, past(first)), '', '対照: 同じモデル');
  assert.equal(warn(by('openai', 'm-1', ['m-1-a', 'm-1-a']), past(first)), '');
  assert.match(warn(by('openai', 'm-2', ['m-2-a']), past(first)), /前に取り込んだ所見とは、指定したモデル（前 m-1、今回 m-2）と応答したモデル（前 m-1-a、今回 m-2-a）が違う/);
  assert.match(warn(by('openai', 'm-1', ['m-1-b']), past(first)), /所見とは、応答したモデル（前 m-1-a、今回 m-1-b）が違う/);
  assert.match(warn(by('openai', 'm-1-a', ['m-1-a']), past(first)), /所見とは、指定したモデル（前 m-1、今回 m-1-a）が違う/);
  assert.equal(warn(by('adk', 'g-1', ['g-1']), past(first)), '', '作成元が違えば比べない');
  assert.match(warn(by('adk', 'g-2', ['g-2']), past(by('adk', 'g-1', ['g-1']), first)), /前 g-1、今回 g-2/);
  // 応答のなかった回をはさんでも、その前に応答した回と比べる
  const none = by('openai', '', [], { state: 'no-ai', findings: [], prompt: {} });
  assert.equal(warn(none, past(first)), '');
  assert.match(warn(by('openai', 'm-2', ['m-2-a']), past(first, none, none)), /前 m-1、今回 m-2/);
  assert.equal(warn(by('openai', 'm-1', ['m-1-a']), past(first, none)), '');
  // 前の記録にモデルがない古い案件でも止まらない
  assert.equal(warn(first, { ...p, aiReports: { openai: { promptHash: RESULT.prompt.hash } } }), '');
});
test('N35: 「取込み」と「AIの分析」の両画面で、前回とモデルが違うと警告が出て、「AIの分析」には取り込んだ後も残る', async () => {
  const app = await open(); const { page } = app; page.setDefaultTimeout(8000); const main = page.locator('main');
  const file = (name, actual) => ({ name, mimeType: 'application/json', buffer: Buffer.from(JSON.stringify({ ...RESULT, model: 'mock', models: { requested: 'mock', actual } })) });
  const alert = main.getByRole('alert').filter({ hasText: '前に取り込んだ所見とは、応答したモデル（前 mock、今回 mock-2）が違う' });
  try {
    await app.go('ai'); await page.locator('#ai-file').setInputFiles(file('1.json', ['mock'])); await main.getByRole('heading', { name: 'OpenAI API版の結果' }).waitFor();
    assert.equal(await main.getByRole('alert').count(), 0, '対照: 1回目は出ない');
    await app.go('import'); await page.locator('#files').setInputFiles(file('2.json', ['mock-2'])); await alert.waitFor();
    await app.go('ai'); assert.equal(await alert.count(), 0); await page.locator('#ai-file').setInputFiles(file('2.json', ['mock-2'])); await alert.waitFor();
    await page.reload(); await page.waitForSelector('main h1'); await alert.waitFor();
    await page.locator('#ai-file').setInputFiles(file('3.json', ['mock-2'])); await page.waitForFunction(() => !document.querySelector('main [role=alert]'));
    assert.deepEqual(app.errors, []); assert.deepEqual(app.network, []);
  } finally { await app.close(); }
});
