// ファイルの読込みと書出し。外部ライブラリを使わず、ブラウザと Node.js の両方で動く。
import { notName } from './engine.js';
import { productTables } from './lib/products.js';
import { PRESETS, readPresets } from './lib/presets.js';
import { LegacyError } from './lib/cfb.js';
import { parseDoc } from './lib/doc.js';
import { parsePdf } from './lib/pdf.js';
import { parseXls } from './lib/xls.js';
const has = (v) => v !== undefined && v !== null && String(v).trim() !== '';
const unesc = (s) =>
  s
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d)))
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&');
const xesc = (s) =>
  String(s ?? '')
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
export class ImportError extends Error {}
const MAX_BYTES = 20 * 1024 * 1024;
const MAX_UNZIPPED = 80 * 1024 * 1024;
const MAX_COLS = 16384;
const MAX_CELLS = 10_000_000;

// ---- 文字コード ----
export function decodeText(bytes) {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes).replace(/^\uFEFF/, '');
  } catch {
    /* UTF-8 ではない */
  }
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder('utf-16le').decode(bytes).replace(/^\uFEFF/, '');
  try {
    return new TextDecoder('shift_jis', { fatal: true }).decode(bytes);
  } catch {
    throw new ImportError('文字コードを判別できない。UTF-8かShift_JISで保存し直す。');
  }
}

// ---- ZIP ----
// 小さく分けて渡し、上限を超えた時点で展開を止める。一度に渡すと、止める前に大量に展開される
async function inflate(raw, count) {
  let i = 0;
  const src = new ReadableStream({
    pull(c) {
      if (i >= raw.length) {
        c.close();
        return;
      }
      c.enqueue(raw.slice(i, i + 16384));
      i += 16384;
    },
  });
  const reader = src.pipeThrough(new DecompressionStream('deflate-raw')).getReader();
  const dec = new TextDecoder();
  let text = '';
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return text + dec.decode();
    try {
      count(value.length);
    } catch (x) {
      reader.cancel().catch(() => {});
      throw x;
    }
    text += dec.decode(value, { stream: true });
  }
}
export async function unzip(bytes) {
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let e = bytes.length - 22;
  while (e >= 0 && v.getUint32(e, true) !== 0x06054b50) e -= 1;
  if (e < 0) throw new ImportError('Excel・Wordファイルとして開けない。ファイルが壊れているか、パスワードが付いている。');
  const out = new Map();
  const n = v.getUint16(e + 10, true);
  let p = v.getUint32(e + 16, true);
  let total = 0;
  // 書かれている大きさは偽れるので、実際に展開した量を数える
  const count = (size) => {
    total += size;
    if (total > MAX_UNZIPPED) throw new ImportError('展開後の大きさが80MBを超える。必要なシートだけに分ける。');
  };
  try {
    for (let i = 0; i < n; i += 1) {
      const method = v.getUint16(p + 10, true);
      const cs = v.getUint32(p + 20, true);
      const nl = v.getUint16(p + 28, true);
      const xl = v.getUint16(p + 30, true);
      const cl = v.getUint16(p + 32, true);
      const off = v.getUint32(p + 42, true);
      const name = new TextDecoder().decode(bytes.subarray(p + 46, p + 46 + nl));
      p += 46 + nl + xl + cl;
      if (!/\.(xml|rels)$/.test(name)) continue;
      const st = off + 30 + v.getUint16(off + 26, true) + v.getUint16(off + 28, true);
      const raw = bytes.subarray(st, st + cs);
      if (method === 0) {
        count(raw.length);
        out.set(name, new TextDecoder().decode(raw));
      } else out.set(name, await inflate(raw, count));
    }
  } catch (x) {
    if (x instanceof ImportError) throw x;
    throw new ImportError('ファイルの中身を展開できない。壊れている可能性がある。');
  }
  return out;
}
const CRC = (() => {
  const t = new Uint32Array(256);
  for (let i = 0; i < 256; i += 1) {
    let c = i;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[i] = c >>> 0;
  }
  return t;
})();
const crc32 = (b) => {
  let c = 0xffffffff;
  for (const x of b) c = CRC[(c ^ x) & 255] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
};
export function zip(files) {
  const enc = new TextEncoder();
  const parts = [];
  const dir = [];
  let off = 0;
  for (const [name, text] of files) {
    const n = enc.encode(name);
    const d = enc.encode(text);
    const crc = crc32(d);
    const head = (sig, extra) => {
      const b = new Uint8Array(extra);
      const w = new DataView(b.buffer);
      w.setUint32(0, sig, true);
      return [b, w];
    };
    const [l, lw] = head(0x04034b50, 30);
    lw.setUint16(4, 20, true);
    lw.setUint16(6, 0x800, true);
    lw.setUint16(12, 0x21, true);
    lw.setUint32(14, crc, true);
    lw.setUint32(18, d.length, true);
    lw.setUint32(22, d.length, true);
    lw.setUint16(26, n.length, true);
    const [c, cw] = head(0x02014b50, 46);
    cw.setUint16(4, 20, true);
    cw.setUint16(6, 20, true);
    cw.setUint16(8, 0x800, true);
    cw.setUint16(14, 0x21, true);
    cw.setUint32(16, crc, true);
    cw.setUint32(20, d.length, true);
    cw.setUint32(24, d.length, true);
    cw.setUint16(28, n.length, true);
    cw.setUint32(42, off, true);
    parts.push(l, n, d);
    dir.push(c, n);
    off += 30 + n.length + d.length;
  }
  const size = dir.reduce((s, x) => s + x.length, 0);
  const e = new Uint8Array(22);
  const w = new DataView(e.buffer);
  w.setUint32(0, 0x06054b50, true);
  w.setUint16(8, files.length, true);
  w.setUint16(10, files.length, true);
  w.setUint32(12, size, true);
  w.setUint32(16, off, true);
  const all = [...parts, ...dir, e];
  const out = new Uint8Array(all.reduce((s, x) => s + x.length, 0));
  let q = 0;
  for (const x of all) {
    out.set(x, q);
    q += x.length;
  }
  return out;
}

// ---- XMLの読取り ----
// 閉じタグのない要素が大量に並んでも個数に比例する時間で終わるよう、閉じる位置を前から順に探し、なければ二度と探さない
// 開始から閉じまでの範囲。閉じる文字列は開始の文字列から決める
function* spans(xml, start, closeOf) {
  const re = new RegExp(start, 'g');
  const none = new Set();
  for (let m = re.exec(xml); m; m = re.exec(xml)) {
    const close = closeOf(m[0]);
    if (none.has(close)) continue;
    const to = xml.indexOf(close, re.lastIndex);
    if (to < 0) {
      none.add(close);
      continue;
    }
    re.lastIndex = to + close.length;
    yield { from: m.index, to: re.lastIndex, text: xml.slice(m.index, re.lastIndex) };
  }
}
const cut = (xml, start, closeOf, put = () => '') => {
  const out = [];
  let p = 0;
  for (const x of spans(xml, start, closeOf)) {
    out.push(xml.slice(p, x.from), put(x.text));
    p = x.to;
  }
  return out.join('') + xml.slice(p);
};
// 開始タグだけを並べる
function* tags(xml, start) {
  const re = new RegExp(start, 'g');
  for (let m = re.exec(xml); m; m = re.exec(xml)) {
    const gt = xml.indexOf('>', re.lastIndex);
    if (gt < 0) return;
    re.lastIndex = gt + 1;
    yield xml.slice(m.index, gt + 1);
  }
}
const attrOf = (xml, start, re) => {
  for (const t of tags(xml, start)) {
    const m = t.match(re);
    if (m) return m[1];
  }
  return undefined;
};
// 要素の属性と中身。start の括弧に一致した名前（empty）は、空要素のときだけ読む
function* elements(xml, start, close) {
  const re = new RegExp(start, 'g');
  let gt = -1;
  let open = true;
  for (let m = re.exec(xml); m; m = re.exec(xml)) {
    const from = re.lastIndex;
    if (gt < from) gt = xml.indexOf('>', from);
    if (gt < 0) return;
    if (xml[gt - 1] === '/') {
      re.lastIndex = gt + 1;
      yield { attr: xml.slice(from, gt - 1), body: undefined, empty: m[1] };
      continue;
    }
    if (m[1] || !open) continue;
    const to = xml.indexOf(close, gt + 1);
    if (to < 0) {
      open = false;
      continue;
    }
    re.lastIndex = to + close.length;
    yield { attr: xml.slice(from, gt), body: xml.slice(gt + 1, to), empty: undefined };
  }
}

// ---- 表の読込み ----
export function parseCsv(text) {
  const first = text.split('\n', 1)[0];
  const sep = [',', '\t', ';'].reduce((a, b) => (first.split(b).length > first.split(a).length ? b : a));
  const rows = [];
  let row = [];
  let cell = '';
  let q = false;
  for (let i = 0; i < text.length; i += 1) {
    const c = text[i];
    if (q) {
      if (c === '"' && text[i + 1] === '"') {
        cell += '"';
        i += 1;
      } else if (c === '"') q = false;
      else cell += c;
    } else if (c === '"' && cell === '') q = true;
    else if (c === sep) {
      row.push(cell);
      cell = '';
    } else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i += 1;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
    } else cell += c;
  }
  if (q) throw new ImportError('CSVの引用符が閉じていない。');
  if (cell !== '' || row.length) {
    row.push(cell);
    rows.push(row);
  }
  return rows.filter((r) => r.some(has));
}
const plain = (xml) => xml.replace(/<(\/?)[A-Za-z0-9]+:(?=[A-Za-z])/g, '<$1');
const texts = (xml) =>
  [
    ...elements(
      cut(xml, /<rPh\b/, () => '</rPh>'),
      /<t\b/,
      '</t>',
    ),
  ]
    .map((x) => unesc(x.body || ''))
    .join('');
