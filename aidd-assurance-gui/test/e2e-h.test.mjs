// 画面試験 TG81・TG82・TG87・TG88。期待値は要求の文書と案件データから手で決め、画面の関数では求めない。
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { open, closeBrowser } from './browser.mjs';

after(closeBrowser);
const load = (name) => JSON.parse(readFileSync(new URL(`../data/${name}`, import.meta.url)));
const { base } = load('golden-add.json'); const catalog = load('catalog.json'); const KEY = 'aiddAssurance:state';
const make = (more = {}) => { const p = structuredClone({ ...base, ...more }); p.project = { ...p.project, id: 'PB', name: '案件A' }; return p; };
const withState = async (project, fn, more = {}) => {
  const app = await open(); const { page } = app; page.setDefaultTimeout(8000);
  const saved = () => page.evaluate((k) => JSON.parse(localStorage.getItem(k)), KEY);
  try {
    await app.go('spec'); await page.locator('#newReq').fill('準備'); await page.getByRole('button', { name: '追加して点検' }).click(); await page.waitForFunction((k) => localStorage.getItem(k), KEY);
    await page.evaluate(([k, p, m]) => { const s = JSON.parse(localStorage.getItem(k)); localStorage.setItem(k, JSON.stringify({ ...s, projects: [p], current: p.project.id, ...m })); }, [KEY, project, more]); await page.reload(); await page.locator('main h1').waitFor();
    await fn({ ...app, saved, main: page.locator('main') }); assert.deepEqual(app.errors, [], '画面の例外がない');
  } finally { await app.close(); }
};
const jsonFile = (name, data) => ({ name, mimeType: 'application/json', buffer: Buffer.from(typeof data === 'string' ? data : JSON.stringify(data)) });

// ---- 事例の書出しと読込み ----
const ownCase = (n, more = {}) => ({ id: `KB-U0${n}`, title: `持込みの事例${n}`, cause: `原因${n}`, measure: `対策${n}`, section: '2.22', tags: ['テスト監査'], rules: [`ZZ-0${n}`], ...more });
const pack = (cases) => ({ schema: 'aidd-cases/1', cases });
const core = (list) => (list ?? []).map(({ id, title, cause, measure, rules }) => ({ id, title, cause, measure, rules }));
const loadCases = async ({ page, go }, data, name = 'aidd-cases.json') => { await go('knowledge'); await page.locator('#cases-file').setInputFiles(jsonFile(name, data)); };
const told = (page, text) => page.getByText(text).first().waitFor();

test('TG81 追加した事例だけを書き出し、空の状態で読み込むと元の内容で現れ、重複は増えず、番号の衝突は付け直し、形式の違う行は断る', async () => {
  const own = [ownCase(1), ownCase(2)]; let text;
  await withState(make(), async ({ page, go }) => {
    await go('knowledge');
    const [d] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: '事例を書き出す' }).click()]);
    assert.equal(d.suggestedFilename(), 'aidd-cases.json'); text = readFileSync(await d.path(), 'utf8');
    const file = JSON.parse(text); assert.equal(file.schema, 'aidd-cases/1'); assert.deepEqual(core(file.cases), core(own), '同梱の事例を含めない');
  }, { cases: own });
  await withState(make(), async (app) => {
    const { page, saved, main } = app;
    await loadCases(app, text); await told(page, '事例 2件を加えた'); assert.deepEqual(core((await saved()).cases), core(own));
    for (const c of own) assert.match(await main.innerText(), new RegExp(c.title));
    await loadCases(app, text); await told(page, '同じ内容の 2件は飛ばした'); assert.deepEqual(core((await saved()).cases), core(own));
    // 1行目は同じ番号で内容違い、2行目は題名が空欄
    const changed = ownCase(1, { measure: '直した対策' });
    await loadCases(app, pack([changed, ownCase(3, { title: '' })]));
    await told(page, '1件は番号を付け直した'); await told(page, '1件は断った');
    await page.getByRole('alert').filter({ hasText: '2行目: 題名か対策が空欄' }).first().waitFor();
    assert.deepEqual(core((await saved()).cases), core([...own, { ...changed, id: 'KB-U03' }]));
  }, { cases: [] });
});

