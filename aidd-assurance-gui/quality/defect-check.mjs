// 不具合の再現試験が、その不具合が戻ったら落ちることを確かめ、結果を defect-tests.json に書く。
// 使い方: node quality/defect-check.mjs [DEF-01 …]（番号を書くと、その不具合だけを確かめて表示する。記録は書き換えない）
// 確かめ方は2つある。
//   fixedIn: 直したコミットの1つ前のソースに、いまの試験を当てる
//   mutate:  いまのソースの1か所を誤りに戻した写しに、いまの試験を当てる
// どちらも、確認（assert）の不一致で落ちたときだけ「確かめた」とする。時間切れや読込みの失敗は数えない。
import { execFileSync, spawnSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const { NODE_TEST_CONTEXT: _, ...ENV } = { ...process.env, GUI_HTML: '' }; // 試験の中から呼ばれても、入れ子の実行とみなされないようにする
const FILE = join(ROOT, 'quality/defect-tests.json');
const doc = JSON.parse(readFileSync(FILE, 'utf8'));
const only = process.argv.slice(2);
const work = mkdtempSync(join(tmpdir(), 'defect-check-'));
const git = (...a) => execFileSync('git', a, { cwd: ROOT, encoding: 'utf8', maxBuffer: 1 << 28 }).trim();
const REPORTER = join(work, 'reporter.mjs');
writeFileSync(REPORTER, `export default async function* (events) { for await (const { type, data } of events) if (type === 'test:pass' || type === 'test:fail') { const e = data.details?.error; const c = e?.cause ?? e; yield JSON.stringify({ name: data.name, ok: type === 'test:pass', assertion: c?.code === 'ERR_ASSERTION' || c?.name === 'AssertionError', message: String(c?.message ?? '').split('\\n').filter(Boolean).slice(0, 3).join(' ').slice(0, 200) }) + '\\n'; } }\n`);

/** 1つ前の版のソースと配布物に、いまの試験と計算例を重ねる */
function oldTree(rev) {
  const dir = join(work, rev);
  mkdirSync(dir);
  const tar = execFileSync('git', ['archive', rev, '.'], { cwd: ROOT, maxBuffer: 1 << 28 });
  execFileSync('tar', ['-x', '-C', dir], { input: tar });
  rmSync(join(dir, 'test'), { recursive: true, force: true });
  cpSync(join(ROOT, 'test'), join(dir, 'test'), { recursive: true });
  for (const f of readdirSync(join(ROOT, 'data')).filter((x) => x.startsWith('golden'))) cpSync(join(ROOT, 'data', f), join(dir, 'data', f));
  return dir;
}
function mutant(id, { file, from, to }) {
  const dir = join(work, id);
  mkdirSync(dir);
  for (const f of ['src', 'data', 'test', 'quality', 'build.mjs', 'package.json', 'index.html']) cpSync(join(ROOT, f), join(dir, f), { recursive: true });
  const text = readFileSync(join(dir, file), 'utf8');
  if (text.split(from).length !== 2) throw new Error(`${id}: 置換元が1か所に決まらない`);
  writeFileSync(join(dir, file), text.replace(from, () => to));
  execFileSync(process.execPath, ['build.mjs'], { cwd: dir });
  return dir;
}
// 長い英数字は、試験用の鍵の形をした文字や一時フォルダの名前なので残さない
const clean = (s) => s.replace(/[A-Za-z0-9_.-]{16,}|\/tmp\/\S+/g, '…');
const escape = (s) => s.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&');
function run(dir, tests) {
  const files = [...new Set(tests.map((t) => t.file))];
  const patterns = [...new Set(tests.map((t) => `--test-name-pattern=/^${escape(t.name)}$/`))];
  const r = spawnSync(process.execPath, ['--test', '--test-concurrency=2', `--test-reporter=${REPORTER}`, ...patterns, ...files.map((f) => `test/${f}`)], { cwd: dir, encoding: 'utf8', maxBuffer: 1 << 28, env: ENV });
  return new Map(r.stdout.split('\n').filter((l) => l.startsWith('{')).map((l) => JSON.parse(l)).map((x) => [x.name, x]));
}

const targets = Object.entries(doc.defects).filter(([id]) => !only.length || only.includes(id));
const groups = new Map();
for (const [id, d] of targets) {
  const key = d.mutate ? id : git('rev-parse', '--short', `${d.fixedIn}^`);
  groups.set(key, [...(groups.get(key) || []), [id, d]]);
}
const results = {};
try {
  for (const [key, list] of groups) {
    const dir = list[0][1].mutate ? mutant(key, list[0][1].mutate) : oldTree(key);
    const got = run(dir, list.flatMap(([, d]) => d.tests));
    for (const [id, d] of list) {
      const hit = d.tests.map((t) => got.get(t.name)).find((x) => x && !x.ok && x.assertion);
      const seen = d.tests.map((t) => got.get(t.name)).map((x) => (!x ? '実行されない' : x.ok ? '合格した' : x.message));
      results[id] = hit ? { ok: true, against: d.mutate ? '誤りを戻した写し' : key, failure: clean(hit.message) } : { ok: false, against: d.mutate ? '誤りを戻した写し' : key, failure: seen.join(' ／ ') };
      console.log(`${hit ? '落ちた  ' : '要確認  '} ${id} ${results[id].against} ${results[id].failure.slice(0, 160)}`);
    }
    rmSync(dir, { recursive: true, force: true });
  }
} finally {
  rmSync(work, { recursive: true, force: true });
}
const bad = Object.values(results).filter((x) => !x.ok).length;
console.log(`確かめた ${targets.length - bad}件、要確認 ${bad}件`);
if (!only.length) {
  const defects = Object.fromEntries(Object.entries(doc.defects).map(([id, d]) => [id, { ...d, confirmed: results[id].ok ? { by: '実行', against: results[id].against, failure: results[id].failure } : { by: '未確認', against: results[id].against, failure: results[id].failure } }]));
  writeFileSync(FILE, `${JSON.stringify({ ...doc, summary: { 対象: targets.length, 実行して確かめた: targets.length - bad, 未確認: bad }, defects }, null, 1)}\n`);
}
process.exit(bad ? 1 : 0);