const colNo = (ref) => [...ref.replace(/\d/g, '')].reduce((n, c) => n * 26 + c.charCodeAt(0) - 64, 0) - 1;
export async function parseXlsx(bytes) {
  const z = await unzip(bytes);
  const wb = z.get('xl/workbook.xml');
  if (!wb) throw new ImportError('Excelのブック情報が見つからない。xlsx形式で保存し直す。');
  const shared = [...elements(plain(z.get('xl/sharedStrings.xml') || ''), /<si\b/, '</si>')].map((x) => texts(x.body || ''));
  // 表示形式が百分率のセルは、画面に見える値（0.3 → 30%）で読む
  const st = plain(z.get('xl/styles.xml') || '');
  const custom = new Map(
    [...tags(st, /<numFmt\b/)].map((t) => [t.match(/\bnumFmtId="(\d+)"/)?.[1], unesc(t.match(/\bformatCode="([^"]*)"/)?.[1] || '')]),
  );
  const percent = [...tags(spans(st, /<cellXfs\b/, () => '</cellXfs>').next().value?.text || '', /<xf\b/)].map((t) => {
    const id = t.match(/\bnumFmtId="(\d+)"/)?.[1];
    return id === '9' || id === '10' || /%/.test((custom.get(id) || '').replace(/"[^"]*"/g, ''));
  });
  const rels = Object.fromEntries(
    [...tags(plain(z.get('xl/_rels/workbook.xml.rels') || ''), /<Relationship\b/)].map((t) => [
      t.match(/\bId="([^"]+)"/)?.[1],
      t.match(/\bTarget="([^"]+)"/)?.[1],
    ]),
  );
  return [...tags(wb, /<(?:\w+:)?sheet\b/)]
    .map((t) => {
      const name = unesc(t.match(/\bname="([^"]*)"/)?.[1] || '');
      const target = rels[t.match(/\br:id="([^"]+)"/)?.[1] || t.match(/\b\w+:id="([^"]+)"/)?.[1]] || '';
      const xml = plain(z.get(target.startsWith('/') ? target.slice(1) : `xl/${target}`) || '');
      const rows = [];
      const at = new Map();
      const hiddenRows = [];
      let no = 0;
      let size = 0;
      for (const r of elements(xml, /<row\b/, '</row>')) {
        const row = [];
        let next = 0;
        no = Number(r.attr.match(/\br="(\d+)"/)?.[1]) || no + 1;
        at.set(no, rows.length);
        if (/\bhidden="(?:1|true)"/.test(r.attr)) hiddenRows.push(no);
        for (const c of elements(r.body || '', /<c\b/, '</c>')) {
          const ref = c.attr.match(/\br="([A-Z]+)\d+"/)?.[1];
          const i = ref ? colNo(ref) : next;
          next = i + 1;
          const type = c.attr.match(/\bt="(\w+)"/)?.[1];
          const val = elements(c.body || '', /<v\b/, '</v>').next().value?.body;
          if (i >= MAX_COLS)
            throw new ImportError(
              `シート「${name}」の${no}行目に、Excelの上限（16,384列）を超える列のセルがある。ファイルが壊れている可能性がある。`,
            );
          row[i] =
            type === 's'
              ? (shared[Number(val)] ?? '')
              : type === 'inlineStr'
                ? texts(c.body || '')
                : type === 'b'
                  ? val === '1'
                    ? 'TRUE'
                    : 'FALSE'
                  : has(val) && percent[Number(c.attr.match(/\bs="(\d+)"/)?.[1])] && Number.isFinite(Number(val)) && type !== 'str'
                    ? `${Number((Number(val) * 100).toFixed(6))}%`
                    : unesc(val || '');
        }
        size += row.length;
        if (size > MAX_CELLS)
          throw new ImportError(`シート「${name}」の表が大きすぎる（行×列で1,000万を超える）。必要な範囲だけに分ける。`);
        rows.push(Array.from(row, (x) => x ?? ''));
      }
      // 結合したセルは左上にだけ値が入っている。結合の範囲すべてに同じ値があるものとして読む
      for (const t of tags(xml, /<mergeCell\b/)) {
        const [, a, b, c, d] = t.match(/\bref="([A-Z]+)(\d+):([A-Z]+)(\d+)"/) || [];
        if (!a) continue;
        const v = rows[at.get(Number(b))]?.[colNo(a)];
        if (!has(v)) continue;
        for (const [n, i] of at)
          if (n >= Number(b) && n <= Number(d))
            for (let j = colNo(a); j <= Math.min(colNo(c), colNo(a) + 200); j += 1) {
              while (rows[i].length <= j) rows[i].push('');
              if (!has(rows[i][j])) rows[i][j] = v;
            }
      }
      const nos = [...at.keys()].filter((n) => rows[at.get(n)].some(has));
      const hiddenCols = [...tags(xml, /<col\b/)]
        .filter((c) => /\bhidden="(?:1|true)"/.test(c))
        .flatMap((c) => {
          const [a, b] = [Number(c.match(/\bmin="(\d+)"/)?.[1]), Number(c.match(/\bmax="(\d+)"/)?.[1])];
          return Array.from({ length: Math.max(0, Math.min(b, MAX_COLS) - a + 1) }, (_, i) => a - 1 + i);
        });
      return {
        name: /\bstate="(?:hidden|veryHidden)"/.test(t) ? `${name}（非表示のシート）` : name,
        rows: nos.map((n) => rows[at.get(n)]),
        nos,
        hidden: { rows: hiddenRows.filter((n) => nos.includes(n)), cols: hiddenCols.filter((j) => rows.some((x) => has(x[j]))) },
      };
    })
    .filter((s) => s.rows.length);
}
export async function parseDocx(bytes) {
  const z = await unzip(bytes);
  const xml = z.get('word/document.xml');
  if (!xml) throw new ImportError('Wordの本文が見つからない。docx形式で保存し直す。');
  const para = (x) =>
    [...elements(x, /<w:(?:t|(tab|br|cr))\b/, '</w:t>')]
      .map((m) => (m.empty ? (m.empty === 'tab' ? '\t' : '\n') : unesc(m.body || '')))
      .join('')
      .trim();
  const tables = [];
  const body = cut(
    xml,
    /<w:tbl>/,
    () => '</w:tbl>',
    (t) => {
      const rows = [];
      for (const { text: r } of spans(t, /<w:tr\b/, () => '</w:tr>')) {
        // 横の結合は同じ値を並べて列の位置をそろえ、縦の結合は上の行の値で埋める
        const row = [];
        for (const { text: c } of spans(r, /<w:tc\b/, () => '</w:tc>')) {
          const v = [...spans(c, /<w:p\b/, () => '</w:p>')]
            .map((q) => para(q.text))
            .filter(Boolean)
            .join('\n');
          const span = Math.min(200, Number(attrOf(c, /<w:gridSpan\b/, /\bw:val="(\d+)"/)) || 1);
          const down = tags(c, /<w:vMerge\b/).next().value;
          for (let j = 0; j < span; j += 1) row.push(down && !/restart/.test(down) && !has(v) ? (rows.at(-1)?.[row.length] ?? '') : v);
        }
        rows.push(row);
      }
      tables.push(rows);
      return '';
    },
  );
  // 見出しの段落は要求の候補にしない。書式のIDは言語で変わるため、名前で見分ける
  const heads = new Set();
  let id = '';
  for (const t of tags(z.get('word/styles.xml') || '', /<w:(?:style|name)\b/)) {
    if (!id) {
      if (t.startsWith('<w:style')) id = t.match(/\bw:styleId="([^"]+)"/)?.[1] || '';
      continue;
    }
    const name = t.startsWith('<w:name') && t.match(/\bw:val="([^"]+)"/)?.[1];
    if (name) {
      if (/^(heading|title|subtitle|見出し|表題)/i.test(name)) heads.add(id);
      id = '';
    }
  }
  return {
    lines: [...spans(body, /<w:p\b/, () => '</w:p>')]
      .map(({ text: q }) => ({ text: para(q), heading: heads.has(attrOf(q, /<w:pStyle\b/, /\bw:val="([^"]+)"/)) }))
      .filter((l) => l.text),
    tables,
  };
}
export function parseMarkdown(text) {
  const lines = [];
  const tables = [];
  let t = null;
  let code = false;
  for (const l of text.split(/\r?\n/)) {
    if (/^\s*(```|~~~)/.test(l)) {
      code = !code;
      continue;
    }
    if (code) continue;
    if (/^\s*\|.*\|\s*$/.test(l)) {
      const c = l
        .trim()
        .slice(1, -1)
        .split(/(?<!\\)\|/)
        .map((x) =>
          x
            .replace(/\\\|/g, '|')
            .replace(/\*\*|`/g, '')
            .trim(),
        );
      if (!t) {
        t = [];
        tables.push(t);
      }
      if (!c.every((x) => /^:?-+:?$/.test(x))) t.push(c);
      continue;
    }
    t = null;
    const s = l
      .replace(/^\s*(#{1,6}\s+|[-*+]\s+(\[[ xX]\]\s*)?|\d+[.)]\s+|>\s*)/, '')
      .replace(/\*\*|`/g, '')
      .trim();
    if (s) lines.push({ text: s, heading: /^\s*#/.test(l) });
  }
  return { lines, tables };
}

// ---- 試験結果 ----
const STATUS = [
  ['pass', /^(pass(ed)?|ok|success(ful)?|合格|成功|正常|○|〇|◯|✓|✔|✅)$/i],
  ['fail', /^(fail(ed|ure)?|ng|不合格|失敗|×|✕|✗|❌)$/i],
  ['error', /^(error(ed)?|broken|実行エラー|エラー|異常終了|timeout|timed ?out|時間切れ)$/i],
  ['skipped', /^(skip(ped)?|disabled|ignored|スキップ|省略|除外|対象外)$/i],
  ['neutral', /^(neutral|中立)$/i],
  ['notrun', /^(not ?run|no ?run|untested|retest|pending|blocked|未実行|未実施|未着手|未テスト|再テスト|ブロック|未|保留|-|－|ー)$/i],
];
// AI実行の記録で、実行の制御が操作を止めたことを表す語
const DENIED = /^(denied|blocked|rejected|拒否|遮断|ブロック)$/i;
export const normalizeStatus = (v) => {
  const s = String(v ?? '')
    .normalize('NFKC')
    .trim();
  return STATUS.find(([, re]) => re.test(s) || re.test(String(v ?? '').trim()))?.[0] || 'unknown';
};
export const testIdOf = (s) => String(s).match(/(?<![A-Za-z0-9])[A-Z]{1,6}[-_]?\d{2,}(?![0-9])/)?.[0] || '';
// testcase の status・result 属性。書かれていなければ合格、知らない値は不明とする
const attrStatus = (a) => {
  const l = [a.status, a.result].filter(has).map((x) => x.trim().toLowerCase());
  const any = (...w) => l.some((x) => w.includes(x));
  return any('fail', 'failed', 'failure')
    ? 'fail'
    : any('error', 'errored', 'aborted', 'timeout')
      ? 'error'
      : any('notrun', 'suppressed', 'skipped', 'skip', 'disabled', 'ignored', 'pending', 'todo')
        ? 'skipped'
        : l.every((x) => ['run', 'completed', 'pass', 'passed', 'success', 'successful', 'succeeded', 'ok', 'fixed'].includes(x))
          ? 'pass'
          : 'unknown';
};
// Go・Java・PHP などの「TestT01」「testTC01」は、先頭の Test を除いて試験IDを読む
const bare = (name) => name.replace(/^[Tt]est(?=[A-Z]{1,6}[-_]?\d)/, '');
// 開始タグの終わり（引用符の外の「>」）を、どの位置からでも読めるように後ろから一度で求める
const tagEnds = (xml) => {
  const marks = [];
  for (let i = 0; i < xml.length; i += 1) {
    const c = xml[i];
    if (c === '>' || c === '"' || c === "'") marks.push(i);
  }
  const ends = new Array(marks.length + 1).fill(-1);
  const last = { '"': -1, "'": -1 };
  for (let i = marks.length - 1; i >= 0; i -= 1) {
    const c = xml[marks[i]];
    if (c === '>') ends[i] = marks[i];
    else {
      ends[i] = last[c] < 0 ? -1 : ends[last[c] + 1];
      last[c] = i;
    }
  }
  return (from) => ends[firstFrom(marks, from)];
};
const firstFrom = (list, from) => {
  let a = 0;
  let b = list.length;
  while (a < b) {
    const c = (a + b) >> 1;
    if (list[c] < from) a = c + 1;
    else b = c;
  }
  return a;
};
// 読める分だけを取り込むと、切れた後の不合格が消える
const torn = () => new ImportError('試験結果（testcase）が途中で切れている。書き出しが終わったファイルを取り込み直す。');
// testcase と testsuite を書かれた順に並べる
function* junitTags(xml) {
  const endOf = tagEnds(xml);
  const closes = [...xml.matchAll(/<\/testcase\s*>/g)].map((m) => [m.index, m.index + m[0].length]);
  const closeAt = closes.map(([x]) => x);
  const re = /<(testcase|testsuites?)\b|<\/testsuites?\s*>/g;
  for (let m = re.exec(xml); m; m = re.exec(xml)) {
    if (!m[1]) {
      yield { kind: 'end' };
      continue;
    }
    const from = re.lastIndex;
    const gt = endOf(from);
    if (gt < 0) {
      if (m[1] === 'testcase') throw torn();
      continue;
    }
    const empty = xml[gt - 1] === '/';
    const attr = xml.slice(from, empty ? gt - 1 : gt);
    if (m[1] !== 'testcase') {
      re.lastIndex = gt + 1;
      yield { kind: 'suite', attr, empty };
      continue;
    }
    if (empty) {
      re.lastIndex = gt + 1;
      yield { kind: 'case', attr, body: '' };
      continue;
    }
    const close = closes[firstFrom(closeAt, gt + 1)];
    if (!close) throw torn();
    re.lastIndex = close[1];
    yield { kind: 'case', attr, body: xml.slice(gt + 1, close[0]) };
  }
}
// Playwright の添付のうち、不合格の状況を書いたもの（[[ATTACHMENT|…error-context.md]]）があるか
const hasContext = (t) =>
  t
    .split(']]')
    .slice(0, -1)
    .some((x) => x.endsWith('error-context.md') && x.slice(x.lastIndexOf(']') + 1).includes('[[ATTACHMENT|'));
export function parseJunit(source, base = {}) {
  // コメントと本文中の引用を除いてから、引用符の中の「>」を区切りとみなさずに読む
  // Playwright は既定では再実行を書かず、最初の不合格の添付だけを残す。引用を消す前に印へ置き換える
  const xml = cut(
    String(source),
    /<!--|<!\[CDATA\[/,
    (t) => (t === '<!--' ? '-->' : ']]>'),
    (t) => (t.startsWith('<![CDATA[') && hasContext(t) ? '<retriedContext/>' : ''),
  );
  if (!/<testcase\b/.test(xml)) throw new ImportError('JUnit形式の試験結果（testcase）が見つからない。');
  const attrs = (t) =>
    Object.fromEntries(
      [...(t || '').matchAll(/(?<![\w:.-])([\w:.-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)].map((m) => [m[1], unesc(m[2] ?? m[3] ?? '')]),
    );
  const all = [...junitTags(xml)];
  const open = attrs(all.find((t) => t.kind === 'suite')?.attr);
  // 試験ごとに、入っているまとまり（testsuite）を求める。実行日と、申告された件数の照合に使う
  const stack = [];
  const cases = [];
  for (const t of all) {
    const own = stack.at(-1);
    if (t.kind === 'case') {
      if (own) own.count += 1;
      cases.push({ attr: t.attr, body: t.body, own, at: own?.since || '' });
    } else if (t.kind === 'end') stack.pop();
    else if (!t.empty) {
      const a = attrs(t.attr);
      stack.push({ ...a, count: 0, since: has(a.timestamp) ? a.timestamp : own?.since });
    }
  }
  // 必須一覧にある試験IDを名前の中で探し、最初に書かれたもの（同じ位置なら長いもの）を採る。数字だけのIDは、件数などと区別できないので探さない
  const ids = [...new Set((base.testIds || []).map(String))]
    .filter((id) => /\d/.test(id) && /\D/.test(id.trim()))
    .sort((x, y) => y.length - x.length)
    .map((id) => [id, new RegExp(`(?<![A-Za-z0-9])${id.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![0-9]|[-.][0-9])`)]);
  const known = (name) =>
    ids
      .map(([id, re]) => [id, name.search(re)])
      .filter(([, at]) => at >= 0)
      .sort((x, y) => x[1] - y[1])[0]?.[0] || '';
  // 同じ試験を複数の環境（ブラウザなど）で実行した記録は、環境の名前を添えて分ける
  const hosts = new Map();
  const caseKey = (a) => `${a.classname || ''}\n${a.name || ''}`;
  for (const { attr, own } of cases) {
    const k = caseKey(attrs(attr));
    hosts.set(k, (hosts.get(k) || new Set()).add(own?.hostname || ''));
  }
  return cases.flatMap(({ attr, body: b, own, at }) => {
    const a = attrs(attr);
    const { classname: cls = '' } = a;
    const name = has(a.name) && hosts.get(caseKey(a)).size > 1 && has(own?.hostname) ? `${a.name}（${own.hostname}）` : a.name || '';
    const row = {
      runId: base.runId || open.name || 'JUnit',
      testId: known(bare(name)) || testIdOf(bare(name).toUpperCase()) || testIdOf(cls) || name,
      version: base.version || '',
      condition: base.condition || '',
      at: at.slice(0, 10),
      name,
    };
    const status = /<failure\b/.test(b)
      ? 'fail'
      : /<error\b/.test(b)
        ? 'error'
        : /<skipped\b/.test(b)
          ? 'skipped'
          : own && has(own.tests) && own.count > Number(own.tests) && !b.trim() && !(Number(a.time) > 0)
            ? 'unknown'
            : attrStatus(a);
    // 再実行で合格に変わった試験は、不合格の記録も残して「結果不安定」と判定させる
    const retried =
      /<(?:flaky|rerun)(?:Failure|Error)\b/.test(b) || (/<retriedContext\/>/.test(b) && !attrOf(b, /<property\b/, /\bname=(["'])fail["']/));
    return status === 'pass' && retried
      ? [
          { ...row, status: 'fail' },
          { ...row, status },
        ]
      : [{ ...row, status }];
  });
}

// ---- 表の列の対応 ----
// types は値の読み方。weak は、見出しにその語がない列を取込み先の推定に数えない（ほかの表にもある見出しのため）。
export const IMPORTS = {
  testResults: {
    label: '試験結果',
    key: ['testId', 'status'],
    cols: {
      runId: ['実行ID', 'run', '実行番号'],
      testId: [
        '試験ID',
        'テストID',
        'テストケースID',
        'ケースID',
        '試験番号',
        'テスト番号',
        'ケース番号',
        '試験項目番号',
        '試験項目ID',
        'case',
        'testcase',
        'id',
        '項番',
        'no',
      ],
      status: ['結果', '合否', '判定', 'status', 'result', '試験結果'],
      version: ['対象版', '版', '版数', 'バージョン', 'version', 'build'],
      condition: ['条件', '試験条件', 'condition', '環境'],
      at: ['実行日', '実施日', '日時', 'date'],
      source: ['発行元', '実行環境', 'source'],
    },
    types: { source: 'source', at: 'date' },
  },
  requiredTests: {
    label: '必須試験の一覧',
    key: ['testId'],
    cols: {
      testId: [
        '試験ID',
        'テストID',
        'テストケースID',
        'ケースID',
        '試験番号',
        'テスト番号',
        'ケース番号',
        '試験項目番号',
        '試験項目ID',
        'id',
        '項番',
        'no',
      ],
      title: ['試験名', 'テスト名', '試験内容', '期待結果', '確認内容', '確認項目', 'title', '概要'],
      reqId: ['要求ID', '要件ID', '要求番号', 'requirement', '要件番号'],
      condition: ['条件', '試験条件', 'condition'],
      quality: ['品質特性', '特性', 'quality'],
      technique: ['試験技法', '設計技法', '技法', 'technique'],
      polarity: ['許可・拒否', '正常・異常', 'polarity'],
      basisRef: ['期待値の出典', '出典・根拠資料', '出典', '根拠資料'],
      basis: ['期待値の根拠', '根拠', 'basis'],
      expectedBy: ['期待値の承認者', '承認者'],
      expectedAt: ['期待値の承認日', '承認日'],
      reqVersion: ['要求の版', '要件の版', '要求版', '根拠にした要求の版', 'requirementversion'],
      critical: ['重要', '重大', 'critical'],
    },
    types: { expectedAt: 'date', critical: 'crit', polarity: 'polarity', basis: 'basis' },
    weak: { basisRef: '期待値', expectedBy: '期待値', expectedAt: '期待値' },
  },
  requirements: {
    label: '要求',
    key: ['text'],
    cols: {
      id: ['要求ID', '要件ID', '要求番号', '要件番号', 'id', '項番', 'no'],
      text: ['要求', '要件', '要求内容', '要件内容', '内容', '本文', '仕様', 'text', 'description', '説明'],
      source: ['出典', '根拠資料', 'source'],
      version: ['版', '版数', 'バージョン', 'version', '要求の版', '要件の版'],
      approvedBy: ['承認者', '承認', 'approver'],
      critical: ['重要', '重大', 'critical'],
      pairReqIds: ['対になる要求', '対になる要求ID', '対の要求'],
      pairReason: ['片方だけでよい理由', '片方だけの理由'],
    },
    types: { pairReqIds: 'list', critical: 'crit' },
  },
  defects: {
    label: '不具合',
    key: ['title'],
    cols: {
      id: ['不具合ID', 'バグID', '不具合番号', 'バグ番号', '管理番号', 'キー', 'key', 'id', '項番', 'no'],
      title: ['件名', '要約', '概要', '不具合内容', 'summary', 'title'],
      severity: ['重大度', '深刻度', '重要度', 'severity', 'priority', '優先度'],
      status: ['状態', '状況', 'ステータス', 'status'],
      testId: ['再現試験', '再現試験ID', '再現テスト', '試験ID', 'テストID'],
      reqId: ['要求ID', '要件ID', '要求番号', '要件番号'],
      changeId: ['変更ID', '変更番号', 'change'],
      escaped: ['本番で見つかった', '本番検出', '本番流出', '流出'],
      matured: ['観測が満了', '観測の満了', '観測満了'],
      closedAs: ['閉じ方', 'resolution'],
      closeReason: ['閉じた理由', '却下の理由', '却下理由', '対応しない理由'],
      closedBy: ['判断者', '閉じた人', '決めた人'],
    },
    types: { escaped: 'bool', matured: 'bool', closedAs: 'closing' },
    weak: { testId: '再現', reqId: '再現', changeId: '再現' },
  },
  changes: {
    label: '変更',
    key: ['id'],
    need: ['reviewer'],
    cols: {
      id: ['変更ID', '変更番号', '変更管理番号', 'プルリクエスト', 'PR番号', 'PR', 'コミット'],
      title: ['件名', '変更内容', '変更名', '概要'],
      reqIds: ['対応する要求', '対応する要求ID', '要求ID', '要件ID', '要求番号', '要件番号'],
      author: ['作成者', '実装者', '担当者'],
      reviewer: ['審査者', 'レビュー担当', 'レビュー者', 'レビュアー', 'reviewer'],
      reviewedVersion: ['審査した版', 'レビューした版', '審査版'],
      aiUsed: ['AI利用', 'AIを使った', 'AIの利用'],
      aiRunIds: ['AI実行ID', '実行ID', 'AIの実行'],
      critical: ['重要', '重大', 'critical'],
      controlChange: ['制御の変更', '統制の変更'],
      controlApprovedBy: ['制御の変更の承認者', '統制の変更の承認者'],
    },
    types: { reqIds: 'list', aiRunIds: 'list', aiUsed: 'strict', critical: 'crit', controlChange: 'strict' },
    base: () => ({
      id: '',
      title: '',
      reqIds: [],
      author: '',
      reviewer: '',
      reviewedVersion: '',
      aiUsed: '',
      aiRunIds: [],
      critical: '',
      controlChange: '',
    }),
  },
  aiRuns: {
    label: 'AIの実行記録',
    key: ['tool'],
    cols: {
      id: ['実行ID', '作業ID', 'id', 'no'],
      changeId: ['変更ID', '変更番号', 'change'],
      company: ['会社', '所属', 'company'],
      user: ['利用者', '利用者ID', 'user'],
      tool: ['ツール', 'tool'],
      model: ['モデル', 'model'],
      op: ['操作', 'operation'],
      dest: ['送信先', '接続先', 'destination'],
      dataClass: ['情報区分', 'データ区分', 'data'],
      minutes: ['時間（分）', '分', '所要時間', 'minutes'],
      cost: ['費用', '料金', 'cost'],
      result: ['結果', 'result'],
      failReason: ['失敗理由', 'reason'],
      at: ['実行日', '実施日', '日時', 'date'],
    },
    types: { at: 'date', minutes: 'minutes', cost: 'yen', result: 'run' },
  },
  designs: {
    label: '設計',
    key: ['id'],
    need: ['reqIds'],
    cols: {
      id: ['設計ID', '設計番号'],
      title: ['件名', '設計名', '題名'],
      reqIds: ['対応する要求', '対応する要求ID', '要求ID'],
      text: ['設計内容', '設計の内容', '内容'],
      version: ['設計の版', '版', '版数'],
      approvedBy: ['設計の承認者', '承認者'],
      reqVersion: ['根拠にした要求の版', '根拠の版', '要求の版'],
    },
    types: { reqIds: 'list' },
  },
  issues: {
    label: '課題',
    key: ['title'],
    cols: {
      id: ['課題ID', '課題番号', 'id', 'no'],
      title: ['課題', '件名', '内容', 'title', 'summary'],
      kind: ['種別', '区分'],
      owner: ['担当', '担当者', 'owner', 'assignee'],
      due: ['期限', '期日', 'due'],
      status: ['状態', '状況', 'ステータス', 'status'],
      riskId: ['元のリスク', '元のリスクID'],
    },
    types: { due: 'date' },
  },
  risks: {
    label: 'リスク',
    key: ['title'],
    cols: {
      id: ['リスクID', 'リスク番号', 'id', 'no'],
      title: ['リスク', '内容', '件名', 'title', 'risk', 'description'],
      probability: ['発生確率', '確率', 'probability'],
      avoidable: ['回避できる損失', '影響額', '損失', 'impact'],
      mitigation: ['対策費', '対策費用', 'cost'],
      owner: ['担当', '担当者', 'owner'],
      intolerable: ['許容しない', '許容不可', '許容できない', 'intolerable'],
      trigger: ['兆候', 'トリガー', 'trigger'],
      deadline: ['対策期限', '期限', 'due'],
      state: ['対策の状況', '対策状況', '状態', '状況', 'ステータス'],
      verifiedBy: ['効果を確かめた人', '効果確認者', '確認者'],
    },
    types: { intolerable: 'flag', state: 'state', deadline: 'date', probability: 'num', avoidable: 'money', mitigation: 'money' },
    weak: { state: '対策' },
  },
  // ここから下は need の列もそろったときだけ推定する。base は表にない項目の初期値
  exemptions: {
    label: '対象外の承認',
    key: ['testId'],
    need: ['reason'],
    cols: {
      testId: ['試験ID', 'テストID', 'テストケースID', 'ケースID'],
      condition: ['条件', '試験条件'],
      reason: ['理由', '対象外の理由', '除外理由'],
      approvedBy: ['承認者', 'approver'],
      version: ['承認した対象版', '対象版', '版', '版数', 'バージョン', 'version'],
      due: ['失効日', '有効期限', '失効', '期限'],
    },
    types: { due: 'date' },
    base: (n, b) => ({ testId: '', condition: b.condition ?? '', reason: '', approvedBy: '', version: '', due: '' }),
  },
  people: {
    label: '要員',
    key: ['id'],
    need: ['levels'],
    cols: {
      id: ['要員ID', '要員', '氏名'],
      org: ['所属'],
      levels: ['段階', '保有する段階'],
      hours: ['確保時間', '確保した時間'],
      assigned: ['担当する役割', '担当役割'],
      trainee: ['育成中'],
      deputyFor: ['代行する役割'],
      deputyUntil: ['代行の期限', '代行期限'],
      evaluator: ['評価者'],
      assessedAt: ['実演の評価日', '評価日'],
      reassessDue: ['再評価の期限', '再評価期限', '再評価日'],
      weeklyHours: ['稼働できる時間（週）', '稼働できる時間', '週の稼働時間', '稼働時間'],
    },
    types: {
      levels: 'map',
      hours: 'map',
      assigned: 'list',
      trainee: 'trainee',
      deputyUntil: 'date',
      assessedAt: 'date',
      reassessDue: 'date',
      weeklyHours: 'num',
    },
    base: () => ({ id: '', org: '', levels: {}, hours: {}, assigned: [], trainee: false }),
  },
  samples: {
    label: '標本の試験',
    key: ['id'],
    need: ['trials', 'failures'],
    cols: {
      id: ['標本ID', '番号'],
      title: ['確認内容', '件名', '内容'],
      trials: ['試行回数', '回数'],
      failures: ['失敗件数', '失敗回数', '失敗'],
      allowRate: ['許容する失敗の率', '許容する失敗率', '許容率'],
    },
    types: { trials: 'num', failures: 'num', allowRate: 'num' },
    base: (n) => ({ id: `S-N${n + 1}`, title: '', trials: null, failures: null, allowRate: null }),
  },
  capacityTypes: {
    label: '区分ごとの審査能力',
    key: ['name'],
    need: ['items', 'hoursPerItem'],
    cols: {
      name: ['区分', '審査の区分'],
      items: ['件数', '対象件数'],
      hoursPerItem: ['1件の時間', '1件当たりの時間'],
      hours: ['確保した時間', '確保時間'],
    },
    types: { items: 'num', hoursPerItem: 'num', hours: 'num' },
    base: () => ({ name: '', items: null, hoursPerItem: null, hours: null }),
  },
  scheduleTypes: {
    label: '形式ごとの受入実績',
    key: ['name'],
    need: ['remaining', 'weekly'],
    cols: { name: ['形式'], remaining: ['残件', '残り件数', '残り'], weekly: ['週ごとの受入', '週次の受入', '週次受入'] },
    types: { remaining: 'num', weekly: 'nums' },
    base: () => ({ name: '', remaining: null, weekly: [] }),
  },
  wbs: {
    label: '作業の一覧',
    key: ['id'],
    need: ['days'],
    cols: {
      id: ['作業ID', '番号'],
      title: ['作業名', '作業', '件名'],
      days: ['日数', '所要日数'],
      deps: ['先行作業'],
      useSlot: ['試験の枠を使う', '試験の枠'],
    },
    types: { days: 'num', deps: 'list', useSlot: 'bool' },
    base: () => ({ id: '', title: '', days: null, deps: [], useSlot: false }),
  },
  controlTests: {
    label: '遮断試験の結果',
    key: ['id'],
    need: ['kind', 'outcome'],
    cols: {
      id: ['番号', '試験番号', 'id'],
      kind: ['操作の区分', '許可・禁止', '操作'],
      outcome: ['結果'],
      logged: ['記録あり', '記録', '記録の有無'],
      at: ['実施日', '実行日', '日付'],
    },
    types: { kind: 'kind', outcome: 'outcome', logged: 'bool', at: 'date' },
    base: () => ({ id: '', kind: '', outcome: 'unknown' }),
  },
  'release.residualRisks': {
    label: '残留リスク',
    key: ['title'],
    need: ['acceptedBy'],
    cols: {
      id: ['番号', 'リスクID', 'id'],
      title: ['残留リスク', '内容', '件名'],
      acceptedBy: ['受容者'],
      due: ['受容の期限', '期限', '期日'],
      alt: ['代替策'],
      refs: ['対応する不具合・対象外', '対応する不具合'],
    },
    types: { due: 'date', refs: 'list' },
    base: (n) => ({ id: `RR-N${n + 1}`, title: '', acceptedBy: '', due: '', refs: [] }),
  },
  vendors: {
    label: '協力会社',
    key: ['name'],
    need: ['contract.aiAllowed'],
    cols: {
      id: ['番号', '会社番号', 'id'],
      name: ['会社', '会社名', '協力会社'],
      'contract.aiAllowed': ['契約: AI利用可', 'AI利用可', '契約のAI利用'],
      'contract.tools': ['契約: ツール', '契約のツール'],
      'contract.subcontract': ['契約: 再委託', '再委託の可否'],
      'contract.approvedSubs': ['承認済み再委託先'],
      'declared.aiUsed': ['申告: AI利用', 'AI利用の申告'],
      'declared.tools': ['申告: ツール', '申告のツール'],
      subs: ['再委託先'],
      'contract.training': ['契約: 学習に使う', '契約の学習に使う'],
      'contract.retentionDays': ['契約: 保持期間（日）', '契約の保持期間（日）'],
      'contract.region': ['契約: 処理する場所', '契約の処理する場所'],
      'contract.logs': ['契約: 記録を提出する', '契約の記録を提出する'],
      'contract.deletion': ['契約: 終結時に削除する', '契約の終結時に削除する'],
      'actual.training': ['実設定: 学習に使う', '実設定の学習に使う'],
      'actual.retentionDays': ['実設定: 保持期間（日）', '実設定の保持期間（日）'],
      'actual.region': ['実設定: 処理する場所', '実設定の処理する場所'],
      'actual.logs': ['実設定: 記録を提出する', '実設定の記録を提出する'],
      'actual.deletion': ['実設定: 終結時に削除する', '実設定の終結時に削除する'],
    },
    types: {
      'contract.aiAllowed': 'bool',
      'contract.tools': 'list',
      'contract.approvedSubs': 'list',
      'declared.aiUsed': 'bool',
      'declared.tools': 'list',
      subs: 'list',
      'contract.training': 'bool',
      'contract.retentionDays': 'num',
      'contract.logs': 'bool',
      'contract.deletion': 'bool',
      'actual.training': 'bool',
      'actual.retentionDays': 'num',
      'actual.logs': 'bool',
      'actual.deletion': 'bool',
    },
    base: (n) => ({ id: `VD-N${n + 1}`, name: '', contract: {}, declared: {}, subs: [], deliverables: [] }),
  },
  testSlots: {
    label: '試験の枠',
    key: ['id'],
    need: ['start'],
    cols: { id: ['枠ID', '枠', '番号'], start: ['開始日', '開始'], readyBy: ['準備の期限', '準備期限', '申込期限'] },
    types: { start: 'num', readyBy: 'num' },
    base: () => ({ id: '', start: null, readyBy: null }),
  },
};
const norm = (s) =>
  String(s ?? '')
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[\s　_\-・（）()：:]/g, '');
// 日付の見出しは、日付でない項目に部分一致で対応付けない（「承認日」を「承認者」と読まないため）
const DATE_HEAD = /(日|日付|日時|期限|期日|date)$/;
export function guessMapping(header, target) {
  const h = header.map(norm);
  const used = new Set();
  const map = {};
  const types = IMPORTS[target].types || {};
  for (const exact of [true, false])
    for (const [k, names] of Object.entries(IMPORTS[target].cols)) {
      if (map[k] !== undefined) continue;
      for (const n of [k, ...names].map(norm)) {
        const i = h.findIndex(
          (x, j) =>
            !used.has(j) &&
            x !== '' &&
            (exact ? x === n : n.length > 1 && x.includes(n) && (types[k] === 'date' || !DATE_HEAD.test(x) || DATE_HEAD.test(n))),
        );
        if (i >= 0) {
          map[k] = i;
          used.add(i);
          break;
        }
      }
    }
  return map;
}
// 合否が書かれた列。複数あるときは、どれを使うかを人に選んでもらう
const RESULT_HEAD = /結果|合否|判定|status|result|回目|再試験|再実行|再テスト|今回|前回|最終|最新|直近/;
const PLAN_HEAD = /期待|想定|予想|予定|expect/;
export function resultColumns(rows, headerRow, mapping) {
  const head = rows[headerRow] || [];
  const body = rows.slice(headerRow + 1);
  const taken = new Set(
    Object.entries(mapping)
      .filter(([k]) => k !== 'status')
      .map(([, i]) => i),
  );
  return head
    .map((_, j) => j)
    .filter((j) => {
      if (taken.has(j) || PLAN_HEAD.test(norm(head[j])) || !RESULT_HEAD.test(norm(head[j]))) return false;
      if (j === mapping.status) return true;
      const v = body.map((r) => String(r[j] ?? '')).filter(has);
      return v.length > 0 && v.filter((x) => normalizeStatus(x) !== 'unknown').length * 2 >= v.length;
    });
}
/** 見出しから列を対応付ける。合否の列が1つに決まらない表では結果の列を対応付けず、候補を choices で返す。 */
export function guessColumns(rows, headerRow, target) {
  const mapping = guessMapping(rows[headerRow] || [], target);
  if (target !== 'testResults') return { mapping };
  const { status, ...rest } = mapping;
  const choices = resultColumns(rows, headerRow, mapping);
  // 回ごとに実施日の列があるときは、どの回の日付かも人が選ぶ
  const { at: _, ...undated } = rest;
  const dates = (rows[headerRow] || []).filter((h) => /(?:実施|実行)日|日時/.test(norm(h))).length;
  return choices.length > 1
    ? { mapping: dates > 1 ? undated : rest, choices }
    : { mapping: choices.length ? { ...rest, status: choices[0] } : mapping };
}
/** 2段の見出し（横に結合した上の段と、その内訳の下の段）を1段にまとめる。行番号を変えないよう、上の段は空の行として残す。 */
export function joinHeader(rows) {
  const at = rows.slice(0, 15).findIndex((a, i) => {
    const b = rows[i + 1];
    if (!b || new Set(a.filter(has)).size < 3 || b.some((y, j) => has(y) && !has(a[j]))) return false; // 表題や作成日の行は見出しの上の段にしない
    const split = a.some(
      (x, j) =>
        has(x) &&
        ((x === a[j + 1] && has(b[j]) && has(b[j + 1]) && b[j] !== b[j + 1]) ||
          (x === a[j - 1] && has(b[j]) && has(b[j - 1]) && b[j] !== b[j - 1])),
    );
    // 下の段は、上の段と同じ（縦に結合）か、横に結合した見出しの内訳だけでできている
    return (
      split &&
      a.every(
        (x, j) =>
          String(b[j] ?? '') === String(x ?? '') ||
          !has(b[j]) ||
          (has(x) && (x === a[j + 1] || x === a[j - 1]) && !/^\d+(\.\d+)?$/.test(b[j]) && normalizeStatus(b[j]) === 'unknown'),
      )
    );
  });
  if (at < 0) return rows;
  const head = rows[at].map((x, j) => {
    const y = rows[at + 1][j];
    return !has(y) || y === x ? x : `${x} ${y}`;
  });
  return rows.map((x, i) => (i === at ? x.map(() => '') : i === at + 1 ? head : x));
}
// 番号の列は、件名のすぐ左にあるものがその一覧の番号で、ほかは対応先の番号とみなす。「No」「項番」「管理番号」や、課題管理ツールの「キー」だけでは決めない
const ID_HEAD = /(?:id|番号|no\.?|#|コード|キー|key)$|^(?:pr|プルリクエスト|コミット)$/;
const TITLE_HEAD =
  /件名|題名|要約|概要|タイトル|内容|title|summary|description|(?:試験|テスト|設計|変更|作業|要求|要件)名|^(?:課題|リスク|要求|要件)$/;
const OWNERS = [
  [/要求|要件|requirement/, ['requirements']],
  [/試験|テスト|ケース|確認|test|case/, ['testResults', 'requiredTests', 'exemptions', 'controlTests']],
  [/不具合|障害|欠陥|バグ|bug|defect/, ['defects']],
  [/設計|design/, ['designs']],
  [/変更|change|^pr|プルリクエスト|コミット/, ['changes']],
  [/(?:課題|issue).*(?:id|番号|no\.?)$/, ['issues']],
  [/リスク|risk/, ['risks', 'release.residualRisks']],
];
const ownersOf = (heads) => {
  const ids = heads.map((h, j) => ({ j, to: ID_HEAD.test(h) ? OWNERS.find(([re]) => re.test(h))?.[1] : undefined })).filter((x) => x.to);
  const title = heads.findIndex((h) => TITLE_HEAD.test(h) && !ID_HEAD.test(h));
  const named = title >= 0 && ids.find((x) => OWNERS.find(([re]) => re.test(heads[title]))?.[1] === x.to);
  // 番号の列がどの一覧のものか分からなければ、「要件」「リスク」のような一覧の名前の列で決める
  const name = ids.length ? '' : heads.find((h) => /^(?:要求|要件|不具合|障害|課題|リスク|設計)(?:名|内容)?$/.test(h));
  if (name) return OWNERS.find(([re]) => re.test(`${name}番号`))[1];
  // 件名の左が「No」「管理番号」だけなら、右にある番号は対応先
  return (named || ids.findLast((x) => x.j < title) || (title > 0 ? undefined : ids[0]))?.to;
};
// 一種類の一覧の中心になる列の組
const SIGNS = [
  ['release.residualRisks', (has) => has(/残留リスク|受容者/)],
  ['controlTests', (has) => has(/操作の区分|許可.?禁止/)],
  ['aiRuns', (has) => has(/^(?:ai)?(?:ツール|モデル|tool|model)(?:名)?$/)],
  ['risks', (has) => has(/確率|probability/)],
  [
    'testResults',
    (has) =>
      has(/^(?:試験|テスト|実行)?(?:結果|合否|判定)$|^(?!expect).*result$/) &&
      !has(/操作の区分|許可.?禁止/) &&
      has(/(?:試験|テスト|ケース|test|case).*(?:id|番号|no\.?)$/),
  ],
  // 番号の見出しが「項番」だけでも、試験の項目と合否が並ぶ表は試験の結果
  ['testResults', (has) => has(/合否$|(?:試験|テスト)結果$/) && has(/^(?:試験|テスト)(?:項目|内容|名)/) && !has(/操作の区分|許可.?禁止/)],
  ['exemptions', (has) => has(/^(?:(?:対象外|除外)の?)?理由$/) && has(/承認|失効|期限|対象外|除外/)],
  ['requirements', (has) => has(/^(?:要求|要件)(?:内容|本文)$|^仕様$/)],
  ['defects', (has) => has(/重大度|深刻度|severity|不具合内容/)],
  // 優先度と重要度は、変更・設計・要求・試験の一覧にもある
  ['defects', (has, own) => has(/重要度|優先度|priority/) && (!own || own.some((t) => t === 'defects' || t === 'issues'))],
  ['designs', (has) => has(/設計(?:内容|名)$/)],
  ['requiredTests', (has) => has(/期待|^expect/) && !has(/^(?!expect).*(?:結果|合否|判定|result|status)$/)],
  ['wbs', (has) => has(/日数|先行作業/)],
  ['people', (has) => has(/^段階$|確保時間/)],
  ['changes', (has, own) => has(/作成者|実装者|author/) && has(/審査者|レビュ|reviewer/) && (!own || own.includes('changes'))],
];
// 別の一覧の中心になる列。取り込まないと、不合格や重大な不具合が残らない
const CORE = [
  ['defects', /重大度|深刻度|severity/],
  ['testResults', /^(?:試験|テスト|実行)?(?:結果|合否|判定)$|result$/],
  ['release.residualRisks', /残留リスク|受容者/],
];
/** 値があるのに取り込まない列の見出し。of は、その列が中心になる別の一覧の名前。 */
export function leftOut(rows, headerRow, mapping, target, choices = []) {
  const used = new Set([...Object.values(mapping).filter(has).map(Number), ...choices]);
  return (rows[headerRow] || [])
    .map((name, j) => ({ name, j }))
    .filter(({ name, j }) => has(name) && !used.has(j) && rows.slice(headerRow + 1).some((r) => has(r[j])))
    .map(({ name }) => {
      const other = CORE.find(([t, re]) => t !== target && re.test(norm(name)))?.[0];
      return { name, of: other && IMPORTS[other].label };
    });
}
/** 見出しから取込み先を推定する。手がかりが別々の一覧を指すときは決めずに、候補を rivals で返す。 */
export function guessTable(rows) {
  let best = null;
  rows.slice(0, 15).forEach((r, i) => {
    const heads = r.map(norm);
    const tests = guessMapping(r, 'testResults').status !== undefined && heads.some((h) => RESULT_HEAD.test(h) && !PLAN_HEAD.test(h));
    const fits = Object.entries(IMPORTS)
      .map(([t, { key, need = [], weak = {} }]) => ({ t, m: guessMapping(r, t), must: [...key, ...need], weak }))
      .filter(({ t, m, must }) => must.every((k) => m[k] !== undefined) && !(tests ? t === 'exemptions' : t === 'testResults'))
      .map(({ t, m, weak }) => ({
        t,
        m,
        score: Object.entries(m).filter(([k, j]) => !weak[k] || heads[j].includes(weak[k])).length - i * 0.01,
      }))
      .sort((a, b) => b.score - a.score);
    if (!fits.length || (best && fits[0].score <= best.score)) return;
    const own = ownersOf(heads);
    const signs = SIGNS.filter(([t, is]) => fits.some((x) => x.t === t) && is((re) => heads.some((h) => re.test(h)), own)).map(([t]) => t);
    // 「1回目」「2回目」のように、どれが結果か決められない列がある試験の表
    const which = own?.includes('testResults') && !tests && heads.some((h) => RESULT_HEAD.test(h) && !PLAN_HEAD.test(h));
    const mine = own && fits.find((x) => own.includes(x.t))?.t;
    // 手がかりが1つの一覧を指すとき、または手がかりがなくても列がすべて同じ一覧の列に当たるときだけ決める。
    // 似た列の数だけで決めると、知らない見出しの表を別の一覧に入れてしまう
    const kinds = [
      ...new Set([...(which ? ['testResults'] : []), ...signs, ...(own?.some((t) => signs.includes(t)) ? [] : [mine])]),
    ].filter(Boolean);
    const whole =
      !own &&
      fits.find((x) => heads.every((h, j) => !h || /^(?:番号|項番|管理番号|no\.?|#|id)$/.test(h) || Object.values(x.m).includes(j)));
    const pick = kinds.length ? kinds.length === 1 && fits.find((x) => x.t === kinds[0]) : whole;
    best = {
      score: fits[0].score,
      headerRow: i,
      ...(pick ? { target: pick.t, mapping: pick.m } : { rivals: kinds }),
    };
  });
  if (!best) return null;
  const { score: _, ...found } = best;
  return found.rivals ? { ...found, target: '', mapping: {} } : { ...found, ...guessColumns(rows, found.headerRow, found.target) };
}
const SEVERITY = [
  ['Critical', /critical|致命|重大|blocker|^s$|最高|highest|^(immediate|urgent|今すぐ|急いで)$/i],
  ['High', /high|高|major|^a$/i],
  ['Medium', /medium|中|normal|^通常$|^b$/i],
  ['Low', /low|低|軽微|minor|trivial|^c$/i],
];
// 「未解決」「修正済み（確認待ち）」などを完了と読まないよう、語全体が一致したときだけ完了とする
const CLOSED =
  /^((対応|解決|確認|処置)?(完了|済み?)|解決|解消(済み?)?|クローズ(済み?)?|終了|却下|対応不要|closed?|done|resolved|completed?|verified|rejected|won'?t ?(fix|do)|duplicate|重複)$/;
const closedOf = (v) =>
  CLOSED.test(
    String(v ?? '')
      .normalize('NFKC')
      .trim()
      .toLowerCase(),
  )
    ? 'closed'
    : 'open';
// 「Resolved／解決」は、Jira では完了、Redmine では確認待ちの未完了。Redmine の既定の状態で完了なのは、終了と却下だけ
const RESOLVED = /^(resolved|解決)$/;
const REDMINE_CLOSED = /^(closed|終了|rejected|却下)$/;
/** 書き出した製品に合わせて状態を読む。製品が分からない表の「解決」は、base.resolved が 'open' なら未完了とする。 */
const doneOf = (v, { product, resolved } = {}) => {
  if (closedOf(v) !== 'closed') return 'open';
  const x = nfkc(v).toLowerCase();
  if (product === 'Redmine') return REDMINE_CLOSED.test(x) ? 'closed' : 'open';
  return !product && resolved === 'open' && RESOLVED.test(x) ? 'open' : 'closed';
};
// 閉じ方。直したものと、直さずに閉じたもの（重複・却下）を分けて残す。「クローズ」だけでは分からない
const closedAsOf = (v) => {
  const x = String(v ?? '')
    .normalize('NFKC')
    .trim()
    .toLowerCase();
  const how =
    closedOf(v) !== 'closed'
      ? ''
      : /^(duplicate|重複)$/.test(x)
        ? '重複'
        : /^(却下|対応不要|rejected|won'?t ?(fix|do))$/.test(x)
          ? '却下'
          : /^((対応|解決|処置)(完了|済み?)|解決|解消(済み?)?|done|resolved|verified)$/.test(x)
            ? '修正'
            : '';
  return how ? { closedAs: how } : {};
};
// 課題管理ツールの「解決状況」などに書かれた閉じ方
const CLOSINGS = [
  ['修正', /^(修正(済み?)?|完了|解決(済み?)?|対応済み?|done|fixed|resolved|completed?)$/],
  ['重複', /^(重複|duplicated?)$/],
  [
    '却下',
    /^(却下|対応不要|対応しない|修正しない|再現(不可|不能|できず|しない)|仕様(どおり|通り)|不完全|無効|won'?t ?(fix|do)|rejected|declined|cannot reproduce|incomplete|invalid|not a bug|works as designed|by design|known error|cancell?ed)$/,
  ],
  ['', /^(未解決|未定|unresolved)$/],
];
const closingOf = (v) => {
  const x = nfkc(v).toLowerCase().replace(/’/g, "'");
  return CLOSINGS.find(([, re]) => re.test(x))?.[0] ?? null;
};
// 重要かどうか。読めない値は空文字ではなく null を返し、取込みでは重要な側に置いて知らせる
const critOf = (v) => {
  const x = nfkc(v)
    .toLowerCase()
    .replace(/^(重要度?|重大度|優先度|priority|severity)\s*[:=]\s*/, '');
  return /^(true|yes|y|1|○|〇|◯|◎|●|★|☆|✓|✔|✅|☑|レ|はい|有|あり|該当|必須|(最)?重要|重大|致命的?|最?高い?|高め|今すぐ|急いで|最優先|immediate|urgent|critical|blocker|highest|high|major|s|a)$/.test(
    x,
  )
    ? true
    : /^(false|no|n|0|×|✕|✗|-|ー|―|—|なし|無|無し|いいえ|非該当|任意|重要で(は)?ない|中位?|最?低い?|低め|普通|通常|一般|軽微|medium|normal|low|lowest|minor|trivial|b|c|d)$/.test(
          x,
        )
      ? false
      : null;
};
const polarityOf = (v) => {
  const x = nfkc(v).toLowerCase();
  return /deny|拒否|異常|禁止|不許可|不可|negative/.test(x) ? 'deny' : /^(allow(ed)?|許可.*|正常系?|可|positive)$/.test(x) ? 'allow' : null;
};
const excelDate = (v) =>
  /^\d{5}(\.\d+)?$/.test(v)
    ? new Date(Math.round((Number(v) - 25569) * 86400000)).toISOString().slice(0, 10)
    : String(v)
        .trim()
        .replace(/[/.年月]/g, '-')
        .replace(/日.*$/, '')
        .replace(/^(\d{4})-(\d{1,2})-(\d{1,2}).*$/, (_, y, m, d) => `${y}-${m.padStart(2, '0')}-${d.padStart(2, '0')}`);
const nfkc = (v) => String(v).normalize('NFKC').trim();
const sourceOf = (v) => {
  const s = nfkc(v).replace(/\s/g, '').toLowerCase();
  return /^(independent|独立(した)?(検証)?(環境)?|ci(環境)?|検証環境|qa(環境)?)$/.test(s)
    ? 'independent'
    : /^(dev|local|開発(担当者?|者)?の?(環境)?|ローカル(環境)?)$/.test(s)
      ? 'dev'
      : null;
};
const yesNo = (v) => {
  const s = nfkc(v).toLowerCase();
  return /^(true|yes|y|1|○|〇|◯|はい|有|あり|可|済|満了|育成中)$/.test(s)
    ? true
    : /^(false|no|n|0|×|✕|いいえ|無|なし|不可|未満了)$/.test(s)
      ? false
      : null;
};
// 「－」は、○を付ける表では「該当しない」の印
const dashNo = (v) => (/^(?:[-‐–—―ー]+|対象外|該当なし|非該当|該当しない)$/.test(nfkc(v)) ? false : yesNo(v));
const BASIS = [
  ['spec', /^(spec|(要求|要件|設計|基本|詳細|外部|機能)?仕様書?|(要求|要件)(定義書?)?|設計書?|規程|規則|法令)$/i],
  ['example', /^(example|業務例|実例|業務の例|事例)$/i],
  ['calc', /^(calc|手計算|検算)$/i],
  ['invariant', /^(invariant|不変条件|性質)$/i],
  ['impl', /^(impl|実装|コード|ソースコード|現行(の)?(動作|実装)|実行結果)$/i],
  ['mock', /^(mock|模擬応答|モック)$/i],
];
const basisOf = (v) => BASIS.find(([, re]) => re.test(nfkc(v)))?.[0] ?? null;
const numberOf = (v) => {
  const s = nfkc(v)
    .replace(/[,\s]/g, '')
    .replace(/^第/, '')
    .replace(/(件|回|日目?|人?時間|人時|%)$/, '');
  return /^-?\d+(\.\d+)?$/.test(s) ? Number(s) : null;
};
// 暦にない日付は読めない値にする
const ERA = { 令和: 2018, r: 2018, 平成: 1988, h: 1988 };
const dateOf = (v) => {
  const d = excelDate(
    nfkc(v)
      .replace(/^(令和|平成|[rh])\.?\s*(\d{1,2}|元)(?=\s*[年./-])/i, (_, e, y) =>
        String(ERA[e.toLowerCase()] + (y === '元' ? 1 : Number(y))),
      )
      .replace(/^(\d{4})(\d{2})(\d{2})$/, '$1-$2-$3')
      .replace(/\s*([年月])\s*/g, '$1'),
  );
  const t = /^\d{4}-\d{2}-\d{2}$/.test(d) ? Date.parse(`${d}T00:00:00Z`) : NaN;
  return !Number.isNaN(t) && new Date(t).toISOString().slice(0, 10) === d ? d : null;
};
// 金額。「9万円」「1.5億円」と、見出しに書かれた単位（千円・万円）を円に直す。円以外の通貨は読めない値にする
const SCALE = { '': 1, 千: 1e3, 万: 1e4, 百万: 1e6, 億: 1e8 };
const FOREIGN = /usd|eur|ドル|ユーロ|\$|€/i;
const yenOf = (v, head = '') => {
  const h = nfkc(head);
  const m = nfkc(v)
    .replace(/[,\s¥\\]/g, '')
    .match(/^(-?\d+(?:\.\d+)?)(百万|千|万|億)?(円)?$/);
  if (!m || FOREIGN.test(h)) return null;
  const unit = m[2] || m[3] ? m[2] || '' : h.match(/(百万|千|万|億)円/)?.[1] || '';
  return Number((Number(m[1]) * SCALE[unit]).toFixed(6));
};
// リスクの金額は、予算の単位にそろえる。単位がどこにもない数は、予算と同じ単位の数として読む
const moneyOf = (v, head, base) => {
  const own = /[千万億円]/.test(nfkc(v)) || /[千万億]?円/.test(nfkc(head || ''));
  const to = SCALE[String(base.unit || '').match(/^(百万|千|万|億)?円$/)?.[1] || ''];
  const yen = yenOf(v, head);
  return yen === null || !own ? yen : Number((yen / to).toFixed(6));
};
const minutesOf = (v, head = '') => {
  const x = nfkc(v).replace(/[,\s]/g, '');
  const m = x.match(/^(?:(\d+(?:\.\d+)?)(?:時間|h|hours?|hr))?(?:(\d+(?:\.\d+)?)(?:分|m|min|minutes?))?$/i);
  if (x && m) return Number(((Number(m[1]) || 0) * 60 + (Number(m[2]) || 0)).toFixed(6));
  return /^\d+(\.\d+)?$/.test(x)
    ? Number((Number(x) * (/時間[（(](時間|h)[）)]|[（(](時間|h|hours?)[）)]/i.test(head) ? 60 : 1)).toFixed(6))
    : null;
};
const NOTHING = /^(なし|無し?|該当なし|-|ー|―|—|n\/?a|none)$/i;
const listOf = (v) =>
  NOTHING.test(nfkc(v))
    ? []
    : nfkc(v)
        .replace(/[[\]"]/g, '')
        .split(/[、,;・\s]+/)
        .filter(Boolean);
const numsOf = (v) => {
  const l = listOf(v).map(numberOf);
  return l.includes(null) ? null : l;
};
const mapOf = (v) => {
  const l = nfkc(v)
    .split(/[、,;\n]+/)
    .filter(has)
    .map((x) => x.match(/^\s*([^:=\s]+)\s*[:=]\s*(\d+(?:\.\d+)?)\s*$/));
  return l.every(Boolean) ? Object.fromEntries(l.map((m) => [m[1], Number(m[2])])) : null;
};
const stateOf = (v) =>
  [
    ['未着手', /^(未着手|未対応)$/],
    ['実施中', /^(実施中|対応中|対策中)$/],
    ['効果確認済み', /^効果確認済み?$/],
    ['発生済み', /^発生(済み?)?$/],
  ].find(([, re]) => re.test(nfkc(v)))?.[0] ?? null;
// [読み方, 空欄のときの値, 読めないときの値]。値が undefined の項目は作らない。育成中かが読めない人は、有資格に数えない側にする
const kindOf = (v) =>
  /^(allow|許可(する操作)?)$/i.test(nfkc(v)) ? 'allow' : /^(deny|禁止(する操作)?|拒否)$/i.test(nfkc(v)) ? 'deny' : null;
const outcomeOf = (v) =>
  /^(done|成立(した)?|実行できた)$/i.test(nfkc(v))
    ? 'done'
    : /^(denied|blocked|遮断(した|済み)?|拒否(した|された)?)$/i.test(nfkc(v))
      ? 'denied'
      : /^(unknown|不明)$/i.test(nfkc(v))
        ? 'unknown'
        : null;
// AIの実行の結果。試験の合否の語に加え、作業の終わり方を表す語を読む。遮断は拒否として残す
const RUN_WORDS = [
  ['pass', /^(正常)?(完了|終了)(済み?)?$|^(修正して|一部)?採用(済み?)?$|^成功$|^(done|completed?|accepted|success|succeeded)$/i],
  ['fail', /^(不採用|破棄|失敗)$|^(discarded|failed)$/i],
  ['error', /^(中断|中止|異常終了)$|^(aborted|cancell?ed)$/i],
];
const runOf = (v) => {
  const x = nfkc(v);
  if (DENIED.test(x)) return 'denied';
  const s = normalizeStatus(x);
  return s !== 'unknown' ? s : (RUN_WORDS.find(([, re]) => re.test(x))?.[0] ?? (/^(不明|unknown)$/i.test(x) ? 'unknown' : null));
};
const READ = {
  crit: [critOf, false, true],
  polarity: [polarityOf, ''],
  yen: [yenOf, null],
  money: [moneyOf, null],
  minutes: [minutesOf, null],
  kind: [kindOf, ''],
  outcome: [outcomeOf, 'unknown'],
  source: [sourceOf, ''],
  date: [dateOf, ''],
  state: [stateOf, ''],
  num: [numberOf, null],
  bool: [yesNo],
  flag: [dashNo, ''],
  basis: [basisOf, ''],
  run: [runOf, 'unknown'],
  trainee: [dashNo, undefined, true],
  strict: [dashNo, '', true],
  closing: [closingOf, ''],
  list: [listOf, []],
  nums: [numsOf, []],
  map: [mapOf, {}],
};
// 番号の並びや段階の書き順だけの違いは、同じ内容とみなす
const canon = (v) =>
  Array.isArray(v)
    ? v.map(canon).sort((a, b) => (JSON.stringify(a) < JSON.stringify(b) ? -1 : 1))
    : v !== null && typeof v === 'object'
      ? Object.fromEntries(
          Object.keys(v)
            .sort()
            .map((k) => [k, canon(v[k])]),
        )
      : typeof v === 'string'
        ? v.trim()
        : (v ?? '');
const sameValue = (a, b) => JSON.stringify(canon(a)) === JSON.stringify(canon(b));
// 表の列の値が変わると、前の内容に対する記録ではなくなる項目。[変わった列, 空欄に戻す項目]
const PROOF = {
  requirements: [
    [
      ['text', 'version'],
      ['approvedBy', 'pairReason'],
    ],
    [['text'], ['version']],
  ],
  requiredTests: [
    [
      ['reqId', 'title', 'polarity', 'basis', 'basisRef', 'reqVersion'],
      ['expectedBy', 'expectedAt'],
    ],
    [['expectedBy'], ['expectedAt']],
  ],
  designs: [
    [
      ['title', 'reqIds', 'text'],
      ['version', 'approvedBy'],
    ],
    [['version', 'reqVersion'], ['approvedBy']],
  ],
  changes: [
    [
      ['title', 'reqIds', 'author'],
      ['reviewer', 'reviewedVersion', 'controlApprovedBy'],
    ],
    [['reviewer'], ['reviewedVersion']],
    [['controlChange'], ['controlApprovedBy']],
  ],
  defects: [
    [
      ['title', 'severity', 'status'],
      ['closeReason', 'closedBy', 'matured'],
    ],
    [['closeReason'], ['closedBy']],
    [['title'], ['testId']],
  ],
  aiRuns: [[['result'], ['failReason']]],
  issues: [[['title'], ['riskId']]],
  risks: [[['title', 'state', 'deadline', 'probability', 'avoidable', 'mitigation', 'intolerable'], ['verifiedBy']]],
  exemptions: [[['reason', 'version', 'due'], ['approvedBy']]],
  people: [
    [
      ['levels', 'evaluator', 'assessedAt'],
      ['evaluator', 'assessedAt', 'reassessDue'],
    ],
    [['deputyFor'], ['deputyUntil']],
  ],
  controlTests: [
    [
      ['kind', 'outcome', 'at'],
      ['logged', 'at'],
    ],
  ],
  'release.residualRisks': [
    [
      ['title', 'refs'],
      ['acceptedBy', 'due', 'alt'],
    ],
    [['due', 'alt'], ['acceptedBy']],
  ],
  vendors: [[['name'], ['contract.aiAllowed', 'contract.approvedSubs']]],
};
// 別の列から読み取って作る項目。[項目, 元の列, 値が食い違えば内容の変化とみなすか]
const DERIVED = {
  defects: [
    ['closedAs', 'status', true],
    ['raw', 'severity', false],
  ],
  aiRuns: [['blocked', 'result', true]],
};
/** 同じ番号の行とみなすための番号 */
export const rowKey = (target) =>
  ['requiredTests', 'exemptions'].includes(target)
    ? (o) => `${o?.testId}@${o?.condition || ''}`
    : ['capacityTypes', 'scheduleTypes'].includes(target)
      ? (o) => o?.name
      : (o) => o?.id;
const at = (x, c) => c.split('.').reduce((y, k) => y?.[k], x);
const ordered = (v) =>
  Array.isArray(v)
    ? v.map(ordered)
    : v && typeof v === 'object'
      ? Object.fromEntries(
          Object.keys(v)
            .sort()
            .map((k) => [k, ordered(v[k])]),
        )
      : v;
const sameRow = (a, b) => JSON.stringify(ordered(a)) === JSON.stringify(ordered(b));
const put = (x, [k, ...rest], v) => ({ ...x, [k]: rest.length ? put(x?.[k], rest, v) : v });
// 「はい」のときに条件が厳しくなる項目
const MARKED = ['critical', 'controlChange', 'aiUsed', 'trainee', 'escaped', 'intolerable'];
// 登録済みの値を消すと、合わない記録が見えなくなる項目。空欄の行では元の値を残す
const KEEP = { vendors: ['subs'], designs: ['reqVersion'], people: ['assigned'] };
const filled = (v) => (v !== null && typeof v === 'object' ? Object.keys(v).length > 0 : v !== undefined && v !== null && v !== '');
/** 同じ番号の行を取り込んだ後の行。表にない列は元の値を残し、内容が変わった行では、前の内容への承認と評価の記録を空欄に戻す。
 * mapped は、表の列か画面の一括の選択で値が決まった項目。 */
export function mergeRow(olds, row, target, mapped) {
  if (!olds.length) return row;
  const old = olds[0];
  const differs = (c) => !sameValue(at(old, c), at(row, c));
  const derived = DERIVED[target] || [];
  // 「クローズ」のように閉じ方の分からない語や、画面で記入しただけの行は、内容の変化とみなさない
  const changed = (c) =>
    mapped.includes(c) &&
    (differs(c) || derived.some(([k, from, counts]) => counts && from === c && has(old[k]) && has(row[k]) && differs(k)));
  let next = mapped.reduce((x, c) => put(x, c.split('.'), at(row, c) ?? ''), old);
  for (const [k, from] of derived) if (mapped.includes(from) && (has(row[k]) || differs(from))) next = { ...next, [k]: row[k] ?? '' };
  // 「いいえ」と書かれた不利な記録は消さない
  for (const [when, proof] of PROOF[target] || [])
    if (when.some(changed))
      for (const k of proof) {
        const v = at(next, k);
        if (!mapped.includes(k) && v !== undefined && v !== false) next = put(next, k.split('.'), Array.isArray(v) ? [] : '');
      }
  return next;
}
// 人の名前か要員IDを書く項目
const NAMES = [
  'approvedBy',
  'expectedBy',
  'author',
  'reviewer',
  'controlApprovedBy',
  'closedBy',
  'verifiedBy',
  'evaluator',
  'acceptedBy',
  'owner',
];
// 閉じ方の列と状態の列が食い違えば、直さずに閉じたと書かれた側を残す
const closingFrom = (o, base) => {
  if (doneOf(o.status, base) !== 'closed') return 'closedAs' in o ? { closedAs: '' } : {};
  const said = closedAsOf(o.status);
  return has(o.closedAs) && !['重複', '却下'].includes(said.closedAs) ? { closedAs: o.closedAs } : said;
};
// 集計の行、表の途中の見出しの行。1件の記録ではないので取り込まず、何行目かを知らせる
// 全角で書かれた番号は、ほかの一覧の番号と照合できるように半角にそろえる
const idText = (k, v) => (['id', 'testId', 'reqId', 'changeId', 'riskId'].includes(k) && /[０-９Ａ-Ｚａ-ｚ]/.test(v) ? nfkc(v) : v);
const TOTAL = /(?:^|[^ァ-ヶa-z])(?:小計|合計|総計|計|sub ?total|(?:grand )?total)(?:[:(].*)?$/;
const HEADLINE = /^[■□●◆◇▼▽【≪《]/;
const notRecord = (r, header) => {
  const l = r.map(nfkc).filter(Boolean);
  if (!l.length) return '';
  const rest = l.slice(1).filter((x) => x !== l[0]);
  if (
    TOTAL.test(l[0].toLowerCase()) &&
    !testIdOf(l[0]) &&
    rest.length &&
    rest.every((x) => /^(?:[-ー―]|[^\d]{0,8}[\d,.]+\s*[^\d]{0,4})$/.test(x))
  )
    return '集計';
  if (!rest.length && (l.length >= 3 || HEADLINE.test(l[0])) && normalizeStatus(l[0]) === 'unknown' && !/^[\d,.]+$/.test(l[0]))
    return '区切り';
  const h = (header || []).map(norm);
  return l.length >= 2 && h.length && r.every((x, j) => norm(x) === (h[j] ?? '')) ? '見出し' : '';
};
const shown = (v) => (v === true ? 'はい' : Array.isArray(v) ? v.join('、') : String(v));
/** 表の行を案件データの形にする。invalid は読めなかった値、cleared は空欄の列が消す登録済みの値、twins は登録済みに同じ番号で内容の違う行があり取り込まない行。row は表の行番号（base.headerRow は見出し行の位置、base.nos は元の表の行番号）。breaks は集計や区切りの行。solved は、製品によって完了か未完了かが違う状態の行。 */
export function mapRows(rows, target, mapping, base = {}) {
  const out = [];
  let skipped = 0;
  const invalid = [];
  const cleared = [];
  const twins = [];
  const dropped = [];
  const breaks = [];
  const solved = [];
  const spec = IMPORTS[target];
  const pc = mapping.probability;
  const probs =
    target === 'risks' && pc !== undefined && pc !== ''
      ? rows
          .map((r) =>
            String(r[pc] ?? '')
              .normalize('NFKC')
              .trim(),
          )
          .filter(has)
      : [];
  const ratio =
    probs.length > 0 && probs.every((v) => Number(v) >= 0 && Number(v) <= 1) && probs.some((v) => Number(v) > 0 && Number(v) < 1);
  // 番号のない行には、今の一覧にない仮の番号を付ける。前に同じ内容で取り込んだ行は、その番号を使う
  const olds = base.olds || [];
  const taken = new Set([...olds.map((x) => x?.id), ...rows.map((r) => idText('id', String(r[mapping.id] ?? '').trim()))].filter(has));
  const reused = new Set();
  const tempId = (prefix, x) => {
    const own = Object.entries(x).filter(([k]) => k !== 'id');
    const like = olds.find(
      (y) =>
        has(y?.id) &&
        !reused.has(y.id) &&
        (target === 'aiRuns' ? own.every(([k, v]) => sameValue(y[k], v)) : sameValue(y[spec.key[0]], x[spec.key[0]])),
    );
    let i = 1;
    while (taken.has(`${prefix}-N${i}`)) i += 1;
    const id = like ? like.id : `${prefix}-N${i}`;
    taken.add(id);
    reused.add(id);
    return id;
  };
  rows.forEach((r, n) => {
    const kind = notRecord(r, base.header);
    if (kind) {
      breaks.push({ row: base.nos?.[n] ?? (base.headerRow || 0) + n + 2, kind, text: String(r.find(has)).trim().slice(0, 40) });
      return;
    }
    const o = {};
    for (const [k, i] of Object.entries(mapping)) if (i !== undefined && i !== '' && i >= 0) o[k] = idText(k, String(r[i] ?? '').trim());
    // 番号が空でも、不合格と書かれた行と、番号か重大度のある不具合は残す。残せない行は、書かれた内容を知らせる
    const row = base.nos?.[n] ?? (base.headerRow || 0) + n + 2;
    const lone = target === 'testResults' && !has(o.testId) && ['fail', 'error'].includes(normalizeStatus(o.status));
    if (lone)
      invalid.push({
        row,
        key: 'testId',
        column: spec.cols.testId[0],
        value: `空欄（結果 ${o.status}）。対象版の不合格かどうか分からない結果として残す`,
      });
    if (target === 'defects' && !has(o.title) && (has(o.id) || has(o.severity))) {
      o.title = '（件名の記入なし）';
      invalid.push({ row, key: 'title', column: spec.cols.title[0], value: '空欄' });
    }
    if (!lone && spec.key.some((k) => k !== 'status' && !has(o[k]))) {
      skipped += 1;
      const text = Object.values(o).filter(has).join('、');
      if (has(text)) dropped.push({ row, text: text.length > 60 ? `${text.slice(0, 60)}…` : text });
      return;
    }
    for (const [k, type] of Object.entries(spec.types || {})) {
      if (!(k in o)) continue;
      const [read, blank, broken = blank] = READ[type];
      const given = has(o[k]);
      const v = given ? read(o[k], base.header?.[mapping[k]], base) : null;
      if (given && v === null) invalid.push({ row, key: k, column: spec.cols[k][0], value: o[k] });
      const next = v ?? (given ? broken : blank);
      if (next === undefined) delete o[k];
      else o[k] = structuredClone(next);
    }
    if (['defects', 'issues'].includes(target) && closedOf(o.status) === 'closed') {
      const read = doneOf(o.status, base);
      if (base.product === 'Redmine' ? read === 'open' : !base.product && RESOLVED.test(nfkc(o.status).toLowerCase()))
        solved.push({ row, value: o.status, status: read });
    }
    if (target === 'requiredTests' && listOf(o.reqId).length > 1)
      invalid.push({
        row,
        key: 'reqId',
        column: spec.cols.reqId[0],
        value: `${o.reqId}（1つの行に書ける要求は1つ。要求ごとに行を分ける）`,
      });
    for (const k of NAMES)
      if (notName(o[k])) invalid.push({ row, key: k, column: spec.cols[k][0], value: `${o[k]}（名前ではないので、空欄として判定する）` });
    // 追加した項目は、列があるときだけ持たせる
    const more = (...keys) => Object.fromEntries(keys.filter((k) => k in o).map((k) => [k, o[k]]));
    if (target === 'testResults')
      out.push({
        runId: o.runId || base.runId || '取込み',
        testId: o.testId,
        version: o.version || base.version || '',
        condition: o.condition ?? base.condition ?? '',
        status: normalizeStatus(o.status),
        raw: o.status || '',
        at: o.at || '',
        ...more('source'),
      });
    else if (target === 'requiredTests')
      out.push({
        testId: o.testId,
        reqId: o.reqId || '',
        title: o.title || '',
        condition: o.condition ?? base.condition ?? '',
        polarity: o.polarity || '',
        basis: o.basis || '',
        critical: 'critical' in o ? o.critical === true : ({ true: true, false: false }[base.critical] ?? ''),
        ...more('basisRef', 'expectedBy', 'expectedAt', 'reqVersion', 'quality', 'technique'),
      });
    else if (target === 'requirements')
      out.push({
        id: o.id || tempId('REQ', { text: o.text }),
        text: o.text,
        source: o.source || base.source || '',
        version: o.version || '',
        approvedBy: o.approvedBy || '',
        critical: 'critical' in o ? o.critical === true : ({ true: true, false: false }[base.critical] ?? ''),
        ...more('pairReqIds', 'pairReason'),
      });
    else if (target === 'defects')
      out.push({
        id: o.id || tempId('BUG', { title: o.title }),
        title: o.title,
        severity:
          SEVERITY.find(([, re]) =>
            re.test(
              String(o.severity || '')
                .normalize('NFKC')
                .trim(),
            ),
          )?.[0] || '',
        raw: o.severity || '',
        status: doneOf(o.status, base),
        ...closingFrom(o, base),
        ...more('testId', 'reqId', 'changeId', 'escaped', 'matured', 'closeReason', 'closedBy'),
      });
    else if (spec.base) {
      const x = spec.base(n, base);
      if (x.id && !has(o.id)) x.id = tempId(x.id.replace(/-N\d+$/, ''), o);
      out.push(
        Object.entries(o)
          .filter(([k, v]) => k !== 'id' || has(v))
          .reduce((y, [k, v]) => {
            const [g, sub] = k.split('.');
            return { ...y, [g]: sub ? { ...y[g], [sub]: v } : v };
          }, x),
      );
    } else {
      if (ratio && has(o.probability)) o.probability = Number((o.probability * 100).toFixed(6));
      if (target === 'issues') o.status = doneOf(o.status, base);
      if (target === 'aiRuns') {
        o.blocked = o.result === 'denied';
        o.result ??= 'unknown';
      }
      out.push({
        ...(target === 'risks' && !('intolerable' in o) ? { intolerable: { true: true, false: false }[base.intolerable] ?? '' } : {}),
        id: has(o.id) ? o.id : tempId({ issues: 'IS', risks: 'RK' }[target] || 'AI', o),
        ...Object.fromEntries(Object.entries(o).filter(([k, v]) => k !== 'id' || has(v))),
      });
    }
    // 空欄の列が登録済みの値を消すときは知らせる。消すと判定が良い側へ動く項目は、元の値を残す
    const mine = rowKey(target)(out.at(-1));
    const same = has(mine) ? olds.filter((y) => rowKey(target)(y) === mine) : [];
    const before = same[0];
    // 登録済みの同じ番号の行どうしで内容が違うと、どちらを直す行か決められない。1件にまとめると片方の記録が消える
    if (same.some((y) => !sameRow(y, before))) {
      out.pop();
      twins.push({ row, id: mine });
      return;
    }
    for (const k of before ? Object.keys(spec.cols) : []) {
      const was = at(before, k);
      if (!(mapping[k] >= 0) || mapping[k] === '' || has(String(r[mapping[k]] ?? '')) || !filled(was)) continue;
      const marked = MARKED.includes(k) && was === true;
      if (!marked && !KEEP[target]?.includes(k)) {
        if (!sameValue(at(out.at(-1), k), was)) cleared.push({ row, key: k, column: spec.cols[k][0], was });
        continue;
      }
      out[out.length - 1] = put(out.at(-1), k.split('.'), was);
      invalid.push({
        row,
        key: k,
        column: spec.cols[k][0],
        value: `空欄（登録済みの「${shown(was)}」を残す。変えるときは「${marked ? 'いいえ' : 'なし'}」と書く）`,
      });
    }
  });
  return {
    items: out,
    skipped,
    dropped,
    breaks,
    solved,
    ratio,
    invalid,
    cleared,
    twins,
    unknown: target === 'testResults' ? out.filter((x) => x.status === 'unknown').length : 0,
  };
}
// 文章から要求の候補を取り出す。見出しと短い行は候補にしない
export function extractRequirements(lines, source, from = 1) {
  let n = from;
  return lines
    .map((l) => (typeof l === 'string' ? { text: l } : l))
    .filter((l) => !l.heading && l.text.length >= 6 && /[。.）)]$|する|できる|ない|こと|ます|べき/.test(l.text))
    .map((l) => {
      const id = l.text.match(/^((?:REQ|FR|NFR|UC|要求|要件)[-_ ]?\d+(?:[-.]\d+)*)[\s:：.、）)]*/i);
      return {
        id: id ? id[1] : `REQ-D${String(n++).padStart(2, '0')}`,
        text: id ? l.text.slice(id[0].length) : l.text,
        source,
        version: '',
        approvedBy: '',
        critical: '',
      };
    });
}
const starts = (nos) => nos.map((n, i) => (i > 0 && n - nos[i - 1] > 1 ? i : 0)).filter(Boolean);
// 集計などの小さな表は、前の表の見出しと同じ語で始まる
const smallHead = (row, head) => {
  const l = row.map(norm).filter(Boolean);
  const h = head.map(norm).filter(Boolean);
  return l.length >= 2 && l.length < h.length && h.includes(l[0]) && l.every((x) => !/^[\d.,%]+$/.test(x));
};
const guessed = (rows, near = 15) => {
  const g = guessTable(joinHeader(rows));
  return g && g.headerRow < near && (g.target || g.rivals.length) ? g : null;
};
/** 1つのシートに縦や横に並んだ表を分ける。分けるのは、空行・空列の先に、別の表と分かる見出しがあるときだけ。 */
export function splitTables({ rows, nos }) {
  const cuts = [0];
  for (const [i, s] of starts(nos).entries()) {
    const end = starts(nos)[i + 1] ?? rows.length;
    const own = joinHeader(rows.slice(cuts.at(-1), s));
    const before = guessed(own);
    if (before && end - s > 1 && (guessed(rows.slice(s, end), 3) || smallHead(rows[s], own[before.headerRow]))) cuts.push(s);
  }
  const down = cuts.map((s, i) => ({ rows: rows.slice(s, cuts[i + 1]), nos: nos.slice(s, cuts[i + 1]) }));
  return down.flatMap((b) => {
    const from = guessTable(joinHeader(b.rows))?.headerRow ?? 0;
    const width = Math.max(...b.rows.map((r) => r.length));
    const used = Array.from({ length: width }, (_, j) => b.rows.slice(from).some((r) => has(r[j])));
    const spans2 = [];
    used.forEach((u, j) => {
      if (u && !used[j - 1]) spans2.push([j, j + 1]);
      else if (u) spans2[spans2.length - 1] = [spans2.at(-1)[0], j + 1];
    });
    if (spans2.length < 2) return [b];
    const parts = spans2.map(([x, y]) => {
      const l = b.rows.map((r, i) => [r.slice(x, y), b.nos[i]]).filter(([r]) => r.some(has));
      return { rows: l.map(([r]) => r), nos: l.map(([, n]) => n), left: x };
    });
    return parts.every((x) => x.rows.length > 1 && guessed(x.rows)) ? parts : [b];
  });
}
const CODE = /\.(js|mjs|cjs|ts|tsx|jsx|py|java|kt|go|rb|php|cs|c|cc|cpp|h|rs|swift|sql|sh|yml|yaml|vue)$/i;
const tab = (label, all, more = {}) => {
  const rows = joinHeader(all);
  return { label, rows, guess: guessTable(rows), ...more };
};
// 製品の書出しは種別ごとの表に分ける
const byProduct = (label, rows, nos) =>
  productTables(rows, nos)?.map(({ part, ...t }) => ({
    label: `${label}（${part}）`,
    part,
    product: t.guess.product,
    ...(t.guess.hint ? { hint: t.guess.hint } : {}),
    ...t,
  }));
const sheetTabs = ({ name, rows, nos, hidden }) => {
  const made = byProduct(name, rows, nos);
  if (made) return made;
  const parts = splitTables({ rows, nos });
  return parts.map((b, i) => {
    const t = tab(parts.length > 1 ? `${name}（${i + 1}つ目の表）` : name, b.rows, { nos: b.nos });
    const left = b.left || 0;
    const head = t.rows[t.guess?.headerRow ?? 0] || [];
    const note = {
      rows: hidden.rows.filter((n) => b.nos.includes(n)),
      cols: hidden.cols.filter((j) => j >= left && j < left + head.length).map((j) => String(head[j - left] || `${j + 1}列目`)),
    };
    return note.rows.length || note.cols.length ? { ...t, hidden: note } : t;
  });
};
const wordTabs = (d) => d.tables.filter((t) => t.length > 1).map((t, i) => tab(`表${i + 1}`, t));
const isHeader = (row) => {
  const g = guessTable([row]);
  return !!(g && (g.target || g.rivals.length));
};
/** PDFの表。ページの境で分けた表に見出しがなければ、前の表の見出しを補い、取込み先は人に選んでもらう。spill は表の行番号。 */
const pageTabs = (d) =>
  d.tables
    .map((rows, i) => ({ rows, ...d.marks[i] }))
    .filter((t) => t.rows.length > 1 || t.split)
    .reduce((made, { rows, split, spill }, i) => {
      const prev = made.at(-1);
      const head = split === 'rows' && prev?.rows[prev.guess?.headerRow ?? 0];
      const lend = head && head.length === rows[0].length;
      const t = tab(`表${i + 1}`, lend ? [[...head], ...rows] : rows);
      return [
        ...made,
        {
          ...t,
          ...(lend ? { guess: { headerRow: 0, target: '', mapping: {}, rivals: [] } } : {}),
          ...(split ? { split: lend ? 'rows' : 'head' } : {}),
          ...(spill.length ? { spill: [...new Set(spill)].sort((a, b) => a - b).map((r) => r + (lend ? 2 : 1)) } : {}),
        },
      ];
    }, []);
// 旧形式とPDFを読む。どこかで想定外の壊れ方をしていても、理由を示して断る
const legacy = (parse, bytes) => {
  try {
    return parse(bytes);
  } catch (e) {
    throw new ImportError(e instanceof LegacyError ? e.message : 'ファイルの中身を読めない。壊れている可能性がある。');
  }
};
/** ファイルを読み、取込み候補を返す。案件データは変更しない。 */
export async function readFile(name, bytes) {
  if (bytes.length > MAX_BYTES) throw new ImportError('20MBを超えるファイルは読み込めない。');
  if (!bytes.length) throw new ImportError('ファイルが空。');
  const ext = name.toLowerCase().match(/\.[a-z0-9]+$/)?.[0] || '';
  const zipped = bytes[0] === 0x50 && bytes[1] === 0x4b; // 中身が新しい形式で、拡張子だけが古い
  if (['.xlsx', '.xlsm', '.xls'].includes(ext)) {
    const s = ext === '.xls' && !zipped ? legacy(parseXls, bytes) : await parseXlsx(bytes);
    if (!s.length) throw new ImportError('値の入ったシートがない。');
    return { kind: 'table', name, tables: s.flatMap(sheetTabs) };
  }
  if (['.docx', '.doc', '.pdf'].includes(ext)) {
    const old = ext === '.pdf' ? (b) => parsePdf(b, isHeader) : ext === '.doc' && !zipped && parseDoc;
    const d = old ? legacy(old, bytes) : await parseDocx(bytes);
    return { kind: 'document', name, lines: d.lines, tables: d.marks ? pageTabs(d) : wordTabs(d) };
  }
  if (/^\.(png|jpe?g|gif|zip|pptx?|exe|mp4)$/.test(ext)) throw new ImportError(`${ext}形式には対応していない。`);
  const text = decodeText(bytes);
  return readText(name, text, ext);
}
export function readText(name, text, ext = '') {
  if (CODE.test(name)) return { kind: 'source', name, text };
  if (ext === '.json' || (!ext && /^\s*[[{]/.test(text))) return readJson(name, text);
  if (ext === '.xml' || (!ext && /^\s*<\?xml|^\s*<testsuite/.test(text))) {
    parseJunit(text);
    return { kind: 'junit', name, text };
  }
  if (ext === '.csv' || ext === '.tsv') {
    const rows = parseCsv(text);
    if (rows.length < 2) throw new ImportError('見出し行とデータ行が必要。');
    return { kind: 'table', name, tables: byProduct(name, rows) || [tab(name, rows)] };
  }
  if (['.md', '.markdown', '.txt', ''].includes(ext)) {
    if (!ext) {
      const rows = parseCsv(text);
      const made = rows.length > 1 && byProduct(name, rows);
      if (made) return { kind: 'table', name, tables: made };
      const g = rows.length > 1 && guessTable(rows);
      if (g) return { kind: 'table', name, tables: [{ label: name, rows, guess: g }] };
    }
    const d = parseMarkdown(text);
    return { kind: 'document', name, lines: d.lines, tables: wordTabs(d) };
  }
  throw new ImportError(`${ext || name}形式には対応していない。`);
}
const LISTS = [
  'requirements',
  'designs',
  'changes',
  'requiredTests',
  'testResults',
  'exemptions',
  'repeats',
  'defects',
  'aiRuns',
  'controls',
  'controlTests',
  'risks',
  'issues',
  'vendors',
  'people',
  'roleNeeds',
  'sourceFindings',
  'aiFindings',
  'samples',
  'capacityTypes',
  'scheduleTypes',
  'wbs',
  'testSlots',
];
const ROW_LISTS = new Set([
  ...LISTS,
  'metrics.queue',
  'vendors.*.deliverables',
  'release.residualRisks',
  'release.decisions',
  'decisionLog',
  'aiBrief.decisions',
  'requiredBaseline.items',
  'requiredBaseline.log',
  'denyChoices',
  'aiQuality.evaluations',
  'aiQuality.evaluations.*.metrics',
]);
const VALUE_LISTS = new Set([
  'requiredBaseline.log.*.changes',
  'designs.*.reqIds',
  'changes.*.reqIds',
  'changes.*.aiRunIds',
  'mutation.criticalSurvived',
  'repeats.*.results',
  'aiPolicy.allowedTools',
  'aiPolicy.allowedModels',
  'aiPolicy.allowedOps',
  'aiPolicy.allowedDest',
  'aiPolicy.allowedData',
  'aiPolicy.allowedUsers',
  'aiPolicy.allowedCompanies',
  'metrics.leadTimes',
  'metrics.dora.leadHours',
  'metrics.dora.recoveryHours',
  'vendors.*.contract.tools',
  'vendors.*.contract.approvedSubs',
  'vendors.*.declared.tools',
  'vendors.*.subs',
  'people.*.assigned',
  'aiBrief.unknowns',
  'aiFindings.*.refs',
  'requirements.*.pairReqIds',
  'release.residualRisks.*.refs',
  'wbs.*.deps',
  'scheduleTypes.*.weekly',
]);
const MAPS = new Set([
  'project',
  'diagnosis',
  'diagnosis.answers',
  'gates',
  'gates.*',
  'harness',
  'harness.*',
  'metrics',
  'metrics.progress',
  'metrics.escaped',
  'metrics.cost',
  'metrics.cost.before',
  'metrics.cost.after',
  'metrics.aiCost',
  'metrics.breakeven',
  'metrics.dora',
  'release',
  'release.decision',
  'findingStatus',
  'findingStatus.*',
  'mutation',
  'aiPolicy',
  'trend',
  'trend.before',
  'trend.after',
  'capacity',
  'schedule',
  'budget',
  'aiBrief',
  'vendors.*.contract',
  'vendors.*.declared',
  'people.*.levels',
  'people.*.hours',
  'people.*.assess',
  'people.*.assess.*',
  'requiredBaseline',
  'vendors.*.actual',
  'metrics.slo',
  'metrics.expansion',
  'thresholds',
  'thresholds.*',
  'declarations',
  'declarations.*',
  'aiQuality',
]);
const NUMERIC =
  /^(mutation\.(planned|buildFail|equivalent|detected|survived|undetermined|threshold)|metrics\.(queueOpening|queue\.\*\.(newReq|rereq|judged|cancelled)|(progress|escaped|cost\.(before|after)|breakeven|dora|aiCost)\.(?!unit$|leadHours$|recoveryHours$)\w+)|(trend\.(before|after)|capacity|schedule|budget)\.(?!unit$)\w+|aiPolicy\.max\w+|risks\.\*\.(probability|avoidable|mitigation)|aiRuns\.\*\.(minutes|cost)|roleNeeds\.\*\.(requiredLevel|hours)|samples\.\*\.(trials|failures|allowRate)|capacityTypes\.\*\.(items|hoursPerItem|hours)|scheduleTypes\.\*\.remaining|wbs\.\*\.days|testSlots\.\*\.(start|readyBy)|people\.\*\.weeklyHours|vendors\.\*\.(contract|actual)\.retentionDays|people\.\*\.(levels|hours)\.\w+)$/;
const FREE = new Set(['gates', 'harness', 'findingStatus', 'people.*.assess', 'thresholds', 'declarations']);
const isObj = (v) => v !== null && typeof v === 'object';
const checkShape = (v, key, label) => {
  const bad = (why) => {
    throw new ImportError(`案件データの ${label} ${why}`);
  };
  if (v === undefined || v === null) return;
  if (ROW_LISTS.has(key)) {
    if (!Array.isArray(v)) bad('が一覧の形式になっていない。');
    v.forEach((x, i) => {
      if (!isObj(x) || Array.isArray(x)) bad(`の ${i + 1}行目が空か、形式が違う。`);
      for (const k of Object.keys(x)) checkShape(x[k], `${key}.*.${k}`, `${label} ${i + 1}行目の ${k}`);
    });
  } else if (VALUE_LISTS.has(key)) {
    if (!Array.isArray(v) || v.some(isObj)) bad('が値の一覧になっていない。');
  } else if (MAPS.has(key)) {
    if (!isObj(v) || Array.isArray(v)) bad('の形式が違う。');
    for (const k of Object.keys(v)) checkShape(v[k], FREE.has(key) ? `${key}.*` : `${key}.${k}`, `${label}.${k}`);
  } else if (isObj(v)) bad('は1つの値で書く。');
  else if (NUMERIC.test(key) && v !== '' && !Number.isFinite(Number(v))) bad(`が数値ではない（${String(v).slice(0, 20)}）。`);
};
const ROW_ID = {
  requiredTests: 'testId',
  testResults: 'testId',
  requirements: 'id',
  designs: 'id',
  changes: 'id',
  defects: 'id',
  aiRuns: 'id',
  vendors: 'id',
  people: 'id',
  risks: 'id',
  issues: 'id',
  samples: 'id',
  capacityTypes: 'name',
  scheduleTypes: 'name',
  wbs: 'id',
  testSlots: 'id',
};
/** 案件データの形式を調べる。strict は取込み時に使い、行を特定するIDの欠落も断る。 */
export function checkProject(j, strict = false) {
  if (!j || typeof j !== 'object' || Array.isArray(j)) throw new ImportError('案件データの形式ではない。');
  if (!isObj(j.project) || !has(j.project.name)) throw new ImportError('案件データに案件名（project.name）がない。');
  for (const k of Object.keys(j)) if (ROW_LISTS.has(k) || MAPS.has(k)) checkShape(j[k], k, k);
  if (strict)
    for (const [k, id] of Object.entries(ROW_ID))
      (j[k] || []).forEach((x, i) => {
        if (!has(x[id])) throw new ImportError(`案件データの ${k} ${i + 1}行目に ${id} がない。`);
      });
  return j;
}
// ---- 事例の書出しと読込み ----
export const CASES = 'aidd-cases/1';
const CASE_KEYS = ['id', 'title', 'cause', 'measure', 'section', 'tags', 'rules'];
const plainCase = (k) =>
  Object.fromEntries(CASE_KEYS.map((x) => [x, ['tags', 'rules'].includes(x) ? (k[x] || []).map(String) : String(k[x] ?? '').trim()]));
/** 事例の一覧を調べ、使える行と、理由を付けて断る行に分ける。 */
export function checkCases(j) {
  if (!Array.isArray(j.cases)) throw new ImportError('事例データに一覧（cases）がない。');
  const rows = j.cases.map((k, i) => {
    const no = (why) => ({ row: i + 1, why });
    if (!isObj(k) || Array.isArray(k)) return no('行が空か、形式が違う');
    if (['title', 'cause', 'measure', 'id', 'section'].some((x) => isObj(k[x]))) return no('題名・原因・対策・番号のどれかが1つの値でない');
    if (!has(k.title) || !has(k.measure)) return no('題名か対策が空欄');
    if (['tags', 'rules'].some((x) => k[x] !== undefined && k[x] !== null && (!Array.isArray(k[x]) || k[x].some(isObj))))
      return no('分類か規則が値の一覧でない');
    return { row: i + 1, item: plainCase(k) };
  });
  return { cases: rows.filter((x) => x.item).map((x) => x.item), refused: rows.filter((x) => x.why) };
}
export const exportCases = (cases) => ({ schema: CASES, cases: cases.map(plainCase) });
/** 読み込んだ事例を足す。同じ番号で同じ内容の行は飛ばし、内容が違えば新しい番号を付ける。reserved は同梱の事例の番号。 */
/** avoid は、台帳が参照している番号。付け直すときに使わない。 */
export function mergeCases(own, incoming, reserved = [], avoid = []) {
  const key = (k) => JSON.stringify({ ...plainCase(k), id: '' });
  const next = (used) => {
    let i = 1;
    const id = () => `KB-U${String(i).padStart(2, '0')}`;
    while (used.has(id())) i += 1;
    return id();
  };
  return incoming.reduce(
    (o, k) => {
      // 前に番号を付け直して足した行も、同じ内容なら飛ばす
      if (o.cases.some((x) => key(x) === key(k))) return { ...o, skipped: o.skipped + 1 };
      const used = new Set([...reserved, ...o.cases.map((x) => x.id)]);
      // 台帳が参照している番号は、別の事例に使わない
      const moved = !has(k.id) || used.has(k.id) || avoid.includes(k.id);
      return {
        cases: [...o.cases, { ...k, id: moved ? next(new Set([...used, ...avoid])) : k.id }],
        added: o.added + 1,
        skipped: o.skipped,
        moved: o.moved + (moved && has(k.id) ? 1 : 0),
      };
    },
    { cases: own, added: 0, skipped: 0, moved: 0 },
  );
}
function readJson(name, text) {
  let j;
  try {
    j = JSON.parse(text);
  } catch (e) {
    throw new ImportError(`JSONとして読めない（${String(e.message).slice(0, 80)}）。`);
  }
  if (['aidd-findings/1', 'aidd-findings/2'].includes(j?.schema)) {
    if (
      !Array.isArray(j.findings) ||
      j.findings.some((f) => !f || typeof f !== 'object' || !has(f.title) || !['Critical', 'High', 'Medium', 'Low'].includes(f.severity))
    )
      throw new ImportError('AI所見データに件名か重大度のない所見がある。');
    return { kind: 'findings', name, data: j };
  }
  if (j?.schema === PRESETS) return { kind: 'maps', name, ...readPresets(j, IMPORTS) };
  if (j?.schema === 'aidd-backup/1')
    throw new ImportError('一括の控えのファイル。「案件データ」の画面にある「一括の控えから戻す」で選ぶ。');
  if (j?.schema === CASES) return { kind: 'cases', name, ...checkCases(j) };
  if (j?.schema === 'aidd-assurance/1') return { kind: 'project', name, projects: [checkProject(j, true)] };
  if (Array.isArray(j) && j.length && j.every((x) => x?.schema === 'aidd-assurance/1'))
    return { kind: 'project', name, projects: j.map((x) => checkProject(x, true)) };
  if (Array.isArray(j) && j.length && j.every((x) => x && typeof x === 'object' && !Array.isArray(x))) {
    const keys = [...new Set(j.flatMap(Object.keys))];
    const rows = [
      keys,
      ...j.map((x) => keys.map((k) => (typeof x[k] === 'object' && x[k] !== null ? JSON.stringify(x[k]) : String(x[k] ?? '')))),
    ];
    const guess = guessTable(rows);
    if (guess) return { kind: 'table', name, tables: [{ label: name, rows, guess }] };
  }
  throw new ImportError('このJSONの形式には対応していない。案件データ、AI所見データ、試験結果の一覧のいずれかを使う。');
}

// ---- 書出し ----
// 表計算ソフトが式として実行する先頭文字は、文字列として扱わせる
const guardCell = (v) => {
  const s = String(v ?? '');
  return /^[=+\-@\t\r]/.test(s) && !/^-?\d+(\.\d+)?$/.test(s) ? `'${s}` : s;
};
export const toCsv = (rows) =>
  `\uFEFF${rows
    .map((r) =>
      r
        .map((c) => {
          const s = guardCell(c);
          return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
        })
        .join(','),
    )
    .join('\r\n')}\r\n`;
const colName = (i) => (i < 26 ? '' : String.fromCharCode(64 + Math.floor(i / 26))) + String.fromCharCode(65 + (i % 26));
export function toXlsx(sheets) {
  const NS = 'http://schemas.openxmlformats.org';
  const HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
  const names = sheets.map((s, i) => s.name.replace(/[\\/?*[\]:]/g, ' ').slice(0, 31) || `Sheet${i + 1}`);
  const sheet = (rows) =>
    `${HEAD}<worksheet xmlns="${NS}/spreadsheetml/2006/main"><sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews><cols>${rows[0].map((_, i) => `<col min="${i + 1}" max="${i + 1}" width="${Math.min(60, Math.max(10, ...rows.slice(0, 60).map((r) => [...String(r[i] ?? '')].reduce((n, c) => n + (c.charCodeAt(0) > 255 ? 2 : 1), 0) + 2)))}" customWidth="1"/>`).join('')}</cols><sheetData>${rows.map((r, y) => `<row r="${y + 1}">${r.map((c, x) => (typeof c === 'number' && Number.isFinite(c) ? `<c r="${colName(x)}${y + 1}" s="${y ? 0 : 1}"><v>${c}</v></c>` : `<c r="${colName(x)}${y + 1}" s="${y ? 2 : 1}" t="inlineStr"><is><t xml:space="preserve">${xesc(c)}</t></is></c>`)).join('')}</row>`).join('')}</sheetData></worksheet>`;
  return zip([
    [
      '[Content_Types].xml',
      `${HEAD}<Types xmlns="${NS}/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>${sheets.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('')}</Types>`,
    ],
    [
      '_rels/.rels',
      `${HEAD}<Relationships xmlns="${NS}/package/2006/relationships"><Relationship Id="rId1" Type="${NS}/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
    ],
    [
      'xl/workbook.xml',
      `${HEAD}<workbook xmlns="${NS}/spreadsheetml/2006/main" xmlns:r="${NS}/officeDocument/2006/relationships"><sheets>${names.map((n, i) => `<sheet name="${xesc(n)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('')}</sheets></workbook>`,
    ],
    [
      'xl/_rels/workbook.xml.rels',
      `${HEAD}<Relationships xmlns="${NS}/package/2006/relationships">${sheets.map((_, i) => `<Relationship Id="rId${i + 1}" Type="${NS}/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('')}<Relationship Id="rId${sheets.length + 1}" Type="${NS}/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`,
    ],
    [
      'xl/styles.xml',
      `${HEAD}<styleSheet xmlns="${NS}/spreadsheetml/2006/main"><fonts count="2"><font><sz val="10"/><name val="Yu Gothic"/></font><font><b/><sz val="10"/><name val="Yu Gothic"/></font></fonts><fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FFDCE6F0"/></patternFill></fill></fills><borders count="1"><border/></borders><cellStyleXfs count="1"><xf/></cellStyleXfs><cellXfs count="3"><xf fontId="0"/><xf fontId="1" fillId="2" applyFont="1" applyFill="1"/><xf fontId="0" applyAlignment="1"><alignment vertical="top" wrapText="1"/></xf></cellXfs></styleSheet>`,
    ],
    ...sheets.map((s, i) => [`xl/worksheets/sheet${i + 1}.xml`, sheet(s.rows)]),
  ]);
}
export function toDocx(md) {
  const W = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
  const HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
  const run = (t, b) =>
    t
      .split('**')
      .map((s, i) => (s ? `<w:r><w:rPr>${b || i % 2 ? '<w:b/>' : ''}</w:rPr><w:t xml:space="preserve">${xesc(s)}</w:t></w:r>` : ''))
      .join('');
  const para = (t, st, b) => `<w:p>${st ? `<w:pPr><w:pStyle w:val="${st}"/></w:pPr>` : ''}${run(t, b)}</w:p>`;
  const body = mdBlocks(md)
    .map((b) =>
      b.t === 'break'
        ? '<w:p><w:r><w:br w:type="page"/></w:r></w:p>'
        : b.t === 'h'
          ? para(b.x, `Heading${b.n}`)
          : b.t === 'li'
            ? b.items.map((i) => para(`・${i}`, 'List')).join('')
            : b.t === 'p'
              ? para(b.x)
              : `<w:tbl><w:tblPr><w:tblW w:w="5000" w:type="pct"/><w:tblBorders>${['top', 'left', 'bottom', 'right', 'insideH', 'insideV'].map((s) => `<w:${s} w:val="single" w:sz="4" w:color="A6B0BA"/>`).join('')}</w:tblBorders></w:tblPr><w:tblGrid>${b.rows[0].map(() => '<w:gridCol/>').join('')}</w:tblGrid>${b.rows.map((r, y) => `<w:tr>${b.rows[0].map((_, x) => `<w:tc><w:tcPr>${y ? '' : '<w:shd w:val="clear" w:fill="E3EAF1"/>'}</w:tcPr>${para(r[x] ?? '', 'Cell', !y)}</w:tc>`).join('')}</w:tr>`).join('')}</w:tbl><w:p/>`,
    )
    .join('');
  const style = (id, name, sz, extra = '') =>
    `<w:style w:type="paragraph" w:styleId="${id}"><w:name w:val="${name}"/><w:pPr>${extra}</w:pPr><w:rPr>${id.startsWith('H') ? '<w:b/>' : ''}<w:sz w:val="${sz}"/></w:rPr></w:style>`;
  return zip([
    [
      '[Content_Types].xml',
      `${HEAD}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/></Types>`,
    ],
    [
      '_rels/.rels',
      `${HEAD}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>`,
    ],
    [
      'word/_rels/document.xml.rels',
      `${HEAD}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`,
    ],
    [
      'word/styles.xml',
      `${HEAD}<w:styles xmlns:w="${W}"><w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Yu Gothic" w:eastAsia="Yu Gothic" w:hAnsi="Yu Gothic"/><w:sz w:val="21"/></w:rPr></w:rPrDefault><w:pPrDefault><w:pPr><w:spacing w:after="120"/></w:pPr></w:pPrDefault></w:docDefaults>${style('Heading1', 'heading 1', 34)}${style('Heading2', 'heading 2', 26, '<w:keepNext/><w:spacing w:before="280" w:after="100"/>')}${style('Heading3', 'heading 3', 22, '<w:keepNext/>')}${style('List', 'List', 21, '<w:ind w:left="240" w:hanging="240"/>')}${style('Cell', 'Cell', 18, '<w:spacing w:after="20"/>')}</w:styles>`,
    ],
    [
      'word/document.xml',
      `${HEAD}<w:document xmlns:w="${W}"><w:body>${body}<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1134" w:right="1020" w:bottom="1134" w:left="1020"/></w:sectPr></w:body></w:document>`,
    ],
  ]);
}
export function mdBlocks(md) {
  const out = [];
  for (const l of md.split('\n')) {
    const last = out[out.length - 1];
    const h = l.match(/^(#{1,3}) (.*)/);
    if (!l.trim()) {
      out.push({ t: 'gap' });
      continue;
    }
    if (l === '<!-- pagebreak -->') out.push({ t: 'break' });
    else if (h) out.push({ t: 'h', n: h[1].length, x: h[2] });
    else if (/^\|/.test(l)) {
      const c = l
        .trim()
        .slice(1, -1)
        .split(/(?<!\\)\|/)
        .map((x) => x.replace(/\\\|/g, '|').trim());
      if (c.every((x) => /^:?-+:?$/.test(x))) continue;
      if (last?.t === 'table') last.rows.push(c);
      else out.push({ t: 'table', rows: [c] });
    } else if (/^- /.test(l)) {
      if (last?.t === 'li') last.items.push(l.slice(2));
      else out.push({ t: 'li', items: [l.slice(2)] });
    } else out.push({ t: 'p', x: l });
  }
  return out.filter((b) => b.t !== 'gap');
}
