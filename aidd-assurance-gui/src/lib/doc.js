// Word 97-2003（.doc）の読込み。docx の読込みと同じ形（段落と表）で返す。
import { LegacyError, isCfb, notCfb, openCfb } from './cfb.js';
const broken = (why) => new LegacyError(`Wordファイルの中身を読めない。${why}。壊れている可能性がある。`);
const has = (v) => v !== undefined && String(v).trim() !== '';
const MAX_CELLS = 2_000_000;
const ansi = new TextDecoder('windows-1252');
const utf16 = new TextDecoder('utf-16le');
// 書式の指定（sprm）の長さ。番号の上位3ビットで決まり、6は長さが先頭に書かれている
const SIZES = [1, 1, 2, 4, 2, 2, 0, 3];
function sprms(g) {
  const out = [];
  let p = 0;
  while (p + 2 <= g.length) {
    const op = g[p] | (g[p + 1] << 8);
    p += 2;
    let n = SIZES[op >> 13];
    if (op >> 13 === 6) {
      if (op === 0xd608) {
        n = (g[p] | (g[p + 1] << 8)) - 1;
        p += 2;
      } else {
        n = g[p];
        p += 1;
        if (op === 0xc615 && n === 255) break;
      }
    }
    if (!(n >= 0) || p + n > g.length) break;
    out.push([op, g.subarray(p, p + n)]);
    p += n;
  }
  return out;
}

