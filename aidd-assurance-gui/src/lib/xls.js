// Excel 97-2003（.xls、BIFF8）の読込み。xlsx の読込みと同じ形（シートの名前と、文字の行）で返す。
import { LegacyError, isCfb, notCfb, openCfb } from './cfb.js';
const MAX_CELLS = 10_000_000;
const MAX_RECORDS = 6_000_000;
const ERRORS = { 0: '#NULL!', 7: '#DIV/0!', 15: '#VALUE!', 23: '#REF!', 29: '#NAME?', 36: '#NUM!', 42: '#N/A' };
const broken = (why) => new LegacyError(`Excelファイルの中身を読めない。${why}。壊れている可能性がある。`);
const has = (v) => v !== undefined && v !== null && String(v).trim() !== '';

/** 続きのレコード（CONTINUE）をまたいで読む。文字の途中で切れると、続きの先頭に圧縮の有無が付き直す。 */
class Parts {
  constructor(parts) {
    this.parts = parts;
    this.i = 0;
    this.p = 0;
  }
  ready() {
    while (this.i < this.parts.length && this.p >= this.parts[this.i].length) {
      this.i += 1;
      this.p = 0;
    }
    return this.i < this.parts.length;
  }
  byte() {
    if (!this.ready()) throw broken('文字列が途中で切れている');
    this.p += 1;
    return this.parts[this.i][this.p - 1];
  }
  u16() {
    return this.byte() + this.byte() * 256;
  }
  u32() {
    return this.u16() + this.u16() * 65536;
  }
  skip(n) {
    let left = n;
    while (left > 0) {
      if (!this.ready()) throw broken('文字列が途中で切れている');
      const k = Math.min(left, this.parts[this.i].length - this.p);
      this.p += k;
      left -= k;
    }
  }
  chars(count, wide16) {
    let wide = wide16;
    let left = count;
    let out = '';
    while (left > 0) {
      if (this.p >= (this.parts[this.i]?.length ?? 0)) {
        if (!this.ready()) throw broken('文字列が途中で切れている');
        wide = (this.byte() & 1) === 1;
        continue;
      }
      const b = this.parts[this.i];
      const k = Math.min(left, wide ? (b.length - this.p) >> 1 : b.length - this.p, 8192);
      if (k === 0) throw broken('文字の途中で切れている');
      const codes = [];
      for (let j = 0; j < k; j += 1) codes.push(wide ? b[this.p + j * 2] | (b[this.p + j * 2 + 1] << 8) : b[this.p + j]);
      out += String.fromCharCode(...codes);
      this.p += wide ? k * 2 : k;
      left -= k;
    }
    return out;
  }
  string(count) {
    const flags = this.byte();
    const runs = flags & 8 ? this.u16() : 0;
    const ext = flags & 4 ? this.u32() : 0;
    const s = this.chars(count, (flags & 1) === 1);
    this.skip(runs * 4 + ext); // 文字ごとの書式と、ふりがな
    return s;
  }
}
const rkOf = (view, p) => {
  const n = view.getInt32(p, true);
  if (n & 2) return n & 1 ? (n >> 2) / 100 : n >> 2;
  const v = new DataView(new ArrayBuffer(8));
  v.setUint32(0, (n & 0xfffffffc) >>> 0);
  return n & 1 ? v.getFloat64(0) / 100 : v.getFloat64(0);
};
const bare = (f) => f.replace(/"[^"]*"|\\.|_.|\*./g, '').replace(/\[[^\]]*\]/g, '');

