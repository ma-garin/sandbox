// 旧形式（Excel・Word 97-2003）の入れ物（複合ファイル）の読込み。何にも依存しない。
/** 旧形式・PDFを読めない理由。message はそのまま画面に出せる文にする。 */
export class LegacyError extends Error {}
const FREE = 0xfffffffa; // これ以上の番号は、終わり・空き・管理用を表す
const broken = (why) => new LegacyError(`ファイルの中身を読めない。${why}。壊れている可能性がある。`);
export const isCfb = (b) => b.length > 512 && [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1].every((x, i) => b[i] === x);
/** 中身が旧形式でないときの理由。拡張子だけを変えたファイルが多いため、何のファイルかを示す。 */
export function notCfb(bytes, ext) {
  const head = new TextDecoder('latin1').decode(bytes.subarray(0, 512)).trimStart();
  if (/^\{\\rtf/.test(head)) return new LegacyError(`中身がRTF形式で、${ext}形式ではない。${ext}x形式で保存し直す。`);
  if (/^(?:\xef\xbb\xbf|\xff\xfe)?\s*<(?:!doctype|html|\?xml|table|meta)/i.test(head))
    return new LegacyError(`中身がHTMLかXMLで、${ext}形式ではない。${ext}x形式で保存し直す。`);
  return new LegacyError(`${ext}形式のファイルとして開けない。壊れているか、別の形式のファイル。${ext}x形式で保存し直す。`);
}
/** 最上位のストリームを名前で取り出す。埋め込まれた別の文書のストリームは返さない。 */
export function openCfb(bytes) {
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const shift = v.getUint16(30, true);
  const miniShift = v.getUint16(32, true);
  if ((shift !== 9 && shift !== 12) || miniShift !== 6) throw broken('区画の大きさが規格と違う');
  const size = 2 ** shift;
  const total = Math.ceil(bytes.length / size) - 1; // 実際にある区画の数。書かれた個数は信用しない
  const at = (n) => (n + 1) * size;
  const u32 = (p) => {
    if (p + 4 > bytes.length) throw broken('途中で切れている');
    return v.getUint32(p, true);
  };
  const fatSectors = [];
  for (let i = 0; i < 109; i += 1) {
    const n = u32(76 + i * 4);
    if (n < FREE) fatSectors.push(n);
  }
  const seen = new Set();
  for (let n = u32(68); n < FREE; n = u32(at(n) + size - 4)) {
    if (seen.has(n)) throw broken('区画の一覧が循環している');
    seen.add(n);
    for (let i = 0; i < size / 4 - 1; i += 1) {
      const s = u32(at(n) + i * 4);
      if (s < FREE) fatSectors.push(s);
    }
    if (fatSectors.length > total) throw broken('区画の一覧がファイルの大きさより多い');
  }
  const fat = new Uint32Array(total).fill(0xffffffff);
  fatSectors.forEach((s, k) => {
    const from = (k * size) / 4;
    for (let i = 0; i < size / 4 && from + i < total; i += 1) if (at(s) + i * 4 + 4 <= bytes.length) fat[from + i] = u32(at(s) + i * 4);
  });
  const chain = (start, table, limit = Infinity) => {
    const out = [];
    for (let n = start; n < FREE && out.length < limit; n = table[n]) {
      if (n >= table.length) throw broken('区画の番号がファイルの外を指している');
      if (out.length >= table.length) throw broken('区画のつながりが循環している');
      out.push(n);
    }
    return out;
  };
  const read = (start, limit) => {
    const list = chain(start, fat, limit === undefined ? Infinity : Math.ceil(limit / size));
    const out = new Uint8Array(list.length * size);
    list.forEach((n, i) => out.set(bytes.subarray(at(n), at(n) + size), i * size));
    return limit === undefined ? out : out.subarray(0, limit);
  };
  const dir = read(u32(48));
  const d = new DataView(dir.buffer);
  const entry = (i) => {
    const p = i * 128;
    if (p + 128 > dir.length) throw broken('目次が途中で切れている');
    const len = Math.min(64, d.getUint16(p + 64, true));
    return {
      name: new TextDecoder('utf-16le').decode(dir.subarray(p, p + Math.max(0, len - 2))),
      type: dir[p + 66],
      left: d.getUint32(p + 68, true),
      right: d.getUint32(p + 72, true),
      child: d.getUint32(p + 76, true),
      start: d.getUint32(p + 116, true),
      size: d.getUint32(p + 120, true),
    };
  };
  const root = entry(0);
  const names = new Map();
  const visited = new Set();
  const todo = [root.child];
  while (todo.length) {
    const i = todo.pop();
    if (i >= FREE) continue;
    if (visited.has(i)) throw broken('目次が循環している');
    visited.add(i);
    const e = entry(i);
    if (e.type === 2) names.set(e.name.toLowerCase(), e);
    todo.push(e.left, e.right);
  }
  let mini;
  const stream = (name) => {
    const e = names.get(name.toLowerCase());
    if (!e) return undefined;
    if (e.size > bytes.length) throw broken(`「${name}」の大きさ（${e.size}バイト）がファイルより大きい`);
    let out;
    if (e.size >= 4096) out = read(e.start, e.size);
    else {
      mini ||= { data: read(root.start), fat: new Uint32Array(read(u32(60)).buffer) };
      const list = chain(e.start, mini.fat, Math.ceil(e.size / 64));
      const all = new Uint8Array(list.length * 64);
      list.forEach((n, i) => all.set(mini.data.subarray(n * 64, n * 64 + 64), i * 64));
      out = all.subarray(0, e.size);
    }
    if (out.length < e.size) throw broken(`「${name}」が途中で切れている`);
    return out;
  };
  return { stream, names: [...names.keys()] };
}
