// 11回目の確認で見つかった誤りの再発防止（画面）。表と期待は、審査の担当が書いた再現手順から取った。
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
test('課題管理ツールの書き出しにある重大な不具合は「不具合」に取り込み、出荷可の勧告を残さない', () =>
  withState(make(), async (app) => {
    await importCsv(app, '課題キー,要約,優先度,ステータス,担当者\nPRJ-1,二重に請求される,Highest,進行中,dev-01\n', '不具合に取り込む');
    const d = (await app.mine()).defects.at(-1);
    assert.deepEqual([d.id, d.title, d.severity, d.status], ['PRJ-1', '二重に請求される', 'Critical', 'open']);
    assert.equal(await rec(app), NG);
  }));
test('手がかりが食い違う表は取込み先を決めずに候補を示し、選ぶと取り込める', () =>
  withState(make(), async (app) => {
    const { page, go, main } = app;
    await go('import');
    const csv = '変更ID,試験ID,結果,対象版,条件,実施日,審査者\nC1,T1,不合格,V2,C,2026-04-19,TL-1\n';
    await page.locator('input#files').setInputFiles({ name: 'a.csv', mimeType: 'text/csv', buffer: Buffer.from(csv) });
    const note = main.locator('[role=alert]', { hasText: '見出しから取込み先を1つに決められない' });
    await note.waitFor();
    assert.match(await note.innerText(), /試験結果/);
    assert.match(await note.innerText(), /変更/);
    assert.equal(await main.getByRole('button', { name: /に取り込む$/ }).count(), 0);
    await page.locator('#map-0-0-target').selectOption('testResults');
    await note.waitFor({ state: 'detached' });
    await page.getByRole('button', { name: '試験結果に取り込む' }).click();
    await page.waitForTimeout(150);
    const p = await app.mine();
    assert.deepEqual([p.testResults.at(-1).status, p.changes], ['fail', base.changes]);
    assert.equal(await rec(app), NG);
  }));
for (const mode of ['add', 'replace'])
  test(`同じ番号で内容の違う行が案件に2件あるときは、取り込まずに知らせる（${mode}）`, () =>
    withState(
      make((p) => {
        p.changes.push({ ...p.changes[0], author: 'TL-1' });
      }),
      async (app) => {
        const { page, go, main } = app;
        assert.equal(await rec(app), NG);
        const before = (await app.mine()).changes;
        await go('import');
        const csv = '変更ID,件名,作成者,審査者,審査した版\nC1,照会の認可,dev-01,TL-1,V2\nC9,別の変更,dev-01,TL-1,V2\n';
        await page.locator('input#files').setInputFiles({ name: 'a.csv', mimeType: 'text/csv', buffer: Buffer.from(csv) });
        const note = main.locator('[role=alert]', { hasText: '同じ番号で内容の違う行が、案件に2件以上ある' });
        await note.waitFor();
        assert.match(await note.innerText(), /2行目　C1/);
        await page.locator('[id^=imp-0-mode], [data-imp="0"][data-k="mode"]').first().selectOption(mode);
        await page.getByRole('button', { name: '変更に取り込む' }).click();
        await page.waitForTimeout(150);
        const after = (await app.mine()).changes;
        assert.deepEqual([after.filter((x) => x.id === 'C1'), after.some((x) => x.id === 'C9')], [before.filter((x) => x.id === 'C1'), true]);
        assert.equal(await rec(app), NG);
      },
    ));
test('別の端末の案件で番号が同じだけの事例を、登録済みと示さない', () =>
  withState(
    make((p) => {
      p.risks = [...(p.risks || []), { id: 'RK-90', title: '端末Aの事例', measure: '対策A', caseId: 'KB-U01', trigger: '兆候', state: '未着手' }];
    }),
    async (app) => {
      await app.go('knowledge');
      const button = (title) => app.main.locator('article article, article', { hasText: title }).getByRole('button', { name: /^リスク/ }).last();
      assert.equal(await button('端末Bの別事例').innerText(), 'リスクに加える');
      await button('端末Bの別事例').click();
      await app.page.waitForTimeout(150);
      const added = (await app.mine()).risks.filter((x) => x.caseId === 'KB-U01').map((x) => x.title);
      assert.deepEqual(added, ['端末Aの事例', '端末Bの別事例']);
      assert.equal(await button('端末Bの別事例').innerText(), 'リスクに登録済み');
    },
    { cases: [{ id: 'KB-U01', title: '端末Bの別事例', cause: '原因B', measure: '対策B', section: 'テスト', tags: ['B'] }] },
  ));
test('取り込まない列を示し、別の一覧の中心になる列が残らないときは取込み前に知らせる', () =>
  withState(make(), async (app) => {
    const { page, go, main } = app;
    await go('import');
    const csv = '不具合ID,件名,重大度,状態,備考\nB9,二重に請求される,Critical,未解決,至急\n';
    await page.locator('input#files').setInputFiles({ name: 'a.csv', mimeType: 'text/csv', buffer: Buffer.from(csv) });
    await main.getByText('取り込まない列: 備考').waitFor();
    assert.equal(await main.locator('[role=alert]', { hasText: '違う一覧なら' }).count(), 0);
    await page.locator('#map-0-0-target').selectOption('issues');
    const note = main.locator('[role=alert]', { hasText: '「重大度」は「不具合」の列で、「課題」には残らない' });
    await note.waitFor();
    assert.match(await main.innerText(), /取り込まない列: .*重大度.*備考/);
    await page.locator('#map-0-0-target').selectOption('defects');
    await note.waitFor({ state: 'detached' });
  }));
