// この開発自体を、このツールの判定処理で照合する。
// 固定済みの必須試験（plan.json と、第2段の plan-add.json、第3段の plan-3.json）、試験の実行結果、欠陥注入の結果、開発の記録（evidence.json）を合わせて判定する。
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { build, digest } from '../build.mjs';
import { analyze } from '../src/engine.js';
import { parseJunit } from '../src/io.js';
import { buildReport } from '../src/report.js';
import { linkDefects, rollbackRecord, scanned, supplyGate, unmapped, worst } from './collect-lib.mjs';

const here = (f) => new URL(f, import.meta.url); const json = (f) => JSON.parse(readFileSync(here(f), 'utf8'));
const pad = (x) => String(x).padStart(2, '0'); const d = new Date(); const day = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const html = readFileSync(here('../index.html'), 'utf8'); const version = digest(html);
if (build() !== html) { console.error('index.html がソースと一致しない。node build.mjs を実行してからやり直す。'); process.exit(1); }

// 1. 全試験を実行し、JUnit形式で受け取る。速さの試験は、ほかの試験が終わってから動かす
const dir = mkdtempSync(join(tmpdir(), 'gui-quality-'));
const cases = ['test/*.test.mjs', 'test/speed/*.test.mjs'].flatMap((files, i) => {
  const out = join(dir, `junit-${i}.xml`);
  const run = spawnSync(process.execPath, ['--test', '--test-reporter=junit', `--test-reporter-destination=${out}`, files], { cwd: here('..'), encoding: 'utf8', env: { ...process.env, GUI_HTML: '' } });
  if (!existsSync(out)) { console.error(`試験を起動できない。${run.stderr}`); process.exit(1); }
  return parseJunit(readFileSync(out, 'utf8'));
});

// 2. 1つの必須試験に複数の確認がある場合、すべて合格したときだけ合格とする
const first = json('plan.json'); const second = json('plan-add.json'); const third = json('plan-3.json');
const requirements = [...first.requirements, ...second.requirements, ...third.requirements]; const source = new Map(requirements.map((q) => [q.id, q]));
// 期待値の承認者は空欄のまま残す。計画は実装前に固定したが、人が1件ずつ承認した事実はない
const planned = (l, at) => l.map((t) => ({ ...t, basisRef: `ガイド ${source.get(t.reqId)?.source || ''}`, expectedAt: at, reqVersion: source.get(t.reqId)?.version }));
const requiredTests = [...planned(first.requiredTests, first.fixedAt || first.project.asOf), ...planned(second.requiredTests, second.fixedAt), ...planned(third.requiredTests, third.fixedAt)];
const plan = { ...first, requirements, requiredTests, requiredBaseline: { version: '3', approvedBy: '', at: third.fixedAt, items: requiredTests.map(({ testId, condition, reqId, title, polarity, critical }) => ({ testId, condition, reqId, title, polarity, critical })) } };
const conditionOf = new Map(requiredTests.map((t) => [t.testId, t.condition])); const runId = `RUN-${day.replace(/-/g, '')}-${version}`;
const group = new Map(); for (const c of cases) { const id = c.name.match(/\bTG\d\d\b/)?.[0]; if (id) group.set(id, [...(group.get(id) || []), c.status]); }
const testResults = [...group].sort(([a], [b]) => (a < b ? -1 : 1)).map(([testId, l]) => ({ runId, testId, version, condition: conditionOf.get(testId) || '', status: worst(l), at: day, source: process.env.CI ? 'independent' : 'dev', checks: l.length }));

// 3. 判定
const ev = existsSync(here('evidence.json')) ? json('evidence.json') : {};
// 不具合の再現試験・依存部品と秘密情報の検査・切戻しは、実行した結果の記録からだけ入れる。記録がないか版が違えば「未確認」のままになる
const record = (f) => (existsSync(here(f)) ? json(f) : null); const table = record('defect-tests.json')?.defects || {}; const secrets = record('secrets.json');
const linked = linkDefects(ev.defects || [], table, cases, { runId, version, condition: requiredTests[0].condition, at: day, source: process.env.CI ? 'independent' : 'dev' });
const missing = unmapped(linked.defects, table); if (missing.length) console.log(`再現試験の対応がない重大な不具合: ${missing.join('、')}`);
const project = { ...plan, ...ev, designs: [...plan.designs, ...(ev.designs || [])], project: { ...plan.project, ...ev.project, candidateVersion: version }, defects: linked.defects, testResults: [...testResults, ...linked.results], gates: { ...plan.gates, ...ev.gates, ...supplyGate(record('supply.json'), secrets, version) }, ...scanned(secrets, version), release: { ...ev.release, testedHash: version, deliverHash: version, hashVersion: version, ...rollbackRecord(record('rollback.json'), version) }, ...(existsSync(here('mutation.json')) ? { mutation: json('mutation.json') } : {}) };
const catalog = json('../data/catalog.json'); const r = { ...analyze(project, catalog), catalogVersion: catalog.version };
writeFileSync(here('project.json'), `${JSON.stringify(project, null, 1)}\n`);
const other = cases.filter((c) => !/\bTG\d\d\b/.test(c.name)); const bad = cases.filter((c) => c.status !== 'pass');
writeFileSync(here('RESULT.md'), `${buildReport('audit', project, r, day)}\n## 実行した試験\n\n全${cases.length}件（必須試験に対応する確認 ${cases.length - other.length}件、追加の確認 ${other.length}件）。合格以外 ${bad.length}件${bad.length ? `: ${bad.map((c) => c.name).join('、')}` : ''}。\n`);
const s = r.audit.summary; console.log(`対象版 ${version}\n実行 ${cases.length}件、合格以外 ${bad.length}件\n必須試験 ${s.valid}/${s.needed}件（${r.audit.verdict}）\n${r.release.recommendation}`);
for (const c of r.release.checklist.filter((x) => x.state !== 'ok')) console.log(`  ${c.state === 'ng' ? '不成立' : '未確認'} ${c.label}: ${c.evidence}`);
try { console.log(`コミット ${execFileSync('git', ['rev-parse', '--short', 'HEAD'], { cwd: here('..'), encoding: 'utf8' }).trim()}`); } catch { /* git がなくても判定は変わらない */ }
process.exit(s.valid === s.needed && !bad.length ? 0 : 1);
