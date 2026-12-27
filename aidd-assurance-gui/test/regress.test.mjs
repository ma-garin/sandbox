// 独立検証で見つかった不具合の再発を防ぐ試験。手順と期待値は検証担当の報告に合わせる。
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { open, closeBrowser } from './browser.mjs';

after(closeBrowser);
const KEY = 'aiddAssurance:state';
const saved = (page) => page.evaluate((k) => JSON.parse(localStorage.getItem(k)), KEY);
const file = (name, text) => ({ name, mimeType: 'application/octet-stream', buffer: Buffer.from(text) });
const small = (extra) => JSON.stringify({ schema: 'aidd-assurance/1', project: { id: 'PJ-X', name: '検査用' }, ...extra });
const main = (page) => page.locator('main').innerText();

test('形式の違う案件データを取り込まず、理由を示す', async () => {
  const s = await open({ hash: '#import' });
  const bad = [{ metrics: { queue: [null] } }, { metrics: { queue: 'abc' } }, { release: { residualRisks: [null] } }, { aiBrief: { headline: 'a', decisions: 'x' } }, { vendors: [{ id: 'V', contract: { tools: 'a' } }] }, { requiredTests: [{ title: 'IDなし' }] }, { mutation: { planned: '多い' } }];
  await s.page.setInputFiles('#files', bad.map((b, i) => file(`bad${i}.json`, small(b))));
  await s.page.waitForFunction((n) => document.querySelectorAll('main [role="alert"]').length === n, bad.length);
  assert.equal(await s.page.getByText('案件データは変更していない。').count(), bad.length);
  assert.equal(await s.page.getByRole('button', { name: '案件として追加' }).count(), 0);
  assert.deepEqual(s.errors, []); await s.close();
});

test('保存データの一部が壊れていても、残りの案件を開き、元のデータを書き出せる', async () => {
  const s = await open(); await s.page.getByRole('link', { name: 'PMOエージェント' }).click();
  await s.page.evaluate(() => { window.location.hash = 'data'; }); await s.page.locator('[data-path="project.client"]').fill('変更した顧客'); await s.page.keyboard.press('Tab');
  await s.page.evaluate((k) => { const x = JSON.parse(localStorage.getItem(k)); x.projects[1].metrics.queue = [null]; localStorage.setItem(k, JSON.stringify(x)); }, KEY);
  await s.page.reload(); await s.page.waitForSelector('main h1');
  assert.equal(await s.page.locator('#project option').count(), 2);
  assert.equal(await s.page.locator('[data-path="project.client"]').inputValue(), '変更した顧客');
  const [d] = await Promise.all([s.page.waitForEvent('download'), s.page.getByRole('button', { name: '保存する' }).click()]);
  assert.equal(JSON.parse(readFileSync(await d.path(), 'utf8')).projects.length, 3);
  assert.deepEqual(s.errors, []); await s.close();
});

test('入力直後に普通の速さでボタンを押しても、入力とボタンの両方が効く', async () => {
  const s = await open({ hash: '#data' }); const before = (await saved(s.page) ?? { projects: [0, 0, 0] }).projects.length;
  await s.page.locator('[data-path="project.client"]').fill('押下試験');
  await s.page.getByRole('button', { name: '複製' }).click({ delay: 120 });
  await s.page.waitForFunction(([k, n]) => JSON.parse(localStorage.getItem(k)).projects.length === n + 1, [KEY, before]);
  assert.equal((await saved(s.page)).projects.filter((p) => p.project.client === '押下試験').length, 2);
  await s.close();
});

test('入力不足の警告が出ても、記入済みの内容を残す。記録した後は空に戻す', async () => {
  const s = await open({ hash: '#release' });
  await s.page.locator('#dec-result').selectOption('保留'); await s.page.locator('#dec-by').fill('元請PM');
  await s.page.getByRole('button', { name: '決裁を記録' }).click();
  await s.page.getByText('理由を入力する。').waitFor();
  assert.equal(await s.page.locator('#dec-result').inputValue(), '保留'); assert.equal(await s.page.locator('#dec-by').inputValue(), '元請PM');
  await s.page.locator('#dec-reason').fill('必須試験の不足'); await s.page.getByRole('button', { name: '決裁を記録' }).click();
  await s.page.getByText('決裁を記録した。').waitFor();
  assert.equal(await s.page.locator('#dec-by').inputValue(), ''); assert.equal((await saved(s.page)).projects[0].release.decision.by, '元請PM');
  await s.close();
});

