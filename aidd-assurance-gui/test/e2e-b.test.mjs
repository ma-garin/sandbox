// 画面試験 TG16〜TG26 と TG28。期待値は quality/plan.json とガイドの計算例から取る。
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { open, closeBrowser } from './browser.mjs';

// 日本語のファイル名で保存できるよう、UTF-8 のロケールでブラウザを起動する
process.env.LANG = 'C.UTF-8'; process.env.LC_ALL = 'C.UTF-8';
after(closeBrowser);

const PY = process.env.PYTHON || '/tmp/claude-0/s/818495357631/scratchpad/venv/bin/python';
const ROOT = fileURLToPath(new URL('..', import.meta.url));
const fixture = (name) => fileURLToPath(new URL(`fixtures/${name}`, import.meta.url));
const py = (code, ...args) => execFileSync(PY, ['-I', '-c', code, ...args], { encoding: 'utf8' });
const KEY = 'aiddAssurance:state';

// ---- 画面操作の共通処理 ----
async function withPage(fn, opts) {
  const app = await open(opts);
  app.page.setDefaultTimeout(8000);
  try {
    await fn(app);
    assert.deepEqual(app.errors, [], '画面の例外がない');
    assert.deepEqual(app.network, [], '外部への通信がない');
  } finally { await app.close(); }
}
const main = (page) => page.locator('main');
const verdict = (page) => page.getByTestId('verdict').first().locator('strong').innerText().then((s) => s.replace(/^[✓✕!?–]\s*/, ''));
const toast = (page) => page.getByRole('status');
const waitToast = (page, text) => toast(page).filter({ hasText: text }).waitFor();
const until = async (fn, message) => { let last; for (let i = 0; i < 100; i += 1) { last = await fn(); if (last) return last; await new Promise((r) => setTimeout(r, 50)); } throw new Error(`時間切れ: ${message}`); };
const pick = async (page, name) => { await page.getByRole('combobox', { name: '案件', exact: true }).selectOption({ label: name }); await until(async () => (await page.locator('main .head p').count()) === 0 || (await page.locator('main .head p').innerText()).includes(name), '案件の切替え'); };
const FIRST = '図書館予約システム 認可改修（初回提出）';
const SECOND = '図書館予約システム 認可改修（再提出）';
const THIRD = '請求照合の自動化';
/** 指摘一覧の上段の件数（Critical, High, Medium, Low）。 */
async function counts(app) {
  await app.go('findings');
  const t = await app.page.locator('main .stat').allInnerTexts();
  return Object.fromEntries(t.map((s) => { const [k, v] = s.split(/\n+/); return [k, Number(v)]; }));
}
async function exportProject(app) {
  await app.go('data');
  const [d] = await Promise.all([app.page.waitForEvent('download'), app.page.getByRole('button', { name: '案件データを書き出す' }).click()]);
  return { text: readFileSync(await d.path(), 'utf8'), name: d.suggestedFilename() };
}
async function upload(app, files) {
  await app.go('import');
  await app.page.locator('input#files').setInputFiles(files);
}
const file = (name, content, mimeType = 'text/plain') => ({ name, mimeType, buffer: Buffer.isBuffer(content) ? content : Buffer.from(content, 'utf8') });
async function newProject(app) {
  await app.go('dash');
  await app.page.getByRole('button', { name: '案件を作る' }).click();
  await app.page.locator('main h1', { hasText: '案件データ' }).waitFor();
}
/** 取込み結果のカード（ファイル名の見出しを持つもの）。 */
const impCard = (page, name) => page.locator('main section').filter({ has: page.getByRole('heading', { name, exact: true }) });
/** 入力欄の値を読む。 */
const value = (page, label) => page.getByLabel(label, { exact: true }).inputValue();
const openFold = async (page, summary) => { const d = page.locator('details').filter({ has: page.locator('summary', { hasText: summary }) }); if (!(await d.evaluate((e) => e.open))) await d.locator('summary').click(); };
const docxText = (path) => py('import docx,sys\nd=docx.Document(sys.argv[1])\nprint("\\n".join([p.text for p in d.paragraphs]+[" | ".join(c.text for c in r.cells) for t in d.tables for r in t.rows]))', path);
const save = async (app, button) => {
  const [d] = await Promise.all([app.page.waitForEvent('download'), app.page.getByRole('button', { name: button, exact: true }).click()]);
  const path = join(mkdtempSync(join(tmpdir(), 'tg-')), d.suggestedFilename());
  await d.saveAs(path);
  return path;
};

