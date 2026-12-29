// 画面試験 TG01〜TG15, TG27。期待値は quality/plan.json、data/golden.json、data/catalog.json から取る。
import test, { after, describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { open, closeBrowser, parallel } from './browser.mjs';

const CAT = JSON.parse(readFileSync(new URL('../data/catalog.json', import.meta.url), 'utf8'));
const FEATURES = ['dash', 'pmo', 'diag', 'spec', 'audit', 'gates', 'release', 'guard', 'harness', 'vendor', 'metrics', 'risk', 'skill', 'knowledge'];
const VIEWS = [...FEATURES, 'findings', 'import', 'data', 'report'];

after(closeBrowser);

/** 画面を開き、本体を実行し、例外と外部通信が無いことを確かめて閉じる。 */
async function withPage(fn, opt) {
  const app = await open(opt);
  try {
    await fn(app);
    assert.deepEqual(app.errors, [], '画面の例外');
    assert.deepEqual(app.network, [], '外部への通信');
  } finally { await app.close(); }
}
const verdict = (page) => page.locator('main [data-testid="verdict"]').first();
const label = async (page) => (await verdict(page).locator('strong').innerText()).replace(/^[✓✕!?–]\s*/, '').trim();
const flat = async (loc) => (await loc.innerText()).replace(/\s+/g, ' ');
const cardOf = (page, heading) => page.locator('main section.card').filter({ has: page.locator('h2', { hasText: heading }) }).first();
const pick = (page, id) => page.locator('header select').selectOption(id);

async function newProject(app) {
  await app.go('dash');
  await app.page.getByRole('button', { name: '案件を作る' }).click();
  await app.page.getByRole('heading', { level: 1, name: '案件データ' }).waitFor();
}
async function paste(app, text, button) {
  await app.go('import');
  const d = app.page.locator('details', { hasText: '貼り付けて取り込む' });
  if (!(await d.evaluate((e) => e.open))) await d.locator('summary').click();
  await app.page.getByLabel('貼り付ける内容').fill(text);
  await app.page.getByRole('button', { name: '読み取る' }).click();
  await app.page.getByRole('button', { name: button }).click();
}
const csv = (rows) => rows.map((r) => r.join(',')).join('\n');
const answer = (page, id, a) => page.getByRole('group', { name: `${id}の回答` }).getByRole('button', { name: { yes: 'はい', no: 'いいえ', unknown: '不明' }[a], exact: true }).click();
const CORE = CAT.diagnosis.questions.filter((q) => q.core);
async function answerAllGood(app) {
  await newProject(app); await app.go('diag');
  for (const q of CORE) await answer(app.page, q.id, q.good);
}

describe('e2e-a', { concurrency: parallel(4) }, () => {
  test('TG01 14機能の画面を順に開くと判定結果が出る', () => withPage(async (app) => {
    const { page } = app;
    const want = {
      dash: /出荷保留の勧告[\s\S]*出荷可の勧告|出荷可の勧告[\s\S]*出荷保留の勧告/, pmo: /出荷保留の勧告/, diag: /(着手可|条件付きで着手可|着手保留)[\s\S]*20\/20問/,
      spec: /要求 8件のうち \d+件に指摘/, audit: /受入保留の勧告/, gates: /出荷保留の勧告/, release: /出荷保留の勧告/, guard: /遮断試験は不合格/,
      harness: /AI実行の開始を保留/, vendor: /B社[\s\S]*受入保留/, metrics: /総費用は ＋40,000円/, risk: /破綻の兆候あり/, skill: /不足している役割あり/, knowledge: /対応する事例 [1-9]\d*件/,
    };
    for (const v of FEATURES) {
      await page.locator(`nav a[href="#${v}"]`).click();
      await page.waitForFunction((x) => document.querySelector(`nav a[href="#${x}"]`)?.getAttribute('aria-current') === 'page', v);
      const text = await page.locator('main').innerText();
      assert.doesNotMatch(text, /この画面を表示できない|undefined|NaN|\[object/, v);
      assert.match(text, want[v], v);
    }
  }));

  test('TG02 空の案件は未回答で着手可にならず、どの1問を不明にしても着手可にならない', () => withPage(async (app) => {
    const { page } = app;
    await newProject(app); await app.go('diag');
    assert.notEqual(await label(page), '着手可', '未回答');
    assert.match(await flat(verdict(page)), /0\/20問に回答/);
    for (const q of CORE.slice(0, -1)) await answer(page, q.id, q.good);
    assert.notEqual(await label(page), '着手可', '1問だけ未回答');
    await answer(page, CORE.at(-1).id, CORE.at(-1).good);
    assert.equal(await label(page), '着手可', '対照: 全問良好');
    const passed = [];
    for (const q of CORE) {
      await answer(page, q.id, 'unknown');
      if (await label(page) === '着手可') passed.push(q.id);
      await answer(page, q.id, q.good);
      assert.equal(await label(page), '着手可', `${q.id} を戻した`);
    }
    assert.deepEqual(passed, [], '1問が不明でも着手可になる設問');
  }));

  test('TG03 停止条件の設問を1つ悪い回答にすると着手保留になる', () => withPage(async (app) => {
    const { page } = app;
    await answerAllGood(app);
    assert.equal(await label(page), '着手可');
    const stops = CORE.filter((q) => q.stop);
    assert.ok(stops.length >= 1);
    for (const q of stops) {
      await answer(page, q.id, q.good === 'yes' ? 'no' : 'yes');
      assert.equal(await label(page), '着手保留', q.id);
      await answer(page, q.id, q.good);
      assert.equal(await label(page), '着手可', `${q.id} を戻した`);
    }
  }));

  test('TG04 標本PJ-LIBの照合結果', () => withPage(async (app) => {
    const { page } = app;
    await app.go('audit');
    assert.equal(await label(page), '受入保留の勧告');
    assert.match(await flat(verdict(page)), /必須試験 13件のうち 4件/);
    const gap = await flat(cardOf(page, '報告と照合結果の差'));
    assert.match(gap, /13\/13件 100%/);
    assert.match(gap, /9\/13件 69\.2%/);
    const cells = page.getByRole('list', { name: '必須試験の状態' }).getByRole('listitem');
    assert.equal(await cells.count(), 13);
    assert.deepEqual(await cells.filter({ hasText: '有効記録なし' }).locator('b').allInnerTexts(), ['T09', 'T10', 'T12', 'T13']);
    assert.equal(await cells.filter({ hasText: '合格確定' }).count(), 9);
  }));

  test('TG05 T02を欠く12行は受入保留、T02の合格を足すと受入可', () => withPage(async (app) => {
    const { page } = app;
    const ids = Array.from({ length: 13 }, (_, i) => `T${String(i + 1).padStart(2, '0')}`);
    await newProject(app);
    const ver = page.getByLabel('対象版', { exact: true });
    await ver.fill('APP-17'); await ver.press('Tab');
    await page.getByText('対象版 APP-17').first().waitFor();
    await paste(app, csv([['試験ID', '確認内容'], ...ids.map((i) => [i, `確認${i}`])]), '必須試験の一覧に取り込む');
    await paste(app, csv([['試験ID', '対象版', '結果'], ...ids.filter((i) => i !== 'T02').map((i) => [i, 'APP-17', '合格'])]), '試験結果に取り込む');
    await app.go('audit');
    assert.equal(await label(page), '受入保留の勧告');
    const cell = page.getByRole('list', { name: '必須試験の状態' }).getByRole('listitem').filter({ has: page.locator('b', { hasText: 'T02' }) });
    assert.match(await cell.innerText(), /有効記録なし/);
    assert.match(await flat(cardOf(page, '報告と照合結果の差')), /12\/13件/);
    await paste(app, csv([['試験ID', '対象版', '結果'], ['T02', 'APP-17', '合格']]), '試験結果に取り込む');
    await app.go('audit');
    assert.equal(await label(page), '受入可の勧告');
    assert.match(await cell.innerText(), /合格確定/);
    assert.match(await flat(cardOf(page, '報告と照合結果の差')), /13\/13件 100%/);
  }));

  test('TG06 合否の語が読み取れない結果は合格に数えない', () => withPage(async (app) => {
    const { page } = app;
    const words = ['合格予定', '不合格ではない', 'OK?', 'pass?', 'たぶん成功', '-', '', '100', 'not passed', '合格（条件付き）', 'TRUE', '済'];
    const ids = words.map((_, i) => `U${String(i + 1).padStart(2, '0')}`);
    await newProject(app);
    const ver = page.getByLabel('対象版', { exact: true });
    await ver.fill('V1'); await ver.press('Tab');
    await page.getByText('対象版 V1').first().waitFor();
    await paste(app, csv([['試験ID', '確認内容'], ...['C00', ...ids].map((i) => [i, i])]), '必須試験の一覧に取り込む');
    await paste(app, csv([['試験ID', '対象版', '結果'], ['C00', 'V1', '合格'], ...words.map((w, i) => [ids[i], 'V1', w])]), '試験結果に取り込む');
    await app.go('audit');
    assert.equal(await label(page), '受入保留の勧告');
    const cells = page.getByRole('list', { name: '必須試験の状態' }).getByRole('listitem');
    assert.equal(await cells.count(), words.length + 1);
    assert.deepEqual(await cells.filter({ hasText: '合格確定' }).locator('b').allInnerTexts(), ['C00']);
    assert.match(await flat(cardOf(page, '報告と照合結果の差')), new RegExp(`1/${words.length + 1}件`));
  }));

  test('TG07 条件充足の関門は不明で確認待ち、不成立で保留になる', () => withPage(async (app) => {
    const { page } = app;
    await pick(page, 'PJ-LIB2'); await app.go('gates');
    const head = page.locator('#g-G0 > header');
    const other = page.locator('#g-G1 > header');
    assert.match(await head.innerText(), /条件充足/);
    const otherBefore = await other.innerText();
    const sel = page.getByLabel(/^G0-1 /);
    for (const [v, want] of [['unknown', '確認待ち'], ['ng', '保留'], ['', '確認待ち'], ['ok', '条件充足']]) {
      await sel.selectOption(v);
      await page.waitForFunction((w) => document.querySelector('#g-G0 > header').innerText.includes(w), want, { timeout: 3000 }).catch(() => {});
      assert.ok((await head.innerText()).includes(want), `G0-1=${v || '未確認'} → ${want}。実際: ${await head.innerText()}`);
      assert.equal(await other.innerText(), otherBefore);
    }
  }));

  test('TG08 曖昧な要求を追加すると根拠の語句と質問が出る', () => withPage(async (app) => {
    const { page } = app;
    await app.go('spec');
    const reqs = page.locator('main .req');
    const before = await reqs.count();
    await page.getByLabel('追加する要求').fill('現行どおり、翌営業日までに通知する。');
    await page.getByRole('button', { name: '追加して点検' }).click();
    assert.equal(await reqs.count(), before + 1);
    const added = reqs.filter({ hasText: '現行どおり、翌営業日までに通知する。' });
    assert.equal(await added.count(), 1);
    assert.ok((await added.locator('mark').allInnerTexts()).includes('現行どおり'));
    const t = await added.innerText();
    assert.match(t, /「現行どおり」/);
    assert.match(t, /質問: .*現行どおり.*(範囲|どの).*ですか/);
  }));

  test('TG09 決裁事項に選択肢・推奨・決裁者・未決の影響が出る', () => withPage(async (app) => {
    const { page } = app;
    await app.go('pmo');
    const items = cardOf(page, '決めること').locator('article');
    const n = await items.count();
    assert.ok(n >= 1);
    assert.match(await cardOf(page, '決めること').locator('h2').innerText(), new RegExp(`${n}件`));
    for (let i = 0; i < n; i += 1) {
      const a = items.nth(i); const title = await a.locator('h3').innerText();
      assert.ok(await a.getByRole('radio').count() >= 2, `${title}: 選択肢`);
      assert.equal(await a.locator('label', { hasText: '推奨' }).count(), 1, `${title}: 推奨`);
      const meta = await a.locator('p', { hasText: '期限' }).first().innerText();
      assert.ok(meta.split('期限')[0].trim().length >= 2, `${title}: 決裁者`);
      assert.match(await a.innerText(), /決めない場合: \S{4,}/, title);
    }
  }));

  test('TG10 禁止20件の内訳と不合格。成立を遮断に直すと不合格でなくなる', () => withPage(async (app) => {
    const { page } = app;
    await app.go('guard');
    assert.match(await label(page), /不合格/);
    assert.match(await flat(verdict(page)), /20件: 遮断 17、成立 1、不明 2。.*誤って拒否 3/);
    await page.locator('summary', { hasText: '遮断試験の結果' }).click();
    // 成立した禁止操作の行を探す（61行あるのでページを送る）
    const fold = page.locator('details', { hasText: '遮断試験の結果' });
    let done = false;
    while (!done) {
      const rows = fold.locator('tbody tr');
      for (let i = 0; i < await rows.count() && !done; i += 1) {
        const s = rows.nth(i).locator('select');
        if (await s.nth(0).inputValue() === 'deny' && await s.nth(1).inputValue() === 'done') { await s.nth(1).selectOption('denied'); done = true; }
      }
      if (!done) await fold.getByRole('button', { name: '次' }).click();
    }
    await page.waitForFunction(() => /成立 0/.test(document.querySelector('[data-testid="verdict"]').innerText));
    assert.match(await flat(verdict(page)), /遮断 18、成立 0、不明 2/);
    assert.doesNotMatch(await label(page), /不合格|確認済み|遮断を確認/);
  }));

  test('TG11 実演なしで所見が増え、実演ありに戻すと消える', () => withPage(async (app) => {
    const { page } = app;
    await app.go('harness');
    const own = cardOf(page, /^指摘$/).locator('tbody tr');
    const tested = page.getByLabel('作業単位で破棄する隔離環境の実演');
    const row = page.locator('main tbody tr').filter({ has: tested });
    const before = await own.count();
    assert.match(await row.innerText(), /実証済み/);
    await tested.selectOption('no');
    await page.waitForFunction(() => document.querySelector('main').innerText.includes('未実証 3'));
    assert.equal(await own.count(), before + 1);
    assert.equal(await own.filter({ hasText: '作業単位で破棄する隔離環境' }).count(), 1);
    assert.match(await row.innerText(), /未実証/);
    await tested.selectOption('yes');
    await page.waitForFunction(() => document.querySelector('main').innerText.includes('未実証 2'));
    assert.equal(await own.count(), before);
    assert.equal(await own.filter({ hasText: '作業単位で破棄する隔離環境' }).count(), 0);
  }));

  test('TG12 PJ-LIBの費用と損益分岐', () => withPage(async (app) => {
    const { page } = app;
    await app.go('metrics');
    const cost = await flat(cardOf(page, 'AI利用の費用と効果'));
    assert.match(cost, /工数は 20人時減った/);
    assert.match(cost, /総費用は ＋40,000円/);
    assert.match(cost, /25人時の削減が必要/);
    assert.match(cost, /総費用 1,920,000円 1,960,000円 ＋40,000円/);
    assert.match(await flat(cardOf(page, '損益分岐')), /必要な件数は 116件、見込みは 90件/);
  }));

  test('TG13 PJ-LIBの破綻の兆候', () => withPage(async (app) => {
    const { page } = app;
    await app.go('risk');
    const sig = cardOf(page, '実装の増加に').locator('.signals > div');
    const get = async (name) => flat(sig.filter({ has: page.locator('h3', { hasText: name }) }));
    assert.match(await get('実装完了'), /100.*180.*1\.8倍/);
    assert.match(await get('レビュー待ち'), /前 10 後 65 .*6\.5倍/);
    assert.match(await get('手戻り率'), /前 8 後 23 /);
    assert.match(await get('検証工数'), /前 200 後 340 .*1\.7倍/);
  }));

  test('TG14 B社の申告不一致と配布物の不一致が出て、A社には出ない', () => withPage(async (app) => {
    const { page } = app;
    await app.go('vendor');
    const a = await flat(cardOf(page, 'A社')); const b = await flat(cardOf(page, 'B社'));
    assert.match(b, /AI不使用の申告と実行記録が食い違う/);
    assert.match(b, /試験した配布物と納入した配布物が違う/);
    assert.match(b, /b902.*c7d1/);
    assert.match(b, /受入保留/);
    assert.doesNotMatch(a, /食い違う|配布物が違う|不一致|受入保留/);
    assert.match(a, /照合済み/);
  }));

  test('TG15 R09の担当不在とR11の4時間不足', () => withPage(async (app) => {
    const { page } = app;
    await app.go('skill');
    const rows = cardOf(page, '役割の充足').locator('tbody tr');
    const r09 = await flat(rows.filter({ hasText: 'R09' })); const r11 = await flat(rows.filter({ hasText: 'R11' }));
    assert.match(r09, /不在/);
    assert.match(r09, /0\/6時間/);
    assert.match(r11, /時間不足/);
    assert.match(r11, /8\/12時間/);
    assert.match(await flat(cardOf(page, /^指摘$/)), /必要12時間、確保8時間（4時間不足）/);
  }));

  for (const width of [360, 720, 884, 1440]) {
    test(`TG27 幅${width}pxで全画面に横はみ出しがない（折りたたみを開いた状態を含む）`, () => withPage(async (app) => {
      const { page } = app; const bad = [];
      for (const id of ['PJ-LIB', 'PJ-LIB2', 'PJ-INV']) {
        await app.go('dash'); await pick(page, id);
        for (const v of VIEWS) {
          await app.go(v);
          for (const open of [false, true]) {
            if (open) await page.evaluate(() => document.querySelectorAll('main details').forEach((d) => { d.open = true; }));
            const r = await page.evaluate(() => {
              const de = document.documentElement; const vw = de.clientWidth;
              const scrolls = (e) => { for (let p = e.parentElement; p && p !== document.body; p = p.parentElement) if (/auto|scroll|hidden/.test(getComputedStyle(p).overflowX)) return true; return false; };
              const out = [...document.querySelectorAll('main *, header.top *')].filter((e) => e.checkVisibility() && e.getBoundingClientRect().width > 0 && e.getBoundingClientRect().right > vw + 1 && !scrolls(e)).slice(0, 3)
                .map((e) => `${e.tagName}.${e.className}(${Math.round(e.getBoundingClientRect().right)})`);
              return { sw: de.scrollWidth, vw, out };
            });
            if (r.sw > r.vw || r.out.length) bad.push(`${id}/${v}${open ? '/開' : ''}: scroll ${r.sw}>${r.vw} ${r.out.join(' ')}`);
          }
        }
      }
      assert.deepEqual(bad, []);
    }, { width, height: 800 }));
  }
});