export function parseDoc(bytes) {
  if (!isCfb(bytes)) throw notCfb(bytes, '.doc');
  const file = openCfb(bytes);
  if (file.names.includes('encryptedpackage')) throw new LegacyError('パスワードで暗号化されている。パスワードを外して保存し直す。');
  const w = file.stream('WordDocument');
  if (!w) throw new LegacyError('Wordの本文が見つからない。別の種類のファイルか、壊れている。docx形式で保存し直す。');
  if (w.length < 0x1aa) throw broken('見出しの情報が短い');
  const v = new DataView(w.buffer, w.byteOffset, w.byteLength);
  if (v.getUint16(0, true) !== 0xa5ec || v.getUint16(2, true) < 0xc1)
    throw new LegacyError('Word 95以前の形式か、壊れたファイル。Wordで開き、docx形式で保存し直す。');
  const flags = v.getUint16(10, true);
  if (flags & 0x100) throw new LegacyError('パスワードで暗号化されている。パスワードを外して保存し直す。');
  const tb = file.stream(flags & 0x200 ? '1Table' : '0Table');
  if (!tb) throw broken('本文の並びの情報がない');
  const part = (at) => {
    const from = v.getUint32(at, true);
    const len = v.getUint32(at + 4, true);
    if (from + len > tb.length) throw broken('本文の並びの情報が途中で切れている');
    return tb.subarray(from, from + len);
  };
  const viewOf = (x) => new DataView(x.buffer, x.byteOffset, x.byteLength);

  // ---- 本文の断片（piece table） ----
  const clx = part(0x1a2);
  const cv = viewOf(clx);
  const props = [];
  let p = 0;
  while (clx[p] === 1 && p + 3 <= clx.length) {
    const n = cv.getUint16(p + 1, true);
    props.push(clx.subarray(p + 3, p + 3 + n));
    p += 3 + n;
  }
  if (clx[p] !== 2 || p + 5 > clx.length) throw broken('本文の並びの情報がない');
  const plc = clx.subarray(p + 5, p + 5 + cv.getUint32(p + 1, true));
  const pv = viewOf(plc);
  const n = Math.floor((plc.length - 4) / 12);
  const end = v.getUint32(0x4c, true); // 本文の文字数。脚注・ヘッダーはこの後ろにある
  const pieces = [];
  let last = 0;
  for (let i = 0; i < n && last < end; i += 1) {
    const from = pv.getUint32(i * 4, true);
    const to = Math.min(end, pv.getUint32(i * 4 + 4, true));
    if (from !== last || to < from) throw broken('本文の断片の順番が正しくない');
    const raw = pv.getUint32((n + 1) * 4 + i * 8 + 2, true);
    const prm = pv.getUint16((n + 1) * 4 + i * 8 + 6, true);
    const narrow = (raw & 0x40000000) !== 0;
    const fc = narrow ? (raw & 0x3fffffff) >>> 1 : raw & 0x3fffffff;
    const step = narrow ? 1 : 2;
    if (fc + (to - from) * step > w.length) throw broken('本文の断片がファイルの外を指している');
    pieces.push({ from, to, fc, step, gone: prm & 1 && sprms(props[prm >> 1] || new Uint8Array()).some(([o, a]) => o === 0x800 && a[0]) });
    last = to;
  }
  if (last < end) throw broken('本文が書かれた文字数より短い');
  // 同じ場所を何度も指す断片で、本文を水増しさせない
  if (pieces.reduce((s, x) => s + (x.to - x.from) * x.step, 0) > w.length * 2) throw broken('本文の断片が同じ場所を何度も指している');

  // ---- 段落と文字の書式（FKP）。ファイル内の位置で引く ----
  const runs = (at, take) => {
    const x = part(at);
    const xv = viewOf(x);
    const m = Math.floor((x.length - 4) / 8);
    const out = [];
    const seen = new Set();
    for (let i = 0; i < m; i += 1) {
      const page = (xv.getUint32((m + 1) * 4 + i * 4, true) & 0x3fffff) * 512;
      if (page + 512 > w.length || seen.has(page)) continue;
      seen.add(page);
      const k = w[page + 511];
      for (let j = 0; j < k && (j + 2) * 4 <= 511; j += 1)
        out.push({ from: v.getUint32(page + j * 4, true), to: v.getUint32(page + j * 4 + 4, true), ...take(page, k, j) });
    }
    return out.sort((a, b) => a.from - b.from);
  };
  const find = (list, fc) => {
    let lo = 0;
    let hi = list.length - 1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (fc < list[mid].from) hi = mid - 1;
      else if (fc >= list[mid].to) lo = mid + 1;
      else return list[mid];
    }
    return undefined;
  };
  const chars = runs(0xfa, (page, k, j) => {
    const o = w[page + (k + 1) * 4 + j] * 2;
    return {
      gone:
        o > 0 &&
        sprms(w.subarray(page + o + 1, Math.min(page + 511, page + o + 1 + w[page + o]))).some(([c, a]) => c === 0x800 && a[0] === 1),
    };
  }).filter((x) => x.gone);
  const paras = runs(0x102, (page, k, j) => {
    const o = w[page + (k + 1) * 4 + j * 13] * 2;
    if (!o) return { style: 0, g: new Uint8Array() };
    const long = w[page + o] === 0;
    const at = page + o + (long ? 2 : 1);
    const len = long ? w[page + o + 1] * 2 : w[page + o] * 2 - 1;
    return { style: v.getUint16(at, true), g: w.subarray(at + 2, Math.min(at + len, page + 511)) };
  });
  let data;
  const formatOf = (fc) => {
    const run = find(paras, fc);
    if (!run) return { style: 0, ops: [] };
    if (!run.ops) {
      run.ops = sprms(run.g).flatMap(([op, a]) => {
        if (op !== 0x6646 && op !== 0x6645) return [[op, a]];
        // 長い書式は Data ストリームに置かれる
        data ||= file.stream('Data') || new Uint8Array();
        const at = a[0] + a[1] * 256 + a[2] * 65536 + a[3] * 16777216;
        return at + 2 <= data.length ? sprms(data.subarray(at + 2, at + 2 + data[at] + data[at + 1] * 256)) : [];
      });
    }
    return run;
  };

  // ---- 見出しの書式。docx と同じく名前で見分ける ----
  const heads = new Set();
  const st = part(0xa2);
  if (st.length > 6) {
    const sv = viewOf(st);
    const base = sv.getUint16(4, true);
    const max = sv.getUint16(2, true);
    for (let i = 0, at = 2 + sv.getUint16(0, true); i < max && at + 2 <= st.length; i += 1) {
      const len = sv.getUint16(at, true);
      const nameAt = at + 2 + base;
      if (len > base + 2 && nameAt + 2 <= st.length) {
        const name = utf16.decode(st.subarray(nameAt + 2, nameAt + 2 + sv.getUint16(nameAt, true) * 2));
        const sti = sv.getUint16(at + 2, true) & 0xfff;
        if ((sti >= 1 && sti <= 9) || /^(heading|title|subtitle|見出し|表題)/i.test(name)) heads.add(i);
      }
      at += 2 + len;
    }
  }

  // ---- 段落に分け、表のセルと行を組み立てる ----
  const lines = [];
  const tables = [];
  let table = null; // 組み立て中の表の行
  let row = [];
  let cell = [];
  let text = '';
  let field = [];
  const closeTable = () => {
    if (table?.length) tables.push(gridOf(table));
    table = null;
    row = [];
    cell = [];
  };
  let gone = 0;
  const endPara = (mark, fc) => {
    const { style, ops } = formatOf(fc);
    const value = text.trim();
    text = '';
    const flag = (code) => ops.some(([o, a]) => o === code && a[0]);
    const inTable = mark === 7 || flag(0x2416) || flag(0x2417) || ops.some(([o, a]) => o === 0x6649 && (a[0] || a[1]));
    if (!inTable) {
      closeTable();
      if (value) lines.push({ text: value, heading: heads.has(style) });
      return;
    }
    table ||= [];
    if (mark === 7 && flag(0x2417)) {
      table.push({ cells: row, ops });
      row = [];
      cell = [];
      return;
    }
    if (value) cell.push(value);
    if (mark === 7) {
      row.push(cell.join('\n'));
      cell = [];
    }
  };
  for (const x of pieces) {
    if (x.gone) continue;
    const s = (x.step === 1 ? ansi : utf16).decode(w.subarray(x.fc, x.fc + (x.to - x.from) * x.step));
    if (s.length !== x.to - x.from && x.step === 1) throw broken('本文の文字数が合わない');
    for (let i = 0; i < s.length; i += 1) {
      const c = s.charCodeAt(i);
      const fc = x.fc + i * x.step;
      if (c === 13 || c === 7 || c === 12) {
        endPara(c, fc);
        field = [];
        continue;
      }
      if (chars.length) {
        // 変更履歴で削除した文字は読まない
        while (gone < chars.length && chars[gone].to <= fc) gone += 1;
        while (gone > 0 && chars[gone - 1].to > fc) gone -= 1;
        if (gone < chars.length && fc >= chars[gone].from) continue;
      }
      if (c === 0x13) field = [...field.slice(0, 20), true];
      else if (c === 0x14) field = [...field.slice(0, -1), false];
      else if (c === 0x15) field = field.slice(0, -1);
      else if (field.includes(true))
        continue; // 差込み項目の命令。結果の文字だけを読む
      else if (c === 11) text += '\n';
      else if (c === 30) text += '-';
      else if (c >= 32 || c === 9) text += s[i];
    }
  }
  if (text) endPara(13, -1);
  closeTable();
  if (!lines.length && !tables.length) throw new LegacyError('文字の入った段落も表もない。');
  return { lines, tables };
}