// ---- TG16 ナレッジ ----
test('TG16 所見に対応する事例が出て、追加した事例を検索できる', () => withPage(async (app) => {
  const { page } = app;
  const card = (title) => page.locator('main article').filter({ has: page.getByRole('heading', { name: title, exact: true }) });
  // 対応の有無は、指摘一覧にある規則と突き合わせる
  await app.go('findings');
  assert.match(await main(page).innerText(), /TA-01/);
  await app.go('knowledge');
  const hit = card('全件合格の報告から必須試験が1件消えていた');
  assert.match(await hit.innerText(), /該当[\s\S]*TA-01/);
  const total = await page.locator('main article').count();

  await page.getByLabel('題名').fill('帳票の締め日がずれた事例ZQX');
  await page.getByLabel('原因').fill('締め日の定義が二つあった');
  await page.getByLabel('対策').fill('締め日の正本を一つにする');
  await page.getByLabel('分類（読点区切り）').fill('帳票');
  await page.getByLabel('対応する規則（例 TA-01）').fill('TA-01');
  await page.getByRole('button', { name: '追加する' }).click();
  await waitToast(page, '事例を追加した');
  assert.equal(await page.locator('main article').count(), total + 1);
  // 所見の規則に対応付けた事例は「該当」が付く
  assert.match(await card('帳票の締め日がずれた事例ZQX').innerText(), /該当[\s\S]*TA-01/);

  const search = page.getByLabel('事例を探す');
  await search.fill('ZQX');
  await until(async () => (await page.locator('main article').count()) === 1, '検索で1件');
  assert.equal(await page.locator('main article h3').innerText(), '帳票の締め日がずれた事例ZQX');
  await search.fill('どこにもない語句qqq');
  await until(async () => (await page.locator('main article').count()) === 0, '検索で0件');
  await page.reload(); await page.waitForSelector('main h1');
  await page.getByLabel('事例を探す').fill('締め日の正本');
  await until(async () => (await page.locator('main article').count()) === 1, '再読込み後も対策の語で見つかる');
}));

test('TG16 所見のない案件では事例に「該当」が付かない', () => withPage(async (app) => {
  await newProject(app);
  await app.go('knowledge');
  assert.equal(await app.page.locator('main article dt', { hasText: '該当' }).count(), 0);
  assert.match(await main(app.page).innerText(), /対応する事例 0件/);
}));

