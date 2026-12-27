// 4回目の別担当の審査で見つかった不具合の再発を防ぐ試験。手順と期待は審査担当の報告に合わせる。
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as E from '../src/engine.js';
import * as R from '../src/report.js';
import { makeSamples } from '../src/samples.js';
import { patch } from './golden-util.mjs';

const read = (f) => JSON.parse(readFileSync(new URL(`../data/${f}`, import.meta.url)));
const cat = read('catalog.json'); const { base } = read('golden-add.json'); const [first, second] = makeSamples(cat);
const OK = '出荷可の勧告'; const NG = '出荷保留の勧告';
const run = (p) => ({ ...E.analyze(p, cat), catalogVersion: cat.version });
const on = (...ops) => { const p = patch(base, ops); return { p, r: run(p) }; };
const report = (kind, p) => R.buildReport(kind, p, run(p), '2026-12-27'); const ask = (k, p) => R.answer(k, p, run(p)).lines.join('\n');
const part = (md, from, to) => md.slice(md.indexOf(from), md.indexOf(to, md.indexOf(from) + 1));
const level = (md) => part(md, '## リスク', '## 求める判断').split('\n').at(-3).split('|')[2].trim();
const rule = (r, id) => r.findings.filter((f) => f.ruleId === id);

test('欠陥注入: 重要な誤りの未検出が一覧でなく1つの値で書かれていても、出荷可にしない', () => {
  const m = (v) => on(['set', 'mutation', { planned: 10, buildFail: 0, equivalent: 0, detected: 9, survived: 1, undetermined: 0, threshold: 75, criticalSurvived: v }]).r;
  for (const v of [['認可条件の反転'], '認可条件の反転', 1, '不明']) { assert.equal(m(v).release.recommendation, NG, String(v)); assert.equal(rule(m(v), 'TA-13').length, 1); }
  for (const v of [[], '', 'なし', 0, '-']) assert.equal(m(v).release.recommendation, OK, JSON.stringify(v));
});
test('分離の候補: 重大な不具合・AI利用の違反・納入物の不一致が残る変更を挙げない', () => {
  // R9 は必須試験がないため C8 は保留、試験がそろっている R1 だけの C9 は候補になる
  const c = (id, req) => ({ id, reqIds: [req], author: 'dev-01', reviewer: 'TL-1', reviewedVersion: 'V2', critical: true, controlChange: false, aiUsed: true, aiRunIds: [`A-${id}`] });
  const two = [['add', 'requirements', { id: 'R9', text: '本人だけが履歴を閲覧できる。', version: 'v1', approvedBy: '業務責任者', critical: true }], ['add', 'changes', c('C8', 'R9')], ['add', 'changes', c('C9', 'R1')], ...['C8', 'C9'].map((id) => ['add', 'aiRuns', { ...base.aiRuns[0], id: `A-${id}`, changeId: id }])];
  const split = (...ops) => on(...two, ...ops).r.release.split; const free = 'C9'; const req = 'R1'; const defect = { id: 'B9', title: '他人の履歴が見える', severity: 'Critical', status: 'open' };
  assert.deepEqual([split().hold.includes('C8'), split().candidates.includes(free)], [true, true]);
  const vendor = { id: 'VD-9', name: 'B社', contract: { aiAllowed: false, subcontract: '禁止' }, declared: { aiUsed: false }, deliverables: [{ id: 'D9', changeId: free, version: 'V2', testReportVersion: 'V2', testedHash: 'aaa', deliveredHash: 'bbb', hasRequirementMap: true, hasBuildInfo: true, hasExecutionLog: true }] };
  const without = (...ops) => assert.ok(!(split(...ops)?.candidates || []).includes(free), JSON.stringify(ops).slice(0, 80));
  without(['add', 'defects', { ...defect, changeId: free }]); without(['add', 'defects', { ...defect, reqId: req }]); without(['add', 'aiRuns', { ...base.aiRuns[0], id: 'A-C9', changeId: free, op: '本番書込み' }]); without(['set', 'vendors', [vendor]]);
  assert.ok(split(['add', 'defects', { ...defect, changeId: free, severity: 'Low' }]).candidates.includes(free)); assert.ok(split(['add', 'defects', { ...defect, changeId: free, status: 'closed', testId: base.requiredTests[1].testId }]).candidates.includes(free));
});
test('品質のリスクは、どの報告書と画面でも同じ値になる。必須試験に不合格があれば「高」', () => {
  const failed = structuredClone(second); failed.testResults.find((x) => x.testId === 'T02' && x.version === failed.project.candidateVersion).status = 'fail';
  for (const p of [failed, ...makeSamples(cat), base]) { const r = run(p); assert.equal(r.pmo.facts.find((f) => f.area === '品質').level, r.risks.levels.品質); assert.equal(level(report('exec', p)), r.risks.levels.品質); assert.equal(E.portfolio([p], cat).rows[0].levels.品質, r.risks.levels.品質); }
  assert.equal(run(failed).risks.levels.品質, '高'); assert.equal(run(second).risks.levels.品質, '低');
});
test('決裁事項: 出荷可の勧告で決裁が未了なら、出荷の決裁を先頭に出す', () => {
  const d = run(second).pmo.decisions; assert.match(d[0].title, /この版（APP-17）を出荷するか/); assert.ok(d.some((x) => x.id === 'PM-12'));
  for (const k of ['exec', 'pmo', 'weekly']) assert.match(report(k, second), /この版（APP-17）を出荷するか/); assert.doesNotMatch(report('exec', second), /決裁を求める事項はない/);
  const done = patch(second, [['set', 'release.decision', { result: '出荷可', by: '元請PM', version: 'APP-17', reason: '条件を確認', at: '2026-04-20' }]]); assert.ok(!run(done).pmo.decisions.some((x) => x.id === 'PM-11'));
});
test('決裁事項: 期限の早い順に並べ、AI利用の停止を勧告する間は据え置き・拡大を並べない', () => {
  const d = run(first).pmo.decisions; assert.deepEqual(d.map((x) => x.due), d.map((x) => x.due).sort()); assert.ok(d.some((x) => x.id === 'PM-10')); assert.ok(!d.some((x) => ['PM-7', 'PM-12'].includes(x.id)));
  assert.match(d.find((x) => x.id === 'PM-10').facts.join('／'), /総費用 ＋40,000円/);
});
test('経営向け報告書: 事業責任者の決裁事項をすべて載せ、省いた件名と件数を示す', () => {
  const md = part(report('exec', first), '## 求める判断', '## 重大な所見'); const all = run(first).pmo.decisions;
  for (const d of all) assert.ok(md.includes(d.title), d.title); for (const d of all.filter((x) => x.decider === '事業責任者・スポンサー')) assert.match(md, new RegExp(`### \\d+\\. ${d.title}`));
  assert.match(md, new RegExp(`ほか ${all.length - 3}件は、ほかの決裁者が決める`));
});
test('納期: 工程表の超過と納期の未入力を「間に合う」と答えない', () => {
  const wbs = [{ id: 'W1', title: '改修', days: 20, deps: [] }, { id: 'W2', title: '試験', days: 20, deps: ['W1'] }]; const sched = { planned: 20, implemented: 12, accepted: 10, acceptedPerWeek: 5, dueDay: 10 };
  const over = on(['set', 'schedule', sched], ['set', 'wbs', wbs], ['set', 'project.dueDate', '2026-05-30']).p; const said = ask('late', over); assert.match(said, /間に合わない/); assert.match(said, /30稼働日超過/); assert.doesNotMatch(said, /納期に間に合う。/);
  const pf = E.portfolio([over], cat); assert.equal(pf.late, 1); assert.equal(pf.rows[0].planOver, 30); assert.match(report('exec', over), /第40稼働日（納期を 30稼働日超過）/);
  const none = on(['set', 'schedule', { ...sched, dueDay: null }], ['set', 'project.dueDate', '']).p; assert.match(ask('late', none), /納期が未入力のため、間に合うか判定できない/); assert.doesNotMatch(ask('late', none), /納期に間に合う。/);
  const fine = on(['set', 'schedule', sched], ['set', 'project.dueDate', '2026-05-30']).p; assert.match(ask('late', fine), /今の見込みでは納期に間に合う。/); assert.equal(E.portfolio([fine], cat).late, 0);
});
test('審査: 滞留と期首の空欄を、null件や0件と示さない', () => {
  const cap = on(['set', 'capacity', { hoursPerWeek: 10, hoursPerItem: 1, inflowPerWeek: 20 }]).p; assert.match(ask('cap', cap), /滞留の件数が未入力のため、新規投入の上限は不明/); assert.doesNotMatch(ask('cap', cap), /null/);
  const q = (opening) => on(['set', 'metrics', { queueOpening: opening, queue: [{ label: '月', newReq: 5, rereq: 0, judged: 3, cancelled: 0 }] }]); const m = q('').r.metrics;
  assert.equal(m.queue.closing, null); assert.equal(m.cards.find((c) => c.id === 'M03').value, null); assert.equal(m.findings.find((f) => f.ruleId === 'ME-10').status, '不明'); assert.match(ask('cap', q('').p), /期首が未入力/); assert.doesNotMatch(report('weekly', q('').p), /null/);
  assert.equal(q(0).r.metrics.queue.closing, 2); assert.equal(q(4).r.metrics.queue.closing, 6);
});
test('リスク台帳: 発生済みは課題への切替えを求め、効果を確認済みなら期限超過を出さない', () => {
  const k = (o) => on(['set', 'risks', [{ id: 'K1', title: '審査者の離任', owner: 'PM-1', trigger: '応答の遅れ', probability: 10, mitigation: 5, avoidable: 10, deadline: '2026-04-01', intolerable: false, state: '対策中', ...o }]]).r;
  assert.equal(rule(k({}), 'RP-09').length, 1); assert.equal(rule(k({}), 'RP-19').length, 0);
  const hit = k({ state: '発生済み' }); assert.equal(rule(hit, 'RP-19').length, 1); assert.equal(rule(hit, 'RP-09').length, 0); assert.match(hit.risks.register[0].advice, /課題として対応/);
  const done = { state: '効果確認済み', intolerable: true }; assert.equal(rule(k({ ...done, verifiedBy: 'QA-1' }), 'RP-09').length, 0); assert.equal(rule(k(done), 'RP-09').length, 1);
});
test('指標: 前提と実績の単価の食い違いと、レビュー待ちの件数の食い違いを知らせる', () => {
  const a = run(first); assert.match(rule(a, 'ME-14')[0].evidence, /36,000円→26,000円、実績は 96,000円→98,000円/); assert.match(rule(a, 'RP-20')[0].evidence, /推移の表 65件、日別のレビューの期末 8件/);
  const b = run(second); assert.equal(rule(b, 'ME-14').length + rule(b, 'RP-20').length, 0); assert.match(report('pmo', first), /\| 前（3月第1週） \| 後（4月第1週） \|/);
});
test('報告書: 載せていない所見の件数と、予算内でも費用のリスクが「中」の理由を示す', () => {
  const md = report('pmo', second); assert.match(md, /Critical・Highの所見はない/); assert.match(md, /Medium 1件・Low 0件は、画面の指摘一覧に記載/); assert.match(report('exec', second), /予備 120万円のうち 70万円を使う見込み/);
  const plan = report('pmo', first); assert.match(plan, /工程の初日を第1日とする稼働日/); assert.match(plan, /\| 納期との差 \| 10稼働日の超過 \|/); assert.match(report('exec', first), /受入の実績から、暦日で 38日超過/);
});
