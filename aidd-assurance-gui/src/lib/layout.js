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
function linesOf(glyphs, clamp = false) {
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
      (g.clip === r.clip || !clamp) &&
      (g.run === r.run || Math.abs(gap) < r.size * 0.12 || (clamp && r.clip && r.x1 > r.clip.x1 - r.size * 0.5))
    ) {
      r.text += spaced(r.text, g.t, gap, r.size) + g.t;
      r.x1 = Math.max(r.x1, g.x + g.w);
      r.size = Math.max(r.size, g.size);
      r.run = g.run;
      r.n += 1;
      r.bold += g.bold ? 1 : 0;
    } else {
      r = { x0: g.x, x1: g.x + g.w, y: g.y, size: g.size, text: g.t, run: g.run, n: 1, bold: g.bold ? 1 : 0, clip: g.clip };
      runs.push(r);
    }
  }
  // 切り抜きの外は見えていない。はみ出した文字は、見える範囲だけに幅があるとみなす
  if (clamp)
    for (const x of runs) {
      if (!x.clip || x.x0 >= x.clip.x1 || x.x1 <= x.clip.x0) continue;
      x.cutLeft = x.x0 < x.clip.x0 - 0.5;
      x.cutRight = x.x1 > x.clip.x1 + 0.5;
      if (x.cutLeft) x.x0 = x.clip.x0;
      if (x.cutRight) x.x1 = x.clip.x1;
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
      const cut = s && s.clip !== x.clip && (s.cutRight || x.cutLeft);
      if (s && !cut && gap < l.size * 0.8 && gap > -0.35 * l.size) {
        s.text += spaced(s.text, x.text, gap, l.size) + x.text;
        s.x1 = Math.max(s.x1, x.x1);
        s.parts.push({ x, gap });
      } else segs.push({ x0: x.x0, x1: x.x1, text: x.text, parts: [{ x, gap }] });
      Object.assign(segs.at(-1), { last: x.text, lastX: x.x0, clip: x.clip, cutRight: x.cutRight });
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
    if (rows < 1 || cols < 2 || rows * cols > MAX_GRID) continue;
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
    const roots = cell.map((_, i) => root(i));
    const span = new Map(); // 結合を含むセルの範囲
    roots.forEach((x, i) => {
      const [r, c] = [Math.floor(i / cols), i % cols];
      const k = span.get(x);
      if (!k) span.set(x, { row: r, left: xs[c], right: xs[c + 1], high: ys[r], low: ys[r + 1] });
      else Object.assign(k, { left: Math.min(k.left, xs[c]), right: Math.max(k.right, xs[c + 1]), low: Math.min(k.low, ys[r + 1]) });
    });
    grids.push({ xs, ys, rows, cols, root: roots, span, glyphs: new Map(), spill: new Set() });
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
    if (t?.table)
      tables.push({
        kind: 'aligned',
        y: cur[0].y,
        end: cur.at(-1).y,
        xs: t.xs,
        ends: t.ends,
        rows: t.table,
        heights: t.heights,
        spill: t.spill,
      });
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
          p.joined = true;
        } else out.push({ x0: x.x0, x1: x.x1, text: x.text, parts: [], joined: false });
      }
      return out;
    });
    return { ...l, segs };
  });
}
/** 隣の列の上まで伸びた文字を、その列の手前で切る。列の左端は、半分以上の行でそろっている位置とする。 */
function trimWide(rows) {
  const many = rows.filter((l) => l.segs.length > 1);
  const count = new Map();
  for (const l of many) for (const x of new Set(l.segs.map((s) => Math.round(s.x0)))) count.set(x, (count.get(x) || 0) + 1);
  const near = (x) => (count.get(x - 1) || 0) + (count.get(x) || 0) + (count.get(x + 1) || 0);
  const edges = [...count.keys()].filter((x) => near(x) >= Math.max(3, many.length * 0.5)).sort((a, b) => a - b);
  return rows.map((l) => {
    if (l.segs.length < 2) return l;
    let [wide, cut] = [false, false];
    const segs = l.segs.map((s) => {
      const e = edges.find((x) => x > s.x0 + l.size);
      if (e === undefined || e >= s.x1 - l.size * 0.5) return s;
      wide ||= s.joined || s.parts.length > 1; // 1つの文字列なら、書き始めの列のもの
      cut = true;
      return { ...s, x1: e - 1 };
    });
    return cut ? { ...l, segs, wide } : l;
  });
}
function toTable(source) {
  const rows = trimWide(splitAt(source));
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
  const spill = [];
  const heights = [];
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
    else {
      table.push(row);
      heights.push(pitch);
    }
    if (l.wide) spill.push(table.length - 1);
    prev = l;
  }
  // 見出しは左寄せ、数値は右寄せで位置が重ならない列。どの行でも片方だけに値があるなら、同じ列とみなす
  for (let i = cols.length - 2; i >= 0; i -= 1)
    if (!!table[0][i] !== !!table[0][i + 1] && table.every((r) => !r[i] || !r[i + 1])) {
      for (const r of table) r.splice(i, 2, r[i] || r[i + 1]);
      cols.splice(i, 2, { x0: cols[i].x0, x1: cols[i + 1].x1 });
    }
  return cols.length > 1 ? { table, xs: cols.map((c) => c.x0), ends: cols.map((c) => c.x1), heights, spill } : null;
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
    const turned = new Map();
    const clipOf = (c) => {
      if (c && !turned.has(c)) {
        const [p, q] = [f([c.x0, c.y0]), f([c.x1, c.y1])];
        turned.set(c, { x0: Math.min(p[0], q[0]), y0: Math.min(p[1], q[1]), x1: Math.max(p[0], q[0]), y1: Math.max(p[1], q[1]) });
      }
      return c && turned.get(c);
    };
    return seen
      .filter((g) => g.turn === k)
      .map((g) => {
        const [x, y] = f([g.x, g.y]);
        return { ...g, x, y, clip: clipOf(g.clip) };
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

// ---- 文字を表のセルに入れる ----
/** 続けて描かれた文字をまとめる。 */
function strings(glyphs) {
  const out = [];
  let r = null;
  for (const g of glyphs) {
    const gap = r ? g.x - r.x1 : 0;
    if (
      r &&
      g.clip === r.clip &&
      Math.abs(g.y - r.y) < r.size * 0.3 &&
      gap > -0.4 * r.size &&
      gap < 0.5 * r.size &&
      (g.run === r.run || Math.abs(gap) < r.size * 0.12)
    ) {
      r.list.push(g);
      r.x1 = Math.max(r.x1, g.x + g.w);
      r.size = Math.max(r.size, g.size);
    } else {
      r = { list: [g], x0: g.x, x1: g.x + g.w, y: g.y, size: g.size, clip: g.clip };
      out.push(r);
    }
    r.run = g.run;
  }
  return out;
}
/** 文字を罫線のセルに分ける。列からはみ出した文字は、続けて描かれた文字の全体を、書き始めか書き終わりのそろったセルに入れる。
 * 決められないときは文字の位置で分け、その行を表の spill に残す。戻り値は、表の外の文字。 */
function intoCells(glyphs, grids) {
  if (!grids.length) return glyphs;
  const locate = (x, y) => {
    const t = grids.findLast((k) => x > k.xs[0] && x < k.xs.at(-1) && y < k.ys[0] && y > k.ys.at(-1));
    if (!t) return null;
    const at = t.root[t.ys.findLastIndex((k) => k >= y) * t.cols + t.xs.findLastIndex((k) => k <= x)];
    return { t, at, ...t.span.get(at) };
  };
  const same = (a, b) => a?.t === b?.t && a?.at === b?.at;
  const clips = new Map();
  const byClip = (c) => {
    if (!c) return null;
    if (!clips.has(c)) {
      const k = locate((c.x0 + c.x1) / 2, (c.y0 + c.y1) / 2);
      const inside = k && c.x0 > k.left - 3 && c.x1 < k.right + 3 && c.y0 > k.low - 3 && c.y1 < k.high + 3;
      clips.set(c, inside ? k : null);
    }
    return clips.get(c);
  };
  // 列ごとに、収まっている文字の書き始めと書き終わりの位置
  const lined = new Map();
  const mark = (k, side, x) => `${grids.indexOf(k.t)}:${k[side]}:${side}:${Math.round(x)}`;
  const hits = (k, side, x) => [-1, 0, 1].some((d) => lined.has(mark(k, side, Math.round(x) + d)));
  const items = strings(glyphs).map((s) => {
    const own = byClip(s.clip);
    if (own) return { s, cells: [own], own };
    const cells = s.list.map((g) => locate(g.x + g.w / 2, g.y + g.size * 0.35));
    const own1 = cells.every((k) => same(k, cells[0]));
    if (own1 && cells[0]) {
      lined.set(mark(cells[0], 'left', s.x0), true);
      lined.set(mark(cells[0], 'right', s.x1), true);
    }
    return { s, cells, own: own1 ? cells[0] : undefined };
  });
  const busy = new Set(items.filter((x) => x.own).map((x) => x.own.t.span.get(x.own.at)));
  const rest = [];
  const put = (g, k) => {
    if (!k) rest.push(g);
    else if (k.t.glyphs.has(k.at)) k.t.glyphs.get(k.at).push(g);
    else k.t.glyphs.set(k.at, [g]);
  };
  const across = ({ s, cells }) => {
    // 別の描画が、隣の列の書き始めの位置から始まっていれば、そこで分ける
    const at = cells.findIndex(
      (k, i) => i > 0 && k && !same(k, cells[i - 1]) && s.list[i].run !== s.list[i - 1].run && hits(k, 'left', s.list[i].x),
    );
    if (at > 0) {
      const part = (from, to) => {
        const list = s.list.slice(from, to);
        const x = { s: { ...s, list, x0: list[0].x, x1: Math.max(...list.map((g) => g.x + g.w)) }, cells: cells.slice(from, to) };
        if (x.cells.every((k) => same(k, x.cells[0]))) for (const g of list) put(g, x.cells[0]);
        else across(x);
      };
      part(0, at);
      part(at);
      return;
    }
    const [a, b] = [cells[0], cells.at(-1)];
    const pad = s.size * 1.3;
    const starts = [a && hits(a, 'left', s.x0), a && s.x0 - a.left < pad];
    const ends = [b && hits(b, 'right', s.x1), b && b.right - s.x1 < pad];
    const mid = locate((s.x0 + s.x1) / 2, s.y + s.size * 0.35);
    const side = [0, 1].map((i) => (!starts[i] === !ends[i] ? null : starts[i] ? a : b)).find(Boolean);
    const centred = mid && Math.abs(mid.left + mid.right - s.x0 - s.x1) < 4 ? mid : null;
    // 境目がどれも空白なら、いくつものセルを1つの文字列で描いた表のこともある
    const edges = cells.map((k, i) => i).filter((i) => i > 0 && !same(cells[i], cells[i - 1]));
    const loose = edges.every((i) => {
      const [p, q] = [s.list[i - 1], s.list[i]];
      return !p.t.trim() || !q.t.trim() || q.x - p.x - p.w > s.size * 0.15;
    });
    const next = edges.map((i) => cells[i]).filter(Boolean);
    const home = side || centred;
    const others = next.filter((k) => !same(k, home));
    const sure = home && (!loose || others.some((k) => busy.has(k.t.span.get(k.at))));
    s.list.forEach((g, i) => put(g, home || (loose ? cells[i] : (starts[1] && a) || (ends[1] && b) || mid || cells[i])));
    if (!sure) for (const k of cells) if (k) k.t.spill.add(k.row);
  };
  for (const x of items)
    if (x.own !== undefined) for (const g of x.s.list) put(g, x.own);
    else across(x);
  return rest;
}

// ---- ページをまたぐ表 ----
const sameAxis = (a, b) => a.length === b.length && a.every((x, k) => Math.abs(x - b[k]) < 3);
/** 罫線のない表から1行だけ次のページへあふれた行。前のページの最後の表の列に、2つ以上の並びが収まるときだけ表とみなす。 */
function lone(lines, tables, last) {
  const l = lines[0];
  if (last?.kind !== 'aligned' || !l || l.segs.length < 2 || tables.some((t) => t.y >= l.y)) return null;
  const at = l.segs.map((s) => last.xs.findLastIndex((x) => x <= s.x0 + 3));
  if (at.includes(-1) || new Set(at).size < at.length || l.segs.some((s, i) => s.x0 > last.ends[at[i]] + 3)) return null;
  const row = last.xs.map((_, k) => (at.includes(k) ? l.segs[at.indexOf(k)].text.trim() : ''));
  return { ...last, y: l.y, end: l.y, rows: [row], heights: last.heights.slice(0, 1), spill: [] };
}
const shapeOf = (v) => {
  const x = v.normalize('NFKC').trim().replace(/\d+/g, '#');
  return x.includes('#') && x.length <= 24 ? x : '';
};
/** 前の表の列の決まった形（番号・日付・数値）と決まった語に、次の表の先頭の行が合う数と、合わない数。 */
function fits(rows, row) {
  let [yes, no] = [0, 0];
  row.forEach((v, j) => {
    const list = rows.slice(1).map((r) => (r[j] ?? '').trim());
    const l = list.filter(Boolean);
    if (!v.trim() || l.length < 2) return;
    const count = new Map();
    for (const x of l.map(shapeOf)) count.set(x, (count.get(x) || 0) + 1);
    const [shape, n] = [...count].sort((a, b) => b[1] - a[1])[0];
    if (shape && n >= l.length * 0.8) {
      if (shapeOf(v) === shape) yes += 1;
      else no += 1;
    } else if (l.length >= 4 && new Set(l).size <= Math.min(12, l.length / 2) && l.includes(v.trim())) yes += 1;
  });
  return { yes, no };
}

/** ページごとの文字と罫線から、段落（lines）と表（tables）を作る。
 * marks は表ごとの注意。split はページの境で分けた表（'rows' は見出しがない）、spill はほかの列の文字が混ざったかもしれない行の位置。 */
export function layout(drawn, isHeader = () => false) {
  const budget = { pairs: 0 };
  let before = []; // 前のページの罫線の表の、列の位置
  const pages = drawn.map((d) => {
    const u = upright(d);
    // 1行だけの表は、前のページの表から1行だけあふれた続きのときに限る
    const all = ruled(u.rules, budget);
    const grids = all.filter((t) => t.rows > 1 || (all.every((x) => x.ys[0] <= t.ys[0]) && before.some((xs) => sameAxis(xs, t.xs))));
    before = grids.map((t) => t.xs);
    const rest = intoCells(u.glyphs, grids);
    const tables = [];
    for (const t of grids) {
      if (t.glyphs.size < 2) {
        for (const g of t.glyphs.values()) rest.push(...g); // 1つだけなら、囲みの枠
        continue;
      }
      const text = new Map([...t.glyphs].map(([at, g]) => [at, cellText(g, t.span.get(at).left, t.span.get(at).right)]));
      const rows = Array.from({ length: t.rows }, (_, r) =>
        Array.from({ length: t.cols }, (_1, c) => text.get(t.root[r * t.cols + c]) ?? ''),
      );
      const full = rows.map((_, r) => r).filter((r) => rows[r].some((x) => x.trim()));
      tables.push({
        kind: 'ruled',
        y: t.ys[0],
        end: t.ys.at(-1),
        xs: t.xs,
        rows: full.map((r) => rows[r]),
        heights: full.map((r) => t.ys[r] - t.ys[r + 1]),
        spill: [...t.spill].map((r) => full.indexOf(r)).filter((r) => r >= 0),
      });
    }
    return { ...u, lines: linesOf(rest, true), tables };
  });

  // ---- ヘッダーとフッター。同じ高さで繰り返す行と、ページ番号だけの行を除く ----
  const key = (l) => `${Math.round(l.y / 3)}:${rowText(l).replace(/\d+/g, '#')}`;
  const edge = (p, l) => l.y > p.top - (p.top - p.bottom) * 0.12 || l.y < p.bottom + (p.top - p.bottom) * 0.12;
  const count = new Map();
  for (const p of pages) for (const k of new Set(p.lines.filter((l) => edge(p, l)).map(key))) count.set(k, (count.get(k) || 0) + 1);
  const pageNo = /^(?:-\s*)?(?:page|ページ|p\.)?\s*\d+\s*(?:(?:\/|of)\s*\d+)?\s*(?:ページ|頁)?(?:\s*-)?$/i;
  let last = null; // 前のページの最後の表
  const flat = pages.map((p) => {
    const lines = p.lines.filter(
      (l) => !edge(p, l) || !(pageNo.test(rowText(l)) || (count.get(key(l)) > 1 && count.get(key(l)) >= pages.length * 0.4)),
    );
    // 上下の端にしか文字がないページでは、除くと何も残らないので残す
    const a = aligned(lines.length || p.tables.length ? lines : p.lines);
    const one = lone(a.lines, [...p.tables, ...a.tables], last);
    const tables = [...(one ? [one] : []), ...p.tables, ...a.tables].sort((x, y) => y.y - x.y);
    last = tables.at(-1);
    return { ...p, lines: one ? a.lines.slice(1) : a.lines, tables };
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

  // ---- ページをまたぐ表。前の表がページの下の端で終わり、列の位置が同じで、次の行が続きと分かるときだけ1つにする ----
  const spanOf = (p) => {
    const ys = [...p.lines.flatMap((l) => [l.y, l.y + l.size]), ...p.tables.flatMap((t) => [t.y, t.end])];
    return ys.length ? { high: Math.max(...ys), low: Math.min(...ys) } : null;
  };
  const spans = flat.map(spanOf);
  const like = (a, b) => Math.abs(a.top - a.bottom - b.top + b.bottom) < 1;
  /** 次の行がもう入らない所まで、表が続いているか。下の余白は、上の余白と同じか、内容がいちばん下まで来たページから決める */
  const fullTo = (p, end, height) => {
    const l = flat.flatMap((q, i) => (spans[i] && like(p, q) ? [{ up: q.top - spans[i].high, down: spans[i].low - q.bottom }] : []));
    const down = Math.min(...l.map((x) => x.down));
    const floor = l.filter((x) => x.down < down + height).length > 1 ? down : Math.min(down, ...l.map((x) => x.up));
    return end - p.bottom - height - floor < Math.max(height, (p.top - p.bottom) * 0.05);
  };
  const sameCols = (a, b) =>
    a.kind === b.kind &&
    (sameAxis(a.xs, b.xs) || (!!a.ends && a.xs.length === b.xs.length && a.xs.every((x, k) => x < b.ends[k] && b.xs[k] < a.ends[k])));
  const tables = [];
  let open = []; // 前のページで、下にほかの表がない表
  for (const p of flat) {
    const next = [];
    for (const t of p.tables) {
      const first = !p.tables.some((x) => x !== t && x.end >= t.y);
      const from = first ? (open.find((x) => sameCols(x, t)) ?? open.find((x) => x.kind === t.kind)) : null;
      let made = null;
      let split = '';
      if (from) {
        const again = JSON.stringify(t.rows[0]) === JSON.stringify(from.rows[0]); // 見出しの行の繰返し
        // 間に文章があれば、つながない。番号などが続いているときは、続きかもしれないと知らせる
        const near = !from.closed && !p.lines.some((l) => l.y > t.y);
        const full = near && fullTo(from.page, from.end, t.heights[again && t.rows.length > 1 ? 1 : 0]);
        const cols = sameCols(from, t);
        const fit = cols ? fits(from.rows, t.rows[0]) : { yes: 0, no: 0 };
        const more = again || (fit.yes > 0 && fit.yes >= fit.no);
        const shares = cols && t.rows[0].some((x, j) => x.trim() && x === from.rows[0][j]);
        const head = !more && (isHeader(t.rows[0]) || shares);
        if (cols && full && more) {
          const at = from.rows.length - (again ? 1 : 0);
          from.rows.push(...t.rows.slice(again ? 1 : 0));
          from.spill.push(...t.spill.map((r) => r + at).filter((r) => r >= from.rows.length - t.rows.length));
          made = from;
        } else if (more || (full && !(head && (fit.no > 0 || shares || !cols)))) split = again || head ? 'head' : 'rows';
      }
      if (!made) {
        if (t.rows.length < 2 && !split) split = 'rows'; // 1行だけの続き
        made = { rows: [...t.rows], spill: [...t.spill], split };
        tables.push(made);
      }
      Object.assign(made, { kind: t.kind, xs: t.xs, ends: t.ends, end: t.end, page: p });
      made.closed = p.lines.some((l) => l.y < t.end);
      if (!p.tables.some((x) => x !== t && x.y <= t.end)) next.push(made);
    }
    open = next;
  }
  return { lines, tables: tables.map((t) => t.rows), marks: tables.map(({ split, spill }) => ({ split, spill })) };
}