// ---- TG17・TG18 リリース判定 ----
test('TG17 保留の案件に出荷可の決裁を記録しても勧告は保留のまま、理由が空なら記録できない', () => withPage(async (app) => {
  const { page } = app;
  await app.go('release');
  assert.equal(await verdict(page), '出荷保留の勧告');
  assert.match(await main(page).innerText(), /決裁の記録なし/);
  await page.getByRole('combobox', { name: '決裁', exact: true }).selectOption('出荷可');
  await page.getByLabel('決裁者（役割）').fill('事業責任者');
  await page.getByRole('button', { name: '決裁を記録' }).click();
  await waitToast(page, '理由を入力する');
  assert.match(await main(page).innerText(), /決裁の記録なし/);
  assert.equal(await page.getByTestId('verdict').filter({ hasText: '勧告と異なる決裁' }).count(), 0);
  // 空白だけの理由も空とみなす
  await page.getByLabel('理由・再判定の条件').fill('   ');
  await page.getByRole('button', { name: '決裁を記録' }).click();
  assert.match(await main(page).innerText(), /決裁の記録なし/);

  await page.getByRole('combobox', { name: '決裁', exact: true }).selectOption('出荷可');
  await page.getByLabel('決裁者（役割）').fill('事業責任者');
  await page.getByLabel('理由・再判定の条件').fill('期日を優先し、翌週に再判定');
  await page.getByRole('button', { name: '決裁を記録' }).click();
  await waitToast(page, '決裁を記録した');
  assert.equal(await verdict(page), '出荷保留の勧告');
  const diff = page.getByTestId('verdict').filter({ hasText: '勧告と異なる決裁' });
  assert.match(await diff.innerText(), /出荷保留の勧告[\s\S]*出荷可[\s\S]*事業責任者[\s\S]*期日を優先し/);
  const row = main(page).getByRole('row').filter({ hasText: '期日を優先し' });
  assert.match(await row.innerText(), /出荷可[\s\S]*事業責任者[\s\S]*出荷保留の勧告/);

  await page.reload(); await page.waitForSelector('main h1');
  assert.equal(await verdict(page), '出荷保留の勧告');
  assert.equal(await page.getByTestId('verdict').filter({ hasText: '勧告と異なる決裁' }).count(), 1);
  await app.go('dash');
  assert.match(await main(page).getByRole('row').filter({ hasText: FIRST }).innerText(), /出荷保留の勧告/);
}));

test('TG18 全条件がそろったPJ-LIB2は出荷可の勧告になる', () => withPage(async (app) => {
  const { page } = app;
  await pick(page, SECOND);
  await app.go('release');
  assert.equal(await verdict(page), '出荷可の勧告');
  assert.match(await page.getByTestId('verdict').first().innerText(), /13\/13件（100%）[\s\S]*不成立 0、未確認 0/);
  const rows = page.locator('main section').filter({ has: page.getByRole('heading', { name: '出荷条件' }) }).locator('tbody tr');
  assert.equal(await rows.count(), 10);
  assert.equal(await rows.filter({ hasText: /✓\s*成立/ }).count(), 10);
}));

// ---- TG19 ダッシュボード ----
test('TG19 3案件が一覧に出て、選ぶとその案件の画面へ移る', async () => {
  for (const [name, expected] of [[FIRST, '出荷保留の勧告'], [SECOND, '出荷可の勧告'], [THIRD, null]]) {
    await withPage(async (app) => {
      const { page } = app;
      await app.go('dash');
      const rows = main(page).locator('table tbody tr');
      assert.equal(await rows.count(), 3);
      for (const n of [FIRST, SECOND, THIRD]) assert.equal(await rows.filter({ hasText: n }).count(), 1);
      const text = await rows.filter({ hasText: name }).innerText();
      if (expected) assert.match(text, new RegExp(expected));
      await page.getByRole('button', { name, exact: true }).click();
      await page.locator('main h1', { hasText: 'PMOエージェント' }).waitFor();
      assert.match(await page.locator('main .head p').innerText(), new RegExp(`^${name.replace(/[（）]/g, '.')}`));
      assert.equal(await page.getByRole('combobox', { name: '案件', exact: true }).locator('option:checked').innerText(), name);
      if (expected) assert.equal(await verdict(page), expected);
    });
  }
});

