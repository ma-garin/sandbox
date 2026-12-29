// 位置つきの文字と罫線から、段落と表を組み立てる（PDF用）。何にも依存しない。
const CJK = /[\u2e80-\u9fff\uf900-\ufaff\uff00-\uffef\u3000-\u30ff]|[\ud840-\ud87f]/;
const BULLET = /^(?:[・●■□◆○◎▪•*※-]|\d+[.)．、]|[（(]\d+[)）]|第\d+|(?:REQ|FR|NFR|UC|要求|要件)[-_ ]?\d)/i;
const MAX_GRID = 200_000;
const median = (list) => [...list].sort((a, b) => a - b)[list.length >> 1] ?? 0;
/** 2つの文字列をつなぐ。欧文どうしの間があいていれば空白を入れる。 */
const spaced = (a, b, gap, size) =>
  gap > size * 0.15 &&
  !/\s$/.test(a) &&
  !/^\s/.test(b) &&
  !(CJK.test(a.slice(-1)) && CJK.test(b[0])) &&
  !(CJK.test(a.slice(-1) + b[0]) && gap < size * 0.45)
    ? ' '
    : '';

/** 文字を行にまとめる。行は上から順で、離れた文字の並びごとに segs を分ける。 */
function linesOf(glyphs) {
  // 同じ描画の並びで隣り合う文字を先につなぐ。はみ出したセルの文字が隣のセルと混ざらない
  const runs = [];
  let r = null;
  for (const g of glyphs) {
    const gap = r ? g.x - r.x1 : 0;
    if (
      r &&
      Math.abs(g.y - r.y) < r.size * 0.3 &&
      gap > -0.4 * r.size &&
      gap < 0.5 * r.size &&
      (g.run === r.run || Math.abs(gap) < r.size * 0.12)
    ) {
      r.text += spaced(r.text, g.t, gap, r.size) + g.t;
      r.x1 = Math.max(r.x1, g.x + g.w);
      r.size = Math.max(r.size, g.size);
      r.run = g.run;
      r.n += 1;
      r.bold += g.bold ? 1 : 0;
    } else {
      r = { x0: g.x, x1: g.x + g.w, y: g.y, size: g.size, text: g.t, run: g.run, n: 1, bold: g.bold ? 1 : 0 };
      runs.push(r);
    }
  }
  const lines = [];
  for (const x of runs.filter((q) => q.text.trim()).sort((a, b) => b.y - a.y || a.x0 - b.x0)) {
    const l = lines.at(-1);
    if (l && l.y - x.y < Math.max(l.size, x.size) * 0.35) {
      l.runs.push(x);
      if (x.size > l.size) l.size = x.size;
    } else lines.push({ y: x.y, size: x.size, runs: [x] });
  }
  return lines.map((l) => {
    const segs = [];
    for (const x of l.runs.sort((a, b) => a.x0 - b.x0)) {
      const s = segs.at(-1);
      if (s && s.last === x.text && x.x0 - s.lastX < x.size * 0.12) continue; // 太字に見せるための二重の描画
      const gap = s ? x.x0 - s.x1 : Infinity;
      if (s && gap < l.size * 0.8 && gap > -0.35 * l.size) {
        s.text += spaced(s.text, x.text, gap, l.size) + x.text;
        s.x1 = Math.max(s.x1, x.x1);
        s.parts.push({ x, gap });
      } else segs.push({ x0: x.x0, x1: x.x1, text: x.text, parts: [{ x, gap }] });
      Object.assign(segs.at(-1), { last: x.text, lastX: x.x0 });
    }
    const n = l.runs.reduce((k, x) => k + x.n, 0);
    const bold = l.runs.reduce((k, x) => k + x.bold, 0) > n * 0.8;
    return { y: l.y, size: l.size, bold, x0: segs[0].x0, x1: Math.max(...segs.map((s) => s.x1)), segs };
  });
}
const rowText = (l) =>
  l.segs
    .map((s) => s.text.trim())
    .filter(Boolean)
    .join('\t');
