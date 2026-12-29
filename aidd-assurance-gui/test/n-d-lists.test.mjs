// 指摘一覧の印刷と一括編集、並べ替えと絞り込み、入力の順番、狭い画面、本文への移動。
import test, { after, describe } from 'node:test';
import assert from 'node:assert/strict';
import { open, closeBrowser } from './browser.mjs';

after(closeBrowser);

async function withPage(fn, opt) {
  const app = await open(opt);
  try {
    await fn(app);
    assert.deepEqual(app.errors, [], '画面の例外');
    assert.deepEqual(app.network, [], '外部への通信');
  } finally {
    await app.close();
  }
}
const KEY = 'aiddAssurance:state';
const saved = (page) => page.evaluate((k) => JSON.parse(localStorage.getItem(k)), KEY);
const current = async (page) => {
  const s = await saved(page);
  return s.projects.find((p) => p.project.id === s.current);
};
const rows = (page) => page.locator('main table.tracked tbody tr');
const keys = (page) => page.locator('main [data-pick]').evaluateAll((l) => l.map((x) => x.dataset.pick));
const find = (page, key, k) => page.locator(`main [data-find="${key}"][data-k="${k}"]`);
const pdfPages = (b) => (b.toString('latin1').match(/\/Type\s*\/Page[^s]/g) || []).length;
const newProject = async ({ page, go }) => {
  await go('dash');
  await page.getByRole('button', { name: '案件を作る' }).click();
  await page.getByRole('heading', { level: 1, name: '案件データ' }).waitFor();
};
const openFold = async (page, id) => {
  const d = page.locator(`#d-${id}`);
  if (!(await d.evaluate((e) => e.open))) await d.locator(':scope > summary').click();
};
async function paste({ page, go }, text, button) {
  await go('import');
  const d = page.locator('details', { hasText: '貼り付けて取り込む' });
  if (!(await d.evaluate((e) => e.open))) await d.locator('summary').click();
  await page.getByLabel('貼り付ける内容').fill(text);
  await page.getByRole('button', { name: '読み取る' }).click();
  await page.getByRole('button', { name: button }).click();
}
/** 保存データの案件を差し替えて読み直す。 */
async function seed(page, patch) {
  await page.evaluate(
    ([k, x]) => {
      const s = JSON.parse(localStorage.getItem(k));
      s.projects = s.projects.map((p) => (p.project.id === s.current ? { ...p, ...x } : p));
      localStorage.setItem(k, JSON.stringify(s));
    },
    [KEY, patch],
  );
  await page.reload();
  await page.waitForSelector('main h1');
}