// ---- TG20 報告書 ----
test('TG20 4種の報告書を作成・保存でき、確認できていない事項と判定の限界が書かれる', () => withPage(async (app) => {
  const { page } = app;
  await app.go('report');
  const paper = page.getByRole('article');
  for (const kind of ['PMO診断報告書', '経営向け報告書', '顧客向け監査報告書', '週次報告書']) {
    await page.getByRole('button', { name: kind, exact: true }).click();
    await paper.getByRole('heading', { level: 1, name: kind }).waitFor();
    for (const h of ['確認できていない事項', '判定の限界']) assert.equal(await paper.getByRole('heading', { name: h }).count(), 1, `${kind}: ${h}`);
    const shown = await paper.innerText();
    assert.match(shown, /欠測・不明は合格に数えていない/);
    assert.match(shown, /出荷保留の勧告/);

    const md = readFileSync(await save(app, 'Markdown'), 'utf8');
    assert.match(md, new RegExp(`^# ${kind}\n`));
    const unknown = md.split('## 確認できていない事項')[1].split('## 判定の限界')[0];
    assert.match(unknown, /\| (試験|関門|診断|ハーネス|遮断試験) \|/, `${kind}: 未確認の行がある`);
    assert.equal((md.split('## 判定の限界')[1].match(/^- /gm) || []).length, 4);

    const path = await save(app, 'Word');
    assert.match(path, /\.docx$/);
    const doc = docxText(path);
    for (const s of [kind, '確認できていない事項', '判定の限界', '欠測・不明は合格に数えていない', '出荷保留の勧告']) assert.ok(doc.includes(s), `${kind} の docx に ${s}`);
  }
}));

// ---- TG21 取込み ----
test('TG21 xlsx（ふりがな・日付・結合セル・複数シート）を取り込む', async () => {
  for (const name of ['tests.xlsx', 'tests-shared.xlsx']) {
    await withPage(async (app) => {
      const { page } = app;
      await newProject(app);
      await upload(app, fixture(name));
      const card = impCard(page, name);
      await card.waitFor();
      assert.equal(await card.getByRole('heading', { level: 3 }).count(), 2);
      assert.doesNotMatch(await card.innerText(), /ヨヤク/);
      await card.getByRole('button', { name: '必須試験の一覧に取り込む' }).click();
      await waitToast(page, '2件を取り込んだ');
      await card.getByRole('button', { name: '試験結果に取り込む' }).click();
      await until(async () => (await toast(page).innerText()).includes('試験結果 2件'), '試験結果の取込み');
      await app.go('audit');
      await openFold(page, '必須試験の一覧');
      assert.equal(await value(page, '必須試験の一覧1行目 確認内容'), '予約照会');
      assert.equal(await value(page, '必須試験の一覧2行目 要求ID'), 'REQ-02');
      await openFold(page, '試験結果（');
      assert.equal(await value(page, '試験結果1行目 実行日'), '2026-04-06');
      assert.equal(await value(page, '試験結果2行目 実行日'), '2026-04-07');
      assert.equal(await value(page, '試験結果1行目 結果'), 'pass');
      assert.equal(await value(page, '試験結果2行目 結果'), 'fail');
      assert.equal(await value(page, '試験結果2行目 対象版'), 'APP-17');
    });
  }
});

test('TG21 python-docx で作った docx の要求と結合セルのある表を取り込む', () => withPage(async (app) => {
  const { page } = app;
  await newProject(app);
  await upload(app, fixture('requirements.docx'));
  const card = impCard(page, 'requirements.docx');
  await card.getByRole('button', { name: '選んだ文を要求に追加' }).waitFor();
  assert.equal(await card.getByRole('checkbox').count(), 2);
  await card.getByRole('button', { name: '不具合に取り込む' }).click();
  await waitToast(page, '2件を取り込んだ');
  await card.getByRole('button', { name: '選んだ文を要求に追加' }).click();
  await page.locator('main h1', { hasText: '要求仕様レビュー' }).waitFor();
  assert.match(await main(page).innerText(), /利用者は貸出中の資料を一覧で確認することができる。[\s\S]*延滞がある利用者の新規予約は受け付けないこと。/);
  await app.go('gates');
  await openFold(page, '不具合（');
  assert.equal(await value(page, '不具合1行目 件名'), '返却日が表示されない');
  assert.equal(await value(page, '不具合2行目 重大度'), 'Low');
}));

test('TG21 md の要求を取り込む', () => withPage(async (app) => {
  const { page } = app;
  await newProject(app);
  await upload(app, file('req.md', '# 要求\n\n- 会員は自分の予約を取り消すことができる。\n- 取消し済みの予約は一覧に表示しないこと。\n', 'text/markdown'));
  await impCard(page, 'req.md').getByRole('button', { name: '選んだ文を要求に追加' }).click();
  await page.locator('main h1', { hasText: '要求仕様レビュー' }).waitFor();
  const text = await main(page).innerText();
  assert.match(text, /会員は自分の予約を取り消すことができる。/);
  assert.match(text, /取消し済みの予約は一覧に表示しないこと。/);
}));

