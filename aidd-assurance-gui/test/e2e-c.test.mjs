// 画面試験 TG72〜TG78。期待値は quality/plan-add.json の要求の文から取る。
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { open, closeBrowser } from './browser.mjs';

process.env.LANG = 'C.UTF-8'; process.env.LC_ALL = 'C.UTF-8';
after(closeBrowser);
const FIRST = '図書館予約システム 認可改修（初回提出）'; const SECOND = '図書館予約システム 認可改修（再提出）';
const KEY = 'aiddAssurance:state'; const file = (name, text, mimeType = 'text/csv') => ({ name, mimeType, buffer: Buffer.from(text, 'utf8') });

async function withPage(fn, opts) {
  const app = await open(opts); app.page.setDefaultTimeout(8000);
  try { await fn(app); assert.deepEqual(app.errors, [], '画面の例外がない'); assert.deepEqual(app.network, [], '外部への通信がない'); } finally { await app.close(); }
}
const main = (page) => page.locator('main');
const card = (page, title) => page.locator('main section.card').filter({ has: page.getByRole('heading', { name: title }) });
const verdict = async (page) => (await page.getByTestId('verdict').first().locator('strong').innerText()).replace(/^[✓✕!?–]\s*/, '');
const pick = async (page, label) => { await page.getByRole('combobox', { name: '案件', exact: true }).selectOption({ label }); await page.waitForFunction((l) => document.querySelector('#project')?.selectedOptions[0]?.textContent === l, label); };
const until = async (fn, message) => { for (let i = 0; i < 100; i += 1) { if (await fn()) return; await new Promise((r) => { setTimeout(r, 50); }); } throw new Error(`時間切れ: ${message}`); };
const saved = (page) => page.evaluate((k) => { const s = JSON.parse(localStorage.getItem(k)); return s.projects.find((p) => p.project.id === s.current); }, KEY);
// 開いた状態が描き直しのあとも残るまで待つ
const unfold = async (page, id) => { for (let i = 0; i < 3; i += 1) { await page.evaluate((k) => { const d = document.getElementById(k); if (!d) throw new Error(`入力欄 ${k} がない`); d.open = true; return new Promise((r) => { requestAnimationFrame(() => setTimeout(r, 30)); }); }, `d-${id.replace(/\./g, '-')}`); } };
const put = async (page, path, value) => {
  const e = page.locator(`#f-${path.replace(/\./g, '-')}`); await e.waitFor({ state: 'visible' });
  if (await e.evaluate((x) => x.tagName === 'SELECT')) await e.selectOption(value); else { await e.fill(value); await e.press('Tab'); }
};

