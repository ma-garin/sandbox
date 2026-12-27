// src/ と data/catalog.json から単一の index.html を作る。--check は配布物との一致だけを調べる。
import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';

const read = (f) => readFileSync(new URL(f, import.meta.url), 'utf8');
const MODULES = ['engine', 'samples', 'io', 'report', 'ui'];
const wrap = (name) => {
  const names = [];
  const code = read(`src/${name}.js`)
    .replace(/^import \* as (\w+) from '\.\/(\w+)\.js';$/gm, (_, a, m) => `const ${a} = M.${m};`)
    .replace(/^import \{([^}]+)\} from '\.\/(\w+)\.js';$/gm, (_, a, m) => `const {${a}} = M.${m};`)
    .replace(/^export (async function|function|class|const) (\w+)/gm, (_, k, x) => { names.push(x); return `${k} ${x}`; });
  if (/^(import|export) /m.test(code)) throw new Error(`${name}.js に変換できない import/export がある`);
  return `// ---- ${name}.js ----\nM.${name} = (() => {\n${code}\nreturn { ${names.join(', ')} };\n})();`;
};
export function build() {
  const script = `const M = {};\n${MODULES.map(wrap).join('\n')}`;
  if (/<\/script/i.test(script)) throw new Error('スクリプトに </script が含まれる');
  const parts = { STYLE: read('src/style.css').trim(), CATALOG: JSON.stringify(JSON.parse(read('data/catalog.json'))).replace(/</g, '\\u003c'), SCRIPT: script };
  return read('src/template.html').replace(/\/\*(STYLE|CATALOG|SCRIPT)\*\//g, (_, k) => parts[k]);
}
export const digest = (s) => createHash('sha256').update(s).digest('hex').slice(0, 12);
if (process.argv[1] && import.meta.url.endsWith(process.argv[1].split('/').pop())) {
  const out = build();
  if (process.argv.includes('--check')) { const same = read('index.html') === out; console.log(same ? `一致 ${digest(out)}` : 'index.html がソースと一致しない'); process.exit(same ? 0 : 1); }
  writeFileSync(new URL('index.html', import.meta.url), out); console.log(`index.html ${(out.length / 1024).toFixed(0)}KB ${digest(out)}`);
}
