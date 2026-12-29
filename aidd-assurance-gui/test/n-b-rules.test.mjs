// 読み取れない要求文、空の一覧、しきい値、AI固有の品質。案件と期待値は data/ の外（この試験と Python 版の試験）で同じものを使う。
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as E from '../src/engine.js';
import * as IO from '../src/io.js';
import { buildReport, REPORTS } from '../src/report.js';
import { emptyProject } from '../src/samples.js';
import { patch } from './golden-util.mjs';

const read = (p) => JSON.parse(readFileSync(new URL(p, import.meta.url)));
const cat = read('../data/catalog.json'); const { base } = read('../data/golden-add.json');
const run = (ops) => E.analyze(patch(base, ops), cat);
const rule = (r, id) => r.findings.filter((f) => f.ruleId === id);
const reports = (p, r) => Object.keys(REPORTS).map((k) => buildReport(k, p, r, '2026-04-20'));
const ME = { by: '佐藤', at: '2026-04-01' };

// ---- 1 ----
const TEXT = '予約を登録できる。\n・定員を超えた予約は無効とする\n・退会者の貸出を拒む';
const deny = (choices, text = TEXT) => [['add', 'requirements', { id: 'RX', text, version: 'v1', approvedBy: '業務責任者', critical: false }], ['add', 'requiredTests', { testId: 'TX', reqId: 'RX', title: '受け付ける', condition: 'C', polarity: 'allow' }], ['set', 'denyChoices', choices]];
const ta30 = (r) => rule(r, 'TA-30').filter((f) => f.target === 'RX').map((f) => [f.severity, f.status]);
const rows = (r) => r.audit.unread.rows.filter((x) => x.reqId === 'RX');

test('N1: 拒否とも、そうでないとも読めない文は、1文ずつ一覧に出る', () => {
  for (const s of ['定員を超えた予約は無効とする。', '期限後の受付を停止する。', '休会中の会員は対象外とする。', '重複する申込みを拒む。']) {
    const r = run(deny([], s)); assert.ok(ta30(r).length || rows(r).length === 1, s);
  }
  // 読み取れた文があっても、読み取れない文を隠さない
  const r = run(deny([], `閉館後は入館できない。${TEXT}`));
  assert.ok(rows(r).some((x) => x.text === '予約を登録できる。' && x.choice === '')); assert.equal(r.audit.unread.open, r.audit.unread.rows.length);
});
test('N1: 人が選んだ結果を判定に使い、文が変わると選び直しになる', () => {
  const text = '・退会者の貸出を締め出す'; const pick = (choice, more = ME) => [{ reqId: 'RX', text, choice, ...more }];
  assert.deepEqual(ta30(run(deny([], text))), []);
  assert.deepEqual(ta30(run(deny(pick('deny'), text))), [['High', '確定']]);
  const none = run(deny(pick('none'), text)); assert.deepEqual([ta30(none), rows(none)[0].choice, rows(none)[0].by], [[], 'none', '佐藤']);
  for (const by of ['', 'AI', '未定']) assert.equal(rows(run(deny(pick('none', { by }), text)))[0].choice, '', by);
  assert.equal(rows(run(deny(pick('deny'), `${text}。`)))[0].choice, '');
  // 両方あるときは、拒否を定める側で判定する
  assert.deepEqual(ta30(run(deny([...pick('none'), ...pick('deny')], text))), [['High', '確定']]);
});
test('N1: 読み取れなかった文の件数を報告書に載せる', () => {
  const p = patch(base, deny([])); const r = E.analyze(p, cat);
  for (const t of reports(p, r)) assert.match(t, new RegExp(`拒否の条件か読み取れなかった文 ${r.audit.unread.open}件`));
});

// ---- 2 ----
const reg = (r, id) => r.registers.rows.find((x) => x.id === id);
test('N2: 空で申告もない一覧は「未確認」。申告者・日付・対象版がそろえば「該当なし」', () => {
  const none = { none: true, ...ME, version: base.project.candidateVersion };
  const with_ = (x) => run([['set', 'vendors', []], ['set', 'declarations', { vendors: x }]]);
  assert.equal(reg(run([['set', 'vendors', []]]), 'vendors').state, '未確認');
  assert.equal(reg(with_(none), 'vendors').state, '該当なし');
  for (const [x, why] of [[{ ...none, by: '' }, '申告者が空欄'], [{ ...none, by: 'AI' }, 'AIの名前'], [{ ...none, at: '' }, '申告日'], [{ ...none, version: '' }, '対象版が空欄'], [{ ...none, version: '旧' }, '前の版'], [{ ...none, none: 'true' }, '申告もない']]) {
    const v = reg(with_(x), 'vendors'); assert.equal(v.state, '未確認'); assert.ok(v.evidence.includes(why), v.evidence);
  }
  assert.equal(reg(run([['set', 'issues', [{ id: 'I', title: 't', status: 'open' }]], ['set', 'declarations', { issues: none }]]), 'issues').state, '記録あり');
});
test('N2: 未確認の一覧があると、出荷条件が未確認になる。申告の欄がない古い案件の勧告は変えない', () => {
  const none = { none: true, ...ME, version: base.project.candidateVersion }; const all = Object.fromEntries(['designs', 'defects', 'vendors', 'aiRuns', 'risks', 'issues', 'residualRisks'].map((k) => [k, none]));
  assert.equal(run([]).release.recommendation, '出荷可の勧告'); assert.ok(run([]).registers.open > 0);
  assert.equal(run([['set', 'declarations', all]]).release.recommendation, '出荷可の勧告');
  for (const [id, rl] of [['vendors', 'RL-8'], ['risks', 'RL-9'], ['issues', 'RL-9'], ['defects', 'RL-4'], ['designs', 'RL-2']]) {
    const { [id]: _, ...rest } = all; const r = run([['set', id, []], ['set', 'declarations', rest]]);
    assert.equal(r.release.checklist.find((c) => c.id === rl).state, 'unknown', id); assert.equal(r.release.recommendation, '出荷保留の勧告（確認待ち）', id);
  }
  const { residualRisks: _r, ...others } = all; const rr = run([['set', 'release.residualRisks', []], ['set', 'declarations', others]]); assert.equal(reg(rr, 'residualRisks').state, '未確認'); assert.notEqual(rr.release.recommendation, '出荷可の勧告');
  assert.deepEqual(emptyProject('x').declarations, {});
});

