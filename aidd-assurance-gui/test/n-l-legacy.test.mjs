// 旧形式（.xls・.doc）と PDF の取込み。期待値は、元の .xlsx・.docx を読んだ結果か、形式の仕様から決めた。
// 資料は test/fixtures/n-l/make.py で LibreOffice から作った。仕様の細部は、この中で組み立てたファイルで確かめる。
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Worker } from 'node:worker_threads';
import { deflateSync } from 'node:zlib';
import * as IO from '../src/io.js';

const load = (name) => new Uint8Array(readFileSync(new URL(`fixtures/n-l/${name}`, import.meta.url)));
const read = (name, data = load(name)) => IO.readFile(name, data);
const rowsOf = (d) => d.tables.map((t) => ({ label: t.label, rows: t.rows }));
const refuse = (name, data, reason) => assert.rejects(IO.readFile(name, data), (e) => e instanceof IO.ImportError && reason.test(e.message) && !e.message.includes('\n'), `${name} ${reason}`);
const u16 = (...n) => Buffer.from(n.flatMap((x) => [x & 255, (x >> 8) & 255]));
const u32 = (...n) => Buffer.from(Uint32Array.from(n).buffer);
const f64 = (x) => { const b = Buffer.alloc(8); b.writeDoubleLE(x); return b; };

// ---- 複合ファイルを組み立てる。4096バイト以上のストリームだけを使う ----
const cfb = (streams, change = () => {}) => {
  const S = 512; const pad = (b, n) => Buffer.concat([b, Buffer.alloc((n - (b.length % n)) % n)]);
  const all = Object.entries(streams).map(([name, b]) => ({ name, data: pad(b.length < 4096 ? Buffer.concat([b, Buffer.alloc(4096 - b.length)]) : b, S) }));
  const dirSectors = Math.ceil((all.length + 1) / 4); const body = all.reduce((n, x) => n + x.data.length / S, 0) + dirSectors;
  let fats = 1; while (fats * 128 < body + fats) fats += 1;
  const fat = Buffer.alloc(fats * S, 255); for (let i = 0; i < fats; i += 1) fat.writeUInt32LE(0xfffffffd, i * 4);
  let at = fats; const chain = (n) => { const st = at; for (let i = 0; i < n; i += 1) fat.writeUInt32LE(i + 1 < n ? at + i + 1 : 0xfffffffe, (at + i) * 4); at += n; return st; };
  const dirAt = chain(dirSectors); const dir = Buffer.alloc(dirSectors * S);
  const entry = (i, name, type, left, right, child, start, size) => { const p = i * 128; dir.write(name, p, 'utf16le'); dir.writeUInt16LE(name.length * 2 + 2, p + 64); dir[p + 66] = type; dir[p + 67] = 1; [left, right, child].forEach((x, k) => dir.writeUInt32LE(x, p + 68 + k * 4)); dir.writeUInt32LE(start, p + 116); dir.writeUInt32LE(size, p + 120); };
  const NO = 0xffffffff; entry(0, 'Root Entry', 5, NO, NO, 1, 0xfffffffe, 0);
  all.forEach((x, i) => entry(i + 1, x.name, 2, NO, i + 1 < all.length ? i + 2 : NO, NO, chain(x.data.length / S), x.data.length));
  const head = Buffer.alloc(S, 0); Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]).copy(head); head.writeUInt16LE(3, 26); head.writeUInt16LE(0xfffe, 28); head.writeUInt16LE(9, 30); head.writeUInt16LE(6, 32);
  head.writeUInt32LE(fats, 44); head.writeUInt32LE(dirAt, 48); head.writeUInt32LE(4096, 56); head.writeUInt32LE(0xfffffffe, 60); head.writeUInt32LE(0xfffffffe, 68);
  for (let i = 0; i < 109; i += 1) head.writeUInt32LE(i < fats ? i : NO, 76 + i * 4);
  const parts = { head, fat, dir, dirAt }; change(parts);
  return new Uint8Array(Buffer.concat([head, fat, dir, ...all.map((x) => x.data)]));
};
const rec = (id, ...b) => { const d = Buffer.concat(b.map((x) => Buffer.from(x))); return Buffer.concat([u16(id, d.length), d]); };
const BOF = (dt) => rec(0x809, u16(0x600, dt, 0, 0), u32(0, 0)); const EOF = rec(0x0a);
/** シートの中身（レコード）からブックを作る。 */
const biff = (sheets, globals = [], { change, at = (x) => x } = {}) => {
  const names = sheets.map(([n]) => n); const bounds = (pos) => names.map((n, i) => rec(0x85, u32(at(pos[i], i)), [0, 0, n.length, 1], Buffer.from(n, 'utf16le')));
  const front = (pos) => Buffer.concat([BOF(5), ...globals, ...bounds(pos), EOF]);
  let p = front(names.map(() => 0)).length; const bodies = sheets.map(([, ...r]) => Buffer.concat([BOF(0x10), ...r, EOF])); const pos = bodies.map((b) => { const s = p; p += b.length; return s; });
  return cfb({ Workbook: Buffer.concat([front(pos), ...bodies]) }, change);
};
const label = (r, c, s) => rec(0x204, u16(r, c, 0, s.length), [1], Buffer.from(s, 'utf16le'));

