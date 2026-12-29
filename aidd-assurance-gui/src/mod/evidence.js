// 証跡ファイルの記録。ファイル自体は保存せず、名前・大きさ・SHA-256・登録者・日時だけを残す。
import { sha256Stream } from '../lib/sha256.js';
const has = (v) => v !== undefined && v !== null && String(v).trim() !== '';
export const KINDS = { finding: '指摘', test: '必須試験', gate: '関門' };
export const evidenceOf = (p) =>
  Array.isArray(p?.evidence) ? p.evidence.filter((x) => x && typeof x === 'object' && !Array.isArray(x)) : [];
export const evidenceFor = (p, kind, ref) => evidenceOf(p).filter((e) => e.kind === kind && e.ref === ref);
const CHUNK = 4 * 1024 * 1024;
/** ファイルを少しずつ読んで、名前・大きさ・SHA-256 を返す。 */
export async function fingerprint(file) {
  const s = sha256Stream();
  for (let at = 0; at < file.size; at += CHUNK) s.update(new Uint8Array(await file.slice(at, at + CHUNK).arrayBuffer()));
  return { name: file.name, size: file.size, sha256: s.digest() };
}
const nextId = (l) => `EV-${String(Math.max(0, ...l.map((e) => Number(String(e.id).match(/^EV-(\d+)$/)?.[1]) || 0)) + 1).padStart(2, '0')}`;
export function addEvidence(p, { kind, ref, title = '' }, f, { at, by }) {
  const l = evidenceOf(p);
  const row = { id: nextId(l), kind, ref, title, name: f.name, size: f.size, sha256: f.sha256, by, at };
  return { ...p, evidence: [...l, row] };
}
/** 指定し直したファイルを、登録したときの SHA-256 と照合して結果を残す。登録した値は変えない。 */
export function checkEvidence(p, id, f, { at, by }) {
  const check = (e) => ({
    result: has(e.sha256) && e.sha256 === f.sha256 ? '一致' : '不一致',
    name: f.name,
    size: f.size,
    sha256: f.sha256,
    by,
    at,
  });
  return { ...p, evidence: evidenceOf(p).map((e) => (e.id === id ? { ...e, check: check(e) } : e)) };
}
export const removeEvidence = (p, id) => ({ ...p, evidence: evidenceOf(p).filter((e) => e.id !== id) });
// 照合の結果は、残っている値から毎回求め直す。結果の文字だけを書き換えても「一致」にならない
export const stateOf = (e) => (!e.check?.sha256 ? '未照合' : e.check.sha256 === e.sha256 ? '一致' : '不一致');
