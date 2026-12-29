// AIの分析との受渡し（N35・N41）。fixtures/ai-result.json は、GUI版が書き出したファイルを OpenAI API版に渡し、模擬サーバーで作った結果
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { open, closeBrowser } from './browser.mjs';
import { sha256, canonical } from '../src/lib/hash.js';
import * as AI from '../src/mod/aifindings.js';
import * as IO from '../src/io.js';
import { makeSamples } from '../src/samples.js';

const CAT = JSON.parse(readFileSync(new URL('../data/catalog.json', import.meta.url)));
const RESULT = JSON.parse(readFileSync(new URL('./fixtures/ai-result.json', import.meta.url), 'utf8'));
const sample = (id) => makeSamples(CAT).find((p) => p.project.id === id);
const file = (name, data) => ({ name, mimeType: 'application/json', buffer: Buffer.from(typeof data === 'string' ? data : JSON.stringify(data)) });
const main = (page) => page.locator('main');
const withPage = async (run, options) => { const app = await open(options); try { await run(app); assert.deepEqual(app.errors, []); assert.deepEqual(app.network, []); } finally { await app.close(); } };
const read = async (app, name, data) => { await app.go('ai'); await app.page.locator('#ai-file').setInputFiles(file(name, data)); };
const saved = async (app, button) => { const [d] = await Promise.all([app.page.waitForEvent('download'), main(app.page).getByRole('button', { name: button }).click()]); return { name: d.suggestedFilename(), text: readFileSync(await d.path(), 'utf8') }; };
after(closeBrowser);

test('N35: ハッシュの計算が標準の実装と一致する', () => {
  for (const s of ['', 'abc', 'あ'.repeat(200), 'x'.repeat(55), 'x'.repeat(56), 'x'.repeat(64)]) assert.equal(sha256(s), createHash('sha256').update(s).digest('hex'));
  assert.equal(canonical({ b: 1, a: [1.5, null, 'あ'], c: undefined }), '{"a":[1.5,null,"あ"],"b":1}');
});

test('N35: 案件データのハッシュが Python版と一致する', () => {
  const root = fileURLToPath(new URL('../../aidd-assurance-openai/', import.meta.url));
  const code = 'import json,sys\nfrom common.handoff import input_hash\nsys.stdin.reconfigure(encoding="utf-8")\nprint(input_hash(json.load(sys.stdin)))';
  for (const p of [...makeSamples(CAT), { b: -0.000025, a: [1e-7, 1.5, 1e21, 0.1 + 0.2, 12345678901234], z: 'a\n"\\\u007f😀', aiFindings: [1], history: { log: [1] }, snapshots: [1], evidence: [1], meetings: [1], reportSettings: { lang: 'en' }, standardsRecords: { a: 1 }, coverageWaivers: [1] }])
    assert.equal(execFileSync(process.env.PYTHON || 'python3', ['-c', code], { cwd: root, input: JSON.stringify(p), encoding: 'utf8', env: { ...process.env, PYTHONUTF8: '1' } }).trim(), AI.inputHash(p));
});

test('N35: 版・入力・モデル・指示文の違いをそれぞれ警告する', () => {
  const p = sample('PJ-LIB');
  assert.deepEqual(AI.versionWarnings(RESULT, p), []);
  // 判定にもAIにも渡さない記録だけの変化では、案件が変わったと言わない
  assert.deepEqual(AI.versionWarnings(RESULT, { ...p, history: { log: [{}] }, snapshots: [{}], evidence: [{}], meetings: [{}], reportSettings: { lang: 'en' }, standardsRecords: { 'jp-1': {} }, coverageWaivers: [{}] }), []);
  assert.notDeepEqual(AI.versionWarnings(RESULT, { ...p, issues: [] }), []);
  const warn = (change, project = p) => AI.versionWarnings({ ...RESULT, ...change }, project).join('\n');
  assert.match(warn({}, { ...p, project: { ...p.project, candidateVersion: 'APP-18' } }), /対象版は APP-17、いまの案件の候補版は APP-18/);
  assert.match(warn({}, { ...p, requirements: [] }), /案件データが変わっている/);
  assert.match(warn({ models: { requested: 'm-1', actual: ['m-2'] } }), /指定したモデル m-1 と違うモデル（m-2）/);
  assert.equal(warn({ models: { requested: 'm-1', actual: ['m-1-2026'] } }), '');
  const next = { ...p, aiReports: AI.withRecord(p, RESULT) };
  assert.equal(warn({}, next), '');
  assert.match(warn({ prompt: { hash: 'sha256:other' } }, next), /指示文の版が違う/);
  assert.match(warn({ target: undefined }), /対象版の記録がない/);
});

test('N35: 版の違う所見を取り込むと、画面に警告が出て残る', () => withPage(async (app) => {
  const { page } = app;
  await read(app, 'old.json', { ...RESULT, target: { ...RESULT.target, candidateVersion: 'APP-16' } });
  await main(page).getByRole('alert').filter({ hasText: '所見の対象版は APP-16、いまの案件の候補版は APP-17。版が違う。' }).waitFor();
  assert.match(await page.locator('.toast').innerText(), /警告が 1件/);
  await page.reload(); await page.waitForSelector('main h1');
  await main(page).getByRole('alert').filter({ hasText: '版が違う' }).waitFor();
  // 「取込み」の画面から選んだ場合も、取り込む前に警告が出る
  await app.go('import');
  await page.locator('#files').setInputFiles(file('old.json', { ...RESULT, target: { ...RESULT.target, candidateVersion: 'APP-16' } }));
  await main(page).getByRole('alert').filter({ hasText: '版が違う' }).waitFor();
  // 対照: 版が同じなら警告は出ない
  await read(app, 'same.json', RESULT);
  await page.waitForFunction(() => !document.querySelector('main [role=alert]'));
}));

