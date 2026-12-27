// 第3段の修正に対する審査で見つかった誤りの再発防止（画面）。手順と期待は、審査の担当が書いた再現手順から取った。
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
const importCsv = async ({ page, go }, text, button) => {
  await go('import');
  await page.locator('input#files').setInputFiles({ name: 'a.csv', mimeType: 'text/csv', buffer: Buffer.from(text) });
  await page.getByRole('button', { name: button }).click();
  await page.waitForTimeout(150);
};
const kb = (id, title) => ({ id, title, cause: 'c', measure: `${title}の対策`, section: '', tags: [], rules: [] });
const at = (id) => base.people.findIndex((x) => x.id === id);
const aspect = async (page, k, role, v = '単独') => {
  await page.locator(`[id$="-assess-${role}-${k}"]`).selectOption(v);
  await page.waitForTimeout(80);
};

test('設計の一覧を取り込んでも、表にない根拠の版は残り、出荷可に変わらない', () =>
  withState(
    make((p) => {
      p.designs[0] = { ...p.designs[0], title: '予約照会', text: '本人の予約だけを返す。', version: 'd1', approvedBy: '設計責任者', reqVersion: 'R1:v0、R2:v0' };
    }),
    async (app) => {
      assert.equal(await rec(app), '出荷保留の勧告');
      await importCsv(app, '設計ID,件名,対応する要求\nD1,予約照会,"R1、R2"\n', '設計に取り込む');
      const same = (await app.mine()).designs[0];
      assert.deepEqual([same.reqVersion, same.version, same.approvedBy], ['R1:v0、R2:v0', 'd1', '設計責任者']);
      assert.equal(await rec(app), '出荷保留の勧告');
      // 内容が変わった行は、前の内容への承認を引き継がない
      await importCsv(app, '設計ID,件名,対応する要求\nD1,予約の照会と変更,"R1、R2"\n', '設計に取り込む');
      const changed = (await app.mine()).designs[0];
      assert.deepEqual([changed.title, changed.reqVersion, changed.version, changed.approvedBy], ['予約の照会と変更', 'R1:v0、R2:v0', '', '']);
      assert.equal(await rec(app), '出荷保留の勧告');
    },
  ));
test('要員の一覧を取り込んでも、表にない「育成中」は残り、出荷可に変わらない', () =>
  withState(
    make((p) => {
      p.people = p.people.map((x) => (x.id.startsWith('QA') ? { ...x, trainee: true } : x));
    }),
    async (app) => {
      assert.equal(await rec(app), '出荷保留の勧告');
      const map = (o) => Object.entries(o || {}).map(([k, v]) => `${k}:${v}`).join('、');
      const rows = (await app.mine()).people.filter((x) => x.id.startsWith('QA'));
      const csv = ['要員ID,段階,確保時間,担当役割,評価者,評価日', ...rows.map((x) => [x.id, map(x.levels), map(x.hours), x.assigned.join('、'), x.evaluator, x.assessedAt].map((v) => `"${v}"`).join(','))].join('\n');
      await importCsv(app, csv, '要員に取り込む');
      assert.deepEqual((await app.mine()).people.filter((x) => x.id.startsWith('QA')).map((x) => [x.trainee, x.reassessDue]), rows.map((x) => [true, x.reassessDue]));
      assert.equal(await rec(app), '出荷保留の勧告');
    },
  ));
test('リスクの一覧を取り込んでも、事例から写した対策と事例番号は残る', () =>
  withState(
    make(),
    async (app) => {
      await app.go('knowledge');
      await app.card('自分の事例').getByRole('button', { name: 'リスクに加える' }).click();
      const r = (await app.mine()).risks.at(-1);
      await importCsv(app, `リスクID,リスク,担当,対策期限\n${r.id},${r.title},PM-1,2026-05-01\n`, 'リスクに取り込む');
      const x = (await app.mine()).risks.find((y) => y.id === r.id);
      assert.deepEqual([x.measure, x.caseId, x.owner, x.deadline], ['自分の事例の対策', 'KB-U01', 'PM-1', '2026-05-01']);
      await app.go('knowledge');
      assert.ok(await app.card('自分の事例').getByRole('button', { name: 'リスクに登録済み' }).isDisabled());
    },
    { cases: [kb('KB-U01', '自分の事例')] },
  ));
test('入力中に別のタブで行が減ったら、古い画面の「削除」は実行せず、表示を新しくする', () =>
  withState(
    make((p) => {
      p.requirements.push(...['R8', 'R9'].map((id) => ({ id, text: '甲', version: 'v1', approvedBy: 'x', critical: false })));
    }),
    async ({ page, go, other, mine, toast }) => {
      await go('spec');
      await page.evaluate(() => document.querySelectorAll('details').forEach((d) => { d.open = true; }));
      await page.locator('#newReq').fill('書きかけ');
      await other((p) => { p.requirements = p.requirements.filter((r) => r.id !== 'R1'); });
      assert.match(await toast.innerText(), /いまの表示は更新前のもの/);
      await page.locator('[data-act="rowDel"][data-arg="requirements.2"]').click();
      await toast.filter({ hasText: 'もう一度操作する' }).waitFor();
      assert.deepEqual((await mine()).requirements.map((r) => r.id), ['R2', 'R8', 'R9']);
      assert.equal(await page.locator('#newReq').inputValue(), '書きかけ');
      await page.locator('[data-act="rowDel"][data-arg="requirements.1"]').click();
      await page.waitForTimeout(100);
      assert.deepEqual((await mine()).requirements.map((r) => r.id), ['R2', 'R9']);
    },
  ));
