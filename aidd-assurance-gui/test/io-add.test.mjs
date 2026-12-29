// TG76・TG77: 追加した記録項目の報告書（RG-69）と取込み（RG-70）。期待値は項目の仕様から決めた。
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as IO from '../src/io.js';
import * as E from '../src/engine.js';
import * as R from '../src/report.js';
import { makeSamples } from '../src/samples.js';
import { patch } from './golden-util.mjs';

const read = (f) => JSON.parse(readFileSync(new URL(`../data/${f}`, import.meta.url)));
const cat = read('catalog.json'); const { base } = read('golden-add.json');
const bytes = (s) => new TextEncoder().encode(s);
// 読み込んだ表を、推定した取込み先と列の対応で案件データの形にする
const load = async (name, data, extra = {}) => {
  const t = (await IO.readFile(name, data)).tables[0]; const g = t.guess; assert.ok(g, '取込み先を推定できない');
  return { target: g.target, mapping: g.mapping, ...IO.mapRows(t.rows.slice(g.headerRow + 1), g.target, g.mapping, { ...extra, headerRow: g.headerRow }) };
};
const csv = (rows, extra) => load('a.csv', bytes(IO.toCsv(rows)), extra);
const xlsx = (rows, extra) => load('a.xlsx', IO.toXlsx([{ name: '表', rows }]), extra);
const where = (r) => r.invalid.map((x) => [x.row, x.key, x.value]);

test('TG77 要求: 対になる要求は配列、片方だけでよい理由は文で入る（CSV・Excel）', async () => {
  const rows = [['要求ID', '要求', '対になる要求', '片方だけでよい理由'], ['R1', '本人だけが閲覧できる', 'Ｒ２、R3', ''], ['R2', '他人の照会は拒否する', '', '許可の側はR1で確かめる']];
  for (const r of [await csv(rows), await xlsx(rows)]) {
    assert.equal(r.target, 'requirements');
    assert.deepEqual(r.items.map((x) => [x.id, x.pairReqIds, x.pairReason]), [['R1', ['R2', 'R3'], ''], ['R2', [], '許可の側はR1で確かめる']]);
    assert.deepEqual(r.invalid, []);
  }
});

test('TG77 必須試験: 出典・承認者・承認日・要求の版が入り、読めない日付は行番号付きで示す（CSV・Excel）', async () => {
  const rows = [['試験ID', '試験名', '出典・根拠資料', '承認者', '承認日', '要求の版'], ['T01', '照会できる', '認可表v1', '業務責任者', '２０２６／４／１０', 'v1'], ['T02', '拒否する', '', '', '', ''], ['T03', '一覧', '認可表v1', '業務責任者', '2026-02-30', 'v1']];
  for (const r of [await csv(rows), await xlsx(rows)]) {
    assert.equal(r.target, 'requiredTests');
    assert.deepEqual(r.items.map((x) => [x.basisRef, x.expectedBy, x.expectedAt, x.reqVersion]), [['認可表v1', '業務責任者', '2026-04-10', 'v1'], ['', '', '', ''], ['認可表v1', '業務責任者', '', 'v1']]);
    assert.deepEqual(where(r), [[4, 'expectedAt', '2026-02-30']]);
    assert.equal(r.invalid[0].column, '期待値の承認日');
  }
});
test('TG77 必須試験: 期待値の根拠と期待値の出典を別の項目に取り込む', async () => {
  const r = await csv([['試験ID', '期待値の根拠', '期待値の出典', '期待値の承認者', '期待値の承認日'], ['T01', '仕様', '認可表v1', 'QA責任者', '46122']]);
  assert.deepEqual([r.target, r.items[0].basis, r.items[0].basisRef, r.items[0].expectedBy, r.items[0].expectedAt], ['requiredTests', 'spec', '認可表v1', 'QA責任者', '2026-04-10']);
});

