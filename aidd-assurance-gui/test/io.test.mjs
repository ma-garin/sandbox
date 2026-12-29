// io.js の試験。期待値は形式の仕様（RFC 4180、JUnit XML）と plan.json の要求から起こした。
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as IO from '../src/io.js';
import * as E from '../src/engine.js';

const cat = JSON.parse(readFileSync(new URL('../data/catalog.json', import.meta.url)));

test('CSV: 引用符・区切り・改行を含むセルを1つの値として読む', () => {
  const rows = IO.parseCsv('試験ID,結果,備考\r\nT01,"合格","1行目\n2行目, ""引用"""\r\n\r\nT02,不合格,\n');
  assert.deepEqual(rows, [['試験ID', '結果', '備考'], ['T01', '合格', '1行目\n2行目, "引用"'], ['T02', '不合格', '']]);
});
test('CSV: タブ区切りを読み、閉じていない引用符は理由を付けて拒否する', () => {
  assert.deepEqual(IO.parseCsv('a\tb\n1,5\t2\n'), [['a', 'b'], ['1,5', '2']]);
  assert.throws(() => IO.parseCsv('a,b\n"1,2\n'), IO.ImportError);
});

test('合否の語: 全角・記号を正規化し、未知の語と否定文は合格にしない', () => {
  const table = { pass: ['PASS', 'ｐａｓｓ', 'ＯＫ', ' 合格 ', '○', '〇', '◯', '✓', '✅', 'Passed'], fail: ['ＮＧ', '×', '✕', '✗', '❌', '不合格', 'FAILED'], error: ['エラー', 'timeout'], skipped: ['SKIP', '対象外'], neutral: ['中立'], notrun: ['未実施', '－', '保留'],
    unknown: ['', null, undefined, '△', '合格?', '合格予定', '合格ではない', '未合格', 'OKではない', 'not ok', 'passed with errors', 'N/A', 'true', '1'] };
  for (const [status, words] of Object.entries(table)) for (const w of words) assert.equal(IO.normalizeStatus(w), status, JSON.stringify(w));
});
test('合否の語: 取込みで未知の語の件数を報告する', () => {
  const r = IO.mapRows([['T01', 'たぶんOK'], ['T02', 'OK'], ['', 'OK']], 'testResults', { testId: 0, status: 1 }, { version: 'V1' });
  assert.deepEqual([r.items.map((x) => x.status), r.unknown, r.skipped], [['unknown', 'pass'], 1, 1]);
});

test('JUnit: 失敗・エラー・スキップ・成功を区別し、属性の順序が違っても読む', () => {
  const xml = `<?xml version="1.0"?><testsuite timestamp="2026-04-06T01:02:03" name="S1">
<testcase name="T01 a" classname="c"/>
<testcase time="0.1" classname="c" name="T02 b"><failure message="x &gt; y">trace</failure></testcase>
<testcase classname="c" name="T03"><error/></testcase>
<testcase name="T04"><skipped /></testcase>
<testcase classname="pkg.T05" name="login"/></testsuite>`;
  const rows = IO.parseJunit(xml, { version: 'V1', condition: 'C' });
  assert.deepEqual(rows.map((r) => [r.testId, r.status]), [['T01', 'pass'], ['T02', 'fail'], ['T03', 'error'], ['T04', 'skipped'], ['T05', 'pass']]);
  assert.deepEqual([rows[0].version, rows[0].condition, rows[0].runId, rows[0].at], ['V1', 'C', 'S1', '2026-04-06']);
});
test('JUnit: 版の指定がなければ版を空にする。testcaseのないXMLは拒否', () => {
  assert.equal(IO.parseJunit('<testsuite><testcase name="T01"/></testsuite>')[0].version, '');
  assert.throws(() => IO.parseJunit('<testsuite/>'), IO.ImportError);
});
test('JUnit: 属性値に ">" を含んでも次の試験の失敗を失わない', () => {
  const rows = IO.parseJunit('<testsuite><testcase name="T01 残高>0"/><testcase name="T02"><failure/></testcase></testsuite>');
  assert.deepEqual(rows.map((r) => [r.testId, r.status]), [['T01', 'pass'], ['T02', 'fail']]);
});
test('JUnit: コメントアウトした testcase を合格に数えない', () => {
  const rows = IO.parseJunit('<testsuite><!-- <testcase name="T01"/> --><testcase name="T02"/></testsuite>');
  assert.deepEqual(rows.map((r) => r.testId), ['T02']);
});

test('不具合の取込み: 「未解決」「未完了」「Unresolved」を完了にしない', () => {
  for (const s of ['未解決', '未完了', 'Unresolved', 'Not Done', '未クローズ']) {
    assert.equal(IO.mapRows([['B1', 'x', 'Critical', s]], 'defects', { id: 0, title: 1, severity: 2, status: 3 }).items[0].status, 'open', s);
  }
  for (const s of ['完了', '解決', 'Closed', 'Done', 'Resolved']) {
    assert.equal(IO.mapRows([['B1', 'x', 'Critical', s]], 'defects', { id: 0, title: 1, severity: 2, status: 3 }).items[0].status, 'closed', s);
  }
});
test('不具合の取込み: 読めない重大度の未解決不具合があれば、関門G2-2を成立にしない', () => {
  for (const s of ['S1', 'P1', '緊急', '']) {
    const defects = IO.mapRows([['B1', 'x', s, 'open']], 'defects', { id: 0, title: 1, severity: 2, status: 3 }).items;
    const g = E.analyze({ project: { name: 'x' }, defects }, cat).gates.gates.find((x) => x.id === 'G2').conditions.find((c) => c.id === 'G2-2');
    assert.notEqual(g.state, 'ok', `重大度「${s}」`);
  }
});

