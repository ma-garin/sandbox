// 週ごとの版・変更履歴・証跡・会議の画面。
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { open, closeBrowser } from './browser.mjs';

after(closeBrowser);
const { base } = JSON.parse(readFileSync(new URL('../data/golden-add.json', import.meta.url)));
const KEY = 'aiddAssurance:state';
const src = (id, severity, title) => ({ feature: 'ソース走査', ruleId: 'SC-90', severity, title, target: id, evidence: '根拠', action: '是正', owner: '開発', status: '候補', section: '' });
const make = (more = {}) => ({ ...structuredClone(base), project: { ...base.project, id: 'PB', name: '案件A' }, sourceFindings: [src('S1', 'High', '題1'), src('S2', 'High', '題2')], ...more });
const withState = async (project, fn, size) => {
  const app = await open(size);
  const { page } = app;
  page.setDefaultTimeout(8000);
  const mine = () => page.evaluate((k) => { const s = JSON.parse(localStorage.getItem(k)); return s.projects.find((p) => p.project.id === s.current); }, KEY);
  try {
    await page.evaluate(([k, p]) => localStorage.setItem(k, JSON.stringify({ v: 1, projects: [p], current: p.project.id, cases: [] })), [KEY, project]);
    await page.reload();
    await page.waitForSelector('main h1');
    await fn({ ...app, mine, main: page.locator('main'), toast: page.locator('.toast'), find: (key, k) => page.locator(`[data-find="${key}"][data-k="${k}"]`) });
    assert.deepEqual(app.errors, [], '画面の例外がない');
    assert.deepEqual(app.network, [], '外部通信がない');
  } finally {
    await app.close();
  }
};
const file = (name, text) => ({ name, mimeType: 'text/plain', buffer: Buffer.from(text) });
const settle = async ({ find, page }, key) => {
  await find(key, 'status').selectOption('却下');
  await find(key, 'note').fill('誤検出');
  await find(key, 'note').press('Tab');
  await find(key, 'by').fill('QA');
  await find(key, 'by').press('Tab');
  await page.waitForTimeout(80);
};
const paper = async ({ go, page }) => {
  await go('report');
  await page.getByRole('button', { name: '週次報告書' }).click();
  return page.locator('#paper').innerText();
};

test('N14: 版を保存してから指摘を片付けると、週次報告書とダッシュボードに、新規・解消・継続の件数と判定の変化が出る', () =>
  withState(make(), async (app) => {
    const { page, go, main, mine } = app;
    await go('history');
    await page.getByRole('button', { name: '今週の版を保存' }).click();
    await page.waitForFunction((k) => JSON.parse(localStorage.getItem(k)).projects[0].snapshots?.length === 1, KEY);
    await go('findings');
    await settle(app, 'SC-90|S1');
    await settle(app, 'SC-90|S2');
    await go('data');
    await page.evaluate(() => document.querySelectorAll('details').forEach((d) => { d.open = true; }));
    const text = await paper(app);
    // もとからある2件が継続、題1・題2が解消、新規はなし
    assert.match(text, /新規の指摘\s+解消した指摘\s+継続中の指摘\s+0件\s+2件\s+2件/);
    assert.match(text, /出荷・受入の勧告\s+出荷保留の勧告\s+出荷可の勧告/);
    await go('dash');
    const row = main.locator('tr', { hasText: '第1版' });
    assert.deepEqual((await row.locator('td').allInnerTexts()).slice(2, 5), ['0件', '2件', '2件']);
    assert.match(await row.innerText(), /出荷・受入の勧告: 出荷保留の勧告→出荷可の勧告/);
    assert.equal((await mine()).snapshots[0].by, '未入力');
  }));

test('N15: 状況を2回変えると2件残り、名前は端末に残り、書き出して取り込み直しても消えない', () =>
  withState(make(), async (app) => {
    const { page, go, main, mine, find } = app;
    await go('findings');
    await find('SC-90|S1', 'status').selectOption('対応中');
    await go('history');
    assert.equal(await page.getByTestId('editor').innerText(), '未入力');
    await page.getByLabel('変更者の名前').fill('担当1');
    await page.getByRole('button', { name: 'この名前で記録する' }).click();
    await page.reload();
    await page.waitForSelector('main h1');
    assert.equal(await page.getByTestId('editor').innerText(), '担当1');
    await go('findings');
    await find('SC-90|S1', 'status').selectOption('解消');
    await go('history');
    const rows = main.locator('table.hist tbody tr');
    assert.equal(await rows.count(), 2);
    const cells = (await rows.locator('td').allInnerTexts()).map((x) => x.replace(/\s+/g, ' ').trim());
    assert.match(cells[0], /^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d ?担当1$/);
    assert.match(cells[1], /指摘 SC-90\|S1 状況/);
    assert.deepEqual([cells[2], cells[3], cells[6], cells[7]], ['対応中', '解消', '未対応', '対応中']);
    assert.match(cells[4], /未入力$/);
    // 画面には、履歴を直す欄も消す釦もない
    assert.equal(await main.locator('table.hist :is(input, button, select, textarea)').count(), 0);
    const before = (await mine()).history.log;
    await go('data');
    const [dl] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: '案件データを書き出す' }).click()]);
    const text = readFileSync(await dl.path(), 'utf8');
    await page.evaluate((k) => localStorage.removeItem(k), KEY);
    await page.reload();
    await page.waitForSelector('main h1');
    await go('import');
    await page.locator('input#files').setInputFiles({ name: 'PB.json', mimeType: 'application/json', buffer: Buffer.from(text) });
    await main.locator('[data-act="impProject"]').click();
    await page.waitForFunction((k) => JSON.parse(localStorage.getItem(k) || '{}').current === 'PB', KEY);
    assert.deepEqual((await mine()).history.log.slice(0, 2), before);
    await go('history');
    assert.equal(await main.locator('table.hist tbody tr', { hasText: 'SC-90|S1' }).count(), 2);
    assert.equal(await main.locator('[role=alert]').count(), 0);
  }));

