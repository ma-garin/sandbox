// 用語が見えている画面なら1操作で説明を読めること、指摘が200件を超えるときの件数の示し方（やること 24、31、43）
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { open, closeBrowser, printedPages } from './browser.mjs';
import { makeSamples } from '../src/samples.js';

const CAT = JSON.parse(readFileSync(new URL('../data/catalog.json', import.meta.url), 'utf8'));
after(closeBrowser);
const withPage = async (fn, o) => {
  const app = await open(o);
  app.page.setDefaultTimeout(8000);
  try {
    await fn(app);
    assert.deepEqual(app.errors, []);
  } finally {
    await app.close();
  }
};
// 用語集の語。実装とは別に、ここで書き出す
const WORDS = [
  'G[0-5][ab]?',
  'RL-\\d+',
  'L[0-3](?![0-9A-Za-z])',
  '(?:TA|SC|GR|RP|ME|VN|SK|GT|RV|DG|HN|PM)-\\d+',
  'ハーネス',
  'ガードレール',
  '関門|品質ゲート',
  '必須試験',
  '残留リスク',
  '切戻し',
  '遮断試験',
  '欠陥注入|意図的な誤り',
  '独立レビュー',
  '同値分割',
  '境界値分析',
  'デシジョンテーブル',
  '状態遷移',
  '経験ベース',
  'ISO/IEC 25010',
  'P90',
  'ROI',
  '識別値',
  '確定版',
];
/** 見えているのに、その画面で説明を開けない用語。部品の中の語・選択肢・入力欄の値も数える。実際に1回押して、説明が出たものだけを開けると数える */
const unread = (page) =>
  page.evaluate((words) => {
    const seen = (e) => e.checkVisibility({ visibilityProperty: true }) && e.getClientRects().length > 0;
    const pop = document.getElementById('termpop');
    const out = [];
    for (const area of [document.querySelector('nav'), document.querySelector('main')]) {
      if (!area || !seen(area)) continue;
      const texts = [];
      const w = document.createTreeWalker(area, NodeFilter.SHOW_TEXT);
      while (w.nextNode()) {
        const e = w.currentNode.parentElement;
        const at = e.closest('select') || e;
        if (!e.closest('.terms') && seen(at)) texts.push([w.currentNode.nodeValue, e]);
      }
      for (const e of area.querySelectorAll('input:not([type=checkbox],[type=radio],[type=file])'))
        if (seen(e)) texts.push([e.value || e.placeholder, e]);
      for (const word of words) {
        const re = new RegExp(word);
        const hits = texts.filter(([t]) => re.test(t));
        if (!hits.length) continue;
        const open = hits.some(([t, e]) => {
          const b = e.closest('abbr,button');
          if (!b || b.dataset.act || !(b.tabIndex >= 0) || !new RegExp(`^\\??(?:${word})|〜|番号`).test(b.textContent)) return false;
          const before = location.hash + document.querySelectorAll('details[open]').length;
          pop.hidden = true;
          b.click();
          return !pop.hidden && pop.textContent.length > 8 && before === location.hash + document.querySelectorAll('details[open]').length;
        });
        if (!open) out.push(`${area.tagName} ${word}: ${hits[0][1].tagName} ${hits[0][0].trim().slice(0, 40)}`);
      }
    }
    pop.hidden = true;
    return out;
  }, WORDS);
const views = (page) => page.locator('nav a').evaluateAll((l) => l.map((a) => a.getAttribute('href').slice(1)));
const fits = (page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);
const openAll = (page) =>
  page.evaluate(async () => {
    document.querySelectorAll('main details').forEach((d) => {
      d.open = true;
    });
    await new Promise((r) => {
      setTimeout(r, 60);
    });
  });

for (const width of [360, 1440])
  test(`N31: 全画面と報告書4種で、見えている用語はどれも1操作で説明を読める。横にはみ出さない（幅${width}px）`, () =>
    withPage(
      async ({ page, go }) => {
        const bad = [];
        const check = async (name) => {
          bad.push(...(await unread(page)).map((x) => `${name}: ${x}`));
          assert.ok(await fits(page), `${name} の横幅`);
        };
        const all = await views(page);
        assert.ok(all.length > 20);
        for (const v of all) {
          await go(v);
          await check(v);
          await openAll(page);
          await check(`${v}（全て開く）`);
        }
        await go('report');
        for (const k of ['pmo', 'exec', 'audit', 'weekly']) {
          await page.locator(`[data-act=rep][data-arg=${k}]`).click();
          assert.ok((await page.locator('#paper abbr.term').count()) > 0, k);
          await check(`報告書 ${k}`);
        }
        if (width < 1024) {
          await page.locator('.menu').click();
          await check('メニュー');
        }
        assert.deepEqual(bad, []);
      },
      { width },
    ));

