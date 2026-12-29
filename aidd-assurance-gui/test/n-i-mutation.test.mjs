// 欠陥注入の記録（mutation-record.mjs で照合）が、今の判定処理のものであることを毎回の CI で確かめる。
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { engineSha256, staleReason, merge, judge } from './mutation-record.mjs';

const read = (f) => readFileSync(new URL(`../${f}`, import.meta.url), 'utf8');

test('N46: quality/mutation.json の engine.js のハッシュが今の engine.js と一致する', () => {
  assert.equal(staleReason(JSON.parse(read('quality/mutation.json')), read('src/engine.js')), '');
});

test('N46: ハッシュがない記録、判定処理が変わって古くなった記録は失敗にする', () => {
  const source = 'export const a = 1;\n';
  assert.match(staleReason({ planned: 1 }, source), /ハッシュがない/);
  assert.match(staleReason({ engineSha256: engineSha256(source) }, `${source}// 変更\n`), /変わっている/);
  assert.equal(staleReason({ engineSha256: engineSha256(source) }, source.replace('\n', '\r\n')), '');
});

test('N46: 分割した結果は欠けなく結合し、記録と違えば失敗にする', () => {
  const source = 'x';
  const part = (ids, extra = {}) => ({ ids, planned: ids.length, buildFail: 0, equivalent: 0, detected: ids.length, survived: 0, undetermined: 0, threshold: 80, criticalSurvived: [], survivors: [], engineSha256: engineSha256(source), ...extra });
  const all = merge([part(['M02']), part(['M01'])], ['M01', 'M02'], source);
  assert.deepEqual(judge(all, all), []);
  assert.throws(() => merge([part(['M01'])], ['M01', 'M02'], source), /欠け/);
  assert.throws(() => merge([part(['M01']), part(['M01'])], ['M01', 'M02'], source), /重なり/);
  assert.throws(() => merge([part(['M01'], { engineSha256: 'old' })], ['M01'], source), /混ざっている/);
  assert.match(judge(all, { ...all, detected: 1 }).join(), /detected/);
  const missed = merge([part(['M01'], { detected: 0, survived: 1, criticalSurvived: ['M01'] })], ['M01'], source);
  assert.match(judge(missed, missed).join(), /重要な欠陥.*しきい値/);
});
