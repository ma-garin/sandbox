// 画面試験: 端末側の操作（ドラッグ&ドロップ、フォルダ、保存容量、コピー、印刷）と、入力が欠けたときの損益分岐の表示。
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { open, closeBrowser, allowClipboard, readClipboard, printedBytes } from './browser.mjs';

after(closeBrowser);
const withPage = async (fn, opts) => { const app = await open(opts); app.page.setDefaultTimeout(8000); try { await fn(app); assert.deepEqual(app.errors, [], '画面の例外がない'); assert.deepEqual(app.network, [], '外部への通信がない'); } finally { await app.close(); } };
const main = (page) => page.locator('main');
const addReq = async (page, text) => { await page.locator('#newReq').fill(text); await page.getByRole('button', { name: '追加して点検' }).click(); };
const stored = (page) => page.evaluate(() => localStorage.getItem('aiddAssurance:state') || ''); // 一度も保存していなければ空

test('ファイルを画面に落とすと、取込みの確認に進む', () => withPage(async ({ page, go }) => {
  await go('dash');
  const dt = await page.evaluateHandle((t) => { const d = new DataTransfer(); d.items.add(new File([t], 'a.csv', { type: 'text/csv' })); return d; }, '試験ID,結果,対象版,条件\nT01,合格,APP-17,認可表v3\n');
  await page.dispatchEvent('body', 'dragover', { dataTransfer: dt }); await page.dispatchEvent('body', 'drop', { dataTransfer: dt });
  await page.locator('main h1', { hasText: '取込み' }).waitFor(); await main(page).getByText('1件を取り込む').first().waitFor();
}));

test('フォルダを選ぶと、ソースコードと表を読み、依存物の置き場と画像は読まない', () => withPage(async ({ page, go }) => {
  const dir = mkdtempSync(join(tmpdir(), 'pmo-folder-'));
  try {
    for (const d of ['src', 'node_modules/x']) mkdirSync(join(dir, d), { recursive: true });
    writeFileSync(join(dir, 'src/a.py'), 'def f():\n  try:\n    g()\n  except Exception:\n    pass\n'); writeFileSync(join(dir, 'src/test_a.py'), 'def test_a():\n  assert True\n');
    writeFileSync(join(dir, 'node_modules/x/i.js'), 'x'); writeFileSync(join(dir, 'req.csv'), '要求ID,要求\nREQ-1,適切に表示する\n'); writeFileSync(join(dir, 'photo.png'), Buffer.from([1, 2, 3]));
    // フォルダのときの setInputFiles は、内部で input イベントを待つ。待ち始める前にイベントが済むと戻らないので、画面に取り込まれたかどうかだけで確かめる
    await go('import'); page.locator('#folder').setInputFiles(dir).catch(() => {}); await main(page).getByText('ソースコード 2ファイル').first().waitFor();
    const t = await main(page).innerText(); assert.match(t, /req\.csv/); assert.doesNotMatch(t, /node_modules|photo\.png/);
  } finally { rmSync(dir, { recursive: true, force: true }); }
}));

test('保存容量が足りないと警告が出て、画面の入力は残り、空きができると保存して警告が消える', () => withPage(async ({ page, go }) => {
  // 大容量の保存先（IndexedDB）も使えない環境で確かめる。使える環境では、容量が足りなくてもそちらに保存できる
  await page.addInitScript(() => Object.defineProperty(window, 'indexedDB', { value: undefined })); await page.reload(); await page.waitForSelector('main h1');
  await go('spec');
  await page.evaluate(() => { for (const size of [500000, 1000]) { try { for (let i = 0; ; i += 1) localStorage.setItem(`fill-${size}-${i}`, 'x'.repeat(size)); } catch { /* いっぱいになった */ } } });
  const text = '容量が足りないときの要求。'.repeat(80); await addReq(page, text); await main(page).locator('.error').first().waitFor();
  assert.match(await main(page).locator('.error').first().innerText(), /保存できない.*書き出す/s); assert.match(await main(page).innerText(), /容量が足りないときの要求/);
  assert.ok(!(await stored(page)).includes(text)); await page.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith('fill-')).forEach((k) => localStorage.removeItem(k)));
  await addReq(page, '空きができた後の要求。'); await page.waitForFunction(() => !document.querySelector('main .error'));
  const s = await stored(page); assert.ok(s.includes(text) && s.includes('空きができた後の要求。'));
}));

