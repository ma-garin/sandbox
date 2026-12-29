// JavaScript版とPython版の判定を突き合わせる入力群を作り、JavaScript版の結果と一緒に1行1件で出力する。
// 実行: node test/tools/gen-cases.mjs [--random 3000] [--total 12000] [--seed 20260101] [--part 1/4] | python test/tools/compare.py <Python版のフォルダ>
// (1) 標本3件 (2) 標本の項目を1つずつ変えた案件 (3) 種を固定した無作為の組合せ、の順に作る。
import { readFileSync } from 'node:fs';
import { once } from 'node:events';
import { analyze } from '../../src/engine.js';
import { makeSamples } from '../../src/samples.js';

const option = (name, d) => (process.argv.includes(name) ? Number(process.argv[process.argv.indexOf(name) + 1]) : d);
const TOTAL = option('--total', 12000);
const SEED = option('--seed', 20260101);
const RANDOM = option('--random', 3000); // 無作為の組合せは、少なくともこの件数を作る
const cat = JSON.parse(readFileSync(new URL('../../data/catalog.json', import.meta.url), 'utf8'));
const bases = JSON.parse(JSON.stringify(makeSamples(cat)));

let state = SEED >>> 0; // mulberry32
const random = () => {
  state = (state + 0x6d2b79f5) >>> 0;
  let t = state;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};
const pick = (a) => a[Math.floor(random() * a.length)];

// 項目の場所と、同じ名前の項目に現れる値の一覧
const pool = new Map();
function walk(value, path, out) {
  if (path.length) out.push(path);
  if (value === null || typeof value !== 'object') {
    const key = String(path.findLast((k) => typeof k === 'string'));
    if (!pool.has(key)) pool.set(key, new Set());
    pool.get(key).add(value);
    return out;
  }
  for (const [k, v] of Object.entries(value)) walk(v, [...path, Array.isArray(value) ? Number(k) : k], out);
  return out;
}
const paths = bases.map((b) => walk(b, [], []));

const DROP = Symbol('drop');
function variants(value, key) {
  const common = [DROP, null, '', '不明'];
  if (Array.isArray(value)) return [...common, [], value.slice(1), [...value, ...value.slice(0, 1)], [...value].reverse()];
  if (value !== null && typeof value === 'object') return [...common, {}];
  const others = [...(pool.get(key) || [])].filter((v) => v !== value).slice(0, 4);
  if (typeof value === 'number') return [...common, 0, -1, value + 1, value * 1000, 0.5, String(value), 'x', ...others];
  if (typeof value === 'boolean') return [...common, !value, 'はい', 'いいえ', 'false', ...others];
  return [...common, `${value} `, `${value}x`, 'なし', '-', 0, true, ...others];
}

/** 元の案件を変えずに、1か所を変えた案件を返す */
function change(node, [k, ...rest], to) {
  if (node === null || typeof node !== 'object' || !(k in node)) return node;
  const copy = Array.isArray(node) ? [...node] : { ...node };
  if (rest.length) copy[k] = change(node[k], rest, to);
  else if (to !== DROP) copy[k] = to;
  else if (Array.isArray(copy)) copy.splice(k, 1);
  else delete copy[k];
  return copy;
}
const at = (node, path) => path.reduce((n, k) => (n === null || typeof n !== 'object' ? undefined : n[k]), node);
const keyOf = (path) => String(path.findLast((k) => typeof k === 'string'));

// 同じ形の項目（配列の番号だけが違う）は1つにまとめ、項目の種類ごとにすべての変え方を1回は通す
const singles = [];
const seen = new Set();
bases.forEach((base, b) => {
  for (const path of paths[b]) {
    const shape = `${b}/${path.map((k) => (typeof k === 'number' ? '*' : k)).join('.')}`;
    if (seen.has(shape)) continue;
    seen.add(shape);
    for (const to of variants(at(base, path), keyOf(path))) singles.push([`one:${b}:${path.join('.')}:${singles.length}`, b, path, to]);
  }
});

// --part 2/4 は、4つに分けた2つ目だけを出力する。分けても、全体の入力群は同じになる
const [PART, PARTS] = process.argv.includes('--part') ? process.argv[process.argv.indexOf('--part') + 1].split('/').map(Number) : [1, 1];
if (!(PART >= 1 && PART <= PARTS)) throw new Error('--part は 1/4 のように指定する');
let serial = 0;
let written = 0;
async function emit(id, project) {
  serial += 1;
  if ((serial - 1) % PARTS !== PART - 1) return;
  written += 1;
  const input = JSON.stringify(project);
  let result;
  try {
    result = JSON.stringify(analyze(JSON.parse(input), cat));
  } catch (e) {
    result = JSON.stringify({ exception: String(e) });
  }
  if (!process.stdout.write(`{"id":${JSON.stringify(id)},"input":${input},"js":${result}}\n`)) await once(process.stdout, 'drain');
}

let count = 0;
for (const [b, base] of bases.entries()) await emit(`base:${b}`, base), (count += 1);
const STEP = option('--step', 1); // 手元の確認用。1項目の変更を間引く（CI では指定しない）
for (const [i, [id, b, path, to]] of singles.entries()) if (i % STEP === 0) await emit(id, change(bases[b], path, to)), (count += 1);
const changed = count - bases.length;
for (let n = 0; n < RANDOM || count < TOTAL; n += 1, count += 1) {
  const b = Math.floor(random() * bases.length);
  let project = bases[b];
  for (let i = 2 + Math.floor(random() * 7); i > 0; i -= 1) {
    const path = pick(paths[b]);
    const value = at(project, path);
    if (value === undefined) continue;
    project = change(project, path, pick(variants(value, keyOf(path))));
  }
  await emit(`random:${SEED}:${n}`, project);
}
console.error(`作成 ${count}件（標本 ${bases.length}、1項目の変更 ${changed}、無作為 ${count - bases.length - changed}）、出力 ${written}件`);