test('TG72 一覧を確定したあとに試験を削除すると差分と保留になり、承認者を入れて確定し直すと消える', () => withPage(async ({ page, go }) => {
  await pick(page, SECOND); await go('audit');
  const box = card(page, '必須一覧の確定'); const by = box.getByLabel('一覧の承認者');
  assert.match(await box.innerText(), /成立/); await go('release'); assert.equal(await verdict(page), '出荷可の勧告');
  // 承認者が空欄なら確定しない
  await go('audit'); await box.getByRole('button', { name: /確定し直す/ }).click(); await page.getByRole('status').filter({ hasText: '承認者を入力する' }).waitFor();
  assert.equal((await saved(page)).requiredBaseline.version, '1');
  const before = (await saved(page)).requiredTests; const gone = before[0].testId;
  await unfold(page, 'requiredTests'); await page.locator('#d-requiredTests').getByRole('button', { name: '削除' }).first().click();
  await until(async () => (await box.innerText()).includes('一覧から外れた'), '差分の表示');
  assert.ok((await box.innerText()).includes(gone)); await go('release'); assert.match(await verdict(page), /^出荷保留の勧告/); assert.match(await main(page).innerText(), new RegExp(gone));
  // 権限のない承認者では消えない
  await go('audit'); await by.fill('dev-01'); await box.getByRole('button', { name: /確定し直す/ }).click(); await until(async () => (await saved(page)).requiredBaseline.version === '2', '確定版2');
  assert.match(await box.innerText(), /不成立/); await go('release'); assert.match(await verdict(page), /^出荷保留の勧告/);
  await go('audit'); await by.fill('QA責任者'); await box.getByRole('button', { name: /確定し直す/ }).click(); await until(async () => (await saved(page)).requiredBaseline.version === '3', '確定版3');
  assert.match(await box.innerText(), /と一致/); assert.ok((await box.innerText()).includes(`${gone}@認可表v3 一覧から外れた`), '外した事実は履歴に残る');
  const now = await saved(page); assert.deepEqual(now.requiredBaseline.items.map((x) => x.testId), before.slice(1).map((x) => x.testId));
}));
for (const [name, label, change, what] of [['条件を変える', '条件', (page) => put(page, 'requiredTests.0.condition', '認可表v2'), /条件が/], ['重要を外す', '重要', (page) => put(page, 'requiredTests.0.critical', 'false'), /重要の指定が外れた/]]) test(`TG72 確定後に${name}と差分（${label}）が出て保留になる`, () => withPage(async ({ page, go }) => {
  await pick(page, SECOND); await go('audit'); await unfold(page, 'requiredTests'); await change(page);
  await until(async () => what.test(await card(page, '必須一覧の確定').innerText()), '差分'); await go('release'); assert.match(await verdict(page), /^出荷保留の勧告/);
}));

test('TG73 申告・識別値・切戻しに対象版が付き、対象版を変えると未確認に戻って前の版の番号が出る', () => withPage(async ({ page, go }) => {
  await pick(page, SECOND); await go('gates');
  const ids = ['G2-6', 'G3-2', 'G3-4', 'G3-9']; const row = (id) => main(page).locator('tbody tr').filter({ hasText: `${id}　` });
  // 入力し直した申告には、いまの対象版が付く
  await page.locator('[data-gate="G4a-1"][data-k="state"]').selectOption('ok'); await until(async () => (await saved(page)).gates['G4a-1']?.version === 'APP-17', '申告の版');
  await until(async () => (await row('G4a-1').innerText()).includes('記録の所在の記入がない'), '根拠のない申告は未確認');
  await page.locator('[data-gate="G4a-1"][data-k="note"]').fill('記録1'); await page.locator('[data-gate="G4a-1"][data-k="note"]').press('Tab'); await until(async () => (await row('G4a-1').innerText()).includes('APP-17 で確認'), '申告の版の表示');
  await unfold(page, 'release'); await put(page, 'release.deliverHash', 'e55b'); await put(page, 'release.deliverHash', 'e55a'); await put(page, 'release.rollbackTested', 'false'); await put(page, 'release.rollbackTested', 'true');
  let r = (await saved(page)).release; assert.deepEqual([r.hashVersion, r.rollbackVersion], ['APP-17', 'APP-17']);
  await go('data'); await put(page, 'project.candidateVersion', 'APP-18'); await go('gates');
  for (const id of [...ids, 'G4a-1']) { const t = await row(id).innerText(); assert.match(t, /未確認/, id); assert.match(t, /前の版（APP-17）/, id); }
  for (const id of ['G3-3', 'G3-6']) { const t = await row(id).innerText(); assert.match(t, /未確認/, id); assert.match(t, /前の版（APP-17）/, id); }
  await unfold(page, 'release'); assert.match(await page.getByTestId('madeAt').innerText(), /識別値: 前の版 APP-17.*切戻し: 前の版 APP-17/); await go('release'); assert.match(await verdict(page), /^出荷保留の勧告/);
  // 確かめ直すと、新しい対象版の確認になる
  await go('gates'); await page.locator('[data-gate="G3-2"][data-k="note"]').fill('QA判定票 QA-90'); await page.locator('[data-gate="G3-2"][data-k="note"]').press('Tab'); await until(async () => (await saved(page)).gates['G3-2'].note.includes('QA-90'), '根拠の書き直し');
  assert.match(await row('G3-2').innerText(), /前の版（APP-17）/, '根拠を書き直しただけでは、新しい版の確認にならない'); await row('G3-2').getByRole('button', { name: 'APP-18 でも確かめた' }).click();
  await until(async () => (await row('G3-2').innerText()).includes('APP-18 で確認'), '確かめ直し'); await unfold(page, 'release'); await put(page, 'release.testedHash', 'f001');
  r = (await saved(page)).release; assert.deepEqual([r.hashVersion, r.rollbackVersion], ['APP-18', 'APP-17']);
}));

