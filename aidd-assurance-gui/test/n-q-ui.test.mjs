// PDFの表の境目・はみ出し、「解決」の読み方、TestRail の対象版を、取込みの画面で確かめる。
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { open, closeBrowser } from './browser.mjs';
import { pdf, say, grid } from './fixtures/n-q/pdf.mjs';

after(closeBrowser);
const KEY = 'aiddAssurance:state';
const { base } = JSON.parse(readFileSync(new URL('../data/golden-add.json', import.meta.url)));
const fixture = (path) => readFileSync(new URL(`fixtures/${path}`, import.meta.url));
const withApp = async (fn, size) => {
  const app = await open(size); const { page } = app; page.setDefaultTimeout(8000);
  const project = { ...structuredClone(base), requiredTests: [], testResults: [], defects: [], issues: [] };
  await page.evaluate(([k, p]) => localStorage.setItem(k, JSON.stringify({ v: 1, projects: [p], current: p.project.id, cases: [] })), [KEY, project]);
  await page.reload(); await page.waitForSelector('main h1');
  const mine = () => page.evaluate((k) => JSON.parse(localStorage.getItem(k)).projects[0], KEY);
  const put = async (name, body) => { await app.go('import'); await page.locator('#files').setInputFiles({ name, mimeType: 'application/octet-stream', buffer: Buffer.from(body) }); const c = page.locator('main section.card').filter({ has: page.getByRole('heading', { name, exact: true }) }); await c.waitFor(); return c; };
  const take = async (c, label, list, n) => { await app.go('import'); await c.getByRole('button', { name: `${label}に取り込む` }).first().click(); await page.waitForFunction(([k, l, m]) => JSON.parse(localStorage.getItem(k)).projects[0][l].length === m, [KEY, list, n]); return (await mine())[list]; };
  const fits = () => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);
  try { await fn({ ...app, project, mine, put, take, fits }); assert.deepEqual(app.errors, []); assert.deepEqual(app.network, [], '外部と通信しない'); } finally { await app.close(); }
};
const HEAD = ['Bug ID', 'Title', 'Severity'];
const list = (from, to) => Array.from({ length: to - from + 1 }, (_, k) => [`BUG-${from + k}`, `Title ${from + k}`, 'High']);

test('N11: 画面で「不具合」と「課題」の2シートのPDFを取り込むと、不具合40件と課題4件に分かれて入る', () => withApp(async ({ put, take }) => {
  const c = await put('two.pdf', fixture('n-q/two-sheets.pdf')); assert.equal(await c.getByRole('alert').count(), 0);
  const defects = await take(c, '不具合', 'defects', 40); assert.ok(defects.every((x) => /^BUG-/.test(x.id)));
  assert.deepEqual((await take(c, '課題', 'issues', 4)).map((x) => x.id), ['KD-01', 'KD-02', 'KD-03', 'KD-04']);
}));
for (const width of [1440, 360])
  test(`N11: 画面で、ページの境で分けた表とはみ出した文字のある行が取り込む前に分かり、同じ取込み先を選ぶと続きも入る（幅${width}px）`, () => withApp(async ({ page, put, take, fits }) => {
    const c = await put('cut.pdf', pdf([grid([HEAD, ...list(1, 32), ['BUG-33', ['lost in reload is High now', 165], '']]), say('Another page of defects.', 50, 760) + grid(list(34, 40), { top: 700 })]));
    await c.getByRole('alert').filter({ hasText: '列からはみ出した文字がある 1行: 34行目「BUG-33」' }).waitFor();
    await c.getByRole('alert').filter({ hasText: '前の表とページの境で分けた。続きなら、前の表と同じ取込み先を選ぶ。' }).waitFor();
    assert.equal(await c.locator('#map-0-1-target').inputValue(), '', '続きの表の取込み先は決めつけない');
    assert.ok(await fits());
    assert.equal((await take(c, '不具合', 'defects', 33)).length, 33);
    await page.locator('#map-0-1-target').selectOption({ label: '不具合' });
    await c.locator('.sheet').nth(1).getByRole('button', { name: '不具合に取り込む' }).click();
    await page.waitForFunction((k) => JSON.parse(localStorage.getItem(k)).projects[0].defects.length === 40, KEY);
  }, { width, height: 900 }));