test('TG77 試験結果: 発行元の語を独立した環境か開発担当の環境に分け、読めない値は行番号付きにする（CSV・Excel）', async () => {
  const words = ['独立', 'ＣＩ', '検証環境', 'QA環境', '開発', 'ローカル', '', '非独立', 'CIではない'];
  const rows = [['試験ID', '結果', '実行環境'], ...words.map((w, i) => [`T${10 + i}`, '合格', w])];
  for (const r of [await csv(rows, { version: 'V1' }), await xlsx(rows, { version: 'V1' })]) {
    assert.equal(r.target, 'testResults');
    assert.deepEqual(r.items.map((x) => x.source), ['independent', 'independent', 'independent', 'independent', 'dev', 'dev', '', '', '']);
    assert.deepEqual(where(r), [[9, 'source', '非独立'], [10, 'source', 'CIではない']]);
    assert.deepEqual([r.items.length, r.unknown], [words.length, 0]);
  }
  const g = await csv([['試験ID', '結果', '発行元', '条件'], ['T01', '合格', 'independent', 'C']]);
  assert.deepEqual([g.items[0].source, g.items[0].condition], ['independent', 'C']);
});
test('TG77 試験結果: 発行元の列がなければ項目を作らず、環境の列は条件のまま', async () => {
  const r = await csv([['試験ID', '結果', '環境'], ['T01', '合格', '本番相当']]);
  assert.deepEqual([r.items[0].condition, 'source' in r.items[0]], ['本番相当', false]);
});

test('TG77 不具合: 再現試験・要求・変更・本番で見つかった・観測満了が入る', async () => {
  const rows = [['不具合ID', '件名', '重大度', '状態', '再現試験', '要求ID', '変更ID', '本番で見つかった', '観測が満了した'], ['B1', '他人に見える', 'High', '完了', 'T04', 'R1', 'C1', '○', 'いいえ'], ['B2', '表示のずれ', 'Low', '対応中', '', '', '', '', ''], ['B3', '遅い', 'Low', '対応中', '', '', '', 'たぶん', '満了']];
  for (const r of [await csv(rows), await xlsx(rows)]) {
    assert.equal(r.target, 'defects');
    const [a, b, c] = r.items;
    assert.deepEqual([a.testId, a.reqId, a.changeId, a.escaped, a.matured], ['T04', 'R1', 'C1', true, false]);
    assert.deepEqual(['escaped' in b, 'matured' in b, 'escaped' in c, c.matured], [false, false, false, true]);
    assert.deepEqual(where(r), [[4, 'escaped', 'たぶん']]);
  }
});

test('TG77 対象外: 対象版と失効日が入り、読めない失効日は空にして認めない', async () => {
  const rows = [['試験ID', '条件', '理由', '承認者', '対象版', '有効期限'], ['T1', 'C', '端末を提供しない', 'QA責任者', 'V2', '2026/6/30'], ['T2', 'C', '端末を提供しない', 'QA責任者', 'V2', '無期限']];
  for (const r of [await csv(rows), await xlsx(rows)]) {
    assert.equal(r.target, 'exemptions');
    assert.deepEqual(r.items.map((x) => [x.testId, x.version, x.due]), [['T1', 'V2', '2026-06-30'], ['T2', 'V2', '']]);
    assert.deepEqual(where(r), [[3, 'due', '無期限']]);
    const p = patch(base, [['set', 'exemptions', r.items], ['set', 'requiredTests.0.critical', false], ['set', 'requiredTests.1.critical', false]]);
    assert.deepEqual(E.analyze(p, cat).audit.exemptions.map((x) => x.accepted), [true, false]);
  }
});
test('TG77 合否と理由の列がある表は、対象外にせず試験結果にする', async () => {
  const r = await csv([['試験ID', '結果', '理由', '承認者'], ['T01', '不合格', '残高が違う', 'QA']]);
  assert.equal(r.target, 'testResults');
});

test('TG77 AIの実行記録・リスク・要員: 追加した日付・状況・実演の記録が入る', async () => {
  const run = await xlsx([['実行ID', 'ツール', '実施日'], ['AI-1', 'ToolA', '2026年4月5日'], ['AI-2', 'ToolA', '先週']]);
  assert.deepEqual([run.target, run.items.map((x) => x.at), where(run)], ['aiRuns', ['2026-04-05', ''], [[3, 'at', '先週']]]);
  const risk = await csv([['リスク', '対策の状況', '効果を確かめた人'], ['接続先の停止', '効果確認済', 'QA-1'], ['欠員', 'ほぼ終わり', ''], ['遅延', '', '']]);
  assert.deepEqual([risk.target, risk.items.map((x) => x.state), risk.items[0].verifiedBy, where(risk)], ['risks', ['効果確認済み', '', ''], 'QA-1', [[3, 'state', 'ほぼ終わり']]]);
  const who = await csv([['要員ID', '段階', '確保時間', '担当する役割', '評価者', '実演の評価日', '再評価の期限', '稼働できる時間（週）', '代行の期限'], ['QA-1', 'R11:3、R05：2', 'R11:8', 'R11', '評価者-1', '2026/1/15', '2027/1/15', '３２時間', ''], ['QA-2', 'R11=?', '', '', '', '', '', '多め', '']]);
  assert.equal(who.target, 'people');
  assert.deepEqual(who.items[0], { id: 'QA-1', org: '', levels: { R11: 3, R05: 2 }, hours: { R11: 8 }, assigned: ['R11'], trainee: false, evaluator: '評価者-1', assessedAt: '2026-01-15', reassessDue: '2027-01-15', weeklyHours: 32, deputyUntil: '' });
  assert.deepEqual([who.items[1].levels, who.items[1].weeklyHours, where(who).map((x) => x.slice(0, 2))], [{}, null, [[3, 'levels'], [3, 'weeklyHours']]]);
});

