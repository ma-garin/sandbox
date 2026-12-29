// 全消去の後に古い内容が戻らないこと、端末に残す設定が再読込みなしで変わること、復旧手順（やること 31、42、49）
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { copyFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { open, closeBrowser } from './browser.mjs';
import { makeSamples } from '../src/samples.js';

const CAT = JSON.parse(readFileSync(new URL('../data/catalog.json', import.meta.url), 'utf8'));
const MANUAL = readFileSync(new URL('../docs/MANUAL.md', import.meta.url), 'utf8');
after(closeBrowser);
const withPage = async (fn, o) => {
  const app = await open(o);
  app.page.setDefaultTimeout(8000);
  try {
    await fn(app);
    assert.deepEqual(app.errors, []);
    assert.deepEqual(app.network, []);
  } finally {
    await app.close();
  }
};
const file = (name, x) => ({ name, mimeType: 'application/json', buffer: Buffer.from(typeof x === 'string' ? x : JSON.stringify(x)) });
const act = (page, a) => page.locator(`[data-act="${a}"]`).first();
const toast = (page, t) => page.locator('.toast', { hasText: t }).waitFor();
const yes = (page) => page.locator('#dialog button[value=yes]').click();
const field = (page, p) => page.locator(`[data-path="${p}"]`);
const setField = async (page, p, v) => {
  await field(page, p).fill(v);
  await page.keyboard.press('Tab');
  await page.waitForTimeout(80);
};
const settled = (page) =>
  page.waitForFunction(() => {
    const e = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(e);
    return !e.defaultPrevented;
  });
const wipe = async (page) => {
  await act(page, 'wipe').click();
  await yes(page);
  await toast(page, '全データを消去した');
};
const big = (n) => {
  const p = makeSamples(CAT)[0];
  const t = p.testResults;
  return {
    ...p,
    project: { ...p.project, id: 'BIG-1', name: '消すはずの大きい案件' },
    testResults: Array.from({ length: n }, (_, i) => ({ ...t[i % t.length], runId: `R-${i}`, testId: `TX-${i}` })),
  };
};
const take = async ({ page, go }, x) => {
  await go('import');
  await page.setInputFiles('#files', file('all.json', { ...x, schema: 'aidd-assurance/1' }));
  await act(page, 'impProject').click();
  await toast(page, '取り込んだ');
  await settled(page);
  await go('data');
};
// 保存先の中身を全部つないだ文字列。画面の処理を通さずに読む
const stored = (page) =>
  page.evaluate(async () => {
    const out = [JSON.stringify(localStorage), JSON.stringify(sessionStorage)];
    for (const { name } of await indexedDB.databases()) {
      const db = await new Promise((ok, ng) => {
        const r = indexedDB.open(name);
        r.onsuccess = () => ok(r.result);
        r.onerror = () => ng(r.error);
      });
      for (const s of db.objectStoreNames)
        out.push(
          await new Promise((ok) => {
            const r = db.transaction(s).objectStore(s).getAll();
            r.onsuccess = () => ok(JSON.stringify(r.result));
          }),
        );
      db.close();
    }
    return out.join('\n');
  });
const clean = async (...pages) => {
  for (const p of pages) assert.doesNotMatch(await stored(p), /消すはず/);
  for (const p of pages) assert.deepEqual(await p.locator('#project option').allInnerTexts(), await samples(p));
  for (const p of pages) {
    await p.reload();
    await p.waitForSelector('main h1');
    assert.deepEqual((await p.locator('#app').innerHTML()).match(/.{0,80}消すはず.{0,40}/g), null);
  }
};
const samples = async () => makeSamples(CAT).map((p) => p.project.name);

const LEFT = {
  書きかけの文: async (q) => {
    await field(q, 'project.name').click();
    await q.keyboard.type('追記');
  },
  書きかけの日付: async (q) => {
    await field(q, 'project.dueDate').focus();
    await q.keyboard.type('12');
  },
  確定前の選択: (q) =>
    q.evaluate(() => {
      const e = document.querySelector('[data-path="project.impact"]');
      e.focus();
      e.value = '小';
    }),
  開いている選択肢: async (q) => {
    await field(q, 'project.impact').click();
  },
  // 知らせが届く前の保存待ち
  保存待ち: (q) =>
    q.evaluate(() => {
      const e = document.querySelector('[data-path="project.client"]');
      e.focus();
      e.value = '消すはずの追記';
      e.dispatchEvent(new Event('change', { bubbles: true }));
    }),
};
for (const [label, prep] of Object.entries(LEFT))
  for (const size of [0, 5000])
    test(`N49: 別のタブに「${label}」があっても、全消去の後に古いデータが戻らない（${size ? '大きい' : '小さい'}データ）`, () =>
      withPage(async (app) => {
        const { page, context, go } = app;
        await go('data');
        if (size) await take(app, big(size));
        await setField(page, 'project.name', '消すはずの案件');
        await settled(page);
        const other = await context.newPage();
        await other.goto(page.url());
        await other.waitForSelector('main h1');
        await page.bringToFront();
        await act(page, 'wipe').click();
        await prep(other);
        await yes(page);
        await toast(page, '全データを消去した');
        await toast(other, '別のタブで全データが消去された');
        await page.waitForTimeout(500);
        await clean(page, other);
      }));

for (const size of [0, 5000])
  test(`N49: 消去の知らせが届かないタブの、遅れた保存でも古いデータが戻らない（${size ? '大きい' : '小さい'}データ）`, () =>
    withPage(async (app) => {
      const { page, context, go } = app;
      await go('data');
      if (size) await take(app, big(size));
      await setField(page, 'project.name', '消すはずの案件');
      await settled(page);
      const other = await context.newPage();
      await other.addInitScript(() => {
        window.addEventListener('storage', (e) => e.stopImmediatePropagation(), true);
        Object.defineProperty(document, 'hidden', { get: () => true });
        const later = window.setTimeout;
        // 保存の書込みだけを遅らせる
        window.setTimeout = (f, ms, ...a) => later(f, ms === 30 ? 1200 : ms, ...a);
      });
      await other.goto(page.url());
      await other.waitForSelector('main h1');
      await act(page, 'wipe').click();
      await LEFT.保存待ち(other);
      await yes(page);
      await toast(page, '全データを消去した');
      await other.waitForTimeout(1600);
      assert.doesNotMatch(await stored(page), /消すはず/);
      await page.reload();
      await page.waitForSelector('main h1');
      assert.doesNotMatch(await page.locator('#app').innerHTML(), /消すはず/);
    }));

test('N49: 消去する直前の変更と、読込みの途中だったファイルも、消去した後に戻らない', () =>
  withPage(async (app) => {
    const { page, context, go } = app;
    await go('data');
    await take(app, big(5000));
    const other = await context.newPage();
    // ファイルの読込みを、合図があるまで終わらせない
    await other.addInitScript(() => {
      const read = Blob.prototype.arrayBuffer;
      Blob.prototype.arrayBuffer = async function late() {
        await new Promise((ok) => {
          window.letGo = ok;
        });
        return read.call(this);
      };
    });
    await other.goto(`${page.url().split('#')[0]}#gates`);
    await other.waitForSelector('main h1');
    await other
      .locator('[data-evadd]')
      .first()
      .setInputFiles({ name: '消すはずの証跡.txt', mimeType: 'text/plain', buffer: Buffer.from('x') });
    await other.waitForFunction(() => window.letGo);
    await act(page, 'wipe').click();
    await LEFT.保存待ち(page);
    await yes(page);
    await toast(page, '全データを消去した');
    await toast(other, '別のタブで全データが消去された');
    await other.evaluate(() => window.letGo());
    await other.waitForTimeout(500);
    await clean(page, other);
  }));

const setPrefs = async ({ page, go }) => {
  await go('history');
  await page.locator('#who').fill('消すはずの担当');
  await page.getByRole('button', { name: 'この名前で記録する' }).click();
  await go('help');
  await page.locator('#ct').fill('消すはずの窓口');
  await page.getByRole('button', { name: '問合せ先を変える' }).click();
  // 見出しの違う表を取り込み、列の対応を覚えさせる
  await go('import');
  const buffer = Buffer.from('符号,消すはずのことがら,しめきり\nZ-1,席が足りない,2027/1/11\n');
  await page.setInputFiles('#files', { name: '1.csv', mimeType: 'text/plain', buffer });
  await page.locator('#map-0-0-target').selectOption({ label: '課題' });
  await page.locator('#map-0-0-id').selectOption({ label: '符号' });
  await page.locator('#map-0-0-title').selectOption({ label: '消すはずのことがら' });
  await act(page, 'impTable').click();
  await toast(page, '列の対応を覚えた');
  await go('import');
  await page.locator('#d-maps').waitFor();
};
const prefsOf = async ({ page, go }) => {
  await go('history');
  const editor = await page.locator('[data-testid=editor]').innerText();
  await go('help');
  const contact = await page.locator('[data-testid=contact]').innerText();
  await go('import');
  const maps = await page.locator('#d-maps').count();
  await go('data');
  return { editor, contact, maps };
};
const lastBy = async ({ page, go }, v) => {
  await go('data');
  await setField(page, 'project.client', v);
  await go('history');
  const by = await page.locator('table.hist tbody tr').first().locator('td').first().locator('small').innerText();
  await go('data');
  return by;
};
const NONE = { editor: '未入力', contact: 'このツールのリポジトリの Issues', maps: 0 };
const SET = { editor: '消すはずの担当', contact: '消すはずの窓口', maps: 1 };

test('N49: N42: 端末に残す設定（変更者名・問合せ先・列の対応・報告書の記録）は、全消去と控えからの復元で、再読込みなしに変わる', () =>
  withPage(async (app) => {
    const { page, context, go } = app;
    await setPrefs(app);
    await go('report');
    assert.deepEqual(await prefsOf(app), SET);
    const other = { page: await context.newPage() };
    other.go = (v) =>
      other.page.evaluate((x) => {
        window.location.hash = x;
        return new Promise((r) => {
          setTimeout(r, 100);
        });
      }, v);
    await other.page.goto(page.url());
    await other.page.waitForSelector('main h1');
    assert.deepEqual(await prefsOf(other), SET);
    const [d] = await Promise.all([page.waitForEvent('download'), act(page, 'backup').click()]);
    const text = readFileSync(await d.path(), 'utf8');
    await wipe(page);
    assert.deepEqual(await prefsOf(app), NONE);
    assert.equal(await lastBy(app, '消去の後'), '未入力');
    await toast(other.page, '更新された');
    assert.deepEqual(await prefsOf(other), NONE);
    assert.doesNotMatch(await stored(page), /消すはず/);
    // 復元の直後の変更から、控えの名前で記録する
    await page.setInputFiles('#backup-file', file('b.json', text));
    await yes(page);
    await toast(page, '戻した');
    assert.equal(await lastBy(app, '復元の後'), '消すはずの担当');
    assert.deepEqual(await prefsOf(app), SET);
    assert.deepEqual(await prefsOf(other), SET);
    assert.equal(await lastBy(other, '別のタブでも'), '消すはずの担当');
    const keys = await page.evaluate(() => Object.keys(localStorage).sort());
    for (const k of Object.keys(JSON.parse(text).body.settings)) assert.ok(keys.includes(k), k);
  }));

test('N42: 端末に保存できない環境でも、変更者名と列の対応が控えに入り、復元と全消去が効く', () =>
  withPage(async (app) => {
    const { page } = app;
    await page.addInitScript(() => {
      Storage.prototype.setItem = () => {
        throw new DOMException('いっぱい', 'QuotaExceededError');
      };
    });
    await page.reload();
    await page.waitForSelector('main h1');
    await setPrefs(app);
    assert.deepEqual(await prefsOf(app), SET);
    const [d] = await Promise.all([page.waitForEvent('download'), act(page, 'backup').click()]);
    const text = readFileSync(await d.path(), 'utf8');
    assert.match(text, /消すはずの担当/);
    await wipe(page);
    assert.deepEqual(await prefsOf(app), NONE);
    await page.setInputFiles('#backup-file', file('b.json', text));
    await yes(page);
    await toast(page, '戻した');
    assert.deepEqual(await prefsOf(app), SET);
  }));

// ---- 復旧手順 ----
const restore = async (text, want) =>
  withPage(async ({ page, go }) => {
    await go('data');
    await page.setInputFiles('#backup-file', file('b.json', text));
    await yes(page);
    await toast(page, '戻した');
    assert.ok((await page.locator('#project option').allInnerTexts()).includes(want));
    await go('history');
    assert.equal(await page.locator('[data-testid=editor]').innerText(), '消すはずの担当');
  });
const CODE = MANUAL.match(/```js\n([\s\S]*?)```/)?.[1] || '';
for (const size of [0, 5000]) {
  const name = size ? '消すはずの大きい案件' : '消すはずの案件';
  const prepare = async (app) => {
    const { page, go } = app;
    await go('history');
    await page.locator('#who').fill('消すはずの担当');
    await page.getByRole('button', { name: 'この名前で記録する' }).click();
    await go('data');
    if (size) await take(app, big(size));
    else await setField(page, 'project.name', name);
    await settled(page);
  };
  test(`N31: 画面が開かないとき、手引きの貼付け用の文で、全案件を控えとして取り出して戻せる（${size ? '大きい' : '小さい'}データ）`, async () => {
    const app = await open();
    try {
      await prepare(app);
      // 画面の処理が最初で止まる状態にする
      await app.page.addInitScript(() => {
        document.getElementById = () => {
          throw new Error('開けない');
        };
      });
      await app.page.reload();
      assert.equal(await app.page.locator('main h1').count(), 0);
      const [d] = await Promise.all([app.page.waitForEvent('download'), app.page.evaluate(CODE)]);
      await restore(readFileSync(await d.path(), 'utf8'), name);
    } finally {
      await app.close();
    }
  });
  test(`N31: 「画面を開けない」と出たときは、その場のボタンで全案件を控えとして取り出せる（${size ? '大きい' : '小さい'}データ）`, async () => {
    const app = await open();
    try {
      await prepare(app);
      await app.page.addInitScript(() => {
        Object.defineProperty(document, 'title', {
          set() {
            throw new Error('描けない');
          },
        });
      });
      await app.page.reload();
      await app.page.locator('main .error', { hasText: '画面を開けない' }).waitFor();
      const [d] = await Promise.all([
        app.page.waitForEvent('download'),
        app.page.getByRole('button', { name: '保存データを書き出す' }).click(),
      ]);
      await restore(readFileSync(await d.path(), 'utf8'), name);
    } finally {
      await app.close();
    }
  });
}

test('N31: index.html を同じ場所で置き換えても、同じブラウザなら保存データが残る', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'aidd-'));
  const path = join(dir, 'index.html');
  const src = process.env.GUI_HTML || fileURLToPath(new URL('../index.html', import.meta.url));
  copyFileSync(src, path);
  try {
    await withPage(async ({ page }) => {
      const at = `${pathToFileURL(path).href}#data`;
      await page.goto(at);
      await setField(page, 'project.name', '残る案件');
      await settled(page);
      writeFileSync(path, '壊れたファイル');
      await page.goto('about:blank');
      await page.goto(at);
      assert.equal(await page.locator('main').count(), 0);
      copyFileSync(src, path);
      await page.goto('about:blank');
      await page.goto(at);
      await page.waitForSelector('main h1');
      assert.equal(await field(page, 'project.name').inputValue(), '残る案件');
    });
  } finally {
    rmSync(dir, { recursive: true });
  }
});

