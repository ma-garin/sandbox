// 読み取れない要求文の選択、該当なしの申告、しきい値、AI固有の品質を、画面から入力できることを確かめる。
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { build } from '../build.mjs';

const file = join(mkdtempSync(join(tmpdir(), 'nb-')), 'index.html'); writeFileSync(file, build()); process.env.GUI_HTML ||= file;
const { open, closeBrowser } = await import('./browser.mjs');
after(closeBrowser);
let s; before(async () => { s = await open(); s.page.setDefaultTimeout(8000); });
const act = (a, arg) => s.page.locator(`main button[data-act="${a}"]${arg ? `[data-arg="${arg}"]` : ''}`);

test('N1: 読み取れなかった文に、人が「拒否を定める／定めない」を選べる', async () => {
  await s.go('spec'); const card = s.page.locator('.unread'); assert.ok(await card.count(), '一覧が出ている');
  const first = card.locator('tbody tr').first(); const text = await first.locator('td').nth(1).innerText();
  await first.getByRole('button', { name: '拒否を定める' }).click(); assert.match(await s.page.locator('body').innerText(), /選んだ人の名前を入力する/);
  await s.page.fill('#by-deny', '佐藤'); await first.getByRole('button', { name: '拒否を定めない' }).click();
  const done = s.page.locator('.unread tbody tr').filter({ hasText: text }).first(); assert.match(await done.innerText(), /拒否を定めない[\s\S]*佐藤/);
  await done.getByRole('button', { name: '選び直す' }).click(); assert.match(await s.page.locator('.unread tbody tr').filter({ hasText: text }).first().innerText(), /未選択/);
});
test('N2: 空の一覧を「該当なし」と申告でき、取り消せる', async () => {
  await s.page.selectOption('#project', 'PJ-INV').catch(() => {}); await s.go('gates'); const b = act('regNone').first(); assert.ok(await b.count(), '空の一覧がある'); const arg = await b.getAttribute('data-arg');
  await s.page.fill('#by-reg', '佐藤'); await b.click(); await act('regNone', `-${arg}`).waitFor(); await act('regNone', `-${arg}`).click(); await act('regNone', arg).waitFor();
});
test('N17: しきい値を画面で変えると、理由がそろうまで既定値で判定する', async () => {
  await s.go('risk'); await s.page.locator('#d-thresholds summary').click(); const f = (k) => s.page.locator(`#f-thresholds-riskDays-${k}`); const row = () => s.page.locator('main tr').filter({ hasText: '既定値で判定' });
  await f('value').fill('14'); await f('value').press('Tab'); await row().first().waitFor();
  await f('by').fill('佐藤'); await f('by').press('Tab'); await f('at').fill('2026-04-01'); await f('at').press('Tab'); await f('reason').fill('対策に2週間かかる'); await f('reason').press('Tab');
  await s.page.waitForFunction(() => ![...document.querySelectorAll('main tr')].some((x) => x.innerText.includes('既定値で判定'))); assert.equal(await f('value').inputValue(), '14');
});
test('N18: 今の版の評価を記録でき、版を変えると保留に戻る', async () => {
  await s.go('guard'); await s.page.locator('#d-aiQuality summary').click();
  for (const k of ['model', 'modelVersion', 'promptVersion', 'datasetVersion']) { await s.page.fill(`#f-aiQuality-${k}`, '1'); await s.page.press(`#f-aiQuality-${k}`, 'Tab'); }
  await s.page.locator('#d-aiEvaluations summary').click(); await act('evalAdd').click(); const at = '#f-aiQuality-evaluations-0-';
  // 描き直しが済んでから次の欄へ移る（描き直しの前に次の欄へ書くと、遅い端末では消える）
  const fill = async (k, v) => { const e = await s.page.$(at + k); await s.page.fill(at + k, v); await s.page.press(at + k, 'Tab'); await s.page.waitForFunction((x) => !x.isConnected, e); };
  await fill('evaluatedAt', '2020-01-01'); await fill('evaluator', '佐藤'); for (const i of [0, 1, 2]) { await fill(`metrics-${i}-value`, '5'); await fill(`metrics-${i}-limit`, '5'); }
  await s.page.waitForFunction(() => /評価 EV-0*1 が合格/.test(document.querySelector('main').innerText));
  await s.page.fill('#f-aiQuality-promptVersion', '2'); await s.page.press('#f-aiQuality-promptVersion', 'Tab'); await s.page.waitForFunction(() => /の評価がない/.test(document.querySelector('main').innerText));
});
test('N1・N2・N17・N18: 幅360〜1440pxで画面が横にはみ出さず、例外と外部への通信がない', async () => {
  for (const width of [360, 768, 1440]) { await s.page.setViewportSize({ width, height: 900 }); for (const v of ['spec', 'gates', 'release', 'guard', 'vendor', 'risk', 'pmo']) { await s.go(v); const over = await s.page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth); assert.ok(over <= 0, `${v} ${width}px: ${over}px`); } }
  assert.deepEqual(s.errors, []); assert.deepEqual(s.network, []);
});
