// 週ごとの版（判定結果の写し）と、変更履歴。時刻と変更者は呼び出す側が渡す。
import { sha256 } from '../lib/sha256.js';
import { EXTRA } from '../report.js';
const has = (v) => v !== undefined && v !== null && String(v).trim() !== '';
const isObj = (v) => v !== null && typeof v === 'object';
const rowsOf = (v) => (Array.isArray(v) ? v.filter((x) => isObj(x) && !Array.isArray(x)) : []);
const SEV = ['Critical', 'High', 'Medium', 'Low'];

// ---- 週ごとの版 ----
export const MAX_VERSIONS = 104;
export const versionsOf = (p) => rowsOf(p?.snapshots);
// 版の番号や日時が欠けた記録でも、欠けていることが分かる言葉で示す
export const edition = (no) => (has(no) ? `第${no}版` : '番号のない版');
const recOf = (r) => (r.release.available ? r.release.recommendation : '入力待ち');
const judgeOf = (r) => ({
  rec: recOf(r),
  tests: r.audit.available ? `${r.audit.summary.valid}/${r.audit.summary.needed}件` : '入力なし',
  gates: Object.fromEntries(r.gates.gates.map((g) => [g.id, g.result])),
});
// 同じ規則・同じ対象の指摘が2件以上あるときは、件数の増減も数えられるように番号を付ける
const keyed = (list) => {
  const seen = new Map();
  return list.map((f) => {
    const k = (seen.get(f.key) || 0) + 1;
    seen.set(f.key, k);
    return { key: k > 1 ? `${f.key}#${k}` : f.key, severity: f.severity, title: f.title };
  });
};
const listed = (s) =>
  (Array.isArray(s.found) ? s.found : []).filter(Array.isArray).map(([key, v, title]) => ({ key, severity: SEV[v] || '', title }));