test('N15: 担当・期限・案件データの変更と、取消し・やり直しが残る。別の変更をするとやり直せない', () =>
  withState(make(), async (app) => {
    const { page, go, mine, find } = app;
    await go('findings');
    await find('SC-90|S1', 'assignee').fill('開発1');
    await find('SC-90|S1', 'assignee').press('Tab');
    await page.waitForTimeout(80);
    await find('SC-90|S1', 'due').fill('2026-04-10');
    await find('SC-90|S1', 'due').press('Tab');
    await page.waitForTimeout(80);
    await go('data');
    await page.locator('#f-project-candidateVersion').fill('V9');
    await page.locator('#f-project-candidateVersion').press('Tab');
    await page.waitForTimeout(80);
    assert.equal(await page.locator('#redo').count(), 0);
    await page.locator('#undo').click();
    assert.equal((await mine()).project.candidateVersion, 'V2');
    await page.locator('#redo').click();
    assert.equal((await mine()).project.candidateVersion, 'V9');
    assert.equal(await page.locator('#redo').count(), 0);
    assert.deepEqual((await mine()).history.log.map((e) => [e.path.at(-1), e.from, e.to, e.via || '']), [
      ['assignee', '', '開発1', ''],
      ['due', '', '2026-04-10', ''],
      ['candidateVersion', 'V2', 'V9', ''],
      ['candidateVersion', 'V9', 'V2', '取消し'],
      ['candidateVersion', 'V2', 'V9', 'やり直し'],
    ]);
    await page.locator('#undo').click();
    await page.locator('#f-project-client').fill('顧客1');
    await page.locator('#f-project-client').press('Tab');
    await page.waitForTimeout(80);
    assert.equal(await page.locator('#redo').count(), 0);
  }));

test('N15: 履歴を画面の外で書き換えた案件は、つながりが合わないと知らせる', () =>
  withState(make({ history: { log: [{ at: '2026-01-01 00:00:00', by: '別人', op: '変更', path: ['project', 'phase'], from: 'a', to: 'b', h: '0000000000000000' }] } }), async ({ go, main }) => {
    await go('history');
    assert.match(await main.locator('[role=alert]').innerText(), /1件目から、記録のつながりが合わない/);
  }));