for (const enc of ['utf-8', 'cp932']) {
  test(`TG21 csv（${enc === 'cp932' ? 'Shift_JIS' : 'UTF-8'}）の試験結果を取り込む`, () => withPage(async (app) => {
    const { page } = app;
    await newProject(app);
    const csv = '試験ID,結果,対象版,条件\r\nT01,合格,版一,条件甲\r\nT02,不合格,版一,条件甲\r\n';
    const bytes = Buffer.from(py('import sys,base64\nprint(base64.b64encode(sys.argv[1].encode(sys.argv[2])).decode())', csv, enc).trim(), 'base64');
    if (enc === 'cp932') assert.throws(() => new TextDecoder('utf-8', { fatal: true }).decode(bytes), 'UTF-8 ではないバイト列');
    await upload(app, file('result.csv', bytes, 'text/csv'));
    await impCard(page, 'result.csv').getByRole('button', { name: '試験結果に取り込む' }).click();
    await page.locator('main h1', { hasText: 'AIテスト監査' }).waitFor();
    await openFold(page, '試験結果（');
    assert.equal(await value(page, '試験結果1行目 対象版'), '版一');
    assert.equal(await value(page, '試験結果1行目 条件'), '条件甲');
    assert.equal(await value(page, '試験結果1行目 結果'), 'pass');
    assert.equal(await value(page, '試験結果2行目 結果'), 'fail');
  }));
}

test('TG21 JUnit XML を取り込む', () => withPage(async (app) => {
  const { page } = app;
  await newProject(app);
  const xml = '<?xml version="1.0"?><testsuite name="RUN-J1"><testcase name="T01 ok"/><testcase name="T02 ng"><failure message="x"/></testcase><testcase name="T03 er"><error/></testcase><testcase name="T04 sk"><skipped/></testcase></testsuite>';
  await upload(app, file('junit.xml', xml, 'application/xml'));
  const card = impCard(page, 'junit.xml');
  assert.match(await card.innerText(), /試験 4件（合格 1、不合格 1、実行エラー 1、スキップ 1）/);
  await card.getByLabel('対象版（必須）').fill('J-1');
  await card.getByLabel('対象版（必須）').press('Tab');
  await card.getByRole('button', { name: '試験結果に取り込む' }).click();
  await page.locator('main h1', { hasText: 'AIテスト監査' }).waitFor();
  await openFold(page, '試験結果（');
  for (const [i, id, st] of [[1, 'T01', 'pass'], [2, 'T02', 'fail'], [3, 'T03', 'error'], [4, 'T04', 'skipped']]) {
    assert.equal(await value(page, `試験結果${i}行目 試験ID`), id);
    assert.equal(await value(page, `試験結果${i}行目 結果`), st);
    assert.equal(await value(page, `試験結果${i}行目 対象版`), 'J-1');
  }
}));

test('TG21 json の案件データを取り込む', () => withPage(async (app) => {
  const { page } = app;
  const data = { schema: 'aidd-assurance/1', project: { id: 'PJ-J', name: 'JSON取込みの案件', candidateVersion: 'K-2' }, requirements: [{ id: 'REQ-J1', text: '利用者は明細を確認することができる。', version: 'v1', approvedBy: '責任者' }] };
  await upload(app, file('pj.json', JSON.stringify(data), 'application/json'));
  await impCard(page, 'pj.json').getByRole('button', { name: '案件として追加' }).click();
  await page.locator('main h1', { hasText: 'PMOエージェント' }).waitFor();
  assert.match(await page.locator('main .head p').innerText(), /JSON取込みの案件\s*対象版 K-2/);
  await app.go('spec');
  assert.match(await main(page).innerText(), /利用者は明細を確認することができる。/);
}));