export function parseXls(bytes) {
  if (!isCfb(bytes)) throw notCfb(bytes, '.xls');
  const file = openCfb(bytes);
  if (file.names.includes('encryptedpackage')) throw new LegacyError('パスワードで暗号化されている。パスワードを外して保存し直す。');
  const b = file.stream('Workbook');
  if (!b) {
    if (file.stream('Book')) throw new LegacyError('Excel 95以前の形式。Excelで開き、xlsx形式で保存し直す。');
    throw new LegacyError('Excelのブックが見つからない。別の種類のファイルか、壊れている。xlsx形式で保存し直す。');
  }
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  let count = 0;
  function* records(from) {
    let p = from;
    while (p + 4 <= b.length) {
      const id = v.getUint16(p, true);
      const len = v.getUint16(p + 2, true);
      if (p + 4 + len > b.length) throw broken('レコードが途中で切れている');
      count += 1;
      if (count > MAX_RECORDS) throw broken('同じ場所を何度も読む作りになっている');
      yield { id, p: p + 4, len, next: p + 4 + len };
      p += 4 + len;
    }
    throw broken('終わりの印がない');
  }
  const need = (r, n) => {
    if (r.len < n) throw broken('レコードが短い');
  };
  const body = (r) => b.subarray(r.p, r.p + r.len);
  const withRest = (r) => {
    const parts = [body(r)];
    for (let p = r.next; p + 4 <= b.length && v.getUint16(p, true) === 0x3c;) {
      const len = v.getUint16(p + 2, true);
      parts.push(b.subarray(p + 4, p + 4 + len));
      p += 4 + len;
    }
    return parts;
  };

  // ---- ブック全体 ----
  const sheets = [];
  const formats = new Map();
  const xfs = [];
  let shared = [];
  let base1904 = false;
  let first = true;
  for (const r of records(0)) {
    if (first && (r.id !== 0x809 || r.len < 4 || v.getUint16(r.p, true) !== 0x600))
      throw new LegacyError('Excel 95以前の形式か、壊れたファイル。Excelで開き、xlsx形式で保存し直す。');
    first = false;
    if (r.id === 0x0a) break;
    if (r.id === 0x2f) throw new LegacyError('パスワードで暗号化されている。パスワードを外して保存し直す。');
    if (r.id === 0x22) base1904 = r.len >= 2 && v.getUint16(r.p, true) === 1;
    if (r.id === 0x85) {
      need(r, 8);
      const t = new Parts([b.subarray(r.p + 7, r.p + r.len)]);
      const covered = (b[r.p + 4] & 3) !== 0; // 1=非表示、2=画面から戻せない非表示
      const name = t.string(b[r.p + 6]);
      sheets.push({ at: v.getUint32(r.p, true), type: b[r.p + 5], name: covered ? `${name}（非表示のシート）` : name });
    }
    if (r.id === 0x41e) {
      need(r, 5);
      const t = new Parts([b.subarray(r.p + 2, r.p + r.len)]);
      formats.set(v.getUint16(r.p, true), t.string(t.u16()));
    }
    if (r.id === 0xe0) {
      need(r, 4);
      xfs.push(v.getUint16(r.p + 2, true));
    }
    if (r.id === 0xfc) {
      need(r, 8);
      const t = new Parts(withRest(r));
      t.skip(4);
      const n = t.u32(); // 書かれた個数は偽れるので、あるだけ読む
      shared = [];
      while (shared.length < n && t.ready()) shared.push(t.string(t.u16()));
    }
  }
  const kinds = xfs.map((id) => {
    const f = bare(formats.get(id) || '');
    return {
      percent: id === 9 || id === 10 || /%/.test(f),
      date: (id >= 14 && id <= 17) || id === 22 || (id >= 27 && id <= 31) || (id >= 50 && id <= 58) || (formats.has(id) && /[yd]/i.test(f)),
    };
  });
  const num = (x, xf) => {
    const k = kinds[xf] || {};
    if (!Number.isFinite(x)) return '';
    if (k.percent) return `${Number((x * 100).toFixed(6))}%`;
    return String(k.date && base1904 ? x + 1462 : x);
  };

  // ---- シート ----
  let size = 0;
  const starts = new Set();
  return sheets
    .map(({ at, type, name }) => {
      if (type !== 0) return { name, rows: [] }; // グラフだけのシートとマクロのシートには表がない
      if (at >= b.length || starts.has(at)) throw broken(`シート「${name}」の場所が正しくない`);
      starts.add(at);
      const map = new Map();
      const merges = [];
      const hiddenRows = new Set();
      const hiddenCols = new Set();
      const put = (row, col, value) => {
        let cells = map.get(row);
        if (!cells) {
          cells = [];
          map.set(row, cells);
        }
        if (col > 255) throw broken(`シート「${name}」の${row + 1}行目に、形式の上限（256列）を超える列がある`);
        if (col >= cells.length) {
          size += col + 1 - cells.length;
          if (size > MAX_CELLS)
            throw new LegacyError(`シート「${name}」の表が大きすぎる（行×列で1,000万を超える）。必要な範囲だけに分ける。`);
          while (cells.length <= col) cells.push('');
        }
        cells[col] = value;
      };
      const fail = (code) => ERRORS[code] || '#N/A';
      let depth = 0;
      let wait = null; // 直前の数式。文字の結果は次の STRING レコードにある
      for (const r of records(at)) {
        if (r.id === 0x809) depth += 1;
        else if (depth === 0) throw broken(`シート「${name}」の先頭が正しくない`);
        if (r.id === 0x0a) {
          depth -= 1;
          if (depth === 0) break;
        }
        if (depth !== 1) continue; // シートに埋め込まれたグラフ
        if (r.id === 0x208 && r.len >= 16 && b[r.p + 12] & 0x20) hiddenRows.add(v.getUint16(r.p, true) + 1);
        if (r.id === 0x7d && r.len >= 10 && b[r.p + 8] & 1)
          for (let c = v.getUint16(r.p, true); c <= Math.min(v.getUint16(r.p + 2, true), 255); c += 1) hiddenCols.add(c);
        const cell = [0xfd, 0x204, 0xd6, 0x203, 0x27e, 0xbd, 0x201, 0xbe, 0x06, 0x205].includes(r.id);
        if (cell) need(r, 6);
        const row = cell ? v.getUint16(r.p, true) : 0;
        const col = cell ? v.getUint16(r.p + 2, true) : 0;
        const xf = cell ? v.getUint16(r.p + 4, true) : 0;
        if (r.id === 0xfd) {
          need(r, 10);
          const s = shared[v.getUint32(r.p + 6, true)];
          if (s === undefined) throw broken(`シート「${name}」の${row + 1}行目の文字列が見つからない`);
          put(row, col, s);
        } else if (r.id === 0x204 || r.id === 0xd6) {
          need(r, 9);
          put(row, col, new Parts([b.subarray(r.p + 8, r.p + r.len)]).string(v.getUint16(r.p + 6, true)));
        } else if (r.id === 0x203) {
          need(r, 14);
          put(row, col, num(v.getFloat64(r.p + 6, true), xf));
        } else if (r.id === 0x27e) {
          need(r, 10);
          put(row, col, num(rkOf(v, r.p + 6), xf));
        } else if (r.id === 0xbd) {
          for (let k = 0; 4 + k * 6 + 6 <= r.len - 2; k += 1)
            put(row, col + k, num(rkOf(v, r.p + 6 + k * 6), v.getUint16(r.p + 4 + k * 6, true)));
        } else if (r.id === 0x201) put(row, col, '');
        else if (r.id === 0xbe) for (let k = 0; 4 + k * 2 + 2 <= r.len - 2; k += 1) put(row, col + k, '');
        else if (r.id === 0x205) {
          need(r, 8);
          put(row, col, b[r.p + 7] ? fail(b[r.p + 6]) : b[r.p + 6] ? 'TRUE' : 'FALSE');
        } else if (r.id === 0x06) {
          need(r, 14);
          wait = null;
          if (v.getUint16(r.p + 12, true) !== 0xffff) put(row, col, num(v.getFloat64(r.p + 6, true), xf));
          else {
            const t = b[r.p + 6];
            put(row, col, t === 1 ? (b[r.p + 8] ? 'TRUE' : 'FALSE') : t === 2 ? fail(b[r.p + 8]) : '');
            if (t === 0) wait = [row, col];
          }
        } else if (r.id === 0x207 && wait) {
          const t = new Parts(withRest(r));
          put(...wait, t.string(t.u16()));
          wait = null;
        } else if (r.id === 0xe5) {
          need(r, 2);
          for (let p = r.p + 2; p + 8 <= r.p + r.len; p += 8) merges.push([0, 2, 4, 6].map((o) => v.getUint16(p + o, true)));
        }
      }
      // 結合したセルは左上にだけ値が入っている。結合の範囲すべてに同じ値があるものとして読む（xlsx と同じ）
      let work = 0;
      for (const [r1, r2, c1, c2] of merges) {
        const x = map.get(r1)?.[c1];
        if (!has(x)) continue;
        for (let r = r1; r <= r2; r += 1) {
          work += Math.min(c2, c1 + 200) - c1 + 1;
          if (work > MAX_CELLS) throw broken(`シート「${name}」の結合セルが多すぎる`);
          const cells = map.get(r);
          if (cells) for (let c = c1; c <= Math.min(c2, c1 + 200, 255); c += 1) if (!has(cells[c])) put(r, c, x);
        }
      }
      // 行番号と非表示の行・列も、xlsx と同じ形で返す
      const filled = [...map.entries()].filter(([, cells]) => cells.some(has)).sort((a, c) => a[0] - c[0]);
      const nos = filled.map(([n]) => n + 1);
      const rows = filled.map(([, cells]) => cells);
      return {
        name,
        rows,
        nos,
        hidden: {
          rows: nos.filter((n) => hiddenRows.has(n)),
          cols: [...hiddenCols].sort((a, c) => a - c).filter((j) => rows.some((x) => has(x[j]))),
        },
      };
    })
    .filter((s) => s.rows.length);
}