test('N31: 説明のボタンは、キーボードで開けて名前があり、部品の働きを変えない。印刷と書き出しには出ない', () =>
  withPage(async ({ page, go }) => {
    await go('data');
    const b = page.getByRole('button', { name: '「残留リスク」の説明' }).first();
    await b.focus();
    const folds = await page.locator('details[open]').count();
    await page.keyboard.press('Enter');
    await page.locator('#termpop', { hasText: '残留リスク: ' }).waitFor();
    assert.equal(await page.locator('#termpop').getAttribute('role'), 'status');
    await page.keyboard.press('Escape');
    assert.ok(await page.locator('#termpop').isHidden());
    await page.keyboard.press('Space');
    assert.ok(await page.locator('#termpop').isVisible());
    assert.equal(await page.locator('details[open]').count(), folds);
    // 見出しを押せば、いままでどおり開閉する
    await page.locator('[id="d-release-residualRisks"] > summary').click();
    assert.equal(await page.locator('details[open]').count(), folds + 1);
    // 描き直しても焦点が残り、置き場所も増えない
    const c = await page.locator('.termhelp').count();
    await page.locator('[data-path="project.client"]').fill('描き直し');
    await page.locator('[data-path="project.client"]').press('Tab');
    await page.waitForTimeout(100);
    assert.equal(await page.locator('.termhelp').count(), c);
    // 同じ画面では、用語ごとに1か所だけに置く
    for (const v of await views(page)) {
      await go(v);
      for (const area of ['nav', 'main']) {
        const l = await page.locator(`${area} .termhelp button`).evaluateAll((x) => x.map((e) => e.id));
        assert.equal(new Set(l).size, l.length, v);
      }
    }
    await go('report');
    const [d] = await Promise.all([page.waitForEvent('download'), page.locator('[data-act=repMd]').click()]);
    assert.doesNotMatch(readFileSync(await d.path(), 'utf8'), /<abbr|の説明/);
    await page.emulateMedia({ media: 'print' });
    for (const v of ['report', 'gates', 'findings', 'data']) {
      await page.evaluate((x) => {
        window.location.hash = x;
      }, v);
      await page.waitForTimeout(100);
      assert.equal(await page.locator('.termhelp:visible, #termpop:visible').count(), 0, v);
    }
  }));

const many = (n) => {
  const p = makeSamples(CAT)[0];
  return {
    ...p,
    schema: 'aidd-assurance/1',
    project: { ...p.project, id: 'MANY', name: '指摘の多い案件' },
    requirements: Array.from({ length: n }, (_, i) => ({
      id: `Q-${i}`,
      text: `機能${i}を適切に速く処理する。`,
      source: '',
      version: 'v1',
    })),
  };
};
test('N24: N43: 指摘が200件を超えるとき、冒頭で「何件のうち先頭200件」と示し、印刷では全件が出る', () =>
  withPage(async ({ page, go }) => {
    await go('findings');
    const head = page.locator('main .count').first();
    const all = await page.locator('main table.tracked tbody tr').count();
    assert.match(await head.innerText(), new RegExp(`^${all}件を表示。`));
    const pages = await printedPages(page);
    assert.ok(pages <= 7, `標本の印刷 ${pages}ページ`);
    await go('import');
    await page.setInputFiles('#files', { name: 'm.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(many(300))) });
    await page.locator('[data-act=impProject]').click();
    await go('findings');
    const shown = /^([\d,]+)件のうち先頭200件を表示。/;
    const total = Number((await head.innerText()).match(shown)[1].replace(/,/g, ''));
    assert.ok(total > 1000, String(total));
    assert.match(await head.innerText(), /^\d,\d{3}件/);
    const rows = page.locator('main table.tracked tbody tr');
    assert.equal(await rows.count(), 200);
    await page.emulateMedia({ media: 'print' });
    await page.waitForFunction((n) => document.querySelectorAll('main table.tracked tbody tr').length === n, total);
    assert.match(await head.innerText(), new RegExp(`^${total.toLocaleString('ja-JP')}件を表示。`));
    assert.equal(await page.locator('main .count', { hasText: '先頭' }).count(), 0);
    await page.emulateMedia({ media: 'screen' });
    await page.waitForFunction(() => document.querySelectorAll('main table.tracked tbody tr').length === 200);
    assert.match(await head.innerText(), shown);
    // 実際の印刷でも、最後の指摘まで出る
    await page.evaluate(() => {
      window.addEventListener('beforeprint', () => {
        window.printedRows = document.querySelectorAll('main table.tracked tbody tr').length;
      });
    });
    const big = await printedPages(page);
    assert.ok(big > pages * 5, `${big}ページ`);
    assert.equal(await rows.count(), 200);
  }));
