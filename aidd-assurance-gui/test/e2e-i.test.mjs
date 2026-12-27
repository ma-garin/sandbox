// 第3段の審査で見つかった誤りの再発防止（画面）。手順と期待は、審査の担当が書いた再現手順から取った。
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { open, closeBrowser } from './browser.mjs';

after(closeBrowser);
const { base } = JSON.parse(readFileSync(new URL('../data/golden-add.json', import.meta.url))); const KEY = 'aiddAssurance:state';
const LEVELS = ['premise', 'verify', 'authority', 'incident', 'handover']; const five = (v) => Object.fromEntries(LEVELS.map((k) => [k, v]));
const make = (fn) => { const p = structuredClone(base); p.project = { ...p.project, id: 'PB', name: '案件A' }; return fn ? fn(p) || p : p; };
const person = (p, id, more) => { p.people = p.people.map((x) => (x.id === id ? { ...x, ...more } : x)); return p; };
const withState = async (project, fn, more = {}) => {
  const app = await open(); const { page } = app; page.setDefaultTimeout(6000); const saved = async () => (await page.evaluate((k) => JSON.parse(localStorage.getItem(k)), KEY)); const mine = async () => (await saved()).projects[0];
  try {
    await app.go('spec'); await page.locator('#newReq').fill('準備'); await page.getByRole('button', { name: '追加して点検' }).click(); await page.waitForFunction((k) => localStorage.getItem(k), KEY);
    await page.evaluate(([k, p, m]) => { const s = JSON.parse(localStorage.getItem(k)); localStorage.setItem(k, JSON.stringify({ ...s, projects: [p], current: p.project.id, ...m })); }, [KEY, project, more]); await page.reload(); await page.waitForSelector('main h1');
    await fn({ ...app, saved, mine, main: page.locator('main'), toast: page.locator('.toast') }); assert.deepEqual(app.errors, [], '画面の例外がない');
  } finally { await app.close(); }
};
const rec = async ({ go, main }) => { await go('release'); const t = await main.innerText(); return t.match(/出荷保留の勧告（確認待ち）|出荷保留の勧告|出荷可の勧告/)[0]; };
const fill = async (page, id, v) => { const e = page.locator(`[id="${id}"]`); await e.fill(v); await e.press('Tab'); await page.waitForTimeout(80); };
const pickAspect = async (page, i, k, v, role = 'R11') => { await page.locator(`[id="f-people-${i}-assess-${role}-${k}"]`).selectOption(v); await page.waitForTimeout(60); };
const at = (id) => base.people.findIndex((x) => x.id === id);

test('要員の一覧を取り込んでも、観点別の力量診断は残り、判定は変わらない', () => withState(make((p) => { for (const id of ['QA-1', 'QA-2']) person(p, id, { assess: { R11: { ...five('支援付き'), evaluator: '評価者-1', assessedAt: '2026-01-15' } } }); }), async (app) => {
  const { page, go, mine } = app; assert.equal(await rec(app), '出荷保留の勧告'); const rows = (await mine()).people.filter((x) => x.id.startsWith('QA'));
  const csv = ['要員ID,段階,確保時間,担当役割,評価者,評価日,再評価の期限', ...rows.map((x) => [x.id, 'R11:3', Object.entries(x.hours || {}).map(([k, v]) => `${k}:${v}`).join('、'), (x.assigned || []).join('、'), x.evaluator, x.assessedAt, x.reassessDue || ''].map((v) => `"${v}"`).join(','))].join('\n');
  await go('import'); await page.locator('input#files').setInputFiles({ name: 'people.csv', mimeType: 'text/csv', buffer: Buffer.from(csv) }); await page.getByRole('button', { name: '要員に取り込む' }).click(); await page.waitForTimeout(150);
  assert.deepEqual((await mine()).people.filter((x) => x.id.startsWith('QA')).map((x) => x.assess?.R11?.verify), ['支援付き', '支援付き']); assert.equal(await rec(app), '出荷保留の勧告');
}));

