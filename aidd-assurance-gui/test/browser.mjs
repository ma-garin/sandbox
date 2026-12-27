// 画面試験の共通処理。GUI_HTML で検査対象の HTML を差し替えられる。
import { createRequire } from 'node:module';
import { pathToFileURL, fileURLToPath } from 'node:url';

const { chromium } = createRequire(import.meta.url)('playwright');
const target = process.env.GUI_HTML || fileURLToPath(new URL('../index.html', import.meta.url));
let launching; // 並行して開いても起動は1回にする
/** 新しい画面を開く。errors に画面の例外、network に外部への通信が残る。 */
export async function open({ width = 1440, height = 900, hash = '' } = {}) {
  launching ||= chromium.launch(); const browser = await launching;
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