test('TG81 取込みの画面に同じファイルを置くと件数の表が出て、「事例に加える」で加わる', () => withState(make(), async ({ page, go, saved, main }) => {
  await go('import'); await page.setInputFiles('#files', jsonFile('aidd-cases.json', pack([ownCase(1)])));
  await page.getByRole('button', { name: '事例に加える' }).waitFor(); assert.ok(await main.locator('table').count() > 0, '件数の表');
  assert.deepEqual((await saved()).cases ?? [], [], '押すまで加わらない');
  await page.getByRole('button', { name: '事例に加える' }).click(); await told(page, '事例 1件を加えた'); assert.deepEqual(core((await saved()).cases), core([ownCase(1)]));
}, { cases: [] }));

test('TG81 追加した事例がないときは「書き出す事例がない」と出し、ファイルを保存しない', () => withState(make(), async ({ page, go }) => {
  let downloads = 0; page.on('download', () => { downloads += 1; });
  await go('knowledge'); await page.getByRole('button', { name: '事例を書き出す' }).click(); await told(page, '書き出す事例がない');
  await page.waitForTimeout(500); assert.equal(downloads, 0);
}, { cases: [] }));

test('TG81 JSONとして読めないファイルや schema の違うファイルを読み込んでも、登録済みの事例は変わらない', () => withState(make(), async (app) => {
  const { page, saved } = app; const before = (await saved()).cases;
  for (const [name, data] of [['broken.json', '{"schema":"aidd-cases/1","cases":['], ['other.json', { schema: 'aidd-cases/9', cases: [ownCase(2)] }]]) {
    await loadCases(app, data, name); await page.waitForTimeout(500); assert.deepEqual((await saved()).cases, before, name);
  }
  // 断った後も読込みは使え、断ったファイルの行は紛れ込まない
  await loadCases(app, pack([ownCase(3)])); await told(page, '事例 1件を加えた'); assert.deepEqual(core((await saved()).cases), core([ownCase(1), ownCase(3, { id: (await saved()).cases[1].id })])); assert.equal((await saved()).cases.length, 2);
}, { cases: [ownCase(1)] }));

// ---- 着手前に確かめる事例と台帳 ----
const rowsOf = async (saved, key) => (await saved()).projects[0][key] ?? [];
const startCard = (page) => page.locator('main section').filter({ has: page.getByRole('heading', { name: '着手前に確かめる事例' }) }).last();

test('TG82 事例を「リスクに加える」「課題に加える」で台帳へ写し、解消した指摘の「事例にする」で追加欄が開く', () => withState(make({ controlTests: [{ ...base.controlTests[0], outcome: 'done' }, base.controlTests[1]] }), async ({ page, go, saved }) => {
  const own = ownCase(1);
  await go('knowledge'); const item = startCard(page).locator('article').filter({ hasText: own.title });
  for (const [button, done, key, field, status] of [['リスクに加える', 'リスクに登録済み', 'risks', 'state', '未着手'], ['課題に加える', '課題に登録済み', 'issues', 'status', 'open']]) {
    await item.getByRole('button', { name: button }).click(); await item.getByRole('button', { name: done }).waitFor(); assert.equal(await item.getByRole('button', { name: done }).isDisabled(), true);
    // 状態の項目名は既存の台帳の形に合わせる
    const rows = await rowsOf(saved, key); assert.equal(rows.length, 1, key); assert.ok(rows[0].id);
    assert.deepEqual([rows[0].title, rows[0].measure, rows[0].caseId, rows[0][field]], [own.title, own.measure, own.id, status]);
  }
  // 解消を選べるのは規則の指摘。成立した禁止操作(K1)の指摘を使い、題名・是正・規則番号は指摘の行から読む
  await go('findings'); const row = page.locator('main tbody tr').filter({ has: page.locator('select option[value="解消"]') }).first(); await row.waitFor();
  assert.equal(await page.getByRole('button', { name: '事例にする' }).count(), 0, '解消していない指摘には出ない');
  const state = row.getByRole('combobox', { name: /の状況$/ }); const title = (await state.getAttribute('aria-label')).replace(/の状況$/, '');
  const [, body, action] = await row.evaluate((r) => [...r.cells].map((c) => c.innerText));
  const rule = body.trim().split('\n').at(-1).match(/[A-Z]{2}-\d+/)[0]; const measure = action.trim().split('\n')[0];
  await state.selectOption('解消');
  await page.getByRole('button', { name: '事例にする' }).click(); await page.locator('#kb-title').waitFor();
  assert.equal(await page.locator('#kb-title').inputValue(), title); assert.equal(await page.locator('#kb-measure').inputValue(), measure);
  assert.equal(await page.locator('#kb-rules').inputValue(), rule); assert.equal(await page.locator('#kb-cause').inputValue(), '');
  await page.locator('#kb-cause').fill('対象者の条件が要求にない'); await page.getByRole('button', { name: '追加する' }).click();
  await page.waitForFunction(([k, t]) => JSON.parse(localStorage.getItem(k)).cases?.some((c) => c.title === t), [KEY, title]);
}, { cases: [ownCase(1)] }));