test('N31: 復旧手順は、画面と手引きで同じ。一括の控えの書き出しと戻し方を案内し、中身のない値を控えさせない', () =>
  withPage(async ({ page, go }) => {
    await go('help');
    const flat = (s) => s.replace(/[\s`]/g, '');
    const main = await page.locator('main').innerText();
    for (const t of [main, MANUAL]) {
      assert.match(t, /一括の控えを書き出す/);
      assert.match(t, /一括の控えから戻す/);
      assert.doesNotMatch(t, /値を控えて/);
    }
    const steps = await page.locator('[data-recovery] li').allInnerTexts();
    assert.ok(steps.length >= 8);
    for (const s of steps) assert.ok(flat(MANUAL).includes(flat(s)), s);
    assert.equal(flat(await page.locator('#rescue-code').inputValue()), flat(CODE));
  }));

test('N31: N42: 一括の控えを取込みの画面で選ぶと、正しい戻し先を示す', () =>
  withPage(async ({ page, go }) => {
    await go('data');
    const [d] = await Promise.all([page.waitForEvent('download'), act(page, 'backup').click()]);
    await go('import');
    await page.setInputFiles('#files', await d.path().then((p) => file('控え.json', readFileSync(p, 'utf8'))));
    await page.locator('main .error', { hasText: /一括の控え.*「案件データ」.*「一括の控えから戻す」/ }).waitFor();
  }));
