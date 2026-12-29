// 解決した重大な不具合（quality/evidence.json の Critical・High）の再現試験。1件の不具合に1つの試験を置く。
// 判定の不具合は n-j-cases.json の入力で確かめる。同じ入力を Python 版の試験でも使う。
// どの試験も、修正前の版で落ちることを quality/defect-check.mjs で確かめ、結果を quality/defect-tests.json に残す。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as E from '../src/engine.js';
import * as IO from '../src/io.js';
import * as R from '../src/report.js';
import { patch } from './golden-util.mjs';

const load = (f) => JSON.parse(readFileSync(new URL(f, import.meta.url), 'utf8'));
const { base } = load('../data/golden-add.json');
const cat = load('../data/catalog.json');
const SHIP = '出荷可の勧告';
const judge = (p) => E.analyze(p, cat);
const rec = (p) => judge(p).release.recommendation;

/** 「a.0.b」の順にたどる。「-1」は最後の行、「*」は全行を表す */
const dig = (o, path) => path.split('.').reduce((x, k, i, ks) => (Array.isArray(x) ? (k === '*' ? x.map((y) => dig(y, ks.slice(i + 1).join('.'))) : ks[i - 1] === '*' ? x : x.at(Number(k))) : x?.[k]), o);
const check = (c) => {
  const r = judge(patch(base, c.ops));
  const at = c.text || JSON.stringify(c.ops).slice(0, 200);
  const got = r.release.recommendation;
  if (c.rec === 'ship') assert.equal(got, SHIP, at);
  if (c.rec === 'hold') assert.match(got, /^出荷保留の勧告/, at);
  if (c.denial) {
    assert.match(got, /^出荷保留の勧告/, at);
    const kinds = r.findings.filter((f) => f.ruleId === 'TA-30').map((f) => f.status);
    assert.ok(kinds.length > 0 && !kinds.includes('候補'), `${at} ${kinds}`);
  }
  if (c.rule) assert.ok(r.findings.some((f) => f.ruleId === c.rule[0] && (c.rule[1] === null || f.target === c.rule[1])), `${c.rule[0]} ${at}`);
  if (c.gate) assert.equal(r.gates.gates.flatMap((g) => g.conditions).find((x) => x.id === c.gate[0]).state, c.gate[1], at);
  if (c.path) {
    const v = dig(r, c.path);
    if (c.op === 'eq') assert.deepEqual(v, c.value, at);
    else if (c.op === 'ne') assert.notDeepEqual(v, c.value, at);
    else assert.equal((v || []).includes(c.value), c.op === 'has', `${c.path} ${c.value} ${at}`);
  }
};
test('再現試験の土台の案件は、出荷可の勧告になる', () => assert.equal(rec(base), SHIP));
for (const c of load('./n-j-cases.json')) test(`${c.id} 再現: ${c.title}`, () => c.checks.forEach(check));

// ---- 取込み ----
const key = (target) => (IO.rowKey ? IO.rowKey(target) : (x) => (target === 'requiredTests' ? `${x.testId}@${x.condition || ''}` : x.id));
/** 画面と同じ順に、取込み先の推定・行の読取り・同じ番号の行との合成を行う。target を渡すと、推定の結果に代えて使う */
const take = (p, csv, target) => {
  const rows = IO.parseCsv(csv);
  const found = IO.guessTable(rows);
  const to = target || found.target;
  const g = found.target === to ? found : { headerRow: found.headerRow, ...IO.guessColumns(rows, found.headerRow, to) };
  const olds = to.split('.').reduce((x, k) => x?.[k], p) || [];
  const m = IO.mapRows(rows.slice(g.headerRow + 1), to, g.mapping, { headerRow: g.headerRow, header: rows[g.headerRow], olds, version: 'V2', condition: 'C' });
  const cols = Object.keys(IO.IMPORTS[to].cols).filter((c) => g.mapping[c] !== undefined);
  const k = key(to);
  const items = m.items.map((o) => IO.mergeRow(olds.filter((y) => k(y) === k(o)), o, to, cols));
  const project = patch(p, [['set', to, [...olds.filter((y) => !items.some((x) => k(x) === k(y))), ...items]]]);
  return { ...m, guess: found, target: to, items, project, rec: rec(project) };
};
const add = (target, x) => patch(base, [['add', target, x]]);
const set = (path, v) => patch(base, [['set', path, v]]);
/** 取込み先を、違う一覧に決めない。決められないときは候補に正しい一覧が入る */
const aim = (want, heads) => {
  for (const head of heads) {
    const g = IO.guessTable([head.split(','), head.split(',').map(() => 'x')]);
    if (g?.target) assert.equal(g.target, want, head);
    else assert.ok(!g || g.rivals.includes(want), head);
  }
};