// ---- PDFを組み立てる ----
const latin = (s) => Buffer.from(s, 'latin1');
const pdf = (objects, { trailer = '/Root 1 0 R', xref = true, tail = '' } = {}) => {
  let out = latin('%PDF-1.7\n'); const pos = [];
  objects.forEach((o, i) => { pos.push(out.length); out = Buffer.concat([out, latin(`${i + 1} 0 obj\n`), Buffer.isBuffer(o) ? o : latin(o), latin('\nendobj\n')]); });
  if (!xref) return new Uint8Array(Buffer.concat([out, latin(tail)]));
  const at = out.length; const table = pos.map((p) => `${String(p).padStart(10, '0')} 00000 n \n`).join('');
  return new Uint8Array(Buffer.concat([out, latin(`xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${table}trailer\n<< /Size ${objects.length + 1} ${trailer} >>\nstartxref\n${at}\n%%EOF\n`)]));
};
const stream = (d, dict = '') => { const b = Buffer.isBuffer(d) ? d : latin(d); return Buffer.concat([latin(`<< /Length ${b.length} ${dict} >>\nstream\n`), b, latin('\nendstream')]); };
const FONT = '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>';
const page = (content, { dict = '', font = FONT, res = '', more = [], options } = {}) =>
  pdf(['<< /Type /Catalog /Pages 2 0 R >>', '<< /Type /Pages /Kids [3 0 R] /Count 1 >>', `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 600 800] /Contents 5 0 R /Resources << /Font << /F 4 0 R >> ${res} >> >>`, font, stream(content, dict), ...more], options);
const say = (s, y = 700) => `BT /F 12 Tf 72 ${y} Td (${s}) Tj ET\n`;

