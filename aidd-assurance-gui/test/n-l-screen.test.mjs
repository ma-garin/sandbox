// 旧形式（.xls・.doc）と PDF の取込み（画面）。配布物を file:// で開いた Chromium で、選ぶ所から案件に入る所まで確かめる。
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { open, closeBrowser } from './browser.mjs';

after(closeBrowser);
const KEY = 'aiddAssurance:state';
const { base } = JSON.parse(readFileSync(new URL('../data/golden-add.json', import.meta.url)));
const fixture = (name) => fileURLToPath(new URL(`fixtures/n-l/${name}`, import.meta.url));
const withPage = async (fn, size) => {
  const app = await open(size); const { page } = app; page.setDefaultTimeout(8000);
  const project = { ...structuredClone(base), requirements: [], requiredTests: [], testResults: [], defects: [], risks: [] };
  await page.evaluate(([k, p]) => localStorage.setItem(k, JSON.stringify({ v: 1, projects: [p], current: p.project.id, cases: [] })), [KEY, project]);
  await page.reload(); await page.waitForSelector('main h1'); await app.go('import');
  const mine = () => page.evaluate((k) => JSON.parse(localStorage.getItem(k)).projects[0], KEY);
  const card = (name) => page.locator('main section.card').filter({ has: page.getByRole('heading', { name, exact: true }) });
  try { await fn({ ...app, mine, card, pick: (files) => page.locator('#files').setInputFiles(files) }); assert.deepEqual(app.errors, []); assert.deepEqual(app.network, [], '外部と通信しない'); } finally { await app.close(); }
};
const take = async (page, card, label, list, mine) => { await card.getByRole('button', { name: `${label}に取り込む` }).first().click(); await page.waitForFunction(([k, l]) => JSON.parse(localStorage.getItem(k)).projects[0][l].length > 0, [KEY, list]); return (await mine())[list]; };

test('N11: 画面で .xls・.doc・.pdf を選べて、案内に PDF がある', () => withPage(async ({ page }) => {
  const accept = (await page.locator('#files').getAttribute('accept')).split(','); for (const x of ['.xls', '.doc', '.pdf', '.xlsx', '.docx']) assert.ok(accept.includes(x), x);
  assert.match(await page.locator('#drop').innerText(), /PDF/);
}));
for (const name of ['book.xls', 'book.pdf'])
  test(`N11: 画面で ${name} の必須試験・試験結果・リスクを取り込むと、.xlsx と同じ内容が案件に入る`, async () => {
    const got = {};
    for (const file of ['book.xlsx', name]) await withPage(async ({ page, card, pick, mine }) => {
      await pick(fixture(file)); const c = card(file); await c.waitFor(); const out = [];
      for (const [label, list] of [['必須試験の一覧', 'requiredTests'], ['試験結果', 'testResults'], ['リスク', 'risks']]) { await page.evaluate(() => { window.location.hash = 'import'; }); out.push(await take(page, c, label, list, mine)); }
      got[file] = out;
    });
    assert.deepEqual(got[name], got['book.xlsx']); assert.deepEqual(got[name][1].map((r) => [r.testId, r.status, r.at]), [['T01', 'pass', '2026-04-06'], ['T02', 'fail', '2026-04-07']]);
  });
for (const name of ['document.doc', 'document.pdf'])
  test(`N11: 画面で ${name} の不具合の表と要求の文を取り込むと、.docx と同じ内容が案件に入る`, async () => {
    const got = {};
    for (const file of ['document.docx', name]) await withPage(async ({ page, card, pick, mine }) => {
      await pick(fixture(file)); const c = card(file); await c.waitFor(); const defects = await take(page, c, '不具合', 'defects', mine);
      await page.evaluate(() => { window.location.hash = 'import'; }); await c.getByRole('button', { name: '選んだ文を要求に追加' }).click(); await page.waitForFunction((k) => JSON.parse(localStorage.getItem(k)).projects[0].requirements.length > 0, KEY);
      got[file] = { defects, requirements: (await mine()).requirements.map(({ source, ...r }) => r) };
    });
    assert.deepEqual(got[name], got['document.docx']); assert.equal(got[name].defects.length, 3); assert.equal(got[name].requirements.length, 3);
  });
test('N11: Chromium が作った PDF（LibreOffice 以外）の段落と、罫線のある表・ない表を読む', () => withPage(async ({ page, context, card, pick, mine }) => {
  const other = await context.newPage(); const tr = (r) => `<tr>${r.map((x) => `<td>${x}</td>`).join('')}</tr>`;
  await other.setContent(`<h1>要求の一覧</h1><p>利用者は貸出中の資料を一覧で確認することができる。延滞がある利用者の新規予約は受け付けないこと。督促の通知を送った日から解消した日までの間は、窓口と画面のどちらからの予約も同じ理由を示して断る。</p><table style="border-collapse:collapse" border="1" cellpadding="4">${[['不具合ID', '件名', '重大度'], ['BUG-1', '返却日が表示されない', 'High']].map(tr).join('')}</table><p>間の文。</p><table cellpadding="8">${[['リスク', '発生確率', '対策費'], ['接続先の停止', '30%', '8'], ['鍵の漏えい', '5%', '12']].map(tr).join('')}</table>`);
  const buffer = await other.pdf({ format: 'A4' }); await other.close(); await pick([{ name: 'chrome.pdf', mimeType: 'application/pdf', buffer }]); const c = card('chrome.pdf'); await c.waitFor();
  assert.deepEqual((await take(page, c, '不具合', 'defects', mine)).map((x) => [x.id, x.title, x.severity]), [['BUG-1', '返却日が表示されない', 'High']]);
  await page.evaluate(() => { window.location.hash = 'import'; }); assert.deepEqual((await take(page, c, 'リスク', 'risks', mine)).map((x) => [x.title, x.probability]), [['接続先の停止', 30], ['鍵の漏えい', 5]]);
  assert.match(await c.innerText(), /利用者は貸出中の資料を一覧で確認することができる。延滞がある利用者の新規予約は受け付けないこと。督促の通知を送った日から解消した日までの間は、窓口と画面のどちらからの予約も同じ理由を示して断る。/);
}));
test('N11: 画面で読めない旧形式とPDFを選ぶと理由が出て、案件は変わらず、幅360でもはみ出さない', () => withPage(async ({ page, card, pick, mine }) => {
  const before = await mine(); const cut = (n) => readFileSync(fixture(n)).subarray(0, 3000);
  const bad = [['切れた.xls', cut('book.xls'), /壊れている/], ['切れた.doc', cut('document.doc'), /壊れている/], ['暗号.pdf', Buffer.from('%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj 2 0 obj<</Type/Pages/Kids[]>>endobj trailer<</Root 1 0 R/Encrypt<</Filter/Standard>>>>'), /暗号化されている/], ['画像.pdf', Buffer.from('%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj 2 0 obj<</Type/Pages/Kids[3 0 R]>>endobj 3 0 obj<</Type/Page/Contents 4 0 R/Resources<</XObject<</I 5 0 R>>>>>>endobj 4 0 obj<</Length 5>>stream\n/I Do\nendstream endobj 5 0 obj<</Subtype/Image/Length 1/Filter/DCTDecode>>stream\nx\nendstream endobj'), /文字がない.*画像だけ/]];
  await pick(bad.map(([name, buffer]) => ({ name, mimeType: 'application/octet-stream', buffer })));
  for (const [name, , why] of bad) { const a = card(name).getByRole('alert'); await a.waitFor(); assert.match(await a.innerText(), why, name); }
  assert.deepEqual(await mine(), before); assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
}, { width: 360, height: 800 }));