test('設計の点検は、前の版の要求を根拠にした設計を Critical と示し、上部でも知らせる', () => withState(make((p) => { p.designs[0] = { ...p.designs[0], text: '本人の予約だけを返す。', version: 'd1', approvedBy: '設計責任者', reqVersion: 'R1:v0、R2:v0' }; p.designs.push({ id: 'D9', title: '内容のない設計', reqIds: ['R1'] }); }), async ({ go, main }) => {
  await go('spec'); const row = main.locator('tr', { hasText: 'R1:v0、R2:v0' }); assert.match(await row.innerText(), /Critical[\s\S]*前の版の要求を根拠にした設計がある/); assert.doesNotMatch(await row.innerText(), /なし$/);
  const t = await main.innerText(); assert.match(t, /設計に重大な指摘あり/); assert.doesNotMatch(t, /重大な指摘なし/); assert.doesNotMatch(await main.locator('tr', { hasText: '内容のない設計' }).innerText(), /✓/);
}));

test('力量診断: 評価者と評価日がそろうまで登録せず、ほかの役割の評価済みには写さない', () => withState(make((p) => { for (const id of ['QA-1', 'QA-2']) person(p, id, { levels: { R11: 1, R08: 1 }, evaluator: '評価者-1', assessedAt: '2026-01-15' }); }), async (app) => {
  const { page, go, mine, toast } = app; assert.equal(await rec(app), '出荷保留の勧告'); await go('skill'); await page.locator('#as-person').selectOption('QA-1'); await page.locator('#as-role').selectOption('R11'); const i = at('QA-1');
  for (const k of LEVELS) await pickAspect(page, i, k, '審査'); await page.getByRole('button', { name: 'この段階で登録する' }).click(); await toast.filter({ hasText: '評価者を入力してから登録する' }).waitFor(); assert.equal((await mine()).people[i].levels.R11, 1);
  await fill(page, `f-people-${i}-assess-R11-evaluator`, '評価者-9'); await page.getByRole('button', { name: 'この段階で登録する' }).click(); await toast.filter({ hasText: '評価日を入力してから登録する' }).waitFor(); assert.equal((await mine()).people[i].levels.R11, 1);
  assert.match(await page.locator('#as-proof').innerText(), /評価者と評価日が必要/);
  await fill(page, `f-people-${i}-assess-R11-assessedAt`, '2026-04-01'); assert.equal(await page.locator('#as-proof').count(), 0); await page.getByRole('button', { name: 'この段階で登録する' }).click(); await toast.filter({ hasText: '第3段階で登録した' }).waitFor();
  const q = (await mine()).people[i]; assert.deepEqual([q.levels.R11, q.levels.R08, q.evaluator, q.assessedAt, q.assess.R11.evaluator], [3, 1, '評価者-1', '2026-01-15', '評価者-9']);
}));

test('力量診断: 途中で要員IDを直しても同じ人に記録し、消えた要員は選び直させる', () => withState(make(), async ({ page, go, mine, main }) => {
  await go('skill'); await page.locator('#as-person').selectOption('QA-2'); await page.locator('#as-role').selectOption('R11'); const i = at('QA-2'); await pickAspect(page, i, 'premise', '単独');
  await page.evaluate(() => document.querySelectorAll('details').forEach((d) => { d.open = true; })); await fill(page, `f-people-${i}-id`, 'QA-9'); assert.equal(await page.locator('#as-person').inputValue(), 'QA-9');
  for (const k of LEVELS.slice(1)) await pickAspect(page, i, k, '単独'); const l = (await mine()).people; assert.deepEqual(l[i].assess.R11, five('単独')); assert.equal(l.filter((x) => x.assess).length, 1);
  await page.evaluate(([k, n]) => { const s = JSON.parse(localStorage.getItem(k)); s.projects[0].people.splice(n, 1); const v = JSON.stringify(s); const old = localStorage.getItem(k); localStorage.setItem(k, v); window.dispatchEvent(new StorageEvent('storage', { key: k, oldValue: old, newValue: v })); }, [KEY, i]);
  await main.getByText('選んでいた要員 QA-9 は一覧にない').waitFor(); assert.equal(await page.locator('[id^="f-people-"][id$="-assess-R11-premise"]').count(), 0);
}));

