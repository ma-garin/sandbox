// 週ごとの版・変更履歴・証跡・会議の処理。期待値はすべて手で数えた値。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, mkdtempSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import * as E from '../src/engine.js';
import * as IO from '../src/io.js';
import { buildReport } from '../src/report.js';
import { sha256, sha256Stream } from '../src/lib/sha256.js';
import * as H from '../src/mod/history.js';
import * as V from '../src/mod/evidence.js';
import * as M from '../src/mod/meeting.js';

const json = (f) => JSON.parse(readFileSync(new URL(f, import.meta.url)));
const cat = json('../data/catalog.json');
const { base } = json('../data/golden-add.json');
const run = (p) => ({ ...E.analyze(p, cat), catalogVersion: cat.version });
const src = (id, severity, title) => ({ feature: 'ソース走査', ruleId: 'SC-90', severity, title, target: id, evidence: '根拠', action: '是正', owner: '開発', status: '候補', section: '' });
const make = (more = {}) => ({ ...structuredClone(base), project: { ...base.project, id: 'PB', name: '案件A' }, ...more });
const settledBy = (ids) => Object.fromEntries(ids.map((i) => [`SC-90|${i}`, { status: '却下', note: '誤検出', by: 'QA', basis: '' }]));
const at = (day, time = '10:00:00') => ({ at: `2026-${day} ${time}`, by: '担当1' });
const state = (...projects) => ({ v: 1, projects, current: projects[0].project.id, cases: [] });
const set = (s, more) => ({ ...s, projects: s.projects.map((p, i) => (i ? p : { ...p, ...more })) });
const rec = (a, b, o = {}) => H.record(a, b, { ...at('04-20'), ...o });

// 前回: もとからある指摘2件＋重大な3件で保留。今回: 3件を却下し、軽い1件が増えて出荷可
const week1 = () => make({ sourceFindings: [src('S1', 'High', '題1'), src('S2', 'High', '題2'), src('S3', 'Critical', '題3')] });
const week2 = (p) => ({ ...p, project: { ...p.project, asOf: '2026-04-27' }, sourceFindings: [...p.sourceFindings, src('S4', 'Low', '題4')], findingStatus: settledBy(['S1', 'S2', 'S3']) });

test('N14: 新規1・解消3・継続2と、保留から出荷可への変化が週次報告書に出る', () => {
  const p1 = H.saveVersion(week1(), run(week1()), at('04-20'));
  const p2 = week2(p1);
  const md = buildReport('weekly', p2, run(p2), '2026-04-27 09:00');
  const part = md.slice(md.indexOf('## 前回からの変化')).split('\n## ')[0];
  assert.match(part, /\| 1件 \| 3件 \| 2件 \|/);
  assert.match(part, /\| 出荷・受入の勧告 \| 出荷保留の勧告 \| 出荷可の勧告 \|/);
  assert.match(part, /\| 新規 \| Low \| SC-90\\\|S4 \| 題4 \|/);
  for (const [s, i] of [['High', 1], ['High', 2], ['Critical', 3]]) assert.match(part, new RegExp(`\\| 解消 \\| ${s} \\| SC-90\\\\\\|S${i} \\| 題${i} \\|`));
  assert.match(part, /第1版（2026-04-20 10:00:00 保存、基準日 2026-04-20、対象版 V2）/);
});
test('N14: 今週の版を保存したあとも、前の週の版との差を出す。変化がない週は0件と出る', () => {
  const p1 = H.saveVersion(week1(), run(week1()), at('04-20'));
  const p2 = week2(p1);
  const saved = H.saveVersion(p2, run(p2), at('04-27'));
  assert.deepEqual(saved.snapshots[1].diff, { base: 1, added: 1, gone: 3, kept: 2 });
  const c = H.changesOf(saved, run(saved), '2026-04-27 18:00');
  assert.deepEqual([c.base.no, c.added.length, c.gone.length, c.kept], [1, 1, 3, 2]);
  const next = { ...saved, project: { ...saved.project, asOf: '2026-05-04' } };
  const d = H.changesOf(next, run(next), '2026-05-04 09:00');
  assert.deepEqual([d.base.no, d.added.length, d.gone.length, d.kept, d.judge.filter((x) => x.changed).length], [2, 0, 0, 3, 0]);
});
test('N14: 同じ番号の指摘が増えたときも件数に入る。版がなければその旨を書く', () => {
  const p = make({ sourceFindings: [src('S1', 'Low', '題')] });
  const q = H.saveVersion(p, run(p), at('04-20'));
  const c = H.changesOf({ ...q, sourceFindings: [src('S1', 'Low', '題'), src('S1', 'Low', '題')] }, run({ ...q, sourceFindings: [src('S1', 'Low', '題'), src('S1', 'Low', '題')] }), '2026-04-21');
  assert.deepEqual([c.added.length, c.gone.length, c.kept], [1, 0, 3]);
  assert.match(buildReport('weekly', p, run(p), '2026-04-20 09:00'), /比べる版がない/);
});
test('N14: 写しは軽い。指摘105件の版を60回残しても60KBに収まり、指摘の一覧は比較に使う版だけが持つ', () => {
  let p = make({ sourceFindings: Array.from({ length: 103 }, (_, i) => src(`file-${i}.js:10`, 'Low', '試験がスキップされている')) });
  assert.equal(run(p).active.length, 105);
  for (let i = 0; i < 60; i += 1) p = H.saveVersion(p, run(p), { at: `20${26 + Math.floor(i / 28)}-01-${String((i % 28) + 1).padStart(2, '0')} 10:00:00`, by: '担当1' });
  assert.equal(p.snapshots.length, 60);
  assert.ok(JSON.stringify(p.snapshots).length < 60000, `${JSON.stringify(p.snapshots).length}字`);
  assert.equal(p.snapshots.filter((s) => s.found).length, 2);
});