test('N41: 1つのファイルを書き出し、1回の選択で所見と報告書を読む。手順は半分以下', () => withPage(async (app) => {
  const { page } = app;
  // 変更前の手順（README と画面の説明による）
  const before = ['「案件データ」の画面を開く', '「案件データを書き出す」を押す', 'コマンドを実行する', '出力先のフォルダを開く',
    '「取込み」の画面を開く', '所見データのファイルを選ぶ', '「候補として取り込む」を押す', '報告書のファイルを別に開く'];
  const steps = [];
  const step = async (name, run) => { steps.push(name); return run(); };
  await step('「AIの分析」の画面を開く', () => app.go('ai'));
  const out = await step('「AIへ渡すファイルを書き出す」を押す', () => saved(app, 'AIへ渡すファイルを書き出す'));
  assert.equal(out.name, 'PJ-LIB_APP-17_case.json');
  const sent = JSON.parse(out.text);
  assert.equal(sent.schema, 'aidd-handoff/1');
  assert.equal(sent.inputHash, RESULT.target.inputHash); // 見本の結果は、このファイルをコマンドに渡して作った
  await step('コマンドを実行する', async () => {});
  await step('「AIの結果を読む」で1つのファイルを選ぶ', () => page.locator('#ai-file').setInputFiles(file('PJ-LIB_APP-17_openai-result.json', RESULT)));
  await main(page).locator('.paper h1', { hasText: '品質保証・PMO報告書' }).waitFor();
  assert.ok(await main(page).locator('.paper', { hasText: '出荷保留の勧告' }).isVisible());
  assert.ok(steps.length <= before.length / 2, `${before.length}手順から${steps.length}手順`);
  assert.match(await main(page).innerText(), /合計/);
  await app.go('findings');
  assert.equal(await main(page).locator('tbody tr').filter({ hasText: '候補（AI）' }).count(), RESULT.findings.length);
}));

test('N41: AIなしの結果でも報告書を読め、別の案件の結果は断る', () => withPage(async (app) => {
  const { page } = app;
  await read(app, 'a.json', { ...RESULT, projectId: 'PJ-OTHER' });
  await page.locator('.toast', { hasText: '取り込まない' }).waitFor();
  assert.equal(await main(page).locator('.paper').count(), 0);
  await read(app, 'b.json', { ...RESULT, status: 'no-ai', reason: 'APIキー未設定', findings: [], brief: null, usage: null });
  await main(page).locator('.paper h1').waitFor();
  assert.match(await main(page).innerText(), /AIなし（APIキー未設定）/);
}));

test('N41: 記録は書き出して取り込み直しても残り、記録のない案件と壊れた記録でも止まらない', async () => {
  const p = sample('PJ-LIB');
  const next = { ...p, aiReports: AI.withRecord(p, RESULT) };
  const back = await IO.readFile('p.json', new TextEncoder().encode(JSON.stringify(next)));
  assert.deepEqual(back.projects[0].aiReports, next.aiReports);
  assert.equal(AI.handoff(next).text, AI.handoff(p).text);
  const root = fileURLToPath(new URL('../../aidd-assurance-openai/', import.meta.url));
  const code = 'import json,sys,tempfile,pathlib\nfrom assurance import analyze,load_catalog,load_project\nsys.stdin.reconfigure(encoding="utf-8")\nq=pathlib.Path(tempfile.mkdtemp())/"p.json"\nq.write_text(sys.stdin.read(),encoding="utf-8")\nprint(analyze(load_project(q),load_catalog())["release"]["recommendation"].encode("utf-8").hex())';
  const said = execFileSync(process.env.PYTHON || 'python3', ['-c', code], { cwd: root, input: JSON.stringify(next), encoding: 'utf8', env: { ...process.env, PYTHONUTF8: '1' } }).trim();
  assert.equal(Buffer.from(said, 'hex').toString('utf8'), '出荷保留の勧告');
  await withPage(async (app) => {
    const broken = { ...p, aiReports: { openai: null, adk: { warnings: 'x', models: 3, usage: { agents: [null, { agent: '<b>' }] }, report: 5 } } };
    await app.go('import');
    await app.page.locator('#files').setInputFiles(file('p.json', broken));
    await main(app.page).getByRole('button', { name: '案件として追加' }).click();
    await app.go('ai');
    await main(app.page).getByText('Google ADK版の結果').waitFor();
  });
});

for (const width of [360, 768, 1440])
  test(`N41: 幅${width}pxで横にはみ出さない`, () => withPage(async (app) => {
    await read(app, 'a.json', { ...RESULT, target: { ...RESULT.target, candidateVersion: 'APP-16' } });
    await main(app.page).locator('.paper h1').waitFor();
    assert.ok(await app.page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
  }, { width }));
