import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as E from '../src/engine.js';
import * as R from '../src/report.js';
import { PAIRS, toEnglish, userStrings } from '../src/mod/i18n.js';
import { makeSamples, emptyProject } from '../src/samples.js';
import '../src/mod/history.js';
import '../src/mod/meeting.js';
import { checkProject } from '../src/io.js';
import { literals, expand } from './n-n-extract.mjs';

const read = (f) => readFileSync(new URL(`../${f}`, import.meta.url), 'utf8').replace(/\r\n/g, '\n');
const CAT = JSON.parse(read('data/catalog.json'));
const NOW = '2026-04-20 10:00';
const WORD = /[ぁ-ヿ一-龠々]/;
const untranslated = (s) => {
  const en = toEnglish(s);
  return en.missing.length > 0 || WORD.test(en.text);
};

// 画面だけに出て、報告書に出ない文。from から to の手前まで（to がなければ末尾まで）、または text と同じ固定部分を除く
const INNER_KEY = /(\bkeep\([^,()]+, '|\bcalc\('|const at = `|memo\.(?:get|set)\(`)([^'`$]+)/g;
const SCREEN_ONLY = [
  { file: 'engine.js', from: 'const NOUN = ', to: 'export function unreadDenials', why: '要求文を読むための語の辞書と正規表現' },
  { file: 'engine.js', text: '|設計', why: '指摘を区別する内部の番号' },
  { file: 'engine.js', text: 'は、許可と拒否のどちらが正しいですか。', why: '確認の質問は画面と質問票だけに出る' },
  { file: 'report.js', from: 'export const ASKS', why: 'PMOエージェントの応答は画面だけに出る' },
  { file: 'mod/history.js', from: 'export const MAX_LOG', why: '変更履歴は画面だけに出る' },
  { file: 'mod/meeting.js', from: 'export const NOBODY', why: '期限超過の一覧と催促の下書きは画面だけに出る' },
];

test('N12: 英訳にも、値の抜けと見分けの付かない undefined・null・NaN の語を使わない', () => {
  assert.deepEqual(
    PAIRS.filter(([, en]) => /\b(undefined|null|NaN)\b/.test(en)),
    [],
  );
});

test('N22: ソースの固定の文は、すべて英訳がある', (t) => {
  let total = 0;
  const excluded = new Map(SCREEN_ONLY.map((x) => [x, 0]));
  const missing = [];
  for (const file of ['engine.js', 'report.js', 'mod/history.js', 'mod/meeting.js']) {
    // 覚えた計算を引くための名前は、画面にも報告書にも出ない
    const src = read(`src/${file}`).replace(INNER_KEY, (_, head, key) => head + 'k'.repeat(key.length));
    const lineAt = (mark) => {
      assert.ok(src.includes(mark), `${file}: ${mark}`);
      return src.slice(0, src.indexOf(mark)).split('\n').length;
    };
    const rules = SCREEN_ONLY.filter((x) => x.file === file).map((x) => ({
      x,
      hit: x.text
        ? (l) => l.texts.includes(x.text) || l.exprs.some((e) => e.includes(`'${x.text}'`))
        : (
            (a, b) => (l) =>
              l.line >= a && l.line < b
          )(lineAt(x.from), x.to ? lineAt(x.to) : Infinity),
    }));
    for (const l of literals(src)) {
      if (!WORD.test(l.texts.join('') + l.exprs.join(''))) continue;
      const all = expand(l).filter((s) => WORD.test(s));
      if (!all.length) continue;
      const rule = rules.find((r) => r.hit(l));
      if (rule) {
        excluded.set(rule.x, excluded.get(rule.x) + 1);
        continue;
      }
      total += 1;
      const bad = all.filter(untranslated);
      if (bad.length) missing.push(`${file}:${l.line} ${bad[0]}`);
    }
  }
  t.diagnostic(`調べた文 ${total}、除いた文 ${[...excluded].map(([x, n]) => `${x.why} ${n}`).join(' / ')}`);
  for (const [x, n] of excluded) assert.ok(n > 0, `使われていない除外: ${x.why}`);
  assert.ok(total > 500, String(total));
  if (process.env.DUMP) console.error(missing.join('\n'));
  assert.deepEqual(missing, []);
});

// 規則の辞書のうち、報告書に出ない項目
const CATALOG_SKIP = {
  specRules: '要求文を読むための正規表現と、画面の質問',
};
test('N22: 判定規則の辞書の文は、すべて英訳がある', () => {
  const found = new Set();
  const walk = (v) => {
    if (typeof v === 'string') found.add(v);
    else if (v && typeof v === 'object') Object.values(v).forEach(walk);
  };
  Object.entries(CAT).forEach(([k, v]) => k in CATALOG_SKIP || walk(v));
  assert.deepEqual(
    [...found].filter((s) => WORD.test(s) && untranslated(s)),
    [],
  );
});

// 標本の項目を1つずつ変えた案件。同じ形の項目（配列の番号だけが違う）は1回だけ変える
function variants() {
  const DROP = Symbol('drop');
  const out = [];
  const change = (node, [k, ...rest], to) => {
    const copy = Array.isArray(node) ? [...node] : { ...node };
    if (rest.length) copy[k] = change(node[k], rest, to);
    else if (to !== DROP) copy[k] = to;
    else if (Array.isArray(copy)) copy.splice(k, 1);
    else delete copy[k];
    return copy;
  };
  makeSamples(CAT).forEach((base, b) => {
    const seen = new Set();
    const walk = (value, path) => {
      const shape = path.map((k) => (typeof k === 'number' ? '*' : k)).join('.');
      if (path.length && !seen.has(shape)) {
        seen.add(shape);
        const tos = [DROP, '', '不明'];
        if (typeof value === 'number') tos.push(-1, value * 1000);
        else if (typeof value === 'boolean') tos.push(!value);
        else if (Array.isArray(value)) tos.push([], [...value, ...value.slice(0, 1)]);
        else if (typeof value === 'string') tos.push('なし');
        for (const to of tos) out.push({ id: `${b}:${path.join('.')}:${String(to)}`, p: change(base, path, to) });
      }
      if (value && typeof value === 'object')
        for (const [k, v] of Object.entries(value)) walk(v, [...path, Array.isArray(value) ? Number(k) : k]);
    };
    walk(base, []);
  });
  return out;
}

test('N22: 欠け方の違う数百件の案件を4種の英語の報告書にしても、利用者の入力以外の日本語が残らない', { timeout: 300000 }, (t) => {
  // 取り込みで断る形の案件は、報告書にできないので除く
  const all = variants().filter(({ p }) => {
    try {
      checkProject(structuredClone(p));
      return true;
    } catch {
      return false;
    }
  });
  const count = Number(process.env.N22_CASES || 320);
  const picked = Array.from(
    { length: Math.min(count, all.length) },
    (_, i) => all[Math.floor((i * all.length) / Math.min(count, all.length))],
  );
  const cases = [...picked, { id: 'empty', p: emptyProject('PJ-X', 'X') }];
  const kinds = Object.keys(R.REPORTS);
  const left = new Map();
  let done = 0;
  for (const [n, { id, p }] of cases.entries()) {
    const r = { ...E.analyze(p, CAT), catalogVersion: CAT.version };
    const q = { ...p, reportSettings: { lang: 'en', cover: true, company: 'A', recipient: 'B', author: 'C' } };
    const inputs = [...userStrings(p)].sort((a, b) => b.length - a.length);
    // 1件ごとに4種すべてを出す
    for (const kind of kinds) {
      const out = R.renderReport(kind, q, r, NOW);
      const rest = inputs.reduce((x, u) => x.split(u.replace(/\|/g, '\\|')).join(''), out.text);
      // 要求文から抜き出した語（引用符の中）は入力の一部
      const bad = [
        ...out.missing,
        ...rest
          .split('\n')
          .filter((l) => WORD.test(l.replace(/"[^"]*"/g, (w) => (inputs.some((u) => u.includes(w.slice(1, -1))) ? '' : w)))),
      ];
      for (const s of bad) if (!left.has(s)) left.set(s, `${id} ${kind}`);
    }
    done = n + 1;
  }
  t.diagnostic(`案件 ${done}件 × 報告書 ${kinds.length}種`);
  if (process.env.DUMP) console.error([...left].map(([s, at]) => `${at} :: ${s}`).join('\n'));
  assert.equal(done, cases.length, '時間内に終わらない');
  assert.ok(done >= 300, String(done));
  assert.deepEqual([...left.keys()], []);
});
