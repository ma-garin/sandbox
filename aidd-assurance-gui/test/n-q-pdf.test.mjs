// PDFの表の境目（ページをまたぐ表と別の表）と、列からはみ出した文字。
// 見本は test/fixtures/n-q/make.py で LibreOffice から作った。切り抜きのない描き方は、この中で組み立てたPDFで確かめる。
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as IO from '../src/io.js';

const read = async (name, data = readFileSync(new URL(`fixtures/n-q/${name}`, import.meta.url))) => (await IO.readFile(name, new Uint8Array(data))).tables;
const LEVEL = ['Critical', 'High', 'Medium', 'Low'];
const BUG = ['不具合ID', '件名', '重大度', '状態'];
const TASK = ['課題ID', '課題', '担当', '状態'];
const no = (i, n = 3) => String(i).padStart(n, '0');
const bugs = (n) => [BUG, ...Array.from({ length: n }, (_, k) => k + 1).map((i) => [`BUG-${no(i)}`, `不具合の件名${i}`, LEVEL[i % 4], i % 3 ? '未対応' : '完了'])];
const tasks = (n) => [TASK, ...Array.from({ length: n }, (_, k) => k + 1).map((i) => [`KD-${no(i, 2)}`, `課題の内容${i}`, `担当${i}`, '対応中'])];
const target = (l) => l.map((t) => t.guess?.target);
const noted = (l) => l.map((t) => [t.split ?? '', t.spill ?? []]);

// ---- PDFを組み立てる。字の幅はすべて0.6字、文字の大きさは10 ----
const FONT = `<< /Type /Font /Subtype /Type1 /BaseFont /Courier /Encoding /WinAnsiEncoding /FirstChar 32 /LastChar 126 /Widths [${Array(95).fill(600).join(' ')}] >>`;
const pdf = (pages) => {
  const kids = pages.map((_, i) => `${4 + i * 2} 0 R`).join(' ');
  const objects = ['<< /Type /Catalog /Pages 2 0 R >>', `<< /Type /Pages /Kids [${kids}] /Count ${pages.length} >>`, FONT, ...pages.flatMap((c, i) => [`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 600 800] /Contents ${5 + i * 2} 0 R /Resources << /Font << /F 3 0 R >> >> >>`, `<< /Length ${c.length} >>\nstream\n${c}\nendstream`])];
  let out = '%PDF-1.7\n'; const pos = [];
  objects.forEach((o, i) => { pos.push(out.length); out += `${i + 1} 0 obj\n${o}\nendobj\n`; });
  return Buffer.from(`${out}xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${pos.map((p) => `${String(p).padStart(10, '0')} 00000 n \n`).join('')}trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${out.length}\n%%EOF\n`, 'latin1');
};
const say = (s, x, y) => `BT /F 10 Tf ${x} ${y} Td (${s}) Tj ET\n`;
/** 罫線つきの表。セルは文字か、[文字, 書き始めのx]。 */
const grid = (rows, { xs = [50, 130, 250, 330], top = 740, h = 20 } = {}) => {
  const bottom = top - h * rows.length;
  const lines = [...rows.map((_, r) => top - h * r), bottom].map((y) => `${xs[0]} ${y} m ${xs.at(-1)} ${y} l S\n`).join('') + xs.map((x) => `${x} ${top} m ${x} ${bottom} l S\n`).join('');
  return lines + rows.flatMap((r, i) => r.map((v, c) => (Array.isArray(v) ? say(v[0], v[1], top - h * i - 14) : v ? say(v, xs[c] + 3, top - h * i - 14) : ''))).join('');
};
const HEAD = ['Bug ID', 'Title', 'Severity'];
const list = (from, to) => Array.from({ length: to - from + 1 }, (_, k) => [`BUG-${from + k}`, `Title ${from + k}`, 'High']);