test('TG82 ナレッジで同じ事例を続けて2回加えようとしても、台帳は1行のまま', () => withState(make(), async ({ page, go, saved }) => {
  const bundled = catalog.knowledge.find((c) => c.id === 'KB-01');
  await go('knowledge'); const item = page.locator('main article').filter({ hasText: bundled.title }).first();
  for (const [button, done, key] of [['リスクに加える', 'リスクに登録済み', 'risks'], ['課題に加える', '課題に登録済み', 'issues']]) {
    // 再描画の前に2回届いた場合も確かめる
    await item.getByRole('button', { name: button }).evaluate((b) => { b.click(); b.click(); });
    await item.getByRole('button', { name: done }).click({ force: true });
    assert.deepEqual((await rowsOf(saved, key)).map((r) => r.caseId), ['KB-01'], key);
  }
  await page.reload(); await page.locator('main h1').waitFor(); await go('knowledge'); await item.getByRole('button', { name: 'リスクに登録済み' }).waitFor();
  assert.equal(await item.getByRole('button', { name: 'リスクに加える' }).count(), 0);
}));

// ---- 監査報告書の確認結果の表 ----
const SECTIONS = ['AI利用の制御', '開発環境の備え', '人による審査', '協力会社の照合'];
const openReport = async ({ page, go }, kind) => { await go('report'); await page.getByRole('button', { name: kind, exact: true }).click(); const paper = page.locator('.paper'); await paper.getByRole('heading', { level: 1, name: kind }).waitFor(); return paper; };
/** 見出しから次の見出しまでの本文と表を取り出す。 */
const sectionOf = async (paper, title) => {
  await paper.getByRole('heading', { name: title, exact: true }).waitFor();
  return paper.evaluate((root, [name, names]) => {
    const heads = [...root.querySelectorAll('h1,h2,h3,h4,h5,h6')]; const i = heads.findIndex((h) => h.textContent.trim() === name);
    const next = heads.slice(i + 1).find((h) => names.includes(h.textContent.trim()) || h.tagName <= heads[i].tagName);
    const range = document.createRange(); range.setStartAfter(heads[i]); if (next) range.setEndBefore(next); else range.setEndAfter(root.lastChild);
    const part = range.cloneContents();
    return { text: part.textContent, tables: [...part.querySelectorAll('table')].map((t) => [...t.querySelectorAll('tr')].map((r) => [...r.cells].map((c) => c.textContent.trim()))) };
  }, [title, SECTIONS]);
};
const tableWith = (part, head) => { const t = part.tables.find((rows) => rows[0]?.some((c) => c.includes(head))); assert.ok(t, `「${head}」の列がある表`); return t; };
const rowOf = (table, ...keys) => { const r = table.slice(1).find((cells) => keys.some((k) => cells[0].includes(k))); assert.ok(r, `${keys[0]}の行`); return r; };
/** 件数の表は、項目が列に並ぶ形と行に並ぶ形のどちらでもよい。 */
const countOf = (part, word) => {
  for (const t of part.tables) {
    if (t[0].some((c) => c.includes('管理対象'))) continue;
    const col = t[0].findIndex((c) => c.includes(word)); if (col >= 0 && t[1] && /\d/.test(t[1][col])) return t[1][col].replace(/\s*件$/, '');
    const row = t.find((r) => r[0].includes(word)); if (row) return row[1].replace(/\s*件$/, '');
  }
  return assert.fail(`${word}の件数がない`);
};
const num = (cell) => cell.replace(/\s*件$/, '');

