// 自己照合（quality/collect-lib.mjs）の試験。記録がないこと・古いことを、合格や成立に数えないことを確かめる。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { linkDefects, rollbackRecord, scanned, supplyChecks, supplyGate, unmapped, worst } from '../quality/collect-lib.mjs';
import { analyze, scanSource } from '../src/engine.js';

const load = (f) => JSON.parse(readFileSync(new URL(f, import.meta.url), 'utf8'));

test('DEF-52 再現: この開発の自己照合で、結果が不明の試験を合格に数えない', () => {
  assert.deepEqual([['pass', 'unknown'], ['pass', 'notrun'], ['pass', 'skipped'], ['unknown', 'fail'], []].map(worst), ['unknown', 'notrun', 'skipped', 'fail', 'unknown']);
  assert.equal(worst(['pass', 'pass']), 'pass');
});
test('N9: 再現試験の結果は、実行した試験の結果から入れ、実行していなければ合格にしない', () => {
  const bug = { id: 'DEF-01', title: 'x', severity: 'High', status: 'closed' };
  const map = { 'DEF-01': { tests: [{ file: 'a', name: 'A' }, { file: 'a', name: 'B' }] } };
  const go = (...cases) => linkDefects([bug], map, cases.map(([name, status]) => ({ name, status })), { version: 'V' }).results;
  assert.deepEqual(go(['A', 'pass'], ['B', 'pass']), [{ version: 'V', testId: 'RT-DEF-01', status: 'pass', checks: 2 }]);
  assert.equal(go(['A', 'pass'], ['B', 'fail'])[0].status, 'fail');
  assert.equal(go(['A', 'pass'], ['B', 'skipped'])[0].status, 'skipped');
  assert.deepEqual(go(['A', 'pass']), [], '対応する試験の一部が実行されていない');
  const quoted = linkDefects([bug], { 'DEF-01': { tests: [{ name: '値に ">" を含む' }] } }, [{ name: '値に &quot;>&quot; を含む', status: 'fail' }], {});
  assert.equal(quoted.results[0].status, 'fail', 'Node.js の JUnit 出力で引用符が置き換わった試験名');
  assert.deepEqual(unmapped([bug, { ...bug, id: 'DEF-02' }, { ...bug, id: 'DEF-03', severity: 'Low' }], map), ['DEF-02']);
});
test('N9: 閉じた重大な不具合のすべてに、再現試験の対応がある', () => {
  const { defects } = load('../quality/defect-tests.json');
  assert.deepEqual(unmapped(load('../quality/evidence.json').defects, defects), []);
});
test('N9: 依存部品と秘密情報の検査は、対象版で両方が合格したときだけ成立を申告する', () => {
  const supply = { version: 'V', at: '2026-12-29', checks: { pinned: { state: 'pass' }, vulnerabilities: { state: 'pass' }, licenses: { state: 'pass' }, sbom: { state: 'pass' } } };
  const secrets = { version: 'V', at: '2026-12-29', files: 3, state: 'pass' };
  const state = (a, b, v = 'V') => supplyGate(a, b, v)['G2-6']?.state;
  assert.equal(state(supply, secrets), 'ok');
  assert.deepEqual([state(null, secrets), state(supply, null), state(supply, secrets, 'V2'), state({ ...supply, checks: { ...supply.checks, sbom: undefined } }, secrets), state({ ...supply, checks: { ...supply.checks, vulnerabilities: { state: 'unknown' } } }, secrets)], [undefined, undefined, undefined, undefined, undefined]);
  assert.deepEqual([state({ ...supply, checks: { ...supply.checks, licenses: { state: 'fail' } } }, secrets), state(supply, { ...secrets, state: 'fail' })], ['ng', 'ng']);
});
test('N9: 切戻しの実証は、対象版の記録があるときだけ合否を入れる', () => {
  const previous = { version: 'V-1' };
  assert.deepEqual(rollbackRecord({ version: 'V', previous, passed: true }, 'V'), { rollbackTested: true, rollbackVersion: 'V' });
  assert.deepEqual(rollbackRecord({ version: 'V', previous, passed: false }, 'V'), { rollbackTested: false, rollbackVersion: 'V' });
  assert.deepEqual([rollbackRecord(null, 'V'), rollbackRecord({ version: 'V0', previous, passed: true }, 'V'), rollbackRecord({ version: 'V', previous }, 'V'), rollbackRecord({ version: 'V', passed: true }, 'V'), rollbackRecord({ version: 'V', previous: { version: 'V' }, passed: true }, 'V')], [{}, {}, {}, {}, {}]);
});
test('N9: 3つの記録がそろうと、再現試験・依存部品・切戻しの条件が成立になる', () => {
  const { base } = load('../data/golden-add.json'); const catalog = load('../data/catalog.json');
  const cond = (p) => Object.fromEntries(analyze(p, catalog).release.checklist.map((c) => [c.id, c.state]));
  const { rollbackTested: _, rollbackVersion: __, ...release } = base.release; const { 'G2-6': ___, ...gates } = base.gates;
  const bare = { ...base, release, gates, defects: [...base.defects, { id: 'DEF-01', title: 'x', severity: 'High', status: 'closed' }] };
  assert.deepEqual(['RL-4', 'RL-7', 'RL-10'].map((k) => cond(bare)[k]), ['unknown', 'unknown', 'unknown']);
  const linked = linkDefects(bare.defects, { 'DEF-01': { tests: [{ name: 'A' }] } }, [{ name: 'A', status: 'pass' }], { ...base.testResults[0], runId: 'RUN-9' });
  const supply = { version: 'V2', at: 'd', checks: Object.fromEntries(['pinned', 'vulnerabilities', 'licenses', 'sbom'].map((k) => [k, { state: 'pass' }])) };
  const full = { ...bare, defects: linked.defects, testResults: [...base.testResults, ...linked.results], gates: { ...gates, ...supplyGate(supply, { version: 'V2', at: 'd', files: 1, state: 'pass' }, 'V2') }, release: { ...release, ...rollbackRecord({ version: 'V2', previous: { version: 'V1' }, passed: true }, 'V2') } };
  assert.deepEqual(['RL-4', 'RL-7', 'RL-10'].map((k) => cond(full)[k]), ['ok', 'ok', 'ok']);
});
test('N9: 秘密情報の走査は、認証情報の形をした文字を見つける', () => {
  const hit = (text) => scanSource([{ path: 'a.py', text }]).findings.map((f) => f.ruleId);
  assert.deepEqual([hit(`k = "${'AK'}IA${'A'.repeat(16)}"`), hit(`password = "${'k9'.repeat(6)}"`), hit('k = 1')], [['SC-01'], ['SC-02'], []]);
});
test('N9: 依存部品の検査が最後まで動かなければ「不明」、該当があれば不合格にする', () => {
  const states = (...a) => Object.values(supplyChecks(...a)).map((c) => c.state);
  assert.deepEqual(states(0, '問題なし（3行）\n', '', 3), ['pass', 'pass', 'pass', 'pass']);
  assert.deepEqual(states(1, '脆弱性: pkg:npm/x@1 に High 以上か重大度不明の X-1\n', '', 3), ['pass', 'fail', 'pass', 'pass']);
  assert.deepEqual(states(1, 'ライセンス: pkg:npm/x@1 は許可していない種類か不明（記載なし）\n', '', 3), ['pass', 'pass', 'fail', 'pass']);
  assert.deepEqual(states(1, '', 'Traceback\nurllib.error.URLError: 403\n', 0), ['unknown', 'unknown', 'unknown', 'unknown']);
  assert.deepEqual(states(1, '', 'ValueError: 版とハッシュを固定していない行がある: x', 0), ['fail', 'unknown', 'unknown', 'unknown']);
  assert.deepEqual([states(1, 'なにか\n', '', 3), states(null, '', '', 0)], [Array(4).fill('unknown'), Array(4).fill('unknown')]);
});
test('N9: ソース走査の結果は、対象版で走査した記録があるときだけ入れる', () => {
  assert.deepEqual([scanned({ version: 'V', findings: [] }, 'V'), scanned({ version: 'V0', findings: [] }, 'V'), scanned(null, 'V'), scanned({ version: 'V' }, 'V')], [{ sourceFindings: [] }, {}, {}, {}]);
});
