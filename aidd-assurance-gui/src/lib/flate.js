// 圧縮の展開（RFC 1950・1951）。壊れたデータは読めた所までを返し、上限を超えたら呼び出し元の limit が止める。
const LEN = [3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 15, 17, 19, 23, 27, 31, 35, 43, 51, 59, 67, 83, 99, 115, 131, 163, 195, 227, 258];
const LEN_X = [0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5, 0];
const DIST = [
  1, 2, 3, 4, 5, 7, 9, 13, 17, 25, 33, 49, 65, 97, 129, 193, 257, 385, 513, 769, 1025, 1537, 2049, 3073, 4097, 6145, 8193, 12289, 16385,
  24577,
];
const ORDER = [16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15];
const tableOf = (lens) => {
  const count = new Uint16Array(16);
  for (const l of lens) count[l] += 1;
  count[0] = 0;
  const next = new Uint16Array(17);
  for (let i = 1; i <= 15; i += 1) next[i + 1] = next[i] + count[i];
  const symbols = new Uint16Array(lens.length);
  lens.forEach((l, i) => {
    if (l) {
      symbols[next[l]] = i;
      next[l] += 1;
    }
  });
  return { count, symbols };
};
const FIXED = [
  tableOf(Array.from({ length: 288 }, (_, i) => (i < 144 ? 8 : i < 256 ? 9 : i < 280 ? 7 : 8))),
  tableOf(Array.from({ length: 30 }, () => 5)),
];
/** 展開した結果。grow(バイト数) は出力の置き場を広げる前に呼ばれ、上限を超えるときは例外を投げる。 */
export function inflateSync(input, grow, zlib = true) {
  let p = zlib && (input[0] & 15) === 8 && ((input[0] << 8) | input[1]) % 31 === 0 ? 2 : 0;
  let out = new Uint8Array(Math.min(65536, input.length * 4 + 1024));
  grow(out.length);
  let n = 0;
  let hold = 0;
  let bits = 0;
  let short = false;
  const room = (k) => {
    if (n + k <= out.length) return;
    const size = Math.max(out.length * 2, n + k);
    grow(size - out.length);
    const bigger = new Uint8Array(size);
    bigger.set(out);
    out = bigger;
  };
  const take = (k) => {
    while (bits < k) {
      if (p >= input.length) {
        short = true;
        return 0;
      }
      hold |= input[p] << bits;
      p += 1;
      bits += 8;
    }
    const x = hold & ((1 << k) - 1);
    hold >>>= k;
    bits -= k;
    return x;
  };
  const symbol = ({ count, symbols }) => {
    let code = 0;
    let first = 0;
    let index = 0;
    for (let i = 1; i <= 15; i += 1) {
      code |= take(1);
      if (short) return -1;
      const c = count[i];
      if (code - c < first) return symbols[index + code - first];
      index += c;
      first = (first + c) << 1;
      code <<= 1;
    }
    return -1;
  };
  for (let end = 0; !end && !short;) {
    end = take(1);
    const type = take(2);
    if (short || type === 3) break;
    if (type === 0) {
      hold = 0;
      bits = 0;
      const size = Math.min(input[p] | (input[p + 1] << 8), input.length - p - 4);
      p += 4;
      if (!(size >= 0)) break;
      room(size);
      out.set(input.subarray(p, p + size), n);
      n += size;
      p += size;
      continue;
    }
    let [lit, dist] = FIXED;
    if (type === 2) {
      const a = take(5) + 257;
      const b = take(5) + 1;
      const c = take(4) + 4;
      const lens = new Array(19).fill(0);
      for (let i = 0; i < c; i += 1) lens[ORDER[i]] = take(3);
      const code = tableOf(lens);
      const all = [];
      while (all.length < a + b && !short) {
        const s = symbol(code);
        if (s < 0) break;
        if (s < 16) all.push(s);
        else {
          const v = s === 16 ? (all.at(-1) ?? 0) : 0;
          for (let k = s === 16 ? 3 + take(2) : s === 17 ? 3 + take(3) : 11 + take(7); k > 0; k -= 1) all.push(v);
        }
      }
      if (all.length < a + b) break;
      lit = tableOf(all.slice(0, a));
      dist = tableOf(all.slice(a, a + b));
    }
    for (;;) {
      const s = symbol(lit);
      if (s < 0 || s > 285) {
        short = true;
        break;
      }
      if (s === 256) break;
      if (s < 256) {
        room(1);
        out[n] = s;
        n += 1;
        continue;
      }
      const len = LEN[s - 257] + take(LEN_X[s - 257]);
      const d = symbol(dist);
      if (d < 0 || d > 29) {
        short = true;
        break;
      }
      const back = DIST[d] + take(d < 4 ? 0 : (d >> 1) - 1);
      if (short || back > n) {
        short = true;
        break;
      }
      room(len);
      if (back >= len) out.copyWithin(n, n - back, n - back + len);
      else if (back === 1) out.fill(out[n - 1], n, n + len);
      else for (let k = 0; k < len; k += 1) out[n + k] = out[n + k - back];
      n += len;
    }
  }
  return out.subarray(0, n);
}