/** 折り返した行を1つの段落につなぐ。次の行の先頭が前の行に収まったはずなら、改行とみなす。 */
function paragraphs(lines, right) {
  const out = [];
  let prev = null;
  for (const l of lines) {
    const text = rowText(l);
    const p = out.at(-1);
    const word = CJK.test(text[0]) ? 2.1 * l.size : (text.match(/^\S+/)?.[0].length ?? 1) * l.size * 0.5;
    const wrapped =
      prev &&
      p.segs === 1 &&
      l.segs.length === 1 &&
      Math.abs(prev.size - l.size) < l.size * 0.08 &&
      prev.bold === l.bold &&
      (prev.y - l.y < l.size * 2.2 || l.y > prev.y) &&
      right - prev.x1 < word &&
      l.x0 <= p.x0 + l.size * 0.6 + (p.lines > 1 ? 0 : l.size * 2 * BULLET.test(p.text)) &&
      l.x0 > p.x0 - l.size * 3 &&
      !BULLET.test(text);
    if (wrapped) {
      p.text += (CJK.test(p.text.slice(-1)) || CJK.test(text[0]) || /-$/.test(p.text) ? '' : ' ') + text;
      p.lines += 1;
    } else out.push({ text, x0: l.x0, size: l.size, bold: l.bold, segs: l.segs.length, lines: 1 });
    prev = l;
  }
  return out;
}