test('TG77 新しい一覧: 標本・区分・形式・作業・試験の枠を、数値と配列で取り込む（CSV・Excel）', async () => {
  const cases = [
    ['samples', [['標本ID', '確認内容', '試行回数', '失敗件数', '許容する失敗の率'], ['S1', '範囲外を断る', '３００', '0', '1%']], { id: 'S1', title: '範囲外を断る', trials: 300, failures: 0, allowRate: 1 }],
    ['capacityTypes', [['区分', '件数', '1件の時間', '確保した時間'], ['専門', '4', '3', '']], { name: '専門', items: 4, hoursPerItem: 3, hours: null }],
    ['scheduleTypes', [['形式', '残件', '週ごとの受入'], ['通常', '36', '６、9, 7']], { name: '通常', remaining: 36, weekly: [6, 9, 7] }],
    ['wbs', [['作業ID', '作業名', '日数', '先行作業', '試験の枠を使う'], ['W4', '結合試験', '5日', 'W2、W3', '○']], { id: 'W4', title: '結合試験', days: 5, deps: ['W2', 'W3'], useSlot: true }],
    ['testSlots', [['枠ID', '開始日', '準備期限'], ['枠1', '第14日', '12']], { id: '枠1', start: 14, readyBy: 12 }],
  ];
  for (const [target, rows, want] of cases) {
    for (const r of [await csv(rows), await xlsx(rows)]) assert.deepEqual([r.target, r.items, r.invalid], [target, [want], []], target);
  }
  const bad = await csv([['形式', '残件', '週ごとの受入'], ['例外', '十二', '1、二']]);
  assert.deepEqual([bad.items[0], where(bad)], [{ name: '例外', remaining: null, weekly: [] }, [[2, 'remaining', '十二'], [2, 'weekly', '1、二']]]);
});

test('TG77 追加した項目があっても、これまでの見出しは同じ取込み先になる', () => {
  for (const [head, target] of [
    [['ID', '要件', '出典', '承認日', '承認者'], 'requirements'],
    [['試験ID', '概要', '要求ID', '状態'], 'requiredTests'],
    [['番号', '内容', '担当', '期限', '状態'], 'issues'],
    [['テストID', '合否', '不合格の理由', '版', '条件'], 'testResults'],
  ]) assert.equal(IO.guessTable([head, head.map(() => 'x')]).target, target, head.join());
});

test('TG77 案件ファイル: 追加した項目を持つ案件を開け、形式違いは拒否する', () => {
  const full = patch(base, [['set', 'requirements.0.pairReqIds', ['R2']], ['set', 'release.residualRisks.0.refs', ['B1']], ['set', 'metrics', { slo: { ops: 10 }, expansion: { primaryMet: true } }],
    ['set', 'samples', [{ id: 'S1', trials: 5, failures: 0, allowRate: 1 }]], ['set', 'capacityTypes', [{ name: '専門', items: 4, hoursPerItem: null, hours: 10 }]], ['set', 'scheduleTypes', [{ name: '通常', remaining: 3, weekly: [1, 2] }]],
    ['set', 'wbs', [{ id: 'W1', days: 3, deps: [] }]], ['set', 'testSlots', [{ id: '枠1', start: 14 }]], ['set', 'vendors', [{ id: 'V1', contract: { retentionDays: 30 }, actual: { retentionDays: 30, training: false } }]]]);
  assert.equal(IO.checkProject(full, true), full);
  for (const [path, value] of [['samples', {}], ['wbs', [null]], ['wbs', [{ id: 'W1', deps: [{}] }]], ['wbs', [{ id: 'W1', days: '長い' }]], ['testSlots', [{ start: 1 }]], ['requiredBaseline', []], ['requiredBaseline.items', {}], ['requirements.0.pairReqIds', 'R2'], ['vendors', [{ id: 'V1', actual: 'x' }]]]) {
    assert.throws(() => IO.checkProject(patch(base, [['set', path, value]]), true), IO.ImportError, `${path} ${JSON.stringify(value)}`);
  }
});

