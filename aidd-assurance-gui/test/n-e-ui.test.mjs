// 列の対応の記憶と、課題管理ツールの書出しの取込み（画面）。
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { open, closeBrowser } from './browser.mjs';

after(closeBrowser);
const KEY = 'aiddAssurance:state';
const withApp = async (fn, size) => {
  const app = await open({ hash: '#import', ...size });
  app.page.setDefaultTimeout(6000);
  const put = async (name, body, page = app.page) => {
    await page.evaluate(() => { window.location.hash = 'import'; });
    await page.locator('input#files').setInputFiles({ name, mimeType: 'text/plain', buffer: Buffer.from(body) });
    // 読込みは非同期なので、そのファイルの見出しが出るまで待つ
    await page.locator('main h2', { hasText: name }).first().waitFor();
  };
  const mine = () => app.page.evaluate((k) => { const s = JSON.parse(localStorage.getItem(k)); return s.projects.find((p) => p.project.id === s.current); }, KEY);
  try {
    await fn({ ...app, put, mine, main: app.page.locator('main') });
    assert.deepEqual(app.errors, [], '画面の例外がない');
    assert.deepEqual(app.network, [], '外部への通信がない');
  } finally {
    await app.close();
  }
};
// 見出しからは取込み先も列も決まらない表
const odd = (n) => `符号,ことがら,しめきり,受け持ち\nZ-${n},席が足りない,2027/1/1${n},架空\n`;
const choose = async (page, id, label) => page.locator(`#map-0-0-${id}`).selectOption({ label });
const teach = async ({ page, put }) => {
  await put('1.csv', odd(1));
  await choose(page, 'target', '課題');
  for (const [c, l] of [['id', '符号'], ['title', 'ことがら'], ['due', 'しめきり'], ['owner', '受け持ち']]) await choose(page, c, l);
  await page.getByRole('button', { name: '課題に取り込む' }).click();
};

test('N5: 同じ見出しの2回目は選び直しなしで取り込め、別の案件・読込み直しの後でも使え、使ったことが画面に出る', () =>
  withApp(async (app) => {
    const { page, put, mine, main } = app;
    await teach(app);
    assert.match(await page.locator('.toast').innerText(), /列の対応を覚えた/);
    await page.reload();
    await page.evaluate((k) => { const s = JSON.parse(localStorage.getItem(k)); localStorage.setItem(k, JSON.stringify({ ...s, current: s.projects.find((p) => p.project.id !== s.current).project.id })); }, KEY);
    await page.reload();
    await put('2.csv', odd(2));
    assert.match(await main.innerText(), /覚えた列の対応を使用/);
    await page.getByRole('button', { name: '課題に取り込む' }).click();
    assert.deepEqual((await mine()).issues.filter((x) => x.id === 'Z-2').map((x) => [x.title, x.due, x.owner]), [['席が足りない', '2027-01-12', '架空']]);
  }));
test('N5: 覚えた対応を直すと次から新しい対応を使い、忘れさせると元の推定に戻る', () =>
  withApp(async (app) => {
    const { page, put, main } = app;
    await teach(app);
    await put('2.csv', odd(2));
    await choose(page, 'owner', '対応する列なし');
    await page.getByRole('button', { name: '課題に取り込む' }).click();
    assert.match(await page.locator('.toast').innerText(), /列の対応を新しくした/);
    await put('3.csv', odd(3));
    assert.equal(await page.locator('#map-0-0-owner').inputValue(), '');
    assert.equal(await page.locator('#map-0-0-due').inputValue(), '2');
    await page.getByRole('button', { name: 'この対応を忘れる' }).click();
    assert.equal(await page.locator('#map-0-0-target').inputValue(), '');
    assert.doesNotMatch(await main.innerText(), /覚えた列の対応/);
    await page.getByRole('button', { name: '閉じる' }).click();
    await put('4.csv', odd(4));
    assert.equal(await page.locator('#map-0-0-target').inputValue(), '');
  }));