const vendor = (id, name, aiUsed, deliverables) => ({
  id, name, contract: { aiAllowed: true, tools: ['ToolA'], subcontract: '要承認', approvedSubs: [], training: false, retentionDays: 30, region: '国内', logs: true, deletion: true },
  declared: { aiUsed, tools: aiUsed ? ['ToolA'] : [] }, actual: { training: false, retentionDays: 30, region: '国内', logs: true, deletion: true }, subs: [],
  deliverables: Array.from({ length: deliverables }, (_, i) => ({ id: `DL-${id}-${i + 1}`, changeId: 'C1', version: 'V2', testReportVersion: 'V2', testedHash: 'h1', deliveredHash: 'h1', hasRequirementMap: true, hasBuildInfo: true, hasExecutionLog: true })),
});
const proven = { have: 'yes', tested: 'yes' };
const audited = () => make({
  // 禁止(deny)は base の K1(遮断) と追加3件で計画4、遮断2、成立1、不明1。許可の K2 は数えない
  controlTests: [...base.controlTests, { id: 'K3', kind: 'deny', outcome: 'done', logged: true, at: '2026-04-05' }, { id: 'K4', kind: 'deny', outcome: 'unknown', logged: true, at: '2026-04-05' }, { id: 'K5', kind: 'deny', outcome: 'denied', logged: true, at: '2026-04-05' }],
  // 実証済み/全体: 開発環境 HN-01,02 の 2/4（03 は用意だけ）、検証環境 05 の 1/4、復旧手段 09〜11 の 3/4、記録 0/2
  harness: { 'HN-01': proven, 'HN-02': proven, 'HN-03': { have: 'yes' }, 'HN-05': proven, 'HN-09': proven, 'HN-10': proven, 'HN-11': proven },
  changes: [...base.changes, { id: 'C2', title: '履歴の出力', reqIds: ['R1'], author: 'dev-02', reviewer: '', reviewedVersion: '', critical: false, controlChange: false, aiUsed: false, aiRunIds: [] }],
  vendors: [vendor('VD-1', 'A社', true, 1), vendor('VD-2', 'B社', true, 2), vendor('VD-3', 'C社', false, 0)],
  aiRuns: [...base.aiRuns, { ...base.aiRuns[0], id: 'AI-2', company: 'A社', user: 'a-01' }],
});

test('TG87 監査報告書の「確認済みの事実」に4つの表が、指摘のない行も含めて入力どおりに出る', () => withState(audited(), async (app) => {
  const paper = await openReport(app, '顧客向け監査報告書'); await paper.getByRole('heading', { name: '確認済みの事実' }).waitFor();
  const guard = await sectionOf(paper, 'AI利用の制御');
  assert.deepEqual(['計画', '遮断', '成立', '不明'].map((w) => countOf(guard, w)), ['4', '2', '1', '1']);
  const areas = tableWith(guard, '管理対象'); assert.equal(areas.length - 1, 9);
  for (const a of catalog.controlAreas) assert.equal(rowOf(areas, a.name, a.id)[1], '強制・実証済み', a.name);
  const ready = tableWith(await sectionOf(paper, '開発環境の備え'), '実証済み');
  for (const [group, ok, all] of [['開発環境', '2', '4'], ['検証環境', '1', '4'], ['復旧手段', '3', '4'], ['記録', '0', '2']]) assert.deepEqual(rowOf(ready, group).slice(1).map(num), [ok, all], group);
  const review = tableWith(await sectionOf(paper, '人による審査'), '審査者'); assert.equal(review.length - 1, 2);
  const c1 = rowOf(review, 'C1', '照会の認可'); assert.deepEqual(c1.slice(1, 4), ['dev-01', 'TL-1', 'V2']); assert.match(c1[4], /あり|はい|利用|使用/); assert.doesNotMatch(c1[4], /なし|未|いいえ|空欄/);
  const c2 = rowOf(review, 'C2', '履歴の出力'); assert.deepEqual(c2.slice(1, 4), ['dev-02', '空欄', '空欄']); assert.match(c2[4], /なし|いいえ|未使用|していない/);
  const vendors = tableWith(await sectionOf(paper, '協力会社の照合'), '申告'); assert.equal(vendors.length - 1, 3);
  for (const [name, declared, runs, items] of [['A社', /あり/, '1', '1'], ['B社', /あり/, '0', '2'], ['C社', /なし/, '0', '0']]) {
    const r = rowOf(vendors, name); assert.match(r[1], declared, name); assert.deepEqual([num(r[2]), num(r[3])], [runs, items], name); assert.ok(r[4], `${name}の判定`);
  }
  // B社は利用ありの申告に実行記録がなく、契約で記録の提出を求めている（VN-16 High）
  assert.match(rowOf(vendors, 'B社')[4], /不一致|受入保留/); assert.doesNotMatch(rowOf(vendors, 'A社')[4], /不一致|受入保留/);
}));