test('報告書のコピーは、許可されればそのまま写し、拒否されれば選択できる欄を開く', () => withPage(async ({ page, context, go }) => {
  await allowClipboard(context); await go('report'); await page.getByRole('button', { name: 'コピー' }).click();
  await page.locator('.toast', { hasText: 'コピーした' }).waitFor(); const copied = (await readClipboard(page)).replace(/\r\n/g, '\n'); // Windows のクリップボードは改行を CRLF に変える
  assert.match(copied, /^# PMO診断報告書/);
  await page.evaluate(() => { navigator.clipboard.writeText = () => Promise.reject(new Error('denied')); }); await page.getByRole('button', { name: 'コピー' }).click();
  await page.locator('#dialog textarea').waitFor(); assert.equal(await page.locator('#dialog textarea').inputValue(), copied);
}));

test('4種類の報告書は、A4に印刷しても表が用紙からはみ出さず、操作部品は載らない', () => withPage(async ({ page, go }) => {
  await go('report'); const tabs = page.locator('main [data-act="rep"]'); const count = await tabs.count(); assert.equal(count, 4);
  for (let i = 0; i < count; i += 1) {
    await page.emulateMedia({ media: 'screen' }); await tabs.nth(i).click(); await page.setViewportSize({ width: 680, height: 960 }); await page.emulateMedia({ media: 'print' }); // 余白を除いたA4の幅
    const r = await page.evaluate(() => { const p = document.querySelector('#paper').getBoundingClientRect(); return { over: [...document.querySelectorAll('#paper table')].filter((t) => t.getBoundingClientRect().right > p.right - 0.5).length, tables: document.querySelectorAll('#paper table').length, tools: [...document.querySelectorAll('.top, nav, .noprint')].filter((e) => e.offsetParent).length }; });
    assert.ok(r.tables > 0); assert.deepEqual([r.over, r.tools], [0, 0], `報告書${i + 1}`); assert.ok((await printedBytes(page)) > 10000); await page.setViewportSize({ width: 1440, height: 900 });
  }
}));

test('損益分岐: 対象期間を空欄にすると、回収できる側の色と金額を出さず、入力の不足を示す', () => withPage(async ({ page, go }) => {
  const put = async (id, v) => { const e = page.locator(`[data-path="metrics.breakeven.${id}"]`); await e.fill(v); await e.press('Tab'); await page.waitForTimeout(60); };
  await go('metrics'); await page.evaluate(() => document.querySelectorAll('details').forEach((d) => { d.open = true; }));
  await put('volume', '180'); await put('months', '6'); await put('reviewPerMonth', '15'); const c = page.locator('main section.card').filter({ has: page.getByRole('heading', { name: '損益分岐' }) }).first();
  assert.match(await c.innerText(), /審査できるのは 90件まで/); await put('months', ''); const t = await c.innerText(); assert.match(t, /差額は計算できない/); assert.doesNotMatch(t, /[＋+−-][\d,]+円/); assert.equal(await c.locator('.ok').count(), 0);
  assert.match(await main(page).innerText(), /未入力: 対象期間（月）/);
}));

test('保存の失敗: 利用者の取消しと環境の失敗を分けて示し、失敗した文字の内容は画面から写せる', () => withPage(async ({ page, go }) => {
  await page.evaluate(() => { window.claude = { use: async () => ({ save: async () => { throw Object.assign(new Error('x'), { code: window.saveError }); } }) }; });
  const press = async (code, name) => { await page.evaluate((c) => { window.saveError = c; document.querySelector('.toast')?.replaceChildren(); }, code); await page.getByRole('button', { name, exact: true }).click(); };
  await go('report'); await press('declined', 'Markdown'); await page.locator('.toast', { hasText: '保存を取り消した' }).waitFor(); assert.equal(await page.locator('#dialog').isVisible(), false);
  await press('rate_limited', 'Word'); await page.locator('.toast', { hasText: '保存できなかった' }).waitFor();
  await press('rate_limited', 'Markdown'); await page.locator('#dialog textarea').waitFor(); assert.match(await page.locator('#dialog textarea').inputValue(), /^# PMO診断報告書/);
}));

test('docs/CHECK.md の手順: 見本の試験結果と要求を取り込むと、書いてあるとおりに表示が変わる', () => withPage(async ({ page, go }) => {
  const dir = fileURLToPath(new URL('../docs/sample/', import.meta.url)); const box = main(page); const text = () => box.innerText(); const line = async () => (await text()).replace(/\s+/g, ' ');
  await go('audit'); assert.match(await line(), /必須試験の充足率 9\/13件 69\.2%/);
  await go('import'); await page.locator('#files').setInputFiles(join(dir, 'results.csv')); await box.getByText('結果を読み取れない 1件は「不明」とし').waitFor(); assert.match(await text(), /不明（たぶん合格）/); assert.match(await text(), /独立した検証環境/); assert.doesNotMatch(await text(), /independent/);
  await page.getByRole('button', { name: '試験結果に取り込む' }).click(); await page.locator('main h1', { hasText: 'AIテスト監査' }).waitFor(); assert.match(await line(), /必須試験の充足率 12\/13件 92\.3%/);
  await go('release'); assert.match(await line(), /出荷保留の勧告/); await page.getByRole('button', { name: '元に戻す' }).first().click(); await go('audit'); assert.match(await line(), /必須試験の充足率 9\/13件 69\.2%/);
  await go('import'); await page.locator('#files').setInputFiles(join(dir, 'requirements.csv')); await page.getByRole('button', { name: '要求に取り込む' }).click(); await page.locator('main h1', { hasText: '要求仕様レビュー' }).waitFor();
  assert.match(await line(), /REQ-21 .{0,3}重要かどうか未記入 検索結果を適切に速く表示する.*承認者 空欄/); assert.match(await line(), /性能の要求に測定する条件が足りない/);
}));
