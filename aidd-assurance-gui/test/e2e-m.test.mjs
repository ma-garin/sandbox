// 10回目の確認で見つかった誤りの再発防止（画面）。手順と期待は、審査の担当が書いた再現手順から取った。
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
const NG = '出荷保留の勧告';
const OK = '出荷可の勧告';
test('「No」の列が左にある変更の一覧は「変更」に取り込み、作成者が審査した変更で保留になる', () =>
  withState(make(), async (app) => {
    assert.equal(await rec(app), OK);
    await importCsv(app, 'No,変更ID,件名,要求ID,作成者,審査者,審査した版\n1,C2,自己審査の変更,R1,dev-01,dev-01,V2\n', '変更に取り込む');
    const p = await app.mine();
    assert.deepEqual([p.changes.at(-1).id, p.changes.at(-1).reviewer, p.designs], ['C2', 'dev-01', base.designs]);
    assert.equal(await rec(app), NG);
  }));
test('再委託先が空欄の表を取り込んでも、登録済みの再委託先を残すと知らせ、出荷可に変わらない', () =>
  withState(
    make((p) => {
      p.vendors.push({ id: 'V1', name: 'B社', contract: { aiAllowed: true, tools: ['ToolA'], subcontract: '要承認', approvedSubs: ['C社'] }, declared: { aiUsed: true, tools: ['ToolA'] }, subs: ['C社', 'D社'], deliverables: [] });
    }),
    async (app) => {
      assert.equal(await rec(app), NG);
      await importCsv(app, '番号,会社,AI利用可,再委託先\nV1,B社,可,\n', '協力会社に取り込む', async () => {
        await app.main.getByText('2行目　再委託先: 空欄（登録済みの「C社、D社」を残す。').waitFor();
      });
      assert.deepEqual((await app.mine()).vendors[0].subs, ['C社', 'D社']);
      assert.equal(await rec(app), NG);
    },
  ));
test('空欄の列が登録済みの値を消すときは、取込み前に行・列・消える値を示す', () =>
  withState(make(), async (app) => {
    await importCsv(app, '不具合ID,件名,重大度,状態\nB1,表示のずれ,,対応中\n', '不具合に取り込む', async () => {
      await app.main.getByText('空欄の列が登録済みの値を消す 1か所。').waitFor();
      await app.main.getByText('2行目　重大度: Low').waitFor();
    });
    assert.equal((await app.mine()).defects.find((x) => x.id === 'B1').severity, '');
  }));