test('TG21 ソースコードを取り込み、走査の指摘が指摘一覧に出る', () => withPage(async (app) => {
  const { page } = app;
  await newProject(app);
  await upload(app, file('test_sample.py', 'import pytest\n\n@pytest.mark.skip\ndef test_T01_a():\n    assert True\n'));
  const card = impCard(page, 'ソースコード 1ファイル');
  await card.getByRole('button', { name: '指摘を案件に反映' }).click();
  await page.locator('main h1', { hasText: '指摘一覧' }).waitFor();
  const text = await main(page).innerText();
  assert.match(text, /試験がスキップされている/);
  assert.match(text, /常に成功する確認がある/);
}));

test('TG21 書き出した指摘の Excel を openpyxl で開ける', () => withPage(async (app) => {
  const { page } = app;
  await app.go('findings');
  const path = await save(app, 'Excel');
  const out = JSON.parse(py('import openpyxl,sys,json\nwb=openpyxl.load_workbook(sys.argv[1])\nprint(json.dumps({s.title:[[c for c in r] for r in s.iter_rows(values_only=True)] for s in wb},ensure_ascii=False,default=str))', path));
  assert.deepEqual(Object.keys(out), ['指摘', '必須試験の照合', '関門', '指標']);
  const shown = await counts(app);
  assert.equal(out['指摘'].filter((r) => r[0] === 'Critical').length, shown.Critical);
  assert.equal(out['必須試験の照合'].length - 1, 13);
}));

// ---- TG22 読めないファイル ----
const good = () => readFileSync(fixture('tests.xlsx'));
const BROKEN = [
  ['途中で切れた.xlsx', () => good().subarray(0, 700), /開けない|展開できない/],
  ['中身が壊れた.xlsx', () => { const b = Buffer.from(good()); b.fill(0x55, 40, Math.floor(b.length / 2)); return b; }, /展開できない|壊れ|見つからない|シートがない|解釈できない/],
  ['文字だけ.xlsx', () => Buffer.from('これはExcelではない'), /開けない/],
  ['文法違反.json', () => Buffer.from('{"schema":"aidd-assurance/1",'), /JSONとして読めない/],
  ['形式違い.json', () => Buffer.from('{"name":"x","version":"1"}'), /対応していない/],
  ['一覧の型違い.json', () => Buffer.from('{"schema":"aidd-assurance/1","project":{"id":"PJ-LIB","name":"x"},"requirements":"abc"}'), /一覧の形式になっていない/],
];
for (const [name, make, reason] of BROKEN) {
  test(`TG22 ${name} は理由が表示され、案件データが変わらない`, () => withPage(async (app) => {
    const { page } = app;
    const before = (await exportProject(app)).text;
    const stored = await page.evaluate((k) => localStorage.getItem(k), KEY);
    await upload(app, file(name, make()));
    const alert = impCard(page, name).getByRole('alert');
    await alert.waitFor();
    assert.match(await alert.innerText(), reason);
    assert.equal(await impCard(page, name).getByRole('button', { name: /取り込む|追加/ }).count(), 0);
    assert.equal(await page.evaluate((k) => localStorage.getItem(k), KEY), stored);
    assert.equal((await exportProject(app)).text, before);
  }));
}

// ---- TG23 保存と復元 ----
/** 案件の判定を画面から読み取る。 */
async function snapshot(app) {
  await app.go('release');
  const v = await page0(app).getByTestId('verdict').allInnerTexts();
  const rows = await page0(app).locator('main section').filter({ has: page0(app).getByRole('heading', { name: '出荷条件' }) }).locator('tbody tr').allInnerTexts();
  await app.go('gates');
  const gates = await page0(app).locator('main .steps a').allInnerTexts();
  return { v, rows, gates, counts: await counts(app) };
}
const page0 = (app) => app.page;

