// 国内のAI指針・EU AI Act との対応表。案件の記録と関門から、充足・未確認・対象外を決める。
const has = (v) => v !== undefined && v !== null && String(v).trim() !== '';
const list = (v) => (Array.isArray(v) ? v : []);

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
  policy: [
    'AI利用の承認',
    (p, r) =>
      !r.findings.some((f) => /承認/.test(f.title) && f.ruleId.startsWith('GR-')) &&
      has(p.aiPolicy?.approval?.by || p.aiPolicy?.approvedBy),
  ],
  runs: ['AIの実行記録（範囲外の成立なし）', (p, r) => r.guard.runs.length > 0 && !r.guard.violations],
  baseline: ['必須一覧の確定', (p, r) => r.audit.baseline?.state === 'ok'],
  skills: ['必要な役割の充足（スキルマネジメント）', (p, r) => r.skills.available && r.skills.roles.every((x) => x.state === '充足')],
  risks: ['リスク台帳（担当のあるリスク）', (p) => list(p.risks).length > 0 && list(p.risks).every((x) => has(x.owner))],
  spec: [
    '版と承認者のある要求',
    (p) => list(p.requirements).length > 0 && list(p.requirements).every((x) => has(x.version) && has(x.approvedBy)),
  ],
  review: [
    '作成者以外による審査',
    (p) => list(p.changes).length > 0 && list(p.changes).every((c) => has(c.reviewer) && has(c.author) && c.reviewer !== c.author),
  ],
};
export const STATES = ['充足', '未確認', '対象外'];

/** record は画面で残す確認記録。内容と確認者がそろったときだけ記録とみなす。 */
export function assessStandards(p, r, std) {
  return std.frameworks.map((f) => ({
    ...f,
    items: f.items.map((i) => {
      const note = p.standardsRecords?.[i.id] || {};
      const basis = i.checks.map((k) => {
        if (k === 'record') return { name: '対応表に残した確認記録', ok: has(note.note) && has(note.by) };
        const [name, test] = CHECKS[k];
        return { name, ok: !!test(p, r) };
      });
      const state = has(note.naReason) ? '対象外' : basis.every((b) => b.ok) ? '充足' : '未確認';
      return { ...i, basis, state, note };
    }),
  }));
}
