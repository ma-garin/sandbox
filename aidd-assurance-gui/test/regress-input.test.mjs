// 独立検証で見つかった、入力欄と欠けた値の不具合の再発を防ぐ試験。手順と期待値は検証担当の報告に合わせる。
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { open, closeBrowser } from './browser.mjs';
import * as IO from '../src/io.js';

after(closeBrowser);
const start = async (hash, project) => {
  const s = await open(); if (project) await s.page.locator('#project').selectOption({ label: project });
  await s.go(hash); await s.page.evaluate(() => document.querySelectorAll('details').forEach((d) => { d.open = true; }));
  const f = (path) => s.page.locator(`[data-path="${path}"]`);
  return { ...s, f, set: async (path, v) => { await f(path).fill(v); await s.page.keyboard.press('Tab'); await s.page.waitForTimeout(50); }, text: () => s.page.locator('main').innerText(), verdict: () => s.page.getByTestId('verdict').first().innerText() };
};
// 日付欄はカレンダーのボタンにも操作位置が移るため、欄を出るまでTabを押す
const leave = async (page) => { for (let i = 0; i < 4 && await page.evaluate(() => document.activeElement?.type === 'date'); i++) { await page.keyboard.press('Tab'); await page.waitForTimeout(60); } };
const AGAIN = '図書館予約システム 認可改修（再提出）';

test('Tabで次の欄へ移って打つと、元の値が置き換わる', async () => {
  const s = await start('risk'); await s.f('budget.actual').fill('1600'); await s.page.keyboard.press('Tab'); await s.page.waitForTimeout(60);
  await s.page.keyboard.type('100'); await s.page.keyboard.press('Tab'); await s.page.waitForTimeout(60);
  assert.equal(await s.f('budget.actual').inputValue(), '1600'); assert.equal(await s.f('budget.committed').inputValue(), '100'); await s.close();
});

test('欠陥注入の計画が空欄でも、重要な誤りの未検出で受入保留のままにする', async () => {
  const s = await start('audit', AGAIN); assert.match(await s.verdict(), /受入可の勧告/);
  await s.set('mutation.criticalSurvived', '認可の条件を外す'); assert.match(await s.verdict(), /受入保留の勧告/);
  await s.set('mutation.planned', ''); assert.match(await s.verdict(), /受入保留の勧告/); assert.match(await s.text(), /計画件数が未入力のため計算できない/); await s.close();
});

test('残作業が空欄なら、完了見込みを不明とし、予算内と示さない', async () => {
  const s = await start('risk'); await s.set('budget.remaining', ''); const t = await s.text();
  assert.match(t, /完了見込みは 不明/); assert.match(t, /未入力: 残作業/); assert.doesNotMatch(t, /予算内/);
  await s.go('dash'); assert.match(await s.text(), /費用 不明/); assert.doesNotMatch(await s.text(), /2,180／3,000/); assert.deepEqual(s.errors, []); await s.close();
});

test('読み取れない入力では元の値を残し、全角の区切りは読み取る', async () => {
  const s = await start('metrics'); const before = await s.f('metrics.leadTimes').inputValue();
  await s.set('metrics.leadTimes', '10、約20'); assert.equal(await s.f('metrics.leadTimes').inputValue(), before); assert.match(await s.page.getByRole('status').innerText(), /元の値に戻した/);
  await s.set('metrics.leadTimes', '１０，２０，３０'); assert.deepEqual((await s.f('metrics.leadTimes').inputValue()).match(/\d+/g), ['10', '20', '30']);
  await s.go('skill'); await s.page.evaluate(() => document.querySelectorAll('details').forEach((d) => { d.open = true; }));
  await s.set('people.0.hours', 'R11：8，R08：4'); assert.match(await s.f('people.0.hours').inputValue(), /R11:8.*R08:4/); await s.set('people.0.hours', 'R11=8'); assert.match(await s.f('people.0.hours').inputValue(), /R11:8/); await s.close();
});

test('日付欄をキーボードで続けて入力できる', async () => {
  const s = await start('data'); await s.f('project.asOf').focus(); await s.page.keyboard.type('11202027', { delay: 30 }); await leave(s.page);
  assert.equal(await s.f('project.asOf').inputValue(), '2027-11-20'); assert.match(await s.text(), /基準日 2027-11-20/);
  await s.go('guard'); const d = s.page.locator('main input[type="date"][data-ctrl]').first(); await d.focus(); await s.page.keyboard.type('02152026', { delay: 30 }); await leave(s.page);
  assert.equal(await s.page.locator('main input[type="date"][data-ctrl]').first().inputValue(), '2026-02-15'); await s.close();
});