test('N16: 画面で Redmine の「解決」を未完了と示して取り込み、Jira の Resolved は完了のまま取り込む', () => withApp(async ({ page, put, take }) => {
  const c = await put('redmine.csv', fixture('n-e/products/redmine-ja-all.csv'));
  await c.getByText(/「終了（Closed）」と「却下（Rejected）」だけなので、次の 1件は未完了として取り込む: \d+行目「解決」/).waitFor();
  assert.deepEqual((await take(c, '不具合', 'defects', 4)).map((x) => `${x.id} ${x.severity} ${x.status}`), ['4 Critical open', '3 Low closed', '2 Critical closed', '1 Medium open']);
  await page.getByRole('button', { name: '閉じる' }).click();
  const j = await put('jira.csv', 'Summary,Issue key,Issue Type,Status,Priority\na,A-1,Bug,Resolved,Highest\n');
  assert.equal(await j.getByText('「解決').count(), 0); assert.equal((await take(j, '不具合', 'defects', 5)).at(-1).status, 'closed');
}));
for (const [choice, status] of [['', 'open'], ['完了', 'closed']])
  test(`N16: 画面で、製品が分からない表の「解決」は未完了として示し、${choice ? '「完了」を選ぶと完了' : '選ばなければ未完了'}で取り込む`, () => withApp(async ({ page, put, mine, fits }) => {
    const c = await put('form.csv', '不具合ID,件名,重大度,状態\nB1,a,Critical,解決\nB2,b,Low,未対応\n');
    await c.getByRole('alert').filter({ hasText: 'どちらの書き出しか分からないため、1件を未完了として取り込む: 2行目「解決」' }).waitFor(); assert.ok(await fits());
    if (choice) { await c.getByLabel('「解決」の読み方').selectOption({ label: choice }); await c.getByRole('alert').filter({ hasText: '1件を完了として取り込む' }).waitFor(); }
    await c.getByRole('button', { name: '不具合に取り込む' }).click(); await page.waitForFunction((k) => JSON.parse(localStorage.getItem(k)).projects[0].defects.length === 2, KEY);
    assert.deepEqual((await mine()).defects.map((x) => x.status), [status, 'open']);
  }, { width: 360, height: 800 }));
test('N16: 画面で TestRail のランの書出しは、版が書かれていれば候補として入れ、なければ空欄のまま人の入力を待つ', () => withApp(async ({ page, project, put, take, mine }) => {
  // 実際の書出し。版・マイルストーン・ラン名のどこにも版がない
  const c = await put('run.csv', fixture('n-e/products/testrail-run.csv')); const version = page.locator('#imp-0-version');
  assert.equal(await version.inputValue(), ''); await c.getByRole('button', { name: '試験結果に取り込む' }).click();
  await page.locator('.toast').filter({ hasText: 'この結果を出した対象版を入力する。' }).waitFor(); assert.deepEqual((await mine()).testResults, []);
  assert.notEqual(project.project.candidateVersion, ''); await page.getByRole('button', { name: '閉じる' }).click();
  const d = await put('run2.csv', 'ID,Title,Case ID,Run ID,Status,Tested On,Version,Run Configuration,Run\nT1,a,C1,R1,Passed,,,Chrome,Regression v9.1.0\nT2,b,C2,R1,Failed,,,Chrome,Regression v9.1.0\n');
  assert.equal(await version.inputValue(), 'v9.1.0'); await d.getByText('対象版の候補 v9.1.0 は、書出しの Run「Regression v9.1.0」 から入れた。').waitFor();
  await d.getByRole('alert').filter({ hasText: `いまの案件の対象版 ${project.project.candidateVersion} と違う` }).waitFor();
  assert.deepEqual((await take(d, '試験結果', 'testResults', 2)).map((x) => [x.testId, x.status, x.version]), [['C1', 'pass', 'v9.1.0'], ['C2', 'fail', 'v9.1.0']]);
  // 候補を消せば、空欄に戻って止まる
  await version.fill(''); await d.getByRole('button', { name: '試験結果に取り込む' }).click(); await page.locator('.toast').filter({ hasText: '対象版を入力する' }).waitFor();
}));
