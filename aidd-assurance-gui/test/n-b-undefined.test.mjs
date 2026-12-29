// 案件データの項目を1つずつ欠けさせ、全画面（元の18画面と、後から足した画面）と4種の報告書に undefined・null・NaN・[object Object] が出ないことを総当たりで確かめる。
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { build } from '../build.mjs';

const { chromium } = createRequire(import.meta.url)('playwright');
const { base } = JSON.parse(readFileSync(new URL('../data/golden-add.json', import.meta.url)));
let browser; after(() => browser?.close());
// どの標本にもない項目も欠けさせるため、すべての欄に値がある案件を足す
const NAME = { by: '佐藤', at: '2026-04-01' };
const full = {
  ...base, project: { ...base.project, id: 'FULL', hasAi: true }, defects: [...base.defects, { id: 'BX', title: '不具合', severity: 'High', status: 'open', reqId: 'R1', changeId: 'C1', escaped: true }],
  repeats: [{ caseId: 'K1', planned: 2, critical: true, results: ['pass', 'fail'] }], samples: [{ id: 'S1', title: '標本', trials: 100, failures: 1, allowRate: 5 }], exemptions: [{ testId: 'T1', reason: '理由', approvedBy: 'QA責任者', version: 'V2', due: '2026-05-01' }],
  risks: [{ id: 'K1', title: 'リスク', probability: 10, mitigation: 5, avoidable: 20, intolerable: true, owner: '佐藤', trigger: '兆候', deadline: '2026-04-22', state: '未着手', measure: '対策' }, { id: 'K2', title: '発生', state: '発生済み', intolerable: false, owner: '佐藤', trigger: '兆候' }],
  issues: [{ id: 'I1', title: '課題', owner: '佐藤', due: '2026-04-01', status: 'open', kind: '決める' }], aiBrief: { headline: '要約', generatedBy: 'AI', model: 'm', generatedAt: '2026-04-01', decisions: [{ title: '件名', decider: '佐藤', recommend: '案' }], unknowns: ['不明点'] },
  sourceFindings: [{ feature: 'ソース走査', ruleId: 'SC-01', severity: 'High', title: '所見', target: 'a.js', evidence: '根拠', action: '是正', owner: '担当', section: '4.1', status: '確定' }], aiFindings: [{ feature: 'AI', ruleId: 'AI-01', severity: 'High', title: '所見', target: 'x', evidence: '根拠', action: '是正', owner: '担当', section: '4.1', refs: ['a'] }],
  findingStatus: { 'AI-01|x': { status: '採用', assignee: '佐藤', due: '2026-05-01', note: '理由', by: '佐藤' }, 'RQ-01|R1': { status: '却下', note: '理由', by: '佐藤' } }, decisionLog: [{ id: 'PM-1', choice: '保留', by: '佐藤', at: '2026-04-01', version: 'V2' }],
  thresholds: { waitTimes: { value: 2, ...NAME, reason: '実績' }, riskDays: { value: 3, ...NAME } }, declarations: { designs: { none: true, ...NAME, version: 'V2' }, vendors: { none: true, ...NAME, version: 'V2' } }, denyChoices: [{ reqId: 'R1', text: 'x', choice: 'none', ...NAME }],
  requirements: [...base.requirements, { id: 'RX', text: '受付を停止する。', version: 'v1', approvedBy: '業務責任者', critical: false }],
  aiQuality: { model: 'm', modelVersion: '1', promptVersion: 'p', datasetVersion: 'd', evaluations: [{ id: 'E1', model: 'm', modelVersion: '1', promptVersion: 'p', datasetVersion: 'd', evaluator: '佐藤', evaluatedAt: '2026-04-01', metrics: [{ kind: 'accuracy', name: '正確さ', value: 95, limit: 90 }, { kind: 'other', name: '速さ', value: 1, limit: 2, direction: 'max' }] }] },
  snapshots: [{ no: 1, at: '2026-04-01T09:00:00', asOf: '2026-04-01', version: 'V1', by: '佐藤', rec: '出荷保留の勧告', tests: '1/2件', gates: { G0: '保留' }, counts: [1, 0, 0, 0], diff: { base: 1, added: 1, gone: 0, kept: 2 }, found: [['RQ-01|R1', 1, '題'], ['ZZ|x', 0, '消えた題']] }],
  history: { cut: { count: 100, first: '2026-03-01T00:00:00', last: '2026-03-02T00:00:00', h: 'aaaa' }, log: [{ at: '2026-04-01T09:00:00', by: '佐藤', via: '取消し', op: '変更', path: ['issues', 'I1', 'status'], from: 'open', to: 'closed', h: 'bbbb', src: 'cccc' }] },
  evidence: [{ id: 'EV-01', kind: 'test', ref: 'T1', title: '試験', name: 'log.txt', size: 3, sha256: 'ab', by: '佐藤', at: '2026-04-01', check: { result: '不一致', name: 'log2.txt', size: 4, sha256: 'cd', by: '佐藤', at: '2026-04-02' } }],
  meetings: [{ id: 'MT-01', date: '2026-04-10', attendees: '佐藤、鈴木', agenda: '出荷判定', decisions: ['保留にする'], homework: [{ id: 'MT-01-1', text: '再試験', owner: '佐藤', due: '2026-04-01', done: false }], by: '佐藤', at: '2026-04-10' }],
  coverageWaivers: [{ reqId: 'R1', char: 'safety', reason: '対象外', by: '佐藤', at: '2026-04-01' }], standardsRecords: { 'jp-3': { note: '確認', by: '佐藤', at: '2026-04-01', naReason: '' }, 'jp-10': { naReason: '該当しない', by: '佐藤', at: '2026-04-01' } },
  reportSettings: { company: '架空社', recipient: '宛先', author: '作成者', cover: true, lang: 'ja', chapters: { weekly: [{ id: 'x', on: true }] } },
  metrics: { slo: { ops: 1000, target: 99, failed: 20, unknown: 1, longOps: 100, longFailed: 5, shortOps: 10, shortFailed: 2, alertRate: 2 }, breakeven: { unitBefore: 100, unitAfter: 80, fixed: 1000, volume: 100, reviewPerMonth: 5, months: 6 }, expansion: { primaryMet: true, qualityWithin: false, capacityOk: true, matured: 5, maturedPlan: 10, unitTarget: 100, items: 5, spent: 900 }, dora: { weeks: 4, deploys: 10, failed: 1, unplanned: 1, unrecovered: 0, leadHours: [1, 2], recoveryHours: [3] },
    progress: { originalPlanned: 10, originalAccepted: 5, postponed: 1, added: 2, addedAccepted: 1 }, queueOpening: 2, queue: [{ label: '月', newReq: 5, rereq: 1, judged: 2, cancelled: 0 }], leadTimes: [1, 2], escaped: { matured: 10, defects: 1, notMatured: 2 }, aiCost: { confirmed: 1, unbilled: 2, forecast: 3, limit: 4, unit: '円' }, cost: { before: { accepted: 10, prepH: 1, reviewH: 1, retestH: 1, fixH: 1, rate: 100, ai: 0, other: 0 }, after: { accepted: 10, prepH: 1, reviewH: 3, retestH: 1, fixH: 3, rate: 100, ai: 500, other: 1 } } },
};
const open = async () => {
  browser ||= await chromium.launch(); const page = await browser.newPage();
  const tail = '\nreturn {  };\n})();'; const html = build(); const at = html.lastIndexOf(tail); assert.ok(at > 0);
  await page.route('**/*', (r) => r.fulfill({ contentType: 'text/html; charset=utf-8', body: `${html.slice(0, at)}
window.__run = (p) => { try { IO.checkProject(p); } catch { return null; } state = { v: SCHEMA, projects: [p], current: p.project.id, cases: [] }; analyzeNow(); const out = {}; for (const [, l] of NAV) for (const [v] of l) { ui.view = v; out[v] = V[v]().s; } for (const k of Object.keys(R.REPORTS)) out['報告書 ' + k] = R.buildReport(k, p, res, '2026-04-20'); return out; };
window.__views = () => Object.keys(V).length + Object.keys(R.REPORTS).length;
window.__samples = () => makeSamples(CAT).filter((p) => p.project.id !== 'PJ-LIB2');
${html.slice(at)}` })); await page.goto('http://local.test/'); await page.waitForSelector('main h1');
  return page;
};
const sweep = (page, rich) => page.evaluate(([extra, limit]) => {
  const BAD = /undefined|\bnull\b|NaN|\[object Object\]/; const bad = new Map(); let runs = 0; let refused = 0; let views = 0;
  const t0 = performance.now(); const seen = new Set(); const paths = (o, p) => (o && typeof o === 'object' ? Object.keys(o).flatMap((k) => [[...p, k], ...(Array.isArray(o) && Number(k) > 0 ? [] : paths(o[k], [...p, k]))]) : []);
  if (limit) runs = 0; for (const src of [...window.__samples(), extra]) for (const path of [[], ...paths(src, [])]) for (const how of ['欠落', 'null']) {
    // 同じ一覧の同じ項目は、案件ごとに先頭の行で試す。番号で引く表（設問・関門・備え）は、形が同じなので先頭の3つで試す。null は、すべての欄に値がある案件で試す
    if (path.some((k) => /^\d+$/.test(k) && Number(k) > 0) || (how === 'null' && src !== extra)) continue;
    const table = { diagnosis: src.diagnosis?.answers, gates: src.gates, harness: src.harness }[path[0]]; const id = path[0] === 'diagnosis' ? path[2] : path[1]; if (table && id && Object.keys(table).indexOf(id) > 2) continue;
    const key = `${src.project.id} ${path.join('.')} ${how}`; if (seen.has(key)) continue; seen.add(key);
    if (limit && runs > limit) return { ms: performance.now() - t0, runs, bad: [...bad.keys()] }; const p = structuredClone(src); if (path.length) { const o = path.slice(0, -1).reduce((x, k) => x[k], p); const k = path.at(-1); if (how === 'null') o[k] = null; else if (Array.isArray(o)) o.splice(Number(k), 1); else delete o[k]; }
    let out; try { out = window.__run(p); } catch (e) { bad.set(`${path.map((k) => (/^\d+$/.test(k) ? '*' : k)).join('.')} ${how} 停止`, String(e.stack).slice(0, 300)); continue; }
    if (!out) { refused += 1; if (!/^project$|^project\.name$/.test(path.join('.')) && !(how === 'null' && /^\d+$/.test(path.at(-1)))) bad.set(`${path.join('.')} ${how} 受け付けない`, ''); continue; }
    runs += 1; views = Object.keys(out).length;
    for (const [v, s] of Object.entries(out)) { const m = s.match(BAD); if (m) { const g = `${path.map((k) => (/^\d+$/.test(k) ? '*' : k)).join('.')} ${how} ${v}`; if (!bad.has(g)) bad.set(g, s.slice(Math.max(0, m.index - 70), m.index + 30)); } }
  }
  return { bad: [...bad].map(([k, v]) => `${k}: ${v}`), runs, refused, views, ms: Math.round(performance.now() - t0) };
}, [rich, Number(process.env.N12_LIMIT || 0)]);

test('N12: 項目を1つずつ欠けさせても、全画面と4種の報告書に undefined・null・NaN・[object Object] が出ない', async () => {
  const page = await open(); const r = await sweep(page, full); const all = await page.evaluate(() => window.__views()); await page.close();
  assert.equal(r.views, all); assert.ok(all >= 22, `画面と報告書 ${all}`);   if (process.env.N12_LIST) console.log(r.ms, r.runs, r.refused, r.bad.length, '\n', r.bad.join('\n'));
  assert.deepEqual(r.bad, []); assert.ok(r.runs > 1200, `試した案件 ${r.runs}件`);
});