// 追加した入力項目。一覧の行は標本の1行目を使う
const ADDED = [
  ['requirements', { 'requirements.0.pairReqIds': ['REQ-02、REQ-03', ['REQ-02', 'REQ-03']], 'requirements.0.pairReason': ['片方だけでよい', '片方だけでよい'] }],
  ['requiredTests', { 'requiredTests.0.basisRef': ['認可表 9行', '認可表 9行'], 'requiredTests.0.expectedBy': ['QA-1', 'QA-1'], 'requiredTests.0.expectedAt': ['2026-03-01', '2026-03-01'], 'requiredTests.0.reqVersion': ['v9', 'v9'] }],
  ['testResults', { 'testResults.0.source': ['dev', 'dev'] }],
  ['exemptions', { 'exemptions.0.version': ['APP-99', 'APP-99'], 'exemptions.0.due': ['2026-05-09', '2026-05-09'] }],
  ['samples', { 'samples.0.id': ['SM-9', 'SM-9'], 'samples.0.title': ['別の確認', '別の確認'], 'samples.0.trials': ['１，２００', 1200], 'samples.0.failures': ['3', 3], 'samples.0.allowRate': ['0.5', 0.5] }],
  ['defects', { 'defects.0.testId': ['T07', 'T07'], 'defects.0.reqId': ['REQ-02', 'REQ-02'], 'defects.0.changeId': ['CHG-042', 'CHG-042'], 'defects.0.escaped': ['true', true], 'defects.0.matured': ['false', false] }],
  ['aiRuns', { 'aiRuns.0.at': ['2026-04-01', '2026-04-01'] }], ['controlTests', { 'controlTests.0.at': ['2026-04-02', '2026-04-02'] }],
  ['risks', { 'risks.0.state': ['効果確認済み', '効果確認済み'], 'risks.0.verifiedBy': ['QA-2', 'QA-2'] }],
  ['capacityTypes', { 'capacityTypes.0.name': ['帳票', '帳票'], 'capacityTypes.0.items': ['7', 7], 'capacityTypes.0.hoursPerItem': ['1.5', 1.5], 'capacityTypes.0.hours': ['9', 9] }],
  ['scheduleTypes', { 'scheduleTypes.0.name': ['帳票', '帳票'], 'scheduleTypes.0.remaining': ['11', 11], 'scheduleTypes.0.weekly': ['3、4、5', [3, 4, 5]] }],
  ['wbs', { 'wbs.1.id': ['W9', 'W9'], 'wbs.1.title': ['別作業', '別作業'], 'wbs.1.days': ['4', 4], 'wbs.1.deps': ['W1', ['W1']], 'wbs.1.useSlot': ['false', false] }],
  ['testSlots', { 'testSlots.0.id': ['枠9', '枠9'], 'testSlots.0.start': ['16', 16], 'testSlots.0.readyBy': ['15', 15] }],
  ['people', { 'people.0.deputyUntil': ['2026-06-01', '2026-06-01'], 'people.0.weeklyHours': ['32', 32], 'people.0.evaluator': ['評価者甲', '評価者甲'], 'people.0.assessedAt': ['2026-02-02', '2026-02-02'], 'people.0.reassessDue': ['2027-02-02', '2027-02-02'] }],
  ['vendors', Object.fromEntries(['contract', 'actual'].flatMap((k) => [[`vendors.0.${k}.training`, ['true', true]], [`vendors.0.${k}.retentionDays`, ['45', 45]], [`vendors.0.${k}.region`, ['東京', '東京']], [`vendors.0.${k}.logs`, ['false', false]], [`vendors.0.${k}.deletion`, ['false', false]]]))],
  ['release.residualRisks', { 'release.residualRisks.0.refs': ['BUG-11、T05@認可表v3', ['BUG-11', 'T05@認可表v3']] }],
  ['aiPolicy', { 'aiPolicy.approvalId': ['AP-99', 'AP-99'], 'aiPolicy.approvedBy': ['GOV-1', 'GOV-1'], 'aiPolicy.validUntil': ['2026-12-01', '2026-12-01'], 'aiPolicy.changedAt': ['2026-03-03', '2026-03-03'] }],
  ['trend', { 'trend.before.escapedRate': ['2.5', 2.5], 'trend.after.escapedRate': ['4', 4] }],
  ['schedule', { 'schedule.dueDay': ['25', 25], 'schedule.opening': ['10', 10], 'schedule.newAccepted': ['16', 16], 'schedule.reopened': ['2', 2] }],
  ['retest', { 'retest.perDay': ['5', 5], 'retest.days': ['2', 2], 'retest.items': ['14', 14] }],
  ['progress', Object.fromEntries([['originalPlanned', 60], ['originalAccepted', 30], ['postponed', 5], ['added', 8], ['addedAccepted', 2]].map(([k, v]) => [`metrics.progress.${k}`, [String(v), v]]))],
  ['ops', { 'metrics.breakeven.reviewPerMonth': ['20', 20], 'metrics.breakeven.months': ['4', 4] }],
  ['slo', Object.fromEntries([['ops', 1000], ['target', 99], ['failed', 4], ['unknown', 1], ['longOps', 300], ['longFailed', 2], ['shortOps', 50], ['shortFailed', 1], ['alertRate', 6]].map(([k, v]) => [`metrics.slo.${k}`, [String(v), v]]))],
  ['expansion', { 'metrics.expansion.primaryMet': ['false', false], 'metrics.expansion.qualityWithin': ['true', true], 'metrics.expansion.capacityOk': ['true', true], ...Object.fromEntries([['matured', 12], ['maturedPlan', 15], ['unitTarget', 90000], ['items', 20], ['spent', 1900000]].map(([k, v]) => [`metrics.expansion.${k}`, [String(v), v]])) }],
];
const at = (o, path) => path.split('.').reduce((x, k) => x?.[k], o);
const VIEWS = ['dash', 'pmo', 'diag', 'spec', 'audit', 'gates', 'release', 'guard', 'harness', 'vendor', 'metrics', 'risk', 'skill', 'knowledge', 'findings', 'import', 'data', 'report'];
for (const width of [344, 690, 1280]) test(`TG74 追加した入力項目はすべて入力・保存・再読込でき、幅${width}で横にはみ出さない`, () => withPage(async ({ page, go }) => {
  await pick(page, FIRST); await go('data');
  // 値の保存は幅1280で全項目、狭い幅では全欄を開いたときの幅だけを確かめる
  if (width === 1280) {
    for (const [id, l] of ADDED) { await unfold(page, id); for (const [path, [raw]] of Object.entries(l)) await put(page, path, raw); }
    await page.reload(); await page.waitForSelector('main h1'); const p = await saved(page);
    for (const [, l] of ADDED) for (const [path, [, want]] of Object.entries(l)) assert.deepEqual(at(p, path), want, path);
    for (const [id, l] of ADDED) { await unfold(page, id); for (const path of Object.keys(l)) assert.notEqual(await page.locator(`#f-${path.replace(/\./g, '-')}`).inputValue(), '', path); }
  }
  for (const v of VIEWS) { await go(v); const over = await page.evaluate(() => { document.querySelectorAll('details').forEach((d) => { d.open = true; }); return document.documentElement.scrollWidth - innerWidth; }); assert.ok(over <= 0, `${v}: ${over}px`); }
}, { width, height: 800 }));