const bySev = (l) => [...l].sort((a, b) => SEV.indexOf(a.severity) - SEV.indexOf(b.severity));
const sameJudge = (a, b) => JSON.stringify([a.rec, a.tests, a.gates]) === JSON.stringify([b.rec, b.tests, b.gates]);
const sameTime = (s, p, day) => (s.asOf || '') === (p.project.asOf || '') && String(s.at || '').slice(0, 10) === day;
/** 比べる相手。今日・同じ基準日で保存した版は今回の版なので、その前の版と比べる。 */
export function baselineOf(p, r, now) {
  const l = versionsOf(p).filter((s) => Array.isArray(s.found));
  const day = String(now || '').slice(0, 10);
  const older = l.filter((s) => !sameTime(s, p, day)).at(-1);
  if (older) return older;
  const last = l.at(-1);
  if (!last || l.length < 2) return last || null;
  const d = diffFindings(listed(last), keyed(r.active));
  return !d.added.length && !d.gone.length && sameJudge(last, judgeOf(r)) ? l.at(-2) : last;
}
const diffFindings = (before, after) => {
  const a = new Set(before.map((f) => f.key));
  const b = new Set(after.map((f) => f.key));
  return {
    added: bySev(after.filter((f) => !a.has(f.key))),
    gone: bySev(before.filter((f) => !b.has(f.key))),
    kept: after.filter((f) => a.has(f.key)).length,
  };
};
/** 前回の版といまの判定の差。前回の版がなければ null。 */
export function changesOf(p, r, now) {
  const base = baselineOf(p, r, now);
  if (!base) return null;
  const j = judgeOf(r);
  const d = diffFindings(listed(base), keyed(r.active));
  const judge = [
    ['出荷・受入の勧告', base.rec, j.rec],
    ['必須試験の充足', base.tests, j.tests],
    ...Object.entries(j.gates).map(([id, v]) => [`関門 ${id}`, base.gates?.[id] ?? '記録なし', v]),
  ].map(([label, from, to]) => ({ label, from: from ?? '記録なし', to, changed: (from ?? '記録なし') !== to }));
  return { base, ...d, judge, rules: has(base.catalog) && base.catalog !== r.catalogVersion ? [base.catalog, r.catalogVersion] : null };
}
/** いまの判定結果の写しを加えた案件を返す。指摘の一覧を持つのは比較に使う版だけで、古い版は件数だけを残す。 */
export function saveVersion(p, r, { at, by }) {
  const old = versionsOf(p);
  const base = baselineOf(p, r, at);
  const d = base && changesOf(p, r, at);
  const no = Math.max(0, ...old.map((s) => Number(s.no) || 0)) + 1;
  const item = {
    no,
    at,
    by,
    asOf: p.project.asOf || '',
    version: p.project.candidateVersion || '',
    catalog: r.catalogVersion,
    ...judgeOf(r),
    counts: SEV.map((s) => r.counts[s]),
    ...(d ? { diff: { base: base.no, added: d.added.length, gone: d.gone.length, kept: d.kept } } : {}),
    found: keyed(r.active).map((f) => [f.key, SEV.indexOf(f.severity), String(f.title).slice(0, 60)]),
  };
  const slim = (s) => {
    if (s === old.at(-1) || s === base) return s;
    const { found, ...x } = s;
    return x;
  };
  return { ...p, snapshots: [...old.map(slim), item].slice(-MAX_VERSIONS) };
}
const names = (l, sign) => l.slice(0, 20).map((f) => [sign, f.severity, f.key, f.title]);
/** 週次報告書の「前回からの変化」。 */
export function versionReport(p, r, now, { table }) {
  const c = changesOf(p, r, now);
  if (!c) return ['## 前回からの変化', '', '比べる版がない。「版と変更履歴」の画面で版を保存すると、次の報告書から差を示す。', ''];
  const moved = c.judge.filter((x) => x.changed);
  const more = Math.max(0, c.added.length - 20) + Math.max(0, c.gone.length - 20);
  return [
    '## 前回からの変化',
    '',
    `比較の相手: ${edition(c.base.no)}（${c.base.at || '日時は未入力'} 保存、基準日 ${c.base.asOf || '未入力'}、対象版 ${c.base.version || '未入力'}）。`,
    '',
    ...table(['新規の指摘', '解消した指摘', '継続中の指摘'], [[`${c.added.length}件`, `${c.gone.length}件`, `${c.kept}件`]]),
    '',
    ...(moved.length
      ? table(
          ['判定', '前回', '今回'],
          moved.map((x) => [x.label, x.from, x.to]),
        )
      : [`判定の変化はない（${c.judge[0].to}）。`]),
    '',
    ...(c.added.length + c.gone.length
      ? table(['変化', '重大度', '番号', '指摘'], [...names(c.added, '新規'), ...names(c.gone, '解消')])
      : []),
    '',
    ...(more ? [`ほか ${more}件は省いた。`, ''] : []),
    ...(c.rules ? [`判定規則が ${c.rules[0]} から ${c.rules[1]} に変わったため、規則の変更による差を含む。`, ''] : []),
  ];
}
EXTRA.weekly.push(versionReport);

// ---- 変更履歴 ----
export const MAX_LOG = 500;
const FOLD = 100; // 上限を超えたときに、まとめて畳む件数
const LONG = 160;
const MANY_ROWS = 5; // 1つの一覧の追加・削除がこれを超えたら1件にまとめる
const MANY = 100; // 1回の操作の変更がこれを超えたら、項目ごとに1件にまとめる
export const NO_NAME = '未入力';
const plain = (v) => (Array.isArray(v) ? v.map(plain).join('、') : isObj(v) ? JSON.stringify(v) : v === undefined || v === null ? '' : v);
// 長い文は、変わった所の前後だけを残す
const clip = (a, b) => {
  const [x, y] = [String(a), String(b)];
  if (x.length <= LONG && y.length <= LONG) return [a, b];
  let i = 0;
  while (i < x.length && i < y.length && x[i] === y[i]) i += 1;
  const from = Math.max(0, i - 20);
  const cut = (s) => (s.length <= LONG ? s : `${from ? '…' : ''}${s.slice(from, from + LONG)}…（全${s.length}字）`);
  return [cut(x), cut(y)];
};
const ID_KEYS = ['id', 'testId', 'no', 'caseId', 'area', 'role', 'name', 'version'];
const idOf = (x) => x[ID_KEYS.find((k) => has(x[k]))];
const gist = (x) =>
  Object.entries(x)
    .filter(([, v]) => has(plain(v)) && !isObj(v))
    .slice(0, 6)
    .map(([, v]) => v)
    .join('、');
const entry = (op, path, from, to) => {
  const [a, b] = clip(plain(from), plain(to));
  return { op, path: path.map(String), from: a, to: b };
};
const isRows = (a, b) =>
  [a, b].every((x) => x === undefined || x === null || Array.isArray(x)) && [a, b].some((x) => (x || []).some(isObj));
