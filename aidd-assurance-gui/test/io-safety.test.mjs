// 壊れた、または細工されたファイルの取込みの試験。期待値は形式の上限（Excelは16,384列、展開後は80MB）から決めた。
import test from 'node:test';
import assert from 'node:assert/strict';
import { Worker } from 'node:worker_threads';
import { deflateRawSync } from 'node:zlib';
import * as IO from '../src/io.js';

const bytes = (s) => new TextEncoder().encode(s);
const book = (rows, extra = []) => IO.zip([['xl/workbook.xml', '<workbook><sheets><sheet name="表" r:id="rId1"/></sheets></workbook>'],
  ['xl/_rels/workbook.xml.rels', '<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/></Relationships>'],
  ['xl/worksheets/sheet1.xml', `<worksheet><sheetData>${rows}</sheetData></worksheet>`], ...extra]);
const doc = (body) => IO.zip([['word/document.xml', `<w:document><w:body>${body}</w:body></w:document>`]]);
const cell = (ref, v) => `<c r="${ref}" t="inlineStr"><is><t>${v}</t></is></c>`;
// 展開が要る zip。declared は、書いておく展開後の大きさ（偽ってよい）
const packed = (name, data, declared) => {
  const d = deflateRawSync(data); const n = Buffer.from(name); const l = Buffer.alloc(30); const c = Buffer.alloc(46); const e = Buffer.alloc(22);
  l.writeUInt32LE(0x04034b50, 0); l.writeUInt16LE(8, 8); l.writeUInt32LE(d.length, 18); l.writeUInt32LE(declared, 22); l.writeUInt16LE(n.length, 26);
  c.writeUInt32LE(0x02014b50, 0); c.writeUInt16LE(8, 10); c.writeUInt32LE(d.length, 20); c.writeUInt32LE(declared, 24); c.writeUInt16LE(n.length, 28);
  e.writeUInt32LE(0x06054b50, 0); e.writeUInt16LE(1, 8); e.writeUInt16LE(1, 10); e.writeUInt32LE(46 + n.length, 12); e.writeUInt32LE(30 + n.length + d.length, 16);
  return new Uint8Array(Buffer.concat([l, n, d, c, n, e]));
};
// 別スレッドで読み、6秒で打ち切る。固まる処理は同じスレッドの時間制限では止められない
const LIMIT = 6000;
const readIn = (name, data) => new Promise((resolve, reject) => {
  const w = new Worker(`const { parentPort, workerData: d } = require('node:worker_threads');
    import(d.url).then(async (IO) => { parentPort.once('message', async () => { try { const r = await IO.readFile(d.name, d.data); parentPort.postMessage({ ok: r.kind }); } catch (e) { parentPort.postMessage({ error: e.message, known: e instanceof IO.ImportError }); } }); parentPort.postMessage('ready'); });`,
  { eval: true, workerData: { url: new URL('../src/io.js', import.meta.url).href, name, data } });
  let timer; const end = (f, v) => { clearTimeout(timer); w.terminate(); f(v); };
  w.on('error', (e) => end(reject, e));
  w.on('message', (m) => { if (m !== 'ready') { end(resolve, m); return; } timer = setTimeout(() => end(resolve, { timeout: true }), LIMIT); w.postMessage('go'); });
});

test('Excel: 上限（16,384列）を超える番地のセルは、場所と理由を示して断る', async () => {
  const at = (ref) => book(`<row r="1">${cell('A1', '試験ID')}${cell('B1', '結果')}</row><row r="2">${cell('A2', 'T01')}${cell(ref, '合格')}</row>`);
  for (const ref of ['XFE2', 'ZZZZ2', 'ZZZZZZZZZZ2']) await assert.rejects(IO.readFile('a.xlsx', at(ref)), (e) => e instanceof IO.ImportError && /「表」の2行目.*16,384列/.test(e.message) && !e.message.includes('\n'), ref);
  const [{ rows }] = await IO.parseXlsx(at('XFD2'));
  assert.deepEqual([rows[1].length, rows[1][16383]], [16384, '合格']);
});

const FLOODS = {
  'Excel <row>': ['a.xlsx', () => book('<row>'.repeat(200000))],
  'Excel <row （>なし）': ['a.xlsx', () => book('<row '.repeat(200000))],
  'Word <w:p>': ['a.docx', () => doc('<w:p>'.repeat(100000))],
  'Word <w:tbl>': ['a.docx', () => doc('<w:tbl>'.repeat(100000))],
  'JUnit <!--': ['a.xml', () => bytes(`<testsuite>${'<!--'.repeat(200000)}`)],
  'JUnit <testcase>': ['a.xml', () => bytes(`<testsuite>${'<testcase name="T01">'.repeat(50000)}`)],
  // 同じ読み方をするほかの場所
  'Excel <c>': ['a.xlsx', () => book(`<row>${'<c>'.repeat(200000)}</row>`)],
  'Excel <v>': ['a.xlsx', () => book(`<row><c>${'<v>'.repeat(200000)}</c></row>`)],
  'Excel <mergeCell': ['a.xlsx', () => book('<mergeCell '.repeat(200000))],
  'Excel <si>': ['a.xlsx', () => book('', [['xl/sharedStrings.xml', '<si>'.repeat(200000)]])],
  'Excel <numFmt': ['a.xlsx', () => book('', [['xl/styles.xml', '<numFmt '.repeat(200000)]])],
  'Word <w:t>': ['a.docx', () => doc(`<w:p>${'<w:t>'.repeat(200000)}</w:p>`)],
  'Word <w:gridSpan': ['a.docx', () => doc(`<w:tbl><w:tr><w:tc>${'<w:gridSpan '.repeat(100000)}</w:tc></w:tr></w:tbl>`)],
  'Word 表の行': ['a.docx', () => doc(`<w:tbl>${'<w:tr></w:tr>'.repeat(200000)}</w:tbl>`)],
  'Word 書式': ['a.docx', () => IO.zip([['word/document.xml', '<w:p/>'], ['word/styles.xml', '<w:style w:styleId="a">'.repeat(100000)]])],
  'JUnit <testcase （>なし）': ['a.xml', () => bytes(`<testsuite>${'<testcase name="T01" '.repeat(50000)}`)],
  'JUnit 属性の長い語': ['a.xml', () => bytes(`<testsuite><testcase ${'a'.repeat(300000)}/></testsuite>`)],
  'JUnit 添付の印': ['a.xml', () => bytes(`<testsuite><testcase name="T01"><![CDATA[${'[[ATTACHMENT|'.repeat(50000)}]]></testcase></testsuite>`)],
  'JUnit <testsuite>の入れ子': ['a.xml', () => bytes(`${'<testsuite>'.repeat(50000)}${'<testcase name="T01"/>'.repeat(50000)}`)],
};
for (const [label, [name, make]] of Object.entries(FLOODS)) {
  test(`閉じていない・大量の要素: ${label} を6秒以内に読み終える`, async () => {
    const r = await readIn(name, make());
    assert.ok(!r.timeout, '6秒を超えた'); assert.ok(r.ok || r.known, r.error);
  });
}