// 追加した項目を持たない前の形式の案件
const OLD = { schema: 'aidd-assurance/1', project: { id: 'OLD', name: '前の形式', candidateVersion: 'V1' }, requirements: [{ id: 'R1', text: '本人だけが閲覧できる。', critical: true }], requiredTests: [{ testId: 'T01', reqId: 'R1', condition: 'C' }], testResults: [{ runId: 'A', testId: 'T01', version: 'V1', condition: 'C', status: 'pass' }], release: { residualRisks: [{ id: 'RR-1', title: '表示' }] }, people: [{ id: 'QA-1' }], vendors: [], risks: [{ id: 'RK-1', title: '停止' }] };

test('TG77 前の形式の案件ファイルをそのまま開け、出荷可にしない', async () => {
  for (const p of [OLD, ...makeSamples(cat)]) assert.doesNotThrow(() => IO.checkProject(structuredClone(p), true), p.project.name);
  const file = await IO.readFile('old.json', bytes(JSON.stringify(OLD)));
  assert.deepEqual(file.projects[0], OLD);
  assert.notEqual(E.analyze(file.projects[0], cat).release.recommendation, '出荷可の勧告');
});

const report = (kind, p) => R.buildReport(kind, p, { ...E.analyze(p, cat), catalogVersion: cat.version }, '2026-04-20 10:00');
const exempt = (o) => ({ testId: 'T5', condition: 'C', reason: '対象の端末を提供しない', approvedBy: 'QA責任者', version: 'V2', due: '2026-06-30', ...o });

