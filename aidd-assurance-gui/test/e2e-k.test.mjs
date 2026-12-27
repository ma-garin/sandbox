// 修正の確認で見つかった誤りの再発防止（画面）。手順と期待は、審査の担当が書いた再現手順から取った。
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { open, closeBrowser } from './browser.mjs';

after(closeBrowser);
const { base } = JSON.parse(readFileSync(new URL('../data/golden-add.json', import.meta.url)));
const KEY = 'aiddAssurance:state';
const make = (fn) => {
  const p = structuredClone(base);
  p.project = { ...p.project, id: 'PB', name: '案件A' };
  return fn ? fn(p) || p : p;
};
const withState = async (project, fn, more = {}) => {
  const app = await open();
  const { page } = app;
  page.setDefaultTimeout(6000);
  const saved = () => page.evaluate((k) => JSON.parse(localStorage.getItem(k)), KEY);
  const mine = async () => (await saved()).projects[0];
  // 別のタブで保存した内容に置き換える
  const other = async (change) => {
    const s = await saved();
    change(s.projects[0]);
    const tab = await app.context.newPage();
    await tab.goto(page.url());
    await tab.evaluate(([k, v]) => localStorage.setItem(k, v), [KEY, JSON.stringify(s)]);
    await tab.close();
    await page.waitForTimeout(150);
  };
  try {
    await page.evaluate(([k, p, m]) => localStorage.setItem(k, JSON.stringify({ v: 1, projects: [p], current: p.project.id, cases: [], ...m })), [KEY, project, more]);
    await page.reload();
    await page.waitForSelector('main h1');
    const card = (t) => page.locator('main article', { hasText: t });
    await fn({ ...app, saved, mine, other, card, main: page.locator('main'), toast: page.locator('.toast') });
    assert.deepEqual(app.errors, [], '画面の例外がない');
  } finally {
    await app.close();
  }
};
const rec = async ({ go, main }) => {
  await go('release');
  return (await main.innerText()).match(/出荷保留の勧告（確認待ち）|出荷保留の勧告|出荷可の勧告/)[0];
};
const importCsv = async ({ page, go }, text, button, pre) => {
  await go('import');
  await page.locator('input#files').setInputFiles({ name: 'a.csv', mimeType: 'text/csv', buffer: Buffer.from(text) });
  await pre?.(page);
  await page.getByRole('button', { name: button }).click();
  await page.waitForTimeout(150);
};
const openAll = (page) => page.evaluate(() => document.querySelectorAll('details').forEach((d) => { d.open = true; }));

test('表の欄に入力したまま別のタブで行が減ったら、続けて押した「削除」は実行せず、入力は元の行に残す', () =>
  withState(
    make((p) => {
      p.requirements.push(...['R8', 'R9'].map((id) => ({ id, text: '甲', version: 'v1', approvedBy: 'x', critical: false })));
    }),
    async ({ page, go, other, mine, toast }) => {
      await go('spec');
      await openAll(page);
      await page.locator('[data-path="requirements.1.approvedBy"]').fill('別の人');
      await other((p) => { p.requirements = p.requirements.filter((r) => r.id !== 'R1'); });
      await page.locator('[data-act="rowDel"][data-arg="requirements.2"]').click();
      await toast.filter({ hasText: 'もう一度操作する' }).waitFor();
      assert.deepEqual((await mine()).requirements.map((r) => [r.id, r.approvedBy]), [['R2', '別の人'], ['R8', 'x'], ['R9', 'x']]);
      await openAll(page);
      await page.locator('[data-act="rowDel"][data-arg="requirements.1"]').click();
      await page.waitForTimeout(150);
      assert.deepEqual((await mine()).requirements.map((r) => r.id), ['R2', 'R9'], '2回目の操作は実行する');
    },
  ));
test('識別値の欄に入力したまま別のタブで結果が消えたら、古い勧告のまま決裁を記録しない', () =>
  withState(make(), async (app) => {
    const { page, other, mine, main, toast } = app;
    assert.equal(await rec(app), '出荷可の勧告');
    await openAll(page);
    await page.locator('#dec-by').fill('責任者');
    await page.locator('#dec-reason').fill('全条件が成立');
    await page.locator('#dec-result').selectOption({ index: 1 });
    await page.locator('[data-path="release.deliverHash"]').fill('zzz');
    await other((p) => { p.testResults = []; });
    await page.locator('form[data-form="decision"] button').click();
    await toast.filter({ hasText: 'もう一度操作する' }).waitFor();
    assert.equal((await mine()).release.decision?.by, base.release.decision?.by);
    assert.match(await main.innerText(), /出荷保留の勧告/);
  }));
