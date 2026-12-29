// 画面試験: 第2段の独立審査で見つかった、版・案件・決裁の取り違えと、取込みの見落としの再発を防ぐ。
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { open, closeBrowser } from './browser.mjs';

after(closeBrowser);
const { base } = JSON.parse(readFileSync(new URL('../data/golden-add.json', import.meta.url)));
const make = (id, name, version = 'V2', more = {}) => { const p = structuredClone({ ...base, ...more }); p.project = { ...p.project, id, name, candidateVersion: version }; return p; };
const KEY = 'aiddAssurance:state';
/** 指定した案件だけを入れた画面で試す */
const withCases = async (projects, fn) => {
  const app = await open(); const { page } = app; page.setDefaultTimeout(8000);
  try {
    // 形式の版は、画面が保存した内容から取る
    await app.go('spec'); await page.locator('#newReq').fill('準備'); await page.getByRole('button', { name: '追加して点検' }).click(); await page.waitForFunction((k) => localStorage.getItem(k), KEY);
    await page.evaluate(([k, l]) => { const s = JSON.parse(localStorage.getItem(k)); localStorage.setItem(k, JSON.stringify({ ...s, projects: l, current: l[0].project.id })); }, [KEY, projects]); await page.reload(); await page.locator('main h1').waitFor();
    const saved = () => page.evaluate((k) => JSON.parse(localStorage.getItem(k)), KEY); const verdict = async () => { await app.go('release'); return page.locator('main').innerText(); };
    await fn({ ...app, saved, verdict, main: page.locator('main') }); assert.deepEqual(app.errors, [], '画面の例外がない'); assert.deepEqual(app.network, [], '外部への通信がない');
  } finally { await app.close(); }
};
const retype = async (l, v) => { await l.fill(v); await l.press('Tab'); };

