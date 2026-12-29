// 切戻しの実証。いまの版の画面で作った案件ファイルを前の版の画面で使い、もう一度いまの版に戻して使えることを、実際に動かして確かめる。
// 使い方: node quality/rollback.mjs [前の版のコミット]（既定は daf9427）。結果は rollback.json に書く。
// 保存先（ブラウザの中）は版によって違うので、書き出した案件ファイルを受け渡しに使う。
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { isDeepStrictEqual } from 'node:util';
import { digest } from '../build.mjs';
import { makeSamples } from '../src/samples.js';

// 日本語のファイル名で保存できるよう、UTF-8 のロケールでブラウザを起動する
process.env.LANG = 'C.UTF-8';
process.env.LC_ALL = 'C.UTF-8';
const { chromium } = createRequire(import.meta.url)('playwright');
const root = fileURLToPath(new URL('../', import.meta.url));
const revision = process.argv[2] || 'daf9427';
const work = mkdtempSync(join(tmpdir(), 'rollback-'));
const oldHtml = execFileSync('git', ['show', `${revision}:./index.html`], { cwd: root, encoding: 'utf8', maxBuffer: 1 << 28 });
const oldPath = join(work, 'previous.html');
writeFileSync(oldPath, oldHtml);
const nowPath = join(root, 'index.html');
const browser = await chromium.launch();

