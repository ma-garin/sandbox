// 要求文の読み方を、人が作った文で測る。1行に1文を書いたファイルを2つ渡す。
// 実行: node test/tools/deny-eval.mjs <拒否を定める文.txt> <拒否を定めない文.txt> [--list]
// 終了コードは、「何も示さない」と「誤った断定」がどちらも0件なら0、1件でもあれば1、引数の誤りは2。
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import * as E from '../../src/engine.js';

const cat = JSON.parse(readFileSync(new URL('../../data/catalog.json', import.meta.url)));
export const KINDS = ['断定', '確認待ち', '候補', '読み取れなかった一覧', '何も示さない'];
/** 1文だけの要求に、許可の試験を1件付けた案件を判定し、画面に出る結果で分ける。 */
export function classify(text) {
  const p = {
    schema: 'aidd-assurance/1', project: { id: 'P', name: '評価', asOf: '2026-04-20', candidateVersion: 'V1' },
    requirements: [{ id: 'R1', text, version: 'v1', approvedBy: '業務責任者', critical: false }],
    requiredTests: [{ testId: 'T1', title: '許可', reqId: 'R1', polarity: 'allow', critical: false }],
    testResults: [{ runId: 'RUN1', testId: 'T1', version: 'V1', status: 'pass' }],
  };
  const r = E.analyze(p, cat); const f = r.findings.find((x) => x.ruleId === 'TA-30' && x.target === 'R1');
  if (f) return f.status === '確定' ? KINDS[0] : f.status === '不明' ? KINDS[1] : KINDS[2];
  return r.audit.unread.rows.some((x) => x.reqId === 'R1' && !x.choice) ? KINDS[3] : KINDS[4];
}
export function evaluate(deny, other) {
  const count = (l) => { const rows = l.map((text) => ({ text, kind: classify(text) })); return { total: rows.length, rows, by: Object.fromEntries(KINDS.map((k) => [k, rows.filter((x) => x.kind === k).length])) }; };
  const d = count(deny); const o = count(other);
  return { deny: d, other: o, silent: d.by[KINDS[4]] + o.by[KINDS[4]], wrong: o.by[KINDS[0]] };
}
const main = () => {
  const args = process.argv.slice(2).filter((x) => !x.startsWith('--')); if (args.length !== 2) { console.error('使い方: node test/tools/deny-eval.mjs <拒否を定める文.txt> <拒否を定めない文.txt> [--list]'); return 2; }
  const [deny, other] = args.map((f) => readFileSync(f, 'utf8').replace(/^\uFEFF/, '').split(/\r?\n/).map((x) => x.trim()).filter(Boolean));
  if (!deny.length || !other.length) { console.error('文が1件もないファイルがある。'); return 2; }
  const r = evaluate(deny, other); const line = (label, x) => console.log(`${label} ${x.total}文: ${KINDS.map((k) => `${k} ${x.by[k]}件`).join('、')}`);
  line('拒否を定める文', r.deny); line('拒否を定めない文', r.other);
  console.log(`何も示さない ${r.silent}件、誤った断定 ${r.wrong}件`);
  if (process.argv.includes('--list')) for (const [label, x] of [['拒否を定める', r.deny], ['拒否を定めない', r.other]]) for (const y of x.rows) console.log(`${label}\t${y.kind}\t${y.text}`);
  else r.other.rows.filter((x) => x.kind === KINDS[0]).forEach((x) => console.log(`誤った断定: ${x.text}`));
  return r.silent || r.wrong ? 1 : 0;
};
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) process.exitCode = main();