test('正しいファイル: 自己終了・コメント・引用符の中の「>」を従来どおり読む', async () => {
  const [s] = await IO.parseXlsx(book(`<row r="1"/><row r="2"><c r="A2"/>${cell('B2', 'a &lt; b')}<c r="C2"><v>3</v></c></row><row r="3"><c r="C3"><v>0.3</v></c></row><mergeCells><mergeCell ref="B2:B3"/></mergeCells>`));
  assert.deepEqual(s.rows, [['', 'a < b', '3'], ['', 'a < b', '0.3']]);
  const d = await IO.parseDocx(doc('<w:p w:x="1"><w:r><w:t>前</w:t><w:tab/><w:t xml:space="preserve">後</w:t><w:br/></w:r></w:p><w:tbl><w:tr><w:tc><w:tcPr><w:gridSpan w:val="2"/></w:tcPr><w:p><w:t>見出し</w:t></w:p></w:tc></w:tr></w:tbl><w:p><w:t>末尾</w:t></w:p>'));
  assert.deepEqual([d.lines.map((l) => l.text), d.tables], [['前\t後', '末尾'], [[['見出し', '見出し']]]]);
  const j = IO.parseJunit(`<testsuites><testsuite timestamp='2026-04-06T00:00:00'><!-- <testcase name="T00"/> --><testcase name="T01 a>b/>"/><testcase name='T02 "x'><failure/></testcase ></testsuite><testsuite><testcase name="T03"/></testsuite></testsuites>`);
  assert.deepEqual(j.map((x) => [x.testId, x.status, x.at]), [['T01', 'pass', '2026-04-06'], ['T02', 'fail', '2026-04-06'], ['T03', 'pass', '']]);
});

test('zip: 書かれた大きさが偽りでも、実際に80MBを超えた時点で展開を止める', async () => {
  const data = packed('xl/workbook.xml', Buffer.alloc(200 * 1024 * 1024, 32), 1000);
  const Original = globalThis.DecompressionStream; let produced = 0;
  globalThis.DecompressionStream = class { constructor(f) { const s = new Original(f); this.writable = s.writable; this.readable = s.readable.pipeThrough(new TransformStream({ transform(c, k) { produced += c.length; k.enqueue(c); } })); } };
  try { await assert.rejects(IO.unzip(data), (e) => e instanceof IO.ImportError && /80MBを超える/.test(e.message)); } finally { globalThis.DecompressionStream = Original; }
  assert.ok(produced < 100 * 1024 * 1024, `${produced}バイトまで展開した`);
});
test('zip: 上限以内なら、圧縮された中身を文字の途中で分かれても正しく読む', async () => {
  const text = 'あい𠮷う'.repeat(300000);
  assert.equal((await IO.unzip(packed('a.xml', Buffer.from(text), 1))).get('a.xml'), text);
  await assert.rejects(IO.unzip(packed('a.xml', Buffer.from(text), 1).map((x, i) => (i > 40 && i < 60 ? 255 : x))), IO.ImportError);
});

test('JUnit: 途中で切れた試験結果を、読める分だけで取り込まない', () => {
  const head = '<testsuites><testsuite><testcase name="T01"/>';
  for (const tail of ['<testcase name="T02"><failure message="不合格">', '<testcase name="T02"', '<testcase name="T02"><failure/></testca']) assert.throws(() => IO.parseJunit(head + tail), (e) => e instanceof IO.ImportError && /途中で切れている/.test(e.message), tail);
  assert.equal(IO.parseJunit(`${head}<testcase name="T02"><failure/></testcase>`).length, 2);
});
test('Excel: 右端の列だけに値がある行が大量に並んでも、使うメモリを抑える', async () => {
  const wide = (n) => book(Array.from({ length: n }, (_, i) => `<row r="${i + 1}">${cell(`XFD${i + 1}`, 'x')}</row>`).join(''));
  await assert.rejects(IO.parseXlsx(wide(2000)), (e) => e instanceof IO.ImportError && /大きすぎる/.test(e.message));
  assert.equal((await IO.parseXlsx(wide(3)))[0].rows.length, 3);
});