test('N11: PDF で、列の数と位置が同じ別のシートの表をつながず、課題の行を不具合に入れない', async () => {
  // 罫線のある表とない表、1枚目がページの途中で終わる表、ちょうど下端で終わる表、次のページへ1行だけあふれる表、3ページにわたる表、見出しを繰り返す表
  for (const [name, n] of [['two-sheets', 40], ['two-sheets-plain', 40], ['full-page', 45], ['one-over', 46], ['one-over-plain', 46], ['long', 120], ['long-repeat', 120]]) {
    const l = await read(`${name}.pdf`);
    assert.deepEqual(l.map((t) => t.rows), [bugs(n), tasks(4)], name);
    assert.deepEqual(target(l), ['defects', 'issues'], name);
    assert.deepEqual(noted(l), [['', []], ['', []]], `${name}: 見出しで別の表と分かるときは、注意を出さない`);
  }
});
test('N11: PDF の1ページに表が2つあり、下の表が次のページへ続くとき、下の表だけをつなぐ', async () => {
  const l = await read('two-tables.pdf');
  assert.deepEqual(l.map((t) => t.rows), [tasks(4), bugs(60)]);
  assert.deepEqual(noted(l), [['', []], ['', []]]);
});
test('N11: PDF の表が続きかどうか決められないときは、つながずに分け、行を失わず、取込み先を決めつけない', async () => {
  for (const [name, second] of [['free-text', ['紙の観点', '紙がよい', '紙に困った', '紙を試す']], ['full-free', ['話題', '決まったこと', '決めた人', '次の予定']]]) {
    const [a, b, ...more] = await read(`${name}.pdf`);
    assert.equal(more.length, 0); assert.equal(a.split, undefined); assert.equal(a.rows.length, 46);
    assert.equal(b.split, 'rows'); assert.deepEqual(b.rows.slice(0, 2), [a.rows[0], second], `${name}: 前の見出しを補い、先頭の行を残す`);
    assert.deepEqual([b.guess.target, b.guess.headerRow], ['', 0]);
  }
  // 続きが1行だけでも捨てない
  const l = await read('one.pdf', pdf([grid([['Memo', 'Note', 'Who'], ...Array.from({ length: 33 }, (_, i) => [`${'abcdefghij'[i % 10]}${'klmnopqrst'[i % 7]}`, `${'uvwxyz'[i % 6]}${'abcdefg'[i % 7]}`, 'x'.repeat((i % 9) + 1)])], { h: 20 }), grid([['zz', 'yy', 'ww-ww-ww-ww']])]));
  assert.deepEqual([l.length, l[1].split, l[1].rows.at(-1)], [2, 'rows', ['zz', 'yy', 'ww-ww-ww-ww']]);
});
test('N11: PDF の表は、前のページの途中で終わる・列の位置が違う・間に文章があるときはつながず、同じ見出しの表は注意を出す', async () => {
  const joined = async (a, b) => read('a.pdf', pdf([a, b]));
  const full = grid([HEAD, ...list(1, 33)]);
  assert.deepEqual((await joined(full, grid(list(34, 40)))).map((t) => t.rows), [[HEAD, ...list(1, 40)]], '対照: 下端まで続き、番号が続く');
  assert.deepEqual((await joined(full, grid([HEAD, ...list(34, 40)]))).map((t) => t.rows), [[HEAD, ...list(1, 40)]], '対照: 見出しの繰返し');
  const half = await joined(grid([HEAD, ...list(1, 10)]), grid(list(11, 14)));
  assert.deepEqual(half.map((t) => [t.rows.length, t.split]), [[11, undefined], [5, 'rows']]);
  const again = await joined(grid([HEAD, ...list(1, 10)]), grid([HEAD, ...list(11, 14)]));
  assert.deepEqual(again.map((t) => [t.rows.length, t.split, t.guess.target]), [[11, undefined, 'defects'], [5, 'head', 'defects']]);
  const moved = await joined(full, grid(list(34, 40), { xs: [50, 160, 250, 330] }));
  assert.deepEqual(moved.map((t) => [t.rows.length, t.split]), [[34, undefined], [8, 'rows']]);
  const text = await joined(full, say('Another list of defects follows here.', 50, 760) + grid(list(34, 40), { top: 700 }));
  assert.deepEqual(text.map((t) => [t.rows.length, t.split]), [[34, undefined], [8, 'rows']]);
  const other = await joined(full, say('Another list of tasks follows here.', 50, 760) + grid([['Task', 'Owner', 'Due'], ['Seats', 'All', 'Later']], { top: 700 }));
  assert.deepEqual(other.map((t) => [t.rows.length, t.split]), [[34, undefined], [2, undefined]], '番号も見出しも続かなければ、注意を出さない');
});