// ==== 元のファイルとの一致 ====
test('N11: .xls は、元の .xlsx と同じ表になる（日本語・日付・数値・百分率・真偽・誤り・数式・結合・複数シート）', async () => {
  const [a, b] = [await read('book.xlsx'), await read('book.xls')];
  assert.equal(b.kind, 'table'); assert.deepEqual(b.tables, a.tables); assert.equal(b.tables.length, 4);
  assert.deepEqual(b.tables[0].rows[0], Array(4).fill('必須試験の一覧（架空）')); assert.equal(b.tables[0].rows[2][1], '予約照会 𠮷田様');
  assert.deepEqual(b.tables[2].rows[1], ['接続先の停止', '30%', '8', '40.25', 'TRUE']);
  assert.deepEqual(b.tables[3].rows.slice(1), [['合計', '3.5', 'あい', '#DIV/0!'], ['真偽', 'TRUE', '長い長い長い長い長い', '#N/A']]);
  const t = b.tables[1]; const { items } = IO.mapRows(t.rows.slice(1), 'testResults', t.guess.mapping, { headerRow: 0, header: t.rows[0] });
  assert.deepEqual(items.map((x) => [x.testId, x.status, x.version, x.at]), [['T01', 'pass', 'APP-17', '2026-04-06'], ['T02', 'fail', 'APP-17', '2026-04-07']]);
});
test('N11: .xls の共有文字列が続きのレコードをまたいでも、400行が元の .xlsx と一致する', async () => {
  const [a, b] = [await read('long.xlsx'), await read('long.xls')]; assert.equal(b.tables[0].rows.length, 401); assert.deepEqual(b.tables, a.tables);
});
test('N11: .doc は、元の .docx と同じ段落・見出し・表（結合・セル内の段落・空のセル）になる', async () => {
  const [a, b] = [await read('document.docx'), await read('document.doc')];
  assert.equal(b.kind, 'document'); assert.deepEqual(b.lines, a.lines); assert.deepEqual(b.tables, a.tables);
  assert.deepEqual([b.lines.filter((l) => l.heading).length, b.tables.length], [2, 2]); assert.deepEqual(b.tables[0].rows.at(-1), ['BUG-93', '二つの段落\nの件名', 'Low']);
});
test('N11: PDF は、元の .docx と同じ段落・見出し・表になり、折り返した文がつながる', async () => {
  const [a, b] = [await read('document.docx'), await read('document.pdf')]; assert.equal(b.kind, 'document'); assert.deepEqual(b.lines, a.lines); assert.deepEqual(b.tables, a.tables);
  assert.deepEqual(IO.extractRequirements(b.lines, 'x').map((r) => r.text), IO.extractRequirements(a.lines, 'x').map((r) => r.text));
});
test('N11: PDF は、罫線のある表とない表のどちらも、元の .xlsx と同じ行と列になる', async () => {
  const [a, b] = [await read('book.xlsx'), await read('book.pdf')]; const want = rowsOf(a).map((t) => t.rows);
  want[1] = want[1].map((r) => r.map((x) => ({ 46118: '2026-04-06', 46119: '2026-04-07' })[x] ?? x)); // PDFには画面に見える日付が入る
  assert.deepEqual(b.tables.map((t) => t.rows), want); assert.deepEqual(b.tables.map((t) => t.guess?.target), a.tables.map((t) => t.guess?.target));
});
test('N11: PDF のページをまたぐ表は1つにつながり、繰り返した見出しの行は1回だけになる', async () => {
  const [a, b] = [await read('long.xlsx'), await read('long.pdf')]; assert.equal(b.tables.length, 1);
  assert.deepEqual(b.tables[0].rows, a.tables[0].rows.map((r) => r.map((x) => x.trim())));
});

