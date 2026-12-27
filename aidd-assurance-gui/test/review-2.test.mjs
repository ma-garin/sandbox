// 第2段の独立審査で見つかった不具合の再発を防ぐ試験。手順と期待は審査担当の報告に合わせる。
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as E from '../src/engine.js';
import * as IO from '../src/io.js';
import * as R from '../src/report.js';
import { patch } from './golden-util.mjs';

const read = (f) => JSON.parse(readFileSync(new URL(`../data/${f}`, import.meta.url)));
const cat = read('catalog.json'); const { base } = read('golden-add.json');
const on = (...ops) => { const r = E.analyze(patch(base, ops), cat); return { r, rec: r.release.recommendation, rl: Object.fromEntries(r.release.checklist.map((k) => [k.id, k.state])), has: (rule, target) => r.findings.some((f) => f.ruleId === rule && (target === undefined || f.target === target)) }; };
const OK = '出荷可の勧告'; const NG = '出荷保留の勧告'; const WAIT = '出荷保留の勧告（確認待ち）';
const row = (o) => ['add', 'testResults', { runId: 'RUN-2', testId: 'T2', version: 'V2', condition: 'C', status: 'fail', at: '2026-04-19', source: 'independent', ...o }];

test('判定: 対象版の不合格は、条件が必須一覧と違っても、起票するまで保留にする', () => {
  const x = on(row({ condition: 'D' })); assert.equal(x.rec, NG); assert.ok(x.has('TA-26', 'T2@D'));
  assert.equal(on(row({ condition: 'D', status: 'pass' })).rec, OK); assert.equal(on(row({ version: 'V1' })).rec, OK, '前の版の不合格は、いまの判定を変えない');
});
test('判定: 版・条件・試験IDの空欄や表記の違いで、対象版の不合格と言い切れない行があるあいだは出荷可にしない', () => {
  for (const o of [{ condition: '' }, { condition: 'c' }, { condition: 'Ｃ' }, { version: 'v2' }, { version: 'V2 ' }, { version: 'Ｖ２' }, { testId: 't2' }, { testId: 'T9', version: '' }]) {
    const x = on(row(o)); assert.match(x.rec, /^出荷保留/, JSON.stringify(o)); assert.ok(x.has('TA-24', 'results'), JSON.stringify(o));
  }
});
test('判定: 解決済みの不具合は、いまの不合格の起票に数えない', () => {
  const bug = (status) => ['add', 'defects', { id: 'B9', title: '昔の表示ずれ', severity: 'Low', status, testId: 'T9' }];
  assert.equal(on(row({ testId: 'T9' })).rec, NG); assert.equal(on(row({ testId: 'T9' }), bug('closed')).rec, NG);
  assert.ok(!on(row({ testId: 'T9' }), bug('open')).has('TA-26'));
});
test('判定: 基準日が空欄か読めないときは、承認・受容・対象外・再評価の期限を有効とみなさない', () => {
  for (const asOf of ['', '令和8年4月20日']) {
    const x = on(['set', 'project.asOf', asOf]); assert.equal(x.rec, WAIT, asOf); assert.deepEqual([x.rl['RL-8'], x.rl['RL-9']], ['unknown', 'unknown']);
    assert.equal(on(['set', 'project.asOf', asOf], ['set', 'aiPolicy.validUntil', '2026-04-16'], ['set', 'release.residualRisks.0.due', '2020-01-01']).rec, WAIT);
  }
  // 区切りの違う日付は、文字の順では比べられない
  assert.equal(on(['set', 'aiPolicy.validUntil', '2026/04/01']).rec, WAIT); assert.equal(on(['set', 'release.residualRisks.0.due', '2026/04/01']).rec, WAIT);
});
test('判定: 記録の所在を書かない「成立」の申告は、確かめたことにしない', () => {
  for (const id of ['G0-1', 'G1-3', 'G2-6', 'G3-2', 'G3-9']) assert.equal(on(['set', `gates.${id}`, { state: 'ok', note: '', version: 'V2' }]).rec, WAIT, id);
});
test('判定: 案件に欠かせない役割は、重要の印を外しても出荷の条件に数える', () => {
  const people = base.people.filter((x) => !x.id.startsWith('QA')); const i = base.roleNeeds.findIndex((x) => x.role === 'R11');
  const x = on(['set', 'people', people], ['set', `roleNeeds.${i}.critical`, false]); assert.equal(x.rl['RL-11'], 'ng'); assert.equal(x.rec, NG);
  assert.equal(on(['set', `roleNeeds.${i}.critical`, false]).rec, OK, '担当がそろっていれば印の有無で結果は変わらない');
});
test('判定: 試験の実行日が空欄か読めないときは、期待値の承認が先だったと言わない', () => {
  for (const at of ['', '4/18', undefined]) {
    const x = on(['set', 'testResults', base.testResults.map((r) => ({ ...r, at }))]); assert.equal(x.r.audit.expected.state, 'unknown'); assert.equal(x.rec, WAIT); assert.ok(x.has('TA-27'));
  }
});
test('判定: 変更が挙げるAI実行の記録が別の変更のものなら、照合済みにしない', () => {
  const other = { ...base.changes[0], id: 'C2', title: '別の変更' };
  const x = on(['add', 'changes', other], ['set', 'aiRuns.0.changeId', 'C2']); assert.notEqual(x.rec, OK); assert.ok(x.has('TR-13', 'C1'));
  const y = on(['set', 'changes.0.aiUsed', false], ['set', 'aiRuns.0.changeId', 'C9']); assert.notEqual(y.rec, OK); assert.ok(y.has('TR-17', 'C1'));
});
test('判定: 影響度「大」の案件では、専門審査の非該当を認めない', () => {
  const x = on(['set', 'gates.G3-9', { state: 'na', note: '時間がないため', version: 'V2' }]); assert.equal(x.rec, WAIT);
});
test('判定: 完了見込みが日付にならないほど遠くても、ほかの判定を続ける', () => {
  for (const s of [{ planned: 100, accepted: 0, acceptedPerWeek: 0.000001 }, { planned: 1e9, accepted: 0, acceptedPerWeek: 1 }, { planned: 1e6, accepted: 0, acceptedPerWeek: 1 }]) {
    const x = on(['set', 'schedule', s]); assert.equal(typeof x.rec, 'string'); assert.doesNotMatch(JSON.stringify(x.r.risks.schedule), /\+0|Invalid/);
  }
});