test('別のタブで要員が減っても、書きかけの評価者は元の人に入り、消えた人の分は別人に入らない', async () => {
  for (const gone of ['TL-1', 'QA-1']) await withState(make(), async ({ page, context, go, mine, toast }) => {
    await go('skill'); await page.locator('#as-person').selectOption('QA-1'); await page.locator('#as-role').selectOption('R11'); await page.locator(`[id="f-people-${at('QA-1')}-assess-R11-evaluator"]`).fill('EV');
    const other = await context.newPage(); await other.goto(page.url()); await other.waitForSelector('main h1'); await other.evaluate(([k, id]) => { const s = JSON.parse(localStorage.getItem(k)); s.projects[0].people = s.projects[0].people.filter((x) => x.id !== id); localStorage.setItem(k, JSON.stringify(s)); }, [KEY, gone]);
    await page.waitForTimeout(200); await page.locator('main h1').click(); await page.waitForTimeout(200); const got = (await mine()).people.filter((x) => x.assess).map((x) => [x.id, x.assess.R11?.evaluator]);
    if (gone === 'TL-1') assert.deepEqual(got, [['QA-1', 'EV']]); else { assert.deepEqual(got, []); await toast.filter({ hasText: '記録していない' }).waitFor(); }
  });
});

test('事例: 台帳に登録した事例を消した後の新しい事例は、別の番号になり、台帳に加えられる', () => withState(make(), async ({ page, go, saved, mine }) => {
  const add = async (title, measure) => { await page.evaluate(() => document.querySelectorAll('details').forEach((d) => { d.open = true; })); await page.locator('#kb-title').fill(title); await page.locator('#kb-measure').fill(measure); await page.getByRole('button', { name: '追加する', exact: true }).click(); await page.waitForTimeout(120); };
  const card = (title) => page.locator('main article', { hasText: title }); await go('knowledge'); await add('旧い事例', '旧い対策'); await card('旧い事例').getByRole('button', { name: 'リスクに加える' }).click(); await card('旧い事例').getByRole('button', { name: '削除' }).click(); await page.waitForTimeout(120);
  await add('まったく別の事例', '別の対策'); assert.deepEqual((await saved()).cases.map((x) => x.id), ['KB-U02']); await card('まったく別の事例').getByRole('button', { name: 'リスクに加える' }).click(); await page.waitForTimeout(120); assert.deepEqual((await mine()).risks.filter((x) => x.caseId).map((x) => [x.caseId, x.title]), [['KB-U01', '旧い事例'], ['KB-U02', 'まったく別の事例']]);
  await add('まったく別の事例', '別の対策'); assert.equal((await saved()).cases.length, 1); await page.locator('.toast', { hasText: '同じ内容の事例が登録済み' }).waitFor();
}));

test('事例: 書きかけがあるときは「事例にする」で上書きしない', () => withState(make((p) => { p.requirements[0].text = '現行どおり、本人だけが予約を照会できる。他人の照会は拒否する。'; }), async ({ page, go, main, toast }) => {
  await go('knowledge'); await page.evaluate(() => document.querySelectorAll('details').forEach((d) => { d.open = true; })); await page.locator('#kb-title').fill('書きかけの題名'); await page.locator('#kb-cause').fill('長い原因の下書き'); await go('findings');
  const f = main.locator('[data-find]').first(); const key = await f.getAttribute('data-find'); await page.locator(`[data-find="${key}"][data-k="status"]`).selectOption('解消'); await page.waitForTimeout(100); await page.getByRole('button', { name: '事例にする' }).first().click();
  await toast.filter({ hasText: '書きかけの事例がある' }).waitFor(); assert.deepEqual([await page.locator('#kb-title').inputValue(), await page.locator('#kb-cause').inputValue()], ['書きかけの題名', '長い原因の下書き']);
  await page.locator('#kb-title').fill(''); await page.locator('#kb-cause').fill(''); await go('findings'); await page.getByRole('button', { name: '事例にする' }).first().click(); await page.waitForTimeout(150); assert.notEqual(await page.locator('#kb-title').inputValue(), ''); assert.notEqual(await page.locator('#kb-title').inputValue(), '書きかけの題名');
}));

test('事例: 番号に縦棒や引用符があっても、リスクと課題に加えられる', () => withState(make(), async ({ page, go, mine }) => {
  await go('knowledge'); const l = page.locator('main article', { hasText: '縦棒の事例' }); await l.getByRole('button', { name: 'リスクに加える' }).click(); await page.waitForTimeout(100); await l.getByRole('button', { name: '課題に加える' }).click(); await page.waitForTimeout(100);
  const p = await mine(); assert.deepEqual([p.risks, p.issues].map((x) => x.filter((r) => r.caseId).map((r) => r.caseId)), [['KB|1"<'], ['KB|1"<']]);
}, { cases: [{ id: 'KB|1"<', title: '縦棒の事例', cause: '因', measure: '策', section: '', tags: [], rules: [] }] }));
