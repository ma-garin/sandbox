import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as E from '../src/engine.js';
import * as IO from '../src/io.js';
import * as R from '../src/report.js';
import { toEnglish, userStrings, JA } from '../src/mod/i18n.js';
import { coverage, readTags, CHARS } from '../src/mod/coverage.js';
import { assessStandards, STATES } from '../src/mod/standards.js';
import { makeSamples, emptyProject } from '../src/samples.js';

const read = (f) => readFileSync(new URL(`../${f}`, import.meta.url), 'utf8');
const CAT = JSON.parse(read('data/catalog.json'));
const STD = JSON.parse(read('data/standards.json'));
const run = (p) => ({ ...E.analyze(p, CAT), catalogVersion: CAT.version });
const samples = () => [...makeSamples(CAT), emptyProject('PJ-X', 'X')];
const NOW = '2026-04-20 10:00';

test('N19: 要求×9特性の表、空白の一覧、技法ごとの件数。理由つきの不要は空白に数えない', () => {
  assert.equal(CHARS.length, 9);
  const p = {
    requirements: [{ id: 'R1' }, { id: 'R2' }],
    requiredTests: [{ testId: 'T1', reqId: 'R1', quality: 'セキュリティ、機能適合性', technique: '境界値分析／同値分割' }],
    coverageWaivers: [
      { reqId: 'R1', char: 'safety', reason: '人に危害が及ばない' },
      { reqId: 'R1', char: 'perf', reason: '' },
    ],
  };
  const c = coverage(p);
  assert.equal(c.rows.length, 2);
  assert.equal(c.gaps.length, 18 - 2 - 1);
  assert.ok(
    c.gaps.some((g) => g.reqId === 'R1' && g.char === 'perf'),
    '理由のない申告は空白のまま',
  );
  assert.deepEqual(
    c.techniques.filter((t) => t.count).map((t) => [t.name, t.count]),
    [
      ['同値分割', 1],
      ['境界値分析', 1],
    ],
  );
});

test('N19: CSVとExcelから特性と技法を取り込める', async () => {
  const rows = [
    ['試験ID', '試験名', '要求ID', '品質特性', '試験技法'],
    ['T01', '照会', 'REQ-01', 'セキュリティ', '状態遷移'],
  ];
  for (const [name, bytes] of [
    ['a.csv', new TextEncoder().encode(IO.toCsv(rows))],
    ['a.xlsx', IO.toXlsx([{ name: '必須試験', rows }])],
  ]) {
    const file = await IO.readFile(name, bytes);
    const table = file.tables[0];
    const { mapping } = IO.guessColumns(table.rows, 0, 'requiredTests');
    const out = IO.mapRows(table.rows.slice(1), 'requiredTests', mapping);
    const got = (out.rows || out.items || out.out)[0];
    assert.equal(got.quality, 'セキュリティ', name);
    assert.equal(got.technique, '状態遷移', name);
  }
});

test('N21: 指針10項目とEU AI Actの項目ごとに充足・未確認・対象外が出る。記録がなければ未確認', () => {
  const [jp, eu] = STD.frameworks;
  assert.equal(jp.items.length, 10);
  for (const n of [9, 10, 11, 12, 13, 14, 15, 17, 26, 50])
    assert.ok(
      eu.items.some((i) => i.id === `eu-${n}`),
      `第${n}条`,
    );
  assert.match(STD.disclaimer, /法的な適合を保証しない/);
  assert.match(STD.asOf, /\d{4}年\d+月時点/);
  const empty = emptyProject('PJ-X', 'X');
  const states = assessStandards(empty, run(empty), STD).flatMap((f) => f.items.map((i) => i.state));
  assert.ok(states.every((s) => s === '未確認'));
  const at = { ...empty.project, candidateVersion: 'V2' };
  const note = { note: '偏りの確認記録 D-1', by: 'QA', version: 'V2' };
  const p = { ...empty, project: at, standardsRecords: { 'jp-3': note, 'jp-9': { naReason: '対象の取引がない' } } };
  const items = assessStandards(p, run(p), STD)[0].items;
  assert.equal(items.find((i) => i.id === 'jp-3').state, STATES[0]);
  assert.equal(items.find((i) => i.id === 'jp-9').state, STATES[2]);
  // 仮の値、AIの名前、前の版での確認は、記録があるとは数えない
  const stateOf = (id, records, more = {}) => {
    const q = { ...empty, ...more, project: at, standardsRecords: records };
    return assessStandards(q, run(q), STD).flatMap((f) => f.items).find((i) => i.id === id).state;
  };
  for (const bad of [{ note: '-' }, { note: '未確認' }, { note: '済' }, { by: '-' }, { by: '未定' }, { by: 'AI' }, { by: 'Claude' }, { version: 'V1' }, { version: '' }])
    assert.equal(stateOf('jp-3', { 'jp-3': { ...note, ...bad } }), '未確認', JSON.stringify(bad));
  for (const naReason of ['-', 'なし', '未定', '対象外']) assert.equal(stateOf('jp-3', { 'jp-3': { naReason } }), '未確認', naReason);
  const risk = (owner) => stateOf('eu-9', {}, { risks: [{ id: 'RK-1', title: '遅延', owner }] });
  assert.deepEqual(['佐藤', '未定', 'AI', ''].map(risk), ['充足', '未確認', '未確認', '未確認']);
  const spec = (approvedBy) => stateOf('eu-11', { 'eu-11': note }, { requirements: [{ id: 'R1', text: '一覧を出す', version: '1', approvedBy }] });
  assert.deepEqual(['佐藤', '未承認', 'ChatGPT'].map(spec), ['充足', '未確認', '未確認']);
});