test('TG75 前の形式の案件を開いても止まらず、出荷可にならず、足りない記録の一覧が出る', () => withPage(async ({ page, go }) => {
  const old = readFileSync(fileURLToPath(new URL('fixtures/old-format.json', import.meta.url)), 'utf8');
  await go('import'); await page.locator('input#files').setInputFiles([file('old.json', old, 'application/json')]); await main(page).getByRole('button', { name: '案件として追加' }).click();
  await page.waitForFunction(() => document.querySelector('#project')?.selectedOptions[0]?.textContent === '前の形式の案件');
  for (const v of VIEWS) { await go(v); const t = await main(page).innerText(); assert.doesNotMatch(t, /この画面を表示できない|undefined|NaN|\[object/, v); }
  await go('release'); assert.match(await verdict(page), /^出荷保留の勧告/);
  const t = await card(page, /足りない記録（\d+件）/).innerText(); for (const w of ['必須一覧を確定した記録なし', '識別値を確かめた版の記録なし', '切戻しを確かめた版の記録なし', '判定した版の記録なし']) assert.ok(t.includes(w), w);
  await card(page, /足りない記録/).getByRole('button', { name: 'AIテスト監査へ' }).first().click(); await page.locator('main h1', { hasText: 'AIテスト監査' }).waitFor();
  const kept = await saved(page); assert.equal(kept.requiredBaseline, undefined, '開いただけで記録を作らない');
}));

test('TG76 報告書に対象外の一覧と一覧の確定の状態が出る', () => withPage(async ({ page, go }) => {
  await pick(page, FIRST); await go('report'); const seen = [];
  for (const b of await main(page).locator('[data-act="rep"]').all()) { await b.click(); seen.push(await page.locator('.paper').innerText()); }
  const t = seen.find((x) => x.includes('環境の準備が間に合わない')); assert.ok(t, '対象外の理由が出る報告書がある');
  for (const w of ['T10', 'dev-01', '2026-04-30', '重要の指定が外れた']) assert.ok(t.includes(w), w);
}));

test('TG77 追加した項目の列を持つCSVを取り込むと値が入り、読めない値は行番号付きで示される', () => withPage(async ({ page, go }) => {
  await pick(page, FIRST); await go('import');
  await page.locator('input#files').setInputFiles([file('必須試験.csv', '試験ID,確認内容,要求ID,条件,許可・拒否,期待値の根拠,重要,期待値の出典,期待値の承認者,承認日,根拠にした要求の版\nN01,境界の確認,REQ-01,認可表v3,拒否,仕様,はい,認可表 12行,業務責任者,2026/3/5,v3\nN02,別の確認,REQ-02,認可表v3,許可,仕様,はい,認可表 13行,業務責任者,来週,v3\n')]);
  await until(async () => /読めない値 1件[\s\S]*3行目[^\n]*来週/.test(await main(page).innerText()), '読めない値の表示');
  await main(page).getByRole('button', { name: '必須試験の一覧に取り込む' }).click(); await until(async () => (await saved(page)).requiredTests.some((x) => x.testId === 'N01'), '取込み');
  const l = (await saved(page)).requiredTests; const a = l.find((x) => x.testId === 'N01');
  assert.deepEqual([a.basisRef, a.expectedBy, a.expectedAt, a.reqVersion, a.critical], ['認可表 12行', '業務責任者', '2026-03-05', 'v3', true]);
  assert.ok(!l.find((x) => x.testId === 'N02').expectedAt, '読めない日付は空欄にする');
}));

test('TG78 却下は理由と判断者がそろうまで未処理に数え、要求の文が変わると未処理に戻る', () => withPage(async ({ page, go }) => {
  const high = async () => { await go('spec'); return Number((await page.getByTestId('verdict').innerText()).match(/未解決のCritical・High (\d+)件/)[1]); };
  await pick(page, FIRST); const before = await high(); assert.ok(before > 0);
  const f = await page.evaluate(() => { const s = [...document.querySelectorAll('main select[data-find^="RQ-"]')].find((x) => /Critical|High/.test(x.closest('tr').querySelector('.sev').textContent)); return s.dataset.find; });
  const cell = (k) => page.locator(`main [data-find="${f}"][data-k="${k}"]`).first(); const [, target] = f.split('|');
  await cell('status').selectOption('却下'); await cell('note').waitFor(); assert.equal(await high(), before, '理由も判断者もない');
  await cell('note').fill('業務側と確認済み'); await cell('note').press('Tab'); assert.equal(await high(), before, '判断者がない');
  await cell('by').fill('業務責任者'); await cell('by').press('Tab'); await until(async () => (await high()) === before - 1, '理由と判断者がそろう');
  await page.reload(); await page.waitForSelector('main h1'); assert.equal(await high(), before - 1, '再読込しても残る');
  // 要求の文が変わったら、判断をやり直す
  await unfold(page, 'requirements'); const i = (await saved(page)).requirements.findIndex((r) => r.id === target); const text = page.locator(`#f-requirements-${i}-text`);
  await text.fill(`${await text.inputValue()} 注記を足した。`); await text.press('Tab'); await until(async () => (await high()) >= before, '未処理に戻る'); assert.match(await main(page).innerText(), /判断したあとに要求が変わった/);
}));

test('TG77 要員と協力会社をCSVで取り込むと画面の一覧に入り、登録済みの納入物は残る', () => withPage(async ({ page, go }) => {
  await pick(page, FIRST); await go('import');
  await page.locator('input#files').setInputFiles([file('要員.csv', '要員ID,所属,段階,確保時間,担当する役割,評価者,評価日,再評価の期限\nQA-9,検証部門,"R11:3、R08:2",R11:8,R11,教育担当,2026/3/1,2027/3/1\n')]);
  await main(page).getByRole('button', { name: '要員に取り込む' }).waitFor(); const t = await main(page).innerText(); assert.match(t, /R11:3、R08:2/); assert.doesNotMatch(t, /\[object/);
  await main(page).getByRole('button', { name: '要員に取り込む' }).click(); await page.locator('main h1', { hasText: 'スキルマネジメント' }).waitFor();
  const q = (await saved(page)).people.find((x) => x.id === 'QA-9'); assert.deepEqual([q.levels, q.hours, q.assigned, q.assessedAt, q.reassessDue], [{ R11: 3, R08: 2 }, { R11: 8 }, ['R11'], '2026-03-01', '2027-03-01']);
  const kept = (await saved(page)).vendors.find((x) => x.id === 'VD-01').deliverables; assert.ok(kept.length); await go('import');
  await page.locator('input#files').setInputFiles([file('協力会社.csv', '番号,会社,契約: AI利用可,契約: 保持期間（日）,実設定: 保持期間（日）\nVD-01,A社,はい,30,60\n')]);
  await until(async () => /同じ番号の 1件は置き換わり/.test(await main(page).innerText()), '置き換えの注意'); await main(page).getByRole('button', { name: '協力会社に取り込む' }).click(); await page.locator('main h1', { hasText: '協力会社管理' }).waitFor();
  const v = (await saved(page)).vendors.find((x) => x.id === 'VD-01'); assert.deepEqual(v.deliverables, kept); assert.deepEqual([v.contract.retentionDays, v.actual.retentionDays], [30, 60]); assert.match(await main(page).innerText(), /契約と違う/);
}));