test('二つのタブで編集しても、両方の変更が残る', async () => {
  const s = await open({ hash: '#data' }); const b = await s.context.newPage(); await b.goto(s.page.url()); await b.waitForSelector('main h1');
  await s.page.locator('[data-path="project.client"]').fill('タブAの顧客'); await s.page.keyboard.press('Tab');
  await b.waitForFunction(() => document.querySelector('[data-path="project.client"]')?.value === 'タブAの顧客');
  await b.locator('[data-path="project.phase"]').fill('タブBの工程'); await b.keyboard.press('Tab');
  await s.page.waitForFunction(() => document.querySelector('[data-path="project.phase"]')?.value === 'タブBの工程');
  const p = (await saved(s.page)).projects[0].project; assert.equal(p.client, 'タブAの顧客'); assert.equal(p.phase, 'タブBの工程');
  await s.close();
});

test('対象版を変えると、前の版の決裁を現在の決裁として扱わない', async () => {
  const s = await open(); await s.page.locator('#project').selectOption({ label: '図書館予約システム 認可改修（再提出）' }); await s.go('release');
  await s.page.locator('#dec-result').selectOption('出荷可'); await s.page.locator('#dec-by').fill('元請PM'); await s.page.locator('#dec-reason').fill('条件がそろった'); await s.page.getByRole('button', { name: '決裁を記録' }).click();
  await s.go('report'); await s.page.getByRole('button', { name: '顧客向け監査報告書' }).click(); assert.match(await main(s.page), /人の決裁\s+出荷可/);
  await s.go('data'); await s.page.locator('[data-path="project.candidateVersion"]').fill('APP-18'); await s.page.keyboard.press('Tab');
  await s.go('report'); const t = await main(s.page); assert.match(t, /人の決裁\s+未決裁/); assert.match(t, /対象版 APP-17 に対する「出荷可」/);
  await s.close();
});

test('出荷可の勧告に保留の決裁をすると、相違を示す', async () => {
  const s = await open(); await s.page.locator('#project').selectOption({ label: '図書館予約システム 認可改修（再提出）' }); await s.go('release');
  await s.page.locator('#dec-result').selectOption('保留'); await s.page.locator('#dec-by').fill('元請PM'); await s.page.locator('#dec-reason').fill('利用部門の都合'); await s.page.getByRole('button', { name: '決裁を記録' }).click();
  await s.page.getByText('勧告と異なる決裁').waitFor(); await s.close();
});

test('時間単価が空欄なら、費用の差を不明と示す', async () => {
  const s = await open({ hash: '#data' }); await s.page.evaluate(() => document.querySelectorAll('details').forEach((d) => { d.open = true; }));
  await s.page.locator('[data-path="metrics.cost.after.rate"]').fill(''); await s.page.keyboard.press('Tab'); await s.go('metrics');
  const t = await main(s.page); assert.match(t, /費用の差は不明。未入力: AI利用の時間単価/); assert.doesNotMatch(t, /NaN|null|undefined/);
  assert.deepEqual(s.errors, []); await s.close();
});

test('選択中の回答が画面に示される', async () => {
  const s = await open({ hash: '#diag' }); const g = s.page.locator('main').getByRole('button', { name: 'いいえ', exact: true }).first();
  await g.click(); await s.page.waitForFunction(() => [...document.querySelectorAll('main button')].find((b) => b.textContent.trim() === 'いいえ').getAttribute('aria-pressed') === 'true');
  assert.equal(await s.page.locator('main').getByRole('button', { name: 'はい', exact: true }).first().getAttribute('aria-pressed'), 'false'); await s.close();
});
