// 変わった部品だけを入れ替える描き直しが、画面全体の作り直しと同じ結果になることの試験（やること 43）
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { open, closeBrowser } from './browser.mjs';
import { makeSamples } from '../src/samples.js';

after(closeBrowser);
const withPage = async (fn) => { const app = await open(); app.page.setDefaultTimeout(30000); try { await fn(app); assert.deepEqual(app.errors, []); assert.deepEqual(app.network, []); } finally { await app.close(); } };
// 画面に出ている内容。欄の値と開閉も含める。一時的な知らせと、後から計算して出す使用量は除く
const shot = (page) => page.evaluate(() => {
  const root = document.getElementById('app'); const copy = root.cloneNode(true); copy.querySelectorAll('.toast,#usage').forEach((e) => e.remove());
  const fields = [...root.querySelectorAll('input,textarea,select,details')].map((e) => [e.dataset.path || e.id || e.name || e.tagName, e.tagName === 'DETAILS' ? e.open : e.tagName === 'SELECT' ? e.selectedIndex : /checkbox|radio/.test(e.type) ? e.checked : e.value]);
  return { html: copy.innerHTML.replace(/ tabindex="-1"/g, '').replace(/></g, '>\n<').split('\n'), fields };
});
const go = async (page, v) => { await page.evaluate((x) => { window.location.hash = x; }, v); await page.waitForFunction((x) => document.querySelector(`nav a[href="#${x}"]`)?.getAttribute('aria-current') === 'page', v); };
const idle = (page) => page.evaluate(() => new Promise((r) => { setTimeout(() => requestAnimationFrame(() => setTimeout(r, 0)), 20); }));
const FIELD = 'main select, main textarea, main input:not([type=file])';
const change = (page, i) => page.evaluate(([sel, n]) => {
  const e = document.querySelectorAll(sel)[n]; if (!e || e.disabled) return '';
  document.querySelectorAll('details').forEach((d) => { if (d.contains(e)) d.open = true; }); e.focus(); document.getElementById('keep-note').dataset.old = '1';
  if (e.tagName === 'SELECT') e.selectedIndex = (e.selectedIndex + 1) % e.options.length;
  else if (e.type === 'radio') e.checked = true;
  else if (e.type === 'checkbox') e.checked = !e.checked;
  else e.value = e.type === 'date' ? '2026-05-01' : e.type === 'number' ? '7' : `${e.value}変更`;
  e.dispatchEvent(new Event('input', { bubbles: true })); if (e.isConnected) e.dispatchEvent(new Event('change', { bubbles: true }));
  return e.dataset.path || e.id || e.name || e.tagName;
}, [FIELD, i]);

test('N43: どの画面でも、1か所を変えた後の表示が、画面全体を作り直した表示と同じ', { timeout: 600000 }, () => withPage(async ({ page }) => {
  const views = await page.locator('nav a').evaluateAll((l) => l.map((a) => a.getAttribute('href').slice(1))); assert.equal(views.length > 15, true);
  let tried = 0;
  for (const v of views) {
    await go(page, v); const n = await page.locator(FIELD).count();
    for (const i of [...new Set([0, 1, Math.floor(n / 3), Math.floor(n / 2), Math.floor((n * 3) / 4), n - 1])].filter((x) => x >= 0 && x < n)) {
      const what = await change(page, i); if (!what) continue;
      await idle(page);
      // 送信するまで描き直さない書式の欄は、比べる対象にしない
      if (await page.evaluate(() => !!document.getElementById('keep-note').dataset.old)) { await go(page, v === 'dash' ? 'pmo' : 'dash'); await go(page, v); continue; }
      const part = await shot(page); await go(page, v === 'dash' ? 'pmo' : 'dash'); await go(page, v); await idle(page); const whole = await shot(page);
      assert.deepEqual(part.html, whole.html, `${v} の ${what}`); assert.deepEqual(part.fields, whole.fields, `${v} の ${what} の欄の値`); tried += 1;
    }
  }
  assert.equal(tried > 60, true, `${tried}回`);
}));