// ---- 罫線のある表 ----
/** 同じ位置の線をつなぎ、位置ごとにまとめる。 */
function snap(list) {
  const out = [];
  for (const x of [...list].sort((a, b) => a.at - b.at)) {
    const g = out.at(-1);
    if (g && x.at - g.at < 1.5) g.spans.push([x.lo, x.hi]);
    else out.push({ at: x.at, spans: [[x.lo, x.hi]] });
  }
  return out.flatMap(({ at, spans }) => {
    const joined = [];
    for (const [lo, hi] of spans.sort((a, b) => a[0] - b[0])) {
      const s = joined.at(-1);
      if (s && lo - s.hi < 2.5) s.hi = Math.max(s.hi, hi);
      else joined.push({ at, lo, hi });
    }
    return joined.filter((s) => s.hi - s.lo > 4);
  });
}
function ruled(rules, budget) {
  const hs = [];
  const vs = [];
  for (const { a, b } of rules) {
    if (Math.abs(a[1] - b[1]) < 0.7) hs.push({ at: (a[1] + b[1]) / 2, lo: Math.min(a[0], b[0]), hi: Math.max(a[0], b[0]) });
    else if (Math.abs(a[0] - b[0]) < 0.7) vs.push({ at: (a[0] + b[0]) / 2, lo: Math.min(a[1], b[1]), hi: Math.max(a[1], b[1]) });
  }
  const h = snap(hs);
  const v = snap(vs);
  budget.pairs += h.length * v.length;
  if (!h.length || !v.length || h.length > 4000 || v.length > 4000 || budget.pairs > 100_000_000) return [];
  const up = [...h, ...v].map((_, i) => i);
  const top = (i) => {
    let x = i;
    while (up[x] !== x) {
      up[x] = up[up[x]];
      x = up[x];
    }
    return x;
  };
  h.forEach((a, i) =>
    v.forEach((b, j) => {
      if (b.at > a.lo - 3 && b.at < a.hi + 3 && a.at > b.lo - 3 && a.at < b.hi + 3) up[top(i)] = top(h.length + j);
    }),
  );
  const groups = new Map();
  [...h, ...v].forEach((x, i) => {
    const k = top(i);
    if (!groups.has(k)) groups.set(k, { h: [], v: [] });
    groups.get(k)[i < h.length ? 'h' : 'v'].push(x);
  });
  const axis = (list) => {
    const out = [];
    for (const x of [...list].sort((a, b) => a - b)) if (!out.length || x - out.at(-1) > 3) out.push(x);
    return out;
  };
  const grids = [];
  for (const g of groups.values()) {
    if (g.h.length < 2 || !g.v.length) continue;
    // 左右の端の縦線を省いた表は、横線の端を表の端とみなす
    const ends = [];
    const [lo, hi] = [Math.min(...g.h.map((x) => x.lo)), Math.max(...g.h.map((x) => x.hi))];
    if (Math.min(...g.v.map((x) => x.at)) - lo > 8) ends.push(lo);
    if (hi - Math.max(...g.v.map((x) => x.at)) > 8) ends.push(hi);
    const xs = axis([...g.v.map((x) => x.at), ...ends]);
    const ys = axis(g.h.map((x) => x.at)).reverse();
    const [rows, cols] = [ys.length - 1, xs.length - 1];
    if (rows < 2 || cols < 2 || rows * cols > MAX_GRID) continue;
    const near = (list, at) => list.filter((x) => Math.abs(x.at - at) < 3.1);
    const vAt = xs.map((x) => near(g.v, x));
    const hAt = ys.map((y) => near(g.h, y));
    const cell = Array.from({ length: rows * cols }, (_, i) => i);
    const root = (i) => {
      let x = i;
      while (cell[x] !== x) {
        cell[x] = cell[cell[x]];
        x = cell[x];
      }
      return x;
    };
    const join = (a, b) => {
      const [p, q] = [root(a), root(b)];
      cell[Math.max(p, q)] = Math.min(p, q);
    };
    for (let r = 0; r < rows; r += 1)
      for (let c = 0; c < cols; c += 1) {
        const y = (ys[r] + ys[r + 1]) / 2;
        const x = (xs[c] + xs[c + 1]) / 2;
        if (c + 1 < cols && !vAt[c + 1].some((s) => s.lo <= y && s.hi >= y)) join(r * cols + c, r * cols + c + 1);
        if (r + 1 < rows && !hAt[r + 1].some((s) => s.lo <= x && s.hi >= x)) join(r * cols + c, (r + 1) * cols + c);
      }
    grids.push({ xs, ys, rows, cols, root: cell.map((_, i) => root(i)), glyphs: new Map() });
  }
  return grids;
}
/** 折り返しの判定に使う、セルの右の内側。左の余白と同じだけ空いているとみなす。 */
const cellText = (glyphs, left, right) => {
  const lines = linesOf(glyphs);
  const pad = Math.max(0, Math.min(12, Math.min(...lines.map((l) => l.x0)) - left));
  return paragraphs(lines, right - pad)
    .map((p) => p.text)
    .join('\n');
};

