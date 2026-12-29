// 国内のAI指針・EU AI Act との対応表。案件の記録と関門から、充足・未確認・対象外を決める。
import { tidy, isAiName, notName } from '../engine.js';

const has = (v) => v !== undefined && v !== null && String(v).trim() !== '';
const list = (v) => (Array.isArray(v) ? v.filter((x) => x && typeof x === 'object') : []);
const real = (v) => has(v) && !notName(v); // 「-」「未定」「済」だけの記入は、空欄と同じに扱う
const person = (p, v) => real(v) && !isAiName(p, v);

/** 判定に使う記録。[記録の名前, 記録があって成り立つか] */
export const CHECKS = {
  decision: ['人の決裁の記録', (p, r) => !!r.release.decided],
  tests: [
    '必須試験の合格（AIテスト監査）',
    (p, r) => r.audit.available && r.audit.summary.needed > 0 && r.audit.summary.valid === r.audit.summary.needed,
  ],
  denial: [
    '禁止操作の遮断試験',
    (p, r) => r.guard.controlTest?.denyPlanned > 0 && r.guard.controlTest.denyBlocked === r.guard.controlTest.denyPlanned,
  ],
  policy: ['AI利用の承認が有効', (p, r) => r.guard.approval?.state === 'ok'],
  runs: ['AIの実行記録（範囲外の成立なし）', (p, r) => r.guard.runs.length > 0 && !r.guard.violations],
  baseline: ['必須一覧の確定', (p, r) => r.audit.baseline?.state === 'ok'],
  skills: ['必要な役割の充足（スキルマネジメント）', (p, r) => r.skills.available && r.skills.roles.every((x) => x.state === '充足')],
  risks: ['リスク台帳（担当のあるリスク）', (p) => list(p.risks).length > 0 && list(p.risks).every((x) => person(p, x.owner))],
  spec: [
    '版と承認者のある要求',
    (p) => list(p.requirements).length > 0 && list(p.requirements).every((x) => real(x.version) && person(p, x.approvedBy)),
  ],
  review: [
    '作成者以外による審査',
    (p) =>
      list(p.changes).length > 0 &&
      list(p.changes).every((c) => person(p, c.reviewer) && real(c.author) && fold(c.reviewer) !== fold(c.author)),
  ],
};
export const STATES = ['充足', '未確認', '対象外'];

const fold = (v) => String(v).normalize('NFKC').trim().toLowerCase();
/** 画面で残す確認記録に足りないもの。内容・人の名前の確認者・今の対象版がそろったときだけ記録とみなす。 */
export function noteLacks(p, note) {
  const version = p.project?.candidateVersion;
  return [
    real(note.note) ? '' : '内容',
    person(p, note.by) ? '' : has(note.by) && isAiName(p, note.by) ? '確認者（AIの名前は使えない）' : '確認者',
    real(note.note) && !has(note.version) ? '確認した対象版' : '',
    has(note.version) && note.version !== version ? `今の対象版での確認（記録は ${note.version}）` : '',
  ].filter(Boolean);
}
export function assessStandards(raw, r, std) {
  const p = tidy(raw);
  return std.frameworks.map((f) => ({
    ...f,
    items: f.items.map((i) => {
      const note = p.standardsRecords?.[i.id] || {};
      const basis = i.checks.map((k) => {
        if (k === 'record') {
          const lacks = noteLacks(p, note);
          return { name: '対応表に残した確認記録', ok: !lacks.length, lacks: has(note.note) || has(note.by) ? lacks : [] };
        }
        const [name, test] = CHECKS[k];
        return { name, ok: !!test(p, r) };
      });
      const state = real(note.naReason) ? '対象外' : basis.every((b) => b.ok) ? '充足' : '未確認';
      return { ...i, basis, state, note };
    }),
  }));
}