test('TG23 編集は再読込み後も残り、書き出したJSONを取り込むと判定が一致する', async () => {
  for (const sample of [FIRST, SECOND, THIRD]) {
    let exported; let want;
    await withPage(async (app) => {
      const { page } = app;
      await pick(page, sample);
      await app.go('data');
      await page.getByLabel('顧客').fill('編集後の顧客');
      await page.getByLabel('顧客').press('Tab');
      await app.go('gates');
      await page.getByRole('combobox', { name: /^G2-6 / }).selectOption('ng');
      await until(async () => (await page.getByRole('combobox', { name: /^G2-6 / }).inputValue()) === 'ng', '関門の変更');
      await page.waitForTimeout(100);
      const before = await snapshot(app);
      await page.reload(); await page.waitForSelector('main h1');
      await app.go('data');
      assert.equal(await value(page, '顧客'), '編集後の顧客');
      await app.go('gates');
      assert.equal(await page.getByRole('combobox', { name: /^G2-6 / }).inputValue(), 'ng');
      want = await snapshot(app);
      assert.deepEqual(want, before);
      exported = await exportProject(app);
    });
    await withPage(async (app) => {
      const { page } = app;
      await upload(app, file(exported.name, exported.text, 'application/json'));
      await impCard(page, exported.name).getByRole('button', { name: '案件として追加' }).click();
      await page.locator('main h1', { hasText: 'PMOエージェント' }).waitFor();
      assert.deepEqual(await snapshot(app), want, sample);
      assert.equal((await exportProject(app)).text, exported.text);
    });
  }
});

// ---- TG24 AIの所見 ----
const aiFile = (projectId) => file('ai.json', JSON.stringify({ schema: 'aidd-findings/1', projectId, generatedBy: 'openai', model: 'm', generatedAt: '2026-04-06T00:00:00Z', findings: [1, 2].map((n) => ({ feature: 'AI所見', ruleId: `AI-0${n}`, severity: 'Critical', title: `AI候補の所見その${n}`, target: `X-${n}`, evidence: '根拠', action: '是正', owner: 'QA', section: '', refs: [] })), brief: { headline: 'AIの要約見出し', decisions: [], unknowns: [] } }), 'application/json');

test('TG24 AIの所見は候補として並び、勧告と件数は変わらない', () => withPage(async (app) => {
  const { page } = app;
  const before = await counts(app);
  await app.go('release');
  const beforeV = await page.getByTestId('verdict').allInnerTexts();
  await upload(app, aiFile('PJ-LIB'));
  await impCard(page, 'ai.json').getByRole('button', { name: '候補として取り込む' }).click();
  await page.locator('main h1', { hasText: '指摘一覧' }).waitFor();
  const rows = main(page).locator('tbody tr').filter({ hasText: 'AI候補の所見' });
  assert.equal(await rows.count(), 2);
  assert.equal(await rows.filter({ hasText: '候補（AI）' }).count(), 2);
  assert.deepEqual(await counts(app), before);
  await app.go('release');
  assert.deepEqual(await page.getByTestId('verdict').allInnerTexts(), beforeV);
  // 対照: 人が採用した1件だけは件数に入る
  await app.go('findings');
  await page.getByRole('combobox', { name: 'AI候補の所見その1の状況' }).selectOption('採用');
  await until(async () => Number((await page.locator('main .stat').first().innerText()).split(/\n+/)[1]) === before.Critical + 1, '採用で1件増える');
}));

test('TG24 別案件のAI所見は取り込まない', () => withPage(async (app) => {
  const { page } = app;
  const before = (await exportProject(app)).text;
  await upload(app, aiFile('PJ-OTHER'));
  await impCard(page, 'ai.json').getByRole('button', { name: '候補として取り込む' }).click();
  await waitToast(page, '取り込まない');
  assert.equal((await exportProject(app)).text, before);
  await app.go('findings');
  assert.doesNotMatch(await main(page).innerText(), /AI候補の所見/);
}));