// ==== .xls の仕様 ====
test('N11: .xls の共有文字列が文字の途中で切れ、続きで圧縮の有無が変わっても読む', async () => {
  const sst = [rec(0xfc, u32(3, 3), u16(4), [0], latin('ABCD'), u16(6), [1], Buffer.from('あい', 'utf16le')), rec(0x3c, [0], latin('xy')), rec(0x3c, [1], Buffer.from('うえ', 'utf16le'), u16(2), [1 | 8 | 4], u16(1), u32(4), Buffer.from('漢字', 'utf16le')), rec(0x3c, u16(0, 0), [1, 2, 3, 4])];
  const s = (c, i) => rec(0xfd, u16(0, c, 0), u32(i));
  const d = await read('a.xls', biff([['表', s(0, 0), s(1, 1), s(2, 2)]], sst)); assert.deepEqual(d.tables[0].rows, [['ABCD', 'あいxyうえ', '漢字']]);
});
test('N11: .xls の数値（RK・MULRK）・1904年基準の日付・誤り・真偽・書式つき文字列・文字の数式を読む', async () => {
  const xf = (f) => rec(0xe0, u16(0, f), Buffer.alloc(16)); const rk = (n) => { const b = Buffer.alloc(4); b.writeInt32LE(n); return b; };
  const globals = [rec(0x22, u16(1)), rec(0x41e, u16(200, 10), [0], latin('yyyy/mm/dd')), xf(0), xf(200), xf(10)];
  const d = await read('a.xls', biff([['表',
    rec(0x27e, u16(0, 0, 0), rk((1234 << 2) | 2)), rec(0x27e, u16(0, 1, 0), rk((-150 << 2) | 3)), rec(0xbd, u16(0, 2), u16(0), rk((7 << 2) | 2), u16(2), rk((25 << 2) | 3), u16(3)), rec(0x203, u16(0, 4, 1), f64(44656)),
    rec(0x205, u16(1, 0, 0), [1, 0]), rec(0x205, u16(1, 1, 0), [42, 1]), rec(0xd6, u16(1, 2, 0, 2), [1], Buffer.from('朱書', 'utf16le'), u16(0)), rec(0x06, u16(1, 3, 0), [0, 0, 0, 0, 0, 0, 255, 255], u16(0), u32(0), u16(0)), rec(0x207, u16(2), [1], Buffer.from('結果', 'utf16le')), rec(0x06, u16(1, 4, 0), f64(0.1), u16(0), u32(0), u16(0))]], globals));
  assert.deepEqual(d.tables[0].rows, [['1234', '-1.5', '7', '25%', '46118'], ['TRUE', '#N/A', '朱書', '結果', '0.1']]);
});

// ==== .doc の仕様 ====
test('N11: .doc の圧縮した断片と日本語の断片がまじっても、本文だけを順に読む。変更履歴で削除した文字と、差込みの命令は読まない', async () => {
  const w = Buffer.alloc(4096); const t = Buffer.alloc(4096); w.writeUInt16LE(0xa5ec, 0); w.writeUInt16LE(0xc1, 2); w.writeUInt16LE(0x200, 10);
  const a = latin('REQ-01 \x13 HYPERLINK "x" \x14ABC\x15 gone '); const b = Buffer.from('を確認できる。\r脚注の文', 'utf16le'); a.copy(w, 1024); b.copy(w, 1200);
  const n1 = a.length; const n2 = 8; w.writeUInt32LE(n1 + n2, 0x4c);
  const clx = Buffer.concat([Buffer.from([2]), u32(3 * 4 + 2 * 8), u32(0, n1, n1 + b.length / 2), u16(0), u32(0x40000000 | (1024 * 2)), u16(0), u16(0), u32(1200), u16(0)]); clx.copy(t, 100); w.writeUInt32LE(100, 0x1a2); w.writeUInt32LE(clx.length, 0x1a6);
  // 文字の書式: 「gone 」を削除済みにする
  u32(1024, 1024 + n1 - 5, 1024 + n1).copy(w, 2048); w[2048 + 12] = 0; w[2048 + 13] = 100; Buffer.from([3, 0, 8, 1]).copy(w, 2048 + 200); w[2048 + 511] = 2;
  u32(1024, 1024 + n1, 4).copy(t, 300); w.writeUInt32LE(300, 0xfa); w.writeUInt32LE(12, 0xfe);
  const d = await read('a.doc', cfb({ WordDocument: w, '1Table': t })); assert.deepEqual(d.lines, [{ text: 'REQ-01 ABC を確認できる。', heading: false }]);
});

