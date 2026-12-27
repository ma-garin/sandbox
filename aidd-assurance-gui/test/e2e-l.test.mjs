// 修正の再確認で見つかった誤りの再発防止（画面）。手順と期待は、審査の担当が書いた再現手順から取った。
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { open, closeBrowser } from './browser.mjs';

after(closeBrowser);
const { base } = JSON.parse(readFileSync(new URL('../data/golden-add.json', import.meta.url)));
const KEY = 'aiddAssurance:state';
const make = (fn) => {
  const p = structuredClone(base);
  p.project = { ...p.project, id: 'PB', name: '案件A' };
  return fn ? fn(p) || p : p;
};
const withState = async (project, fn, more = {}) => {
  const app = await open();
  const { page } = app;
  page.setDefaultTimeout(6000);
  const saved = () => page.evaluate((k) => JSON.parse(localStorage.getItem(k)), KEY);
  const mine = async () => (await saved()).projects[0];
  // 別のタブで保存した内容に置き換える
  const other = async (change) => {
    const s = await saved();
    change(s.projects[0]);
    const tab = await app.context.newPage();
    await tab.goto(page.url());
    await tab.evaluate(([k, v]) => localStorage.setItem(k, v), [KEY, JSON.stringify(s)]);
    await tab.close();
    await page.waitForTimeout(150);
  };
  try {
    await page.evaluate(([k, p, m]) => localStorage.setItem(k, JSON.stringify({ v: 1, projects: [p], current: p.project.id, cases: [], ...m })), [KEY, project, more]);
    await page.reload();
    await page.waitForSelector('main h1');
    const card = (t) => page.locator('main article', { hasText: t });
    await fn({ ...app, saved, mine, other, card, main: page.locator('main'), toast: page.locator('.toast') });
    assert.deepEqual(app.errors, [], '画面の例外がない');
  } finally {
    await app.close();
  }
};
const rec = async ({ go, main }) => {
  await go('release');
  return (await main.innerText()).match(/出荷保留の勧告（確認待ち）|出荷保留の勧告|出荷可の勧告/)[0];
};
const importCsv = async ({ page, go }, text, button, pre) => {
  await go('import');
  await page.locator('input#files').setInputFiles({ name: 'a.csv', mimeType: 'text/csv', buffer: Buffer.from(text) });
  await pre?.(page);
  await page.getByRole('button', { name: button }).click();
  await page.waitForTimeout(150);
};
test('「○」の列の空欄は登録済みの「はい」を残すと取込み前に知らせ、出荷可に変わらない', () =>
  withState(
    make((p) => { p.changes[0].controlChange = true; }),
    async (app) => {
      assert.equal(await rec(app), '出荷保留の勧告');
      await importCsv(app, '変更ID,件名,要求ID,作成者,審査者,審査した版,制御の変更\nC1,照会の認可,"R1,R2",dev-01,TL-1,V2,\n', '変更に取り込む', async () => {
        await app.main.getByText('空欄（登録済みの「はい」を残す。').first().waitFor();
      });
      assert.equal((await app.mine()).changes[0].controlChange, true);
      assert.equal(await rec(app), '出荷保留の勧告');
    },
  ));
test('変更IDとレビュー担当の列がある不具合の一覧は「不具合」に取り込み、変更は書き換わらない', () =>
  withState(make(), async (app) => {
    await importCsv(app, '不具合ID,件名,重大度,状態,要求ID,変更ID,担当者,レビュー担当\nB9,他人の予約が見える,Critical,未対応,R1,C1,dev-01,TL-1\n', '不具合に取り込む');
    const p = await app.mine();
    assert.deepEqual([p.defects.length, p.changes], [base.defects.length + 1, base.changes]);
    assert.equal(await rec(app), '出荷保留の勧告');
  }));
test('同じ内容の表をもう一度取り込んでも、画面で記入した閉じ方の記録と勧告は変わらない', () =>
  withState(
    make((p) => {
      p.defects.push({ id: 'B3', title: '集計の誤り', severity: 'High', status: 'closed', closedAs: '却下', closeReason: '仕様どおり', closedBy: '業務責任者' });
    }),
    async (app) => {
      assert.equal(await rec(app), '出荷可の勧告');
      await importCsv(app, '不具合ID,件名,重大度,状態\nB3,集計の誤り,High,クローズ\n', '不具合に取り込む');
      const x = (await app.mine()).defects.find((d) => d.id === 'B3');
      assert.deepEqual([x.closedAs, x.closeReason, x.closedBy], ['却下', '仕様どおり', '業務責任者']);
      assert.equal(await rec(app), '出荷可の勧告');
    },
  ));
test('拒否の条件か決められない要求は、理由と承認者を記録すると確認待ちが解ける', () =>
  withState(
    make((p) => {
      p.requirements.push({ id: 'R3', text: '使えない端末がある場合は、予備の端末で受付できる。', version: 'v1', approvedBy: '業務責任者', critical: false });
      p.designs[0].reqIds.push('R3');
      p.changes[0].reqIds.push('R3');
      p.requiredTests.push({ ...base.requiredTests[0], testId: 'T-R3', title: '許可', reqId: 'R3', polarity: 'allow', critical: false, reqVersion: 'v1' });
      p.testResults.push({ ...base.testResults[0], testId: 'T-R3' });
    }),
    async (app) => {
      const { page, go, main } = app;
      assert.equal(await rec(app), '出荷保留の勧告（確認待ち）');
      await go('spec');
      await page.evaluate(() => document.querySelectorAll('details').forEach((d) => { d.open = true; }));
      const reason = page.locator('[data-path="requirements.2.pairReason"]');
      await reason.fill('端末の状態を述べた文で、拒否の条件ではない');
      await reason.press('Tab');
      assert.equal(await rec(app), '出荷可の勧告');
      assert.ok((await main.innerText()).length > 0);
    },
  ));