/** 行ごとのセルの位置から列をそろえる。横の結合は同じ値を並べ、縦の結合は上の行の値で埋める（docx と同じ）。 */
function gridOf(rows) {
  const parsed = rows.map(({ cells, ops }) => {
    const n = cells.length;
    const def = ops.findLast(([o]) => o === 0xd608)?.[1];
    const m = def?.[0] ?? 0;
    const s16 = (p) => ((def[p] | (def[p + 1] << 8)) << 16) >> 16;
    if (!def || m < n || def.length < 1 + (m + 1) * 2) return { cells, n };
    const flags = Array.from({ length: n }, (_, i) => {
      const at = 1 + (m + 1) * 2 + i * 20;
      return at + 2 <= def.length ? def[at] | (def[at + 1] << 8) : 0;
    });
    const joined = flags.map((f) => (f & 3) === 2);
    const down = flags.map((f) => ((f >> 5) & 3) === 1);
    for (const [o, a] of ops) {
      if (o === 0x5624) for (let i = a[0] + 1; i < a[1] && i < n; i += 1) joined[i] = true;
      if (o === 0xd62b && a[0] < n) down[a[0]] = (a[1] & 3) === 1;
    }
    return { cells, n, edges: Array.from({ length: n + 1 }, (_, i) => s16(1 + i * 2)), joined, down };
  });
  // 1.4mm（80twip）以内のずれは同じ列の境目とみなす
  const marks = [];
  if (parsed.every((r) => r.edges))
    for (const x of [...new Set(parsed.flatMap((r) => r.edges))].sort((a, b) => a - b))
      if (!marks.length || x - marks.at(-1) > 80) marks.push(x);
  const col = (x) => {
    const i = marks.findLastIndex((k) => k <= x);
    return i < 0 ? 0 : i;
  };
  let size = 0;
  const out = [];
  for (const r of parsed) {
    const row = [];
    r.cells.forEach((value, i) => {
      const span = marks.length ? Math.max(1, Math.min(200, col(r.edges[i + 1]) - col(r.edges[i]))) : 1;
      if (marks.length && i === 0) for (let k = 0; k < Math.min(200, col(r.edges[0])); k += 1) row.push('');
      const left = r.joined?.[i] && !has(value) ? (row.at(-1) ?? '') : value;
      for (let k = 0; k < span; k += 1) row.push(r.down?.[i] && !has(left) ? (out.at(-1)?.[row.length] ?? '') : left);
    });
    size += row.length;
    if (size > MAX_CELLS) throw new LegacyError('表が大きすぎる（行×列で200万を超える）。必要な範囲だけに分ける。');
    out.push(row);
  }
  return out;
}