const issue = (status) => ({ id: 'IS-01', title: '課題', owner: 'A', due: '2026-04-01', status });
test('N15: 状況を2回変えると2件残り、誰が・いつ・何を・前後の値がそろう。元の状態は変えない', () => {
  const s0 = state(make({ issues: [issue('open')] }));
  const copy = structuredClone(s0);
  const key = 'SC-90|S1';
  const s1 = rec(s0, set(s0, { findingStatus: { [key]: { status: '対応中', basis: 'x' } } }));
  const s2 = rec(s1, set(s1, { findingStatus: { [key]: { status: '解消', basis: 'y' } } }), { by: '' });
  const l = H.logOf(s2.projects[0]).map(({ h, ...e }) => e);
  assert.deepEqual(l, [
    { at: '2026-04-20 10:00:00', by: '担当1', op: '変更', path: ['findingStatus', key, 'status'], from: '未対応', to: '対応中' },
    { at: '2026-04-20 10:00:00', by: '未入力', op: '変更', path: ['findingStatus', key, 'status'], from: '対応中', to: '解消' },
  ]);
  assert.deepEqual(s0, copy);
});
test('N15: 担当・期限・対応状況・案件データ・行の追加と削除を記録する', () => {
  const s0 = state(make({ issues: [issue('open'), { ...issue('open'), id: 'IS-02' }] }));
  const s1 = rec(s0, set(s0, { project: { ...s0.projects[0].project, dueDate: '2026-07-01' }, issues: [{ ...issue('closed'), owner: 'B', due: '2026-05-01' }, { id: 'IS-03', title: '別の課題', owner: 'C', due: '2026-06-01', status: 'open' }] }));
  assert.deepEqual(H.logOf(s1.projects[0]).map((e) => [e.op, e.path.join('.'), e.op === '変更' ? e.from : '', e.op === '変更' ? e.to : '']), [
    ['変更', 'project.dueDate', '2026-06-01', '2026-07-01'],
    ['変更', 'issues.IS-01.owner', 'A', 'B'],
    ['変更', 'issues.IS-01.due', '2026-04-01', '2026-05-01'],
    ['変更', 'issues.IS-01.status', 'open', 'closed'],
    ['追加', 'issues.IS-03', '', ''],
    ['削除', 'issues.IS-02', '', ''],
  ]);
  const s2 = rec(s0, set(s0, { issues: [issue('open'), { ...issue('open'), id: 'IS-09' }] }));
  assert.deepEqual(H.logOf(s2.projects[0]).map((e) => [e.path.join('.'), e.from, e.to]), [['issues.IS-02.id', 'IS-02', 'IS-09']]);
});
test('N15: 書き出して取り込み直しても消えない。古い書き出しを取り込んでも、あとの記録が残る', () => {
  const s0 = state(make({ issues: [issue('open')] }));
  const s1 = rec(s0, set(s0, { issues: [issue('closed')] }));
  const file = JSON.stringify(s1.projects[0]);
  const s2 = rec(s1, set(s1, { issues: [issue('open')] }));
  const fresh = rec(state(make({ project: { ...base.project, id: 'X', name: '別' } })), { ...s0, projects: [IO.checkProject(JSON.parse(file), true)] });
  assert.deepEqual(H.logOf(fresh.projects[0])[0], H.logOf(s1.projects[0])[0]);
  const back = rec(s2, { ...s2, projects: [IO.checkProject(JSON.parse(file), true)] });
  assert.deepEqual(H.logOf(back.projects[0]).map((e) => [e.from, e.to]), [['open', 'closed'], ['closed', 'open'], ['open', 'closed']]);
  assert.equal(H.brokenAt(back.projects[0]), 0);
  // 履歴を空にしたファイルを取り込んでも、いまの履歴は残る
  const wiped = rec(s2, { ...s2, projects: [{ ...s2.projects[0], history: { log: [] } }] });
  assert.equal(H.logOf(wiped.projects[0]).length, 2);
});
test('N15: 取り込んだ履歴で説明できる差は重ねて残さず、ファイルだけを直した差は取り込んだ人の変更として残す', () => {
  const s0 = state(make({ issues: [issue('open')] }));
  const p = rec(s0, set(s0, { issues: [issue('closed')] })).projects[0];
  assert.deepEqual(rec(s0, { ...s0, projects: [p] }).projects[0], p);
  const edited = { ...p, issues: [{ ...issue('closed'), owner: 'Z' }] };
  const l = H.logOf(rec(s0, { ...s0, projects: [edited] }, { by: '担当2' }).projects[0]);
  assert.deepEqual(l.map((e) => [e.by, e.path.at(-1), e.to]), [['担当1', 'status', 'closed'], ['担当2', 'owner', 'Z']]);
});
test('N15: 別の端末で分かれた履歴は両方残り、同じファイルを2回取り込んでも増えない', () => {
  const s0 = state(make({ issues: [issue('open')] }));
  const s1 = rec(s0, set(s0, { issues: [issue('closed')] }));
  const mine = rec(s1, set(s1, { issues: [{ ...issue('closed'), owner: 'B' }] }), { by: '端末1' });
  const other = rec(s1, set(s1, { issues: [{ ...issue('closed'), owner: 'C' }] }), { by: '端末2' });
  const once = rec(mine, { ...mine, projects: other.projects });
  assert.deepEqual(H.logOf(once.projects[0]).map((e) => e.by), ['担当1', '端末1', '端末2', '担当1']);
  const twice = rec(once, { ...once, projects: other.projects });
  assert.equal(H.logOf(twice.projects[0]).length, 4);
  assert.equal(H.brokenAt(twice.projects[0]), 0);
});
test('N15: 書き換え・抜き取り・差し込みを見つける', () => {
  let s = state(make());
  for (const v of ['V3', 'V4', 'V5']) s = rec(s, set(s, { project: { ...s.projects[0].project, candidateVersion: v } }));
  const p = s.projects[0];
  const { log } = p.history;
  const bad = (l) => H.brokenAt({ ...p, history: { ...p.history, log: l } });
  assert.equal(bad(log), 0);
  assert.equal(bad(log.map((e, i) => (i === 1 ? { ...e, by: '別人' } : e))), 2);
  assert.equal(bad([log[0], log[2]]), 2);
  assert.equal(bad([log[0], log[0], ...log.slice(1)]), 2);
  assert.equal(bad([null, ...log]), 1);
});
test('N15: 取消しとやり直しも記録し、値は戻っても履歴は減らない', () => {
  const s0 = state(make());
  const s1 = rec(s0, set(s0, { project: { ...s0.projects[0].project, candidateVersion: 'V3' } }));
  const s2 = rec(s1, s0, { via: '取消し' });
  const s3 = rec(s2, s1, { via: 'やり直し' });
  assert.equal(s2.projects[0].project.candidateVersion, 'V2');
  assert.deepEqual(H.logOf(s3.projects[0]).map((e) => [e.via || '', e.from, e.to]), [['', 'V2', 'V3'], ['取消し', 'V3', 'V2'], ['やり直し', 'V2', 'V3']]);
});
test('N15: 上限を超えた古い分は、件数と期間の印にまとめる。つながりは保つ', () => {
  let s = state(make());
  for (let i = 0; i <= H.MAX_LOG; i += 1) s = rec(s, set(s, { project: { ...s.projects[0].project, phase: `工程${i}` } }), { at: `t${String(i).padStart(4, '0')}` });
  const p = s.projects[0];
  assert.equal(H.logOf(p).length, H.MAX_LOG - 99);
  assert.deepEqual([H.cutOf(p).count, H.cutOf(p).first, H.cutOf(p).last], [100, 't0000', 't0099']);
  assert.equal(H.brokenAt(p), 0);
  assert.ok(JSON.stringify(p.history).length < 150000);
});
test('N15: 履歴の形が壊れた案件でも止まらない', () => {
  for (const history of ['x', null, [], { log: 'x' }, { log: [null, 1, {}] }, { cut: 1 }]) {
    const s = state(make({ history }));
    const t = rec(s, set(s, { issues: [issue('open')] }));
    assert.equal(H.logOf(t.projects[0]).at(-1).op, '追加');
    H.brokenAt(s.projects[0]);
  }
  const p = make({ snapshots: [null, {}, { found: [null, 1] }], evidence: 'x', meetings: [null, { decisions: 'x', homework: [1] }] });
  assert.match(buildReport('weekly', p, run(p), '2026-04-20'), /週次報告書/);
  assert.equal(M.overdue(p, run(p), '2026-04-20').groups.length, 0);
});

