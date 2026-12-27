// 画面試験: 4回目の別担当の審査で見つかった、所見の取込みと保存データの不具合の再発を防ぐ。
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { open, closeBrowser } from './browser.mjs';

after(closeBrowser);
const { base } = JSON.parse(readFileSync(new URL('../data/golden-add.json', import.meta.url))); const KEY = 'aiddAssurance:state';
const make = (more = {}) => { const p = structuredClone({ ...base, ...more }); p.project = { ...p.project, id: 'PB', name: '案件A' }; return p; };
const withState = async (project, fn, more = {}) => {
  const app = await open(); const { page } = app; page.setDefaultTimeout(8000);
  const saved = () => page.evaluate((k) => JSON.parse(localStorage.getItem(k)), KEY);
  try {
    await app.go('spec'); await page.locator('#newReq').fill('準備'); await page.getByRole('button', { name: '追加して点検' }).click(); await page.waitForFunction((k) => localStorage.getItem(k), KEY);
    await page.evaluate(([k, p, m]) => { const s = JSON.parse(localStorage.getItem(k)); localStorage.setItem(k, JSON.stringify({ ...s, projects: [p], current: p.project.id, ...m })); }, [KEY, project, more]); await page.reload(); await page.locator('main h1').waitFor();
    await fn({ ...app, saved, main: page.locator('main'), verdict: async () => { await app.go('release'); return page.locator('main').innerText(); } }); assert.deepEqual(app.errors, [], '画面の例外がない');
  } finally { await app.close(); }
};
const finding = (title, more = {}) => ({ feature: 'AI所見', ruleId: 'AI-01', severity: 'Critical', title, target: '対象A', evidence: '根拠A', action: '是正', owner: 'QA', section: '', question: '', refs: [], ...more });
const output = (findings, more = {}) => ({ schema: 'aidd-findings/1', projectId: 'PB', generatedBy: 'adk', model: 'm', generatedAt: '2026-04-06T00:00:00Z', findings, brief: { headline: '要約', decisions: [], unknowns: [] }, ...more });
const put = async ({ page, go }, data) => { await go('import'); await page.setInputFiles('#files', { name: 'ai.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(data)) }); await page.getByRole('button', { name: '候補として取り込む' }).click(); };
const adopt = async ({ page, go }, title) => { await go('findings'); await page.getByRole('combobox', { name: `${title}の状況` }).selectOption('採用'); };

test('AIを実行できていない所見データは取り込まず、採用した所見と勧告を変えない', () => withState(make(), async (app) => {
  await put(app, output([finding('他人の履歴が見える')], { status: 'done' })); await adopt(app, '他人の履歴が見える'); const before = await app.verdict(); assert.match(before, /出荷保留の勧告/); const data = await app.saved();
  for (const more of [{ status: 'skipped' }, { status: 'failed' }, { status: 'キー未設定', reason: 'APIキー未設定' }, { status: '失敗' }]) { await app.go('import'); await app.page.setInputFiles('#files', { name: `${more.status}.json`, mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(output([], more))) }); await app.main.locator('.card', { hasText: `${more.status}.json` }).getByText('取り込む所見がない').waitFor(); assert.equal(await app.page.getByRole('button', { name: '候補として取り込む' }).count(), 0); assert.deepEqual((await app.saved()).projects[0].aiFindings, data.projects[0].aiFindings, more.status); }
  assert.match(await app.verdict(), /出荷保留の勧告/);
}));
test('一部の分析が失敗した所見データを取り込んでも、未判断の所見を消さない', () => withState(make(), async (app) => {
  await put(app, output([finding('他人の履歴が見える'), finding('未判断の候補', { target: '対象B' })], { status: 'done' })); await adopt(app, '他人の履歴が見える');
  for (const status of ['一部失敗', 'partial']) { await put(app, output([], { status })); await app.page.getByText('一部の分析が失敗しているため、未判断の 1件も残した').waitFor(); assert.deepEqual((await app.saved()).projects[0].aiFindings.map((f) => f.title), ['他人の履歴が見える', '未判断の候補'], status); }
  await put(app, output([finding('未判断の候補', { target: '対象B' }), finding('追加の候補', { target: '対象C' })], { status: 'partial' })); const p = (await app.saved()).projects[0];
  assert.deepEqual(p.aiFindings.map((f) => f.title), ['他人の履歴が見える', '未判断の候補', '追加の候補']); assert.equal(new Set(p.aiFindings.map((f) => f.ruleId)).size, 3); assert.equal(Object.values(p.findingStatus).filter((x) => x.status === '採用').length, 1);
}));
test('取り込み直しても、人が採否を決めた所見は残り、未判断の所見だけが入れ替わる', () => withState(make(), async (app) => {
  await put(app, output([finding('他人の履歴が見える'), finding('古い候補', { target: '対象B' })], { status: 'done' })); await adopt(app, '他人の履歴が見える');
  await put(app, output([finding('他人の履歴が見える'), finding('新しい候補', { target: '対象C' })], { status: 'done' })); await app.page.getByText('採否を決めた 1件は残した。未判断だった 1件は入れ替えた').waitFor();
  const p = (await app.saved()).projects[0]; assert.deepEqual(p.aiFindings.map((f) => f.title), ['他人の履歴が見える', '新しい候補']); assert.equal(new Set(p.aiFindings.map((f) => f.ruleId)).size, 2); assert.equal(Object.values(p.findingStatus).filter((x) => x.status === '採用').length, 1); assert.match(await app.verdict(), /出荷保留の勧告/);
  await put(app, output([], { status: 'done' })); assert.deepEqual((await app.saved()).projects[0].aiFindings.map((f) => f.title), ['他人の履歴が見える'], '0件の結果でも、採用した所見は消えない');
}));
test('AIの解釈と原因の仮説を、根拠と並べて示す', () => withState(make(), async (app) => {
  await put(app, output([finding('他人の履歴が見える', { interpretation: '認可の条件が抜けている', cause: '要求の対象者が書かれていない' })], { status: 'done' })); await app.go('findings');
  assert.match(await app.main.innerText(), /根拠A／AIの解釈: 認可の条件が抜けている／AIが考えた原因（仮説）: 要求の対象者が書かれていない/);
}));
test('保存データの事例が壊れていても起動し、読める案件と事例は残る', () => withState(make(), async (app) => {
  assert.equal(await app.main.locator('h1').count(), 1); assert.equal((await app.saved()).projects[0].project.name, '案件A'); await app.page.getByText('1件の事例を読めなかった').waitFor(); await app.go('knowledge'); assert.match(await app.main.innerText(), /残る事例/);
}, { cases: [null, { id: 'K-1', title: '残る事例', cause: '原因', measure: '対策', rules: [], tags: [] }] }));
test('経営ダッシュボードは、工程表の超過を納期超過として数える', () => withState(make({ schedule: { planned: 20, implemented: 12, accepted: 10, acceptedPerWeek: 5, dueDay: 10 }, wbs: [{ id: 'W1', title: '改修', days: 20, deps: [] }, { id: 'W2', title: '試験', days: 20, deps: ['W1'] }] }), async (app) => {
  await app.go('dash'); const text = await app.main.innerText(); assert.match(text, /工程表では 30稼働日の超過/); assert.doesNotMatch(text, /納期内の見込み/);
}));