test('N20: 指摘・必須試験・関門の3か所から証跡を付け、中身を差し替えると不一致、同じなら一致と出る', () =>
  withState(make(), async (app) => {
    const { page, go, main, mine, toast } = app;
    const places = [
      ['findings', 'finding', '[data-evadd="finding"][data-ref="SC-90|S1"]'],
      ['audit', 'test', '[data-evadd="test"]'],
      ['gates', 'gate', '[data-evadd="gate"]'],
    ];
    for (const [i, [view, kind, at]] of places.entries()) {
      await go(view);
      await main.locator(at).first().setInputFiles(file(`記録${i}.txt`, 'abc'));
      await main.locator('.ev1', { hasText: `記録${i}.txt` }).first().waitFor();
      const e = (await mine()).evidence.at(-1);
      assert.deepEqual([e.kind, e.name, e.size, e.sha256, e.by], [kind, `記録${i}.txt`, 3, 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad', '未入力']);
      assert.match(e.at, /^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d$/);
      const cell = main.locator('.ev1', { hasText: `記録${i}.txt` }).first();
      await cell.locator('input').setInputFiles(file(`記録${i}.txt`, 'abd'));
      await cell.locator('.chip.bad', { hasText: '不一致' }).waitFor();
      assert.match(await toast.innerText(), /不一致/);
    }
    await go('evidence');
    const row = main.locator('tbody tr').first();
    assert.match(await row.innerText(), /不一致/);
    await row.locator('input').setInputFiles(file('別名.txt', 'abc'));
    await row.locator('.chip.ok', { hasText: '一致' }).waitFor();
    // ファイルの中身は保存しない
    assert.ok(!JSON.stringify((await mine()).evidence).includes('"abc"'));
    assert.ok((await mine()).history.log.some((e) => e.path[0] === 'evidence' && e.to === '不一致'));
  }));

test('N23: 担当別の催促文をコピーでき、会議の決定が次の週次報告書に載る', () =>
  withState(make({ issues: [{ id: 'IS-01', title: '課題1', owner: '開発1', due: '2026-04-10', status: 'open' }, { id: 'IS-02', title: '課題2', owner: '開発2', due: '2026-04-19', status: 'open' }] }), async (app) => {
    const { page, go, main, mine, context } = app;
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    await go('meeting');
    await page.locator('#mt-date').fill('2026-04-17');
    await page.locator('#mt-attendees').fill('PM、QA');
    await page.locator('#mt-agenda').fill('出荷判定');
    await page.locator('#mt-decisions').fill('V3で再試験する\n顧客へ報告する');
    await page.locator('#mt-hw-0').fill('環境を直す');
    await page.locator('#mt-hwo-0').fill('開発1');
    await page.locator('#mt-hwd-0').fill('2026-04-18');
    await page.getByRole('button', { name: '会議を記録' }).click();
    await main.locator('td', { hasText: 'V3で再試験する' }).waitFor();
    assert.equal(await page.locator('#mt-agenda').inputValue(), '');
    await page.evaluate(() => { window.copied = ''; Object.defineProperty(navigator, 'clipboard', { value: { writeText: async (t) => { window.copied = t; } } }); });
    const box = main.locator('.dun', { hasText: '開発1' });
    await box.getByRole('button', { name: '催促文をコピー' }).click();
    await page.waitForFunction(() => window.copied);
    const text = await page.evaluate(() => window.copied);
    for (const s of ['開発1 様', 'IS-01', '課題1', '2026-04-10（10日超過）', 'MT-01-1', '環境を直す', '2026-04-18（2日超過）']) assert.ok(text.includes(s), s);
    assert.ok(!text.includes('IS-02'));
    await box.locator('tr', { hasText: 'MT-01-1' }).waitFor();
    await main.locator('[data-hw="MT-01-1"]').check();
    await box.locator('tr', { hasText: 'MT-01-1' }).waitFor({ state: 'detached' });
    assert.equal((await mine()).meetings[0].homework[0].done, true);
    const report = await paper(app);
    assert.match(report, /V3で再試験する／顧客へ報告する/);
    assert.match(report, /2026-04-17/);
    // 直した決定が一覧と報告書に反映される
    await go('meeting');
    await page.getByRole('button', { name: '直す', exact: true }).click();
    assert.equal(await page.locator('#mt-agenda').inputValue(), '出荷判定');
    await page.locator('#mt-decisions').fill('V4で再試験する');
    await page.getByRole('button', { name: 'MT-01 を直す' }).click();
    await main.locator('td', { hasText: 'V4で再試験する' }).waitFor();
    assert.deepEqual([(await mine()).meetings.length, (await mine()).meetings[0].homework[0].done], [1, true]);
  }));

test('N14: N15: N20: N23: 幅360〜1440pxで、足した画面が横にはみ出さず、押せる部品に名前がある', async () => {
  for (const width of [360, 720, 1440])
    await withState(make({ issues: [{ id: 'IS-01', title: '課題1', owner: 'とても長い名前の担当者'.repeat(3), due: '2026-04-10', status: 'open' }] }), async (app) => {
      const { page, go, main } = app;
      await go('history');
      await page.getByRole('button', { name: '今週の版を保存' }).click();
      await page.locator('#undo').click();
      await page.locator('#redo').click();
      await go('findings');
      await main.locator('[data-evadd]').first().setInputFiles(file(`${'long-name'.repeat(12)}.txt`, 'abc'));
      if (width < 700) await main.locator('tr', { has: page.locator('.ev1') }).first().getByRole('button', { name: /を開く$/ }).click(); // 狭い幅では行を開くと証跡が見える
      await main.locator('.ev1').first().waitFor();
      for (const v of ['dash', 'findings', 'audit', 'gates', 'history', 'evidence', 'meeting']) {
        await go(v);
        const o = await page.evaluate(() => ({
          over: document.documentElement.scrollWidth - document.documentElement.clientWidth,
          nameless: [...document.querySelectorAll('main :is(button, input, select, textarea)')].filter((e) => !(e.getAttribute('aria-label') || e.textContent.trim() || e.closest('label')?.textContent.trim())).length,
        }));
        assert.deepEqual([v, width, o.over <= 0, o.nameless], [v, width, true, 0]);
        if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}/${v}-${width}.png`, fullPage: !['findings', 'audit', 'gates'].includes(v) });
      }
    }, { width, height: 800 });
});