test('N11: PDF の列の幅からはみ出した件名は、隣の重大度に混ざらず、元の列に全文が入る', async () => {
  const names = (n, f) => Array.from({ length: n }, (_, k) => f(k + 1));
  const want = [BUG, ...names(30, (i) => [`BUG-${no(i)}`, `画面を開き直すと${i % 5 ? '前の値が残る' : '前の利用者の値がそのまま残って見える'}。${i}行目の説明`, LEVEL[i % 4], '未対応'])];
  for (const name of ['spill.pdf', 'spill-plain.pdf']) { const l = await read(name); assert.deepEqual(l.map((t) => t.rows), [want], name); assert.deepEqual(noted(l), [['', []]]); }
  // 右の列が空の行だけ、右へ伸びる
  const blank = [BUG, ...names(20, (i) => (i % 4 ? [`BUG-${no(i)}`, `件名${i}`, LEVEL[i % 4], '未対応'] : [`BUG-${no(i)}`, `画面を開き直すと前の利用者の値がそのまま残って見える。${i}行目`, '', '未対応']))];
  for (const name of ['spill-blank.pdf', 'spill-blank-plain.pdf']) assert.deepEqual((await read(name)).map((t) => t.rows), [blank], name);
  // 折り返した2行目から下が、下の行に重なる
  assert.deepEqual((await read('spill-low.pdf')).map((t) => t.rows), [[BUG, ...names(10, (i) => [`BUG-${no(i)}`, `画面を開き直すと前の利用者の値がそのまま残って見える。${i}行目の説明`, LEVEL[i % 4], '未対応'])]]);
});
test('N11: PDF に切り抜きの指定がなくても、書き始めか書き終わりのそろった列へ戻し、決められない行は行番号で知らせる', async () => {
  const [left] = await read('left.pdf', pdf([grid([HEAD, ...list(1, 3), ['BUG-4', 'Old value stays after reload', 'High'], ['BUG-5', 'Old value stays after reload', '']])]));
  assert.deepEqual(left.rows.slice(4), [['BUG-4', 'Old value stays after reload', 'High'], ['BUG-5', 'Old value stays after reload', '']]); assert.equal(left.spill, undefined);
  // 右寄せの列から左へはみ出す。書き終わりは x=247
  const right = (s) => [s, 247 - s.length * 6];
  const [r] = await read('right.pdf', pdf([grid([HEAD, ['BUG-1', right('Title 1'), 'High'], ['BUG-2', right('Second title'), 'High'], ['', right('OldValueStaysAfterReload'), 'High']])]));
  assert.deepEqual(r.rows.at(-1), ['', 'OldValueStaysAfterReload', 'High']); assert.equal(r.spill, undefined);
  // どの列の書き始めとも書き終わりともそろわず、境目が空白の文字列
  const [odd] = await read('odd.pdf', pdf([grid([HEAD, ...list(1, 3), ['BUG-4', ['lost in reload is High now', 165], '']])]));
  assert.deepEqual(odd.spill, [5]);
  assert.equal(odd.rows[4].join(' ').replace(/\s+/g, ' '), 'BUG-4 lost in reload is High now', '決められなくても文字は失わない');
});