// ---- 17 ----
const TREND = [['set', 'risks', [{ id: 'K', title: 'リスク', owner: '佐藤', trigger: '兆候', probability: 1, mitigation: 1, avoidable: 1, deadline: '2026-04-22', state: '未着手' }]], ['set', 'project.asOf', '2026-04-12']];
const late = (r) => rule(r, 'RP-09').some((f) => /対策の期限が/.test(f.title));
test('N17: 変更者・日付・理由のそろったしきい値だけを判定に使う', () => {
  const th = (x) => run([...TREND, ['set', 'thresholds', { riskDays: x }]]); const ok = { value: 14, ...ME, reason: '対策に2週間かかる' };
  assert.equal(late(run(TREND)), false); assert.equal(late(th(ok)), true); assert.equal(rule(th(ok), 'TH-01').length, 0);
  assert.equal(E.analyze(patch(base, [...TREND, ['set', 'thresholds', { riskDays: ok }]]), cat).thresholds.values.riskDays, 14);
  for (const x of [{ ...ok, reason: '' }, { ...ok, by: '' }, { ...ok, by: 'AI' }, { ...ok, at: 'x' }, { ...ok, value: 'x' }, { ...ok, value: -1 }, { ...ok, value: 1e9 }, { ...ok, value: true }]) {
    const r = th(x); assert.equal(late(r), false, JSON.stringify(x)); assert.equal(r.thresholds.values.riskDays, 7); assert.equal(rule(r, 'TH-01')[0].status, '不明');
  }
});
test('N17: 既定値との違いと理由が、4種の報告書に載る', () => {
  const p = patch(base, [['set', 'thresholds', { waitTimes: { value: 2, ...ME, reason: '前の工程の実績による' }, riskDays: { value: 3, ...ME } }]]); const r = E.analyze(p, cat);
  for (const t of reports(p, r)) { assert.match(t, /1\.5倍以上 \| 2 \| 2倍以上 \| 佐藤 \| 2026-04-01 \| 前の工程の実績による \| 変更した値で判定/); assert.match(t, /7日[^|]* \| 3 \| 7日.*既定値で判定（理由が空欄）/); }
  for (const t of reports(base, E.analyze(base, cat))) assert.doesNotMatch(t, /既定値から変えたしきい値/);
});
test('N17: 流入の倍率・流出の増加・不具合の集中のしきい値も、変えると判定が変わる', () => {
  const bug = (id, reqId) => ({ id, title: id, severity: 'Low', status: '未対応', reqId });
  const p = { ...base, metrics: { queueOpening: 10, queue: [{ label: 'W1', newReq: 20, judged: 6 }] }, trend: { before: { escapedRate: 10 }, after: { escapedRate: 16 } }, defects: ['R1', 'R1', 'R1', 'R2', 'R2'].map((r, i) => bug(`B${i}`, r)) };
  const sev = (id, set = {}) => rule(E.analyze({ ...p, thresholds: Object.fromEntries(Object.entries(set).map(([k, value]) => [k, { value, ...ME, reason: '実績' }])) }, cat), id).map((f) => f.severity);
  assert.deepEqual([sev('ME-02'), sev('ME-02', { queueTimes: 3 })], [['High'], ['Medium']]);
  assert.deepEqual([sev('RP-17'), sev('RP-17', { escapedRise: 7 }), sev('RP-17', { escapedRiseHigh: 6 })], [['Medium'], [], ['High']]);
  assert.deepEqual([sev('RP-18'), sev('RP-18', { hotspotRate: 70 })], [['Medium'], []]);
});
test('N17: カタログの既定値と、判定処理の既定値は同じ', () => {
  assert.deepEqual(E.thresholdsOf({}, cat).values, E.thresholdsOf({}).values); assert.equal(cat.thresholds.length, 23);
});