// ---- 罫線のない表 ----
/** 2つ以上の並びに分かれた行が続く所を表とみなす。戻り値は、残りの行と表。 */
function aligned(lines) {
  let cur = [];
  const out = [];
  const tables = [];
  const push = () => {
    const tail = [];
    while (cur.length && cur.at(-1).segs.length < 2) tail.unshift(cur.pop());
    const t = cur.filter((l) => l.segs.length > 1).length > 1 ? toTable(cur) : null;
    if (t?.table) tables.push({ y: cur[0].y, end: cur.at(-1).y, xs: t.xs, rows: t.table });
    else if (t?.columns) out.push(...t.columns);
    else out.push(...cur);
    out.push(...tail);
    cur = [];
  };
  for (const l of lines) {
    const p = cur.at(-1);
    if (p && p.y - l.y > Math.max(p.size, l.size) * 3) push();
    if (l.segs.length > 1 || cur.length) cur.push(l);
    else out.push(l);
    if (cur.length > 1 && cur.at(-1).segs.length < 2 && cur.at(-2).segs.length < 2 && cur.at(-3)?.segs.length < 2) push();
  }
  push();
  return { lines: out, tables };
}
/** 右寄せの数値と次の列のように、間が狭くてつながった並びを、ほかの行の列の左端で切る。 */
function splitAt(rows) {
  const edges = new Set(rows.filter((l) => l.segs.length > 1).flatMap((l) => l.segs.map((s) => Math.round(s.x0))));
  const hit = (x) => [-1, 0, 1].some((d) => edges.has(Math.round(x) + d));
  return rows.map((l) => {
    if (l.segs.every((s) => s.parts.length < 2)) return l;
    const segs = l.segs.flatMap((s) => {
      const out = [];
      for (const { x, gap } of s.parts) {
        const p = out.at(-1);
        if (p && !(gap > l.size * 0.12 && hit(x.x0))) {
          p.text += spaced(p.text, x.text, gap, l.size) + x.text;
          p.x1 = Math.max(p.x1, x.x1);
        } else out.push({ x0: x.x0, x1: x.x1, text: x.text, parts: [] });
      }
      return out;
    });
    return { ...l, segs };
  });
}
function toTable(source) {
  const rows = splitAt(source);
  // 列の範囲は、2つ以上に分かれた行の並びの重なりから決める
  const cols = [];
  for (const s of rows
    .filter((l) => l.segs.length > 1)
    .flatMap((l) => l.segs)
    .sort((a, b) => a.x0 - b.x0)) {
    const c = cols.at(-1);
    if (c && s.x0 < c.x1 - 0.5) c.x1 = Math.max(c.x1, s.x1);
    else cols.push({ x0: s.x0, x1: s.x1 });
  }
  if (cols.length < 2 || cols.length > 500 || rows.length * cols.length > 2_000_000) return null;
  const where = (s) => cols.findIndex((c) => s.x0 < c.x1 && s.x1 > c.x0);
  if (cols.length === 2 && rows.length >= 6) {
    // 段組みの文章。どちらの列も、ほとんどの行が幅いっぱいまで続いている
    const full = cols.every((c, i) => {
      const w = rows.flatMap((l) => l.segs.filter((s) => where(s) === i)).map((s) => s.x1 - s.x0);
      return w.length >= rows.length * 0.6 && median(w) > (c.x1 - c.x0) * 0.9 && c.x1 - c.x0 > median(rows.map((l) => l.size)) * 15;
    });
    if (full)
      return {
        columns: cols.flatMap((_, i) =>
          rows
            .map((l) => ({ ...l, segs: l.segs.filter((s) => where(s) === i) }))
            .filter((l) => l.segs.length)
            .map((l) => ({ ...l, x0: l.segs[0].x0, x1: l.segs.at(-1).x1 })),
        ),
      };
  }
  const table = [];
  let prev = null;
  const pitch = median(rows.slice(1).map((l, i) => rows[i].y - l.y));
  for (const l of rows) {
    const row = cols.map(() => '');
    for (const s of l.segs) {
      const i = Math.max(0, where(s));
      row[i] += (row[i] ? ' ' : '') + s.text.trim();
    }
    // 行の間より狭い間隔で、先頭の列が空の行は、上の行の折り返し
    const tight = prev && prev.y - l.y < Math.min(l.size * 1.45, pitch * 0.85);
    if (tight && !row[0] && table.length)
      row.forEach((x, i) => {
        const up = table.at(-1);
        if (x) up[i] += (up[i] && !CJK.test(up[i].slice(-1) + x[0]) ? ' ' : '') + x;
      });
    else table.push(row);
    prev = l;
  }
  // 見出しは左寄せ、数値は右寄せで位置が重ならない列。どの行でも片方だけに値があるなら、同じ列とみなす
  for (let i = cols.length - 2; i >= 0; i -= 1)
    if (!!table[0][i] !== !!table[0][i + 1] && table.every((r) => !r[i] || !r[i + 1])) {
      for (const r of table) r.splice(i, 2, r[i] || r[i + 1]);
      cols.splice(i + 1, 1);
    }
  return cols.length > 1 ? { table, xs: cols.map((c) => c.x0) } : null;
}