test('関門の記録を入力中に別のタブで更新があっても、入力した文は残る', () =>
  withState(make(), async ({ page, go, other, mine }) => {
    await go('gates');
    await openAll(page);
    const note = page.locator('input[data-gate][data-k="note"],textarea[data-gate][data-k="note"]').first();
    const gate = await note.getAttribute('data-gate');
    await note.fill('議事録12を確認');
    await other((p) => { p.project.client = 'Z'; });
    await page.keyboard.press('Tab');
    await page.waitForTimeout(150);
    const p = await mine();
    assert.deepEqual([p.gates[gate].note, p.project.client], ['議事録12を確認', 'Z']);
  }));
test('残留リスクを別の内容に変えて取り込むと、前の内容への受容は残らず、出荷可に変わらない', () =>
  withState(make(), async (app) => {
    await importCsv(app, '番号,残留リスク,対応する不具合\nRR-1,個人情報の誤表示,B1\n', '残留リスクに取り込む', async (page) => {
      await page.locator('select[id^="map-"][id$="-target"]').selectOption({ label: '残留リスク' });
    });
    const x = (await app.mine()).release.residualRisks[0];
    assert.deepEqual([x.title, x.acceptedBy, x.due], ['個人情報の誤表示', '', '']);
    assert.equal(await rec(app), '出荷保留の勧告');
  }));
test('列がないときの「重要かどうか」の一括の選択は、同じ番号の行にも反映する', () =>
  withState(
    make((p) => {
      p.requirements.push({ id: 'R3', text: '一覧を並べ替えられる。', version: 'v1', approvedBy: '業務責任者', critical: false });
    }),
    async (app) => {
      const csv = '要求ID,要求\nR3,一覧を並べ替えられる。\n';
      await importCsv(app, csv, '要求に取り込む');
      assert.equal((await app.mine()).requirements[2].critical, false, '選ばなければ元の値');
      await importCsv(app, csv, '要求に取り込む', async (page) => { await page.locator('#imp-0-critical').selectOption('true'); });
      assert.deepEqual([(await app.mine()).requirements[2].critical, (await app.mine()).requirements[2].approvedBy], [true, '業務責任者']);
    },
  ));
test('番号の列がない表を続けて追加しても、先に取り込んだ行は残る', () =>
  withState(make(), async (app) => {
    for (const t of ['利用者は本を予約できる。', '管理者は本を削除できる。', '利用者は本を予約できる。']) await importCsv(app, `要求\n${t}\n`, '要求に取り込む');
    assert.deepEqual((await app.mine()).requirements.slice(2).map((r) => [r.id, r.text]), [['REQ-N2', '管理者は本を削除できる。'], ['REQ-N1', '利用者は本を予約できる。']]);
  }));
test('承認の列の「×」は、名前ではないと知らせ、出荷可にしない', () =>
  withState(make(), async (app) => {
    const { page, main } = app;
    const csv = `要件番号,要件内容,版数,承認,重要度\n${base.requirements.map((r) => `${r.id},"${r.text}",${r.version},×,高`).join('\n')}\n`;
    await importCsv(app, csv, '要求に取り込む', async () => { await main.getByText('×（名前ではないので、空欄として判定する）').first().waitFor(); });
    assert.equal(await rec(app), '出荷保留の勧告');
    assert.equal(await page.locator('.toast.bad').count(), 0);
  }));
test('変更の一覧は「変更」に取り込み、必須試験は増えない', () =>
  withState(make(), async (app) => {
    const c = base.changes[0];
    await importCsv(app, `変更番号,件名,要求ID,作成者,審査者,審査した版,重要,制御の変更,AI利用,AI実行ID\nC1,照会の認可,"R1,R2",${c.author},${c.reviewer},V2,○,－,○,AI-1\n`, '変更に取り込む');
    const p = await app.mine();
    assert.deepEqual([p.changes.length, p.changes[0].title, p.changes[0].reviewer, p.requiredTests.length], [1, '照会の認可', c.reviewer, base.requiredTests.length]);
    assert.equal(await rec(app), '出荷可の勧告');
  }));
test('同じ番号の事例が2件あるファイルを読み込んでも、台帳に登録した事例の番号は変わらない', () => {
  const kb = (id, title) => ({ id, title, cause: 'c', measure: `${title}の対策`, section: '', tags: [], rules: [] });
  return withState(
    make(),
    async ({ page, go, saved, card }) => {
      await go('knowledge');
      await card('旧い事例').getByRole('button', { name: 'リスクに加える' }).click();
      await card('旧い事例').getByRole('button', { name: '削除' }).click();
      const cases = [kb('KB-U01', '別部門の事例'), kb('KB-U01', '旧い事例')];
      await page.locator('#cases-file').setInputFiles({ name: 'c.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify({ schema: 'aidd-cases/1', cases })) });
      await page.waitForTimeout(150);
      assert.deepEqual((await saved()).cases.map((x) => [x.id, x.title]), [['KB-U01', '旧い事例'], ['KB-U02', '別部門の事例']]);
    },
    { cases: [kb('KB-U01', '旧い事例')] },
  );
});