const alike = (x, y) => {
  const k = isObj(x) && isObj(y) ? Object.keys(x) : [];
  return k.length > 1 && k.filter((i) => JSON.stringify(x[i]) === JSON.stringify(y[i])).length * 2 >= k.length;
};
// 中身が同じ行は、必ず同じ印になる。印が違う行どうしは、文字列にして比べるまでもなく違う
const hint = (x) => {
  if (!isObj(x)) return `値 ${JSON.stringify(x)}`;
  for (const k of ID_KEYS) if (typeof x[k] === 'string' && has(x[k])) return `${k} ${x[k]}`;
  return '';
};
// 印ごとに調べるかどうかを引ける形にする。行ごとに文字列を作らない
const hinted = (rows) => {
  const [marks, byKey] = [new Set(), new Map(ID_KEYS.map((k) => [k, new Set()]))];
  for (const x of rows) {
    const k = isObj(x) ? ID_KEYS.find((i) => typeof x[i] === 'string' && has(x[i])) : undefined;
    if (k) byKey.get(k).add(x[k]);
    else marks.add(hint(x));
  }
  return (x) => {
    if (isObj(x)) for (const k of ID_KEYS) if (typeof x[k] === 'string' && has(x[k])) return byKey.get(k).has(x[k]);
    return marks.has(hint(x));
  };
};
const FEW = 20;
// 行数が同じで、同じ位置の行がほとんど差し替わっていないときの、差のある行。同じ行が2か所にあるなど、位置だけで決められなければ null
const movedRows = (a, b) => {
  if (a.length !== b.length) return null;
  const at = [];
  for (let i = 0; i < a.length; i += 1)
    if (a[i] !== b[i]) {
      if (at.length === FEW) return null;
      at.push(i);
    }
  const once = (l) => at.every((i) => isObj(l[i]) && l.indexOf(l[i]) === i && l.indexOf(l[i], i + 1) < 0);
  return once(a) && once(b)
    ? [...at.map((i) => a[i]).filter((x) => !b.includes(x)), ...at.map((i) => b[i]).filter((x) => !a.includes(x))]
    : null;
};
// 比べる必要のある行だけを残す関数。差し替えていない行しかない印は、差がないので調べない
const nearOf = (a, b) => {
  const moved = movedRows(a, b);
  if (moved) {
    const ask = hinted(moved);
    return (l) => l.filter(ask);
  }
  const [inA, inB] = [new Set(a), new Set(b)];
  if (inA.size !== a.length || inB.size !== b.length) return (l) => l;
  const ask = hinted([...a.filter((x) => !isObj(x) || !inB.has(x)), ...b.filter((x) => !isObj(x) || !inA.has(x))]);
  return (l) => l.filter(ask);
};
function diffRows(a, b, path) {
  const near = nearOf(a, b);
  const [nearA, nearB] = [near(a), near(b)];
  const left = new Map();
  for (const x of nearA) left.set(JSON.stringify(x), (left.get(JSON.stringify(x)) || 0) + 1);
  const fresh = nearB.filter((x) => {
    const k = JSON.stringify(x);
    if (!left.get(k)) return true;
    left.set(k, left.get(k) - 1);
    return false;
  });
  const lost = [...nearA].reverse().filter((x) => {
    const k = JSON.stringify(x);
    if (!left.get(k)) return false;
    left.set(k, left.get(k) - 1);
    return true;
  });
  let old = lost.reverse();
  const pairs = [];
  // 同じ番号の行を、登録の順に1行ずつ結び付ける
  const waiting = new Map();
  for (let i = old.length - 1; i >= 0; i -= 1) {
    const k = isObj(old[i]) ? idOf(old[i]) : undefined;
    if (!waiting.has(k)) waiting.set(k, []);
    waiting.get(k).push(i); // 後ろから入れて、前の行から取り出す
  }
  const taken = new Set();
  let rest = fresh.filter((x) => {
    const i = isObj(x) && has(idOf(x)) ? waiting.get(idOf(x))?.pop() : undefined;
    if (i === undefined) return true;
    pairs.push([old[i], x]);
    taken.add(i);
    return false;
  });
  old = old.filter((_, i) => !taken.has(i));
  // 番号そのものを書き換えた行。行数が同じで1行だけ違うときに限る
  if (
    a.length === b.length &&
    rest.length === 1 &&
    old.length === 1 &&
    a.indexOf(old[0]) === b.indexOf(rest[0]) &&
    alike(old[0], rest[0])
  ) {
    pairs.push([old[0], rest[0]]);
    old = [];
    rest = [];
  }
  const out = pairs.flatMap(([x, y]) =>
    isObj(x) && isObj(y) ? diff(x, y, [...path, idOf(x) ?? `${b.indexOf(y) + 1}行目`]) : [entry('変更', path, x, y)],
  );
  const name = (x, l) => (isObj(x) ? (idOf(x) ?? `${l.indexOf(x) + 1}行目`) : `${l.indexOf(x) + 1}行目`);
  if (rest.length + old.length > MANY_ROWS)
    out.push(entry('まとめ', path, `${a.length}件`, `${b.length}件（追加 ${rest.length}件、削除 ${old.length}件）`));
  else
    out.push(
      ...rest.map((x) => entry('追加', [...path, name(x, b)], '', isObj(x) ? gist(x) : x)),
      ...old.map((x) => entry('削除', [...path, name(x, a)], isObj(x) ? gist(x) : x, '')),
    );
  if (!out.length && JSON.stringify(a) !== JSON.stringify(b)) out.push(entry('変更', path, '前の並び順', '新しい並び順'));
  return out;
}
const SKIP = new Set(['history']);
const EMPTY_AS = { status: '未対応' }; // 指摘の状況は、記入がなければ画面で「未対応」と示す
/** 2つの案件データの差を、変更の一覧にする。 */
export function diff(a, b, path = []) {
  if (a === b) return [];
  if (!path.length)
    return [...new Set([...Object.keys(a), ...Object.keys(b)])].filter((k) => !SKIP.has(k)).flatMap((k) => diff(a[k], b[k], [k]));
  if (path[0] === 'snapshots') {
    const was = new Set(rowsOf(a).map((s) => s.no));
    const is = new Set(rowsOf(b).map((s) => s.no));
    return [
      ...rowsOf(b)
        .filter((s) => !was.has(s.no))
        .map((s) => entry('追加', [path[0], s.no], '', `${s.rec}、指摘 ${(s.counts || []).reduce((x, y) => x + y, 0)}件`)),
      ...rowsOf(a)
        .filter((s) => !is.has(s.no) && is.size < MAX_VERSIONS)
        .map((s) => entry('削除', [path[0], s.no], s.rec, '')),
    ];
  }
  if (isRows(a, b)) return diffRows(a || [], b || [], path);
  const map = (x) => isObj(x) && !Array.isArray(x);
  if ((map(a) || map(b)) && [a, b].every((x) => map(x) || !has(x)))
    return [...new Set([...Object.keys(a || {}), ...Object.keys(b || {})])]
      .filter((k) => !(path[0] === 'findingStatus' && path.length === 2 && k === 'basis'))
      .flatMap((k) => diff(a?.[k], b?.[k], [...path, k]));
  const blank = path[0] === 'findingStatus' ? EMPTY_AS[path[2]] : undefined;
  const [x, y] = [a, b].map((v) => (has(plain(v)) ? v : (blank ?? '')));
  return JSON.stringify(x) === JSON.stringify(y) ? [] : [entry('変更', path, x, y)];
}
const digestOf = (prev, e) => sha256(JSON.stringify([prev, e.at, e.by, e.via || '', e.op, e.path, e.from, e.to, e.src || ''])).slice(0, 16);
export const logOf = (p) => rowsOf(p?.history?.log);
export const cutOf = (p) => (isObj(p?.history?.cut) ? p.history.cut : null);
/** 履歴のつながりを確かめる。書き換え・抜き取り・差し込みがあれば、最初の番号を返す。0 は異常なし。 */
export function brokenAt(p) {
  let prev = cutOf(p)?.h || '';
  const i = logOf(p).findIndex((e) => {
    const ok = Array.isArray(e.path) && e.h === digestOf(prev, e);
    prev = e.h;
    return !ok;
  });
  const raw = p?.history?.log;
  return i >= 0 ? i + 1 : raw !== undefined && (!Array.isArray(raw) || raw.length !== logOf(p).length) ? 1 : 0;
}
const append = (hist, list) => {
  let prev = hist.log.at(-1)?.h || hist.cut?.h || '';
  const log = [
    ...hist.log,
    ...list.map((x) => {
      const e = { ...x, h: digestOf(prev, x) };
      prev = e.h;
      return e;
    }),
  ];
  if (log.length <= MAX_LOG) return { ...(hist.cut ? { cut: hist.cut } : {}), log };
  const n = Math.max(FOLD, log.length - MAX_LOG);
  const old = log.slice(0, n);
  const last = old.at(-1);
  return {
    cut: { count: (Number(hist.cut?.count) || 0) + n, first: hist.cut?.first || old[0].at, last: last.at, h: last.h },
    log: log.slice(n),
  };
};
// 取り込んだ案件の履歴を、いまの履歴に合わせる。いまの履歴は消さない
const join = (mine, theirs) => {
  const a = { cut: cutOf(mine), log: logOf(mine) };
  const b = { cut: cutOf(theirs), log: logOf(theirs) };
  if (!b.log.length) return a.log.length || a.cut ? a : b;
  const known = new Set(a.log.flatMap((e) => [e.h, e.src]).filter(has));
  const tip = a.log.at(-1)?.h || a.cut?.h;
  const intact = !brokenAt(theirs);
  if (!a.log.length && !a.cut) return { ...b, ahead: intact };
  if (intact && (b.cut?.h === tip || b.log.some((e) => e.h === tip))) return { ...b, ahead: true };
  const seen = a.cut ? b.log.findIndex((e) => e.h === a.cut.h) : -1;
  const add = b.log
    .slice(seen + 1)
    .filter((e) => !known.has(e.h) && !known.has(e.src))
    .map(({ h, ...e }) => ({
      at: String(e.at ?? ''),
      by: String(e.by ?? ''),
      via: intact ? '別の記録から' : '別の記録から（改変の疑い）',
      op: String(e.op ?? ''),
      path: Array.isArray(e.path) ? e.path.map(String) : ['履歴'],
      from: plain(e.from),
      to: plain(e.to),
      src: String(e.src || h || ''),
    }));
  return add.length ? append(a, add) : a;
};
// 取り込んだ履歴に、同じ項目を同じ値にした記録があれば、その差は記録済み。ファイルだけを直した差は残す
const unexplained = (mine, theirs) => {
  const known = new Set(logOf(mine).map((e) => e.h));
  const last = new Map(
    logOf(theirs)
      .filter((e) => !known.has(e.h))
      .map((e) => [JSON.stringify(e.path), JSON.stringify([e.op, e.to])]),
  );
  return (e) => last.get(JSON.stringify(e.path)) !== JSON.stringify([e.op, e.to]);
};
const bundle = (list) => {
  if (list.length <= MANY) return list;
  const by = new Map();
  for (const e of list) {
    if (!by.has(e.path[0])) by.set(e.path[0], []);
    by.get(e.path[0]).push(e);
  }
  return [...by].flatMap(([k, l]) => (l.length <= 20 ? l : [entry('まとめ', [k], '', `${l.length}件の変更`)]));
};
const same = (a, b) => a.cut?.h === b.cut?.h && a.log.at(-1)?.h === b.log.at(-1)?.h && a.log.length === b.log.length;
/** 状態の変更を、変わった案件の履歴に加えて返す。via は「取消し」「やり直し」など、ふつうの入力でないときの操作名。 */
export function record(prev, next, { at, by, via = '', note = '' }) {
  if (prev.projects === next.projects) return next;
  const stamp = (l) => bundle(l).map((e) => ({ at, by: has(by) ? String(by).trim() : NO_NAME, ...(via ? { via } : {}), ...e }));
  const projects = next.projects.map((p) => {
    const old = prev.projects.find((x) => x.project.id === p.project.id);
    if (old === p) return p;
    if (!old)
      return logOf(p).length && !via
        ? p
        : { ...p, history: append(join({}, p), stamp([entry('追加', ['案件'], '', note || p.project.name)])) };
    const kept = p.history === old.history ? { cut: cutOf(old), log: logOf(old) } : join(old, p);
    const list = diff(old, p).filter(kept.ahead ? unexplained(old, p) : () => true);
    if (!list.length) return same(kept, { cut: cutOf(p), log: logOf(p) }) ? p : { ...p, history: append(kept, []) };
    return { ...p, history: append(kept, stamp(list)) };
  });
  return { ...next, projects };
}