test('N20: SHA-256 は FIPS 180-4 の公開値と一致する。分けて渡しても同じ', () => {
  const known = {
    '': 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855',
    abc: 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
    abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq: '248d6a61d20638b8e5c026930c3e6039a33ce45964ff2167f6ecedd419db06c1',
    abcdefghbcdefghicdefghijdefghijkefghijklfghijklmghijklmnhijklmnoijklmnopjklmnopqklmnopqrlmnopqrsmnopqrstnopqrstu: 'cf5b16a778af8380036ce59e7b0492370b249b11e8f07a51afac45037afee9d1',
  };
  for (const [k, v] of Object.entries(known)) assert.equal(sha256(k), v);
  const million = new Uint8Array(1e6).fill(97);
  const want = 'cdc76e5c9914fb9281a1c7e284d73e67f1809a48a497200e046d39ccc7112cd0';
  assert.equal(sha256(million), want);
  for (const step of [1, 63, 64, 65, 4096].slice(1)) {
    const s = sha256Stream();
    for (let i = 0; i < million.length; i += step) s.update(million.subarray(i, i + step));
    assert.equal(s.digest(), want);
  }
});
test('N20: 登録で名前・大きさ・SHA-256・登録者・日時が残り、同じ中身は一致、違う中身は不一致になる', async () => {
  const f = await V.fingerprint(new File(['abc'], '結果.txt'));
  let p = V.addEvidence(make(), { kind: 'gate', ref: 'G1-2', title: '関門の条件' }, f, at('04-20'));
  assert.deepEqual(p.evidence, [{ id: 'EV-01', kind: 'gate', ref: 'G1-2', title: '関門の条件', name: '結果.txt', size: 3, sha256: 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad', by: '担当1', at: '2026-04-20 10:00:00' }]);
  assert.equal(V.stateOf(p.evidence[0]), '未照合');
  p = V.checkEvidence(p, 'EV-01', await V.fingerprint(new File(['abd'], '結果.txt')), at('04-21'));
  assert.equal(V.stateOf(p.evidence[0]), '不一致');
  p = V.checkEvidence(p, 'EV-01', await V.fingerprint(new File(['abc'], '別名.txt')), at('04-22'));
  assert.equal(V.stateOf(p.evidence[0]), '一致');
  assert.equal(p.evidence[0].name, '結果.txt');
});

const meeting = { date: '2026-04-21', attendees: 'PM、QA', agenda: '出荷判定', decisions: ['V3で再試験する', '  '], homework: [{ text: '試験環境を直す', owner: '開発1', due: '2026-04-24' }, { text: '' }] };
test('N23: 会議の決定が次の週次報告書に載り、その次の版では前の会議を繰り返さない', () => {
  const p0 = H.saveVersion(make(), run(make()), at('04-20'));
  const p1 = M.saveMeeting(p0, meeting, at('04-21'));
  assert.deepEqual(p1.meetings[0].homework, [{ id: 'MT-01-1', text: '試験環境を直す', owner: '開発1', due: '2026-04-24', done: false }]);
  const p2 = { ...p1, project: { ...p1.project, asOf: '2026-04-27' } };
  const md = buildReport('weekly', p2, run(p2), '2026-04-27 09:00');
  assert.match(md, /\| MT-01 \| 2026-04-21 \| 出荷判定 \| PM、QA \| V3で再試験する \|/);
  assert.match(md, /\| MT-01-1 \| 試験環境を直す \| 開発1 \| 2026-04-24 \| 3日超過 \|/);
  const p3 = H.saveVersion(p2, run(p2), at('04-27'));
  assert.match(buildReport('weekly', p3, run(p3), '2026-04-27 18:00'), /V3で再試験する/);
  const p4 = { ...p3, project: { ...p3.project, asOf: '2026-05-04' } };
  assert.doesNotMatch(buildReport('weekly', p4, run(p4), '2026-05-04 09:00'), /V3で再試験する/);
});
test('N23: 催促文は担当ごとに、番号・件名・期限・何日超過かを含む。期限内と完了は入れない', () => {
  const p = make({
    sourceFindings: [src('S1', 'High', '題1')],
    findingStatus: { 'SC-90|S1': { status: '対応中', assignee: '開発1', due: '2026-04-10' } },
    issues: [issue('open'), { ...issue('closed'), id: 'IS-02' }, { ...issue('open'), id: 'IS-03', due: '2026-04-20' }, { ...issue('open'), id: 'IS-04', owner: '', due: '2026-04-19' }, { ...issue('open'), id: 'IS-05', due: '来週' }],
    risks: [{ id: 'RK-01', title: 'リスク', owner: '開発１', deadline: '2026/3/31', state: '実施中' }, { id: 'RK-02', title: '済', owner: 'A', deadline: '2026-03-01', state: '効果確認済み' }],
  });
  const o = M.overdue(M.saveMeeting(p, { ...meeting, homework: [{ text: '宿題', owner: 'A', due: '2026-04-18' }] }, at('04-20')), run(p), '2026-04-20');
  assert.deepEqual(o.groups.map((g) => [g.owner, g.items.map((x) => [x.id, x.days])]), [
    ['A', [['IS-01', 19], ['MT-01-1', 2]]],
    ['開発1', [['RK-01', 20], ['SC-90|S1', 10]]],
    ['担当未定', [['IS-04', 1]]],
  ]);
  assert.equal(o.unread, 1);
  const text = M.reminder(p, o.groups[0], '2026-04-20');
  for (const s of ['A 様', '案件A', '2件', 'IS-01', '課題', '2026-04-01（19日超過）', 'MT-01-1', '宿題', '2026-04-18（2日超過）']) assert.ok(text.includes(s), s);
  assert.ok(!text.includes('RK-01'));
});

const full = () => {
  let p = make({ issues: [issue('open')] });
  p = M.saveMeeting(V.checkEvidence(V.addEvidence(H.saveVersion(p, run(p), at('04-20')), { kind: 'test', ref: 'T1@C', title: '試験' }, { name: 'a', size: 1, sha256: 'x' }, at('04-20')), 'EV-01', { name: 'a', size: 1, sha256: 'x' }, at('04-20')), meeting, at('04-21'));
  const s = state(p);
  return rec(s, set(s, { issues: [issue('closed')] })).projects[0];
};
test('N14: N15: N20: N23: 足した項目は、書き出して取り込み直しても同じ。判定も変わらない', () => {
  const p = full();
  const q = IO.readText('a.json', JSON.stringify(p), '.json').data ?? IO.readText('a.json', JSON.stringify(p), '.json').projects[0];
  for (const k of ['snapshots', 'history', 'evidence', 'meetings']) assert.deepEqual(q[k], p[k], k);
  const { snapshots, history, evidence, meetings, ...bare } = p;
  assert.deepEqual(run(p), run(bare));
});
for (const [name, dir] of [['OpenAI API版', '../../aidd-assurance-openai/'], ['Google ADK版', '../../aidd-assurance-adk/']])
  test(`N14: N15: N20: N23: 足した項目のある案件を、${name}の判定処理が読んでも止まらず、判定が同じ`, () => {
    const p = full();
    const { snapshots, history, evidence, meetings, ...bare } = p;
    const d = mkdtempSync(join(tmpdir(), 'n-c-'));
    writeFileSync(join(d, 'p.json'), JSON.stringify(p));
    writeFileSync(join(d, 'b.json'), JSON.stringify(bare));
    const code = 'import sys\nfrom assurance import analyze, load_catalog, load_project\nc = load_catalog()\na, b = (analyze(load_project(f), c) for f in sys.argv[1:])\nassert a == b\nprint(a["release"]["recommendation"])';
    const out = execFileSync(process.env.PYTHON || 'python3', ['-c', code, join(d, 'p.json'), join(d, 'b.json')], { cwd: new URL(dir, import.meta.url), encoding: 'utf8', env: { ...process.env, PYTHONUTF8: '1' } });
    assert.equal(out.trim(), run(p).release.recommendation);
  });