test('DEF-195 再現: 遮断試験の結果を更新したら、前回の「記録あり」と実施日を引き継がない', () => {
  const x = take(set('controlTests.0.outcome', 'done'), '試験番号,操作の区分,結果\nK1,禁止,拒否\n').items[0];
  assert.deepEqual([x.outcome, x.logged, x.at], ['denied', '', '']);
});
test('DEF-196 再現: 残留リスクの内容を変えて取り込んだら、前の内容への受容者と期限を残さない', () => {
  const x = take(base, 'リスクID,残留リスク,対応する不具合\nRR-1,個人情報の誤表示,B1\n', 'release.residualRisks').items[0];
  assert.deepEqual([x.title, x.acceptedBy, x.due], ['個人情報の誤表示', '', '']);
});
test('DEF-197 再現: 要求の版だけを上げて取り込んだら、前の版の承認者を新しい版の承認として残さない', () => {
  const x = take(base, `要求ID,要求,版\nR1,${base.requirements[0].text},v2\n`).items[0];
  assert.deepEqual([x.version, x.approvedBy], ['v2', '']);
});
test('DEF-223 再現: 協力会社の「再委託先」が空欄の表を取り込んでも、未承認の再委託先を消さない', () => {
  const v = { id: 'V1', name: 'B社', contract: { aiAllowed: true, tools: ['ToolA'], subcontract: '要承認', approvedSubs: ['C社'] }, declared: { aiUsed: true, tools: ['ToolA'] }, subs: ['C社', 'D社'], deliverables: [] };
  const x = take(add('vendors', v), '番号,会社,AI利用可,再委託先\nV1,B社,可,\n');
  assert.deepEqual([x.target, x.items[0].subs], ['vendors', ['C社', 'D社']]);
  assert.match(x.invalid.map((y) => y.column).join(), /再委託先/);
});
test('DEF-224 再現: 設計の「根拠にした要求の版」が空欄の表を取り込んでも、古い版の記録を消さない', () => {
  const design = { id: 'D1', title: '認可', reqIds: ['R1', 'R2'], text: '認可の方式', version: 'd1', approvedBy: 'TL-1', reqVersion: 'v0' };
  const x = take(set('designs', [design]), '設計ID,件名,要求ID,設計の内容,根拠にした要求の版\nD1,認可,"R1,R2",認可の方式,\n');
  assert.deepEqual([x.items[0].reqVersion, x.invalid.length], ['v0', 1]);
});
test('DEF-225 再現: 要求IDの列がない表を取り込み直しても、「重要」の空欄で登録済みの「はい」を消さない', () => {
  const x = take(base, `要求,版,重要\n${base.requirements[0].text},${base.requirements[0].version},\n`);
  assert.deepEqual([x.items[0].id, x.items[0].critical, x.invalid.length], ['R1', true, 1]);
});
test('DEF-239 再現: 課題管理ツールの書き出しにある不具合を、課題と推定しない', () => {
  for (const csv of ['課題キー,要約,優先度,ステータス,担当者\nPRJ-1,二重に請求される,Highest,進行中,dev-01\n', 'Issue key,Issue Type,Summary,Priority,Status,Assignee\nPRJ-1,Bug,double charge,Highest,Open,dev-01\n']) {
    const x = take(base, csv);
    assert.equal(x.target, 'defects', csv);
    assert.notEqual(x.rec, SHIP, csv);
  }
});
test('DEF-240 再現: 変更IDが左にある試験結果の表を、変更と推定しない', () => {
  aim('testResults', ['変更ID,試験ID,結果,対象版,実施日,レビュー担当', '変更番号,試験番号,結果,実施日,審査者']);
  assert.notEqual(take(base, '変更ID,試験ID,結果,対象版,条件,実施日,審査者\nC1,T1,不合格,V2,C,2026-04-19,TL-1\n', 'testResults').rec, SHIP);
});
test('DEF-241 再現: 変更IDとレビュー担当の列がある不具合の一覧を、変更と推定しない', () => {
  aim('defects', ['No,件名,重大度,状態,変更ID,レビュー担当', '管理番号,件名,重大度,状態,変更ID,レビュー担当', 'キー,要約,優先度,状態,変更ID,レビュー担当']);
  const x = take(base, 'No,件名,重大度,状態,変更ID,レビュー担当\n1,二重に請求される,Critical,未解決,C1,dev-09\n');
  assert.deepEqual([x.target, x.project.changes], ['defects', base.changes]);
});
test('DEF-242 再現: 設計ID・不具合IDが試験IDより左にある追跡表を、設計や不具合と推定しない', () => {
  aim('testResults', ['設計ID,試験ID,要求ID,結果,実施日', '不具合ID,試験ID,結果,対象版,実施日', '不具合ID,試験ID,概要,結果,実施日']);
  assert.notEqual(take(base, '不具合ID,試験ID,概要,結果,対象版,実施日\nBUG-1,T1,再確認,不合格,V2,2026-04-19\n', 'testResults').rec, SHIP);
});
test('DEF-253 再現: 工数・リスク・理由・テスト結果の列がある変更の一覧を、別の一覧と推定しない', () => {
  aim('changes', ['変更ID,件名,要求ID,作成者,審査者,工数日数', '変更ID,件名,作成者,審査者,リスクID,発生確率', '変更ID,変更内容,理由,作成者,審査者,試験ID', '変更ID,件名,作成者,審査者,テスト結果,テストID']);
});
test('DEF-254 再現: 理由や試験IDの列がある不具合の一覧を、対象外の承認や試験結果と推定しない', () => {
  aim('defects', ['不具合ID,件名,重大度,状態,理由,試験ID', '不具合ID,試験ID,件名,重大度,状態,閉じた理由', '障害ID,件名,重大度,状態,確認結果,確認試験番号']);
  assert.notEqual(take(base, '不具合ID,件名,重大度,状態,理由,試験ID\nB9,予約が消える,Critical,未対応,原因調査中,T1\n', 'defects').rec, SHIP);
});
test('DEF-255 再現: 要求IDと「仕様」の列がある設計の一覧を、要求の一覧と推定しない', () => aim('designs', ['設計ID,要求ID,仕様,版']));
test('DEF-256 再現: ツールやリスクの列がある試験結果の一覧を、AI実行記録やリスクと推定しない', () => {
  aim('testResults', ['試験ID,ツール,結果,対象版,実施日', '試験ID,リスク,発生確率,結果,対象版', '試験ID,試験名,モデル,結果,対象版']);
});
/** 同じ番号で内容の違う行が2件ある案件に取り込んでも、どちらの行も変えずに知らせる */
const twin = (target, other, csv) => {
  const p = add(target, other);
  const x = take(p, csv, target);
  assert.deepEqual(x.project[target], p[target]);
  assert.deepEqual(x.twins, [{ row: 2, id: other.id }]);
};
test('DEF-244 再現: 同じ番号の設計が2件あるとき、2件目の古い根拠の版を消さない', () => twin('designs', { ...base.designs[0], reqVersion: 'v0' }, '設計ID,対応する要求\nD1,"R1、R2"\n'));
test('DEF-258 再現: 同じ番号の変更が2件あるとき、2件目の作成者とAI実行の番号を消さない', () => {
  for (const more of [{ author: 'TL-1' }, { aiRunIds: ['AI-1', 'AI-99'] }]) twin('changes', { ...base.changes[0], ...more }, '変更ID,件名,審査者,審査した版\nC1,照会の認可,TL-1,V2\n');
});
test('DEF-259 再現: 同じ番号の協力会社が2件あるとき、2件目の納入物・実際の設定・申告を消さない', () => {
  const v = { id: 'V1', name: 'B社', contract: { aiAllowed: true, tools: [] }, subs: [] };
  const p = patch(base, [['set', 'vendors', [v, { ...v, declared: { aiUsed: true }, actual: { training: true }, deliverables: [{ id: 'DL1' }] }]]]);
  const x = take(p, '番号,会社名,契約: AI利用可\nV1,B社,可\n', 'vendors');
  assert.deepEqual([x.project.vendors, x.twins], [p.vendors, [{ row: 2, id: 'V1' }]]);
});
test('DEF-260 再現: 同じ番号の要員や要求が2件あるとき、2件目の稼働時間や対の要求を消さない', () => {
  twin('people', { ...base.people.find((x) => x.id === 'TL-1'), weeklyHours: 2 }, '要員ID,段階,評価者,評価日\nTL-1,R08:3,評価者-1,2026-01-15\n');
  twin('requirements', { ...base.requirements[0], pairReqIds: ['R77'] }, `要求ID,要求内容,版,承認者\nR1,${base.requirements[0].text},v1,業務責任者\n`);
});