test('CSV書出し: 式として実行される先頭文字を無害化し、負の数は数値のまま', () => {
  const out = IO.toCsv([['=1+1', '+a', '-1+1', '@SUM(A1)', '\tx', '\r=1', '-12.5', '3', 'a"b,c\nd']]);
  assert.equal(out, '\uFEFF\'=1+1,\'+a,\'-1+1,\'@SUM(A1),\'\tx,"\'\r=1",-12.5,3,"a""b,c\nd"\r\n');
});
test('CSV書出し: 読み直すと同じ値になる', () => {
  const rows = [['a,b', 'c"d', 'e\nf', '']];
  assert.deepEqual(IO.parseCsv(IO.toCsv(rows).replace(/^\uFEFF/, '')), rows);
});

test('案件データ: 正しい形は通し、形式違いは理由を付けて拒否する', () => {
  const ok = { schema: 'aidd-assurance/1', project: { name: 'a' }, testResults: [] };
  assert.equal(IO.checkProject(ok), ok);
  for (const bad of [null, [], 'x', {}, { project: {} }, { project: { name: ' ' } }, { project: { name: 'a' }, testResults: {} }, { project: { name: 'a' }, requirements: [null] }, { project: { name: 'a' }, defects: ['x'] }, { project: { name: 'a' }, gates: [] }, { project: { name: 'a' }, release: 'x' }]) {
    assert.throws(() => IO.checkProject(bad), IO.ImportError, JSON.stringify(bad));
  }
});
test('案件データ: 受け付けた入れ子の形で判定が例外にならない', () => {
  for (const extra of [{ release: { residualRisks: [null] } }, { metrics: { queue: [null] } }]) {
    const j = { schema: 'aidd-assurance/1', project: { name: 'a' }, ...extra };
    let accepted = true; try { IO.checkProject(j); } catch (e) { assert.ok(e instanceof IO.ImportError); accepted = false; }
    if (accepted) assert.doesNotThrow(() => E.analyze(j, cat), JSON.stringify(extra));
  }
});
test('readFile: JSONの形式違い・空ファイル・非対応形式は ImportError', async () => {
  for (const [name, text] of [['a.json', '{'], ['a.json', '{"a":1}'], ['a.json', '{"schema":"aidd-findings/1","findings":[{"title":"t","severity":"重大"}]}'], ['a.csv', ''], ['a.pdf', 'x'], ['a.xlsx', 'not a zip']]) {
    await assert.rejects(IO.readFile(name, new TextEncoder().encode(text)), IO.ImportError, `${name} ${text}`);
  }
});

test('Excelの百分率と、0〜1で書いた発生確率を、同じ30%として読む', async () => {
  const { readFileSync } = await import('node:fs'); const file = await IO.readFile('risks-percent.xlsx', new Uint8Array(readFileSync(new URL('./fixtures/risks-percent.xlsx', import.meta.url))));
  const load = (rows) => { const g = IO.guessTable(rows); assert.equal(g.target, 'risks'); return IO.mapRows(rows.slice(g.headerRow + 1), 'risks', g.mapping); };
  assert.equal(load(file.tables[0].rows).items[0].probability, 30);
  const head = ['リスク', '発生確率', '対策費', '回避できる損失'];
  assert.equal(load([head, ['接続先の停止', '0.3', '8', '40'], ['要員の欠員', '1', '5', '20']]).items.map((x) => x.probability).join(), '30,100');
  assert.equal(load([head, ['接続先の停止', '30', '8', '40'], ['要員の欠員', '1', '5', '20']]).items.map((x) => x.probability).join(), '30,1');
  assert.equal(load([head, ['接続先の停止', '30%', '8', '40']]).items[0].probability, 30);
});

test('JUnit: 実行していない試験と、知らない状態の試験を合格に数えない', () => {
  const st = (x) => IO.parseJunit(`<testsuite>${x}</testsuite>`).map((r) => r.status);
  for (const x of ['status="notrun" result="suppressed"', 'status="notrun"', 'status="disabled"', 'result="skipped"']) assert.deepEqual(st(`<testcase name="T01" ${x}/>`), ['skipped'], x);
  assert.deepEqual(st('<testcase name="T01" status="failed"/>'), ['fail']); assert.deepEqual(st('<testcase name="T01" status="謎"/>'), ['unknown']);
  for (const x of ['', 'status="run" result="completed"', 'status="passed"']) assert.deepEqual(st(`<testcase name="T01" ${x}/>`), ['pass'], x);
});
test('JUnit: 再実行で合格した試験は、不合格の記録も残す', () => {
  assert.deepEqual(IO.parseJunit('<testsuite><testcase name="T01"><flakyFailure>x</flakyFailure></testcase></testsuite>').map((r) => r.status), ['fail', 'pass']);
});