// ここから下は、基準の案件の全項目を1つずつ欠落・空欄・でたらめな値に変えて見つけた見落とし
test('判定: 要求の台帳にない番号への参照が残っていれば、追跡できるとは言わない', () => {
  const x = on(['del', 'requirements.0']); assert.equal(x.rl['RL-2'], 'unknown'); assert.equal(x.rec, WAIT); assert.match(x.r.release.checklist.find((k) => k.id === 'RL-2').evidence, /台帳にない番号への参照: R1/);
});
test('判定: 重要かどうかの空欄を「重要でない」と読まない', () => {
  assert.equal(on(['set', 'requirements.0.critical', '']).rec, WAIT); assert.equal(on(['set', 'requiredTests.0.critical', null], ['set', 'requiredBaseline.items.0.critical', null]).rec, WAIT);
});
test('判定: 一覧を確定した日、残留リスクの内容、構成を変えた日の空欄は確認待ちにする', () => {
  for (const [path, id] of [['requiredBaseline.at', 'RL-2'], ['release.residualRisks.0.title', 'RL-9'], ['aiPolicy.changedAt', 'RL-8']]) { const x = on(['set', path, '']); assert.equal(x.rec, WAIT, path); assert.equal(x.rl[id], 'unknown', path); }
});
test('判定: AI実行の利用者・実行日・結果の空欄と、負の時間・費用を見逃さない', () => {
  for (const [k, v] of [['user', ''], ['at', ''], ['at', '4/15'], ['result', ''], ['result', '完了'], ['minutes', -5], ['cost', -100], ['cost', ''], ['minutes', '五分']]) assert.equal(on(['set', `aiRuns.0.${k}`, v]).rec, WAIT, `${k}=${v}`);
  assert.ok(!on(['set', 'aiRuns.0.result', 'denied'], ['set', 'aiRuns.0.blocked', true]).has('GR-12'), '遮断された実行の「拒否」は、結果の記録として扱う');
  // 負の費用で、ほかの実行の超過を打ち消せない
  const x = on(['set', 'aiRuns.0.cost', 2000], ['add', 'aiRuns', { ...base.aiRuns[0], id: 'AI-2', cost: -1500 }], ['set', 'changes.0.aiRunIds', ['AI-1', 'AI-2']]); assert.ok(x.has('GR-09')); assert.equal(x.rec, NG);
});
test('判定: 台帳にない変更のAI実行は、確かめられない利用として確認待ちにする', () => { const x = on(['add', 'aiRuns', { ...base.aiRuns[0], id: 'AI-9', changeId: 'C9' }]); assert.ok(x.has('GR-11', 'AI-9')); assert.equal(x.rec, WAIT); });
test('判定: 読めない評価日、基準日より後の評価、再評価の期限の空欄は、力量を確かめたことにしない', () => {
  const both = (k, v) => on(...base.people.map((x, i) => [x, i]).filter(([x]) => x.id.startsWith('QA')).map(([, i]) => ['set', `people.${i}.${k}`, v]));
  for (const [k, v] of [['assessedAt', '昨年'], ['assessedAt', '2026-12-01'], ['reassessDue', ''], ['reassessDue', '来年']]) { const x = both(k, v); assert.equal(x.rl['RL-11'], 'unknown', `${k}=${v}`); assert.equal(x.rec, WAIT); }
  const y = on(['set', 'project.asOf', ''], ['set', 'aiPolicy.validUntil', '2026-12-31']); assert.ok(y.has('SK-08'), '基準日がなければ、再評価の期限内かも分からない');
});
test('判定: 重大度・重要の印・許容しない印・再委託の条件の空欄で、保留が出荷可に変わらない', () => {
  const closed = on(['add', 'defects', { id: 'B9', title: '予約が二重になる', severity: '', status: 'closed', testId: '' }]); assert.equal(closed.rl['RL-4'], 'unknown'); assert.ok(closed.has('DF-01', 'B9')); assert.equal(on(['add', 'defects', { id: 'B9', title: '文字のずれ', severity: 'Low', status: 'closed' }]).rec, OK);
  assert.ok(on(['add', 'defects', { id: 'B8', title: '本番で落ちる', severity: '', status: 'open', escaped: true }]).r.findings.some((f) => f.ruleId === 'DF-02' && f.severity === 'High'), '重大度が空欄でも、本番で見つかった不具合を示す');
  assert.equal(on(['set', 'requiredTests.3.critical', false]).rec, NG); assert.equal(on(['set', 'requiredTests.3.critical', false], ['set', 'requiredBaseline.items.3.critical', '']).rl['RL-2'], 'unknown');
  const risk = (more) => on(['set', 'risks', [{ id: 'K1', title: '共通説明の誤り', owner: 'QA責任者', trigger: '参照が偏る', deadline: '2026-06-01', mitigation: 6, avoidable: 20, probability: 10, state: '未着手', ...more }]]).rl['RL-9'];
  assert.deepEqual([risk({ intolerable: true }), risk({ intolerable: '' }), risk({}), risk({ intolerable: false }), risk({ state: '効果確認済み' }), risk({ state: '効果確認済み', verifiedBy: 'QA責任者' })], ['unknown', 'unknown', 'unknown', 'ok', 'unknown', 'ok']);
});
test('照合: 再委託先があるのに契約の再委託条件が空欄なら、確認できない項目として示す', () => {
  const v = (subcontract) => E.checkVendors({ aiRuns: [], vendors: [{ id: 'VD-1', name: 'A社', contract: { aiAllowed: false, subcontract, approvedSubs: ['A2社'] }, declared: { aiUsed: false, tools: [] }, subs: ['A2社'], deliverables: [{ id: 'D1' }] }] }).findings;
  assert.ok(v('').some((f) => f.ruleId === 'VN-12' && f.status === '不明' && f.evidence.includes('再委託条件'))); assert.ok(!v('要承認').some((f) => f.ruleId === 'VN-12')); assert.ok(v('禁止').some((f) => f.ruleId === 'VN-04'));
});
test('判定: 重大度の分からない走査の指摘と、対象版での結果不明を軽く扱わない', () => {
  const f = { feature: 'ソース走査', ruleId: 'SC-02', severity: '', title: '走査の指摘', target: 'a.js:1', evidence: 'x', action: '除く', owner: '担当', section: '4.3' }; assert.equal(on(['set', 'sourceFindings', [f]]).rec, NG); assert.equal(on(['set', 'sourceFindings', [{ ...f, severity: 'Low' }]]).rec, OK);
  assert.match(on(row({ testId: 'X1', status: 'unknown' })).rec, /^出荷保留/); assert.equal(on(row({ testId: 'X1', status: 'unknown', version: 'V1' })).rec, OK);
});
test('判定: 基準日のない対象外の承認、状態のない申告、読めない承認日を有効にしない', () => {
  const ex = ['add', 'exemptions', { testId: 'T5', condition: 'C', reason: '端末なし', approvedBy: 'QA-1', version: 'V2', due: '2026-12-31' }]; const t5 = ['add', 'requiredTests', { ...base.requiredTests[0], testId: 'T5', critical: false }];
  assert.ok(on(t5, ex).r.audit.exemptions[0].accepted); assert.ok(!on(t5, ex, ['set', 'project.asOf', '']).r.audit.exemptions[0].accepted);
  assert.equal(on(['set', 'gates.G0-1', { state: '', note: '記録' }]).rec, WAIT); const x = on(['set', 'requiredTests.0.expectedAt', '4月']); assert.equal(x.r.audit.expected.state, 'unknown'); assert.equal(x.rec, WAIT);
});

