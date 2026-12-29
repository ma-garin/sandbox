// SHA-256（FIPS 180-4）。crypto.subtle は file:// で開いた画面で使えないことがあるため、JavaScript だけで計算する。
const PRIMES = (() => {
  const out = [];
  for (let n = 2; out.length < 64; n += 1) if (out.every((p) => n % p)) out.push(n);
  return out;
})();
// 立方根・平方根の小数部の先頭32ビット
const frac = (x) => ((x - Math.floor(x)) * 4294967296) | 0;
const K = Int32Array.from(PRIMES, (p) => frac(Math.cbrt(p)));
const H0 = PRIMES.slice(0, 8).map((p) => frac(Math.sqrt(p)));
/** 分けて渡せる計算器。大きいファイルを一度にメモリへ載せずに済む。 */
export function sha256Stream() {
  const h = Int32Array.from(H0);
  const w = new Int32Array(64);
  const rest = new Uint8Array(64);
  let held = 0;
  let total = 0;
  const block = (b, at) => {
    for (let i = 0; i < 16; i += 1) w[i] = (b[at + i * 4] << 24) | (b[at + i * 4 + 1] << 16) | (b[at + i * 4 + 2] << 8) | b[at + i * 4 + 3];
    for (let i = 16; i < 64; i += 1) {
      const x = w[i - 15];
      const y = w[i - 2];
      const s0 = ((x >>> 7) | (x << 25)) ^ ((x >>> 18) | (x << 14)) ^ (x >>> 3);
      const s1 = ((y >>> 17) | (y << 15)) ^ ((y >>> 19) | (y << 13)) ^ (y >>> 10);
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) | 0;
    }
    let a = h[0];
    let b1 = h[1];
    let c = h[2];
    let d = h[3];
    let e = h[4];
    let f = h[5];
    let g = h[6];
    let i1 = h[7];
    for (let i = 0; i < 64; i += 1) {
      const s1 = ((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7));
      const t1 = (i1 + s1 + ((e & f) ^ (~e & g)) + K[i] + w[i]) | 0;
      const s0 = ((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10));
      const t2 = (s0 + ((a & b1) ^ (a & c) ^ (b1 & c))) | 0;
      i1 = g;
      g = f;
      f = e;
      e = (d + t1) | 0;
      d = c;
      c = b1;
      b1 = a;
      a = (t1 + t2) | 0;
    }
    h[0] += a;
    h[1] += b1;
    h[2] += c;
    h[3] += d;
    h[4] += e;
    h[5] += f;
    h[6] += g;
    h[7] += i1;
  };
  const update = (bytes) => {
    total += bytes.length;
    let at = 0;
    if (held) {
      at = Math.min(64 - held, bytes.length);
      rest.set(bytes.subarray(0, at), held);
      held += at;
      if (held < 64) return;
      block(rest, 0);
      held = 0;
    }
    for (; at + 64 <= bytes.length; at += 64) block(bytes, at);
    rest.set(bytes.subarray(at), 0);
    held = bytes.length - at;
  };
  const digest = () => {
    const size = total;
    const tail = new Uint8Array((held < 56 ? 64 : 128) - held);
    tail[0] = 0x80;
    const v = new DataView(tail.buffer);
    v.setUint32(tail.length - 8, Math.floor(size / 536870912));
    v.setUint32(tail.length - 4, (size * 8) % 4294967296);
    update(tail);
    return [...h].map((x) => (x >>> 0).toString(16).padStart(8, '0')).join('');
  };
  return { update, digest };
}
/** 文字列（UTF-8）かバイト列の SHA-256 を16進で返す。 */
export function sha256(data) {
  const s = sha256Stream();
  s.update(typeof data === 'string' ? new TextEncoder().encode(data) : data);
  return s.digest();
}
