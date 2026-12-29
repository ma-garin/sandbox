// 画面試験の共通処理。GUI_HTML で検査対象の HTML を差し替えられる。
import { createRequire } from 'node:module';
import { pathToFileURL, fileURLToPath } from 'node:url';

const playwright = createRequire(import.meta.url)('playwright');
/** 試すブラウザ。CI は BROWSER=chromium / firefox / webkit で切り替える */
export const BROWSER = process.env.BROWSER || 'chromium';
if (!['chromium', 'firefox', 'webkit'].includes(BROWSER)) throw new Error(`BROWSER が不明: ${BROWSER}`);
const target = process.env.GUI_HTML || fileURLToPath(new URL('../index.html', import.meta.url));
/** 試すブラウザを起動する */
export const launch = () => playwright[BROWSER].launch();
let launching; // 並行して開いても起動は1回にする
/** 新しい画面を開く。errors に画面の例外、network に外部への通信が残る。 */
export async function open({ width = 1440, height = 900, hash = '' } = {}) {
  launching ||= launch(); const browser = await launching;
  const context = await browser.newContext({ viewport: { width, height }, acceptDownloads: true });
  const page = await context.newPage(); const errors = []; const network = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  page.on('request', (r) => { if (!/^(file|data|blob):/.test(r.url())) network.push(r.url()); });
  await page.goto(pathToFileURL(target).href + hash); await page.waitForSelector('main h1');
  const go = async (view) => { await page.evaluate((v) => { window.location.hash = v; }, view); await page.waitForFunction((v) => document.querySelector(`nav a[href="#${v}"]`)?.getAttribute('aria-current') === 'page', view); };
  return { page, context, errors, network, go, close: () => context.close() };
}
/**
 * 別のタブ。入力を始める前に開いておき、保存内容の書き換えだけを後で行う。
 * 入力の途中でタブを開くと、Firefox は窓が替わった時点で入力を確定するため、「書きかけのまま別のタブで更新された」場面にならない。
 */
export async function secondTab(page) {
  const tab = await page.context().newPage(); await tab.goto(page.url()); await tab.waitForSelector('main h1'); await page.bringToFront();
  return (key, value) => tab.evaluate(([k, v]) => localStorage.setItem(k, v), [key, value]);
}
export const closeBrowser = async () => { const b = await launching; launching = undefined; await b?.close(); };
/** クリップボードの読み書きを許す。権限の名前があるのは chromium だけで、他は画面操作から書き込める */
export const allowClipboard = async (context) => { if (BROWSER === 'chromium') await context.grantPermissions(['clipboard-read', 'clipboard-write']); };
/** クリップボードの中身。chromium 以外は読み取りの権限がないため、実際に貼り付けて読む */
export async function readClipboard(page) {
  if (BROWSER === 'chromium') return page.evaluate(() => navigator.clipboard.readText());
  await page.evaluate(() => { const t = document.createElement('textarea'); t.id = 'paste-probe'; document.body.append(t); t.focus(); });
  await page.keyboard.press('ControlOrMeta+V');
  const text = await page.locator('#paste-probe').inputValue();
  await page.evaluate(() => document.querySelector('#paste-probe').remove());
  return text;
}
/** 画面を2つ以上同時に動かせる数。CI の firefox で入力が届かず落ちた4件は、すべて同時に動かした試験だった。窓どうしで入力の焦点を奪い合うと考え、1つずつ動かす */
export const parallel = (n) => (BROWSER === 'firefox' ? 1 : n);
/** PDF を書き出せるのは chromium だけ。NO_PDF=1 で、書き出せないブラウザの確かめ方を chromium でも試せる */
const PDF = BROWSER === 'chromium' && !process.env.NO_PDF;
const PRINT = { width: 680, height: 1009 }; // A4 から余白15mmを除いた 180×267mm
/** 中身の高さ。印刷用の表示に変わると画面を描き直すので、高さが0.5秒変わらなくなるまで待つ */
const settledHeight = () => new Promise((done) => {
  let last = -1; let same = 0;
  const look = () => { const h = document.documentElement.scrollHeight; same = h === last ? same + 1 : 0; last = h; if (same >= 5) done(h); else setTimeout(look, 100); };
  look();
});
/** 印刷用の表示を A4 の幅で作り、f を実行して元の表示に戻す */
async function inPrint(page, f) {
  const before = page.viewportSize();
  await page.setViewportSize(PRINT); await page.emulateMedia({ media: 'print' });
  try { return await f(await page.evaluate(settledHeight)); } finally { await page.emulateMedia({ media: 'screen' }); await page.setViewportSize(before); }
}
/** 印刷したときのページ数。PDF を書き出せないブラウザは、印刷用の表示の高さを用紙の高さで割る */
export async function printedPages(page) {
  if (PDF) return ((await page.pdf({ preferCSSPageSize: true })).toString('latin1').match(/\/Type\s*\/Page[^s]/g) || []).length;
  return inPrint(page, (height) => Math.ceil(height / PRINT.height));
}
/** 印刷できる中身の大きさ。PDF を書き出せないブラウザは、1枚の画像の高さに上限があるため、用紙1枚ずつ撮って合計する */
export async function printedBytes(page) {
  if (PDF) return (await page.pdf({ format: 'A4' })).length;
  return inPrint(page, async (height) => {
    let sum = 0;
    for (let y = 0; y < height; y += PRINT.height) { await page.evaluate((v) => window.scrollTo(0, v), y); sum += (await page.screenshot()).length; }
    return sum;
  });
}
