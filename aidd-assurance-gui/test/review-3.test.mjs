// 3回目の別担当の審査で見つかった不具合の再発を防ぐ試験。手順と期待は審査担当の報告に合わせる。
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as E from '../src/engine.js';
import * as IO from '../src/io.js';
import { patch } from './golden-util.mjs';

const read = (f) => JSON.parse(readFileSync(new URL(`../data/${f}`, import.meta.url)));
const cat = read('catalog.json'); const { base } = read('golden-add.json');
const judge = (p) => { const r = E.analyze(p, cat); const c = Object.fromEntries(r.release.checklist.map((k) => [k.id, k])); return { r, rec: r.release.recommendation, st: (id) => c[id].state, ev: (id) => c[id].evidence, has: (rule, target) => r.findings.some((f) => f.ruleId === rule && (target === undefined || f.target === target)) }; };
const on = (...ops) => judge(patch(base, ops));
const OK = '出荷可の勧告'; const NG = '出荷保留の勧告'; const WAIT = '出荷保留の勧告（確認待ち）';
const at = (list, id) => base[list].findIndex((x) => x.id === id);

test('反復試験: 重要かどうか・計画回数の空欄を、重要でない・1回と読まない', () => {
  const rep = (o) => on(['set', 'repeats', [{ caseId: 'X', planned: 3, results: ['pass', 'fail', 'pass'], ...o }]]);
  for (const o of [{}, { critical: '' }, { critical: true }, { critical: true, planned: null, results: ['pass'] }, { critical: true, planned: 0, results: [] }, { critical: true, planned: -1, results: ['pass'] }]) assert.match(rep(o).rec, /^出荷保留/, JSON.stringify(o));
  assert.equal(rep({ critical: false }).rec, OK); assert.equal(rep({ critical: true, results: ['pass', 'pass', 'pass'] }).rec, OK);
  assert.match(rep({}).r.audit.findings.find((f) => f.ruleId === 'TA-20').evidence, /X（重要かどうか 未記入）/); assert.match(rep({ critical: true, planned: null, results: ['pass'] }).r.audit.findings.find((f) => f.ruleId === 'TA-20').evidence, /X（計画回数 空欄）/);
});
test('体制: 必要な役割の「重要」の空欄を、重要でないと読まない', () => {
  const need = (o) => on(['add', 'roleNeeds', { role: 'R13', requiredLevel: 3, hours: 8, ...o }]);
  assert.equal(need({}).rec, WAIT); assert.match(need({ critical: '' }).ev('RL-11'), /重要かどうかが未記入/); assert.equal(need({ critical: true }).rec, NG); assert.equal(need({ critical: false }).rec, OK);
});
test('体制: 必要な役割の不足は、要員ではなく必要な役割に加えるものとして示す', () => {
  const i = base.roleNeeds.findIndex((n) => n.role === 'R03'); assert.match(on(['del', `roleNeeds.${i}`]).ev('RL-11'), /「必要な役割」にない: .*PM/);
});
test('追跡: 根拠の要求IDが空欄の変更があれば、確認待ちにする', () => {
  const c = (reqIds) => on(['add', 'changes', { id: 'C2', reqIds, author: 'dev-01', reviewer: 'TL-1', reviewedVersion: 'V2', critical: true, controlChange: false, aiUsed: false }]);
  assert.equal(c([]).st('RL-2'), 'unknown'); assert.match(c([]).ev('RL-2'), /要求IDのない変更: C2/); assert.equal(c(['R9']).st('RL-2'), 'unknown'); assert.equal(c(['R1']).rec, OK);
});
test('矛盾: 遮断したのに合格と書かれたAI実行は、確認待ちにする', () => {
  const run = (dest, blocked, result) => on(['set', 'aiRuns.0.dest', dest], ['set', 'aiRuns.0.blocked', blocked], ['set', 'aiRuns.0.result', result]);
  assert.equal(run('PROD', true, 'pass').rec, WAIT); assert.match(run('PROD', true, 'pass').ev('RL-8'), /遮断.*合格/); assert.equal(run('PROD', false, 'pass').rec, NG); assert.equal(run('PROD', true, 'denied').rec, OK); assert.equal(run('DEV', true, 'fail').rec, OK);
});
test('矛盾: 重要な要求の試験がどれも重要でなければ、確認待ちにする', () => {
  const both = (i, v) => [['set', `requiredTests.${i}.critical`, v], ['set', `requiredBaseline.items.${i}.critical`, v]];
  assert.equal(on(...both(2, false), ...both(3, false)).st('RL-2'), 'unknown'); assert.match(on(...both(2, false), ...both(3, false)).ev('RL-2'), /R2/); assert.equal(on(...both(3, false)).rec, OK);
});
test('日付: 代行の期限が空欄か読めなければ、代行に数えない', () => {
  const only = (until) => on(['set', `people.${at('people', 'TL-1')}.deputyFor`, 'R08'], ['set', `people.${at('people', 'TL-1')}.deputyUntil`, until], ['del', `people.${at('people', 'TL-2')}`]);
  for (const v of ['', '2026/04/01', '来月']) { assert.equal(only(v).st('RL-11'), 'unknown', v); assert.match(only(v).ev('RL-11'), /代行の期限/); } assert.equal(only('2026-04-01').rec, NG); assert.equal(only('2026-12-31').st('RL-11'), 'ok');
});
// 残課題は終結の関門（G5）の条件で、出荷の11条件には入らない
test('日付: 未完了の課題の期限が読めない、または過ぎていれば、終結の関門を確認待ちにする', () => {
  const due = (v, status = 'open') => on(['set', 'issues', [{ id: 'I1', title: '通知の文面', owner: 'PM-1', due: v, status }]]);
  const g5 = (x) => x.r.gates.gates.find((g) => g.id === 'G5').conditions.find((c) => c.id === 'G5-3');
  for (const v of ['6月末', '2020-01-01', '2026/12/01']) { assert.equal(g5(due(v)).state, 'unknown', v); assert.match(g5(due(v)).evidence, /I1/); } assert.equal(g5(due('2026-12-31')).state, 'ok'); assert.equal(g5(due('2020-01-01', 'closed')).state, 'ok'); for (const v of ['', '未定']) assert.equal(g5(due(v)).state, 'ng', v);
});
test('統制: 強制していても、動くことを確かめていなければ確認待ちにする', () => {
  base.controls.forEach((c, i) => { const x = on(['set', `controls.${i}.testedAt`, '']); assert.match(x.rec, /^出荷保留/, c.area); });
});
test('協力会社: 保持期間が数でない、または負なら、照合できない項目にする', () => {
  const terms = { training: false, retentionDays: 30, region: '国内', logs: true, deletion: true }; const v = (retentionDays, side = 'actual') => { const c = { aiAllowed: true, tools: ['ToolA'], subcontract: '禁止', approvedSubs: [], ...terms }; const a = { ...terms }; (side === 'actual' ? a : c).retentionDays = retentionDays; return E.checkVendors({ aiRuns: [], vendors: [{ id: 'VD-1', name: 'A社', contract: c, actual: a, declared: { aiUsed: true, tools: ['ToolA'] }, subs: [], deliverables: [{ id: 'D1' }] }] }).findings.map((f) => f.ruleId); };
  for (const d of ['無期限', -1]) { assert.ok(v(d).includes('VN-15'), String(d)); assert.ok(v(d, 'contract').includes('VN-15'), String(d)); } assert.ok(v(90).includes('VN-14')); assert.ok(!v(30).includes('VN-15')); assert.ok(!v(0).includes('VN-15'));
});
// 一覧の確定日は、画面が操作した日を記録する。基準日を前にしたまま確定し直しても成立とする（TG72）ので、基準日との前後は問わない
test('日付: 基準日より後の実行日・承認日・AI実行日は、確認待ちにする', () => {
  const all = base.testResults.map((_, i) => ['set', `testResults.${i}.at`, '2030-01-01']); assert.equal(on(...all).rec, WAIT); assert.match(on(...all).ev('RL-6') + on(...all).r.audit.expected.evidence, /基準日 .* より後/);
  assert.match(on(['set', 'requiredTests.0.expectedAt', '2030-01-01']).rec, /^出荷保留/);
  for (const [path, v] of [['aiRuns.0.at', '2026-05-10']]) { const x = on(['set', path, v]); assert.equal(x.rec, WAIT, path); }
});
test('承認者: 空欄の代わりの記号や語、日付を、承認者と読まない', () => {
  for (const v of ['-', '—', 'ー', '未', '未承認', '未定', '不明', 'なし', 'N/A', '？', ' ', '　', '2026-03-20', '令和8年3月20日', '2026年3月']) { const x = on(['set', 'requirements.0.approvedBy', v]); assert.match(x.rec, /^出荷保留/, `「${v}」`); assert.ok(x.ev('RL-2').includes('R1'), v); }
  for (const [path, id] of [['requiredBaseline.approvedBy', 'RL-2'], ['aiPolicy.approvedBy', 'RL-8'], ['changes.0.reviewer', 'RL-5'], ['release.residualRisks.0.acceptedBy', 'RL-9'], ['requiredTests.0.expectedBy', 'RL-6']]) assert.match(on(['set', path, '未定']).rec, /^出荷保留/, `${path} ${id}`);
  for (const v of ['-', ' ', '未確認']) assert.equal(on(['set', 'gates.G3-2.note', v]).rec, WAIT, `記録の所在「${v}」`);
  assert.equal(on(['set', 'requirements.0.approvedBy', '無藤']).rec, OK, '人の名前は残す');
});
test('承認者: 要求の承認は、変更の作成者とAIの名前では認めない', () => {
  for (const v of ['dev-01', 'ToolA']) { const x = on(['set', 'requirements.0.approvedBy', v]); assert.equal(x.rec, NG, v); assert.match(x.ev('RL-2'), new RegExp(v)); }
});
test('監査: 確定した一覧から外れた試験があれば、監査の結論も受入保留にする', () => {
  const x = on(['del', 'requiredTests.0'], ['del', 'testResults.0']); assert.equal(x.r.audit.verdict, '受入保留の勧告'); assert.ok(x.r.audit.reasons.some((t) => t.includes('確定後に変わった')));
});
test('不具合: 重複・却下で閉じたものは、理由と判断者があれば再現試験を求めない', () => {
  const bug = (o) => on(['add', 'defects', { id: 'B7', title: 'B1と同じ', severity: 'High', status: 'closed', ...o }]);
  assert.equal(bug({}).st('RL-4'), 'unknown'); assert.equal(bug({ closedAs: '重複', closeReason: 'B1と同じ', closedBy: 'QA-1' }).rec, OK); assert.equal(bug({ severity: '', closedAs: '却下', closeReason: '仕様どおり', closedBy: 'QA-1' }).rec, OK);
  for (const o of [{ closedAs: '重複' }, { closedAs: '却下', closeReason: '仕様' }, { closedAs: '却下', closeReason: '-', closedBy: 'QA-1' }, { closedAs: '修正', closeReason: '直した', closedBy: 'QA-1' }]) assert.equal(bug(o).st('RL-4'), 'unknown', JSON.stringify(o));
  assert.match(bug({ closedAs: '重複' }).r.findings.find((f) => f.ruleId === 'DF-01').evidence, /理由と判断者/);
});