describe('n-d', { concurrency: 2 }, () => {
  // 変更前の実測は 36ページ（標本 PJ-LIB の指摘一覧、101件、page.pdf()）
  test('N24 指摘一覧の印刷は入力欄がなく、値が文字で出て、18ページ以下', () =>
    withPage(
      async ({ page }) => {
        const [key] = await keys(page);
        await find(page, key, 'assignee').fill('印刷担当A');
        await find(page, key, 'assignee').press('Tab');
        await find(page, key, 'due').fill('2026-05-01');
        await find(page, key, 'due').press('Tab');
        await find(page, key, 'status').selectOption('対応中');
        await page.locator('main .pv', { hasText: '対応中' }).first().waitFor({ state: 'attached' });
        const pages = pdfPages(await page.pdf({ preferCSSPageSize: true }));
        assert.ok(pages > 0 && pages <= 18, `${pages}ページ`);
        await page.setViewportSize({ width: 680, height: 1000 });
        await page.emulateMedia({ media: 'print' });
        assert.equal(
          await page.locator('main input:visible, main select:visible, main button:visible:not(.sort), main textarea:visible').count(),
          0,
        );
        const first = rows(page).first();
        assert.match((await first.innerText()).replace(/\s+/g, ' '), /担当 印刷担当A 期限 2026-05-01 状況 対応中/);
        assert.equal(await first.locator('.sev').innerText(), 'Critical');
        assert.ok((await first.locator('.sev').boundingBox()).width >= 36);
        assert.ok((await first.locator('td').nth(2).boundingBox()).width >= 150, '是正の列の幅');
      },
      { hash: '#findings' },
    ));

  test('N25 複数の指摘の担当・期限・状況を1操作で変え、1回で戻せる。却下・解消には理由と判断者が要る', () =>
    withPage(
      async ({ page }) => {
        const [a, b, c] = await keys(page);
        await page.locator(`[data-pick="${a}"]`).check();
        await page.locator(`[data-pick="${b}"]`).check();
        await page.getByLabel('一括: 担当').fill('一括担当');
        await page.getByLabel('一括: 期限').fill('2026-05-20');
        await page.getByLabel('一括: 状況').selectOption('対応中');
        await page.getByRole('button', { name: 'まとめて変える' }).click();
        for (const k of [a, b]) {
          assert.equal(await find(page, k, 'assignee').inputValue(), '一括担当');
          assert.equal(await find(page, k, 'due').inputValue(), '2026-05-20');
          assert.equal(await find(page, k, 'status').inputValue(), '対応中');
        }
        assert.equal(await find(page, c, 'assignee').inputValue(), '', '選んでいない行は変わらない');
        await page.locator('#undo').click();
        for (const k of [a, b]) {
          assert.equal(await find(page, k, 'assignee').inputValue(), '');
          assert.equal(await find(page, k, 'due').inputValue(), '');
          assert.equal(await find(page, k, 'status').inputValue(), '未対応');
        }
        // 選んだあと絞り込みで隠れた指摘は変えない。案件を替えたら選択は引き継がない
        await page.locator(`[data-pick="${a}"]`).check();
        await page.locator('#fl-sev').selectOption('Low');
        const [seen] = await keys(page);
        await page.locator(`[data-pick="${seen}"]`).check();
        await page.getByLabel('一括: 担当').fill('見えている担当');
        await page.getByRole('button', { name: 'まとめて変える' }).click();
        const done = (await current(page)).findingStatus;
        assert.equal(done[seen].assignee, '見えている担当');
        assert.notEqual(done[a]?.assignee, '見えている担当');
        await page.locator('#fl-sev').selectOption('');
        await page.locator(`[data-pick="${a}"]`).check();
        await page.locator('header select').selectOption('PJ-LIB2');
        await page.getByText('0件を選択中').waitFor();
        await page.locator('header select').selectOption('PJ-LIB');
        await page.getByText('0件を選択中').waitFor();
        // 表示中の全選択は、絞り込んで見えている指摘だけ
        await page.locator('#fl-sev').selectOption('Low');
        await page.getByLabel('表示中をすべて選ぶ').check();
        const low = await keys(page);
        assert.equal(low.length, 4);
        await page.getByText('4件を選択中').waitFor();
        await page.getByLabel('一括: 担当').fill('全選択担当');
        await page.getByRole('button', { name: 'まとめて変える' }).click();
        const st = (await current(page)).findingStatus;
        assert.deepEqual(
          Object.keys(st)
            .filter((k) => st[k].assignee === '全選択担当')
            .sort(),
          [...low].sort(),
        );
      },
      { hash: '#findings' },
    ));

  test('N25 一括の却下・解消は、理由と判断者がそろわなければ反映しない', () =>
    withPage(async ({ page, go }) => {
      await page.locator('header select').selectOption('PJ-LIB');
      await seed(page, {
        aiFindings: ['甲', '乙'].map((t, i) => ({
          feature: 'AI所見',
          ruleId: `AI-ai-0${i + 1}`,
          severity: 'Low',
          title: t,
          target: t,
          evidence: '根拠',
          action: '是正',
          owner: '',
          generatedBy: 'ai',
        })),
      });
      await go('findings');
      await page.locator('#fl-feature').selectOption('AI所見');
      await page.getByLabel('表示中をすべて選ぶ').check();
      await page.getByLabel('一括: 状況').selectOption('却下');
      for (const [label, value, message] of [
        [null, null, /理由を入力する/],
        ['一括: 理由（却下・解消）', '重複のため', /判断者を入力する/],
      ]) {
        if (label) await page.getByLabel(label).fill(value);
        await page.getByRole('button', { name: 'まとめて変える' }).click();
        await page.getByRole('status').filter({ hasText: message }).waitFor();
        assert.deepEqual((await current(page)).findingStatus || {}, {});
      }
      await page.getByLabel('一括: 判断者（却下・解消）').fill('QA責任者');
      await page.getByRole('button', { name: 'まとめて変える' }).click();
      await page.getByText('処理済み').first().waitFor();
      assert.equal(await page.getByText('処理済み').count(), 2);
      await page.locator('#undo').click();
      assert.equal(await page.getByText('処理済み').count(), 0);
    }));

  test('N26 指摘を重大度・期限・担当で昇順と降順に並べ替え、並べ替えたまま正しい行を変える', () =>
    withPage(
      async ({ page }) => {
        const before = await keys(page);
        const [a, b] = [before[3], before[7]];
        for (const [k, who, due] of [
          [a, 'あ担当', '2026-06-02'],
          [b, 'い担当', '2026-06-01'],
        ]) {
          await find(page, k, 'assignee').fill(who);
          await find(page, k, 'assignee').press('Tab');
          await find(page, k, 'due').fill(due);
          await find(page, k, 'due').press('Tab');
        }
        const sevs = () => page.locator('main table.tracked .sev').allInnerTexts();
        const th = page.locator('main table.tracked th').first();
        await th.getByRole('button', { name: '重大度' }).click();
        assert.equal(await th.getAttribute('aria-sort'), 'ascending');
        assert.equal((await sevs())[0], 'Low');
        await th.getByRole('button', { name: '重大度' }).click();
        assert.equal(await th.getAttribute('aria-sort'), 'descending');
        assert.equal((await sevs())[0], 'Critical');
        const last = page.locator('main table.tracked th').nth(3);
        for (const [name, asc, desc] of [
          ['期限', [b, a], [a, b]],
          ['担当', [a, b], [b, a]],
        ]) {
          await last.getByRole('button', { name }).click();
          assert.equal(await last.getAttribute('aria-sort'), 'ascending');
          assert.deepEqual((await keys(page)).slice(0, 2), asc, `${name} 昇順`);
          await last.getByRole('button', { name }).click();
          assert.equal(await last.getAttribute('aria-sort'), 'descending');
          assert.deepEqual((await keys(page)).slice(0, 2), desc, `${name} 降順`);
        }
        const [top] = await keys(page);
        await find(page, top, 'status').selectOption('対応中');
        assert.equal((await current(page)).findingStatus[top].status, '対応中');
        assert.equal((await current(page)).findingStatus[a].status, undefined);
      },
      { hash: '#findings' },
    ));

  test('N26 案件データの全ての表を語句で絞り込め、編集と削除は元の行に効き、ページ送りと両立する', () =>
    withPage(async (app) => {
      const { page, go } = app;
      await newProject(app);
      const req = Array.from({ length: 100 }, (_, i) => ({
        id: `REQ-${i + 1}`,
        text: i % 2 ? `偶数の要求${i + 1}` : `奇数の要求${i + 1}`,
      }));
      await seed(page, { requirements: req });
      await go('data');
      await openFold(page, 'requirements');
      const d = page.locator('#d-requirements');
      await d.getByLabel('要求を絞り込む').fill('偶数');
      await d.getByText('50件／100件').waitFor();
      assert.equal(await d.locator('tbody tr').count(), 40);
      await d.getByRole('button', { name: '次', exact: true }).click();
      assert.equal(await d.locator('tbody tr').count(), 10);
      await d.getByLabel('要求82行目 内容').fill('偶数を書き換えた');
      await d.getByLabel('要求82行目 内容').press('Tab');
      await page.waitForFunction(
        (k) => JSON.parse(localStorage.getItem(k)).projects.at(-1).requirements[81].text === '偶数を書き換えた',
        KEY,
      );
      await d.locator('[data-act=rowDel][data-arg="requirements.83"]').click();
      const after1 = (await current(page)).requirements;
      assert.equal(after1.length, 99);
      assert.ok(!after1.some((x) => x.id === 'REQ-84'));
      assert.equal(after1[82].id, 'REQ-83');
      await d.getByRole('button', { name: '要求を追加' }).click();
      assert.equal(await d.getByLabel('要求を絞り込む').inputValue(), '', '追加した行が隠れない');
      assert.equal((await current(page)).requirements.length, 100);
      // 画面にある表のすべてに絞り込みがあり、合わない語句では行が消える
      const folds = await page.locator('main details.fold:has(.grid)').evaluateAll((l) => l.map((x) => x.id));
      assert.ok(folds.length >= 20, `${folds.length}表`);
      for (const id of folds) {
        const f = page.locator(`#${id}`);
        await openFold(page, id.slice(2));
        if (!(await f.locator('tbody tr').count())) await f.locator('[data-act=rowAdd]').click();
        const box = f.locator('.search input');
        await box.fill('どの行にもない語句');
        await f.getByText('条件に合う行はない').waitFor();
        await box.fill('');
        assert.ok(await f.locator('tbody tr').count(), id);
      }
    }));

  test('N26 経営ダッシュボードの案件一覧を昇順と降順に並べ替え、開く先がずれない', () =>
    withPage(async ({ page }) => {
      const names = () => page.locator('main table [data-act=open]').allInnerTexts();
      const th = page.locator('main th', { hasText: '案件' }).first();
      await th.getByRole('button').click();
      const asc = await names();
      assert.equal(await th.getAttribute('aria-sort'), 'ascending');
      assert.deepEqual(
        asc,
        [...asc].sort((a, b) => a.localeCompare(b, 'ja', { numeric: true })),
      );
      await th.getByRole('button').click();
      assert.equal(await th.getAttribute('aria-sort'), 'descending');
      assert.deepEqual(await names(), [...asc].reverse());
      const target = page.locator('main table [data-act=open]').first();
      const id = await target.getAttribute('data-arg');
      await target.click();
      await page.locator('main h1', { hasText: 'PMOエージェント' }).waitFor();
      assert.equal(await page.locator('#project').inputValue(), id);
    }));

  test('N28 新規案件は進み具合と次の入力先を示し、手入力と取込みを反映する。標本には出さない', () =>
    withPage(async (app) => {
      const { page, go } = app;
      const guide = page.locator('main section.card', { has: page.getByRole('heading', { name: '入力の順番' }) });
      for (const id of ['PJ-LIB', 'PJ-LIB2', 'PJ-INV']) {
        await page.locator('header select').selectOption(id);
        for (const v of ['dash', 'data']) {
          await go(v);
          assert.equal(await guide.count(), 0, `${id} ${v}`);
        }
      }
      await newProject(app);
      const next = () => guide.locator('[aria-current=step]').innerText();
      const done = () => guide.locator('li.fin button').allInnerTexts();
      assert.equal(await next(), '対象版');
      await guide.getByRole('button', { name: '対象版' }).click();
      await page.waitForFunction(() => document.activeElement?.id === 'f-project-candidateVersion');
      await page.keyboard.type('v1');
      await page.keyboard.press('Tab');
      await guide.getByText('1／5 済み').waitFor();
      assert.equal(await next(), '要求');
      await guide.getByRole('button', { name: '要求' }).click();
      await page.waitForFunction(() => document.activeElement?.closest('details')?.id === 'd-requirements');
      await paste(app, '要求ID,内容\nREQ-01,本人だけが閲覧できる', /を取り込む|取り込む/);
      await go('data');
      assert.deepEqual(await done(), ['対象版', '要求']);
      assert.equal(await next(), '必須試験');
      await seed(page, { requiredTests: [{ testId: 'T01', reqId: 'REQ-01' }] });
      assert.equal(await next(), '試験結果');
      await guide.getByRole('button', { name: '試験結果' }).click();
      await page.waitForFunction(() => document.activeElement?.closest('details')?.id === 'd-testResults');
      await seed(page, { testResults: [{ testId: 'T01', status: 'pass', version: 'v1' }] });
      assert.equal(await next(), '報告書');
      await guide.getByRole('button', { name: '報告書' }).click();
      await page.locator('main .head h1', { hasText: '報告書' }).waitFor();
      await go('data');
      assert.equal(await guide.count(), 0, 'すべて済んだら出さない');
    }));

  // 変更前の実測は、幅390pxの指摘一覧（101件）で 44886px
  test('N29 狭い画面の指摘一覧は高さが3分の1以下で、どの指摘も開いて全項目を編集できる', () =>
    withPage(
      async ({ page }) => {
        assert.equal(await rows(page).count(), 101);
        const height = await page.evaluate(() => document.documentElement.scrollHeight);
        assert.ok(height <= 44886 / 3, `${height}px`);
        assert.ok((await page.evaluate(() => document.documentElement.scrollWidth)) <= 390);
        const all = await keys(page);
        for (const key of [all[0], all[50], all[100]]) {
          assert.equal(await find(page, key, 'assignee').isVisible(), false);
          const row = rows(page).filter({ has: page.locator(`[data-pick="${key}"]`) });
          await row.getByRole('button', { name: /を開く$/ }).click();
          for (const k of ['status', 'assignee', 'due']) assert.ok(await find(page, key, k).isVisible(), k);
          assert.ok(await row.locator('.ev').isVisible());
          await find(page, key, 'assignee').fill('携帯担当');
          await find(page, key, 'assignee').press('Tab');
          await find(page, key, 'due').fill('2026-07-01');
          await find(page, key, 'due').press('Tab');
          await find(page, key, 'status').selectOption('解消');
          if (await find(page, key, 'note').count()) {
            await find(page, key, 'note').fill('確認した');
            await find(page, key, 'note').press('Tab');
            await find(page, key, 'by').fill('QA');
            await find(page, key, 'by').press('Tab');
          }
          assert.equal((await current(page)).findingStatus[key].assignee, '携帯担当');
          await row.getByRole('button', { name: /を閉じる$/ }).click();
        }
      },
      { width: 390, height: 844, hash: '#findings' },
    ));

  test('N29 狭い画面の報告書は、2列の表を「名前: 値」の1組で表示する', () =>
    withPage(
      async ({ page }) => {
        let seen = 0;
        for (const b of await page.locator('main .seg button').all()) {
          await b.click();
          for (const t of await page.locator('.paper table').all()) {
            if ((await t.locator('thead th').count()) !== 2) continue;
            const cells = t.locator('tbody tr').first().locator('td');
            const [x, y] = [
              await cells.nth(0).evaluate((e) => getComputedStyle(e).display),
              await cells.nth(0).evaluate((e) => getComputedStyle(e, '::after').content),
            ];
            assert.equal(x, 'inline');
            assert.equal(y, '": "');
            assert.equal(await cells.nth(1).evaluate((e) => getComputedStyle(e, '::before').content), 'none');
            seen += 1;
          }
        }
        assert.ok(seen > 0, '2列の表がある');
      },
      { width: 390, height: 844, hash: '#report' },
    ));

  test('N30 最初の Tab で本文へ移動するリンクが出て、Enter で本文に移る', () =>
    withPage(async ({ page }) => {
      for (const hash of ['dash', 'findings']) {
        await page.goto(page.url().split('#')[0] + `#${hash}`);
        await page.reload();
        await page.waitForSelector('main h1');
        const link = page.getByRole('link', { name: '本文へ移動' });
        assert.ok((await link.boundingBox()).y < 0, '普段は画面の外');
        await page.keyboard.press('Tab');
        assert.equal(await page.evaluate(() => document.activeElement.textContent), '本文へ移動');
        assert.ok((await link.boundingBox()).y >= 0);
        await page.keyboard.press('Enter');
        assert.equal(await page.evaluate(() => document.activeElement.id), 'main');
        assert.equal(await page.evaluate(() => window.location.hash), `#${hash}`);
      }
    }));
});
