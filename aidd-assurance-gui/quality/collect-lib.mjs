// 自己照合（collect.mjs）の処理のうち、試験で確かめる部分。ファイルの読み書きと時刻の取得はしない。
const has = (v) => v !== undefined && v !== null && String(v).trim() !== '';
const MAJOR = (d) => !['Medium', 'Low'].includes(d.severity);

/** 1つの試験IDに複数の確認があるとき、最も悪い結果を採る。不明・未実行も合格にしない */
export const worst = (l) => (l.length ? ['fail', 'error', 'skipped'].find((s) => l.includes(s)) || l.find((s) => s !== 'pass') || 'pass' : 'unknown');

// Node.js の JUnit 出力は引用符を二重に置き換えるので、試験名の引用符は読み取った後も &quot; のまま残る
const plain = (name) => name.replaceAll('&quot;', '"');
/**
 * 不具合を、対応する再現試験の実行結果と結び付ける。
 * map は defect-tests.json の defects。cases は実行した全試験の { name, status }。
 * 試験名が実行結果に1件もなければ結果を作らない。判定は「合格を確かめられない」のままになる。
 */
export function linkDefects(defects, map, cases, row) {
  const byName = new Map();
  for (const c of cases) byName.set(plain(c.name), [...(byName.get(plain(c.name)) || []), c.status]);
  const results = [];
  const linked = defects.map((d) => {
    const tests = map[d.id]?.tests || [];
    if (!tests.length || has(d.testId)) return d;
    const testId = `RT-${d.id}`;
    const found = tests.map((t) => byName.get(plain(t.name)) || []);
    if (found.every((l) => l.length)) results.push({ ...row, testId, status: worst(found.flat()), checks: found.flat().length });
    return { ...d, testId };
  });
  return { defects: linked, results };
}
/** 閉じた重大な不具合のうち、対応する再現試験の記録がないもの */
export const unmapped = (defects, map) => defects.filter((d) => d.status === 'closed' && MAJOR(d) && !has(d.testId) && !map[d.id]?.tests?.length).map((d) => d.id);

const fresh = (x, version) => has(x?.version) && x.version === version;
/**
 * 依存部品の検査と秘密情報の走査がどちらも対象版で合格したときだけ「成立」を申告する。
 * ファイルがない・版が違う・読めない項目があるときは申告を作らず、判定を「未確認」のままにする。
 */
export function supplyGate(supply, secrets, version) {
  if (!fresh(supply, version) || !fresh(secrets, version)) return {};
  const parts = ['pinned', 'vulnerabilities', 'licenses', 'sbom'].map((k) => supply.checks?.[k]?.state);
  const states = [...parts, secrets.state];
  if (states.some((s) => s === 'fail')) return { 'G2-6': { state: 'ng', note: '依存部品か秘密情報の検査で不合格（quality/supply.json、quality/secrets.json）', version } };
  if (states.some((s) => s !== 'pass')) return {};
  return { 'G2-6': { state: 'ok', note: `quality/supply.json（${supply.at}）と quality/secrets.json（${secrets.at}、${secrets.files}ファイル）`, version } };
}
/** 対象版で走査した記録があるときだけ、指摘の一覧（0件なら空の一覧）を渡す */
export const scanned = (secrets, version) => (fresh(secrets, version) && Array.isArray(secrets.findings) ? { sourceFindings: secrets.findings } : {});
/** 切戻しの実証。対象版で実行した記録があるときだけ、合否を入れる。前の版と中身が同じなら、切り戻したことにならないので入れない */
export const rollbackRecord = (r, version) => (fresh(r, version) && has(r.previous?.version) && r.previous.version !== version && typeof r.passed === 'boolean' ? { rollbackTested: r.passed, rollbackVersion: r.version } : {});

/** tools/supply.py の終了コードと出力を、検査の種類ごとの状態に分ける。最後まで動かなかった検査は合格にしない */
export function supplyChecks(code, stdout, stderr, parts) {
  const lines = stdout.trim().split('\n').filter(has);
  const errors = stderr.trim().split('\n').filter(has);
  const finished = parts > 0 && (code === 0 || lines.length > 0) && !errors.length;
  const last = (errors.at(-1) || lines.at(-1) || '出力なし').slice(0, 200);
  const undone = { state: 'unknown', note: `最後まで確かめられない: ${last}` };
  const of = (word) => {
    const hits = lines.filter((x) => x.startsWith(word));
    if (hits.length) return { state: 'fail', note: hits.join('、').slice(0, 400) };
    return finished ? { state: 'pass', note: `${parts}件に該当なし` } : undone;
  };
  const pinned = stderr.includes('固定していない') ? { state: 'fail', note: last } : finished ? { state: 'pass', note: '全部品に版とハッシュがある' } : undone;
  const result = { pinned, vulnerabilities: of('脆弱性'), licenses: of('ライセンス'), sbom: finished ? { state: 'pass', note: `${parts}件を記載` } : undone };
  // 終了コードが失敗なのに理由を読み取れないときは、合格を残さない
  if (code !== 0 && !Object.values(result).some((c) => c.state === 'fail')) return Object.fromEntries(Object.keys(result).map((k) => [k, { state: 'unknown', note: `終了コード ${code}: ${last}` }]));
  return result;
}