/** ページの向きをそろえ、いちばん多い向きの文字と、それ以外の向きの文字に分ける。 */
function upright({ glyphs, rules, box, rotate }) {
  const seen = glyphs.filter((g) => g.x > box[0] - 20 && g.x < box[2] + 20 && g.y > box[1] - 20 && g.y < box[3] + 20);
  const count = [0, 0, 0, 0];
  for (const g of seen) count[g.turn] += 1;
  const main = count.indexOf(Math.max(...count));
  const turnBy =
    (k) =>
    ([x, y]) =>
      k === 0 ? [x, y] : k === 1 ? [y, -x] : k === 2 ? [-x, -y] : [-y, x];
  const by = (k) => {
    if (k === 0) return seen.filter((g) => g.turn === 0);
    const f = turnBy(k);
    return seen
      .filter((g) => g.turn === k)
      .map((g) => {
        const [x, y] = f([g.x, g.y]);
        return { ...g, x, y };
      });
  };
  const f = turnBy(main);
  const [p, q] = [f([box[0], box[1]]), f([box[2], box[3]])];
  return {
    glyphs: by(main),
    others: [0, 1, 2, 3].filter((k) => k !== main && count[k]).map(by),
    rules: rules.map(({ a, b }) => ({ a: f(a), b: f(b) })),
    left: Math.min(p[0], q[0]),
    right: Math.max(p[0], q[0]),
    top: Math.max(p[1], q[1]),
    bottom: Math.min(p[1], q[1]),
    rotate,
  };
}