// ==== PDF の仕様 ====
const CMAP = (body) => `/CIDInit /ProcSet findresource begin 1 begincodespacerange <0000> <FFFF> endcodespacerange ${body} endcmap`;
const TYPE0 = (enc, more = '') => `<< /Type /Font /Subtype /Type0 /BaseFont /X /Encoding /${enc} /DescendantFonts [<< /Type /Font /Subtype /CIDFontType2 /DW 1000 >>] ${more} >>`;
test('N11: PDF の Identity-H を ToUnicode の対応表（1字ずつ・範囲・配列・補助漢字）で読む', async () => {
  const map = CMAP('1 beginbfchar <0001> <D842DFB7> endbfchar 2 beginbfrange <0002> <0003> <3042> <0010> <0011> [<6F22> <5B57>] endbfrange');
  const d = await read('a.pdf', page('BT /F 12 Tf 72 700 Td <0001000200030010> Tj [<0011> -200 <0002>] TJ ET', { font: TYPE0('Identity-H', '/ToUnicode 6 0 R'), more: [stream(deflateSync(latin(map)), '/Filter /FlateDecode')] }));
  assert.deepEqual(d.lines, [{ text: '𠮷あぃ漢字あ', heading: false }]);
});
test('N11: PDF の日本語の既定の文字コード（Shift_JIS・UTF-16・EUC）は、対応表がなくても読む', async () => {
  const hex = { '90ms-RKSJ-H': '93FA967B8CEA414243', 'UniJIS-UTF16-H': '65E5672C8A9E004100420043', 'EUC-H': 'C6FCCBDCB8EC414243' };
  for (const [enc, code] of Object.entries(hex)) assert.deepEqual((await read('a.pdf', page(`BT /F 12 Tf 72 700 Td <${code}> Tj ET`, { font: TYPE0(enc) }))).lines.map((l) => l.text), ['日本語ABC'], enc);
});
test('N11: PDF のオブジェクトストリームと、差分つきの相互参照ストリームを読む', async () => {
  const inner = ['<< /Type /Catalog /Pages 2 0 R >>', '<< /Type /Pages /Kids [3 0 R] /Count 1 >>', '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 600 800] /Contents 6 0 R /Resources << /Font << /F 4 0 R >> >> >>', FONT];
  let off = 0; const head = inner.map((s, i) => { const x = `${i + 1} ${off}`; off += s.length + 1; return x; }).join(' ');
  let out = latin('%PDF-1.7\n'); const at = {}; const add = (n, b) => { at[n] = out.length; out = Buffer.concat([out, latin(`${n} 0 obj\n`), b, latin('\nendobj\n')]); };
  add(5, stream(deflateSync(latin(`${head} ${inner.join(' ')}`)), `/Type /ObjStm /N 4 /First ${head.length + 1} /Filter /FlateDecode`)); add(6, stream(say('REQ-01 The system can be read.')));
  const x = out.length; const rows = [[0, 0, 0], ...[0, 1, 2, 3].map((i) => [2, 5, i]), [1, at[5], 0], [1, at[6], 0], [1, x, 0]].map(([t, a, b]) => [t, a >> 8, a & 255, b]);
  const png = Buffer.concat(rows.map((r, i) => Buffer.from([2, ...r.map((v, k) => (v - (rows[i - 1]?.[k] ?? 0)) & 255)])));
  add(7, stream(deflateSync(png), '/Type /XRef /Size 8 /W [1 2 1] /Root 1 0 R /Filter /FlateDecode /DecodeParms << /Predictor 12 /Columns 4 >>'));
  const d = await read('a.pdf', new Uint8Array(Buffer.concat([out, latin(`startxref\n${x}\n%%EOF`)]))); assert.deepEqual(d.lines.map((l) => l.text), ['REQ-01 The system can be read.']);
});
test('N11: PDF の相互参照が壊れているときは、中身からオブジェクトを探して読む', async () => {
  const body = say('Recovered text.'); const good = page(body); const text = Buffer.from(good).toString('latin1');
  for (const s of [text.replace(/startxref\n\d+/, 'startxref\n99999999'), text.slice(0, text.indexOf('xref\n0')), text.replace(/\d{10} 00000 n/g, '0000000007 00000 n')])
    assert.deepEqual((await read('a.pdf', new Uint8Array(latin(s)))).lines.map((l) => l.text), ['Recovered text.']);
});
test('N11: PDF の画像だけ・暗号化・対応表なしは、それぞれの理由を示して断る', async () => {
  await refuse('a.pdf', page('q 600 0 0 800 0 0 cm /I Do Q', { res: '/XObject << /I 6 0 R >>', more: [stream('xx', '/Type /XObject /Subtype /Image /Width 1 /Height 1 /Filter /DCTDecode')] }), /文字がない.*画像だけ/);
  await refuse('a.pdf', page('0 0 10 10 re f'), /文字がない/);
  await refuse('a.pdf', page(say('secret'), { options: { trailer: '/Root 1 0 R /Encrypt << /Filter /Standard >>' } }), /暗号化されている/);
  await refuse('a.pdf', page('BT /F 12 Tf 72 700 Td <00010002> Tj ET', { font: TYPE0('Identity-H') }), /対応表（ToUnicode）が入っていない/);
});

