// 変わった部品だけを入れ替える描き直しが、画面全体の作り直しと同じ結果になることの試験（やること 43）
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { open, closeBrowser } from './browser.mjs';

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