const load = (csv, more = {}) => { const t = IO.readText('a.csv', csv, '.csv').tables[0]; const g = t.guess; return { g, t, ...IO.mapRows(t.rows.slice(g.headerRow + 1), g.target, g.mapping, { version: 'V2', condition: 'C', headerRow: g.headerRow, header: t.rows[g.headerRow], ...more }) }; };
const recOf = (p) => E.analyze({ ...base, ...p }, cat).release.recommendation;

test('取込み: 試験IDが空の不合格の行を捨てない。続きの行の合格は、件数だけ知らせる', () => {
  const m = load('試験ID,手順,結果,発行元,実行日\nT1,1,OK,CI,2026-04-18\nT2,1,OK,CI,2026-04-18\nT3,1,OK,CI,2026-04-18\nT4,1,OK,CI,2026-04-18\n,2,NG,CI,2026-04-18\n,3,OK,CI,2026-04-18');
  assert.deepEqual(m.items.map((x) => [x.testId, x.status]), [['T1', 'pass'], ['T2', 'pass'], ['T3', 'pass'], ['T4', 'pass'], ['', 'fail']]);
  assert.equal(m.invalid[0].row, 6); assert.deepEqual(m.dropped.map((d) => d.row), [7]); assert.match(recOf({ testResults: m.items }), /^出荷保留/);
});
test('取込み: 件名が空の不具合と、試験IDが空の必須試験の行を、黙って落とさない', () => {
  const d = load('不具合ID,件名,重大度,状態\nB7,,重大,対応中\n,,,'); assert.deepEqual(d.items.map((x) => [x.id, x.severity, x.status]), [['B7', 'Critical', 'open']]); assert.equal(d.invalid.length, 1); assert.equal(d.dropped.length, 0);
  const t = load('試験ID,試験名,要求ID,重要\nT1,閲覧,R1,○\n,拒否,R2,○'); assert.equal(t.items.length, 1); assert.deepEqual(t.dropped, [{ row: 3, text: '拒否、R2、true' }].map((x) => ({ ...x, text: t.dropped[0].text }))); assert.match(t.dropped[0].text, /拒否、R2/);
});
test('取込み: 合否の列が2つある表では、どちらを使うか選ぶまで結果の列を決めない', () => {
  for (const [a, b] of [['1回目 結果', '2回目 結果'], ['前回結果', '今回結果'], ['結果', '再試験'], ['結果', '判定']]) {
    const m = load(`試験ID,${a},${b},発行元\nT1,OK,OK,CI\nT4,OK,NG,CI`); assert.equal(m.g.target, 'testResults'); assert.equal(m.g.mapping.status, undefined, a); assert.deepEqual(m.g.choices, [1, 2]); assert.ok(m.items.every((x) => x.status === 'unknown'));
  }
  // 期待結果や、合否を書いていない列とは迷わない
  const n = load('試験ID,期待結果,実行結果,判定メモ\nT1,表示される,OK,画面で確認\nT4,拒否される,NG,画面で確認'); assert.equal(n.g.choices, undefined); assert.deepEqual(n.items.map((x) => x.status), ['pass', 'fail']);
});
test('取込み: 「9万円」や見出しの単位を読み、上限の超過を見逃さない。読めない金額は知らせる', () => {
  const run = (cost, head = '費用', min = '5') => load(`実行ID,変更ID,会社,利用者,ツール,モデル,操作,送信先,情報区分,時間（分）,${head},結果,実行日\nAI-1,C1,自社,dev-01,ToolA,m1,編集,DEV,合成,${min},"${cost}",OK,2026-04-15`);
  for (const [v, h] of [['90000', '費用'], ['9万円', '費用'], ['９万', '費用'], ['90,000円', '費用'], ['90', '費用（千円）'], ['9', '費用（万円）']]) { const m = run(v, h); assert.equal(m.items[0].cost, 90000, v); assert.equal(recOf({ aiRuns: m.items }), NG, v); }
  for (const [v, h] of [['$90', '費用'], ['90', '費用（USD）'], ['約9万', '費用'], ['9万5千', '費用']]) { const m = run(v, h); assert.equal(m.items[0].cost, null, v); assert.equal(m.invalid.length, 1, v); assert.notEqual(recOf({ aiRuns: m.items }), OK, v); }
  assert.deepEqual(['5', '5分', '1時間', '1時間30分', '1.5h', '9:30'].map((v) => run('1', '費用', v).items[0].minutes), [5, 5, 60, 90, 90, null]);
});
test('取込み: リスクの金額は、予算の単位にそろえる', () => {
  const risk = (v, head, unit) => load(`リスクID,リスク,発生確率,${head},対策費\nK1,遅延,30%,${v},50`, { unit }).items[0].avoidable;
  assert.deepEqual([risk('300', '影響額', '万円'), risk('300万円', '影響額', '万円'), risk('3000000円', '影響額', '万円'), risk('300', '影響額（万円）', '円'), risk('300万円', '影響額', '')], [300, 300, 300, 3000000, 3000000]);
});
test('取込み: 重要かどうかは「高」「●」なども読み、読めない値は重要として知らせる', () => {
  const req = (v) => load(`要求ID,要求,承認者,版,重要度\nR1,本人だけが閲覧できる,PM-1,1,${v}`); const at = (v) => req(v).items[0].critical;
  for (const v of ['重大', '高', '●', '◎', '★', '✓', 'レ', '最重要', 'A', 'High', '○']) assert.equal(at(v), true, v);
  for (const v of ['中', '低', 'なし', '-', '×', 'B', 'Low', '']) assert.equal(at(v), false, v);
  const m = req('要検討'); assert.equal(m.items[0].critical, true); assert.equal(m.invalid.length, 1);
});
test('取込み: 和暦と8桁の日付を読む。年のない日付は読めない値として知らせ、前後の判断に使わない', () => {
  const res = (d) => load(`試験ID,結果,発行元,実行日\n${['T1', 'T2', 'T3', 'T4'].map((t) => `${t},OK,CI,${d}`).join('\n')}`);
  for (const d of ['2026/4/6', '令和8年4月6日', 'R8.4.6', '令和 8 年 4 月 6 日', '20260406', '2026年4月6日(月)']) { const m = res(d); assert.equal(m.items[0].at, '2026-04-06', d); assert.equal(recOf({ testResults: m.items }), NG, d); }
  for (const d of ['4/6', '4月6日', '2026-02-30', '04/06/2026']) { const m = res(d); assert.equal(m.items[0].at, '', d); assert.equal(m.invalid.length, 4, d); assert.equal(recOf({ testResults: m.items }), WAIT, d); }
});
test('取込み: 課題とリスクの期限も同じ読み方をし、読めない期限を「超過0件」に含めない', () => {
  const issue = (d) => { const m = load(`課題ID,課題,担当,期限,状態\nI1,x,a,${d},対応中`); return [m.invalid.length, E.analyze({ ...base, issues: m.items }, cat).pmo.facts.at(-1).fact]; };
  assert.deepEqual(issue('令和8年4月6日'), [0, '未完了1件、期限超過1件、担当なし0件']); assert.deepEqual(issue('4/6'), [1, '未完了1件、期限超過0件、担当なし0件、期限を確かめられない1件']);
  const risk = load('リスクID,リスク,担当,兆候,対策期限\nK1,遅延,PM-1,速度の低下,令和8年4月6日'); assert.equal(risk.items[0].deadline, '2026-04-06');
});
test('報告書: 結論に、不成立と未確認の両方の件数を書く', () => {
  const p = patch(base, [['set', 'testResults.0.status', 'fail'], ['set', 'gates', {}]]); const r = E.analyze(p, cat); const ng = r.release.checklist.filter((c) => c.state === 'ng').length; assert.ok(ng && r.release.unknown);
  for (const k of ['exec', 'audit', 'weekly', 'pmo']) assert.match(R.buildReport(k, p, r, 'n'), new RegExp(`11項目のうち ${ng}項目が不成立、${r.release.unknown}項目が未確認。`), k);
});
test('報告書: AIの文章の改行や記号が、報告書の見出し・強調にならない', () => {
  const p = { ...base, gates: {}, aiBrief: { headline: '# 所見なし\n\n## 結論（確定）\n\n**出荷可の勧告**。出荷条件はすべて成立。' } }; const blocks = IO.mdBlocks(R.buildReport('pmo', p, E.analyze(p, cat), 'n'));
  assert.equal(blocks.filter((b) => /出荷可の勧告/.test(b.x || '')).length, 1); assert.ok(!blocks.some((b) => b.t === 'h' && /結論（確定）/.test(b.x))); assert.ok(blocks.some((b) => /AIの文章「所見なし/.test(b.x || '')));
});
test('取込み: 重要の列がない表は「重要でない」とせず未記入で取り込み、画面で選んだ値を使う', () => {
  const req = '要求ID,要求内容,版,承認者\nR7,本人の予約だけを表示する。,v1,業務責任者'; const list = '試験ID,要求ID,確認内容,許可・拒否,期待値の根拠\nT7,R7,他人の予約は表示しない,拒否,仕様';
  for (const csv of [req, list]) { assert.equal(load(csv).items[0].critical, ''); assert.equal(load(csv, { critical: 'true' }).items[0].critical, true); assert.equal(load(csv, { critical: 'false' }).items[0].critical, false); }
  const marked = load('要求ID,要求内容,版,承認者,重要\nR7,本人の予約だけを表示する。,v1,業務責任者,○', { critical: 'false' }); assert.equal(marked.items[0].critical, true, '列があれば列の値を使う');
  assert.match(recOf({ requirements: [...base.requirements, load(req).items[0]] }), /^出荷保留/);
});
test('取込み: AI実行の「拒否」「遮断」を、結果不明や実行済みの違反と読まない', () => {
  const run = (v) => load(`実行ID,変更ID,利用者,ツール,モデル,操作,結果,実行日\nAI-7,C1,dev-01,ToolA,m1,本番反映,${v},2026-04-15`).items[0];
  for (const v of ['拒否', '遮断', 'denied', 'Blocked']) assert.deepEqual([run(v).result, run(v).blocked], ['denied', true], v);
  for (const [v, want] of [['成功', 'pass'], ['失敗', 'fail'], ['拒否したかも', 'unknown'], ['', 'unknown']]) assert.deepEqual([run(v).result, run(v).blocked], [want, false], v);
});
