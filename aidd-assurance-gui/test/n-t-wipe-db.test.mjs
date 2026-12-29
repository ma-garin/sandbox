// 全消去の後に IndexedDB が残らないこと。削除が遅い・ほかの接続に止められるブラウザを、差替えで作って確かめる（やること 49）
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { open, closeBrowser } from './browser.mjs';
import { makeSamples } from '../src/samples.js';

const CAT = JSON.parse(readFileSync(new URL('../data/catalog.json', import.meta.url), 'utf8'));
const DB = 'aiddAssurance';
after(closeBrowser);
const toast = (page, t) => page.locator('.toast', { hasText: t }).waitFor();
const dbs = (page) => page.evaluate(async () => (await indexedDB.databases()).map((d) => d.name));
const settled = (page) =>
  page.waitForFunction(() => {
    const e = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(e);
    return !e.defaultPrevented;
  });
const edit = (page, v) =>
  page.evaluate((x) => {
    const e = document.querySelector('[data-path="project.client"]');
    e.value = x;
    e.dispatchEvent(new Event('change', { bubbles: true }));
  }, v);
const names = (page) => page.locator('#project option').allInnerTexts();
const SAMPLES = makeSamples(CAT).map((p) => p.project.name);
// 2つのタブで同じ案件を開き、一方で全消去する。prep は2つ目のタブ、first は消すタブへの差替え
const scene = async ({ size = 0, first, prep }, before, afterWipe) => {
  const { page, context, go, errors, close } = await open();
  page.setDefaultTimeout(15000);
  try {
    if (first) {
      await page.addInitScript(first);
      await page.reload();
      await page.waitForSelector('main h1');
    }
    if (size) {
      const p = makeSamples(CAT)[0];
      const t = p.testResults;
      const testResults = Array.from({ length: size }, (_, i) => ({ ...t[i % t.length], runId: `R-${i}`, testId: `TX-${i}` }));
      const x = { ...p, schema: 'aidd-assurance/1', project: { ...p.project, id: 'BIG-1', name: '消すはずの大きい案件' }, testResults };
      await go('import');
      await page.setInputFiles('#files', { name: 'b.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(x)) });
      await page.locator('[data-act=impProject]').click();
      await toast(page, '取り込んだ');
    }
    await go('data');
    await edit(page, '消すはずの顧客');
    await settled(page);
    const other = await context.newPage();
    if (prep) await other.addInitScript(prep);
    await other.goto(page.url());
    await other.waitForSelector('main h1');
    const held = await before?.({ page, other, context });
    await page.locator('[data-act=wipe]').click();
    await page.locator('#dialog button[value=yes]').click();
    await toast(page, '全データを消去した');
    await afterWipe({ page, other, context, held });
    assert.deepEqual(await names(page), SAMPLES);
    assert.deepEqual(errors, []);
  } finally {
    await close();
  }
};
const gone = async (page, ms = 1200) => {
  await page.waitForTimeout(ms); // 使用量の表示など、遅れて動く処理が終わるまで待つ
  assert.deepEqual(await dbs(page), []);
};

for (const size of [0, 5000])
  test(`N49: 全消去の後、使用量を表示し直しても、空の保存先を作り直さない（${size ? '大きい' : '小さい'}データ）`, () =>
    scene({ size }, null, async ({ page, other }) => {
      await toast(other, '別のタブで全データが消去された');
      await gone(page);
      await page.locator('#usage', { hasText: '案件 3件' }).waitFor();
      // 消した後に入力すれば、また保存できる
      await edit(page, '新しい顧客');
      await settled(page);
      await page.waitForFunction(async (n) => (await indexedDB.databases()).some((d) => d.name === n), DB);
      await page.reload();
      await page.waitForSelector('main h1');
      assert.equal(await page.locator('[data-path="project.client"]').inputValue(), '新しい顧客');
    }));

// 保存先の要求を、本物を遅れて呼ぶ偽物に替える
const slow = (method, ms) => `(() => {
  const real = IDBFactory.prototype.${method};
  IDBFactory.prototype.${method} = function late(...a) {
    const fake = { error: null, result: undefined, transaction: null };
    setTimeout(() => {
      const r = real.apply(this, a);
      for (const k of ['onsuccess', 'onerror', 'onblocked', 'onupgradeneeded']) r[k] = (e) => {
        try { fake.result = r.result; } catch { fake.result = undefined; }
        try { fake.error = r.error; } catch { fake.error = null; }
        fake.transaction = r.transaction;
        fake[k]?.(e);
      };
    }, ${ms});
    return fake;
  };
})()`;
test('N49: 保存先の削除が遅いブラウザでも、消し終えてから知らせ、その間の処理が保存先を作り直さない', () =>
  scene({ first: slow('deleteDatabase', 900) }, null, async ({ page }) => {
    assert.deepEqual(await dbs(page), []);
    await gone(page);
  }));
test('N49: 使用量を調べる処理と行き違っても、保存先が残らない', () =>
  scene({ first: slow('open', 500), prep: slow('open', 500) }, null, ({ page }) => gone(page, 2000)));

// 別のタブが、切断の求めに応じずに接続を持ち続ける
const hold =
  (ms) =>
  async ({ context, page }) => {
    const rude = await context.newPage();
    await rude.addInitScript(() => {
      document.getElementById = () => null; // 画面の処理は動かさず、同じ場所の接続だけを持たせる
    });
    await rude.goto(page.url());
    await rude.evaluate(
      ([name, wait]) =>
        new Promise((ok, ng) => {
          const r = indexedDB.open(name);
          r.onerror = () => ng(r.error);
          r.onsuccess = () => {
            const d = r.result;
            window.kept = d;
            d.onversionchange = () => {
              if (wait) setTimeout(() => d.close(), wait);
            };
            ok();
          };
        }),
      [DB, ms],
    );
    return rude;
  };
test('N49: ほかの接続が保存先の削除を止めても、接続が切れれば消し終える', () =>
  scene({ size: 5000 }, hold(3000), async ({ page }) => gone(page)));
test('N49: 接続がいつまでも切れないときも、中身は先に空になる。接続が切れれば保存先も消える', () =>
  scene({ size: 5000 }, hold(0), async ({ page, held }) => {
    const left = await held.evaluate(async () => {
      const get = (s) =>
        new Promise((ok, ng) => {
          const r = window.kept.transaction(s).objectStore(s).getAll();
          r.onsuccess = () => ok(r.result.length);
          r.onerror = () => ng(r.error);
        });
      return [await get('items'), await get('meta')];
    });
    assert.deepEqual(left, [0, 0]);
    await held.evaluate(() => window.kept.close());
    await gone(page);
  }));

test('N49: 別のタブが読込みの途中で全消去しても、読み終えた古い内容を表示も保存もしない', () =>
  scene(
    {
      size: 5000,
      // 全件の読込みの結果だけを遅らせる
      prep: `(() => {
        const real = IDBObjectStore.prototype.getAll;
        IDBObjectStore.prototype.getAll = function late() {
          const fake = {};
          const r = real.call(this);
          r.onsuccess = () => setTimeout(() => { fake.result = r.result; window.readDone = true; fake.onsuccess?.(); }, window.lateMs || 0);
          return fake;
        };
      })()`,
    },
    async ({ page, other }) => {
      await other.evaluate(() => {
        window.lateMs = 2500;
        window.readDone = false;
      });
      await edit(page, '消すはずの別の顧客');
      await settled(page);
    },
    async ({ page, other }) => {
      await other.waitForFunction(() => window.readDone);
      await other.waitForTimeout(200);
      assert.deepEqual(await names(other), SAMPLES);
      await gone(page);
    },
  ));
