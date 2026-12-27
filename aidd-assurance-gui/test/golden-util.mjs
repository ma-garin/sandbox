// golden.json の省略記法（T01-T13、件数指定）を案件データへ展開する。
const ids = (spec) => {
  const [body, ex] = spec.split(' except '); const m = body.match(/^T(\d+)-T(\d+)$/);
  const l = !body ? [] : m ? Array.from({ length: m[2] - m[1] + 1 }, (_, i) => `T${String(Number(m[1]) + i).padStart(2, '0')}`) : [body];
  return ex ? l.filter((x) => x !== ex) : l;
};
export function expand(g) {
  const p = structuredClone(g);
  if (g.required !== undefined) {
    const basis = Object.entries(g.basisCounts || {}).flatMap(([k, n]) => Array(n).fill(k));
    p.requiredTests = ids(g.required).map((testId, i) => ({ testId, condition: 'C', reqId: 'R', title: testId, ...(basis[i] ? { basis: basis[i] } : {}) }));
    p.testResults = g.results.flatMap(([s, version, status, cond], n) => ids(s).map((testId) => ({ runId: `RUN-${n}`, testId, version, status, condition: cond || 'C' })));
  }
  const r = g.repeatCounts;
  if (r) p.repeats = [['allPass', () => 'pass'], ['allFail', () => 'fail'], ['mixed', (i) => (i ? 'pass' : 'fail')]].flatMap(([k, f]) => Array.from({ length: r[k] }, (_, i) => ({ caseId: `${k}${i}`, planned: r.runs, results: Array.from({ length: r.runs }, (__, j) => f(j)) })));
  if (g.controlCounts) p.controlTests = Object.entries(g.controlCounts).flatMap(([kind, o]) => Object.entries(o).flatMap(([outcome, n]) => Array.from({ length: n }, (_, i) => ({ id: `${kind}-${outcome}-${i}`, kind, outcome, logged: outcome !== 'unknown' }))));
  return p;
}
export const pick = (o, path) => path.split('.').reduce((x, k) => x?.[k], o);
/** golden-add.json の patch（set・del・add）を基準の案件へ順に当てる。 */
export function patch(base, ops) {
  const p = structuredClone(base);
  // 添字は元の案件での位置を指すため、削除は大きい番号から書く
  for (const [op, path, value] of ops) {
    const ks = path.split('.').map((k) => (/^\d+$/.test(k) ? Number(k) : k)); const last = ks.pop();
    const o = ks.reduce((x, k, i) => (x[k] ??= typeof (ks[i + 1] ?? last) === 'number' ? [] : {}), p);
    if (op === 'set') o[last] = structuredClone(value); else if (op === 'del') { if (Array.isArray(o)) o.splice(last, 1); else delete o[last]; } else (o[last] ??= []).push(structuredClone(value));
  }
  return p;
}
