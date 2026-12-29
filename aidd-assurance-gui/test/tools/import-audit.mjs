// フォルダの中の Excel・Word・CSV を取り込み、取込み先と列の対応の正誤表を Markdown で出す。案件データは変えない。
// 使い方: node test/tools/import-audit.mjs <フォルダ> [--answers 正解.json] [--out 正誤表.md] [--rows]
// 正解ファイルは、指定がなければフォルダの中の 正解.json を使う。形式:
//   { "ファイル名": { "tables": [{ "target": "testResults", "columns": { "testId": "見出し" }, "count": 3, "invalid": 0, "items": [{ "testId": "T-01" }] }], "candidates": 2 } }
//   target の空文字は「推定せず人に選ばせる」が正しいことを表す。見出しを決められない列は "" と書く。count 以降は書いたものだけを比べる。
// 誤りが1つでもあれば終了コード1、正解のないファイルだけなら0。--rows は取り込んだ値の先頭3件も出す（個人名を含むことがある）。
import { readFileSync, readdirSync, writeFileSync, existsSync, realpathSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { pathToFileURL } from 'node:url';
import * as IO from '../../src/io.js';

const FILES = /\.(xlsx|xlsm|xls|docx|doc|csv|tsv|pdf|md)$/i;
const walk = (dir) =>
  readdirSync(dir, { withFileTypes: true })
    .sort((a, b) => a.name.localeCompare(b.name, 'ja'))
    .flatMap((e) => (e.isDirectory() ? walk(join(dir, e.name)) : FILES.test(e.name) && !e.name.startsWith('~$') ? [join(dir, e.name)] : []));
const at = (o, path) => path.split('.').reduce((x, k) => x?.[k], o);
const label = (t) => (t ? IO.IMPORTS[t]?.label || t : '推定しない（人が選ぶ）');
const text = (v) => (v === undefined || v === null || v === '' ? '（空欄）' : typeof v === 'object' ? JSON.stringify(v) : String(v));
const same = (a, b) => JSON.stringify(a ?? '') === JSON.stringify(b ?? '');
/** 1つの表の推定と、取り込んだ結果。 */
const inspect = (t) => {
  const g = t.guess || { target: '', headerRow: 0, mapping: {} };
  const header = (t.rows[g.headerRow] || []).map((x) => String(x ?? ''));
  const read = g.target
    ? IO.mapRows(t.rows.slice(g.headerRow + 1), g.target, g.mapping, { product: t.product, headerRow: g.headerRow, header, nos: t.nos?.slice(g.headerRow + 1) })
    : null;
  const columns = Object.fromEntries(Object.entries(g.mapping || {}).map(([c, j]) => [c, header[j]]));
  const left = g.target ? IO.leftOut(t.rows, g.headerRow, g.mapping, g.target).map((x) => x.name) : header.filter((x) => x.trim());
  return { label: t.label, target: g.target || '', rivals: g.rivals || [], choices: (g.choices || []).map((j) => header[j]), columns, left, read, hidden: t.hidden };
};
const compare = (got, want) => {
  const out = [];
  const put = (item, right, actual) => out.push({ item, right: text(right), actual: text(actual), ok: same(right, actual) });
  put('取込み先', label(want.target), label(got.target));
  if (want.target && got.target === want.target)
    for (const c of [...new Set([...Object.keys(want.columns || {}), ...(want.columns ? Object.keys(got.columns) : [])])])
      put(`列 ${IO.IMPORTS[want.target].cols[c]?.[0] || c}`, want.columns[c], got.columns[c]);
  if (want.count !== undefined) put('取り込む件数', want.count, got.read?.items.length ?? 0);
  if (want.invalid !== undefined) put('読めない値の件数', want.invalid, got.read?.invalid.length ?? 0);
  (want.items || []).forEach((w, i) => Object.entries(w).forEach(([k, v]) => put(`${i + 1}件目の ${k}`, v, at(got.read?.items[i], k))));
  return out;
};
/** フォルダの中を順に取り込み、ファイルごとの結果を返す。 */
export async function audit(dir, answers = {}) {
  const out = [];
  for (const path of walk(dir)) {
    const name = relative(dir, path).split(sep).join('/');
    const want = answers[name];
    let read;
    try {
      read = await IO.readFile(name, new Uint8Array(readFileSync(path)));
    } catch (e) {
      const error = e instanceof IO.ImportError ? e.message : `想定外の失敗: ${e.message}`;
      out.push({ name, error, tables: [], checks: want ? [{ table: '', item: '読込み', right: want.error || '読める', actual: error, ok: want.error === error }] : [], judged: !!want });
      continue;
    }
    const tables = (read.tables || []).map(inspect);
    const candidates = read.lines ? IO.extractRequirements(read.lines, name).length : 0;
    const checks = [];
    if (want?.tables) {
      if (want.tables.length !== tables.length)
        checks.push({ table: '', item: '表の数', right: String(want.tables.length), actual: String(tables.length), ok: false });
      want.tables.forEach((w, i) => tables[i] && compare(tables[i], w).forEach((c) => checks.push({ table: tables[i].label, ...c })));
    }
    if (want?.candidates !== undefined)
      checks.push({ table: '本文', item: '要求の候補の件数', right: String(want.candidates), actual: String(candidates), ok: want.candidates === candidates });
    out.push({ name, kind: read.kind, tables, candidates, checks, judged: !!want });
  }
  return out;
}
const esc = (v) => String(v).replace(/\|/g, '\\|').replace(/\s*\n\s*/g, ' ');
const row = (l) => `| ${l.map(esc).join(' | ')} |`;
const grid = (head, rows) => [row(head), row(head.map(() => '---')), ...rows.map(row)].join('\n');
export function toMarkdown(results, { rows = false } = {}) {
  const judged = results.filter((r) => r.judged);
  const checks = judged.flatMap((r) => r.checks.map((c) => ({ file: r.name, ...c })));
  const wrong = checks.filter((c) => !c.ok);
  const targets = checks.filter((c) => c.item === '取込み先');
  const cols = checks.filter((c) => c.item.startsWith('列 '));
  const rate = (l) => `${l.filter((c) => c.ok).length} / ${l.length}`;
  return [
    '# 取込みの正誤表',
    grid(
      ['項目', '値'],
      [
        ['ファイル', `${results.length}件（正解あり ${judged.length}件、読み込めない ${results.filter((r) => r.error).length}件）`],
        ['表・シート', `${results.reduce((s, r) => s + r.tables.length, 0)}件`],
        ['取込み先の正解', rate(targets)],
        ['列の対応の正解', rate(cols)],
        ['照合した全項目の正解', rate(checks)],
      ],
    ),
    '## 誤り',
    wrong.length ? grid(['ファイル', '表', '項目', '正解', '実際'], wrong.map((c) => [c.file, c.table, c.item, c.right, c.actual])) : judged.length ? 'なし' : '正解ファイルがないため判定していない。',
    '## ファイル・表ごとの取込み先',
    grid(
      ['ファイル', '表', '取込み先', '件数', '読めない値', '推定できなかった列', '正誤'],
      results.flatMap((r) =>
        r.error
          ? [[r.name, '', `読み込めない（${r.error}）`, '', '', '', r.judged ? (r.checks.every((c) => c.ok) ? '正' : '誤') : '未判定']]
          : [
              ...r.tables.map((t) => {
                const own = r.checks.filter((c) => c.table === t.label);
                return [
                  r.name,
                  `${t.label}${t.hidden ? `（非表示の行 ${t.hidden.rows.length}、列 ${t.hidden.cols.length}）` : ''}`,
                  t.target ? label(t.target) : `推定しない${t.rivals.length ? `（候補 ${t.rivals.map(label).join('、')}）` : ''}`,
                  t.read ? t.read.items.length : '',
                  t.read ? t.read.invalid.length : '',
                  [...(t.choices.length ? [`合否の列を人が選ぶ（${t.choices.join('、')}）`] : []), ...t.left].join('、') || 'なし',
                  !own.length ? '未判定' : own.every((c) => c.ok) ? '正' : '誤',
                ];
              }),
              ...(r.kind === 'document' ? [[r.name, '本文', '要求の候補', r.candidates, '', '', '']] : []),
            ],
      ),
    ),
    '## 列ごとの対応',
    ...results.flatMap((r) =>
      r.tables
        .filter((t) => t.target)
        .map((t) => {
          const own = new Map(r.checks.filter((c) => c.table === t.label && c.item.startsWith('列 ')).map((c) => [c.item.slice(2), c]));
          const spec = IO.IMPORTS[t.target];
          const names = [...new Set([...Object.keys(t.columns).map((c) => spec.cols[c][0]), ...own.keys()])];
          const got = Object.fromEntries(Object.entries(t.columns).map(([c, h]) => [spec.cols[c][0], h]));
          const list = grid(
            ['項目', '対応した見出し', '正解', '正誤'],
            names.map((n) => [n, got[n] ?? '（なし）', own.get(n)?.right ?? '', own.has(n) ? (own.get(n).ok ? '正' : '誤') : '未判定']),
          );
          const values = rows && t.read.items.length ? `\n\n${grid(['先頭3件の値'], t.read.items.slice(0, 3).map((o) => [JSON.stringify(o)]))}` : '';
          const bad = t.read.invalid.length ? `\n\n読めない値: ${t.read.invalid.slice(0, 10).map((v) => `${v.row}行目 ${esc(v.column)}「${esc(v.value)}」`).join('、')}` : '';
          return `### ${r.name} — ${t.label}（${spec.label}）\n\n${list}${bad}${values}`;
        }),
    ),
    '',
  ].join('\n\n');
}
if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  const args = process.argv.slice(2);
  const opt = (k) => (args.includes(k) ? args[args.indexOf(k) + 1] : undefined);
  const dir = args.find((a, i) => !a.startsWith('--') && !['--answers', '--out'].includes(args[i - 1]));
  if (!dir || !existsSync(dir)) {
    console.error('使い方: node test/tools/import-audit.mjs <フォルダ> [--answers 正解.json] [--out 正誤表.md] [--rows]');
    process.exit(2);
  }
  const file = opt('--answers') || join(dir, '正解.json');
  const results = await audit(dir, existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : {});
  const md = toMarkdown(results, { rows: args.includes('--rows') });
  if (opt('--out')) writeFileSync(opt('--out'), md);
  else console.log(md);
  const wrong = results.flatMap((r) => r.checks).filter((c) => !c.ok).length;
  console.error(`${results.length}ファイル、誤り ${wrong}件`);
  process.exit(wrong ? 1 : 0);
}