// ==== 断る理由 ====
test('N11: 暗号化・Excel 95・Word 95・別の形式の中身は、理由を示して断る', async () => {
  await refuse('a.xls', biff([['表', label(0, 0, 'x')]], [rec(0x2f, u16(1, 1))]), /暗号化されている/);
  await refuse('a.xls', cfb({ Book: Buffer.alloc(10) }), /Excel 95以前/); await refuse('a.xls', cfb({ Other: Buffer.alloc(10) }), /見つからない/); await refuse('a.doc', cfb({ Other: Buffer.alloc(10) }), /見つからない/);
  const w = Buffer.alloc(4096); w.writeUInt16LE(0xa5ec, 0); w.writeUInt16LE(0xc1, 2); w.writeUInt16LE(0x100, 10); await refuse('a.doc', cfb({ WordDocument: w }), /暗号化されている/);
  w.writeUInt16LE(0x65, 2); await refuse('a.doc', cfb({ WordDocument: w }), /Word 95以前/);
  await refuse('a.xls', latin('<html><table><tr><td>x</td></tr></table></html>'), /HTML/); await refuse('a.doc', latin('{\\rtf1 x}'), /RTF/); await refuse('a.xls', latin('文字だけ'), /開けない/); await refuse('a.doc', latin('x'), /開けない/); await refuse('a.pdf', latin('x'), /開けない/);
});
test('N11: 拡張子だけが古い .xlsx・.docx は、新しい形式として読む', async () => {
  assert.deepEqual((await read('a.xls', load('book.xlsx'))).tables, (await read('book.xlsx')).tables); assert.deepEqual((await read('a.doc', load('document.docx'))).lines, (await read('document.docx')).lines);
});

