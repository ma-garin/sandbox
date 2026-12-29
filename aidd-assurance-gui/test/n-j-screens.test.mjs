// 画面だけで起きた不具合の再現試験。既存の試験では、その不具合を直接確かめられないものを置く。
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { open, closeBrowser } from './browser.mjs';

after(closeBrowser);

test('DEF-20 再現: 要求レビューの画面で、指摘のある要求を「点検規則に該当なし」と示さない', async () => {
  const s = await open({ hash: '#spec' });
  await s.go('spec');
  const cards = await s.page.locator('main .req').evaluateAll((l) => l.map((x) => ({ id: x.querySelector('h3').textContent.trim().split(/\s/)[0], clear: x.textContent.includes('点検規則に該当なし') })));
  const flagged = Number((await s.page.locator('main').innerText()).match(/要求 (\d+)件のうち (\d+)件に指摘/)[2]);
  assert.ok(flagged > 0 && cards.length > flagged, `指摘 ${flagged}件、要求 ${cards.length}件`);
  assert.equal(cards.filter((x) => !x.clear).length, flagged);
  await s.close();
});

test('DEF-35 再現: 不明の領域があるとき、破綻の兆候なしとも、必要な役割は充足とも示さない', async () => {
  const s = await open({ hash: '#import' });
  // リスクの台帳だけがあり、納期・品質・費用・検証能力の記録がない。必要な役割も登録していない
  const project = { schema: 'aidd-assurance/1', project: { id: 'PJ-J', name: '記録の少ない案件', asOf: '2026-04-20' }, risks: [{ id: 'K1', title: '要員の離任', probability: 10, owner: 'PM-1', trigger: '応答の遅れ', deadline: '2026-06-01', intolerable: false }], people: [{ id: 'QA-1', levels: { R11: 3 }, hours: { R11: 8 }, assigned: ['R11'] }] };
  await s.page.setInputFiles('#files', { name: 'a.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(project)) });
  await s.page.getByRole('button', { name: '案件として追加' }).click();
  await s.page.waitForFunction(() => document.querySelector('#project')?.selectedOptions[0]?.textContent.includes('記録の少ない案件'));
  await s.go('risk');
  const risk = await s.page.getByTestId('verdict').first().innerText();
  assert.match(risk, /不明/);
  assert.doesNotMatch(risk, /兆候なし/);
  await s.go('skill');
  assert.doesNotMatch(await s.page.locator('main').innerText(), /必要な役割は充足/);
  await s.close();
});

const { base } = JSON.parse(readFileSync(new URL('../data/golden-add.json', import.meta.url)));
const KEY = 'aiddAssurance:state';
const start = async (p) => {
  const s = await open();
  await s.page.evaluate(([k, x]) => localStorage.setItem(k, JSON.stringify({ v: 1, projects: [x], current: x.project.id, cases: [] })), [KEY, { ...p, project: { ...p.project, id: 'PB', name: '案件A' } }]);
  await s.page.reload();
  await s.page.waitForSelector('main h1');
  const verdict = async () => {
    await s.go('release');
    return (await s.page.locator('main').innerText()).match(/出荷保留の勧告|出荷可の勧告/)[0];
  };
  return { ...s, verdict };
};
const ai = (status, findings) => ({ name: `${status}.json`, mimeType: 'application/json', buffer: Buffer.from(JSON.stringify({ schema: 'aidd-findings/1', projectId: 'PB', generatedBy: 'adk', model: 'm', generatedAt: '2026-04-06T00:00:00Z', status, findings, brief: { headline: '要約', decisions: [], unknowns: [] } })) });

test('DEF-112 再現: AIを実行できていない空の所見データを取り込んでも、採用した重大な所見が消えず、勧告が出荷可に変わらない', async () => {
  const s = await start(base);
  const adopt = s.page.getByRole('button', { name: '候補として取り込む' });
  await s.go('import');
  await s.page.setInputFiles('#files', ai('done', [{ feature: 'AI所見', ruleId: 'AI-01', severity: 'Critical', title: '他人の履歴が見える', target: '対象A', evidence: '根拠A', action: '是正', owner: 'QA', section: '', question: '', refs: [] }]));
  await adopt.first().click();
  await s.go('findings');
  await s.page.getByRole('combobox', { name: '他人の履歴が見えるの状況' }).selectOption('採用');
  assert.equal(await s.verdict(), '出荷保留の勧告');
  await s.go('import');
  await s.page.setInputFiles('#files', ai('skipped', []));
  const card = s.page.locator('main section, main article').filter({ hasText: 'skipped.json' }).last();
  await card.waitFor();
  const button = card.getByRole('button', { name: '候補として取り込む' });
  if (await button.count()) await button.click();
  await s.page.waitForTimeout(200);
  assert.equal(await s.verdict(), '出荷保留の勧告');
  await s.close();
});

test('DEF-193 再現: 表の欄に入力中に別のタブで行が減ったら、続けて押した削除で別の行を消さない', async () => {
  const more = ['R8', 'R9'].map((id) => ({ id, text: '甲', version: 'v1', approvedBy: 'x', critical: false }));
  const s = await start({ ...base, requirements: [...base.requirements, ...more] });
  await s.go('spec');
  await s.page.evaluate(() => document.querySelectorAll('details').forEach((d) => { d.open = true; }));
  await s.page.locator('[data-path="requirements.1.approvedBy"]').fill('別の人');
  const saved = () => s.page.evaluate((k) => JSON.parse(localStorage.getItem(k)), KEY);
  const state = await saved();
  const tab = await s.context.newPage();
  await tab.goto(s.page.url());
  await tab.evaluate(([k, v]) => localStorage.setItem(k, v), [KEY, JSON.stringify({ ...state, projects: state.projects.map((p) => ({ ...p, requirements: p.requirements.slice(1) })) })]);
  await tab.close();
  await s.page.waitForTimeout(200);
  await s.page.locator('[data-act="rowDel"][data-arg="requirements.2"]').click();
  await s.page.waitForTimeout(200);
  assert.deepEqual((await saved()).projects[0].requirements.map((r) => r.id), ['R2', 'R8', 'R9']);
  await s.close();
});
