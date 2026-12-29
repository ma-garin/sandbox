// src/ と data/catalog.json から単一の index.html を作る。--check は配布物との一致だけを調べる。
import { readFileSync, writeFileSync, readdirSync, realpathSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { pathToFileURL } from 'node:url';

// Git の設定で改行が CRLF になっていても、同じ配布物になるようにそろえる
const read = (f) => readFileSync(new URL(f, import.meta.url), 'utf8').replace(/\r\n/g, '\n');
const list = (dir, ext) => { try { return readdirSync(new URL(dir, import.meta.url)).filter((f) => f.endsWith(ext)).sort(); } catch { return []; } };
// src/lib は何にも依存しない部品、src/mod は判定・入出力・報告書を使う機能。src/ui は名前の順につなぎ、1つの範囲として扱う
const FILES = [
  ...list('src/lib/', '.js').map((f) => `lib/${f}`),
  ...['engine', 'samples', 'io'].map((n) => `${n}.js`),
  'mod/i18n.js',
  'report.js',
  ...list('src/mod/', '.js').filter((f) => f !== 'i18n.js').map((f) => `mod/${f}`),
];
const IMPORT = (what) => new RegExp(`^import ${what} from '\\.{1,2}/(?:(?:lib|mod)/)?(\\w+)\\.js';$`, 'gm');
const wrap = (name, source) => {
  const names = [];
  const code = source
    .replace(IMPORT('\\* as (\\w+)'), (_, a, m) => `const ${a} = M.${m};`)
    .replace(IMPORT('\\{([^}]+)\\}'), (_, a, m) => `const {${a}} = M.${m};`)
    .replace(/^export (async function|function|class|const) (\w+)/gm, (_, k, x) => { names.push(x); return `${k} ${x}`; });
  if (/^(import|export) /m.test(code)) throw new Error(`${name}.js に変換できない import/export がある`);
  return `// ---- ${name}.js ----\nM.${name} = (() => {\n${code}\nreturn { ${names.join(', ')} };\n})();`;
};
export function build() {
  const modules = FILES.map((f) => wrap(f.replace(/^.*\/|\.js$/g, ''), read(`src/${f}`)));
  const ui = list('src/ui/', '.js').map((f) => read(`src/ui/${f}`)).join('');
  const standards = JSON.stringify(JSON.parse(read('data/standards.json'))).replace(/</g, '\\u003c');
  const script = `const M = {};\nM.standardsData = ${standards};\n${[...modules, wrap('ui', ui)].join('\n')}`;
  if (/<\/script/i.test(script)) throw new Error('スクリプトに </script が含まれる');
  const style = ['src/style.css', ...list('src/ui/', '.css').map((f) => `src/ui/${f}`)].map((f) => read(f).trim()).join('\n');
  const parts = { STYLE: style, CATALOG: JSON.stringify(JSON.parse(read('data/catalog.json'))).replace(/</g, '\\u003c'), SCRIPT: script };
  // 識別値は、版の欄を除いた中身から決める。画面と報告書に出し、どの配布物で作ったかをたどる
  const page = read('src/template.html').replace(/\/\*(STYLE|CATALOG|SCRIPT)\*\//g, (_, k) => parts[k]);
  return page.replace('/*APP*/', () => JSON.stringify({ version: JSON.parse(read('package.json')).version, build: digest(page) }));
}
export const digest = (s) => createHash('sha256').update(s).digest('hex').slice(0, 12);
// 途中にシンボリックリンクのあるパス（macOS の一時フォルダなど）で起動しても動くように、実際のパスで比べる
if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  const out = build();
  if (process.argv.includes('--check')) { const same = read('index.html') === out; console.log(same ? `一致 ${digest(out)}` : 'index.html がソースと一致しない'); process.exit(same ? 0 : 1); }
  writeFileSync(new URL('index.html', import.meta.url), out); console.log(`index.html ${(out.length / 1024).toFixed(0)}KB ${digest(out)}（画面に出る識別値 ${JSON.parse(out.match(/id="app-info">(.*?)<\/script>/)[1]).build}）`);
}