/** 新しいブラウザの状態で画面を開き、fn を行う。画面の例外と外部への通信は problems に残す */
async function visit(path, problems, fn) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, acceptDownloads: true });
  const page = await context.newPage();
  page.setDefaultTimeout(15000);
  page.on('pageerror', (e) => problems.push(`画面の例外 ${e}`));
  page.on('request', (r) => /^(file|data|blob):/.test(r.url()) || problems.push(`外部への通信 ${r.url()}`));
  try {
    await page.goto(pathToFileURL(path).href);
    await page.waitForSelector('main h1');
    const go = async (view) => {
      await page.evaluate((v) => { window.location.hash = v; }, view);
      await page.waitForFunction((v) => document.querySelector(`nav a[href="#${v}"]`)?.getAttribute('aria-current') === 'page', view);
    };
    return await fn({ page, go });
  } catch (e) {
    problems.push(`操作できない ${String(e.message).split('\n')[0]}`);
    return null;
  } finally {
    await context.close();
  }
}
/** 判定・所見・報告書を画面から読む */
async function look({ page, go }) {
  await go('release');
  const verdict = await page.getByTestId('verdict').first().locator('strong').innerText();
  const conditions = await page.locator('main section').filter({ has: page.getByRole('heading', { name: '出荷条件' }) }).locator('tbody tr').allInnerTexts();
  await go('findings');
  const findings = await page.locator('main .stat').allInnerTexts();
  await go('report');
  const reports = {};
  for (const b of await page.locator('main [data-act="rep"]').all()) {
    const name = (await b.innerText()).trim();
    await b.click();
    // 作成日時は開いた時刻なので、比べる前に除く
    reports[name] = (await page.locator('.paper').innerText()).replace(/作成日時\s[^\n]*/, '作成日時');
  }
  return { verdict: verdict.replace(/^[✓✕!?–]\s*/, ''), conditions, findings, reports };
}
const save = async ({ page, go }) => {
  await go('data');
  const [d] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: '案件データを書き出す' }).click()]);
  return readFileSync(await d.path(), 'utf8');
};
const edit = async ({ page, go }, label, text) => {
  await go('data');
  await page.getByLabel(label, { exact: true }).fill(text);
  await page.getByLabel(label, { exact: true }).press('Tab');
};
const take = async ({ page, go }, text) => {
  await go('import');
  await page.locator('input#files').setInputFiles({ name: 'case.json', mimeType: 'application/json', buffer: Buffer.from(text) });
  await page.getByRole('button', { name: '案件として追加' }).click();
  await page.locator('main h1', { hasText: 'PMOエージェント' }).waitFor();
};
const client = async ({ page, go }) => { await go('data'); return page.getByLabel('顧客', { exact: true }).inputValue(); };
const usable = (s, name) => [
  ...(/勧告|判断/.test(s.verdict) ? [] : [`勧告が出ない「${s.verdict}」`]),
  ...(s.conditions.length ? [] : ['出荷条件が出ない']),
  ...(s.findings.length ? [] : ['所見の件数が出ない']),
  ...(Object.keys(s.reports).length ? [] : ['報告書が出ない']),
  ...Object.entries(s.reports).filter(([, t]) => !t.includes(name) || /undefined|NaN|\[object/.test(t)).map(([k]) => `報告書「${k}」が壊れている`),
];

/** 前の版で表示が変わった所。判定の規則や報告書の書き方の違いなので、不合格にはせず記録に残す */
const changed = (a, b) => (a && b ? [
  ...['verdict', 'conditions', 'findings'].filter((k) => !isDeepStrictEqual(a[k], b[k])).map((k) => ({ verdict: '勧告', conditions: '出荷条件', findings: '所見の件数' })[k]),
  ...Object.keys({ ...a.reports, ...b.reports }).filter((k) => a.reports[k] !== b.reports[k]).map((k) => `報告書「${k}」`),
] : ['比べられない']);

const data = (text) => { const { history: _, ...rest } = JSON.parse(text); return rest; };
const log = (text) => JSON.parse(text).history?.log || [];
const catalog = JSON.parse(readFileSync(join(root, 'data/catalog.json'), 'utf8'));
const cases = [];
try {
  for (const { project } of makeSamples(catalog)) {
    const problems = [];
    const made = await visit(nowPath, problems, async (app) => {
      await app.page.getByRole('combobox', { name: '案件', exact: true }).selectOption({ label: project.name });
      await edit(app, '顧客', 'いまの版で編集した顧客');
      return { seen: await look(app), file: await save(app) };
    });
    const back = made && await visit(oldPath, problems, async (app) => {
      await take(app, made.file);
      if (await client(app) !== 'いまの版で編集した顧客') problems.push('前の版で、いまの版の編集が読めない');
      const seen = await look(app);
      const kept = await save(app);
      if (!isDeepStrictEqual(JSON.parse(kept), JSON.parse(made.file))) problems.push('前の版で書き出すと、案件データの内容が変わる');
      await edit(app, '顧客', '前の版で編集した顧客');
      return { seen, kept, file: await save(app) };
    });
    const again = back && await visit(nowPath, problems, async (app) => {
      await take(app, back.file);
      if (await client(app) !== '前の版で編集した顧客') problems.push('いまの版に戻したとき、前の版の編集が読めない');
      await edit(app, '顧客', 'いまの版で編集した顧客');
      return { seen: await look(app), file: await save(app) };
    });
    if (made) problems.push(...usable(made.seen, project.name).map((x) => `いまの版: ${x}`));
    if (back) problems.push(...usable(back.seen, project.name).map((x) => `前の版: ${x}`));
    if (again) {
      if (!isDeepStrictEqual(again.seen, made.seen)) problems.push('戻した後の判定・所見・報告書が、切り戻す前と違う');
      if (!isDeepStrictEqual(data(again.file), data(made.file))) problems.push('戻した後の案件データが、切り戻す前と違う');
      // 変更履歴は、切り戻しの間の編集の分だけ増える。前からある記録は、そのまま残る
      if (!isDeepStrictEqual(log(again.file).slice(0, log(made.file).length), log(made.file))) problems.push('戻した後に、前の変更履歴が残っていない');
    }
    const brief = (x) => x && { verdict: x.seen.verdict, conditions: x.seen.conditions.length, findings: x.seen.findings.map((t) => t.replace(/\s+/g, ' ')), reports: Object.keys(x.seen.reports) };
    cases.push({ project: project.id, differs: changed(made?.seen, back?.seen), current: brief(made), previous: brief(back), returned: brief(again), problems });
  }
} finally {
  await browser.close();
  rmSync(work, { recursive: true, force: true });
}
const version = digest(readFileSync(nowPath, 'utf8'));
const passed = cases.length > 0 && cases.every((c) => !c.problems.length && c.returned);
const how = 'いまの版の画面で編集して書き出した案件ファイルを、前の版の画面で読んで編集し、書き出したものをいまの版の画面で読み直した';
writeFileSync(join(root, 'quality/rollback.json'), `${JSON.stringify({ version, previous: { commit: revision, version: digest(oldHtml) }, at: new Date().toISOString().slice(0, 10), passed, how, cases }, null, 1)}\n`);
console.log(`対象版 ${version}、前の版 ${digest(oldHtml)}（${revision}）: ${passed ? '合格' : '不合格'}`);
for (const c of cases) console.log(`  ${c.project} 前の版の勧告 ${c.previous?.verdict}、表示の違い ${c.differs.join('、') || 'なし'} ${c.problems.join('／')}`);
process.exit(passed ? 0 : 1);
