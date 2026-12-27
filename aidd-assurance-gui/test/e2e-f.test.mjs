// 画面試験: 3回目の別担当の審査で見つかった、初めて使う人がつまずく操作の再発を防ぐ。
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

const openAll = (page) => page.evaluate(() => document.querySelectorAll('main details').forEach((d) => { d.open = true; }));

test('残留リスクが無いことは、申告の操作をしたときだけ「なし」と扱う', () => withCases([make('PB', '案件A', 'V2', { release: { ...base.release, residualRisks: undefined }, defects: [], exemptions: [] })], async ({ page, go, saved, verdict, main }) => {
  const rl9 = () => main.locator('tr').filter({ hasText: 'RL-9' }).innerText();
  await verdict(); assert.match(await rl9(), /残留リスクの入力なし/); await openAll(page); await page.getByRole('button', { name: '残留リスクなしと申告する' }).click(); await main.getByText('残留リスクなしと申告済み').waitFor(); assert.match(await rl9(), /残留リスクなしと申告/); assert.deepEqual((await saved()).projects[0].release.residualRisks, []);
  await page.getByRole('button', { name: '申告を取り消す' }).click(); await page.getByRole('button', { name: '残留リスクなしと申告する' }).waitFor(); assert.match(await rl9(), /残留リスクの入力なし/);
  await page.locator('[data-act=rowAdd][data-arg^="release.residualRisks"]').click(); await page.locator('[data-act=rowDel][data-arg^="release.residualRisks"]').click(); await page.getByRole('button', { name: '残留リスクなしと申告する' }).waitFor(); assert.match(await rl9(), /残留リスクの入力なし/, '行を足して消しただけでは申告にならない'); assert.equal((await saved()).projects[0].release.residualRisks, undefined);
}));
test('必須試験を1件削除すると、監査の結論も受入保留に変わる', () => withCases([make('PB', '案件A')], async ({ page, go, main }) => {
  await go('audit'); assert.match(await main.innerText(), /受入可の勧告/); await openAll(page); await page.locator('[data-act=rowDel][data-arg="requiredTests.0"]').click(); await main.getByText('受入保留の勧告').first().waitFor(); assert.match(await main.innerText(), /必須一覧が確定後に変わった/);
}));
test('重複で閉じた不具合は、理由と決めた人を画面で記録すれば出荷を止めない', () => withCases([make('PB', '案件A', 'V2', { defects: [...base.defects, { id: 'B7', title: 'B1と同じ', severity: 'High', status: 'closed' }] })], async ({ page, go, saved, verdict }) => {
  assert.match(await verdict(), /出荷保留の勧告（確認待ち）/); await go('gates'); await openAll(page); const i = base.defects.length; const f = (k) => page.locator(`[data-path="defects.${i}.${k}"]`);
  await f('closedAs').selectOption('重複'); await retype(f('closeReason'), 'B1と同じ'); await retype(f('closedBy'), 'QA-1'); await page.waitForFunction(([k, n]) => JSON.parse(localStorage.getItem(k)).projects[0].defects[n].closedBy === 'QA-1', [KEY, i]); assert.match(await verdict(), /出荷可の勧告/); assert.equal((await saved()).projects[0].defects[i].closedAs, '重複');
}));
test('リスクの表に「許容しない」の列がなければ、未記入のまま取り込み、画面で一括して選べる', () => withCases([make('PB', '案件A', 'V2', { risks: [] })], async ({ page, go, saved, main }) => {
  const file = { name: 'risk.csv', mimeType: 'text/csv', buffer: Buffer.from('リスク,発生確率,対策費\n遅延,5,3\n') };
  await go('import'); await page.setInputFiles('#files', file); await page.locator('[data-act=impTable]').click(); await page.waitForFunction((k) => JSON.parse(localStorage.getItem(k)).projects[0].risks.length === 1, KEY); assert.equal((await saved()).projects[0].risks[0].intolerable, '');
  await go('import'); await page.setInputFiles('#files', file); await page.selectOption('#imp-0-intolerable', 'false'); await page.selectOption('#imp-0-mode', 'replace'); await page.locator('[data-act=impTable]').click(); await page.waitForFunction((k) => JSON.parse(localStorage.getItem(k)).projects[0].risks[0].intolerable === false, KEY); assert.ok(await main.innerText());
}));
test('同じ見出しの列が2つある表は、選択肢に列の番号を添える', () => withCases([make('PB', '案件A')], async ({ page, go }) => {
  await go('import'); await page.setInputFiles('#files', { name: 'r.csv', mimeType: 'text/csv', buffer: Buffer.from('試験ID,備考,結果,備考\nT1,a,OK,b\n') }); await page.locator('#map-0-0-testId').waitFor(); const o = await page.locator('#map-0-0-testId option').allInnerTexts(); assert.ok(o.includes('備考（2列目）') && o.includes('備考（4列目）') && o.includes('試験ID'), o.join('|'));
}));
test('読めない重要度は、重要として取り込むことを行番号つきで知らせる', () => withCases([make('PB', '案件A')], async ({ page, go, main }) => {
  await go('import'); await page.setInputFiles('#files', { name: 'q.csv', mimeType: 'text/csv', buffer: Buffer.from('要求番号,要求内容,版数,承認日,重要度\nRQ-1,本人の予約だけを表示する。,v1,2026-03-20,様子見\n') }); await main.getByText('2行目　重要: 様子見（重要として取り込む）').waitFor(); assert.equal(await page.locator('#map-0-0-approvedBy').inputValue(), '', '承認日を承認者に対応付けない');
}));
test('JUnitの試験名から、必須一覧の試験IDを見つけて照合する', () => withCases([make('PB', '案件A', 'V2', { testResults: [] })], async ({ page, go, saved, main }) => {
  await go('import'); await page.setInputFiles('#files', { name: 'r.xml', mimeType: 'text/xml', buffer: Buffer.from('<testsuite name="s" tests="2"><testcase name="予約 › T1 本人の予約" time="0.1"/><testcase name="TestT2" time="0.1"/></testsuite>') }); await main.getByText('必須一覧にある試験ID 2件').waitFor(); await retype(page.locator('#imp-0-version'), 'V2'); await page.locator('[data-act=impJunit]').click(); await page.waitForFunction((k) => JSON.parse(localStorage.getItem(k)).projects[0].testResults.length === 2, KEY); assert.deepEqual((await saved()).projects[0].testResults.map((r) => r.testId), ['T1', 'T2']);
}));
test('基準日より後の結果を取り込むと、基準日を直すよう知らせる', () => withCases([make('PB', '案件A', 'V2', { testResults: [] })], async ({ page, go, verdict, saved }) => {
  const rows = (at) => Buffer.from(`実行ID,試験ID,結果,対象版,条件,実行日,発行元\n${base.testResults.map((r) => `${r.runId},${r.testId},合格,V2,${r.condition},${at},CI`).join('\n')}\n`); const put = async (at) => { await go('import'); await page.setInputFiles('#files', { name: 'r.csv', mimeType: 'text/csv', buffer: rows(at) }); await page.selectOption('#imp-0-mode', 'replace'); await page.locator('[data-act=impTable]').click(); };
  await put('2026-04-25'); await page.getByText(`基準日 2026-04-20 より後の実行日が ${base.testResults.length}件ある`).waitFor(); assert.match(await verdict(), /出荷保留の勧告（確認待ち）/);
  await go('data'); await openAll(page); await retype(page.locator('[data-path="project.asOf"]'), '2026-04-30'); await page.waitForFunction((k) => JSON.parse(localStorage.getItem(k)).projects[0].project.asOf === '2026-04-30', KEY); assert.match(await verdict(), /出荷可の勧告/); assert.equal((await saved()).projects[0].testResults.length, base.testResults.length);
}));