// ==== 壊れた・細工されたファイル ====
// 別スレッドで読み、6秒で打ち切る（io-safety と同じ考え方）。上限の近くまで正しく読む例だけは長くかかってよい
const readIn = (name, data, limit = 6000) => new Promise((resolve, reject) => {
  const w = new Worker(`const { parentPort, workerData: d } = require('node:worker_threads');
    import(d.url).then(async (IO) => { parentPort.once('message', async () => { try { const r = await IO.readFile(d.name, d.data); parentPort.postMessage({ ok: r.kind }); } catch (e) { parentPort.postMessage({ error: e.message, known: e instanceof IO.ImportError }); } }); parentPort.postMessage('ready'); });`,
  { eval: true, workerData: { url: new URL('../src/io.js', import.meta.url).href, name, data } });
  let timer; const end = (f, v) => { clearTimeout(timer); w.terminate(); f(v); };
  w.on('error', (e) => end(reject, e));
  w.on('message', (m) => { if (m !== 'ready') { end(resolve, m); return; } timer = setTimeout(() => end(resolve, { timeout: true }), limit); w.postMessage('go'); });
});
const zeros = (n) => deflateSync(Buffer.alloc(n, 32), { level: 9 });
const HOSTILE = {
  '複合ファイル: 区画のつながりが循環': ['a.xls', () => biff([['表', label(0, 0, 'x')]], [], { change: ({ fat, dirAt }) => fat.writeUInt32LE(dirAt, dirAt * 4) }), /循環/],
  '複合ファイル: 目次が循環': ['a.xls', () => biff([['表', label(0, 0, 'x')]], [], { change: ({ dir }) => dir.writeUInt32LE(1, 128 + 72) }), /循環/],
  '複合ファイル: 区画の一覧が循環': ['a.xls', () => biff([['表', label(0, 0, 'x')]], [], { change: ({ head }) => { head.writeUInt32LE(2, 68); } }), /循環|多い|外/],
  '複合ファイル: 巨大な宣言値': ['a.doc', () => cfb({ WordDocument: Buffer.alloc(4096) }, ({ dir }) => dir.writeUInt32LE(0x7fffffff, 128 + 120)), /ファイルより大きい/],
  'Excel: 共有文字列の数と文字数の巨大な宣言': ['a.xls', () => biff([['表', rec(0xfd, u16(0, 0, 0), u32(9))]], [rec(0xfc, u32(0xffffffff, 0xffffffff), u16(0xffff), [1], u16(65))]), /途中で切れ/],
  'Excel: 多数のシートが少しずつずれた同じ場所を指す': ['a.xls', () => biff(Array.from({ length: 2000 }, (_, i) => [`S${i}`, BOF(0x10), ...(i === 1999 ? Array.from({ length: 100000 }, (_1, k) => label(k % 60000, 0, 'x')) : [])]).map(([n, ...r]) => [n, ...r])), /./],
  'Excel: 全行にまたがる結合が大量': ['a.xls', () => biff([['表', ...Array.from({ length: 60000 }, (_, i) => label(i, 0, 'x')), ...Array.from({ length: 300 }, () => rec(0xe5, u16(1000), ...Array.from({ length: 1000 }, () => u16(0, 65535, 0, 255))))]]), /多すぎる|大きすぎる/],
  'Excel: 右端の列だけの行が大量': ['a.xls', () => biff(Array.from({ length: 2 }, (_, s) => [`S${s}`, ...Array.from({ length: 60000 }, (_1, i) => label(i, 255, 'x'))])), /大きすぎる/],
  'PDF: 展開爆弾': ['a.pdf', () => page(zeros(400 * 1024 * 1024), { dict: '/Filter /FlateDecode' }), /80MB/],
  'PDF: 二重の展開爆弾': ['a.pdf', () => page(deflateSync(zeros(1024 * 1024 * 1024)), { dict: '/Filter [/FlateDecode /FlateDecode]' }), /80MB/],
  'PDF: 入れ子の部品の倍々の呼出し': ['a.pdf', () => page('/X0 Do '.repeat(10), { res: `/XObject << ${Array.from({ length: 11 }, (_, i) => `/X${i} ${6 + i} 0 R`).join(' ')} >>`, more: Array.from({ length: 11 }, (_, i) => stream(`/X${i + 1} Do `.repeat(10) + 'BT /F 9 Tf (x) Tj ET', '/Type /XObject /Subtype /Form')) }), /上限|多すぎる/],
  'PDF: 自分を呼ぶ部品': ['a.pdf', () => page('/X Do', { res: '/XObject << /X 6 0 R >>', more: [stream('/X Do', '/Type /XObject /Subtype /Form')] }), /文字がない/],
  'PDF: ページの一覧が循環': ['a.pdf', () => pdf(['<< /Type /Catalog /Pages 2 0 R >>', '<< /Type /Pages /Kids [3 0 R 3 0 R] >>', '<< /Type /Pages /Kids [2 0 R 2 0 R] >>']), /循環/],
  'PDF: 参照が自分を指す': ['a.pdf', () => pdf(['<< /Type /Catalog /Pages 2 0 R >>', '2 0 R']), /ページの一覧が見つからない/],
  'PDF: 更新の履歴が循環': ['a.pdf', () => { const s = Buffer.from(page(say('x'))).toString('latin1'); const at = s.match(/startxref\n(\d+)/)[1]; return new Uint8Array(latin(s.replace('/Root 1 0 R >>\nstartxref', `/Root 1 0 R /Prev ${at} >>\nstartxref`))); }, null],
  'PDF: 深い入れ子': ['a.pdf', () => pdf([`<< /Type /Catalog /Pages ${'['.repeat(500000)} >>`]), /./],
  'PDF: 相互参照の巨大な個数': ['a.pdf', () => new Uint8Array(latin('%PDF-1.4\nxref\n0 4294967295\n0000000000 65535 f \nstartxref\n9\n%%EOF')), /./],
  'PDF: 閉じない文字列をもつオブジェクトが大量': ['a.pdf', () => new Uint8Array(latin(`%PDF-1.4\n${'1 0 obj ('.repeat(1000000)}`)), /./],
  'PDF: 終わりのないストリームが大量': ['a.pdf', () => new Uint8Array(latin(`%PDF-1.4\n${'1 0 obj << /Type /Page >> stream\n'.repeat(300000)}`)), /./],
  'PDF: 文字の対応表の巨大な範囲が大量': ['a.pdf', () => page('BT /F 12 Tf <0001> Tj ET', { font: TYPE0('Identity-H', '/ToUnicode 6 0 R'), more: [stream(CMAP(`100 beginbfrange ${'<00000000> <FFFFFFFF> <0041> '.repeat(5000)} endbfrange`))] }), /上限/],
  'PDF: 線が大量': ['a.pdf', () => page(`${Array.from({ length: 200000 }, (_, i) => `${i % 600} 0 m ${i % 600} 800 l S 0 ${i % 800} m 600 ${i % 800} l S`).join('\n')} ${say('text')}`), null],
  'PDF: ばらばらの位置の文字が大量': ['a.pdf', () => page(`BT /F 1 Tf ${Array.from({ length: 150000 }, (_, i) => `1 0 0 1 ${(i * 7919) % 599} ${(i * 104729) % 799} Tm (a) Tj`).join('\n')} ET`), null],
};
for (const [name, [file, make, reason]] of Object.entries(HOSTILE))
  test(`N11: 細工されたファイルで固まらない（${name}）`, async () => {
    const r = await readIn(file, make()); assert.ok(!r.timeout, '6秒を超えた'); assert.ok(r.ok || r.known, r.error);
    if (reason && !(r.ok && reason.source === '.')) assert.match(r.error ?? `読めてしまった ${r.ok}`, reason);
  });