test('N43: 変わらない部品は入れ替えず、確定していない入力は描いた内容に戻す', () => withPage(async ({ page }) => {
  await go(page, 'data');
  const r = await page.evaluate(async () => {
    const at = (p) => document.querySelector(`[data-path="${p}"]`); const wait = () => new Promise((ok) => { setTimeout(ok, 100); });
    const [client, req, status] = [at('project.client'), at('requirements.0.text'), at('testResults.0.status')]; const nav = document.querySelector('nav'); nav.scrollTop = 40; const top = nav.scrollTop;
    const old = req.value; req.value = '確定していない入力'; client.value = '新しい顧客'; client.dispatchEvent(new Event('change', { bubbles: true })); await wait();
    return { replaced: !client.isConnected, client: at('project.client').value, kept: status.isConnected && nav.isConnected, scroll: document.querySelector('nav').scrollTop === top, back: at('requirements.0.text').value === old };
  });
  assert.deepEqual(r, { replaced: true, client: '新しい顧客', kept: true, scroll: true, back: true });
}));

test('N43: 1つ目の欄の反映より先に次の欄へ入力しても、その入力が消えず、確定できる', () => withPage(async ({ page }) => {
  await go(page, 'data');
  const r = await page.evaluate(async () => {
    const at = (p) => document.querySelector(`[data-path="${p}"]`); const wait = () => new Promise((ok) => { setTimeout(ok, 100); }); const say = (e, t) => e.dispatchEvent(new Event(t, { bubbles: true }));
    const [client, next] = [at('project.client'), at('project.phase') || at('project.name')]; client.value = '新しい顧客'; say(client, 'input'); say(client, 'change');
    next.focus(); next.value = '続けて入力'; say(next, 'input'); await wait(); const kept = next.isConnected && next.value === '続けて入力' && document.activeElement === next;
    say(next, 'change'); await wait(); return { kept, client: at('project.client').value, saved: at(next.dataset.path).value };
  });
  assert.deepEqual(r, { kept: true, client: '新しい顧客', saved: '続けて入力' });
}));

const settled = (page) => page.waitForFunction(() => { const e = new Event('beforeunload', { cancelable: true }); window.dispatchEvent(e); return !e.defaultPrevented; });
const setPath = (page, p, l) => page.evaluate(([path, values]) => { for (const v of values) { const e = document.querySelector(`[data-path="${path}"]`); e.value = v; e.dispatchEvent(new Event('change', { bubbles: true })); } }, [p, l]);
test('N43: 画面に出る前に保存が済んでも、続けて変えても、その後の変更が保存される（大きいデータ）', () => withPage(async ({ page }) => {
  const p = makeSamples(JSON.parse(readFileSync(new URL('../data/catalog.json', import.meta.url), 'utf8')))[0];
  const large = { ...p, project: { ...p.project, id: 'BIG', name: '大きい案件' }, testResults: Array.from({ length: 6000 }, (_, i) => ({ ...p.testResults[i % p.testResults.length], runId: `R-${i}` })) };
  await go(page, 'import'); await page.setInputFiles('#files', { name: 'a.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify([large])) }); await page.locator('[data-act="impProject"]').click(); await page.locator('.toast', { hasText: '取り込んだ' }).waitFor(); await settled(page); await go(page, 'data');
  // 裏にあって画面に出ない間（描画の合図が止まる）に、時間で保存が済む
  await page.evaluate(() => { window.paint = window.requestAnimationFrame; window.late = []; window.requestAnimationFrame = (f) => window.late.push(f); });
  await setPath(page, 'project.client', ['裏へ']); await page.waitForTimeout(600); await page.evaluate(() => { window.requestAnimationFrame = window.paint; window.late.forEach((f) => window.requestAnimationFrame(f)); }); await idle(page);
  // 続けて2回変えた後も、保存が止まらない
  await setPath(page, 'project.client', ['続けて1', '続けて2']); await page.waitForTimeout(600); await setPath(page, 'project.client', ['最後の変更']); await page.waitForTimeout(600);
  const page2 = await page.context().newPage(); await page2.goto(page.url()); await page2.waitForSelector('main h1'); await go(page2, 'data');
  assert.equal(await page2.locator('[data-path="project.client"]').inputValue(), '最後の変更');
}));

test('N22: 報告書の設定を続けて保存しても、表紙の指定が外れない', () => withPage(async ({ page }) => {
  await go(page, 'report'); const cover = page.locator('main input[name="cover"]'); const form = page.locator('[data-form="reportSettings"]'); const saved = () => cover.isChecked();
  await cover.evaluate((e) => { for (let d = e.closest('details'); d; d = d.parentElement.closest('details')) d.open = true; }); await cover.check(); const press = () => form.evaluate((f) => f.requestSubmit());
  await press(); await idle(page); assert.equal(await saved(), true); await press(); await idle(page); assert.equal(await saved(), true, '2回目の保存'); await press(); await idle(page); assert.equal(await saved(), true, '3回目の保存');
}));