test('TG87 協力会社・変更・備え・遮断試験を消すと、それぞれの欄に「入力なし」と出る', () => withState(make({ vendors: [], changes: [], harness: {}, controlTests: [] }), async (app) => {
  const paper = await openReport(app, '顧客向け監査報告書');
  assert.match((await sectionOf(paper, 'AI利用の制御')).text, /遮断試験は入力なし/);
  for (const title of SECTIONS.slice(1)) assert.match((await sectionOf(paper, title)).text, /入力なし/, title);
}));

// ---- 投資対効果 ----
// 従来の総費用   = (160+60+20)人時 × 8,000円 + AI利用料0 + 追加整備費0        = 1,920,000円
// AI利用の総費用 = (100+90+30)人時 × 8,000円 + 150,000円 + 50,000円           = 1,960,000円
// 増えた費用     = AI利用料 + 追加整備費 = 200,000円
//   （golden の 3.5 は利用料 200,000円を単価 8,000円で割り、損益分岐を 25人時としている。事例 KB-06 は利用料と追加整備費を費用の増加とする）
// ROI            = (1,920,000 − 1,960,000) ÷ 200,000 = -20%
const cost = (after = {}) => ({ cost: { before: { accepted: 20, prepH: 160, reviewH: 60, fixH: 20, rate: 8000, ai: 0, other: 0 }, after: { accepted: 20, prepH: 100, reviewH: 90, fixH: 30, rate: 8000, ai: 150000, other: 50000, ...after } } });
const LABEL = '投資対効果（ROI）';
/** 見出し語を含む最小の要素から、値が入る所まで広げた文。 */
const roiText = async (scope) => {
  await scope.getByText(LABEL).first().waitFor();
  return scope.evaluate((root, label) => {
    let el = [...root.querySelectorAll('*')].find((e) => e.textContent.includes(label) && ![...e.children].some((c) => c.textContent.includes(label)));
    while (el !== root && !/%|不明/.test(el.textContent)) el = el.parentElement;
    return el.textContent.replace(/\s+/g, ' ');
  }, LABEL);
};
const bothRoi = async (app) => {
  await app.go('metrics'); const card = app.main.locator('.card').filter({ has: app.page.getByRole('heading', { name: 'AI利用の費用と効果' }) }).last();
  const metrics = await roiText(card); const paper = await openReport(app, '経営向け報告書'); return [metrics, await roiText(paper)];
};

test('TG88 メトリクス管理と経営向け報告書に、同じ「投資対効果（ROI）」の値と式が出る', () => withState(make({ metrics: cost() }), async (app) => {
  for (const text of await bothRoi(app)) { assert.match(text, /[-−]20\s*%/); assert.match(text, /1,920,000[^÷]*1,960,000[^÷]*÷[^0-9]*200,000/); }
}));

test('TG88 AI利用料を空欄にすると、両方が「不明」と足りない項目の名前になる', async () => {
  for (const ai of ['', undefined]) {
    await withState(make({ metrics: cost({ ai }) }), async (app) => {
      for (const text of await bothRoi(app)) { assert.match(text, /不明/); assert.match(text, /利用料/); assert.doesNotMatch(text, /\d\s*%/); }
    });
  }
});
