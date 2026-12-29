// 画面試験の共通処理。GUI_HTML で検査対象の HTML を差し替えられる。
import { createRequire } from 'node:module';
import { pathToFileURL, fileURLToPath } from 'node:url';

const playwright = createRequire(import.meta.url)('playwright');
/** 試すブラウザ。CI は BROWSER=chromium / firefox / webkit で切り替える */
export const BROWSER = process.env.BROWSER || 'chromium';
if (!['chromium', 'firefox', 'webkit'].includes(BROWSER)) throw new Error(`BROWSER が不明: ${BROWSER}`);
const target = process.env.GUI_HTML || fileURLToPath(new URL('../index.html', import.meta.url));
let launching; // 並行して開いても起動は1回にする
/** 新しい画面を開く。errors に画面の例外、network に外部への通信が残る。 */
export async function open({ width = 1440, height = 900, hash = '' } = {}) {
  launching ||= playwright[BROWSER].launch(); const browser = await launching;
  const context = await browser.newContext({ viewport: { width, height }, acceptDownloads: true });
  const page = await context.newPage(); const errors = []; const network = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  page.on('request', (r) => { if (!/^(file|data|blob):/.test(r.url())) network.push(r.url()); });
  await page.goto(pathToFileURL(target).href + hash); await page.waitForSelector('main h1');
  const go = async (view) => { await page.evaluate((v) => { window.location.hash = v; }, view); await page.waitForFunction((v) => document.querySelector(`nav a[href="#${v}"]`)?.getAttribute('aria-current') === 'page', view); };
  return { page, context, errors, network, go, close: () => context.close() };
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
/** 印刷できる中身があるか。PDF を書き出せるのは chromium だけで、他は印刷用の表示を画像にして確かめる */
export const printedBytes = async (page) => (BROWSER === 'chromium' ? (await page.pdf({ format: 'A4' })).length : (await page.screenshot({ fullPage: true })).length);
