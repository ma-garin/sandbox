// 第3段で足した取込みの規則。画面を使わずに確かめる。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile, checkProject, mergeCases, exportCases, checkCases, mapRows } from '../src/io.js';

const enc = (s) => new TextEncoder().encode(s); const kase = (id, title, more = {}) => ({ id, title, cause: '原因', measure: '対策', section: '', tags: [], rules: [], ...more });

test('設計の一覧のCSVを、設計として読み取る', async () => {
  const d = await readFile('設計.csv', enc('設計ID,件名,対応する要求,設計の内容,設計の版,設計の承認者,根拠にした要求の版\nDES-9,照会,"REQ-01、REQ-02",拒否する,d2,TL-1,"REQ-01:v3、REQ-02:v2"\n'));
  const { rows, guess } = d.tables[0]; assert.equal(guess.target, 'designs');
  const { items } = mapRows(rows.slice(guess.headerRow + 1), guess.target, guess.mapping, {});
  assert.deepEqual({ ...items[0] }, { id: 'DES-9', title: '照会', reqIds: ['REQ-01', 'REQ-02'], text: '拒否する', version: 'd2', approvedBy: 'TL-1', reqVersion: 'REQ-01:v3、REQ-02:v2' });
});
test('要求の一覧は、設計の列が加わっても要求として読み取る', async () => {
  const d = await readFile('要求.csv', enc('要求ID,要求,版,承認者\nREQ-01,本人だけが閲覧できる。,v3,業務責任者\n')); assert.equal(d.tables[0].guess.target, 'requirements');
});
test('事例: 書き出して読み込むと同じ内容に戻り、2回目は増えない', () => {
  const own = [kase('KB-U01', '甲', { tags: ['費用'], rules: ['ME-05'] }), kase('KB-U02', '乙')]; const file = JSON.parse(JSON.stringify(exportCases(own))); assert.equal(file.schema, 'aidd-cases/1');
  const got = checkCases(file); assert.deepEqual(got.refused, []); const a = mergeCases([], got.cases); assert.deepEqual(a.cases, own); assert.equal(a.added, 2);
  const b = mergeCases(a.cases, got.cases); assert.deepEqual([b.added, b.skipped, b.cases.length], [0, 2, 2]);
});
test('事例: 同じ番号で内容が違えば新しい番号を付け、もう一度読んでも増えない', () => {
  const own = [kase('KB-U01', '甲')]; const file = [kase('KB-U01', '甲の改訂'), kase('KB-01', '同梱と同じ番号'), kase('', '番号なし')];
  const a = mergeCases(own, file, ['KB-01']); assert.deepEqual(a.cases.map((k) => k.id), ['KB-U01', 'KB-U02', 'KB-U03', 'KB-U04']); assert.deepEqual([a.added, a.moved], [3, 2]); assert.equal(a.cases[0].title, '甲');
  const b = mergeCases(a.cases, file, ['KB-01']); assert.deepEqual([b.added, b.skipped], [0, 3]);
});
test('事例: 使えない行は番号と理由を返し、一覧でないファイルは断る', () => {
  const { cases, refused } = checkCases({ cases: [kase('A', '良'), { title: '対策なし' }, null, [], kase('B', '分類', { tags: '費用' }), kase('C', { a: 1 })] });
  assert.deepEqual(cases.map((k) => k.id), ['A']); assert.deepEqual(refused.map((x) => x.row), [2, 3, 4, 5, 6]); assert.ok(refused.every((x) => x.why)); assert.throws(() => checkCases({ cases: '文字' }), /一覧/);
});
test('案件データ: 新しい項目の形が違えば、項目名を示して断る', () => {
  const p = (more) => ({ project: { name: '案件' }, ...more });
  assert.doesNotThrow(() => checkProject(p({ aiPolicy: { allowedUsers: ['dev-01'], allowedCompanies: ['A社'] }, people: [{ id: 'QA-1', assess: { R11: { premise: '単独' } } }], designs: [{ id: 'D1', text: '内容', version: 'd1' }] }), true));
  assert.throws(() => checkProject(p({ aiPolicy: { allowedUsers: 'dev-01' } })), /allowedUsers/); assert.throws(() => checkProject(p({ people: [{ id: 'QA-1', assess: { R11: '単独' } }] })), /assess/); assert.throws(() => checkProject(p({ designs: [{ id: 'D1', text: ['内容'] }] })), /text/);
});
