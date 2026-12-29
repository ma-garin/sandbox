// 取込みの正誤表、日本の様式の表、課題管理ツールの書出し、列の対応の記憶（画面なし）。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, mkdtempSync, writeFileSync } from 'node:fs';
import { execFileSync, spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as IO from '../src/io.js';
import * as PM from '../src/lib/presets.js';
import { audit } from './tools/import-audit.mjs';

const path = (p) => fileURLToPath(new URL(p, import.meta.url));
const read = (p) => readFileSync(path(p));
const answers = (d) => JSON.parse(read(`./fixtures/n-e/${d}/正解.json`));
const wrong = (l) => l.flatMap((r) => r.checks.filter((c) => !c.ok).map((c) => `${r.name} ${c.table} ${c.item}: 正解 ${c.right} 実際 ${c.actual}`));
const take = (t, more = {}) => {
  const g = t.guess;
  return IO.mapRows(t.rows.slice(g.headerRow + 1), g.target, g.mapping, { headerRow: g.headerRow, header: t.rows[g.headerRow], nos: t.nos?.slice(g.headerRow + 1), ...more });
};
const csv = (name, text) => IO.readText(name, text, '.csv').tables;

test('N4: 日本の様式の特徴を持つ試し用の資料13点で、取込み先・列・件数・値が正解と一致する', async () => {
  const want = answers('forms');
  assert.equal(Object.keys(want).length, 13);
  const got = await audit(path('./fixtures/n-e/forms'), want);
  assert.equal(got.filter((r) => r.judged).length, 13);
  assert.ok(got.flatMap((r) => r.checks).length > 150);
  assert.deepEqual(wrong(got), []);
});
test('N4: 正誤表の道具が、取込み先・列の対応・推定できなかった列・正誤を Markdown に出し、誤りがあれば終了コード1になる', () => {
  const dir = mkdtempSync(join(tmpdir(), 'audit-'));
  writeFileSync(join(dir, 'a.csv'), '試験ID,結果,気温\nT-01,合格,20\n');
  const tool = path('./tools/import-audit.mjs');
  const free = execFileSync(process.execPath, [tool, dir], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
  assert.match(free, /\| a\.csv \| a\.csv \| 試験結果 \| 1 \| 0 \| 気温 \| 未判定 \|/);
  assert.match(free, /\| 試験ID \| 試験ID \|  \| 未判定 \|/);
  writeFileSync(join(dir, '正解.json'), JSON.stringify({ 'a.csv': { tables: [{ target: 'testResults', columns: { testId: '試験ID', status: '気温' } }] } }));
  const r = spawnSync(process.execPath, [tool, dir], { encoding: 'utf8' });
  assert.equal(r.status, 1);
  assert.match(r.stdout, /\| a\.csv \| a\.csv \| 列 結果 \| 気温 \| 結果 \|/);
});
test('N4: 集計・区切りの行を除いても、不合格の行と「合計」という名前の試験は残し、元の行番号で知らせる', async () => {
  const [t] = csv('a.csv', '試験ID,試験内容,結果\nT-01,登録,合格\n合計,,不合格\nT-02,合計,不合格\n合計,2件,合格1件\n');
  const r = take(t);
  assert.deepEqual(r.items.map((x) => [x.testId, x.status]), [['T-01', 'pass'], ['合計', 'fail'], ['T-02', 'fail']]);
  assert.deepEqual(r.breaks.map((b) => [b.row, b.kind]), [[5, '集計']]);
  const d = await IO.readFile('02.xlsx', new Uint8Array(read('./fixtures/n-e/forms/02_総合試験_小計あり.xlsx')));
  assert.deepEqual(take(d.tables[0]).breaks.map((b) => b.row), [2, 5, 6, 8, 9]);
});
test('N4: 非表示の行と列は捨てずに読み、非表示だったことを返す', async () => {
  const d = await IO.readFile('05.xlsx', new Uint8Array(read('./fixtures/n-e/forms/05_不具合_非表示あり.xlsx')));
  assert.deepEqual(d.tables[0].hidden, { rows: [3], cols: ['社内メモ'] });
  assert.ok(take(d.tables[0]).items.some((x) => x.id === 'D-2'));
});

test('N16: Redmine 6.0.5 の実際の書出し（日本語・英語、既定の列・全列）が、トラッカーごとに正しい列へ入る', async () => {
  const want = answers('products');
  const got = (await audit(path('./fixtures/n-e/products'), want)).filter((r) => r.name.startsWith('redmine'));
  assert.equal(got.length, 4);
  assert.deepEqual(wrong(got), []);
});
test('N16: Jira の実際の書出しで、Bug は不具合、Story と Epic は要求、Task は課題の正しい列へ入る', async () => {
  const got = (await audit(path('./fixtures/n-e/products'), answers('products'))).filter((r) => r.name.startsWith('jira'));
  assert.equal(got.length, 2);
  assert.deepEqual(wrong(got), []);
});
test('N16: TestRail の実際の書出しが、必須試験と試験結果の正しい列へ入り、不合格4件が残る', async () => {
  const got = (await audit(path('./fixtures/n-e/products'), answers('products'))).filter((r) => r.name.startsWith('testrail'));
  assert.equal(got.length, 2);
  assert.deepEqual(wrong(got), []);
  const run = csv('run.csv', read('./fixtures/n-e/products/testrail-run.csv').toString());
  const r = take(run[0], { version: 'V1' });
  assert.deepEqual(r.items.filter((x) => x.status === 'fail').map((x) => x.testId), ['C1399', 'C1401', 'C1404', 'C1405']);
  assert.ok(r.items.every((x) => x.at === '2025-02-24' && x.version === 'V1'));
});
test('N16: 状態・優先度・閉じ方の値を英語版と日本語版で同じに読む', () => {
  const jira = (head, rows) => csv('j.csv', [head, ...rows].join('\n'));
  const en = jira('Summary,Issue key,Issue Type,Status,Priority,Resolution', ['a,A-1,Bug,Done,Highest,Fixed', "b,A-2,Bug,Closed,High,Won't Do", 'c,A-3,Bug,To Do,Low,', 'd,A-4,Bug,Done,Lowest,Duplicate', 'e,A-5,Bug,In Progress,Medium,Unresolved']);
  const ja = jira('要約,課題キー,課題タイプ,ステータス,優先度,解決状況', ['a,A-1,バグ,完了,最高,修正済み', 'b,A-2,バグ,クローズ,高,対応しない', 'c,A-3,バグ,To Do,低,', 'd,A-4,バグ,完了,最低,重複', 'e,A-5,バグ,進行中,中,未解決']);
  const plain = (t) => take(t[0]).items.map(({ raw: _, ...x }) => x);
  assert.deepEqual(plain(en), plain(ja));
  assert.deepEqual(plain(en).map((x) => [x.severity, x.status, x.closedAs ?? '']), [
    ['Critical', 'closed', '修正'],
    ['High', 'closed', '却下'],
    ['Low', 'open', ''],
    ['Low', 'closed', '重複'],
    ['Medium', 'open', ''],
  ]);
  const run = csv('t.csv', 'ID,Title,Case ID,Run ID,Status,Tested On,Version,Run Configuration\nT1,a,C1,R1,Passed,20/07/2026 23:10,V2,Chrome\nT2,b,C2,R1,Failed,,V2,Chrome\nT3,c,C3,R1,Blocked,,V2,Chrome\nT4,d,C4,R1,Untested,,V2,Chrome\nT5,e,C5,R1,Retest,,V2,Chrome\n');
  assert.deepEqual(take(run[0]).items.map((x) => x.status), ['pass', 'fail', 'notrun', 'notrun', 'notrun']);
  assert.deepEqual([take(run[0]).items[0].at, take(run[0]).items[0].version, take(run[0]).items[0].condition], ['2026-07-20', 'V2', 'Chrome']);
});
test('N16: 固有の見出しがそろわない表には定型を当てず、知らない種別と月日の順が分からない日付は決めつけない', () => {
  assert.equal(csv('x.csv', 'Summary,Issue key,Status\na,A-1,Done\n')[0].part, undefined);
  assert.equal(csv('x.csv', 'ID,Title,Section\nC1,a,b\n')[0].part, undefined);
  const mixed = csv('x.csv', 'Summary,Issue key,Issue Type,Status,Due date\na,A-1,Task,Open,01/02/2027\nb,A-2,Idea,Open,\n');
  assert.deepEqual(mixed.map((t) => t.guess.target), ['issues', '']);
  assert.equal(take(mixed[0]).items[0].due, '');
  assert.equal(take(mixed[0]).invalid.length, 1);
});

test('N5: 覚えた対応は見出しの並びが同じときだけ当たり、書き出して読み直しても同じになる', () => {
  const list = PM.rememberPreset([], { header: ['番号', 'メモ', ''], target: 'issues', mapping: { id: 0, title: 1 }, at: '2026-12-29' });
  assert.equal(PM.findPreset(list, [['表題'], ['番　号'.replace('　', ''), 'メモ'], ['1', 'a']]).headerRow, 1);
  assert.equal(PM.findPreset(list, [['メモ', '番号']]), null);
  assert.equal(PM.findPreset(list, [['番号', 'メモ']], 'Jira 課題'), null);
  const file = IO.readText('m.json', JSON.stringify(PM.exportPresets(list)), '.json');
  assert.equal(file.kind, 'maps');
  assert.deepEqual(file.maps, list);
  assert.deepEqual(PM.mergePresets(list, file.maps), list);
  assert.deepEqual(PM.forgetPreset(list, list[0].key), []);
  const twice = PM.rememberPreset(list, { header: ['番号', 'メモ'], target: 'risks', mapping: { id: 0, title: 1 } });
  assert.deepEqual(twice.map((x) => x.target), ['risks']);
});
test('N5: 壊れた対応のファイルは、理由を示して断る', () => {
  const bad = { schema: PM.PRESETS, maps: [null, { header: ['a'], target: '__proto__', mapping: { id: 0 } }, { header: ['a'], target: 'issues', mapping: { id: 3 } }, { header: ['a'], target: 'issues', mapping: { zzz: 0 } }, { header: ['a'], target: 'issues', mapping: { title: 0 } }] };
  const r = IO.readText('m.json', JSON.stringify(bad), '.json');
  assert.equal(r.maps.length, 1);
  assert.deepEqual(r.refused.map((x) => x.row), [1, 2, 3, 4]);
});