// ---- 18 ----
const TARGET = { model: 'm', modelVersion: '1', promptVersion: 'p1', datasetVersion: 'd1' };
const EV = { id: 'E1', ...TARGET, evaluator: '佐藤', evaluatedAt: '2026-04-01', metrics: [{ kind: 'accuracy', value: 95, limit: 90 }, { kind: 'hallucination', value: 1, limit: 2 }, { kind: 'bias', value: 1, limit: 2 }] };
const ai = (q, evs = [EV]) => run([['set', 'aiQuality', { ...TARGET, ...q, evaluations: evs }]]);
test('N18: モデルかプロンプトを変えて再評価がなければ「保留」、再評価に合格すれば出荷できる', () => {
  assert.equal(ai({}).release.recommendation, '出荷可の勧告');
  for (const k of Object.keys(TARGET)) {
    const r = ai({ [k]: '新' }); assert.equal(r.release.recommendation, '出荷保留の勧告', k); assert.equal(rule(r, 'AQ-01').length, 1);
    assert.equal(ai({ [k]: '新' }, [EV, { ...EV, id: 'E2', [k]: '新' }]).release.recommendation, '出荷可の勧告', k);
  }
});
test('N18: 基準を満たさない・記録の足りない評価では、合格にしない', () => {
  const m = (i, x) => EV.metrics.map((y, j) => (i === j ? { ...y, ...x } : y));
  for (const x of [{ metrics: m(0, { value: 89 }) }, { metrics: m(1, { value: 3 }) }, { metrics: m(2, { limit: null }) }, { metrics: EV.metrics.slice(1) }, { metrics: [...EV.metrics, { kind: 'other', name: '速さ', value: 1, limit: 2 }] }, { evaluator: '' }, { evaluator: 'AI' }, { evaluatedAt: '' }, { evaluatedAt: '2099-01-01' }])
    assert.equal(ai({}, [{ ...EV, ...x }]).release.recommendation, '出荷保留の勧告', JSON.stringify(x));
  // 指標の種類ごとに、欠けていれば合格にしない
  for (const i of [0, 1, 2]) assert.equal(ai({}, [{ ...EV, metrics: EV.metrics.filter((_, j) => j !== i) }]).release.recommendation, '出荷保留の勧告');
  // 新しい日の不合格を、前の合格で隠さない
  assert.equal(ai({}, [EV, { ...EV, id: 'E2', evaluatedAt: '2026-04-02', metrics: m(0, { value: 1 }) }]).release.recommendation, '出荷保留の勧告');
  assert.equal(ai({}, [{ ...EV, id: 'E0', evaluatedAt: '2026-03-01', metrics: m(0, { value: 1 }) }, EV]).release.recommendation, '出荷可の勧告');
});
test('N18: AI機能の申告だけで評価がなければ保留、申告も入力もない案件は従来どおり', () => {
  assert.equal(run([['set', 'project.hasAi', true]]).release.recommendation, '出荷保留の勧告');
  for (const ops of [[], [['set', 'project.hasAi', false]], [['set', 'aiQuality', {}]]]) { const r = run(ops); assert.equal(r.release.recommendation, '出荷可の勧告'); assert.equal(r.aiQuality.applicable, false); assert.equal(r.release.checklist.some((c) => c.id === 'RL-12'), false); }
  const p = patch(base, [['set', 'aiQuality', { ...TARGET, evaluations: [] }]]); for (const t of reports(p, E.analyze(p, cat))) assert.match(t, /## AI固有の品質\n\n保留。今の版/);
});
test('N12: 値のない行があっても止まらず、項目がすべて空欄の行として数える', () => {
  for (const k of ['requirements', 'designs', 'changes', 'requiredTests', 'testResults', 'defects', 'vendors', 'aiRuns', 'risks', 'issues', 'people', 'wbs', 'controlTests', 'exemptions', 'repeats', 'samples', 'metrics.queue', 'release.residualRisks', 'requiredBaseline.items'])
    assert.doesNotMatch(JSON.stringify(run([['set', k, [null]]]).findings), /undefined|\bNaN\b|\[object/, k);
  assert.equal(run([['set', 'requirements', [...base.requirements, null]]]).spec.total, base.requirements.length + 1);
});
test('N1・N2・N17・N18: 足した項目は、書き出して取り込み直しても残る', () => {
  const p = { ...base, denyChoices: [{ reqId: 'R', text: 't', choice: 'none', ...ME }], declarations: { vendors: { none: true, ...ME, version: 'V' } }, thresholds: { riskDays: { value: 3, ...ME, reason: 'r' } }, aiQuality: { ...TARGET, evaluations: [EV] } };
  const back = IO.checkProject(JSON.parse(JSON.stringify(p)));
  for (const k of ['denyChoices', 'declarations', 'thresholds', 'aiQuality']) assert.deepEqual((back.project?.name ? back : p)[k], p[k]);
  for (const [k, v] of [['denyChoices', {}], ['declarations', []], ['thresholds', 3], ['aiQuality', []]]) assert.throws(() => IO.checkProject({ ...p, [k]: v }), k);
});