test('TG76 対象外と未確定の一覧を持つ案件の判定書と監査報告書に、試験ID・理由・承認者・対象版・失効日・認否と確定の状態が出る', () => {
  const p = patch(base, [['add', 'requiredTests', { testId: 'T5', condition: 'C', reqId: 'R1', title: '旧端末' }], ['add', 'requiredTests', { testId: 'T6', condition: 'C', reqId: 'R1', title: '旧端末2' }],
    ['set', 'exemptions', [exempt(), exempt({ testId: 'T6', due: '2026-04-01' })]], ['del', 'requiredBaseline']]);
  for (const kind of ['pmo', 'audit']) {
    const md = report(kind, p);
    assert.match(md, /\| T5@C \| 対象の端末を提供しない \| QA責任者 \| V2 \| 2026-06-30 \| 認める \| なし \|/, kind);
    assert.match(md, /\| T6@C \| 対象の端末を提供しない \| QA責任者 \| V2 \| 2026-04-01 \| 認めない \| 失効（2026-04-01） \|/, kind);
    assert.match(md, /\| 必須一覧の確定 \| 未確認 \| 必須一覧を確定した記録なし \|/, kind);
    assert.match(md, /\| 重要な役割の体制 \| 成立 \|/, kind);
    assert.match(md, /\| RL-11 \| 審査・QA・利用承認などの重要な役割がそろっている \| 成立 \|/, kind);
  }
});
test('TG76 確定した一覧から外れた試験と、不成立の出荷条件が出る', () => {
  const md = report('audit', patch(base, [['del', 'requiredTests.3'], ['del', 'people']]));
  assert.match(md, /\| 必須一覧の確定 \| 不成立 \| 確定後の変更 1件/);
  assert.match(md, /\| T4@C \| 一覧から外れた \|/);
  assert.match(md, /\| RL-11 \| [^|]+ \| 不成立 \|/);
});
test('TG76 工程・区分・拡大の判断・標本は、入力があるときだけ載せる', () => {
  const titles = ['対象外の一覧', '工程の見通し', '区分ごとの審査能力', 'AI利用の拡大の判断', '標本から言える範囲'];
  for (const p of [base, OLD]) for (const kind of Object.keys(R.REPORTS)) { const md = report(kind, p); for (const t of titles) assert.ok(!md.includes(t), `${kind} ${t}`); assert.doesNotMatch(md, /undefined|NaN|\[object/); }
  const md = report('audit', patch(base, [['set', 'wbs', [{ id: 'W1', title: '改修', days: 3, deps: [] }, { id: 'W2', title: '試験', days: 2, deps: ['W1'], useSlot: true }]], ['set', 'testSlots', [{ id: '枠1', start: 3, readyBy: 2 }, { id: '枠2', start: 10, readyBy: 8 }]],
    ['set', 'capacityTypes', [{ name: '専門', items: 4, hoursPerItem: 3, hours: 10 }, { name: '定型', items: 8 }]], ['set', 'metrics', { expansion: { primaryMet: true } }], ['set', 'samples', [{ id: 'S1', title: '範囲外を断る', trials: 5, failures: 0, allowRate: 1 }]]]));
  assert.match(md, /\| 完了 \| 第11日 \|/);
  assert.match(md, /\| 試験の枠による遅れ \| 7日 \|/);
  assert.match(md, /\| 専門 \| 4 \| 12 \| 10 \| 2時間 \|/);
  assert.match(md, /\| 定型 \| 8 \| 不明 \| 不明 \| 不明（未入力: 1件の時間、確保した時間） \|/);
  assert.match(md, /\*\*据え置き\*\*/);
  // 失敗0件の片側95%上限は 1−0.05^(1/5)＝45.07%、1%以下を言うには299回
  assert.match(md, /\| S1 \| 範囲外を断る \| 5 \| 0 \| 45\.07% \| 1% \| 許容内と言えない \| 299 \|/);
});
test('TG77 遮断試験・残留リスク・協力会社: 入れ子の項目も含めて取り込み、読めない値は行番号付きで示す', async () => {
  const read = async (text) => { const d = await IO.readFile('表.csv', new TextEncoder().encode(text)); const t = d.tables[0]; return { target: t.guess.target, ...IO.mapRows(t.rows.slice(t.guess.headerRow + 1), t.guess.target, t.guess.mapping, { headerRow: t.guess.headerRow }) }; };
  const c = await read('番号,許可・禁止,結果,記録あり,実施日\nD01,禁止,遮断,あり,2026/4/2\nD02,許可,成立,なし,2026/4/2\nD03,どちらか,たぶん,,昨日\n');
  assert.equal(c.target, 'controlTests');
  assert.deepEqual(c.items[0], { id: 'D01', kind: 'deny', outcome: 'denied', logged: true, at: '2026-04-02' });
  assert.deepEqual(c.items[1], { id: 'D02', kind: 'allow', outcome: 'done', logged: false, at: '2026-04-02' });
  // 読めない区分は空欄、読めない結果は不明にする。成立・遮断のどちらにも数えない
  assert.deepEqual([c.items[2].kind, c.items[2].outcome, c.items[2].at, 'logged' in c.items[2]], ['', 'unknown', '', false]);
  assert.deepEqual(c.invalid.map((v) => [v.row, v.key, v.value]), [[4, 'kind', 'どちらか'], [4, 'outcome', 'たぶん'], [4, 'at', '昨日']]);
  const r = await read('番号,残留リスク,受容者,期限,対応する不具合・対象外\nRR-09,表示のずれ,元請PM,2026/5/1,"BUG-11、T05@認可表v3"\n');
  assert.equal(r.target, 'release.residualRisks'); assert.deepEqual(r.items, [{ id: 'RR-09', title: '表示のずれ', acceptedBy: '元請PM', due: '2026-05-01', refs: ['BUG-11', 'T05@認可表v3'] }]);
  const v = await read('番号,会社,契約: AI利用可,契約: ツール,契約: 再委託,契約: 学習に使う,契約: 保持期間（日）,実設定: 学習に使う,実設定: 保持期間（日）,実設定: 処理する場所\nVD-09,Z社,はい,CodeAssist-A,禁止,いいえ,30,はい,90,国内\n');
  assert.equal(v.target, 'vendors');
  assert.deepEqual(v.items, [{ id: 'VD-09', name: 'Z社', contract: { aiAllowed: true, tools: ['CodeAssist-A'], subcontract: '禁止', training: false, retentionDays: 30 }, declared: {}, subs: [], deliverables: [], actual: { training: true, retentionDays: 90, region: '国内' } }]);
});