test('N19: 副特性の名前は親の特性として読み、選択肢にない語は unknown に残す', () => {
  assert.deepEqual(readTags('耐障害性、機密性、謎の性質', CHARS), { ids: ['rel', 'sec'], unknown: ['謎の性質'] });
  const names = CHARS.flatMap(([, name, alias]) => [name, ...alias]);
  assert.equal(new Set(names).size, names.length, '同じ名前が2つの特性にない');
});

test('N22: 章の選択と順、表紙、社名、宛先、作成者を案件ごとに反映する', () => {
  const p = makeSamples(CAT)[0];
  const r = run(p);
  const all = R.chaptersOf('pmo', p, r, NOW).map((c) => c.id);
  const chapters = {
    pmo: [
      { id: all[1], on: true },
      { id: all[0], on: false },
    ],
  };
  const q = { ...p, reportSettings: { cover: true, company: '甲社', recipient: '乙社', author: '担当X', chapters } };
  const md = R.buildReport('pmo', q, r, NOW);
  assert.ok(!md.includes(`## ${all[0]}\n`));
  assert.equal(md.match(/^## (.*)$/m)[1], all[1]);
  assert.ok(md.indexOf(R.PAGE_BREAK) > md.indexOf('乙社'));
  for (const s of ['甲社', '乙社', '担当X']) assert.ok(md.includes(s), s);
  assert.equal(IO.mdBlocks(md).filter((b) => b.t === 'break').length, 1);
  const kept = JSON.parse(JSON.stringify(q));
  IO.checkProject(kept);
  assert.equal(R.buildReport('pmo', kept, r, NOW), md);
});

test('N22: 4種の報告書を英語で出せて、利用者の入力以外の日本語が残らない', () => {
  for (const p of samples()) {
    const q = { ...p, reportSettings: { lang: 'en', cover: true, company: 'A', recipient: 'B', author: 'C' } };
    const inputs = [...userStrings(p)].sort((a, b) => b.length - a.length);
    for (const kind of Object.keys(R.REPORTS)) {
      const out = R.renderReport(kind, q, run(p), NOW);
      assert.deepEqual(out.missing, [], `${p.project.id} ${kind}`);
      const rest = inputs.reduce((x, u) => x.split(u.replace(/\|/g, '\\|')).join(''), out.text);
      const left = rest.split('\n').filter((l) => JA.test(l));
      // 要求文から抜き出した語（引用符の中）は入力の一部
      const bad = left.filter((l) => JA.test(l.replace(/"[^"]*"/g, (w) => (inputs.some((u) => u.includes(w.slice(1, -1))) ? '' : w))));
      assert.deepEqual(bad, [], `${p.project.id} ${kind}`);
      assert.match(out.text, /Text entered by users is left in the original language/);
      assert.ok(IO.toDocx(out.text).length > 1000);
    }
  }
});

test('N22: 対訳のない文は missing に出る', () => {
  assert.deepEqual(toEnglish('## これは対訳のない新しい章').missing, ['これは対訳のない新しい章']);
});

test('N31: 利用者向け文書に手順・用語集・問合せ先・復旧手順がある', () => {
  const m = read('docs/MANUAL.md');
  for (const h of ['手順', '問合せ先', 'Issues', '保存できないと出たとき', 'データが消えたとき', '画面が開かないとき', 'GLOSSARY.md'])
    assert.ok(m.includes(h), h);
  const g = read('docs/GLOSSARY.md');
  for (const t of ['G0', 'RL-', 'L0', 'ハーネス']) assert.ok(g.includes(t), t);
  assert.match(read('README.md'), /docs\/MANUAL\.md/);
});