test('投入と滞留が空欄なら、検証能力を低とせず不明と示す', async () => {
  const s = await start('risk', AGAIN); assert.match(await s.verdict(), /検証能力 低/);
  await s.set('capacity.inflowPerWeek', ''); await s.set('capacity.backlog', ''); assert.match(await s.verdict(), /検証能力 不明/); assert.match(await s.text(), /滞留の件数が未入力/); await s.close();
});

test('必要な時間が空欄なら、充足とも時間不足ともせず未確認と示す', async () => {
  const s = await start('skill'); const i = await s.page.evaluate(() => JSON.parse(localStorage.getItem('aiddAssurance:state') || 'null')?.projects[0].roleNeeds.findIndex((r) => r.role === 'R11') ?? 5);
  await s.set(`roleNeeds.${i < 0 ? 5 : i}.hours`, ''); const row = s.page.locator('tr').filter({ hasText: 'QA責任者・第三者検証担当' }).first(); const t = await row.innerText();
  assert.match(t, /時間未確認/); assert.doesNotMatch(t, /\/0時間/); await s.close();
});

test('一覧の選択を変えても、同じ欄に操作位置が残る', async () => {
  const s = await start('guard'); const c = s.page.locator('main select[data-ctrl]').first(); const id = await c.evaluate((e) => [e.dataset.ctrl, e.dataset.k].join()); await c.focus(); await c.selectOption({ index: 1 }); await s.page.waitForTimeout(80);
  assert.equal(await s.page.evaluate(() => [document.activeElement.dataset.ctrl, document.activeElement.dataset.k].join()), id); await s.close();
});

test('1件の決定を記録しても、ほかの決定の選択と記入が残る', async () => {
  const s = await start('pmo'); const a = s.page.locator('main article').filter({ has: s.page.getByRole('button', { name: /記録/ }) });
  const second = a.nth(1); await second.getByRole('radio').nth(1).check(); await second.getByRole('textbox').fill('技術責任者'); await a.first().getByRole('textbox').fill('統制部門'); await a.first().getByRole('button', { name: /記録/ }).click(); await s.page.waitForTimeout(80);
  assert.equal(await a.nth(1).getByRole('radio').nth(1).isChecked(), true); assert.equal(await a.nth(1).getByRole('textbox').inputValue(), '技術責任者'); await s.close();
});

// 実際の試験ツールの出力から取った形
const JEST = `<?xml version="1.0" encoding="UTF-8"?>
<testsuites name="jest tests" tests="3" failures="1" errors="0" time="0.377">
  <testsuite name="予約" errors="0" failures="1" skipped="1" timestamp="2026-12-27T14:51:22" time="0.234" tests="3">
    <testcase classname="予約 T01 本人" name="予約 T01 本人" time="0.006">
    </testcase>
    <testcase classname="予約 T02 失敗" name="予約 T02 失敗" time="0.003"><failure>Error</failure></testcase>
    <testcase classname="予約 T03 skip" name="予約 T03 skip" time="0"><skipped/></testcase>
    <testcase classname="予約 T04 todo" name="予約 T04 todo" time="0">
    </testcase>
  </testsuite>
  <testsuite name="別" errors="0" failures="0" skipped="0" timestamp="2026-12-28T01:00:00" time="0" tests="1"><testcase classname="T05" name="T05 速い" time="0"></testcase></testsuite>
</testsuites>`;
test('TG06 JUnit: 件数の申告より多い、中身も時間もない試験（未作成の試験）は合格に数えない', () => {
  const r = Object.fromEntries(IO.parseJunit(JEST, { version: 'V' }).map((x) => [x.testId, x.status]));
  assert.deepEqual(r, { T01: 'pass', T02: 'fail', T03: 'skipped', T04: 'unknown', T05: 'pass' });
});
test('JUnit: 実行日は、その試験が入っているまとまりの時刻から取る', () => {
  assert.deepEqual(IO.parseJunit(JEST, { version: 'V' }).map((x) => x.at), ['2026-12-27', '2026-12-27', '2026-12-27', '2026-12-27', '2026-12-28']);
  const nest = '<testsuites><testsuite name="外" timestamp="2026-01-02T00:00:00" tests="2"><testsuite name="内" tests="1"><testcase name="T01" time="0.1"/></testsuite><testcase name="T02" time="0"/></testsuite></testsuites>';
  assert.deepEqual(IO.parseJunit(nest, { version: 'V' }).map((x) => [x.testId, x.at, x.status]), [['T01', '2026-01-02', 'pass'], ['T02', '2026-01-02', 'pass']]);
});