test('N5: 合否の列が2つある表で選んだ列も覚え、推定のままで正しい表は覚えない', () =>
  withApp(async ({ page, put, main }) => {
    const text = '試験ID,1回目 合否,2回目 合否,対象版\nT-01,不合格,合格,V9\n';
    await put('1.csv', text);
    await choose(page, 'status', '2回目 合否');
    await page.getByRole('button', { name: '試験結果に取り込む' }).click();
    await put('2.csv', text);
    assert.equal(await page.locator('#map-0-0-status').inputValue(), '2');
    assert.match(await main.innerText(), /使わない合否の列: 1回目 合否/);
    await page.getByRole('button', { name: '閉じる' }).click();
    await put('3.csv', '課題番号,課題,期限\nK-1,席,2027/1/1\n');
    await page.getByRole('button', { name: '課題に取り込む' }).click();
    assert.equal((await page.evaluate(() => JSON.parse(localStorage.getItem('aiddAssurance:maps')))).maps.length, 1);
  }));
test('N5: 列の対応を書き出し、別の端末で取り込むと、選び直しなしで使える', async () => {
  let file;
  await withApp(async (app) => {
    await teach(app);
    await app.go('import');
    await app.page.locator('#d-maps summary').click();
    const [d] = await Promise.all([app.page.waitForEvent('download'), app.page.getByRole('button', { name: '列の対応を書き出す' }).click()]);
    file = readFileSync(await d.path(), 'utf8');
  });
  await withApp(async ({ page, put, main }) => {
    await put('1.csv', odd(1));
    assert.equal(await page.locator('#map-0-0-target').inputValue(), '');
    await put('列の対応.json', file);
    await page.getByRole('button', { name: '列の対応に加える' }).click();
    assert.equal(await page.locator('#map-0-0-target').inputValue(), 'issues');
    await page.getByRole('button', { name: '閉じる' }).click();
    await put('2.csv', odd(2));
    assert.match(await main.innerText(), /覚えた列の対応を使用/);
    await page.getByRole('button', { name: '課題に取り込む' }).click();
  });
});
test('N16: 実際の書出しを画面で取り込むと、列を直さずに不合格と不具合が案件に入る', () =>
  withApp(async ({ page, put, mine }) => {
    const sample = (n) => readFileSync(new URL(`./fixtures/n-e/products/${n}`, import.meta.url));
    await put('redmine.csv', sample('redmine-ja-all.csv'));
    for (const l of ['不具合', '要求', '課題']) await page.getByRole('button', { name: `${l}に取り込む` }).click();
    const p = await mine();
    assert.deepEqual(p.defects.filter((x) => ['1', '2', '3', '4'].includes(x.id)).map((x) => `${x.id} ${x.severity} ${x.status}`).sort(), ['1 Medium open', '2 Critical closed', '3 Low closed', '4 Critical closed']);
    assert.equal(p.requirements.find((x) => x.id === '5').text, '予約の順番を利用者に示すこと');
    assert.equal(p.issues.find((x) => x.id === '7').due, '2027-01-10');
    await page.getByRole('button', { name: '閉じる' }).click();
    await put('run.csv', sample('testrail-run.csv'));
    await page.locator('#imp-0-version').fill('V1');
    await page.getByRole('button', { name: '試験結果に取り込む' }).click();
    assert.equal((await mine()).testResults.filter((x) => x.runId === 'R79' && x.status === 'fail').length, 4);
  }));
test('N5: 幅360pxでも、覚えた対応の一覧と取込みの画面が横にはみ出さない', () =>
  withApp(async (app) => {
    await teach(app);
    await app.put('jira.csv', readFileSync(new URL('./fixtures/n-e/products/jira-bug-task-done.csv', import.meta.url)));
    await app.put('2.csv', odd(2));
    await app.page.locator('#d-maps summary').click();
    assert.ok(await app.page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
  }, { width: 360, height: 800 }));