test('決裁の記入中に別のタブで判定が変わったら、古い勧告のまま決裁を記録しない', () =>
  withState(make(), async (app) => {
    const { page, other, mine, main, toast } = app;
    assert.equal(await rec(app), '出荷可の勧告');
    await page.locator('#dec-by').fill('責任者');
    await other((p) => { p.testResults = []; });
    await page.locator('#dec-reason').fill('全条件が成立');
    await page.locator('#dec-result').selectOption({ index: 1 });
    const send = page.locator('form[data-form="decision"] button');
    await send.click();
    await toast.filter({ hasText: 'もう一度操作する' }).waitFor();
    assert.equal((await mine()).release.decision?.result, base.release.decision?.result);
    assert.match(await main.innerText(), /出荷保留の勧告/);
    assert.deepEqual([await page.locator('#dec-by').inputValue(), await page.locator('#dec-reason').inputValue()], ['責任者', '全条件が成立']);
  }));
test('力量診断の途中で要員IDを空にするか、選ばずに始めた相手が消えたら、別の人へ記録しない', async () => {
  await withState(make(), async ({ page, go, mine, main }) => {
    await go('skill');
    await page.locator('#as-person').selectOption('QA-2');
    await page.locator('#as-role').selectOption('R11');
    await aspect(page, 'premise', 'R11');
    await page.evaluate(() => document.querySelectorAll('details').forEach((d) => { d.open = true; }));
    const id = page.locator(`[id="f-people-${at('QA-2')}-id"]`);
    for (const v of ['', 'QA-9']) {
      await id.fill(v);
      await id.press('Tab');
      await page.waitForTimeout(80);
      assert.equal(await page.locator('[id$="-assess-R11-verify"]').count(), 0);
      assert.match(await main.innerText(), /選び直す/);
    }
    assert.deepEqual((await mine()).people.filter((x) => x.assess).map((x) => x.id), ['QA-9']);
  });
  await withState(make(), async ({ page, go, mine, main, other }) => {
    await go('skill');
    const first = await page.locator('[id$="-premise"]').getAttribute('id');
    await page.locator(`[id="${first}"]`).selectOption('単独');
    await page.waitForTimeout(80);
    await other((p) => { p.people.shift(); });
    assert.match(await main.innerText(), new RegExp(`選んでいた要員 ${base.people[0].id} は一覧にない`));
    assert.deepEqual((await mine()).people.filter((x) => x.assess), []);
  });
});
test('台帳に登録した事例を消した後、同じ番号の別の事例を読み込むと、番号を付け直す。同じ事例なら元の番号のまま', () =>
  withState(
    make(),
    async ({ page, go, saved, card }) => {
      const read = async (k) => {
        await page.locator('#cases-file').setInputFiles({ name: 'c.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify({ schema: 'aidd-cases/1', cases: [k] })) });
        await page.waitForTimeout(150);
      };
      await go('knowledge');
      await card('旧い事例').getByRole('button', { name: 'リスクに加える' }).click();
      await card('旧い事例').getByRole('button', { name: '削除' }).click();
      await read(kb('KB-U01', '他部門の別事例'));
      assert.deepEqual((await saved()).cases.map((x) => x.id), ['KB-U02']);
      assert.ok(await card('他部門の別事例').getByRole('button', { name: 'リスクに加える' }).isEnabled());
      await read(kb('KB-U01', '旧い事例'));
      assert.deepEqual((await saved()).cases.map((x) => x.id), ['KB-U02', 'KB-U01']);
      assert.ok(await card('旧い事例').getByRole('button', { name: 'リスクに登録済み' }).isDisabled());
    },
    { cases: [kb('KB-U01', '旧い事例')] },
  ));
test('文書の取込みで外した候補は、画面の移動・ファイルの追加・別のタブの更新の後も外れたまま', () =>
  withState(make(), async ({ page, go, other, mine }) => {
    const add = async (name, text) => {
      await page.locator('input#files').setInputFiles({ name, mimeType: 'text/plain', buffer: Buffer.from(text) });
      await page.waitForTimeout(150);
    };
    await go('import');
    await add('a.md', '# 要求\n- 利用者は本を予約できること。\n- 管理者は本を削除できること。\n- 利用者は本を返却できること。\n');
    const boxes = page.locator('input[name^="cand-"]');
    const on = () => boxes.evaluateAll((l) => l.map((x) => x.checked));
    await boxes.nth(1).uncheck();
    await boxes.nth(2).uncheck();
    await go('spec');
    await go('import');
    assert.deepEqual(await on(), [true, false, false]);
    await other((p) => { p.project.client = 'Z'; });
    assert.deepEqual(await on(), [true, false, false]);
    await add('b.csv', 'x,y\n1,2\n');
    assert.deepEqual(await on(), [true, false, false]);
    await boxes.nth(2).check();
    await page.getByRole('button', { name: '選んだ文を要求に追加' }).click();
    await page.waitForTimeout(150);
    assert.deepEqual((await mine()).requirements.slice(base.requirements.length).map((r) => r.text), ['利用者は本を予約できること。', '利用者は本を返却できること。']);
  }));
