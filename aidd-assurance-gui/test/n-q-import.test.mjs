// 製品ごとの「解決」の読み方（Redmine・Jira・分からない表）と、TestRail の対象版の候補
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as IO from '../src/io.js';
import * as E from '../src/engine.js';

const load = (f) => JSON.parse(readFileSync(new URL(`../data/${f}`, import.meta.url)));
const CAT = load('catalog.json'); const { base } = load('golden-add.json');
const decide = (defects) => { const { release } = E.analyze({ ...structuredClone(base), defects }, CAT); return [release.recommendation, release.checklist.map((c) => [c.id, c.state])]; };
const sample = (n) => readFileSync(new URL(`./fixtures/n-e/products/${n}`, import.meta.url));
const csv = async (text) => (await IO.readFile('a.csv', new Uint8Array(Buffer.from(text)))).tables;
const take = (t, more = {}) => IO.mapRows(t.rows.slice(t.guess.headerRow + 1), t.guess.target, t.guess.mapping, { product: t.product, headerRow: t.guess.headerRow, header: t.rows[t.guess.headerRow], nos: t.nos?.slice(t.guess.headerRow + 1), ...more });

test('N16: Redmine の「解決」は未完了、「終了」「却下」だけを完了と読む。既定の条件（未完了のみ）の書出しは全件が未完了になる', async () => {
  for (const l of ['ja', 'en']) {
    const all = take((await csv(sample(`redmine-${l}-all.csv`))).find((t) => t.guess.target === 'defects'));
    assert.deepEqual(all.items.map((x) => [x.id, x.status, x.closedAs ?? '']), [['4', 'open', ''], ['3', 'closed', '却下'], ['2', 'closed', ''], ['1', 'open', '']], l);
    assert.deepEqual(all.solved.map((x) => [x.value, x.status]), [[l === 'ja' ? '解決' : 'Resolved', 'open']]);
    // Redmine 自身が未完了として残した行
    for (const t of await csv(sample(`redmine-${l}-default.csv`))) if (['defects', 'issues'].includes(t.guess.target)) assert.ok(take(t).items.every((x) => x.status === 'open'), `${l} ${t.guess.target}`);
  }
  const [t] = await csv('#,Tracker,Subject,Status,Priority\n1,Bug,a,Done,Urgent\n2,Bug,b,完了,Urgent\n3,Bug,c,Closed,Urgent\n4,Bug,d,Rejected,Urgent\n');
  assert.deepEqual(take(t).items.map((x) => x.status), ['open', 'open', 'closed', 'closed'], '足した状態の名前だけでは完了と決めない');
  assert.deepEqual(take(t).solved.map((x) => x.row), [2, 3]);
});
test('N16: Jira の Resolved は完了のまま。製品が分からない表の「解決」は、どちらで読んだかを行番号つきで返す', async () => {
  const [bug, task] = await csv('Summary,Issue key,Issue Type,Status,Priority\na,A-1,Bug,Resolved,Highest\nb,A-2,Task,Resolved,High\n');
  for (const t of [bug, task]) { assert.equal(take(t, { resolved: 'open' }).items[0].status, 'closed'); assert.deepEqual(take(t).solved, []); }
  const [form] = await csv('不具合ID,件名,重大度,状態\nB1,a,Critical,解決\nB2,b,Critical,Resolved\nB3,c,High,解決済み\nB4,d,High,完了\n');
  assert.equal(form.product, undefined);
  assert.deepEqual(take(form, { resolved: 'open' }).items.map((x) => x.status), ['open', 'open', 'closed', 'closed']);
  assert.deepEqual(take(form, { resolved: 'open' }).solved, [{ row: 2, value: '解決', status: 'open' }, { row: 3, value: 'Resolved', status: 'open' }]);
  assert.deepEqual(take(form, { resolved: 'closed' }).items.map((x) => [x.status, x.closedAs]), [['closed', '修正'], ['closed', '修正'], ['closed', '修正'], ['closed', undefined]]);
});
test('N16: Redmine で解決（確認待ち）の Critical があるとき、出荷の勧告が良い側へ変わらない', async () => {
  const defect = async (status) => take((await csv(`#,トラッカー,題名,ステータス,優先度\n1,バグ,検索すると止まる,${status},今すぐ\n`))[0]).items;
  assert.equal((await defect('解決'))[0].severity, 'Critical');
  const [solved, working, done] = await Promise.all(['解決', '進行中', '終了'].map(defect));
  assert.deepEqual(decide(solved), decide(working)); assert.notDeepEqual(decide(solved), decide(done));
  assert.match(decide(solved)[0], /^出荷保留の勧告/);
});

const RUN = 'ID,Title,Case ID,Run ID,Status,Tested On,Version,Run Configuration,Run,Plan,Milestone\n';
const run = async (rows) => (await csv(RUN + rows.map(([v, name, plan, stone], i) => `T${i},a,C${i},R1,Passed,,${v},Chrome,${name},${plan},${stone}\n`).join('')))[0];
test('N16: TestRail の版の列が空のとき、書出しのマイルストーン・ラン名・計画名にある版だけを候補にする', async () => {
  const hint = async (...rows) => (await run(rows)).hint;
  assert.deepEqual(await hint(['', 'Smoke', 'x', 'Release 3.4']), { value: 'Release 3.4', from: 'Milestone「Release 3.4」' });
  assert.deepEqual(await hint(['', 'Regression v2.1.0 (Chrome)', '', '']), { value: 'v2.1.0', from: 'Run「Regression v2.1.0 (Chrome)」' });
  assert.deepEqual(await hint(['', 'Smoke', '計画 1.8', '']), { value: '1.8', from: 'Plan「計画 1.8」' });
  assert.equal(await hint(['', 'Smoke 12', '2026.12.29', '']), undefined, '番号や日付は版とみなさない');
  assert.equal(await hint(['', 'v1.0', '', ''], ['', 'v2.0', '', '']), undefined, '行によって違えば決めない');
  assert.equal(await hint(['V9', 'v1.0', '', '']), undefined, '版の列に値があれば、その列を使う');
  assert.equal((await run([['V9', 'v1.0', '', '']])).guess.mapping.version, 6);
  // 実際の書出し: 版もマイルストーンもなく、候補を作らない。版は空のまま返す
  const [real] = await csv(sample('testrail-run.csv'));
  assert.equal(real.hint, undefined); assert.equal(real.guess.mapping.version, undefined); assert.ok(take(real).items.every((x) => x.version === ''));
});
