// PDF から文字を取り出す。文字の位置から段落と表を組み立て、docx の読込みと同じ形で返す。
import { LegacyError } from './cfb.js';
import { inflateSync } from './flate.js';
import { layout } from './layout.js';
const MAX_OUT = 80 * 1024 * 1024; // 展開後の大きさの合計
const MAX_WORK = 40 * 1024 * 1024; // 描画の命令として読む量の合計
const MAX_MAPPED = 2_000_000;
const MAX_OPS = 3_000_000;
const MAX_GLYPHS = 1_000_000;
const MAX_PAGES = 3000;
const broken = (why) => new LegacyError(`PDFの中身を読めない。${why}。壊れている可能性がある。`);
const latin = new TextDecoder('latin1');
const isDict = (x) => x !== null && typeof x === 'object' && !Array.isArray(x) && !(x instanceof Uint8Array) && x.ref === undefined;
const isName = (x) => typeof x === 'string' && x[0] === '/';
const SPACE = new Uint8Array(256);
for (const c of [0, 9, 10, 12, 13, 32]) SPACE[c] = 1;
const DELIM = new Uint8Array(256);
for (const c of '()<>[]{}/%') DELIM[c.charCodeAt(0)] = 1;
const END = { op: '' };

// ---- 字句 ----
class Lexer {
  constructor(b, p = 0) {
    this.b = b;
    this.p = p;
  }
  gap() {
    const { b } = this;
    for (;;) {
      while (SPACE[b[this.p]] && this.p < b.length) this.p += 1;
      if (b[this.p] !== 37) return;
      while (this.p < b.length && b[this.p] !== 10 && b[this.p] !== 13) this.p += 1;
    }
  }
  /** 値を1つ読む。演算子は { op }、名前は '/名前'、文字列はバイト列、参照は { ref } で返す。 */
  next(refs = false, depth = 0) {
    if (depth > 60) throw broken('入れ子が深すぎる');
    this.gap();
    const { b } = this;
    if (this.p >= b.length) return END;
    const c = b[this.p];
    if (c === 47) return this.name();
    if (c === 40) return this.text();
    if (c === 91) {
      this.p += 1;
      const out = [];
      for (;;) {
        const x = this.next(refs, depth + 1);
        if (x === END || x?.op === ']') return out;
        if (x?.op === undefined) out.push(x);
      }
    }
    if (c === 60) {
      if (b[this.p + 1] !== 60) return this.hex();
      this.p += 2;
      const out = Object.create(null);
      for (;;) {
        const k = this.next(refs, depth + 1);
        if (k === END || k?.op === '>>') return out;
        if (!isName(k)) continue;
        const v = this.next(refs, depth + 1);
        if (v === END || v?.op === '>>') return out;
        out[k.slice(1)] = v;
      }
    }
    if (c === 62 && b[this.p + 1] === 62) {
      this.p += 2;
      return { op: '>>' };
    }
    if (DELIM[c]) {
      this.p += 1;
      return { op: String.fromCharCode(c) };
    }
    const from = this.p;
    while (this.p < b.length && !SPACE[b[this.p]] && !DELIM[b[this.p]]) this.p += 1;
    if ((c >= 48 && c <= 57) || c === 45 || c === 43 || c === 46) {
      const n = this.number(from, this.p);
      if (refs && Number.isInteger(n) && n >= 0) {
        const back = this.p;
        this.gap();
        let q = this.p;
        while (b[q] >= 48 && b[q] <= 57) q += 1;
        if (q > this.p && SPACE[b[q]]) {
          while (SPACE[b[q]] && q < b.length) q += 1;
          if (b[q] === 82 && (q + 1 >= b.length || SPACE[b[q + 1]] || DELIM[b[q + 1]])) {
            this.p = q + 1;
            return { ref: n };
          }
        }
        this.p = back;
      }
      return n;
    }
    const op = latin.decode(b.subarray(from, Math.min(this.p, from + 40)));
    return op === 'true' ? true : op === 'false' ? false : op === 'null' ? null : { op };
  }
  number(from, to) {
    const { b } = this;
    let sign = 1;
    let n = 0;
    let scale = 0;
    for (let i = from; i < to; i += 1) {
      const c = b[i];
      if (c === 45 && i === from) sign = -1;
      else if (c === 46) scale ||= 1;
      else if (c >= 48 && c <= 57) {
        n = n * 10 + c - 48;
        if (scale) scale *= 10;
      } else if (c === 45) break;
    }
    return (sign * n) / (scale || 1);
  }
  name() {
    const { b } = this;
    const from = this.p;
    this.p += 1;
    while (this.p < b.length && !SPACE[b[this.p]] && !DELIM[b[this.p]]) this.p += 1;
    const s = latin.decode(b.subarray(from, this.p));
    return s.includes('#') ? s.replace(/#([0-9a-f]{2})/gi, (_, h) => String.fromCharCode(parseInt(h, 16))) : s;
  }
  hex() {
    const { b } = this;
    const out = [];
    let half = -1;
    this.p += 1;
    while (this.p < b.length && b[this.p] !== 62) {
      const c = b[this.p] | 32;
      const d = b[this.p] >= 48 && b[this.p] <= 57 ? b[this.p] - 48 : c >= 97 && c <= 102 ? c - 87 : -1;
      this.p += 1;
      if (d < 0) continue;
      if (half < 0) half = d;
      else {
        out.push(half * 16 + d);
        half = -1;
      }
    }
    this.p += 1;
    if (half >= 0) out.push(half * 16);
    return Uint8Array.from(out);
  }
  text() {
    const { b } = this;
    const out = [];
    let depth = 1;
    this.p += 1;
    while (this.p < b.length) {
      if (out.length > 1_000_000) throw broken('文字列が閉じていない');
      let c = b[this.p];
      this.p += 1;
      if (c === 40) depth += 1;
      else if (c === 41) {
        depth -= 1;
        if (!depth) break;
      } else if (c === 92) {
        c = b[this.p];
        this.p += 1;
        const e = 'nrtbf'.indexOf(String.fromCharCode(c));
        if (e >= 0) c = [10, 13, 9, 8, 12][e];
        else if (c >= 48 && c <= 55) {
          c -= 48;
          for (let i = 0; i < 2 && b[this.p] >= 48 && b[this.p] <= 55; i += 1, this.p += 1) c = c * 8 + b[this.p] - 48;
          c &= 255;
        } else if (c === 13 || c === 10) {
          if (c === 13 && b[this.p] === 10) this.p += 1;
          continue;
        }
      }
      out.push(c);
    }
    return Uint8Array.from(out);
  }
}
const indexOf = (b, word, from, to = b.length) => {
  const w = [...word].map((c) => c.charCodeAt(0));
  for (let i = from; i <= to - w.length; i += 1) {
    i = b.indexOf(w[0], i);
    if (i < 0 || i > to - w.length) return -1;
    let k = 1;
    while (k < w.length && b[i + k] === w[k]) k += 1;
    if (k === w.length) return i;
  }
  return -1;
};

// ---- 文書 ----
class Doc {
  constructor(bytes) {
    this.b = bytes;
    this.used = 0;
    this.read = 0;
    this.maps = new Map();
    this.mapped = 0;
    this.where = new Map();
    this.cache = new Map();
    this.packs = new Map();
    this.trailer = Object.create(null);
    const at = this.b.length > 1024 ? this.b.length - 1024 : 0;
    const tail = latin.decode(this.b.subarray(at));
    const start = [...tail.matchAll(/startxref\s+(\d+)/g)].at(-1)?.[1];
    try {
      if (start !== undefined) this.xref(Number(start));
    } catch (e) {
      if (/上限|大きすぎる/.test(e.message)) throw e;
      this.where.clear();
    }
    if (!isDict(this.catalog()?.Pages)) this.rebuild();
  }
  catalog() {
    try {
      const c = this.get(this.trailer.Root);
      return isDict(c) ? { ...c, Pages: this.get(c.Pages) } : undefined;
    } catch (e) {
      if (/上限|大きすぎる/.test(e.message)) throw e;
      return undefined;
    }
  }
  grow(n) {
    this.used += n;
    if (this.used > MAX_OUT * 1.5) throw new LegacyError('PDFの展開後の大きさが上限（80MB）を超える。必要なページだけに分ける。');
  }
  /** 読み直した量を数える。重なり合うオブジェクトで、同じ場所を何度も読ませない。 */
  spend(n) {
    this.read += n;
    if (this.read > this.b.length * 3 + 1024 * 1024)
      throw new LegacyError('PDFの中を読む量が上限（ファイルの3倍）を超える。作りが壊れている可能性がある。');
  }
  /** 文字の対応表と幅の表の大きさの合計を数える。 */
  hold(n) {
    this.mapped += n;
    if (this.mapped > MAX_MAPPED) throw new LegacyError('PDFの文字の対応表が上限（200万字）を超える。必要なページだけに分ける。');
  }
  cmap(o) {
    if (!this.maps.has(o))
      this.maps.set(
        o,
        parseCMap(this.data(o), (n) => this.hold(n)),
      );
    return this.maps.get(o);
  }
  xref(start) {
    const seen = new Set();
    const todo = [start];
    while (todo.length) {
      const at = todo.shift();
      if (seen.has(at)) continue; // 循環する参照はここで止まる
      if (seen.size > 2000) throw broken('更新の履歴が多すぎる');
      seen.add(at);
      const x = new Lexer(this.b, at);
      const head = x.next();
      let dict;
      if (head?.op === 'xref') {
        for (;;) {
          const from = x.next();
          if (from?.op === 'trailer') break;
          const n = x.next();
          if (typeof from !== 'number' || typeof n !== 'number') throw broken('相互参照表が正しくない');
          for (let i = 0; i < n; i += 1) {
            const off = x.next();
            x.next();
            const kind = x.next();
            if (kind === END) throw broken('相互参照表が途中で切れている');
            if (kind?.op === 'n' && !this.where.has(from + i)) this.where.set(from + i, { at: off });
            else if (kind?.op === 'f' && !this.where.has(from + i)) this.where.set(from + i, {});
          }
        }
        dict = x.next(true);
        if (typeof dict.XRefStm === 'number') todo.unshift(dict.XRefStm);
      } else {
        const o = this.object(at);
        dict = o?.dict;
        if (dict?.Type !== '/XRef') throw broken('相互参照が見つからない');
        const d = this.data(o);
        const [a, b1, c] = dict.W;
        const w = a + b1 + c;
        if (!(w > 0 && w < 32)) throw broken('相互参照の幅が正しくない');
        const num = (p, n) => {
          let r = 0;
          for (let i = 0; i < n; i += 1) r = r * 256 + d[p + i];
          return r;
        };
        const index = dict.Index || [0, dict.Size];
        for (let k = 0, p = 0; k + 1 < index.length; k += 2)
          for (let i = 0; i < index[k + 1] && p + w <= d.length; i += 1, p += w) {
            const id = index[k] + i;
            if (this.where.has(id)) continue;
            const t = a ? num(p, a) : 1;
            const f = num(p + a, b1);
            this.where.set(id, t === 1 ? { at: f } : t === 2 ? { pack: f, id } : {});
          }
      }
      this.trailer = { ...dict, ...this.trailer };
      if (typeof dict.Prev === 'number') todo.push(dict.Prev);
    }
  }
  /** 相互参照が壊れているとき、ファイル全体からオブジェクトを探す。 */
  rebuild() {
    this.where.clear();
    this.cache.clear();
    this.packs.clear();
    const { b } = this;
    const trailer = Object.create(null);
    const packs = [];
    for (let i = indexOf(b, 'obj', 0); i >= 0; i = indexOf(b, 'obj', i + 3)) {
      if (b[i - 1] === 100) continue; // endobj
      let p = i - 1;
      const back = (test) => {
        const to = p;
        while (p >= 0 && test(b[p])) p -= 1;
        return to > p;
      };
      const digit = (c) => c >= 48 && c <= 57;
      const blank = (c) => SPACE[c] === 1;
      back(blank);
      if (!back(digit) || !back(blank)) continue;
      const to = p + 1;
      if (!back(digit) || to - p > 11) continue;
      const id = Number(latin.decode(b.subarray(p + 1, to)));
      this.where.set(id, { at: p + 1 });
      let o;
      try {
        o = this.object(p + 1);
      } catch (e) {
        if (/上限/.test(e.message)) throw e;
        continue; // 画像などの中に、たまたま同じ並びがあった
      }
      const d = o?.dict || o;
      if (!isDict(d)) continue;
      if (d.Type === '/Catalog') trailer.Root = { ref: id };
      if (d.Type === '/ObjStm') packs.push(id);
      if (d.Type === '/XRef' && d.Encrypt) trailer.Encrypt = d.Encrypt;
      if (o.dict && o.to > i) i = o.to;
    }
    for (let i = indexOf(b, 'trailer', 0); i >= 0; i = indexOf(b, 'trailer', i + 7)) {
      const d = new Lexer(b, i + 7).next(true);
      if (isDict(d)) for (const k of ['Root', 'Encrypt']) if (d[k]) trailer[k] = d[k];
    }
    if (!trailer.Encrypt)
      for (const id of packs) {
        const pack = this.pack(id);
        for (const k of pack.keys()) {
          if (!this.where.has(k)) this.where.set(k, { pack: id, id: k });
          if (this.get({ ref: k })?.Type === '/Catalog') trailer.Root ||= { ref: k };
        }
      }
    this.trailer = trailer;
  }
  object(at) {
    const x = new Lexer(this.b, at);
    if (typeof x.next() !== 'number' || typeof x.next() !== 'number' || x.next()?.op !== 'obj') return undefined;
    let v;
    try {
      v = x.next(true);
    } finally {
      this.spend(x.p - at);
    }
    if (!isDict(v)) return v;
    const back = x.p;
    if (x.next()?.op !== 'stream') {
      x.p = back;
      return v;
    }
    let from = x.p;
    if (this.b[from] === 13) from += 1;
    if (this.b[from] === 10) from += 1;
    return { dict: v, from, to: this.streamEnd(v, from) };
  }
  streamEnd(dict, from) {
    let n = dict.Length;
    if (n?.ref !== undefined) {
      // 長さが自分自身を指すと循環するため、数値のオブジェクトだけを直接読む
      const at = this.where.get(n.ref)?.at;
      const x = at === undefined ? undefined : new Lexer(this.b, at);
      n = x && x.next() === n.ref && x.next() !== END && x.next()?.op === 'obj' ? x.next() : undefined;
    }
    if (typeof n === 'number' && n >= 0 && from + n <= this.b.length) {
      const x = new Lexer(this.b, from + n);
      x.gap();
      if (indexOf(this.b, 'endstream', x.p, x.p + 9) === x.p) return from + n;
    }
    const end = indexOf(this.b, 'endstream', from);
    this.spend((end < 0 ? this.b.length : end) - from);
    return end < 0 ? this.b.length : end;
  }
  get(x) {
    let v = x;
    for (let i = 0; v?.ref !== undefined; i += 1) {
      if (i > 20) return null; // 参照が参照を指し続けている
      const { ref } = v;
      if (!this.cache.has(ref)) {
        const w = this.where.get(ref);
        this.cache.set(ref, null);
        this.cache.set(
          ref,
          w?.at !== undefined ? (this.at(ref, w.at) ?? null) : w?.pack !== undefined ? (this.pack(w.pack).get(ref) ?? null) : null,
        );
      }
      v = this.cache.get(ref);
    }
    return v;
  }
  at(ref, at) {
    const x = new Lexer(this.b, at);
    if (x.next() !== ref) throw broken('相互参照の位置が合わない');
    return this.object(at);
  }
  pack(id) {
    if (!this.packs.has(id)) {
      const out = new Map();
      this.packs.set(id, out);
      const w = this.where.get(id);
      const o = w?.at !== undefined ? this.object(w.at) : undefined;
      if (o?.dict) {
        const d = this.data(o);
        const x = new Lexer(d);
        const list = [];
        for (let i = 0; i < Math.min(Number(o.dict.N) || 0, d.length); i += 1) {
          const [k, at] = [x.next(), x.next()];
          if (typeof k !== 'number' || typeof at !== 'number') break;
          list.push([k, at]);
        }
        const first = Number(this.get(o.dict.First)) || 0;
        const seen = new Set();
        for (const [k, at] of list) {
          if (seen.has(at)) continue; // 同じ場所を何度も読ませない
          seen.add(at);
          out.set(k, new Lexer(d, first + at).next(true));
        }
      }
    }
    return this.packs.get(id);
  }
  /** ストリームの中身。画像の圧縮など、読まない形式は空で返す。 */
  data(o) {
    const list = (x) => (x === undefined || x === null ? [] : Array.isArray(x) ? x : [x]);
    const filters = list(this.get(o.dict.Filter ?? o.dict.F)).map((f) => this.get(f));
    const parms = list(this.get(o.dict.DecodeParms ?? o.dict.DP)).map((f) => this.get(f));
    let d = this.b.subarray(o.from, o.to);
    if (filters.length > 8) throw broken('圧縮の重ね方が多すぎる');
    for (const [i, f] of filters.entries()) {
      const grow = (n) => this.grow(n);
      if (f === '/FlateDecode' || f === '/Fl') d = predict(inflateSync(d, grow), parms[i], grow);
      else if (f === '/LZWDecode' || f === '/LZW') d = predict(lzw(d, grow, this.get(parms[i]?.EarlyChange) ?? 1), parms[i], grow);
      else if (f === '/ASCIIHexDecode' || f === '/AHx') d = hexOf(d);
      else if (f === '/ASCII85Decode' || f === '/A85') d = a85(d, grow);
      else if (f === '/RunLengthDecode' || f === '/RL') d = runs(d, grow);
      else return new Uint8Array();
    }
    return d;
  }
}
const hexOf = (d) => {
  const x = new Uint8Array(d.length + 1);
  x[0] = 60;
  x.set(d, 1);
  return new Lexer(x).hex();
};
function predict(d, parms, grow) {
  const kind = parms?.Predictor ?? 1;
  if (!(kind > 1)) return d;
  const bpp = Math.max(1, ((parms.Colors ?? 1) * (parms.BitsPerComponent ?? 8)) >> 3);
  const width = Math.ceil(((parms.Columns ?? 1) * (parms.Colors ?? 1) * (parms.BitsPerComponent ?? 8)) / 8);
  if (!(width > 0 && width < 1e7)) throw broken('圧縮の幅の指定が正しくない');
  if (kind === 2) return d.map((x, i, a) => (i % width >= bpp ? ((a[i] = x + a[i - bpp]), a[i]) : x));
  const rows = Math.ceil(d.length / (width + 1));
  grow(rows * width);
  const out = new Uint8Array(rows * width);
  for (let r = 0; r < rows; r += 1) {
    const t = d[r * (width + 1)];
    for (let i = 0; i < width; i += 1) {
      const x = d[r * (width + 1) + 1 + i] ?? 0;
      const a = i >= bpp ? out[r * width + i - bpp] : 0;
      const b = r ? out[(r - 1) * width + i] : 0;
      const c = r && i >= bpp ? out[(r - 1) * width + i - bpp] : 0;
      let add = 0;
      if (t === 1) add = a;
      else if (t === 2) add = b;
      else if (t === 3) add = (a + b) >> 1;
      else if (t === 4) {
        const [pa, pb, pc] = [Math.abs(b - c), Math.abs(a - c), Math.abs(a + b - 2 * c)];
        add = pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
      }
      out[r * width + i] = x + add;
    }
  }
  return out;
}
function lzw(d, grow, early) {
  const chunks = [];
  let size = 0;
  let table = [];
  const reset = () => {
    table = Array.from({ length: 258 }, (_, i) => Uint8Array.of(i));
  };
  reset();
  let last = null;
  let hold = 0;
  let bits = 0;
  let width = 9;
  for (const x of d) {
    hold = ((hold << 8) | x) & 0xffffff;
    bits += 8;
    if (bits < width) continue;
    bits -= width;
    const code = (hold >> bits) & ((1 << width) - 1);
    if (code === 257) break;
    if (code === 256) {
      reset();
      width = 9;
      last = null;
      continue;
    }
    const s = table[code] ?? (last && code === table.length ? Uint8Array.of(...last, last[0]) : null);
    if (!s) break;
    if (last && table.length < 4096) table.push(Uint8Array.of(...last, s[0]));
    grow(s.length);
    chunks.push(s);
    size += s.length;
    last = s;
    width = table.length + early >= 2048 ? 12 : table.length + early >= 1024 ? 11 : table.length + early >= 512 ? 10 : 9;
  }
  const out = new Uint8Array(size);
  let p = 0;
  for (const c of chunks) {
    out.set(c, p);
    p += c.length;
  }
  return out;
}
function a85(d, grow) {
  grow(d.length);
  const out = [];
  let n = 0;
  let k = 0;
  const put = (count) => {
    for (let i = 0; i < count; i += 1) out.push(Math.floor(n / 256 ** (3 - i)) % 256);
    n = 0;
    k = 0;
  };
  for (const c of d) {
    if (c === 126) break;
    if (c === 122 && k === 0) out.push(0, 0, 0, 0);
    else if (c >= 33 && c <= 117) {
      n = n * 85 + c - 33;
      k += 1;
      if (k === 5) put(4);
    }
  }
  if (k > 1) {
    const have = k;
    for (; k < 5; k += 1) n = n * 85 + 84;
    put(have - 1);
  }
  return Uint8Array.from(out);
}
function runs(d, grow) {
  const out = [];
  for (let p = 0; p < d.length && d[p] !== 128;) {
    const n = d[p];
    if (n < 128) {
      for (const x of d.subarray(p + 1, p + 2 + n)) out.push(x);
      p += n + 2;
    } else {
      grow(257 - n);
      for (let i = 0; i < 257 - n; i += 1) out.push(d[p + 1]);
      p += 2;
    }
  }
  return Uint8Array.from(out);
}

// ---- 文字の対応 ----
const numOf = (b) => b.reduce((n, x) => n * 256 + x, 0);
const wide = new TextDecoder('utf-16be');
/** 文字の対応表（CMap）。ToUnicode と、フォントに埋め込まれた文字コードの両方に使う。 */
function parseCMap(d, hold) {
  const x = new Lexer(d);
  const map = new Map();
  const spaces = [];
  let stack = [];
  for (let t = x.next(); t !== END; t = x.next()) {
    if (t?.op === undefined) {
      stack.push(t);
      continue;
    }
    if (t.op === 'endcodespacerange')
      for (let i = 0; i + 1 < stack.length; i += 2)
        if (stack[i] instanceof Uint8Array && spaces.length < 100)
          spaces.push({ n: stack[i].length, lo: numOf(stack[i]), hi: numOf(stack[i + 1]) });
    if (t.op === 'endbfchar')
      for (let i = 0; i + 1 < stack.length; i += 2)
        if (stack[i] instanceof Uint8Array && stack[i + 1] instanceof Uint8Array) map.set(numOf(stack[i]), wide.decode(stack[i + 1]));
    if (t.op === 'endbfrange')
      for (let i = 0; i + 2 < stack.length; i += 3) {
        const [a, b, c] = stack.slice(i, i + 3);
        if (!(a instanceof Uint8Array && b instanceof Uint8Array)) continue;
        const from = numOf(a);
        const n = Math.min(65536, numOf(b) - from + 1);
        hold(Math.max(0, n));
        for (let k = 0; k < n; k += 1) {
          if (Array.isArray(c)) {
            if (k >= c.length) break;
            if (c[k] instanceof Uint8Array) map.set(from + k, wide.decode(c[k]));
          } else if (c?.length >= 2) {
            const u = c.slice();
            const low = u[u.length - 2] * 256 + u[u.length - 1] + k;
            u[u.length - 2] = low >> 8;
            u[u.length - 1] = low;
            map.set(from + k, wide.decode(u));
          } else if (c?.length === 1) map.set(from + k, String.fromCharCode(c[0] + k));
        }
      }
    stack = [];
  }
  return { map, spaces };
}
const ACCENT = {
  acute: '\u0301',
  grave: '\u0300',
  circumflex: '\u0302',
  dieresis: '\u0308',
  tilde: '\u0303',
  ring: '\u030a',
  cedilla: '\u0327',
  caron: '\u030c',
  macron: '\u0304',
};
const NAMES = Object.fromEntries(
  (
    'space: exclam:! quotedbl:" numbersign:# dollar:$ percent:% ampersand:& quotesingle:\' parenleft:( parenright:) asterisk:* plus:+ comma:, hyphen:- period:. slash:/ ' +
    'zero:0 one:1 two:2 three:3 four:4 five:5 six:6 seven:7 eight:8 nine:9 semicolon:; less:< equal:= greater:> question:? at:@ bracketleft:[ backslash:\\ bracketright:] ' +
    'asciicircum:^ underscore:_ grave:` braceleft:{ bar:| braceright:} asciitilde:~ quoteleft:‘ quoteright:’ quotedblleft:“ quotedblright:” quotesinglbase:‚ quotedblbase:„ ' +
    'bullet:• endash:– emdash:— ellipsis:… fi:fi fl:fl ff:ff ffi:ffi ffl:ffl dagger:† daggerdbl:‡ trademark:™ copyright:© registered:® degree:° section:§ paragraph:¶ ' +
    'yen:¥ cent:¢ sterling:£ Euro:€ currency:¤ multiply:× divide:÷ plusminus:± minus:− periodcentered:· middot:· mu:µ germandbls:ß ae:æ AE:Æ oe:œ OE:Œ oslash:ø Oslash:Ø ' +
    'dotlessi:ı lslash:ł Lslash:Ł eth:ð Eth:Ð thorn:þ Thorn:Þ guillemotleft:« guillemotright:» guilsinglleft:‹ guilsinglright:› exclamdown:¡ questiondown:¿ ordfeminine:ª ' +
    'ordmasculine:º onehalf:½ onequarter:¼ threequarters:¾ brokenbar:¦ logicalnot:¬ perthousand:‰ florin:ƒ fraction:⁄ nbspace:\u00a0 sfthyphen:- checkmark:✓ lessequal:≤ ' +
    'greaterequal:≥ notequal:≠ arrowright:→ arrowleft:←'
  )
    .split(' ')
    .map((x) => {
      const i = x.indexOf(':');
      return [x.slice(0, i), x.slice(i + 1) || ' '];
    }),
);
NAMES.colon = ':';
const fromName = (name) => {
  const s = name.slice(1);
  if (NAMES[s]) return NAMES[s];
  if (/^[A-Za-z]$/.test(s)) return s;
  const u = s.match(/^(?:uni([0-9A-F]{4})|u([0-9A-F]{4,6}))(?:\.|$)/);
  if (u) return parseInt(u[1] || u[2], 16) <= 0x10ffff ? String.fromCodePoint(parseInt(u[1] || u[2], 16)) : undefined;
  const a = s.match(/^([A-Za-z])(\w+)$/);
  if (a && ACCENT[a[2]]) return (a[1] + ACCENT[a[2]]).normalize('NFC');
  return s.includes('.') && s.indexOf('.') > 0 ? fromName(`/${s.slice(0, s.indexOf('.'))}`) : undefined;
};
const decoder = (label) => {
  try {
    return new TextDecoder(label, { fatal: true });
  } catch {
    return undefined;
  }
};
// 日本語の既定の文字コード。コードそのものが文字を表すので、対応表がなくても読める
const JAPANESE = [
  [/^\/(?:90ms|90pv|90msp|83pv|Ext|Add)?-?RKSJ-/, 'shift_jis'],
  [/^\/Uni(?:JIS|JISX0213|JISX02132004|GB|CNS|KS)\w*-(?:UTF16|UCS2)-/, 'utf-16be'],
  [/^\/EUC-[HV]$/, 'euc-jp'],
  [/^\/(?:GBK|GBKp|GB)-?\w*EUC-/, 'gbk'],
  [/^\/KSC(?:ms|pc)?-?(?:UHC|EUC)/, 'euc-kr'],
];
function makeFont(doc, dict) {
  const get = (x) => doc.get(x);
  const f = get(dict) || {};
  const uni = get(f.ToUnicode);
  const to = uni?.dict ? doc.cmap(uni) : undefined;
  const clean = (s) => {
    if (!s || /^[\u0000\ufffd]+$/.test(s)) return undefined;
    return s.replace(/[\u0000-\u0008\u000b-\u001f\ufffd]/g, '').replace(/[\u2e80-\u2fdf\ufb00-\ufb06]/g, (c) => c.normalize('NFKC'));
  };
  const bold = /bold|heavy|black/i.test(String(get(f.BaseFont) || ''));
  const list = (x) => (Array.isArray(get(x)) ? get(x) : []);
  if (f.Subtype === '/Type0') {
    const d = get(list(f.DescendantFonts)[0]) || {};
    const enc = get(f.Encoding);
    const name = isName(enc) ? enc : String(get(enc?.dict?.CMapName) || '/Identity-H');
    const own = enc?.dict ? doc.cmap(enc) : undefined;
    const label = JAPANESE.find(([re]) => re.test(name))?.[1];
    const dec = label && decoder(label);
    const widths = new Map();
    const w = list(d.W);
    for (let i = 0; i < w.length && widths.size < 200000;) {
      const a = get(w[i]);
      const b = get(w[i + 1]);
      doc.hold(Array.isArray(b) ? b.length : Math.max(0, Math.min(65536, b - a) || 0));
      if (Array.isArray(b)) {
        b.forEach((x, k) => widths.set(a + k, get(x)));
        i += 2;
      } else {
        for (let k = a; k <= Math.min(b, a + 65535) && widths.size < 200000; k += 1) widths.set(k, get(w[i + 2]));
        i += 3;
      }
    }
    const spaces = own?.spaces.length ? own.spaces : undefined;
    const identity = /Identity|UTF16|UCS2/.test(name) || !label;
    const step = (b, p) => {
      if (spaces) {
        for (let n = 1, c = 0; n <= 4 && p + n <= b.length; n += 1) {
          c = c * 256 + b[p + n - 1];
          if (spaces.some((s) => s.n === n && c >= s.lo && c <= s.hi)) return n;
        }
        return spaces[0].n;
      }
      if (identity) return /UTF16/.test(name) && b[p] >= 0xd8 && b[p] < 0xdc ? 4 : 2;
      if (label === 'shift_jis') return (b[p] >= 0x81 && b[p] <= 0x9f) || b[p] >= 0xe0 ? 2 : 1;
      return b[p] >= 0x80 ? 2 : 1;
    };
    const text = (code, raw) => {
      const s = to && clean(to.map.get(code));
      if (s) return s;
      try {
        return dec ? clean(dec.decode(raw)) : undefined;
      } catch {
        return undefined;
      }
    };
    const dw = get(d.DW) ?? 1000;
    // 番号が文字の番号（CID）と同じときだけ、幅の表をそのまま引ける
    const width = (code, s) =>
      (dec ? (/^[\u0000-\u00ff\uff61-\uff9f]*$/.test(s || '') ? Math.min(dw, 500) : dw) : (widths.get(code) ?? dw)) / 1000;
    return { step, text, width, bold, vertical: /-V$/.test(name) || get(enc?.dict?.WMode) === 1, scale: 1 };
  }
  const enc = get(f.Encoding);
  const baseName = isName(enc) ? enc : get(enc?.BaseEncoding);
  const base = new TextDecoder(baseName === '/MacRomanEncoding' ? 'macintosh' : 'windows-1252');
  const symbolic = /Symbol|Dingbats/.test(String(get(f.BaseFont) || ''));
  const table = Array.from({ length: 256 }, (_, i) => (i < 32 || symbolic ? undefined : base.decode(Uint8Array.of(i))));
  let code = 0;
  for (const x of list(enc?.Differences)) {
    const v = get(x);
    if (typeof v === 'number') code = v;
    else if (isName(v)) {
      if (code >= 0 && code < 256) table[code] = fromName(v);
      code += 1;
    }
  }
  const first = get(f.FirstChar) ?? 0;
  const widths = list(f.Widths).map((x) => get(x));
  const missing = get(get(f.FontDescriptor)?.MissingWidth) || (widths.length ? 0 : 500);
  const unit = f.Subtype === '/Type3' ? Math.abs(get(list(f.FontMatrix)[0]) ?? 0.001) : 0.001;
  const chars = table.map((x, c) => (to && clean(to.map.get(c))) || (f.Subtype === '/Type3' && !enc ? undefined : clean(x)));
  return {
    step: () => 1,
    text: (c) => chars[c],
    width: (c) => (typeof widths[c - first] === 'number' ? widths[c - first] : missing) * unit,
    bold,
    vertical: false,
  };
}

// ---- ページの描画命令 ----
const mul = (a, b) => [
  a[0] * b[0] + a[1] * b[2],
  a[0] * b[1] + a[1] * b[3],
  a[2] * b[0] + a[3] * b[2],
  a[2] * b[1] + a[3] * b[3],
  a[4] * b[0] + a[5] * b[2] + b[4],
  a[4] * b[1] + a[5] * b[3] + b[5],
];
const nums = (list, n) => list.length >= n && list.slice(-n).every((x) => typeof x === 'number');
function drawPage(doc, page, ctx) {
  const glyphs = [];
  const rules = [];
  let run = 0;
  const run1 = (data, resources, start, depth, clip) => {
    ctx.work += data.length;
    if (ctx.work > MAX_WORK) throw new LegacyError('PDFの描画の量が上限（40MB）を超える。必要なページだけに分ける。');
    const res = doc.get(resources) || {};
    const fontsOf = doc.get(res.Font) || {};
    const forms = doc.get(res.XObject) || {};
    const x = new Lexer(data);
    let args = [];
    let s = { m: start, font: null, size: 0, tc: 0, tw: 0, th: 1, tl: 0, rise: 0, clip };
    const stack = [];
    let tm = [1, 0, 0, 1, 0, 0];
    let line = tm;
    let path = [];
    let pen = [0, 0];
    let from = [0, 0];
    let reach = null; // いまの図形の広がり。切り抜き（W）の範囲に使う
    const spread = (list) => {
      const l = reach ? [...list, [reach.x0, reach.y0], [reach.x1, reach.y1]] : list;
      const [xs, ys] = [l.map((v) => v[0]), l.map((v) => v[1])];
      reach = { x0: Math.min(...xs), y0: Math.min(...ys), x1: Math.max(...xs), y1: Math.max(...ys) };
    };
    const pt = (a, b) => [a * s.m[0] + b * s.m[2] + s.m[4], a * s.m[1] + b * s.m[3] + s.m[5]];
    const edge = (a, b) => path.push({ a, b });
    const paint = (stroke, fill) => {
      if (rules.length < 20000)
        for (const o of path) {
          if (o.box) {
            const [p, q] = o.box;
            const w = Math.abs(p[0] - q[0]);
            const h = Math.abs(p[1] - q[1]);
            if (fill && Math.min(w, h) < 3 && Math.max(w, h) > 3) {
              const c = [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2];
              rules.push(w > h ? { a: [p[0], c[1]], b: [q[0], c[1]] } : { a: [c[0], p[1]], b: [c[0], q[1]] });
            } else if (stroke)
              rules.push({ a: p, b: [q[0], p[1]] }, { a: [p[0], q[1]], b: q }, { a: p, b: [p[0], q[1]] }, { a: [q[0], p[1]], b: q });
          } else if (stroke) rules.push(o);
        }
      if (fill && !stroke && path.length >= 3 && path.every((o) => !o.box) && rules.length < 20000) {
        // 細長い塗りつぶしで描いた罫線
        const xs = path.flatMap((o) => [o.a[0], o.b[0]]);
        const ys = path.flatMap((o) => [o.a[1], o.b[1]]);
        const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
        if (path.length <= 6 && Math.min(x1 - x0, y1 - y0) < 3 && Math.max(x1 - x0, y1 - y0) > 3)
          rules.push(
            x1 - x0 > y1 - y0 ? { a: [x0, (y0 + y1) / 2], b: [x1, (y0 + y1) / 2] } : { a: [(x0 + x1) / 2, y0], b: [(x0 + x1) / 2, y1] },
          );
      }
      path = [];
      reach = null;
    };
    const show = (b) => {
      const { font } = s;
      if (!font || !(b instanceof Uint8Array)) return;
      const base = mul(tm, s.m);
      const m = mul([s.size * s.th, 0, 0, s.size, 0, s.rise], base);
      const [dx, dy] = font.vertical ? [base[2], base[3]] : [base[0], base[1]];
      // 向きは4方向に丸める
      const turn = Math.abs(m[0]) >= Math.abs(m[1]) ? (m[0] >= 0 ? 0 : 2) : m[1] > 0 ? 1 : 3;
      const across = Math.hypot(m[0], m[1]);
      const size = Math.hypot(m[2], m[3]) || across;
      const seen = size > 0.5 && Number.isFinite(size + m[4] + m[5]);
      let far = 0;
      for (let p = 0; p < b.length;) {
        const n = font.step(b, p);
        const raw = b.subarray(p, p + n);
        const code = n === 1 ? raw[0] : numOf(raw);
        p += n;
        const t = font.text(code, raw);
        const w = font.width(code, t);
        ctx.glyphs += 1;
        if (ctx.glyphs > MAX_GLYPHS) throw new LegacyError('PDFの文字が多すぎる（100万字を超える）。必要なページだけに分ける。');
        if (t === undefined) ctx.unknown += 1;
        if (seen)
          glyphs.push({
            x: m[4] + far * dx,
            y: m[5] + far * dy,
            w: across * w,
            size,
            t: t ?? '\ufffd',
            bold: font.bold,
            turn,
            run,
            clip: s.clip,
          });
        far += ((font.vertical ? s.size : w * s.size) + s.tc + (n === 1 && code === 32 ? s.tw : 0)) * (font.vertical ? -1 : s.th);
      }
      tm = mul(font.vertical ? [1, 0, 0, 1, 0, far] : [1, 0, 0, 1, far, 0], tm);
    };
    const move = (a, b) => {
      line = mul([1, 0, 0, 1, a, b], line);
      tm = line;
      run += 1;
    };
    for (let t = x.next(); t !== END; t = x.next()) {
      if (t?.op === undefined) {
        if (args.length < 64) args.push(t);
        continue;
      }
      const a = args;
      args = [];
      ctx.ops += 1;
      if (ctx.ops > MAX_OPS) throw new LegacyError('PDFの描画の命令が上限（300万）を超える。必要なページだけに分ける。');
      const { op } = t;
      if (op === 'q') {
        if (stack.length < 1000) stack.push(s);
      } else if (op === 'Q') s = stack.pop() || s;
      else if (op === 'cm') {
        if (nums(a, 6)) s = { ...s, m: mul(a.slice(-6), s.m) };
      } else if (op === 'BT') {
        tm = [1, 0, 0, 1, 0, 0];
        line = tm;
        run += 1;
      } else if (op === 'Tf') {
        if (nums(a, 1) && isName(a.at(-2))) {
          const ref = fontsOf[a.at(-2).slice(1)];
          const key = ref?.ref ?? ref;
          if (ref && !ctx.fonts.has(key)) ctx.fonts.set(key, makeFont(doc, ref));
          s = { ...s, font: ref ? ctx.fonts.get(key) : null, size: a.at(-1) };
        }
      } else if (op === 'Td') {
        if (nums(a, 2)) move(...a.slice(-2));
      } else if (op === 'TD') {
        if (nums(a, 2)) {
          s = { ...s, tl: -a.at(-1) };
          move(...a.slice(-2));
        }
      } else if (op === 'Tm') {
        if (nums(a, 6)) {
          line = a.slice(-6);
          tm = line;
          run += 1;
        }
      } else if (op === 'T*') move(0, -s.tl);
      else if (op === 'Tj') show(a.at(-1));
      else if (op === "'") {
        move(0, -s.tl);
        show(a.at(-1));
      } else if (op === '"') {
        if (typeof a[0] === 'number' && typeof a[1] === 'number') s = { ...s, tw: a[0], tc: a[1] };
        move(0, -s.tl);
        show(a.at(-1));
      } else if (op === 'TJ') {
        for (const y of Array.isArray(a.at(-1)) ? a.at(-1) : []) {
          if (typeof y === 'number') {
            const d = (-y / 1000) * s.size;
            tm = mul(s.font?.vertical ? [1, 0, 0, 1, 0, d] : [1, 0, 0, 1, d * s.th, 0], tm);
          } else show(y);
        }
      } else if (/^T[cwzLs]$/.test(op)) {
        const v = a.at(-1);
        if (typeof v === 'number') s = { ...s, [{ c: 'tc', w: 'tw', z: 'th', L: 'tl', s: 'rise' }[op[1]]]: op === 'Tz' ? v / 100 : v };
      } else if (op === 'Do') {
        const o = isName(a.at(-1)) ? doc.get(forms[a.at(-1).slice(1)]) : undefined;
        if (o?.dict?.Subtype === '/Image') ctx.images += 1;
        else if (o?.dict?.Subtype === '/Form' && depth < 12) {
          ctx.work += 1000; // 部品を1回呼ぶ手間。部品が部品を何重にも呼ぶファイルを早く断る（呼出し約4万回まで）
          if (!ctx.forms.has(o)) ctx.forms.set(o, doc.data(o));
          const m = doc.get(o.dict.Matrix);
          run1(ctx.forms.get(o), o.dict.Resources ?? resources, Array.isArray(m) && nums(m, 6) ? mul(m, s.m) : s.m, depth + 1, s.clip);
        }
      } else if (op === 'BI') {
        ctx.images += 1;
        while (x.next()?.op !== 'ID' && x.p < data.length);
        let e = x.p;
        do e = indexOf(data, 'EI', e + 1);
        while (e >= 0 && !(SPACE[data[e - 1]] && (e + 2 >= data.length || SPACE[data[e + 2]])));
        x.p = e < 0 ? data.length : e + 2;
      } else if (op === 'm' && nums(a, 2)) {
        pen = pt(...a.slice(-2));
        from = pen;
        spread([pen]);
      } else if (op === 'l' && nums(a, 2)) {
        const to = pt(...a.slice(-2));
        edge(pen, to);
        pen = to;
        spread([to]);
      } else if (/^[cvy]$/.test(op) && nums(a, 2)) {
        pen = pt(...a.slice(-2));
        if (nums(a, 4)) spread([pen, pt(...a.slice(-4, -2)), ...(op === 'c' && nums(a, 6) ? [pt(...a.slice(-6, -4))] : [])]);
      } else if (op === 'h') {
        edge(pen, from);
        pen = from;
      } else if (op === 're' && nums(a, 4)) {
        const [p, q, w, h] = a.slice(-4);
        path.push({ box: [pt(p, q), pt(p + w, q + h)] });
        spread([pt(p, q), pt(p + w, q + h), pt(p + w, q), pt(p, q + h)]);
      } else if (op === 'S' || op === 's') paint(true, false);
      else if (/^[fF]\*?$/.test(op)) paint(false, true);
      else if (/^[bB]\*?$/.test(op)) paint(true, true);
      else if (op === 'W' || op === 'W*') {
        const [c, r] = [s.clip, reach];
        if (r)
          s = {
            ...s,
            clip: c ? { x0: Math.max(c.x0, r.x0), y0: Math.max(c.y0, r.y0), x1: Math.min(c.x1, r.x1), y1: Math.min(c.y1, r.y1) } : r,
          };
      } else if (op === 'n') {
        path = [];
        reach = null;
      }
    }
  };
  const c = doc.get(page.Contents);
  const parts = (Array.isArray(c) ? c.slice(0, 5000).map((y) => doc.get(y)) : [c])
    .filter((o) => o?.dict)
    .map((o) => {
      if (!ctx.forms.has(o)) ctx.forms.set(o, doc.data(o));
      return ctx.forms.get(o);
    });
  const total = parts.reduce((n, d) => n + d.length + 1, 0);
  if (ctx.work + total > MAX_WORK) throw new LegacyError('PDFの描画の量が上限（40MB）を超える。必要なページだけに分ける。');
  const all = new Uint8Array(total);
  let p = 0;
  for (const d of parts) {
    all.set(d, p);
    p += d.length;
    all[p] = 32;
    p += 1;
  }
  run1(all, page.Resources, [1, 0, 0, 1, 0, 0], 0);
  return { glyphs, rules };
}

/** isHeader は、行が表の見出しと読めるかを返す関数。ページをまたぐ表をつなぐかどうかに使う。 */
export function parsePdf(bytes, isHeader) {
  const head = latin.decode(bytes.subarray(0, 1024));
  if (!head.includes('%PDF-')) throw new LegacyError('PDFとして開けない。壊れているか、別の形式のファイル。');
  // 先頭に余分なデータがあると、書かれた位置が全部ずれる
  const doc = new Doc(bytes.subarray(head.indexOf('%PDF-')));
  if (doc.trailer.Encrypt) throw new LegacyError('PDFが暗号化されている。暗号化（パスワードと権限の制限）を外して保存し直す。');
  const top = doc.catalog()?.Pages;
  if (!isDict(top)) throw broken('ページの一覧が見つからない');
  const pages = [];
  const seen = new Set();
  const todo = [{ node: top, from: {} }];
  while (todo.length) {
    const { node, from } = todo.pop();
    if (!isDict(node)) continue;
    const own = { ...from };
    for (const k of ['Resources', 'MediaBox', 'CropBox', 'Rotate']) if (node[k] !== undefined) own[k] = node[k];
    const kids = doc.get(node.Kids);
    if (Array.isArray(kids)) {
      if (seen.has(node)) throw broken('ページの一覧が循環している');
      seen.add(node);
      for (let i = kids.length - 1; i >= 0; i -= 1) todo.push({ node: doc.get(kids[i]), from: own });
    } else pages.push({ ...own, Contents: node.Contents });
    if (pages.length > MAX_PAGES) throw new LegacyError(`PDFのページが多すぎる（${MAX_PAGES}ページを超える）。必要なページだけに分ける。`);
  }
  if (!pages.length) throw broken('ページがない');
  const ctx = { work: 0, ops: 0, glyphs: 0, unknown: 0, images: 0, fonts: new Map(), forms: new Map() };
  const drawn = pages.map((page) => {
    const box = doc.get(page.CropBox ?? page.MediaBox);
    const b = Array.isArray(box) ? box.map((n) => doc.get(n)) : [];
    const [x0, y0, x1, y1] = b.length === 4 && b.every((n) => typeof n === 'number') ? b : [0, 0, 612, 792];
    return {
      ...drawPage(doc, page, ctx),
      box: [Math.min(x0, x1), Math.min(y0, y1), Math.max(x0, x1), Math.max(y0, y1)],
      rotate: ((((Number(doc.get(page.Rotate)) || 0) / 90) % 4) + 4) % 4,
    };
  });
  const visible = drawn.some((d) => d.glyphs.some((g) => g.t.trim() && g.t !== '\ufffd'));
  if (!visible && ctx.unknown)
    throw new LegacyError(
      'PDFの文字を読み取れない。文字の対応表（ToUnicode）が入っていない。元のファイルか、文字を選んで写せるPDFを使う。',
    );
  if (!visible)
    throw new LegacyError(
      ctx.images
        ? 'PDFに文字がない。画像だけのPDF（スキャンなど）は読めない。文字の入ったPDFか、元のファイルを使う。'
        : 'PDFに文字がない。文字の入ったPDFか、元のファイルを使う。',
    );
  if (ctx.unknown > ctx.glyphs * 0.3)
    throw new LegacyError(
      `PDFの文字の${Math.round((ctx.unknown / ctx.glyphs) * 100)}%を読み取れない。文字の対応表（ToUnicode）が足りない。元のファイルを使う。`,
    );
  return layout(drawn, isHeader);
}