test('N11: 途中で切れた・一部が壊れた旧形式とPDFは、読めるか、理由つきで断る（1,200通り）', async () => {
  let seed = 7; const rnd = (n) => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed % n; };
  const slow = [];
  for (const name of ['book.xls', 'document.doc', 'document.pdf']) {
    const good = load(name);
    for (let i = 0; i < 400; i += 1) {
      const data = i < 100 ? good.slice(0, Math.floor((good.length * i) / 100) + 1) : good.slice();
      if (i >= 100) for (let k = 0; k < 1 + rnd(12); k += 1) data[rnd(i % 2 ? Math.min(3000, data.length) : data.length)] = [0, 255, rnd(256)][rnd(3)];
      const t = performance.now();
      try { assert.ok((await IO.readFile(name, data)).kind); } catch (e) { assert.ok(e instanceof IO.ImportError && e.message, `${name} ${i} ${e.stack}`); }
      if (performance.now() - t > 3000) slow.push(`${name} ${i}`);
    }
  }
  assert.deepEqual(slow, []);
});

test('N11: .xls の非表示の行・列・シートと行番号を、同じ内容の .xlsx と同じように読む', async () => {
  const [a, b] = [await IO.readFile('a.xlsx', new Uint8Array(readFileSync(new URL('fixtures/n-e/forms/05_不具合_非表示あり.xlsx', import.meta.url)))), await read('hidden.xls')];
  const shape = (r) => r.tables.map(({ label, rows, nos, hidden }) => ({ label, rows: rows.map((x) => x.join('|').replace(/\|+$/, '')), nos, hidden }));
  assert.ok(shape(a).some((t) => t.hidden), '元の資料に非表示がある');
  assert.deepEqual(shape(b), shape(a));
});