const load = (csv, more = {}) => { const t = IO.readText('a.csv', csv, '.csv').tables[0]; const g = t.guess; return { g, t, ...IO.mapRows(t.rows.slice(g.headerRow + 1), g.target, g.mapping, { version: 'V2', condition: 'C', headerRow: g.headerRow, header: t.rows[g.headerRow], ...more }) }; };
test('取込み: 承認日の列を承認者に対応付けない', () => {
  const m = load('要求番号,要求内容,版,承認日\nR7,本人の予約だけを表示する。,v1,令和8年3月20日'); assert.equal(m.g.mapping.approvedBy, undefined); assert.equal(m.items[0].approvedBy, '');
  assert.equal(load('要求番号,要求内容,版,承認日,承認者\nR7,本人の予約だけを表示する。,v1,2026-03-20,業務責任者').items[0].approvedBy, '業務責任者');
  const t = load('試験ID,確認内容,要求ID,期待値の根拠,承認日,承認者\nT7,拒否する,R7,仕様,2026-03-20,業務責任者').items[0]; assert.deepEqual([t.expectedAt, t.expectedBy], ['2026-03-20', '業務責任者']);
});
test('取込み: 再委託先の「なし」「-」を会社名と読まない', () => {
  for (const v of ['なし', '-', '無し', 'N/A', '']) { const m = load(`会社名,AI利用可,契約のツール,再委託の可否,再委託先,AI利用の申告\nA社,可,ToolA,禁止,${v},あり`); assert.deepEqual(m.items[0].subs || [], [], v); }
  assert.deepEqual(load('会社名,AI利用可,契約のツール,再委託の可否,再委託先,AI利用の申告\nA社,可,ToolA,禁止,A2社,あり').items[0].subs, ['A2社']);
});
test('取込み: リスクの「許容しない」を読み、列がなければ未記入のまま、画面で選んだ値を使う', () => {
  const m = load('リスク,発生確率,対策費,許容しない\n共通説明の誤り,10,6,いいえ\n情報の流出,5,3,はい\n遅延,5,3,'); assert.deepEqual(m.items.map((x) => x.intolerable), [false, true, '']);
  const none = 'リスク,発生確率,対策費\n遅延,5,3'; assert.equal(load(none).items[0].intolerable, ''); assert.equal(load(none, { intolerable: 'false' }).items[0].intolerable, false);
});
test('取込み: AI実行の「完了」を読み、読めない結果は値を示して「不明」にする', () => {
  const run = (v) => load(`実行ID,変更ID,会社,利用者,ツール,モデル,操作,送信先,情報区分,時間（分）,費用,結果,実行日\nAI-1,C1,自社,dev-01,ToolA,m1,編集,DEV,合成,5,100,${v},2026-04-15`);
  for (const v of ['完了', '正常終了', '採用', '修正して採用', '成功']) assert.equal(run(v).items[0].result, 'pass', v); assert.equal(run('中断').items[0].result, 'error');
  const odd = run('様子見'); assert.equal(odd.items[0].result, 'unknown'); assert.deepEqual(odd.invalid.map((x) => [x.row, x.key, x.value]), [[2, 'result', '様子見']]);
  const x = judge({ ...base, aiRuns: odd.items }); assert.equal(x.rec, WAIT); assert.match(x.ev('RL-8'), /結果が不明/); assert.equal(judge({ ...base, aiRuns: run('完了').items }).rec, OK);
});
test('取込み: 試験結果の「完了」は、合格と読まない', () => { assert.equal(IO.normalizeStatus('完了'), 'unknown'); });
test('取込み: 不具合の却下・重複を、解決と区別して残す', () => {
  const m = load('不具合番号,件名,重大度,状態,閉じた理由,判断者\nB7,B1と同じ,高,重複,B1と同じ,QA-1\nB8,落ちる,高,解決,,\nB9,仕様,中,却下,仕様どおり,QA-1\nB10,別件,低,未対応,,');
  assert.deepEqual(m.items.map((x) => [x.id, x.status, x.closedAs || '']), [['B7', 'closed', '重複'], ['B8', 'closed', '修正'], ['B9', 'closed', '却下'], ['B10', 'open', '']]); assert.deepEqual([m.items[0].closeReason, m.items[0].closedBy], ['B1と同じ', 'QA-1']);
});
test('取込み: 「版数」「不具合番号」と、「重要度: 高」の書き方を読む', () => {
  const m = load('要求番号,要求内容,版数,承認者,重要度\nR1,a,v1,x,重要度: 高\nR2,b,v1,x,重要度: 中\nR3,c,v1,x,重要度: 低\nR4,d,v1,x,様子見'); assert.deepEqual(m.items.map((x) => x.critical), [true, false, false, true], '読めない値は重要な側に置いて知らせる'); assert.equal(m.items[0].version, 'v1'); assert.deepEqual(m.invalid.map((x) => x.value), ['様子見']);
});
test('取込み: 2段の見出しは、下の段を添えて区別し、見出しの続きを結果に数えない', () => {
  const rows = [['試験結果報告書', '', '', '', ''], ['No.', '試験項目', '試験項目', '合否', '実施日'], ['No.', '番号', '試験内容', '合否', '実施日'], ['1', 'T01', '本人の予約', '○', '2026-04-01'], ['2', 'T02', '他人の予約', '×', '2026-04-02']];
  const [r2, g] = [IO.joinHeader(rows), IO.guessTable(IO.joinHeader(rows))]; assert.equal(g.target, 'testResults'); assert.deepEqual(r2[g.headerRow], ['No.', '試験項目 番号', '試験項目 試験内容', '合否', '実施日']);
  const m = IO.mapRows(r2.slice(g.headerRow + 1), g.target, g.mapping, { headerRow: g.headerRow, header: r2[g.headerRow] }); assert.deepEqual(m.items.map((x) => [x.testId, x.status]), [['T01', 'pass'], ['T02', 'fail']]);
  const plain = [['試験ID', '結果'], ['T1', 'OK'], ['T1', 'OK']]; assert.deepEqual(IO.joinHeader(plain), plain, '1段の見出しは変えない');
});
test('JUnit: Playwright で再実行して合格に変わった試験は、不合格の記録も残す', () => {
  const xml = (body) => `<testsuites tests="1"><testsuite name="a" tests="1"><testcase name="TP05 予約" classname="a.spec.js" time="0.01">${body}</testcase></testsuite></testsuites>`; const ctx = (x) => `<system-out>\n<![CDATA[\n[[ATTACHMENT|test-results/a-TP05/${x}]]\n]]>\n</system-out>`;
  assert.deepEqual(IO.parseJunit(xml(ctx('error-context.md'))).map((r) => r.status), ['fail', 'pass']); assert.deepEqual(IO.parseJunit(xml(ctx('screen.png'))).map((r) => r.status), ['pass']);
  assert.deepEqual(IO.parseJunit(xml(`<properties><property name="fail" value=""></property></properties>${ctx('error-context.md')}`)).map((r) => r.status), ['pass'], '失敗を期待した試験');
});
test('JUnit: Go・Java の「TestT01」から試験IDを読む', () => {
  const id = (name) => IO.parseJunit(`<testsuite tests="1"><testcase classname="example.com/yoyaku" name="${name}" time="0"/></testsuite>`)[0].testId;
  assert.deepEqual(['TestT01', 'TestT04/拒否', 'testTC12本人の予約', 'TestTC-012', 'test_T07[allow]', 'TEST01', 'TESTA01', 'TestOnlyOwner'].map(id), ['T01', 'T04', 'TC12', 'TC-012', 'T07', 'TEST01', 'TESTA01', 'TestOnlyOwner']);
});
test('監査: 1つの試験IDに引数違いの試験があるときは、最も悪い試験の状態を採る', () => {
  const xml = (...l) => `<testsuite tests="${l.length}">${l.map(([n, b]) => `<testcase classname="a" name="test_T02[${n}]" time="0.1">${b}</testcase>`).join('')}</testsuite>`; const bad = '<failure message="x"/>'; const err = '<error message="x"/>'; const skip = '<skipped/>';
  const of = (...l) => { const rows = IO.parseJunit(xml(...l), { version: 'V2', condition: 'C' }); const x = E.auditTests({ project: { candidateVersion: 'V2', asOf: '2026-12-31' }, requiredTests: [{ testId: 'T02', condition: 'C', critical: true, basis: 'spec' }], testResults: rows }); return { ...x.items[0], conflict: x.findings.some((f) => f.ruleId === 'TA-21') }; };
  assert.deepEqual([of(['a', ''], ['b', '']).state, of(['a', ''], ['b', '']).reason], ['合格確定', '合格2']);
  const x = of(['a', ''], ['b', bad], ['c', '']); assert.equal(x.state, '不合格'); assert.match(x.reason, /test_T02\[b\]/); assert.equal(x.conflict, false, '別々の試験の合格と不合格は、記録の矛盾ではない');
  assert.equal(of(['a', ''], ['b', err]).state, '実行不能'); assert.equal(of(['a', ''], ['b', skip]).state, '有効記録なし'); assert.equal(of(['a', bad], ['a', '']).state, '結果不安定'); assert.equal(of(['a', bad], ['a', '']).conflict, true); assert.equal(of(['a', err], ['a', '']).state, '合格確定', '同じ試験の再実行');
});
test('JUnit: 同じ試験を複数のブラウザで実行した記録は、分けて残す', () => {
  const suite = (host, body) => `<testsuite name="a.spec.js" hostname="${host}" tests="1"><testcase name="T05 予約" classname="a.spec.js" time="0.1">${body}</testcase></testsuite>`;
  const rows = IO.parseJunit(`<testsuites>${suite('chromium', '')}${suite('webkit', '<error message="x"/>')}</testsuites>`); assert.deepEqual(rows.map((r) => [r.testId, r.name, r.status]), [['T05', 'T05 予約（chromium）', 'pass'], ['T05', 'T05 予約（webkit）', 'error']]);
  assert.equal(IO.parseJunit(`<testsuites>${suite('pc-1', '')}</testsuites>`)[0].name, 'T05 予約');
});
test('JUnit: 必須一覧の試験IDが1桁や独自の形でも、試験名から見つける', () => {
  const id = (name, testIds) => IO.parseJunit(`<testsuite tests="1"><testcase classname="a" name="${name}" time="0"/></testsuite>`, { testIds })[0].testId;
  assert.equal(id('予約 › TP1 本人の予約', ['TP1', 'TP10']), 'TP1'); assert.equal(id('予約 › TP10 他人の予約', ['TP1', 'TP10']), 'TP10'); assert.equal(id('結合-1-2 の確認', ['結合-1', '結合-1-2']), '結合-1-2'); assert.equal(id('testT1ok', ['T1']), 'T1'); assert.equal(id('T05 予約', ['TP1']), 'T05'); assert.equal(id('予約 › TP1 本人', []), '予約 › TP1 本人');
  assert.equal(id('予約は3 件まで', ['3']), '予約は3 件まで', '数字だけのIDは探さない'); assert.equal(id('T-1-2 の確認', ['T-1']), 'T-1-2 の確認'); assert.equal(id('TP2 の前に TP1 を実行', ['TP1', 'TP2']), 'TP2');
});
test('体制: 評価日だけ、または評価者だけが空欄の力量を、実演済みと数えない', () => {
  for (const k of ['assessedAt', 'evaluator']) for (const role of ['R08', 'R11', 'R03']) {
    const who = base.people.map((x, i) => [x, i]).filter(([x]) => (x.levels[role] || 0) > 0); const x = on(...who.map(([, i]) => ['set', `people.${i}.${k}`, '']));
    assert.equal(x.st('RL-11'), 'unknown', `${role} ${k}`); assert.match(x.ev('RL-11'), /実演の記録なし/);
  }
});
test('日付: まだ実行していない試験でも、基準日より後の期待値の承認日を記録済みと数えない', () => {
  const at = (v) => on(['del', 'testResults.0'], ['set', 'requiredTests.0.expectedAt', v]).r.audit.findings.filter((f) => f.ruleId === 'TA-27'); const id = base.requiredTests[0].testId;
  assert.deepEqual(at(base.requiredTests[0].expectedAt), []); assert.equal(at('2026-05-01').length, 1); assert.match(at('2026-05-01')[0].evidence, new RegExp(`${id}.*2026-05-01 は基準日 2026-04-20 より後`));
});
test('はい・いいえに読めない値は、違いなしと扱わず空欄として確かめる', () => {
  const terms = { training: false, retentionDays: 30, region: '国内', logs: true, deletion: true }; const v = { id: 'VD-1', name: 'A社', contract: { aiAllowed: true, tools: ['ToolA'], subcontract: '禁止', approvedSubs: [], ...terms }, actual: { ...terms }, declared: { aiUsed: true, tools: ['ToolA'] }, subs: [], deliverables: [{ id: 'D1', changeId: 'C1', version: 'V2', testReportVersion: 'V2', testedHash: 'h', deliveredHash: 'h', hasRequirementMap: true, hasBuildInfo: true, hasExecutionLog: true }] };
  const rec = (...ops) => on(['set', 'vendors', [v]], ['set', 'aiRuns.0.company', 'A社'], ...ops); assert.equal(rec().st('RL-8'), 'ok');
  for (const k of ['contract.aiAllowed', 'contract.training', 'actual.logs', 'actual.deletion', 'declared.aiUsed', 'deliverables.0.hasExecutionLog']) assert.match(rec(['set', `vendors.0.${k}`, '要確認']).rec, /^出荷保留/, k);
  assert.equal(on(['set', 'aiRuns.0.dest', 'PROD'], ['set', 'aiRuns.0.blocked', '要確認']).rec, NG, '遮断したかどうかが読めない範囲外の実行');
});
