// 5回目の別担当の確認で見つかった不具合の再発を防ぐ試験。手順と期待は確認担当の報告に合わせる。
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { appendFileSync, cpSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as E from '../src/engine.js';
import * as R from '../src/report.js';
import { patch } from './golden-util.mjs';

const read = (f) => JSON.parse(readFileSync(new URL(`../data/${f}`, import.meta.url)));
const cat = read('catalog.json'); const { base } = read('golden-add.json');
const run = (p) => ({ ...E.analyze(p, cat), catalogVersion: cat.version });
const on = (...ops) => { const p = patch(base, ops); return { p, r: run(p) }; };
const late = ({ p, r }) => R.answer('late', p, r).lines.join('\n');
const rule = (r, id) => r.findings.filter((f) => f.ruleId === id);

const pace = { planned: 20, implemented: 12, accepted: 10, acceptedPerWeek: 5, dueDay: 10 };
const works = (a, b) => [{ id: 'W1', title: '実装', days: a, deps: [] }, { id: 'W2', title: '結合試験', days: b, deps: ['W1'], useSlot: true }];
const plan = (o, wbs, slots = []) => on(['set', 'project.dueDate', '2026-05-30'], ['set', 'schedule', { ...pace, ...o }], ['set', 'wbs', wbs], ['set', 'testSlots', slots]);

test('納期: 試験の枠が取れない案件を「間に合う」と答えず、納期超過のおそれに数える', () => {
  const x = plan({}, works(5, 2), [{ id: 'S1', start: 3, readyBy: 2 }]);
  assert.equal(x.r.risks.plan.finish, null); assert.equal(rule(x.r, 'RP-12')[0].severity, 'High'); assert.equal(x.r.risks.levels.納期, '高');
  assert.doesNotMatch(late(x), /納期に間に合う。/); assert.match(late(x), /間に合わないおそれ/);
  assert.equal(x.r.risks.outlook, 'risk'); assert.equal(E.portfolio([x.p], cat).late, 1);
});
test('納期: 工程表があるのに納期の稼働日が空欄なら、「間に合う」ではなく不明とする', () => {
  const x = plan({ dueDay: null }, works(60, 60).map((w) => ({ ...w, useSlot: false })));
  assert.equal(x.r.risks.planOver, null); assert.equal(x.r.risks.levels.納期, '不明'); assert.doesNotMatch(late(x), /納期に間に合う。/); assert.equal(x.r.risks.outlook, 'unknown');
  const ok = plan({ dueDay: 200 }, works(60, 60).map((w) => ({ ...w, useSlot: false }))); assert.equal(ok.r.risks.outlook, 'ok'); assert.match(late(ok), /納期に間に合う。/);
  const over = plan({ dueDay: 100 }, works(60, 60).map((w) => ({ ...w, useSlot: false }))); assert.equal(over.r.risks.outlook, 'late'); assert.match(late(over), /納期に間に合わない。/);
});
test('分離の候補: 変更側のAI実行IDだけで結び付く違反と、実行上限の超過も保留にする', () => {
  const c = (id, req) => ({ id, reqIds: [req], author: 'dev-01', reviewer: 'TL-1', reviewedVersion: 'V2', critical: true, controlChange: false, aiUsed: true, aiRunIds: [`A-${id}`] });
  const run8 = { ...base.aiRuns[0], id: 'A-C8', changeId: 'C8' }; const run9 = { ...base.aiRuns[0], id: 'A-C9', changeId: 'C9' };
  const split = (...runs) => on(['add', 'requirements', { id: 'R9', text: '本人だけが履歴を閲覧できる。', version: 'v1', approvedBy: '業務責任者', critical: true }], ['add', 'changes', c('C8', 'R9')], ['add', 'changes', c('C9', 'R1')], ...[run8, ...runs].map((x) => ['add', 'aiRuns', x])).r;
  const fine = split(run9); assert.ok(fine.release.split.candidates.includes('C9'));
  const a = split({ ...run9, changeId: '', op: '本番書込み' }); assert.equal(rule(a, 'GR-05')[0].target, 'A-C9'); assert.ok(a.release.split.hold.includes('C9'), '範囲外の操作');
  const b = split(run9, ...[1, 2, 3, 4, 5].map((i) => ({ ...run9, id: `A-C9-${i}`, minutes: 99 }))); assert.equal(rule(b, 'GR-09')[0].target, 'C9'); assert.ok(b.release.split.hold.includes('C9'), '実行上限');
});
test('発生したリスク: 担当と期限のある課題に登録したら指摘を消し、対策の効果の指摘と二重に出さない', () => {
  const k = { id: 'K1', title: '要員の離任', probability: 60, mitigation: 10, avoidable: 100, intolerable: true, state: '発生済み', owner: '元請PM', trigger: '面談の結果', deadline: '2026-05-30' };
  const w = (...issues) => on(['set', 'risks', [k]], ['set', 'issues', issues]).r; const is = { id: 'I1', title: 'K1 離任が発生', owner: '元請PM', due: '2026-05-01', status: 'open' };
  assert.equal(rule(w(), 'RP-19')[0].severity, 'High'); assert.equal(rule(w(), 'RP-16').length, 0);
  assert.equal(rule(w(is), 'RP-19').length, 0); assert.equal(rule(w({ ...is, title: '離任の対応', riskId: 'K1' }), 'RP-19').length, 0);
  for (const bad of [{ ...is, owner: '' }, { ...is, due: '' }, { ...is, title: 'K10 の件' }, { ...is, title: 'AK1 の件' }]) assert.equal(rule(w(bad), 'RP-19').length, 1, JSON.stringify(bad));
});
test('レビュー待ちの期首が空欄なら、滞留の増え方を High と決めつけない', () => {
  const q = (o) => rule(on(['set', 'metrics.queueOpening', o], ['set', 'metrics.queue', [{ label: '1日目', newReq: 9, rereq: 0, judged: 3, cancelled: 0 }]]).r, 'ME-02')[0].severity;
  assert.equal(q(null), 'Medium'); assert.equal(q(0), 'High');
});
test('配布物の一致確認: 空白や日本語を含む場所と、改行が CRLF のソースでも、一致と不一致を正しく返す', () => {
  const dir = mkdtempSync(join(tmpdir(), '配布 物-')); const root = fileURLToPath(new URL('..', import.meta.url));
  try {
    for (const f of ['src', 'data', 'build.mjs', 'index.html', 'package.json']) cpSync(join(root, f), join(dir, f), { recursive: true });
    for (const f of [...readdirSync(join(dir, 'src')).map((x) => join('src', x)), 'index.html', 'data/catalog.json']) writeFileSync(join(dir, f), readFileSync(join(dir, f), 'utf8').replace(/\r?\n/g, '\r\n'));
    const go = (...a) => spawnSync(process.execPath, [join(dir, 'build.mjs'), ...a], { encoding: 'utf8' });
    const same = go('--check'); assert.equal(same.status, 0, same.stdout + same.stderr); assert.match(same.stdout, /一致/);
    appendFileSync(join(dir, 'index.html'), '余計な行'); const off = go('--check'); assert.equal(off.status, 1); assert.match(off.stdout, /一致しない/);
    assert.equal(go().status, 0); assert.equal(go('--check').status, 0);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
