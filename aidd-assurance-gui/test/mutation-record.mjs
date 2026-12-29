// 欠陥注入の記録（quality/mutation.json）の照合と、分割して実行した結果の結合。
import { createHash } from 'node:crypto';

/** 改行が CRLF で取り出されても同じ値になるようにそろえる */
export const engineSha256 = (source) => createHash('sha256').update(source.replace(/\r\n/g, '\n')).digest('hex');

/** 記録が今の engine.js のものでなければ理由を返す。合っていれば空文字 */
export function staleReason(record, source) {
  if (!record?.engineSha256) return 'quality/mutation.json に engine.js のハッシュがない。node test/mutation.mjs で記録を作り直す';
  if (record.engineSha256 !== engineSha256(source)) return 'engine.js が記録の後に変わっている。node test/mutation.mjs で記録を作り直す';
  return '';
}

const COUNTS = ['planned', 'buildFail', 'equivalent', 'detected', 'survived', 'undetermined'];

/** 分割ごとの結果を1つの記録にする。欠けや重なりがあれば失敗する */
export function merge(parts, ids, source) {
  const sha = engineSha256(source);
  if (parts.some((p) => p.engineSha256 !== sha)) throw new Error('別の engine.js で実行した結果が混ざっている');
  const ran = parts.flatMap((p) => p.ids).sort();
  if (ran.join() !== [...ids].sort().join()) throw new Error(`分割の結果に欠けか重なりがある（${ran.length}件 / 計画${ids.length}件）`);
  const counts = Object.fromEntries(COUNTS.map((k) => [k, parts.reduce((s, p) => s + p[k], 0)]));
  const criticalSurvived = parts.flatMap((p) => p.criticalSurvived).sort();
  const survivors = parts.flatMap((p) => p.survivors).sort((a, b) => a.id.localeCompare(b.id));
  return { ...counts, threshold: parts[0].threshold, criticalSurvived, survivors, engineSha256: sha };
}

/** 結合した結果と、コミットされた記録を照らす。失敗の理由の一覧を返す */
export function judge(result, record) {
  const problems = [];
  const valid = result.planned - result.buildFail - result.equivalent;
  if (result.buildFail) problems.push(`欠陥を入れられないものが ${result.buildFail}件ある`);
  if (result.criticalSurvived.length) problems.push(`重要な欠陥を検出できない: ${result.criticalSurvived.join(', ')}`);
  if (!(valid > 0 && (result.detected / valid) * 100 >= result.threshold)) problems.push('検出率がしきい値に届かない');
  for (const k of [...COUNTS, 'engineSha256']) if (record[k] !== result[k]) problems.push(`記録の ${k} が実行結果と違う（記録 ${record[k]}、実行 ${result[k]}）`);
  return problems;
}