/** ページごとの文字と罫線から、段落（lines）と表（tables）を作る。 */
export function layout(drawn) {
  const budget = { pairs: 0 };
  const pages = drawn.map((d) => {
    const u = upright(d);
    const grids = ruled(u.rules, budget);
    const rest = [];
    for (const g of u.glyphs) {
      const x = g.x + g.w / 2;
      const y = g.y + g.size * 0.35;
      const t = grids.findLast((k) => x > k.xs[0] && x < k.xs.at(-1) && y < k.ys[0] && y > k.ys.at(-1));
      if (!t) {
        rest.push(g);
        continue;
      }
      const c = t.xs.findLastIndex((k) => k <= x);
      const r = t.ys.findLastIndex((k) => k >= y);
      const at = t.root[r * t.cols + c];
      if (!t.glyphs.has(at)) t.glyphs.set(at, []);
      t.glyphs.get(at).push(g);
    }
    const tables = [];
    for (const t of grids) {
      if (t.glyphs.size < 2) {
        for (const g of t.glyphs.values()) rest.push(...g); // 1つだけなら、囲みの枠
        continue;
      }
      const wide = new Map(); // 結合を含むセルの、左端と右端の列
      t.root.forEach((x, i) => {
        const [a, b] = wide.get(x) || [Infinity, 0];
        wide.set(x, [Math.min(a, i % t.cols), Math.max(b, i % t.cols)]);
      });
      const text = new Map([...t.glyphs].map(([at, g]) => [at, cellText(g, t.xs[wide.get(at)[0]], t.xs[wide.get(at)[1] + 1])]));
      const rows = Array.from({ length: t.rows }, (_, r) =>
        Array.from({ length: t.cols }, (_1, c) => text.get(t.root[r * t.cols + c]) ?? ''),
      );
      tables.push({ kind: 'ruled', y: t.ys[0], end: t.ys.at(-1), xs: t.xs, rows: rows.filter((r) => r.some((x) => x.trim())) });
    }
    return { ...u, lines: linesOf(rest), tables };
  });

  // ---- ヘッダーとフッター。同じ高さで繰り返す行と、ページ番号だけの行を除く ----
  const key = (l) => `${Math.round(l.y / 3)}:${rowText(l).replace(/\d+/g, '#')}`;
  const edge = (p, l) => l.y > p.top - (p.top - p.bottom) * 0.12 || l.y < p.bottom + (p.top - p.bottom) * 0.12;
  const count = new Map();
  for (const p of pages) for (const k of new Set(p.lines.filter((l) => edge(p, l)).map(key))) count.set(k, (count.get(k) || 0) + 1);
  const pageNo = /^(?:-\s*)?(?:page|ページ|p\.)?\s*\d+\s*(?:(?:\/|of)\s*\d+)?\s*(?:ページ|頁)?(?:\s*-)?$/i;
  const flat = pages.map((p) => {
    const lines = p.lines.filter(
      (l) => !edge(p, l) || !(pageNo.test(rowText(l)) || (count.get(key(l)) > 1 && count.get(key(l)) >= pages.length * 0.4)),
    );
    // 上下の端にしか文字がないページでは、除くと何も残らないので残す
    const a = aligned(lines.length || p.tables.length ? lines : p.lines);
    return { ...p, lines: a.lines, tables: [...p.tables, ...a.tables].sort((x, y) => y.y - x.y) };
  });

  // ---- 段落と見出し ----
  const all = flat.flatMap((p) => p.lines);
  const weight = new Map();
  for (const l of all) weight.set(Math.round(l.size * 2) / 2, (weight.get(Math.round(l.size * 2) / 2) || 0) + rowText(l).length);
  const main = [...weight].sort((a, b) => b[1] - a[1])[0]?.[0] ?? 0;
  const body = flat.flatMap((p) => {
    // 右の端。2行以上がそろっていればその位置、なければ左の余白と同じだけ空いているとみなす
    const max = Math.max(...p.lines.map((l) => l.x1));
    const even = p.lines.filter((l) => max - l.x1 < l.size * 1.2).length;
    const min = Math.min(...p.lines.map((l) => l.x0));
    const right = even > 2 ? max : Math.max(max, p.left + p.right - min);
    return p.lines.length ? [{ lines: p.lines, right }] : [];
  });
  const others = pages.flatMap((p) => p.others.flatMap((g) => linesOf(g)));
  const paras = [...body.flatMap(({ lines, right }) => paragraphs(lines, right)), ...paragraphs(others, Infinity)];
  const light = paras.some((p) => !p.bold);
  const lines = paras
    .map((p) => {
      const text = p.text.trim();
      const short = text.length <= 60 && !/[。．.、]$/.test(text);
      return { text, heading: short && (p.size > main * 1.12 || (p.bold && p.size >= main * 0.97 && light)) };
    })
    .filter((l) => l.text);

  // ---- ページをまたぐ表。続きのページの先頭にあり、列の位置が同じなら1つにする ----
  const tables = [];
  let open = null;
  for (const p of flat) {
    p.tables.forEach((t, i) => {
      const first = i === 0 && !p.lines.some((l) => l.y > t.y);
      if (first && open && open.kind === t.kind && open.xs.length === t.xs.length && open.xs.every((x, k) => Math.abs(x - t.xs[k]) < 3)) {
        const again = JSON.stringify(t.rows[0]) === JSON.stringify(open.rows[0]); // 見出しの行の繰返し
        open.rows.push(...t.rows.slice(again ? 1 : 0));
        open.end = t.end;
      } else {
        open = { kind: t.kind, xs: t.xs, rows: [...t.rows], end: t.end };
        tables.push(open);
      }
    });
    // ページの下の端まで続いていない表は、そこで終わっている
    if (!p.tables.length || p.lines.some((l) => l.y < p.tables.at(-1).end) || open.end > p.bottom + (p.top - p.bottom) * 0.25) open = null;
  }
  return { lines, tables: tables.map((t) => t.rows) };
}