test('DEF-62 再現: 結合セルの2行目以降にある不合格を捨てない', async () => {
  const cell = (ref, v) => `<c r="${ref}" t="inlineStr"><is><t>${v}</t></is></c>`;
  const row = (n, ...l) => `<row r="${n}">${l.join('')}</row>`;
  const sheet = `<worksheet><sheetData>${row(1, cell('A1', '試験ID'), cell('B1', '確認内容'), cell('C1', '結果'))}${row(2, cell('A2', 'T1'), cell('B2', '1回目'), cell('C2', 'OK'))}${row(3, '<c r="A3"/>', cell('B3', '2回目'), cell('C3', 'NG'))}</sheetData><mergeCells count="1"><mergeCell ref="A2:A3"/></mergeCells></worksheet>`;
  const book = [['xl/workbook.xml', '<workbook><sheets><sheet name="表" r:id="rId1"/></sheets></workbook>'], ['xl/_rels/workbook.xml.rels', '<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/></Relationships>'], ['xl/worksheets/sheet1.xml', sheet]];
  const [{ rows }] = await IO.parseXlsx(IO.zip(book));
  const g = IO.guessTable(rows);
  const m = IO.mapRows(rows.slice(g.headerRow + 1), g.target, g.mapping, { version: 'V2', condition: 'C', headerRow: g.headerRow });
  assert.deepEqual(m.items.map((x) => [x.testId, x.status]), [['T1', 'pass'], ['T1', 'fail']]);
});