// ---- TG25 確定した所見 ----
test('TG25 確定した重大所見を却下・解消にしても勧告と件数は変わらず、担当と期限は残る', () => withPage(async (app) => {
  const { page } = app;
  const before = await counts(app);
  await app.go('release');
  const beforeV = await page.getByTestId('verdict').allInnerTexts();
  await app.go('findings');
  const row = main(page).locator('tbody tr').filter({ has: page.locator('.sev', { hasText: 'Critical' }) }).filter({ hasText: '確定' }).first();
  const title = await row.locator('b').first().innerText();
  const status = page.getByRole('combobox', { name: `${title}の状況` }).first();
  await page.getByLabel(`${title}の担当`).first().fill('担当甲');
  await page.getByLabel(`${title}の担当`).first().press('Tab');
  await page.getByLabel(`${title}の期限`).first().fill('2026-05-01');
  await page.getByLabel(`${title}の期限`).first().press('Tab');
  for (const s of ['却下', '解消']) {
    await app.go('findings');
    await status.selectOption(s);
    await until(async () => (await status.inputValue()) === s && (await main(page).innerText()).includes('確定した所見のため'), s);
    assert.deepEqual(await counts(app), before, s);
    await app.go('release');
    assert.deepEqual(await page.getByTestId('verdict').allInnerTexts(), beforeV, s);
  }
  await page.reload(); await page.waitForSelector('main h1');
  assert.deepEqual(await counts(app), before);
  assert.equal(await page.getByLabel(`${title}の担当`).first().inputValue(), '担当甲');
  assert.equal(await page.getByLabel(`${title}の期限`).first().inputValue(), '2026-05-01');
  assert.equal(await status.inputValue(), '解消');
}));

// ---- TG26 実行させない ----
test('TG26 要求本文とファイル名の script・onerror は実行されず文字として表示される', () => withPage(async (app) => {
  const { page } = app;
  const dialogs = [];
  page.on('dialog', (d) => { dialogs.push(d.message()); d.dismiss(); });
  const evil = '<script>window.__pwn=1</script><img src=x onerror="window.__pwn=2">は"翌日"までに通知する。';
  const name = '"><img src=x onerror=window.__pwn=3>.md';
  const clean = async (where) => {
    assert.equal(await page.evaluate(() => window.__pwn), undefined, where);
    assert.equal(await page.locator('#app img, #app script, #dialog img').count(), 0, where);
  };
  await app.go('spec');
  await page.getByLabel('追加する要求').fill(evil);
  await page.getByRole('button', { name: '追加して点検' }).click();
  await waitToast(page, '要求 1件');
  assert.ok((await main(page).innerText()).includes('<script>window.__pwn=1</script>'));
  await clean('要求仕様レビュー');
  await upload(app, file(name, `- ${evil}\n`));
  await impCard(page, name).waitFor();
  await clean('取込み');
  await impCard(page, name).getByRole('button', { name: '選んだ文を要求に追加' }).click();
  await page.locator('main h1', { hasText: '要求仕様レビュー' }).waitFor();
  await clean('取込み後');
  await upload(app, file('"><img src=x onerror=window.__pwn=4>.json', '<img src=x onerror=window.__pwn=5>'));
  await main(page).getByRole('alert').waitFor();
  await clean('読めないファイル');
  await app.go('data');
  await page.getByLabel('案件名').fill('<img src=x onerror=window.__pwn=6>');
  await page.getByLabel('案件名').press('Tab');
  await app.go('data');
  for (const v of ['dash', 'pmo', 'spec', 'audit', 'gates', 'release', 'findings', 'data', 'report']) { await app.go(v); await clean(v); }
  assert.ok((await main(page).innerText()).includes('<img src=x onerror=window.__pwn=6>'), '報告書に文字として出る');
  await page.waitForTimeout(300);
  await clean('最後');
  assert.deepEqual(dialogs, []);
}));

// ---- TG28 配布物 ----
test('TG28 ソースから作り直した index.html が配布物と一致する', () => {
  const out = execFileSync(process.execPath, ['build.mjs', '--check'], { cwd: ROOT, encoding: 'utf8' });
  assert.match(out, /^一致 /);
});
