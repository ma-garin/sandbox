// AIの分析との受渡し。渡すファイルと返ってきた結果を、それぞれ1つにまとめる
import { sha256, canonical } from '../lib/hash.js';

// 入力データのハッシュに入れない項目。AIの所見と人の採否は取り込むたびに変わり、下の段は判定にもAIにも渡さない記録。
// common/handoff.py の NOT_INPUT と同じ
const NOT_INPUT = [
  ...['aiFindings', 'aiBrief', 'aiReports', 'findingStatus'],
  ...['history', 'snapshots', 'evidence', 'meetings', 'reportSettings', 'standardsRecords', 'coverageWaivers'],
];
const filled = (v) => v !== undefined && v !== null && String(v).trim() !== '';
const safe = (v, empty) =>
  String(v ?? '')
    .replace(/[^\p{L}\p{N}_-]+/gu, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 80) || empty;
const map = (v) => (v && typeof v === 'object' && !Array.isArray(v) ? v : {});
const words = (v) => (Array.isArray(v) ? v.filter((x) => typeof x === 'string') : []);

export const inputHash = (project) =>
  `sha256:${sha256(canonical(Object.fromEntries(Object.entries(project).filter(([k]) => !NOT_INPUT.includes(k)))))}`;

export function handoff(project) {
  const { aiReports, ...rest } = project;
  return {
    name: `${safe(project.project.id, 'project')}_${safe(project.project.candidateVersion, 'no-version')}_case.json`,
    text: `${JSON.stringify({ schema: 'aidd-handoff/1', inputHash: inputHash(project), project: rest }, null, 1)}\n`,
  };
}

const LABEL = { done: '完了', partial: '一部失敗', aborted: '中断', 'no-ai': 'AIなし', failed: '失敗' };
export const statusLabel = (s) => LABEL[s] || s || '不明';

const modelOf = (j) => String(map(j.models).requested || j.model || '');
// 所見がいまの案件の内容と合っているか。合わない点と、確かめられない点を文で返す
export function versionWarnings(j, project) {
  const target = map(j.target);
  const models = map(j.models);
  const version = project.project.candidateVersion;
  const out = [];
  if (!filled(target.candidateVersion)) out.push('所見に対象版の記録がない。いまの版の所見か確かめられない。');
  else if (String(target.candidateVersion) !== String(version ?? ''))
    out.push(`所見の対象版は ${target.candidateVersion}、いまの案件の候補版は ${filled(version) ? version : '未入力'}。版が違う。`);
  if (filled(target.inputHash) && target.inputHash !== inputHash(project))
    out.push('分析の後に案件データが変わっている。所見がいまの内容と合わないことがある。');
  const actual = words(models.actual);
  const other = actual.filter((m) => filled(models.requested) && !m.startsWith(String(models.requested)));
  if (other.length) out.push(`指定したモデル ${models.requested} と違うモデル（${other.join('、')}）が応答した。`);
  // 前の取込みとは、同じ作成元どうしで比べる。AIが応答しなかった回は飛ばし、その前に応答した回と比べる
  const last = map(map(project.aiReports)[String(j.generatedBy || 'ai')]);
  const before = last.answered ? map(last.answered) : last;
  const asked = [before.model, modelOf(j)].map((m) => String(m ?? ''));
  const replied = [words(before.models), actual].map((l) => [...new Set(l)].sort().join('、'));
  const changed = (l) => l.every(filled) && l[0] !== l[1];
  if (changed(asked) || changed(replied))
    out.push(
      `前に取り込んだ所見とは、${[
        changed(asked) ? `指定したモデル（前 ${asked[0]}、今回 ${asked[1]}）` : '',
        changed(replied) ? `応答したモデル（前 ${replied[0]}、今回 ${replied[1]}）` : '',
      ]
        .filter(Boolean)
        .join('と')}が違う。所見の差が、案件の変化によるとは限らない。`,
    );
  const [now, old] = [map(j.prompt).hash, before.promptHash];
  if (filled(now) && filled(old) && now !== old)
    out.push('前に取り込んだ所見とは、AIへの指示文の版が違う。所見の差が、案件の変化によるとは限らない。');
  return out;
}

// 案件に残す記録。作成元ごとに直近の1件だけを持つ
export function record(j, project) {
  const models = map(j.models);
  const last = map(map(project.aiReports)[String(j.generatedBy || 'ai')]);
  // 応答がなかった回の記録で上書きしても、次に比べる相手が分かるように、最後に応答した回を残す
  const answered = words(models.actual).length ? null : (last.answered ?? (words(last.models).length ? last : null));
  return {
    generatedAt: String(j.generatedAt || ''),
    status: String(j.state || j.status || ''),
    reason: String(j.reason || ''),
    candidateVersion: String(map(j.target).candidateVersion ?? ''),
    inputHash: String(map(j.target).inputHash || ''),
    promptHash: String(map(j.prompt).hash || ''),
    model: modelOf(j),
    models: words(models.actual),
    ...(answered ? { answered: { model: answered.model, models: answered.models, promptHash: answered.promptHash } } : {}),
    warnings: versionWarnings(j, project),
    unread: words(map(j.unread).requirements),
    usage: j.usage && typeof j.usage === 'object' ? j.usage : null,
    report: typeof j.report === 'string' ? j.report : '',
  };
}
export const withRecord = (project, j) => ({ ...map(project.aiReports), [String(j.generatedBy || 'ai')]: record(j, project) });