test('関門の根拠を書き直しても消しても、前の版の申告が新しい版の確認にならない', () => withCases([make('PB', '案件A')], async ({ page, go, saved, verdict, main }) => {
  assert.match(await verdict(), /出荷可の勧告/); await go('data'); await page.evaluate(() => document.querySelectorAll('main details').forEach((d) => { d.open = true; })); await retype(page.locator('[data-path="project.candidateVersion"]'), 'V3');
  await go('gates'); const note = page.locator('input[data-gate="G3-9"]'); const row = main.locator('tr').filter({ hasText: 'G3-9　' });
  for (const v of ['書き直した根拠', '']) { await retype(note, v); await page.waitForFunction(([k, x]) => JSON.parse(localStorage.getItem(k)).projects[0].gates['G3-9'].note === x, [KEY, v]); assert.equal((await saved()).projects[0].gates['G3-9'].version, 'V2'); assert.doesNotMatch(await row.innerText(), /V3 で確認/); }
  // 根拠を書いてから、ボタンで新しい版でも確かめたことを記録する
  await row.getByRole('button').waitFor({ state: 'detached' }); assert.equal(await row.getByRole('button').count(), 0, '根拠が空なら記録できない'); await retype(note, '審査票 9'); await row.getByRole('button', { name: 'V3 でも確かめた' }).click(); await row.getByText('V3 で確認').waitFor();
}));
test('根拠を書かずに「成立」を選んだだけでは、出荷可の勧告にならない', () => withCases([make('PB', '案件A', 'V2', { gates: {} })], async ({ page, go, verdict }) => {
  await go('gates'); for (const id of Object.keys(base.gates)) await page.locator(`select[data-gate="${id}"]`).selectOption('ok');
  assert.match(await page.locator('main').innerText(), /成立の申告に、記録の所在の記入がない/); assert.match(await verdict(), /出荷保留の勧告（確認待ち）/);
  await go('gates'); for (const id of Object.keys(base.gates)) await retype(page.locator(`input[data-gate="${id}"]`), '記録'); assert.match(await verdict(), /出荷可の勧告/);
}));
test('決めることの記録は、対象版が変わると前の版での決定として示す', () => withCases([make('PB', '案件A', 'V2', { testResults: base.testResults.map((r, i) => (i ? r : { ...r, status: 'fail' })) })], async ({ page, go, main }) => {
  await go('pmo'); const a = main.locator('article').first(); const id = (await a.locator('input[id^="by-"]').getAttribute('id')); await a.locator(`#${id}`).fill('PM-1'); await a.getByRole('button', { name: '決定を記録' }).click();
  const again = main.locator(`article:has(#${id})`); await again.getByText('決定済み').waitFor(); assert.match(await again.innerText(), /対象版 V2/);
  await go('data'); await page.evaluate(() => document.querySelectorAll('main details').forEach((d) => { d.open = true; })); await retype(page.locator('[data-path="project.candidateVersion"]'), 'V3'); await go('pmo');
  const t = await main.locator(`article:has(#${id})`).innerText(); assert.doesNotMatch(t, /決定済み/); assert.match(t, /前の版（V2）での決定.*対象版 V3 で決め直す/);
}));
test('複製した案件には、人の決裁と決定の記録を引き継がない', () => withCases([make('PB', '案件A')], async ({ page, go, saved, main }) => {
  await go('release'); await page.selectOption('#dec-result', '出荷可'); await page.fill('#dec-by', 'PM-1'); await page.fill('#dec-reason', '承認'); await page.locator('[data-form=decision] button').click(); await main.getByText('PM-1').first().waitFor();
  await go('data'); await page.locator('[data-act=copyProject]').click(); await page.getByText('人の決裁と決定の記録は引き継いでいない').waitFor(); const s = await saved(); const [a, b] = s.projects;
  assert.equal(a.release.decision.by, 'PM-1'); assert.deepEqual([b.release.decision, b.release.decisions, b.decisionLog], [undefined, undefined, undefined]); assert.equal(b.release.testedHash, a.release.testedHash, '決裁以外は同じ');
}));
test('元に戻す操作が別の案件に及ぶときは、案件名を示して確かめる', () => withCases([make('PB', '案件A'), make('PC', '案件B')], async ({ page, go, saved }) => {
  await go('data'); await page.evaluate(() => document.querySelectorAll('main details').forEach((d) => { d.open = true; })); await retype(page.locator('[data-path="project.client"]'), '顧客1'); await page.waitForFunction((k) => JSON.parse(localStorage.getItem(k)).projects[0].project.client === '顧客1', KEY);
  await page.selectOption('#project', 'PC'); await page.click('#undo'); assert.match(await page.locator('#dialog').innerText(), /「案件A」で行った/); await page.locator('#dialog button[value=no]').click(); assert.equal((await saved()).projects[0].project.client, '顧客1');
  await page.click('#undo'); await page.locator('#dialog button[value=yes]').click(); await page.getByText('「案件A」を1つ前の状態に戻した').waitFor(); const s = await saved(); assert.notEqual(s.projects[0].project.client, '顧客1'); assert.equal(s.current, 'PB');
}));
test('取込みの途中で案件を替えると、入力した対象版を引き継がず、違う版には注意を出す', () => withCases([make('PB', '案件A'), make('PC', '案件B', 'B-9', { testResults: [] })], async ({ page, go, saved, main }) => {
  await go('import'); await page.setInputFiles('#files', { name: 'r.xml', mimeType: 'text/xml', buffer: Buffer.from('<testsuite><testcase name="T1"/></testsuite>') }); await retype(page.locator('#imp-0-version'), 'V2');
  await page.selectOption('#project', 'PC'); await page.waitForFunction(() => document.querySelector('#imp-0-version')?.value === ''); await page.locator('[data-act=impJunit]').click(); await page.getByText('対象版を入力する').first().waitFor(); assert.equal((await saved()).projects[1].testResults.length, 0);
  await retype(page.locator('#imp-0-version'), 'V2'); await main.getByText('いまの案件の対象版 B-9 と違う').waitFor();
}));
test('削除を確かめている間に別のタブで更新されても、確かめた案件が消える', () => withCases([make('PB', '案件A'), make('PC', '案件B')], async ({ page, go, context, saved }) => {
  await page.selectOption('#project', 'PC'); await go('data'); await page.locator('[data-act=delProject]').click();
  await page.evaluate((k) => { const s = JSON.parse(localStorage.getItem(k)); s.projects[0].project.client = '別のタブ'; const v = JSON.stringify(s); localStorage.setItem(k, v); window.dispatchEvent(new StorageEvent('storage', { key: k, newValue: v })); }, KEY);
  await page.locator('#dialog button[value=yes]').click(); await page.getByText('案件を削除した').waitFor(); const s = await saved(); assert.deepEqual(s.projects.map((p) => [p.project.id, p.project.client]), [['PB', '別のタブ']]);
}));
test('決裁の書きかけは、ほかの画面を見て戻っても残り、別の案件には出ない', () => withCases([make('PB', '案件A'), make('PC', '案件B')], async ({ page, go }) => {
  await go('release'); await page.fill('#dec-by', 'PM-1'); await page.fill('#dec-reason', '書きかけの理由'); await go('gates'); await go('release'); assert.deepEqual([await page.inputValue('#dec-by'), await page.inputValue('#dec-reason')], ['PM-1', '書きかけの理由']);
  await page.selectOption('#project', 'PC'); await page.waitForFunction(() => document.querySelector('#dec-reason')?.value === ''); await page.selectOption('#project', 'PB'); await page.waitForFunction(() => document.querySelector('#dec-reason')?.value === '書きかけの理由');
  await page.selectOption('#dec-result', '出荷可'); await page.locator('[data-form=decision] button').click(); await go('gates'); await go('release'); assert.equal(await page.inputValue('#dec-reason'), '', '記録した後は残さない');
}));
test('合否の列が2つある表は、使う列を選ぶまで取り込めない。取り込まない行は内容を示す', () => withCases([make('PB', '案件A', 'V2', { testResults: [] })], async ({ page, go, saved, main }) => {
  await go('import'); await page.setInputFiles('#files', { name: 'r.csv', mimeType: 'text/csv', buffer: Buffer.from('試験ID,1回目 結果,2回目 結果,対象版,条件\nT1,OK,OK,V2,C\nT4,OK,NG,V2,C\n,OK,OK,V2,C\n') });
  await main.getByText('合否の列が 2つある: 1回目 結果、2回目 結果').waitFor(); const add = main.getByRole('button', { name: '試験結果に取り込む' }); assert.ok(await add.isDisabled());
  await page.locator('#map-0-0-status').selectOption({ label: '2回目 結果' }); await main.getByText('使わない合否の列: 1回目 結果').waitFor(); assert.match(await main.innerText(), /必須の列が空で取り込まない行 1件/); await add.click(); await page.waitForFunction((k) => JSON.parse(localStorage.getItem(k)).projects[0].testResults.length === 2, KEY);
  assert.deepEqual((await saved()).projects[0].testResults.map((r) => r.status), ['pass', 'fail']);
}));
test('画面を移ると、読み上げとキーボードの位置が本文の先頭に移る', () => withCases([make('PB', '案件A')], async ({ page }) => {
  await page.locator('nav a[href="#gates"]').click(); await page.locator('main h1', { hasText: 'ゲート' }).waitFor(); assert.equal(await page.evaluate(() => document.activeElement?.id), 'main');
}));
test('重要の列がない要求の表は、未記入の印を付けて取り込み、画面で一括して選べる', () => withCases([make('PC', '図書館')], async ({ page, go, main, verdict }) => {
  const file = { name: 'req.csv', mimeType: 'text/csv', buffer: Buffer.from('要求ID,要求内容,版,承認者\nR7,本人の予約だけを表示する。,v1,業務責任者\n') };
  assert.match(await verdict(), /出荷可の勧告/);
  await go('import'); await page.locator('#files').setInputFiles(file); const pick = page.getByLabel('重要かどうか（列がないとき）'); assert.equal(await pick.inputValue(), '');
  await page.getByRole('button', { name: '要求に取り込む' }).click(); await page.locator('main h1', { hasText: '要求仕様レビュー' }).waitFor(); assert.match(await main.innerText(), /R7[\s\S]{0,12}重要かどうか未記入/); assert.match(await verdict(), /出荷保留の勧告/);
  await page.getByRole('button', { name: '元に戻す' }).first().click(); await go('import'); await page.locator('#files').setInputFiles(file); await pick.selectOption('true');
  await page.getByRole('button', { name: '要求に取り込む' }).click(); await page.locator('main h1', { hasText: '要求仕様レビュー' }).waitFor(); const t = await main.innerText(); assert.doesNotMatch(t, /未記入/); assert.match(t, /R7[\s\S]{0,8}重要/);
}));