// ---- 案件ファイルの形式 ----
const file = (more) => ({ schema: 'aidd-assurance/1', project: { id: 'P', name: '案件' }, ...more });
test('DEF-04 再現: 一覧に空の行がある案件データを受け付けない', () => {
  for (const more of [{ metrics: { queue: [null] } }, { requirements: [null] }, { release: { residualRisks: [null] } }]) assert.throws(() => IO.checkProject(file(more), true), IO.ImportError, JSON.stringify(more));
});
test('DEF-08 再現: 型の違う案件データを受け付けない', () => {
  for (const more of [{ metrics: { queue: 'abc' } }, { requirements: {} }, { release: { residualRisks: 'x' } }]) assert.throws(() => IO.checkProject(file(more), true), IO.ImportError, JSON.stringify(more));
});
test('DEF-40 再現: 必須一覧を確定した履歴のある案件ファイルを受け付ける', () => {
  const log = [{ version: '1', by: 'QA責任者', at: '2026-04-20', changes: ['T1@C 一覧に加えた'] }];
  assert.doesNotThrow(() => IO.checkProject(file({ requiredBaseline: { ...base.requiredBaseline, log } }), true));
});
test('DEF-41 再現: 追加した項目を持つ案件ファイルを受け付ける', () => {
  const more = { requirements: [{ id: 'R1', text: 'x', pairReqIds: ['R2'] }], people: [{ id: 'TL-1', assess: { R08: { premise: '審査' } } }], vendors: [{ id: 'V', name: 'B社', actual: { retentionDays: 30 } }], metrics: { slo: { target: 99 }, expansion: { from: 1 } }, wbs: [{ id: 'W2', title: 'x', days: 1, deps: ['W1'] }] };
  for (const [k, v] of Object.entries(more)) assert.doesNotThrow(() => IO.checkProject(file({ [k]: v }), true), k);
});
test('DEF-120 再現: 出荷可の勧告で人の決裁が未了なら、「決裁を求める事項はない」と書かない', () => {
  const { decision: _, ...release } = base.release;
  const p = { ...base, release };
  assert.equal(rec(p), SHIP);
  assert.doesNotMatch(R.buildReport('exec', p, { ...judge(p), catalogVersion: cat.version }, '2026-12-27'), /決裁を求める事項はない/);
});
test('DEF-211 再現: 変更IDとレビュー担当の列がある不具合の一覧を、変更の一覧と推定しない', () => {
  aim('defects', ['不具合ID,件名,重大度,状態,要求ID,変更ID,担当者,レビュー担当']);
});
