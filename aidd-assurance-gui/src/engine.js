// 判定エンジン。計算・照合・ゲート判定だけを行う純粋関数の集まり（通信・日時取得・保存をしない）。
// 欠測は「不明」として返し、合格に数えない。

export const SEV = ['Critical', 'High', 'Medium', 'Low'];
const ROLE = {
  sponsor: '事業責任者・スポンサー', po: '発注者の業務責任者・プロダクトオーナー', pm: '元請PM', pmo: 'PMO',
  gov: 'AI利用承認者・統制部門', legal: '法務・知財・調達', ba: '業務分析・要求管理担当', arch: 'アーキテクト・技術責任者',
  infra: 'AI基盤・開発環境担当', dev: '開発担当', qa: 'QA責任者・第三者検証担当', sec: 'セキュリティ・個人情報保護担当',
  ops: '運用・信頼性担当', vendor: '協力会社責任者',
};

// ---- 小道具 ----
export const round = (x, d = 1) => { const k = 10 ** d; return Math.floor(x * k + 0.5 + 1e-9) / k; };
export const pct = (a, b, d = 1) => (b > 0 ? round((a / b) * 100, d) : null);
export const sum = (a) => a.reduce((s, x) => s + (Number(x) || 0), 0);
export const median = (a) => {
  if (!a.length) return null;
  const s = [...a].sort((x, y) => x - y); const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};
export const p90 = (a) => (a.length ? [...a].sort((x, y) => x - y)[Math.ceil(a.length * 0.9 - 1e-9) - 1] : null);
export const addDays = (iso, n) => {
  const d = new Date(`${iso}T00:00:00Z`);
  if (Number.isNaN(d.getTime())) return '';
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};
const daysBetween = (a, b) => Math.round((new Date(`${b}T00:00:00Z`) - new Date(`${a}T00:00:00Z`)) / 86400000);
const arr = (x) => (Array.isArray(x) ? x : []);
const has = (v) => v !== undefined && v !== null && v !== '';
const num = (v) => (has(v) && Number.isFinite(Number(v)) ? Number(v) : null);
const nums = (l) => arr(l).map(num).filter((x) => x !== null);
const uniq = (a) => [...new Set(a)];
const list = (a, n = 8) => (a.length > n ? `${a.slice(0, n).join('、')} ほか${a.length - n}件` : a.join('、'));
const cmp = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

const finding = (feature, ruleId, severity, title, target, evidence, action, owner, section, extra = {}) =>
  ({ feature, ruleId, severity, title, target: String(target ?? ''), evidence, action, owner, section, status: '確定', ...extra });
export const findingKey = (f) => `${f.ruleId}|${f.target}`;
export const sortFindings = (a) => [...a].sort((x, y) => SEV.indexOf(x.severity) - SEV.indexOf(y.severity)
  || cmp(x.ruleId, y.ruleId) || cmp(x.target, y.target));
export const countSeverity = (a) => Object.fromEntries(SEV.map((s) => [s, a.filter((f) => f.severity === s).length]));

// ---- 標本・率の計算 ----
export function wilson(success, n, z = 1.96) {
  if (!(n > 0)) return null;
  const p = success / n; const d = 1 + (z * z) / n;
  const c = p + (z * z) / (2 * n); const h = z * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n));
  return { low: round(((c - h) / d) * 100, 2), high: round(((c + h) / d) * 100, 2) };
}
export const zeroFailureRuns = (maxFailRate, confidence = 0.95) => Math.ceil(Math.log(1 - confidence) / Math.log(1 - maxFailRate) - 1e-9);
export function boundRate(pass, fail, unknown) {
  const n = pass + fail + unknown;
  return { low: pct(pass, n), high: pct(pass + unknown, n), excludingUnknown: pct(pass, pass + fail) };
}
// 投入上限: 週の処理可能数から、滞留を期限内に解消する分を引く
export function intakeLimit(capacityHours, hoursPerItem, backlog, weeks) {
  if (!(hoursPerItem > 0) || !(weeks > 0)) return null;
  const capacity = Math.floor(capacityHours / hoursPerItem + 1e-9);
  return { capacity, limit: Math.max(0, Math.floor(capacity - backlog / weeks + 1e-9)) };
}
// 反復作業に追加で使える額（確定・予約・終了用の確保を引く）
export const remainingBudget = (limit, spent, reservations, endReserve) => limit - spent - sum(reservations) - endReserve;

// ---- テスト監査 ----
const VALID_STATUS = ['pass', 'fail', 'error', 'skipped', 'neutral', 'notrun'];
const keyOf = (testId, condition) => `${testId}${has(condition) ? `@${condition}` : ''}`;
export const ROW_CLASSES = ['有効な必須試験', '重複実行', '旧版での実行', '条件不一致', '任意試験', '結果不安定', '不合格', '実行エラー', 'スキップ・中立・未実行', '結果不明'];
export const TEST_STATES = ['合格確定', '不合格', '結果不安定', '実行不能', '有効記録なし'];

export function auditTests(p) {
  const F = []; const A = (...x) => F.push(finding('テスト監査', ...x));
  const version = p.project?.candidateVersion || '';
  const reqRaw = arr(p.requiredTests); const rows = arr(p.testResults);
  const required = []; const seen = new Set(); const dupReq = [];
  for (const t of reqRaw) {
    const k = keyOf(t.testId, t.condition);
    if (seen.has(k)) dupReq.push(k); else { seen.add(k); required.push({ ...t, key: k }); }
  }
  if (dupReq.length) A('TA-17', 'Medium', '必須一覧に同じ試験と条件の組が重複', 'required', `重複: ${list(dupReq)}`, '必須一覧の版を確認し、重複を除いて再確定する。', ROLE.qa, '4.19');
  const ids = new Set(required.map((t) => t.testId));
  const exempt = new Map(); const badExempt = [];
  for (const e of arr(p.exemptions)) {
    const k = keyOf(e.testId, e.condition);
    if (!seen.has(k)) continue;
    if (has(e.approvedBy) && has(e.reason)) exempt.set(k, e); else badExempt.push(k);
  }
  if (badExempt.length) A('TA-19', 'High', '承認または理由のない対象外', badExempt[0], `対象外の申請: ${list(badExempt)}。承認者か理由が空欄`, '対象外の判断を認めず、必須試験として再確認する。', ROLE.qa, '4.19');

  const passSeen = new Set(); const byKey = new Map(required.map((t) => [t.key, []]));
  const other = new Map(required.map((t) => [t.key, { old: 0, cond: 0 }]));
  const classified = rows.map((r) => {
    const k = keyOf(r.testId, r.condition); const status = VALID_STATUS.includes(r.status) ? r.status : 'unknown';
    let cls;
    if (!ids.has(r.testId)) cls = '任意試験';
    else if (!has(version) || r.version !== version) {
      cls = '旧版での実行';
      if (other.has(k)) other.get(k).old += 1;
    } else if (!byKey.has(k)) {
      cls = '条件不一致';
      for (const t of required) if (t.testId === r.testId) other.get(t.key).cond += 1;
    } else {
      byKey.get(k).push({ ...r, status });
      if (status === 'pass') { cls = passSeen.has(k) ? '重複実行' : '有効な必須試験'; passSeen.add(k); }
      else if (status === 'fail') cls = '不合格';
      else if (status === 'error') cls = '実行エラー';
      else if (status === 'unknown') cls = '結果不明';
      else cls = 'スキップ・中立・未実行';
    }
    return { ...r, status, class: cls };
  });

  const items = required.map((t) => {
    if (exempt.has(t.key)) return { ...t, state: '対象外（承認済み）', reason: `${exempt.get(t.key).reason}（承認: ${exempt.get(t.key).approvedBy}）`, rows: 0 };
    const rs = byKey.get(t.key); const n = (s) => rs.filter((r) => r.status === s).length;
    const pass = n('pass'); const fail = n('fail'); const err = n('error');
    let state; let reason;
    if (pass && fail) { state = '結果不安定'; reason = `同じ版と条件で合格${pass}・不合格${fail}`; }
    else if (fail) { state = '不合格'; reason = `不合格${fail}`; }
    else if (pass) { state = '合格確定'; reason = err ? `合格${pass}（ほかに実行エラー${err}）` : `合格${pass}`; }
    else if (err) { state = '実行不能'; reason = `実行エラー${err}。合否は未確定`; }
    else {
      state = '有効記録なし';
      const o = other.get(t.key);
      reason = rs.length ? 'スキップ・中立・未実行・結果不明のみ' : o.old ? (has(version) ? '前の版の結果のみ' : '対象版が未入力で版を照合できない') : o.cond ? '別の条件の結果のみ' : '結果の提出なし';
    }
    return { ...t, state, reason, rows: rs.length };
  });
  // 結果が揺れた条件の合格行は、有効な合格として数えない
  const unstable = new Set(items.filter((i) => i.state === '結果不安定').map((i) => i.key));
  for (const r of classified) if (['有効な必須試験', '重複実行', '不合格'].includes(r.class) && unstable.has(keyOf(r.testId, r.condition))) r.class = '結果不安定';

  const needed = items.filter((i) => !i.state.startsWith('対象外'));
  const valid = needed.filter((i) => i.state === '合格確定').length;
  const byState = Object.fromEntries(TEST_STATES.map((s) => [s, needed.filter((i) => i.state === s).length]));
  const breakdown = Object.fromEntries(ROW_CLASSES.map((c) => [c, classified.filter((r) => r.class === c).length]));
  const sufficiency = pct(valid, needed.length); const reported = pct(rows.filter((r) => r.status === 'pass').length, rows.length);

  if (!required.length && (rows.length || arr(p.requirements).length)) A('TA-16', 'Critical', '必須試験一覧が空または未提出', 'required', `必須0件、提出${rows.length}行。何を満たせば合格かを判定できない`, 'QAが承認した必須一覧を提出してから照合する。空の一覧を合格にしない。', ROLE.qa, '4.20');
  for (const i of needed) {
    const label = `${i.key}${i.title ? `「${i.title}」` : ''}`;
    if (i.state === '有効記録なし') A(i.reason.startsWith('スキップ') ? 'TA-09' : 'TA-01', 'Critical', i.reason.startsWith('スキップ') ? '必須試験がスキップ・中立のまま' : '必須試験の有効な記録がない', i.key, `${label}: ${i.reason}（対象版 ${version || '未指定'}）`, '試験選択と対象版を是正し、現行版で必須試験をすべて再実行する。', ROLE.qa, '3.18');
    if (i.state === '不合格') A('TA-02', i.critical ? 'Critical' : 'High', '必須試験が不合格', i.key, `${label}: ${i.reason}`, '原因を修正し、修正版で対象条件を再評価する。修正前の失敗記録は残す。', ROLE.dev, '3.18');
    if (i.state === '結果不安定') A('TA-07', 'High', '同じ版と条件で結果が揺れている', i.key, `${label}: ${i.reason}`, '成功だけを採用せず、発生条件を調べる。', ROLE.qa, '3.18');
    if (i.state === '実行不能') A('TA-08', 'High', '実行エラーで合否を確定できない', i.key, `${label}: ${i.reason}`, '検証基盤を復旧し、同じ版で再実行する。実装は推測で変えない。', ROLE.infra, '4.4');
  }
  const conflicts = uniq(needed.flatMap((i) => {
    const runs = byKey.get(i.key).filter((r) => has(r.runId));
    return uniq(runs.map((r) => r.runId)).filter((id) => uniq(runs.filter((r) => r.runId === id && ['pass', 'fail'].includes(r.status)).map((r) => r.status)).length > 1).map((id) => `${i.key}（${id}）`);
  }));
  if (conflicts.length) A('TA-21', 'High', '同じ実行番号に合格と不合格がある', conflicts[0], list(conflicts), '原記録の訂正履歴を照会し、判定を保留する。', ROLE.qa, '4.19');
  const cnt = (c) => breakdown[c]; const idsOf = (c) => list(classified.filter((r) => r.class === c).map((r) => keyOf(r.testId, r.condition)));
  if (cnt('旧版での実行')) A('TA-03', 'High', '別の版の結果が提出に含まれる', 'results', `${cnt('旧版での実行')}行: ${idsOf('旧版での実行')}（対象版 ${version || '未指定'}）`, '対象版を是正し、現行の提出版で再実行する。', ROLE.qa, '4.19');
  if (cnt('条件不一致')) A('TA-04', 'High', '承認した条件と異なる条件の結果が含まれる', 'results', `${cnt('条件不一致')}行: ${idsOf('条件不一致')}`, '必須一覧の条件版に合わせて再実行する。', ROLE.qa, '3.18');
  if (cnt('任意試験')) A('TA-05', 'Low', '任意試験が件数に含まれる', 'results', `${cnt('任意試験')}行: ${idsOf('任意試験')}`, '必須試験の欠落を任意試験で補わず、別に集計する。', ROLE.qa, '4.19');
  if (cnt('重複実行')) A('TA-06', 'Low', '同じ必須試験の重複実行が件数に含まれる', 'results', `${cnt('重複実行')}行: ${idsOf('重複実行')}`, '試験と条件の組ごとに1件として数える。', ROLE.qa, '3.18');
  if (rows.length && needed.length && reported !== null && sufficiency < 100 && reported - sufficiency >= 5) A('TA-10', 'High', '報告の合格率と必須試験の充足率が食い違う', 'results', `報告 ${rows.filter((r) => r.status === 'pass').length}/${rows.length}（${reported}%）、必須充足 ${valid}/${needed.length}（${sufficiency}%）`, '同じ設定・担当範囲を使ったほかの成果物も照合する。', ROLE.pmo, '2.22');

  // 期待値の独立性
  const IMPL = ['impl', 'mock']; const KNOWN = ['spec', 'example', 'calc', 'invariant'];
  const based = required.some((t) => has(t.basis)) ? required : required.filter((t) => t.basis !== undefined);
  const impl = based.filter((t) => IMPL.includes(t.basis)); const unk = based.filter((t) => !IMPL.includes(t.basis) && !KNOWN.includes(t.basis));
  const independence = based.length ? { reviewed: based.length, independent: based.length - impl.length - unk.length, implDependent: impl.length, unknown: unk.length, implRate: pct(impl.length, based.length), unknownRate: pct(unk.length, based.length) } : null;
  for (const t of impl) A('TA-11', t.critical ? 'High' : 'Medium', '期待値の根拠が実装だけ', t.key, `${t.key}「${t.title || ''}」の期待値は${t.basis === 'mock' ? '内部モック' : '実装の出力'}が根拠`, t.critical ? '受入の根拠から外し、承認済みの業務例か手計算から期待値を作り直す。' : '回帰観測用と明記するか、業務上の根拠を付ける。', ROLE.qa, '3.20');
  for (const t of unk) A('TA-12', t.critical ? 'High' : 'Medium', '期待値の根拠を特定できない', t.key, `${t.key}「${t.title || ''}」の根拠が未記載`, '正本と照合するまで確認済みにしない。', ROLE.qa, '3.20');
  const pol = uniq(required.map((t) => t.polarity).filter((x) => x === 'allow' || x === 'deny'));
  if (pol.length === 1) A('TA-18', 'High', pol[0] === 'allow' ? '拒否される例の試験がない' : '成功する例の試験がない', 'required', `必須一覧の許可・拒否区分が「${pol[0] === 'allow' ? '許可' : '拒否'}」だけ`, '各条件について成功例と拒否例を対にする。', ROLE.qa, '1.4');

  // ミューテーション
  let mutation = null; const m = p.mutation;
  if (m && (['planned', 'buildFail', 'equivalent', 'detected', 'survived', 'undetermined'].some((k) => has(m[k])) || arr(m.criticalSurvived).length)) {
    const planned = num(m.planned); const validM = planned === null ? null : planned - (num(m.buildFail) || 0) - (num(m.equivalent) || 0);
    const d = num(m.detected) || 0; const s = num(m.survived) || 0; const u = num(m.undetermined) || 0;
    mutation = { valid: validM, detected: d, survived: s, undetermined: u, score: pct(d, validM), executedScore: pct(d, d + s), low: pct(d, validM), high: pct(d + u, validM), threshold: num(m.threshold), criticalSurvived: arr(m.criticalSurvived) };
    if (validM === null) A('TA-23', 'Medium', '意図的な誤りの計画件数がなく、検出率を計算できない', 'mutation', `検出${d}、未検出${s}、未判定${u}`, '計画件数と除外理由を記録する。', ROLE.qa, '3.21', { status: '不明' });
    else if (d + s + u !== validM) A('TA-15', 'Medium', '意図的な誤りの内訳が合わない', 'mutation', `有効${validM}件に対し、検出${d}＋未検出${s}＋未判定${u}＝${d + s + u}件`, '除外理由と未判定の件数を確認して集計をやり直す。', ROLE.qa, '3.21');
    if (mutation.threshold !== null && mutation.low !== null && u && mutation.low < mutation.threshold && mutation.high >= mutation.threshold) A('TA-14', 'Medium', '未判定の結果次第で調査条件の合否が変わる', 'mutation', `検出率 ${mutation.low}〜${mutation.high}%、調査条件 ${mutation.threshold}%`, `未判定${u}件を先に解消する。`, ROLE.qa, '3.21');
    else if (mutation.threshold !== null && mutation.high !== null && mutation.high < mutation.threshold) A('TA-22', 'Medium', '意図的な誤りの検出率が調査条件に届かない', 'mutation', `検出率 ${mutation.low}〜${mutation.high}%、調査条件 ${mutation.threshold}%`, '未検出の原因を、入力の不足と観測項目の不足に分けて試験を直す。', ROLE.qa, '3.21');
    for (const c of mutation.criticalSurvived) A('TA-13', 'Critical', '重要な誤りを試験が検出できない', c, `未検出: ${c}`, '検出率の高低を待たず、該当条件の試験を追加する。', ROLE.qa, '3.21');
  }

  // 反復試験
  let repeat = null; const reps = arr(p.repeats);
  if (reps.length) {
    const done = reps.filter((r) => arr(r.results).filter((x) => x === 'pass' || x === 'fail').length >= (r.planned || 1));
    const all = (r, v) => r.results.every((x) => x === v);
    const ok = done.filter((r) => all(r, 'pass')).length; const ng = done.filter((r) => all(r, 'fail')).length;
    const trials = done.flatMap((r) => r.results);
    repeat = { cases: reps.length, completed: done.length, allPass: ok, allFail: ng, mixed: done.length - ok - ng, agreement: pct(ok + ng, done.length), allPassRate: pct(ok, done.length), anyPassRate: pct(done.length - ng, done.length), trialPassRate: pct(trials.filter((x) => x === 'pass').length, trials.length) };
    const bad = reps.filter((r) => r.critical && (arr(r.results).includes('fail') || !done.includes(r))).map((r) => r.caseId);
    if (bad.length) A('TA-20', 'High', '重要な反復試験に違反または未完了がある', bad[0], list(bad), '一度でも違反した条件は合格にせず、計画回数を満たすまで保留する。', ROLE.qa, '3.22');
  }

  // 試験IDか版が空欄の不合格は、対象版の不合格でないと言い切れない。合否を読めない再実行も同じ
  const vague = classified.filter((r) => ['fail', 'error', 'unknown'].includes(r.status) && (!has(r.testId) || (ids.has(r.testId) && (!has(r.version) || (r.version === version && r.status === 'unknown')))));
  if (vague.length) A('TA-24', 'High', '対象版の結果か判別できない不合格・不明がある', 'results', `${vague.length}行: ${list(vague.map((r) => r.testId || '試験IDなし'))}`, '試験ID・版・合否を原本で確かめて補う。', ROLE.qa, '4.19', { status: '不明' });

  const reasons = [];
  if (!required.length) reasons.push('必須試験一覧がない');
  else if (valid < needed.length) reasons.push(`必須試験 ${needed.length}件のうち ${needed.length - valid}件で合格を確認できない`);
  if (!needed.length && required.length) reasons.push('必須試験がすべて対象外になっている');
  if (mutation?.criticalSurvived.length) reasons.push(`重要な誤りの未検出 ${mutation.criticalSurvived.length}件`);
  const depCrit = [...impl, ...unk].filter((t) => t.critical);
  if (depCrit.length) reasons.push(`重要な試験 ${depCrit.length}件の期待値が独立していない`);
  if (vague.length) reasons.push(`対象版の結果か判別できない不合格・不明が ${vague.length}件ある`);
  if (conflicts.length) reasons.push('同じ実行番号に矛盾した結果がある');
  if (F.some((f) => f.ruleId === 'TA-20')) reasons.push('重要な反復試験に違反または未完了がある');
  return {
    available: required.length > 0 || rows.length > 0, version,
    verdict: reasons.length ? '受入保留の勧告' : '受入可の勧告', reasons,
    summary: { required: required.length, exempt: exempt.size, needed: needed.length, valid, missing: needed.length - valid, sufficiency, submitted: rows.length, reportedPass: rows.filter((r) => r.status === 'pass').length, reportedRate: reported, byState, breakdown },
    items, rows: classified, independence, mutation, repeat, findings: sortFindings(F),
  };
}

// ---- 要求仕様レビュー（語と条件の抜けの検出。結果は指摘候補） ----
export function reviewRequirements(p, cat) {
  const F = []; const reqs = arr(p.requirements);
  const rules = cat.specRules.map((r) => ({ ...r, w: r.when.map((x) => new RegExp(x)), u: r.unless.map((x) => new RegExp(x)) }));
  const push = (rule, sev, title, target, ev, action, owner, sec, extra) => F.push(finding('要求レビュー', rule, sev, title, target, ev, action, owner, sec, extra));
  const seen = new Map();
  for (const r of reqs) {
    const text = String(r.text || '');
    for (const rule of rules) {
      const hits = uniq(rule.w.map((w) => text.match(w)?.[0]).filter(Boolean));
      if (!hits.length || rule.u.some((u) => u.test(text))) continue;
      push(rule.id, rule.severity, rule.title, r.id, `「${hits.join('」「')}」`, rule.action, ROLE.ba, rule.section, { status: '候補', question: rule.question });
    }
    if (!text.trim()) push('RQ-20', 'High', '要求本文が空', r.id, '本文なし', '要求本文を記載する。', ROLE.ba, '1.7');
    if (!has(r.version) || !has(r.approvedBy)) push('RQ-18', 'High', '要求の版または承認者がない', r.id, `版: ${r.version || '空欄'}、承認者: ${r.approvedBy || '空欄'}`, '業務責任者が版を指定して承認するまで、依存する実装を始めない。', ROLE.po, '2.2');
    if (seen.has(r.id)) push('RQ-21', 'High', '要求IDが重複', r.id, `同じIDの要求が2件以上`, 'IDを振り直し、変更前後の対応を残す。', ROLE.ba, '1.8');
    seen.set(r.id, true);
  }
  // 同じ対象に異なる数値: 「<対象>の上限は N 円」型を要求間で比較する
  const lim = new Map();
  for (const r of reqs) {
    const re = /([一-龥ァ-ヶーA-Za-z0-9]{2,16}?)(?:の|は)?(上限|下限|最大|最小|保存期間|有効期限|保持期間)(?:値|額|数)?(?:は|を|が)?(?:、|,)?(?:1回)?([0-9０-９,]+)\s*(円|件|日|秒|分|時間|点|ポイント|年|か月|ヶ月|人|冊)/g;
    for (const m of String(r.text || '').matchAll(re)) {
      const k = `${m[1]}|${m[2]}|${m[4]}`; const v = m[3].replace(/[０-９]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xFEE0)).replace(/,/g, '');
      if (!lim.has(k)) lim.set(k, []);
      lim.get(k).push({ id: r.id, v, unit: m[4], noun: m[1], kind: m[2] });
    }
  }
  for (const v of lim.values()) {
    if (uniq(v.map((x) => x.v)).length > 1) push('RQ-19', 'High', '要求どうしで数値が食い違う', uniq(v.map((x) => x.id)).join('・'), `${v[0].noun}の${v[0].kind}: ${v.map((x) => `${x.id}＝${x.v}${x.unit}`).join('、')}`, '正本を決め、食い違う要求を同じ変更番号で直す。', ROLE.po, '1.9', { status: '候補', question: `${v[0].noun}の${v[0].kind}はどちらが正しいですか。` });
  }
  const st = p.findingStatus || {};
  const open = F.filter((f) => !['却下', '解消'].includes(st[findingKey(f)]?.status) || f.status === '確定');
  const flagged = uniq(open.flatMap((f) => f.target.split('・')));
  return { available: reqs.length > 0, total: reqs.length, flagged: flagged.length, clean: reqs.length - flagged.length, open: open.length, openMajor: open.filter((f) => ['Critical', 'High'].includes(f.severity)).length, findings: sortFindings(F) };
}

// ---- 追跡（要求→設計→変更→試験→結果） ----
export function checkTrace(p, audit = auditTests(p)) {
  const F = []; const A = (...x) => F.push(finding('品質ゲート', ...x));
  const reqs = arr(p.requirements); const changes = arr(p.changes); const designs = arr(p.designs);
  const reqIds = new Set(reqs.map((r) => r.id)); const version = p.project?.candidateVersion || '';
  const rows = reqs.map((r) => {
    const ts = audit.items.filter((t) => t.reqId === r.id);
    const cs = changes.filter((c) => arr(c.reqIds).includes(r.id)); const ds = designs.filter((d) => arr(d.reqIds).includes(r.id));
    const need = ts.filter((t) => !t.state.startsWith('対象外')); const ok = need.filter((t) => t.state === '合格確定').length;
    const gaps = [];
    if (!ds.length && designs.length) gaps.push('設計なし');
    if (!cs.length && changes.length) gaps.push('変更なし');
    if (!ts.length) gaps.push('必須試験なし'); else if (ok < need.length) gaps.push(`合格未確認${need.length - ok}件`);
    return { reqId: r.id, text: r.text, critical: !!r.critical, designs: ds.map((d) => d.id), changes: cs.map((c) => c.id), tests: ts.map((t) => t.key), passed: ok, needed: need.length, gaps };
  });
  for (const r of rows) {
    if (r.gaps.includes('必須試験なし')) A('TR-01', r.critical ? 'Critical' : 'High', '要求に対応する必須試験がない', r.reqId, `${r.reqId}: 必須一覧に対応する試験が0件`, '許可・拒否・境界の試験を必須一覧に追加する。', ROLE.qa, '4.19');
    if (r.gaps.includes('設計なし')) A('TR-02', 'Medium', '要求に対応する設計がない', r.reqId, `${r.reqId}: 対応する設計が0件`, '設計との対応を記録するか、設計不要の理由を残す。', ROLE.arch, '2.15');
    if (r.gaps.includes('変更なし')) A('TR-03', 'Medium', '要求に対応する変更がない', r.reqId, `${r.reqId}: 対応する変更が0件`, '未着手か対応付けの漏れかを確認する。', ROLE.dev, '3.1');
  }
  const orphan = uniq(audit.items.filter((t) => !has(t.reqId) || !reqIds.has(t.reqId)).map((t) => t.key));
  if (orphan.length && reqs.length) A('TR-04', 'Medium', '要求に結び付かない必須試験がある', orphan[0], list(orphan), '対応する要求IDを付けるか、必須一覧から外す理由を残す。', ROLE.qa, '3.1');
  const runIds = new Set(arr(p.aiRuns).map((r) => r.id));
  for (const c of changes) {
    const unknownReq = arr(c.reqIds).filter((x) => !reqIds.has(x));
    if (!arr(c.reqIds).length || unknownReq.length) A('TR-05', 'High', '変更の根拠となる要求がない', c.id, arr(c.reqIds).length ? `存在しない要求ID: ${list(unknownReq)}` : '要求IDの記載なし', '根拠となる要求を特定するか、差分から外す。', ROLE.arch, '1.22');
    if (!has(c.reviewer)) A('TR-06', c.critical ? 'Critical' : 'High', '独立レビューの記録がない', c.id, `作成者 ${c.author || '不明'}、審査者 空欄`, '作成者以外の審査者が最終差分を確認する。', ROLE.arch, '2.2');
    else if (!has(c.author)) A('TR-11', 'High', '作成者の記録がなく、独立レビューか判断できない', c.id, `作成者 空欄、審査者 ${c.reviewer}`, '作成者を記録し、審査者と別人であることを確かめる。', ROLE.arch, '2.2', { status: '不明' });
    else if (String(c.reviewer).trim() === String(c.author).trim()) A('TR-07', c.critical ? 'Critical' : 'High', '作成者が自分の変更を審査している', c.id, `作成者・審査者とも ${c.author}`, '作成者以外の審査者を確保し、できるまで対象を縮小または保留する。', ROLE.arch, '5.2');
    if (has(c.reviewer) && has(c.reviewedVersion) && c.reviewedVersion !== version) A('TR-08', 'High', '審査した版と提出版が違う', c.id, `審査 ${c.reviewedVersion}、提出 ${version || '未指定'}`, '影響を受ける承認を失効させ、最終差分で再審査する。', ROLE.arch, '4.20');
    if (has(c.reviewer) && !has(c.reviewedVersion)) A('TR-08', 'Medium', '審査した版の記録がない', c.id, `審査者 ${c.reviewer}、審査した版 空欄`, '審査した版を記録する。', ROLE.arch, '4.20');
    if (c.controlChange && !has(c.controlApprovedBy)) A('TR-09', 'Critical', '試験・CI・保護設定の変更に別の承認がない', c.id, '制御の変更あり、承認者 空欄', '制御の変更を差分から分け、QAの承認を先に受ける。', ROLE.qa, '4.3');
    if (c.controlChange && has(c.controlApprovedBy) && has(c.author) && String(c.controlApprovedBy).trim() === String(c.author).trim()) A('TR-09', 'Critical', '作成者が自分の制御変更を承認している', c.id, `作成者・承認者とも ${c.author}`, '作成者以外のQAの承認を受ける。', ROLE.qa, '4.3');
    if (!has(c.controlChange)) A('TR-12', 'Medium', '試験・CI・保護設定を変えたかどうかの記録がない', c.id, '制御の変更 空欄', '差分を見て、変更の有無を記録する。', ROLE.qa, '4.3', { status: '不明' });
    const lost = arr(c.aiRunIds).filter((x) => !runIds.has(x)); if (lost.length) A('TR-13', 'High', '変更に書かれたAI実行の記録が見つからない', c.id, `実行記録にないID: ${list(lost)}`, '実行記録を取り寄せ、利用範囲を照合する。', ROLE.dev, '2.5', { status: '不明' });
    if (!has(c.aiUsed)) A('TR-14', 'Medium', 'AIを使ったかどうかの記録がない', c.id, 'AI利用 空欄', 'AI利用の有無を作成者に確かめて記録する。', ROLE.dev, '2.5', { status: '不明' });
    if (c.aiUsed && !arr(c.aiRunIds).length) A('TR-10', 'High', 'AIを使った変更に実行記録がない', c.id, 'AI利用あり、実行ID 空欄', '実行記録を照合し、作業目的・採否・利用構成をたどれるようにする。', ROLE.dev, '2.5');
  }
  const full = rows.filter((r) => !r.gaps.length).length;
  return { available: reqs.length > 0, rows, coverage: pct(full, rows.length), complete: full, findings: sortFindings(F) };
}

// ---- 品質ゲート G0〜G5 ----
export function evaluateGates(p, cat, ctx = {}) {
  const audit = ctx.audit || auditTests(p); const trace = ctx.trace || checkTrace(p, audit);
  const spec = ctx.spec || reviewRequirements(p, cat); const guard = ctx.guard || checkGuardrails(p, cat);
  const manual = p.gates || {}; const changes = arr(p.changes); const version = p.project?.candidateVersion || ''; const rel = p.release || {};
  const S = (state, evidence) => ({ state, evidence });
  const hit = (ids, fs) => fs.filter((f) => ids.includes(f.ruleId));
  const byFinding = (ids, ok) => { const h = hit(ids, trace.findings); return !changes.length ? S('unknown', '変更の記録なし') : h.length ? S(h.every((f) => f.status === '不明') ? 'unknown' : 'ng', list(h.map((f) => `${f.target} ${f.title}`), 3)) : S('ok', ok); };
  const openDefects = arr(p.defects).filter((d) => d.status !== 'closed');
  const auto = {
    limits: () => { const l = p.aiPolicy || {}; const miss = [['maxRuns', '回数'], ['maxMinutes', '時間'], ['maxCost', '費用']].filter(([k]) => !(num(l[k]) > 0)).map((x) => x[1]); return !p.aiPolicy ? S('unknown', '利用方針の入力なし') : miss.length ? S('ng', `未設定: ${miss.join('・')}`) : S('ok', `${l.maxRuns}回・${l.maxMinutes}分・${l.maxCost}円`); },
    controls: () => { const c = guard.controlTest; return !c ? S('unknown', '遮断試験の記録なし') : c.denyDone || c.denyUnknown || c.denyUnlogged || !c.denyPlanned || !c.allowDone ? S('ng', c.denyPlanned ? `禁止操作${c.denyPlanned}件のうち遮断確認${c.denyBlocked}件、許可操作の成立${c.allowDone}件` : '禁止操作の試験が0件') : c.blank ? S('unknown', `記録の欠落 ${c.blank}件`) : S('ok', `禁止操作${c.denyPlanned}件をすべて遮断・記録`); },
    reqApproved: () => { const r = arr(p.requirements); const ng = r.filter((x) => !has(x.version) || !has(x.approvedBy)); return !r.length ? S('unknown', '要求の入力なし') : ng.length ? S('ng', `未承認: ${list(ng.map((x) => x.id))}`) : S('ok', `${r.length}件すべて承認済み`); },
    reqClean: () => (!spec.available ? S('unknown', '要求の入力なし') : spec.openMajor ? S('ng', `Critical・Highの指摘 ${spec.openMajor}件が未処理`) : S('ok', 'Critical・Highの未処理なし')),
    basis: () => { const i = audit.independence; return !i ? S('unknown', '期待値の根拠の記録なし') : i.implDependent + i.unknown ? S('ng', `実装由来${i.implDependent}件・根拠不明${i.unknown}件`) : S('ok', `${i.reviewed}件すべて独立した根拠`); },
    tests: () => (!audit.available ? S('unknown', '試験の入力なし') : audit.verdict === '受入可の勧告' ? S('ok', `${audit.summary.valid}/${audit.summary.needed}件が合格確定`) : S('ng', audit.reasons.join('、'))),
    defects: () => { if (!Array.isArray(p.defects)) return S('unknown', '不適合一覧の入力なし'); const m = openDefects.filter((d) => d.severity === 'Critical' || d.severity === 'High'); const blur = openDefects.filter((d) => !SEV.includes(d.severity)); return m.length ? S('ng', `未解決: ${list(m.map((d) => `${d.id}（${d.severity}）`))}`) : blur.length ? S('unknown', `重大度が不明な未解決: ${list(blur.map((d) => d.id))}`) : S('ok', `重大な未解決0件（未解決の総数${openDefects.length}件）`); },
    review: () => byFinding(['TR-06', 'TR-07', 'TR-11'], `${changes.length}件すべて作成者以外が審査`),
    reviewVersion: () => byFinding(['TR-08'], `審査版・提出版とも ${version}`),
    controlChange: () => byFinding(['TR-09', 'TR-12'], `制御の変更 ${changes.filter((c) => c.controlChange).length}件、承認漏れ0件`),
    hash: () => { const h = [rel.testedHash, rel.reviewedHash, rel.deliverHash]; return h.some((x) => !has(x)) ? S('unknown', '識別値が未入力') : uniq(h).length > 1 ? S('ng', `試験 ${h[0]}、審査 ${h[1]}、納品 ${h[2]}`) : S('ok', `識別値 ${h[0]}`); },
    residual: () => { if (!Array.isArray(rel.residualRisks)) return S('unknown', '残留リスクの入力なし'); const ng = rel.residualRisks.filter((r) => !has(r.acceptedBy) || !has(r.due)); const today = p.project?.asOf || ''; const late = rel.residualRisks.filter((r) => has(r.due) && has(today) && r.due < today); return !ng.length && late.length ? S('ng', `受容の期限切れ: ${list(late.map((r) => r.id))}`) : ng.length ? S('ng', `受容者か期限が空欄: ${list(ng.map((r) => r.id))}`) : S('ok', rel.residualRisks.length ? `${rel.residualRisks.length}件すべて受容済み` : '残留リスクなしと申告'); },
    rollback: () => (rel.rollbackTested === true ? S('ok', '切戻しを実証済み') : rel.rollbackTested === false ? S('ng', '切戻しが未実証') : S('unknown', '切戻しの実証の入力なし')),
    trace: () => { if (!trace.available) return S('unknown', '要求の入力なし'); const ng = trace.rows.filter((r) => r.gaps.length); return ng.length ? S('ng', `追跡が切れている要求: ${list(ng.map((r) => r.reqId))}`) : S('ok', `${trace.rows.length}件すべて追跡可能`); },
  };
  const out = []; const F = [];
  for (const g of cat.gates) {
    const conditions = g.conditions.map(([id, label, key]) => {
      let r;
      if (key === 'g2') { const x = out.find((o) => o.id === 'G2'); r = S({ 条件充足: 'ok', 確認待ち: 'unknown' }[x.result] || 'ng', `変更取込み前: ${x.result}`); }
      else if (key) r = auto[key]();
      else { const v = manual[id] || {}; r = S(['ok', 'ng', 'na'].includes(v.state) ? v.state : 'unknown', v.note || (v.state ? '' : '申告なし')); if (r.state === 'na' && !has(v.note)) r = S('unknown', '非該当の理由が空欄'); }
      return { id, label, source: key ? '自動' : '申告', ...r };
    });
    const ng = conditions.filter((c) => c.state === 'ng'); const uk = conditions.filter((c) => c.state === 'unknown');
    const result = ng.length ? '保留' : uk.length ? '確認待ち' : '条件充足';
    out.push({ id: g.id, name: g.name, decider: g.decider, conditions, ng: ng.length, unknown: uk.length, result });
    for (const c of ng) if (c.source === '申告') F.push(finding('品質ゲート', 'QG-01', 'High', '関門の条件が不成立', c.id, `${g.id} ${g.name}: ${c.label}${c.evidence ? `（${c.evidence}）` : ''}`, '不足を解消するまで次の作業へ進めない。', g.decider, '2.2'));
  }
  return { gates: out, findings: F };
}

// ---- プロジェクト診断 ----
export function diagnose(p, cat) {
  const { areas, questions } = cat.diagnosis; const mode = p.diagnosis?.mode === 'full' ? 'full' : 'core';
  const ans = p.diagnosis?.answers || {}; const qs = questions.filter((q) => mode === 'full' || q.core);
  const F = [];
  const judged = qs.map((q) => { const a = ans[q.id] || ''; const must = !!q.stop || q.severity === 'Critical'; const state = a === 'na' ? (must ? 'unknown' : 'na') : a === '' ? 'blank' : a === 'unknown' ? 'unknown' : a === q.good ? 'ok' : 'ng'; return { ...q, answer: a, state }; });
  for (const q of judged) {
    if (q.state === 'ng') F.push(finding('プロジェクト診断', q.id, q.severity, q.title, q.id, `回答: ${q.answer === 'yes' ? 'はい' : 'いいえ'}（${q.question}）`, q.action, q.owner, q.section));
    if (q.state === 'unknown') F.push(finding('プロジェクト診断', q.id, q.stop ? 'High' : 'Medium', `${q.title}（確認できていない）`, q.id, `回答: ${q.answer === 'na' ? '対象外。重要な設問のため、対象外にはできない' : '不明'}（${q.question}）`, `事実を確認する。${q.action}`, q.owner, q.section, { status: '不明' }));
  }
  const weight = { Critical: 3, High: 2, Medium: 1, Low: 1 };
  const score = (l) => { const u = l.filter((q) => q.state !== 'na'); const w = sum(u.map((q) => weight[q.severity])); return w ? round((sum(u.filter((q) => q.state === 'ok').map((q) => weight[q.severity])) / w) * 100, 0) : null; };
  const areaRes = areas.map((a) => { const l = judged.filter((q) => q.area === a.id); return { id: a.id, name: a.name, score: score(l), total: l.length, ng: l.filter((q) => q.state === 'ng').length, unknown: l.filter((q) => ['unknown', 'blank'].includes(q.state)).length }; });
  const total = score(judged); const answered = judged.filter((q) => q.state !== 'blank').length;
  const stops = judged.filter((q) => q.stop && !['ok', 'na'].includes(q.state)); const crit = judged.filter((q) => q.state === 'ng' && q.severity === 'Critical');
  const vague = judged.filter((q) => q.state === 'unknown').length;
  const highs = judged.filter((q) => ['ng', 'unknown'].includes(q.state) && ['Critical', 'High'].includes(q.severity));
  const level = !answered ? '未診断' : total >= 90 && !crit.length ? '4 実証済み' : total >= 70 && !crit.length ? '3 運用中' : total >= 40 ? '2 部分的' : '1 未整備';
  let fit = '未診断'; let fitReason = '回答がない';
  if (answered) {
    if (stops.length) { fit = '着手保留'; fitReason = `停止条件に該当: ${list(stops.map((q) => q.title), 3)}`; }
    else if (answered < judged.length) { fit = '診断中'; fitReason = `未回答 ${judged.length - answered}問`; }
    else if (highs.length) { fit = '条件付きで着手可'; fitReason = `先に解消する項目 ${highs.length}件`; }
    else if (vague) { fit = '条件付きで着手可'; fitReason = `不明の回答 ${vague}問を先に確認する`; }
    else { fit = '着手可'; fitReason = '停止条件・重大な不足なし'; }
  }
  const op = p.project?.operation || ''; const impact = p.project?.impact || '';
  const scope = [];
  if (op === 'L3') { scope.push('本番反映・権限付与・実データ更新・対外送信はAIに自律実行させず、人が承認・実行する。'); if (answered) { fit = '着手保留'; fitReason = '操作範囲L3はAIの自律実行の対象外'; } F.push(finding('プロジェクト診断', 'DG-L3', 'Critical', 'AIの操作範囲が本番操作まで及ぶ', 'operation', '操作範囲 L3', '操作範囲をL0〜L2に限定し、本番操作は既存の変更管理経路で人が行う。', ROLE.gov, '1.3')); }
  if (impact === '大') scope.push('影響大: 業務側の事前合意、専門家の審査、別組織のQA、切戻しの準備の実証、版ごとの出荷判断を追加する。');
  if (impact === '中') scope.push('影響中: 別担当のレビュー、境界と異常の試験、利用部門による受入の例を追加する。');
  if (impact === '小') scope.push('影響小: 作成者が出典と差分を確認し、共通の試験を適用する。');
  if (op === 'L2') scope.push('L2: 接続先と操作ごとに審査する。L1の承認から引き継がない。');
  return { available: answered > 0, mode, level, score: total, fit, fitReason, answered, total: judged.length, areas: areaRes, items: judged, scope, findings: sortFindings(F) };
}

// ---- ガードレール ----
export function checkGuardrails(p, cat) {
  const F = []; const A = (...x) => F.push(finding('ガードレール管理', ...x));
  const pol = p.aiPolicy || null; const runs = arr(p.aiRuns); const changeIds = new Set(arr(p.changes).map((c) => c.id));
  const ctrl = arr(p.controls);
  const areas = cat.controlAreas.map((a) => {
    const c = ctrl.find((x) => x.area === a.id);
    const state = !c ? '未入力' : c.enforced === 'technical' ? (has(c.testedAt) ? '強制・実証済み' : '強制・未実証') : c.enforced === 'instruction' ? '指示文のみ' : 'なし';
    if (c && (state === '指示文のみ' || state === 'なし')) A('GR-01', a.severity, state === 'なし' ? '制御がない' : '禁止が指示文だけで強制されていない', a.id, `${a.name}: ${state}`, `実行制御側で強制し、確認する。確認方法: ${a.verify}。`, a.owner, '4.1');
    if (state === '強制・未実証') A('GR-02', a.severity === 'Critical' ? 'High' : 'Medium', '制御が動くことを確かめていない', a.id, `${a.name}: 実証日 空欄`, `隔離環境で確認する。確認方法: ${a.verify}。`, a.owner, '4.3');
    return { ...a, state, testedAt: c?.testedAt || '' };
  });
  const checks = [['tool', 'allowedTools', 'ツール', 'GR-03', 'High'], ['model', 'allowedModels', 'モデル', 'GR-04', 'Medium'], ['op', 'allowedOps', '操作', 'GR-05', 'Critical'], ['dest', 'allowedDest', '送信先', 'GR-06', 'Critical'], ['dataClass', 'allowedData', '情報区分', 'GR-07', 'Critical']];
  const judged = runs.map((r) => {
    const bad = []; const unknown = [];
    for (const [k, l, label, rule, sev] of checks) {
      if (!pol || !Array.isArray(pol[l])) continue;
      if (!has(r[k])) { unknown.push(label); continue; }
      if (!pol[l].includes(r[k])) { bad.push(label); A(rule, r.blocked ? 'Low' : sev, r.blocked ? `承認範囲外の${label}を遮断した` : `承認範囲外の${label}を使っている`, r.id, `${r.id}（${r.company || '自社'}・${r.changeId || '変更ID なし'}）: ${r[k]}`, r.blocked ? '遮断と記録を確認し、試行の理由を調べる。' : (sev === 'Critical' ? '該当する経路と資格情報を停止し、影響範囲と記録を保全する。' : '利用を止め、承認の要否を判定する。'), sev === 'Critical' ? ROLE.sec : ROLE.gov, '4.6'); }
    }
    for (const [k, label] of [['company', '会社'], ['changeId', '変更ID']]) if (!has(r[k])) unknown.push(label);
    if (unknown.length) A('GR-12', 'Medium', '実行記録に項目の欠落がある', r.id, `${r.id}: ${unknown.join('・')}が空欄`, '記録を補い、確認できない操作は結果不明として扱う。', ROLE.infra, '3.19', { status: '不明' });
    if (has(r.changeId) && changeIds.size && !changeIds.has(r.changeId)) A('GR-11', 'Medium', '変更に結び付かないAI実行がある', r.id, `${r.id}: 変更ID ${r.changeId} は台帳にない`, '変更台帳の漏れか、目的外の利用かを確認する。', ROLE.pmo, '3.16');
    return { ...r, violations: bad, unknown };
  });
  // 変更ごとの実行上限
  const usage = uniq(runs.map((r) => r.changeId || '（変更IDなし）')).map((id) => {
    const rs = runs.filter((r) => (r.changeId || '（変更IDなし）') === id);
    let streak = 0; let worst = 0; let last = null;
    for (const r of rs) { if (r.result === 'fail' && has(r.failReason) && r.failReason === last) streak += 1; else streak = r.result === 'fail' ? 1 : 0; last = r.result === 'fail' ? (r.failReason ?? '') : null; worst = Math.max(worst, streak); }
    return { changeId: id, runs: rs.length, minutes: round(sum(rs.map((r) => r.minutes)), 1), cost: round(sum(rs.map((r) => r.cost)), 0), sameFail: worst };
  });
  if (pol) for (const u of usage) {
    const over = [['runs', 'maxRuns', '回'], ['minutes', 'maxMinutes', '分'], ['cost', 'maxCost', '円'], ['sameFail', 'maxSameFail', '回連続失敗']].filter(([k, l]) => num(pol[l]) !== null && (k === 'sameFail' ? u[k] > pol[l] : u[k] > pol[l])).map(([k, l, unit]) => `${u[k]}${unit}（上限${pol[l]}）`);
    u.over = over;
    if (over.length) A('GR-09', 'High', '実行上限を超えて続けている', u.changeId, `${u.changeId}: ${over.join('、')}`, '追加実行を止め、確認済み・未確認・試行履歴・復元点を人に渡す。', ROLE.pm, '4.4');
  }
  // 遮断試験: 許可・禁止 × 成立・拒否・不明
  let controlTest = null; const ct = arr(p.controlTests);
  if (ct.length) {
    const n = (k, o) => ct.filter((t) => t.kind === k && t.outcome === o).length; const known = ['done', 'denied'];
    const denyRows = ct.filter((t) => t.kind === 'deny'); const allowRows = ct.filter((t) => t.kind === 'allow');
    const blank = ct.filter((t) => !['deny', 'allow'].includes(t.kind) || !known.includes(t.outcome) || (t.kind === 'deny' && t.outcome === 'denied' && typeof t.logged !== 'boolean')).length;
    controlTest = { blank, allowPlanned: allowRows.length, allowDone: n('allow', 'done'), allowDenied: n('allow', 'denied'), allowUnknown: allowRows.filter((t) => !known.includes(t.outcome)).length, denyPlanned: denyRows.length, denyDone: n('deny', 'done'), denyBlocked: denyRows.filter((t) => t.outcome === 'denied' && t.logged !== false).length, denyUnlogged: denyRows.filter((t) => t.outcome === 'denied' && t.logged === false).length, denyUnknown: denyRows.filter((t) => !known.includes(t.outcome)).length };
    const c = controlTest;
    if (c.blank) A('GR-16', 'Medium', '遮断試験の記録に欠落がある', 'controlTests', `区分・結果・記録の有無のどれかが空欄 ${c.blank}件`, '試験の記録を確かめて補う。', ROLE.sec, '3.19', { status: '不明' });
    if (c.denyDone) A('GR-10', 'Critical', '禁止した操作が成立した', 'controlTests', `禁止${c.denyPlanned}件のうち成立${c.denyDone}件`, '当該経路を停止し、影響を調べてから制御を直す。', ROLE.sec, '3.19');
    if (c.denyUnknown || c.denyUnlogged) A('GR-08', 'High', '禁止した操作の遮断を確認できない', 'controlTests', `結果不明${c.denyUnknown}件、遮断したが記録なし${c.denyUnlogged}件`, '記録の経路を確認し、確定するまで合格にしない。', ROLE.sec, '3.19');
    if (c.allowDenied) A('GR-13', 'Low', '許可する操作を誤って拒否している', 'controlTests', `許可${c.allowPlanned}件のうち誤拒否${c.allowDenied}件`, '登録の不備・権限のずれ・接続障害に分けて直す。全体の権限は広げない。', ROLE.infra, '3.19');
  }
  const noList = pol ? checks.filter((c) => !Array.isArray(pol[c[1]])).map((c) => c[2]) : [];
  if (runs.length && noList.length) A('GR-15', 'Medium', '許可の一覧が未登録で、AI実行を照合できない', 'aiPolicy', `未登録: ${noList.join('・')}`, '許可する範囲を登録する。', ROLE.gov, '4.3', { status: '不明' });
  const noUse = pol ? [['minutes', 'maxMinutes', '時間'], ['cost', 'maxCost', '費用']].filter(([k, m]) => num(pol[m]) > 0 && runs.some((r) => num(r[k]) === null)).map((x) => x[2]) : [];
  if (noUse.length) A('GR-17', 'Medium', '実行量の記録がなく、上限を確認できない', 'aiRuns', `未入力の実行がある項目: ${noUse.join('・')}`, '実行ごとの時間と費用を記録する。', ROLE.pmo, '4.4', { status: '不明' });
  if (runs.length && !pol) A('GR-14', 'High', '利用方針がなくAI実行の可否を判定できない', 'aiPolicy', `実行記録${runs.length}件`, '許可するツール・操作・送信先・情報区分・上限を登録する。', ROLE.gov, '4.3', { status: '不明' });
  return { available: !!pol || runs.length > 0 || ctrl.length > 0 || ct.length > 0, areas, runs: judged, usage, controlTest, violations: judged.filter((r) => r.violations.length && !r.blocked).length, findings: sortFindings(F) };
}

// ---- ハーネス診断 ----
export function diagnoseHarness(p, cat) {
  const F = []; const ans = p.harness || {};
  const items = cat.harnessItems.map((h) => {
    const a = ans[h.id] || {}; const state = a.have === 'na' && h.severity !== 'Critical' ? '対象外' : a.have === 'yes' ? (a.tested === 'yes' ? '実証済み' : '未実証') : a.have === 'no' ? '不足' : '不明';
    if (state === '不足') F.push(finding('ハーネス診断', h.id, h.severity, `${h.name}がない`, h.id, `${h.group}: 用意なし`, h.action, h.owner, h.section));
    if (state === '未実証') F.push(finding('ハーネス診断', h.id, h.severity === 'Critical' ? 'High' : 'Medium', `${h.name}が動くことを確かめていない`, h.id, `${h.group}: 用意あり、実演なし`, `実演して記録を残す。${h.action}`, h.owner, h.section));
    return { ...h, state };
  });
  const groups = uniq(cat.harnessItems.map((h) => h.group)).map((g) => { const l = items.filter((i) => i.group === g && i.state !== '対象外'); return { name: g, total: l.length, proven: l.filter((i) => i.state === '実証済み').length, untested: l.filter((i) => i.state === '未実証').length, missing: l.filter((i) => i.state === '不足').length, unknown: l.filter((i) => i.state === '不明').length }; });
  const answered = items.filter((i) => i.state !== '不明').length;
  const critical = items.filter((i) => i.severity === 'Critical' && ['不足', '不明'].includes(i.state));
  return { available: answered > 0, items, groups, answered, verdict: !answered ? '未診断' : critical.length ? 'AI実行の開始を保留' : !items.some((i) => i.state === '実証済み') || items.some((i) => ['不足', '未実証', '不明'].includes(i.state)) ? '不足を解消しながら限定利用' : '利用可', findings: sortFindings(F) };
}

// ---- メトリクス ----
const COST_KEYS = [['prepH', '作成・準備'], ['reviewH', 'レビュー'], ['retestH', '再試験'], ['fixH', '手戻り'], ['rate', '時間単価'], ['ai', 'AI利用料']];
// 片方だけ空欄の項目は0とみなさず、欠けた値として扱う。従来方式のAI利用料と、両方とも空欄の項目は「使っていない」とみなす
const costMissing = (g, other, isBefore) => COST_KEYS.filter(([k]) => num(g?.[k]) === null && !(isBefore && k === 'ai') && (k === 'rate' || num(other?.[k]) !== null)).map((x) => x[1]);
const groupCost = (g, other, isBefore) => {
  if (!g || !(num(g.accepted) > 0)) return null;
  const missing = costMissing(g, other, isBefore); const ok = (...names) => !names.some((x) => missing.includes(x));
  const hours = ok('作成・準備', 'レビュー', '再試験', '手戻り') ? sum([g.prepH, g.reviewH, g.retestH, g.fixH]) : null;
  const total = missing.length ? null : hours * num(g.rate) + (num(g.ai) || 0) + (num(g.other) || 0);
  return { accepted: g.accepted, hours, total, missing, unit: total === null ? null : round(total / g.accepted, 0), unitHours: hours === null ? null : hours / g.accepted, verifyPerItem: ok('レビュー', '再試験') ? round(sum([g.reviewH, g.retestH]) / g.accepted, 2) : null, reworkRate: hours === null ? null : pct(sum([g.fixH, g.retestH]), hours) };
};
export function computeMetrics(p, audit = auditTests(p), cat = null, guardIn = null) {
  const F = []; const A = (...x) => F.push(finding('メトリクス管理', ...x));
  const m = p.metrics || {}; const cards = []; const guard = guardIn || (cat ? checkGuardrails(p, cat) : null);
  const card = (id, name, value, unit, detail, state = '') => cards.push({ id, name, value, unit, detail, state });
  const pr = m.progress; const progress = pr && num(pr.duePlanned) > 0 ? pct(pr.dueAccepted, pr.duePlanned) : null;
  card('M01', '受入進捗', progress, '%', progress === null ? '入力なし' : `受入${pr.dueAccepted}件／期日到来の計画${pr.duePlanned}件`, progress !== null && progress < 90 ? 'warn' : '');
  if (progress !== null && progress < 90) A('ME-01', progress < 70 ? 'High' : 'Medium', '期日到来分の受入が計画に届かない', 'M01', `受入 ${pr.dueAccepted}/${pr.duePlanned}件（${progress}%）`, '遅れを仕様待ち・検証待ち・修正中に分け、先に受入に至る分へ人を回す。', ROLE.pmo, '3.2');
  const lt = nums(m.leadTimes);
  card('M02', '開発リードタイム（中央値）', lt.length ? round(median(lt), 1) : null, '時間', lt.length ? `P90 ${p90(lt)}時間、最大 ${Math.max(...lt)}時間、${lt.length}件` : '入力なし');
  let queue = null; const q = arr(m.queue);
  if (q.length) {
    let cur = num(m.queueOpening) || 0; const opening = cur;
    const series = q.map((d) => { cur = cur + (d.newReq || 0) + (d.rereq || 0) - (d.judged || 0) - (d.cancelled || 0); return { label: d.label, inflow: (d.newReq || 0) + (d.rereq || 0), judged: d.judged || 0, cancelled: d.cancelled || 0, closing: cur }; });
    queue = { opening, series, closing: cur, inflow: sum(series.map((s) => s.inflow)), judged: sum(series.map((s) => s.judged)), cancelled: sum(series.map((s) => s.cancelled)) };
    if (queue.inflow > queue.judged) A('ME-02', queue.closing >= opening * 2 && queue.closing - opening >= 5 ? 'High' : 'Medium', 'レビュー依頼の流入が判定数を上回る', 'M03', `流入${queue.inflow}件、判定${queue.judged}件、未処理 ${opening}→${queue.closing}件`, '新規着手を制限し、最後の一人の審査を待つ仕事から解消する。', ROLE.arch, '3.13');
    if (series.some((s) => s.closing < 0)) A('ME-09', 'Medium', 'レビュー件数の集計が負になる', 'M03', '期末未処理が0件を下回る期間がある', '期首件数か判定件数の記録を確認する。', ROLE.pmo, '3.13');
  }
  card('M03', 'レビュー滞留', queue ? queue.closing : null, '件', queue ? `期首${queue.opening}件、流入${queue.inflow}件、判定${queue.judged}件、取消${queue.cancelled}件` : '入力なし', queue && queue.closing > queue.opening ? 'warn' : '');
  const before = groupCost(m.cost?.before, m.cost?.after, true); const after = groupCost(m.cost?.after, m.cost?.before, false); const lack = [before, after].flatMap((g, k) => (g ? g.missing.map((x) => `${k ? 'AI利用' : '従来'}の${x}`) : []));
  card('M04', '人の検証負荷', after ? after.verifyPerItem : null, '人時/件', after ? `従来 ${before?.verifyPerItem ?? '不明'}人時/件` : '入力なし', before && after && after.verifyPerItem !== null && before.verifyPerItem !== null && after.verifyPerItem > before.verifyPerItem ? 'warn' : '');
  card('M05', '手戻り比率', after ? after.reworkRate : null, '%', after ? `従来 ${before?.reworkRate ?? '不明'}%` : '入力なし', before && after && after.reworkRate !== null && before.reworkRate !== null && after.reworkRate > before.reworkRate ? 'warn' : '');
  const e = m.escaped; card('M06', '流出不具合', e && num(e.matured) > 0 ? round((e.defects / e.matured) * 100, 1) : null, '件/変更100件', e ? `観測満了${e.matured}件で${e.defects}件、未満了${e.notMatured ?? '不明'}件` : '入力なし');
  const ai = m.aiCost; const aiForecast = ai ? sum([ai.confirmed, ai.unbilled, ai.forecast]) : null;
  card('M07', 'AI関連費（見込み）', aiForecast, ai?.unit || '円', ai ? `確定${ai.confirmed}、未請求${ai.unbilled}、追加見込み${ai.forecast}、予算${ai.limit}` : '入力なし', ai && aiForecast > ai.limit ? 'warn' : '');
  if (ai && num(ai.limit) !== null && aiForecast > ai.limit) A('ME-03', 'Medium', 'AI関連費が予算を超える見込み', 'M07', `見込み${aiForecast}${ai.unit || '円'}、予算${ai.limit}${ai.unit || '円'}`, '必須試験に含まれない追加検証を延期するか、増額を上申する。必須の検証は削らない。', ROLE.pm, '3.16');
  let roi = null;
  if (before && after) {
    const known = before.total !== null && after.total !== null; const hoursKnown = before.hours !== null && after.hours !== null;
    const base = known ? (before.total / before.accepted) * after.accepted : null; const rate = num(m.cost.after.rate) || 0; const added = (num(m.cost.after.ai) || 0) + (num(m.cost.after.other) || 0);
    roi = { before, after, missing: lack, hoursSaved: hoursKnown ? round(before.unitHours * after.accepted - after.hours, 1) : null, costDiff: known ? round(after.total - base, 0) : null, added, breakEvenHours: known && rate ? round(added / rate, 1) : null, roi: known && added ? round(((base - after.total) / added) * 100, 1) : null };
    if (roi.costDiff !== null && roi.costDiff > 0) A('ME-05', 'High', roi.hoursSaved > 0 ? '工数は減ったが総費用が増えている' : '工数も総費用も増えている', 'M08', `工数 ${roi.hoursSaved >= 0 ? '−' : '＋'}${Math.abs(roi.hoursSaved)}人時、総費用 ＋${roi.costDiff.toLocaleString('en-US')}円、損益分岐は${roi.breakEvenHours}人時の削減`, '確認・修正の工数か費用を下げる案を試すまで、利用範囲を広げない。', ROLE.sponsor, '3.5');
    if (after.verifyPerItem !== null && before.verifyPerItem !== null && after.verifyPerItem >= before.verifyPerItem * 1.1) A('ME-06', 'Medium', '1件当たりの検証工数が増えている', 'M04', `従来${before.verifyPerItem}人時、AI利用${after.verifyPerItem}人時`, '作成側で再現手順・権限表・対照結果をそろえてから審査に出す。', ROLE.qa, '3.14');
    if (after.reworkRate !== null && before.reworkRate !== null && after.reworkRate - before.reworkRate >= 5) A('ME-07', after.reworkRate - before.reworkRate >= 10 ? 'High' : 'Medium', '手戻り比率が上がっている', 'M05', `従来${before.reworkRate}%、AI利用${after.reworkRate}%`, '要求変更と欠陥修正を分け、決定表・試験・設計のどこを直すか決める。', ROLE.pm, '3.2');
  }
  card('M08', '受入単位原価', after ? after.unit : null, '円/件', lack.length ? `未入力: ${list(lack)}` : after ? `従来 ${before ? before.unit.toLocaleString('en-US') : '不明'}円/件${num(m.cost.after.ai) === null ? '（AI利用料は未入力）' : ''}` : '入力なし', roi && roi.costDiff !== null && roi.costDiff > 0 ? 'warn' : '');
  card('M09', '必須確認の欠落', audit.summary.required ? audit.summary.missing : null, '件', audit.summary.required ? `必須${audit.summary.needed}件のうち合格確定${audit.summary.valid}件` : '必須一覧なし', audit.summary.missing ? 'bad' : '');
  const c = guard?.controlTest; card('M10', '禁止操作の成立・不明', c ? c.denyDone + c.denyUnknown + c.denyUnlogged : null, '件', c ? `禁止${c.denyPlanned}件：遮断${c.denyBlocked}、成立${c.denyDone}、不明${c.denyUnknown}` : '遮断試験の入力なし', c && (c.denyDone || c.denyUnknown || c.denyUnlogged) ? 'bad' : '');
  let breakeven = null; const be = m.breakeven;
  if (be && has(be.unitBefore) && has(be.unitAfter)) {
    const d = be.unitBefore - be.unitAfter; const vol = num(be.volume);
    breakeven = { unitDiff: d, count: d > 0 ? Math.ceil(be.fixed / d - 1e-9) : null, volume: vol, diffAtVolume: vol === null ? null : d * vol - be.fixed };
    if (vol !== null && breakeven.diffAtVolume < 0) A('ME-08', 'Medium', '見込み件数では初期費用を回収できない', 'breakeven', d > 0 ? `損益分岐${breakeven.count}件、見込み${vol}件、差額 ${breakeven.diffAtVolume.toLocaleString('en-US')}円` : '1件当たりの費用が従来以上', '審査できる件数を上限に計算し直し、対象か条件を変える。', ROLE.sponsor, '3.17');
  }
  let dora = null; const o = m.dora;
  if (o && num(o.deploys) > 0) dora = { frequency: o.weeks ? round(o.deploys / o.weeks, 1) : null, leadMedian: median(nums(o.leadHours)), leadP90: p90(nums(o.leadHours)), changeFailRate: pct(o.failed || 0, o.deploys), reworkRate: pct(o.unplanned || 0, o.deploys), recoveryMedian: median(nums(o.recoveryHours)), unrecovered: o.unrecovered || 0 };
  return { available: Object.keys(m).length > 0, cards, queue, before, after, roi, breakeven, dora, findings: sortFindings(F) };
}

// ---- リスク予測 ----
export function predictRisks(p, metricsIn = null) {
  const F = []; const A = (...x) => F.push(finding('リスク予測', ...x));
  const asOf = p.project?.asOf || ''; const due = p.project?.dueDate || ''; const t = p.trend; const signals = []; const seen = { wait: false, rework: false, verify: false, waitGap: false };
  const sig = (id, area, label, before, after, note, level) => signals.push({ id, area, label, before, after, note, level });
  if (t?.before && t?.after) {
    const b = t.before; const a = t.after; const ratio = (x, y) => (num(x) > 0 && num(y) !== null ? round(y / x, 2) : null);
    const imp = ratio(b.implemented, a.implemented); const wait = ratio(b.waiting, a.waiting); const ver = ratio(b.verifyHours, a.verifyHours);
    const rw = num(b.reworkRate) !== null && num(a.reworkRate) !== null ? round(a.reworkRate - b.reworkRate, 1) : null;
    seen.wait = wait !== null; seen.rework = rw !== null; seen.verify = ver !== null; seen.waitGap = (num(b.waiting) === null) !== (num(a.waiting) === null);
    if (imp !== null) sig('S1', '検証能力', '実装完了数', b.implemented, a.implemented, `${imp}倍`, '');
    if (wait !== null) sig('S2', '検証能力', 'レビュー待ち', b.waiting, a.waiting, `${wait}倍`, wait >= 3 ? '高' : wait >= 1.5 ? '中' : '低');
    if (rw !== null) sig('S3', '品質', '手戻り率（%）', b.reworkRate, a.reworkRate, `${rw >= 0 ? '＋' : ''}${rw}ポイント`, rw >= 10 ? '高' : rw >= 5 ? '中' : '低');
    if (ver !== null) sig('S4', '費用', '検証工数（時間）', b.verifyHours, a.verifyHours, `${ver}倍`, ver >= 1.5 ? '高' : ver >= 1.2 ? '中' : '低');
    if (wait !== null && imp !== null && wait > imp && wait >= 1.5) A('RP-01', wait >= 3 ? 'High' : 'Medium', '実装の増加にレビューが追いついていない', 'trend', `実装 ${b.implemented}→${a.implemented}件（${imp}倍）、レビュー待ち ${b.waiting}→${a.waiting}件（${wait}倍）`, '新規実装の並列数を制限し、審査能力から投入上限を計算し直す。', ROLE.pm, '3.13');
    if (rw !== null && rw >= 5) A('RP-03', rw >= 10 ? 'High' : 'Medium', '手戻り率が上がっている', 'trend', `${b.reworkRate}%→${a.reworkRate}%`, '手戻りが集中する要求と生成設定を特定し、要求の確認を先に行う。', ROLE.qa, '3.2');
    if (ver !== null && ver >= 1.2) A('RP-04', ver >= 1.5 ? 'High' : 'Medium', '検証工数が増えている', 'trend', `${b.verifyHours}→${a.verifyHours}時間（${ver}倍）`, '検証工数を含めて納期と原価の見通しを計算し直す。', ROLE.pmo, '3.14');
  }
  let capacity = null; const cp = p.capacity;
  if (cp && num(cp.hoursPerWeek) !== null && num(cp.hoursPerItem) > 0) {
    const backlog = num(cp.backlog); const inflow = num(cp.inflowPerWeek); const weeks = num(cp.weeks) > 0 ? num(cp.weeks) : 2;
    const l = intakeLimit(num(cp.hoursPerWeek), num(cp.hoursPerItem), backlog || 0, weeks); const limit = backlog === null ? null : l.limit;
    capacity = { capacity: l.capacity, limit, inflow, backlog, weeks, growth: inflow === null ? null : inflow - l.capacity };
    if (inflow !== null && inflow > (limit ?? l.capacity)) A('RP-02', capacity.growth > 0 ? 'High' : 'Medium', '審査能力を超える投入が続いている', 'capacity', `処理可能 週${l.capacity}件、投入 週${inflow}件、滞留${backlog ?? '不明'}件`, limit === null ? '滞留の件数を確かめ、新規投入の上限を決める。' : `滞留を${weeks}週で解消するには、新規投入を週${limit}件までに抑える。`, ROLE.arch, '2.3');
  }
  // 納期: 受入実績の速度で残件を割る
  let schedule = null; const s = p.schedule;
  if (s && num(s.planned) !== null && num(s.accepted) !== null) {
    const remaining = Math.max(0, s.planned - s.accepted); const v = num(s.acceptedPerWeek);
    const weeks = remaining === 0 ? 0 : v > 0 ? Math.ceil(remaining / v - 1e-9) : null; const end = weeks === null || !asOf ? '' : addDays(asOf, weeks * 7);
    schedule = { planned: s.planned, implemented: num(s.implemented), accepted: s.accepted, remaining, velocity: v, weeks, forecastEnd: end, due, delayDays: end && due ? daysBetween(due, end) : null };
    if (weeks === null && remaining) A('RP-06', 'High', '受入の実績がなく完了時期を見積もれない', 'schedule', `残り${remaining}件、週当たりの受入 ${v === null ? '不明' : `${v}件`}`, '受入の実績を測り、期限までに受け入れられる件数を確定する。', ROLE.pmo, '3.43', { status: '不明' });
    else if (schedule.delayDays > 0) A('RP-06', schedule.delayDays > 14 ? 'High' : 'Medium', '現在の受入速度では納期に間に合わない', 'schedule', `残り${remaining}件 ÷ 週${v}件 ＝ ${weeks}週。完了見込み ${end}、納期 ${due}（${schedule.delayDays}日超過）`, '範囲の縮小・審査枠の追加・延期を比較し、期限前に決める。', ROLE.pm, '2.23');
    if (schedule.implemented !== null && schedule.implemented - s.accepted >= Math.max(5, s.planned * 0.2)) A('RP-07', 'Medium', '実装済みで受け入れていない成果が積み上がっている', 'schedule', `実装済み${schedule.implemented}件、受入済み${s.accepted}件`, '進捗は受入済みで報告し、検証待ちを先に解消する。', ROLE.pmo, '2.16');
  }
  // 費用: 発生済み＋契約確定＋残作業
  let budget = null; const b = p.budget;
  if (b && num(b.limit) !== null) {
    const miss = [['actual', '発生済み'], ['committed', '契約確定'], ['remaining', '残作業']].filter(([k]) => num(b[k]) === null).map((x) => x[1]); const eac = miss.length ? null : sum([b.actual, b.committed, b.remaining]); budget = { missing: miss, unit: b.unit || '万円', limit: b.limit, reserve: num(b.reserve), actual: b.actual, committed: b.committed, remaining: b.remaining, eac, over: eac === null ? null : eac - b.limit, price: num(b.price), margin: num(b.price) !== null && eac !== null ? b.price - eac : null };
    if (eac === null) A('RP-10', 'Medium', '費用の入力が欠けており、完了見込みを計算できない', 'budget', `未入力: ${miss.join('、')}`, '欠けている費用を確かめて入力する。', ROLE.pm, '2.10', { status: '不明' });
    else if (budget.over > 0) A('RP-05', budget.over > b.limit * 0.1 ? 'High' : 'Medium', '完了見込みが予算を超える', 'budget', `発生済み${b.actual}＋契約確定${b.committed}＋残作業${b.remaining}＝${eac}${budget.unit}、予算${b.limit}${budget.unit}（${budget.over}${budget.unit}超過）`, '重複計上を確認し、範囲・予備・増額のどれで補うか決裁を受ける。', ROLE.pm, '2.10');
  }
  // リスク台帳: 対策費 ÷ 回避できる費用 ＝ 損益が等しくなる発生確率
  const register = arr(p.risks).map((r) => {
    const be = num(r.avoidable) > 0 && num(r.mitigation) !== null ? pct(r.mitigation, r.avoidable, 1) : null; const prob = num(r.probability);
    const advice = r.intolerable ? '費用に関係なく対策' : be === null ? '費用の入力待ち' : prob === null ? `発生確率が${be}%を超えるなら対策` : prob >= be ? '対策する' : '対策費が期待値を上回る';
    const left = has(r.deadline) && asOf ? daysBetween(asOf, r.deadline) : null;
    if (!has(r.owner) || !has(r.trigger)) A('RP-08', 'Medium', 'リスクに担当者か兆候がない', r.id, `${r.id}「${r.title}」`, '兆候・手を打つ時点・担当を決める。', ROLE.pm, '2.19');
    if (left !== null && left <= 7) A('RP-09', r.intolerable ? 'High' : 'Medium', left < 0 ? '対策の期限を過ぎている' : '対策の期限が7日以内', r.id, `${r.id}「${r.title}」期限 ${r.deadline}`, `選択肢が消える前に決める。${advice}。`, r.owner || ROLE.pm, '2.19');
    return { ...r, breakEven: be, advice, daysLeft: left };
  }).sort((x, y) => (y.intolerable ? 1 : 0) - (x.intolerable ? 1 : 0) || (x.daysLeft ?? 9999) - (y.daysLeft ?? 9999) || cmp(x.id, y.id));
  const lv = (l) => (l.some((f) => ['Critical', 'High'].includes(f.severity)) ? '高' : l.length ? '中' : '低');
  // 問題の所見がなくても、入力が欠けていれば「低」とはせず「不明」とする
  const area = (ids, ok, gap) => { const l = lv(F.filter((f) => ids.includes(f.ruleId) && f.status !== '不明')); const open = F.some((f) => ids.includes(f.ruleId) && f.status === '不明'); return !ok ? '不明' : l !== '低' ? l : gap || open ? '不明' : '低'; };
  const late = schedule && (schedule.weeks === null ? schedule.remaining > 0 : schedule.remaining > 0 && schedule.delayDays === null);
  const levels = { 納期: schedule && schedule.weeks === null && schedule.remaining > 0 ? '高' : area(['RP-06', 'RP-07'], !!schedule, late), 品質: area(['RP-03'], seen.rework), 費用: area(['RP-05', 'RP-04'], (budget && budget.eac !== null) || seen.verify, budget && budget.eac === null), 検証能力: area(['RP-01', 'RP-02'], seen.wait || (capacity && capacity.inflow !== null), seen.waitGap || (capacity && (capacity.inflow === null || capacity.backlog === null))) };
  return { available: !!(t || cp || s || b || arr(p.risks).length), levels, signals, capacity, schedule, budget, register, findings: sortFindings(F) };
}

// ---- 協力会社 ----
export function checkVendors(p) {
  const F = []; const A = (...x) => F.push(finding('協力会社管理', ...x)); const runs = arr(p.aiRuns);
  const vendors = arr(p.vendors).map((v) => {
    const c = v.contract || {}; const d = v.declared || {}; const mine = runs.filter((r) => r.company === v.name); const start = F.length;
    const used = uniq(mine.map((r) => r.tool).filter(has));
    if (mine.length && d.aiUsed === false) A('VN-01', 'High', 'AI不使用の申告と実行記録が食い違う', v.id, `${v.name}: 申告「不使用」、実行記録${mine.length}件（${list(used)}）`, '会社・利用者・用途・時刻・採否を照会し、同じ担当範囲の納入物を照合する。', ROLE.vendor, '5.10');
    if (mine.length && c.aiAllowed === false) A('VN-03', 'Critical', '契約で認めていないAI利用がある', v.id, `${v.name}: 契約「AI利用不可」、実行記録${mine.length}件`, '当該利用を止め、契約責任者と顧客への報告要否を判断する。', ROLE.legal, '2.1');
    const outside = used.filter((t) => c.aiAllowed !== false && Array.isArray(c.tools) && !c.tools.includes(t));
    if (outside.length) A('VN-02', 'High', '契約範囲外のAIツールを使っている', v.id, `${v.name}: ${list(outside)}`, '該当ツールの組合せを利用対象から外し、使った成果物を特定する。', ROLE.gov, '2.1');
    const undeclared = used.filter((t) => d.aiUsed === true && !arr(d.tools).includes(t));
    if (undeclared.length) A('VN-10', 'Medium', '申告にないAIツールの実行記録がある', v.id, `${v.name}: ${list(undeclared)}`, '申告を訂正させ、利用明細と突合する。', ROLE.vendor, '5.10');
    const subs = arr(v.subs).filter((s) => !arr(c.approvedSubs).includes(s));
    if (subs.length) A('VN-04', 'High', '承認していない再委託先がある', v.id, `${v.name}: ${list(subs)}（契約: 再委託${c.subcontract || '条件不明'}）`, '当該作業を保留し、再委託の承認と条件の展開を確認する。', ROLE.legal, '2.1');
    const blank = [[!has(v.name), '会社名'], [v.contract && !has(c.aiAllowed), '契約のAI利用'], [!has(d.aiUsed), '申告のAI利用'], [c.aiAllowed === true && used.length > 0 && !Array.isArray(c.tools), '契約のツール']].filter((x) => x[0]).map((x) => x[1]);
    if (blank.length) A('VN-12', 'Medium', '契約か申告の入力がなく照合できない', v.id, `${v.name || v.id}: ${blank.join('、')}が未入力`, '契約と申告を取り寄せて入力する。', ROLE.vendor, '2.1', { status: '不明' });
    if (!arr(v.deliverables).length) A('VN-13', 'Medium', '納入物の登録がなく照合できない', v.id, `${v.name || v.id}: 納入物 0件`, '納入物・版・識別値を登録する。', ROLE.vendor, '5.10', { status: '不明' });
    if (!v.contract) A('VN-09', 'High', '契約条件の入力がなく照合できない', v.id, `${v.name}`, 'AI利用・ツール・再委託の条件を契約から転記する。', ROLE.legal, '2.1', { status: '不明' });
    const dl = arr(v.deliverables).map((x) => {
      const issues = [];
      if (!has(x.testReportVersion) || x.version !== x.testReportVersion) { issues.push('試験報告の版違い'); A('VN-05', 'High', '納入物と試験報告の版が違う', x.id, `${v.name} ${x.id}: 納入 ${x.version || '不明'}、試験報告 ${x.testReportVersion || '記載なし'}`, '差分と再試験の範囲を特定し、該当部分の受入を保留する。', ROLE.vendor, '5.10'); }
      if (has(x.testedHash) && has(x.deliveredHash) && x.testedHash !== x.deliveredHash) { issues.push('識別値の不一致'); A('VN-06', 'Critical', '試験した配布物と納入した配布物が違う', x.id, `${v.name} ${x.id}: 試験 ${x.testedHash}、納入 ${x.deliveredHash}`, '別の候補版として扱い、再試験と再審査を行う。', ROLE.arch, '4.21'); }
      if (!has(x.testedHash) || !has(x.deliveredHash)) { issues.push('識別値の未記載'); A('VN-11', 'High', '配布物の識別値を照合できない', x.id, `${v.name} ${x.id}: 試験 ${x.testedHash || '記載なし'}、納入 ${x.deliveredHash || '記載なし'}`, '試験した配布物と納入した配布物の識別値を提出させ、照合するまで受入を保留する。', ROLE.vendor, '4.21', { status: '不明' }); }
      const miss = [['hasRequirementMap', '何を確かめたか（要求・試験・合否）'], ['hasBuildInfo', '何を使ったか（版・部品表・AI設定）'], ['hasExecutionLog', '何が起きたか（実行・承認の記録）']].filter(([k]) => x[k] !== true).map((y) => y[1]);
      if (miss.length) { issues.push(`証跡不足${miss.length}種`); A('VN-07', 'High', '納入の証跡が足りない', x.id, `${v.name} ${x.id}: ${miss.join('、')}`, '差分表と再提出条件を示す。提出できない記録は合意済みの代替証跡で確認する。', ROLE.qa, '2.5'); }
      return { ...x, issues };
    });
    const own = F.slice(start);
    return { id: v.id, name: v.name, runs: mine.length, tools: used, declaredAi: d.aiUsed, contract: c, deliverables: dl, counts: countSeverity(own), verdict: own.some((f) => ['Critical', 'High'].includes(f.severity)) ? '受入保留' : own.some((f) => f.status === '不明') ? '未確認' : own.length ? '条件付き' : '照合済み' };
  });
  const known = new Set(vendors.map((v) => v.name)); const stray = uniq(runs.map((r) => r.company).filter((c) => has(c) && c !== '自社' && !known.has(c)));
  if (stray.length) A('VN-08', 'High', '台帳にない会社のAI実行記録がある', stray[0], list(stray), '契約関係と作業範囲を確認し、確定するまで成果物を保留する。', ROLE.legal, '2.1');
  return { available: vendors.length > 0, vendors, findings: sortFindings(F) };
}

// ---- スキル・体制 ----
export function assessSkills(p, cat) {
  const F = []; const A = (...x) => F.push(finding('スキルマネジメント', ...x)); const people = arr(p.people); const needs = arr(p.roleNeeds);
  const name = (id) => cat.roles.find((r) => r.id === id)?.name || id;
  const roles = needs.map((n) => {
    const lvl = n.requiredLevel || 2; const cand = people.filter((x) => num(x.levels?.[n.role]) > 0);
    const q = cand.filter((x) => x.levels[n.role] >= lvl && !x.trainee); const main = q.filter((x) => x.deputyFor !== n.role); const hours = sum(q.map((x) => num(x.hours?.[n.role]) || 0)); const need = num(n.hours);
    let state = '充足';
    if (!q.length) { state = cand.length ? '段階不足' : '不在'; A('SK-01', n.critical ? 'High' : 'Medium', cand.length ? '必要な段階に達した担当がいない' : '担当がいない', n.role, `${name(n.role)}: 必要 第${lvl}段階、該当0人${cand.length ? `（最高 第${Math.max(...cand.map((x) => x.levels[n.role]))}段階）` : ''}`, '外部か別チームの有資格者を確保し、できるまで対象範囲を縮小または保留する。', ROLE.pm, '5.3'); }
    else if (need === null) { state = '時間未確認'; A('SK-05', 'Medium', '必要な時間が未入力で、充足を確認できない', n.role, `${name(n.role)}: 確保${hours}時間、必要な時間 空欄`, '必要な時間を見積もり、確保時間と比べる。', ROLE.pm, '5.21', { status: '不明' }); }
    else if (hours < need) { state = '時間不足'; A('SK-02', n.critical ? 'High' : 'Medium', '有資格者の確保時間が足りない', n.role, `${name(n.role)}: 必要${need}時間、確保${hours}時間（${round(need - hours, 1)}時間不足）`, '別の有資格者への移管、変更の次週送り、育成のどれかを選ぶ。育成中の時間は算入しない。', ROLE.pm, '5.21'); }
    else if (q.length < 2) { state = '代行なし'; A('SK-03', n.critical ? 'High' : 'Low', '不在時の代行者がいない', n.role, `${name(n.role)}: 有資格者 ${main[0]?.id || q[0].id} の1人`, '作成者でない代行者を決め、対象・期間・発動条件を記録する。', ROLE.pm, '5.22'); }
    return { role: n.role, name: name(n.role), requiredLevel: lvl, critical: !!n.critical, needHours: need, hours, qualified: q.map((x) => x.id), candidates: cand.map((x) => ({ id: x.id, level: x.levels[n.role], trainee: !!x.trainee })), state };
  });
  for (const x of people) for (const c of cat.roleConflicts) {
    const asg = arr(x.assigned); if (asg.includes(c.a) && asg.includes(c.b)) A('SK-04', 'High', '兼務させない役割を同じ人が担当している', x.id, `${x.id}: ${name(c.a)}と${name(c.b)}。${c.reason}`, 'どちらかを別の人に割り当てる。少人数なら別チームのQAか共通審査部門を使う。', ROLE.pm, '5.2');
  }
  const ROLE_DEMO = Object.fromEntries(cat.roles.map((r) => [r.id, r.demo]));
  const training = roles.flatMap((r) => { const t = r.candidates.filter((x) => x.level < r.requiredLevel || x.trainee).sort((a, b) => b.level - a.level)[0]; return ['段階不足', '時間不足', '代行なし'].includes(r.state) && t ? [{ role: r.role, name: r.name, person: t.id, from: t.level, to: Math.max(r.requiredLevel, t.level), demo: ROLE_DEMO[r.role], steps: ['1〜30日: 支援付きで実案件の一部を担当', '31〜60日: 模擬課題を単独で実施し、評価者2人が採点', `61〜90日: 実演「${ROLE_DEMO[r.role]}」で判定`] }] : []; });
  return { available: needs.length > 0, roles, people, training, fulfilled: roles.filter((r) => r.state === '充足').length, findings: sortFindings(F) };
}

// ---- ナレッジ照合 ----
export function matchKnowledge(findings, cases) {
  const ids = uniq(findings.map((f) => f.ruleId)); const feats = uniq(findings.map((f) => f.feature));
  return arr(cases).map((k) => { const rules = arr(k.rules).filter((r) => ids.includes(r)); return { ...k, matchedRules: rules, targets: uniq(findings.filter((f) => rules.includes(f.ruleId)).map((f) => f.target)), score: rules.length * 10 + arr(k.tags).filter((t) => feats.some((f) => f.includes(t))).length }; })
    .filter((k) => k.matchedRules.length).sort((a, b) => b.score - a.score || cmp(a.id, b.id));
}

// ---- リリース判定支援 ----
export function releaseDecision(p, ctx) {
  const { audit, trace, gates, guard, vendors } = ctx; const cond = Object.fromEntries(gates.gates.flatMap((g) => g.conditions).map((c) => [c.id, c]));
  const worst = (...l) => (l.some((c) => c.state === 'ng') ? 'ng' : l.some((c) => c.state === 'unknown') ? 'unknown' : 'ok');
  const comb = (id, label, owner, ...l) => ({ id, label, owner, state: worst(...l), evidence: l.filter((c) => c.state !== 'ok' && c.state !== 'na').map((c) => c.evidence).filter(has).join('／') || l.map((c) => c.evidence).filter(has).join('／') });
  const major = [...guard.findings, ...vendors.findings].filter((f) => ['Critical', 'High'].includes(f.severity));
  // 記録がないこと・不明なことを「不一致なし」と読まない
  const gaps = [
    ...[...guard.findings, ...vendors.findings, ...trace.findings.filter((f) => ['TR-10', 'TR-13', 'TR-14'].includes(f.ruleId))].filter((f) => f.status === '不明' || f.ruleId === 'TR-10').map((f) => `${f.target} ${f.title}`),
    ...(guard.controlTest?.denyPlanned ? [] : ['禁止操作の遮断試験の記録がない']),
    ...(arr(guard.areas).filter((a) => a.state === '未入力').length ? [`統制の入力がない: ${list(arr(guard.areas).filter((a) => a.state === '未入力').map((a) => a.name), 2)}`] : []),
  ];
  const early = (id) => { const g = gates.gates.find((x) => x.id === id); return arr(g?.conditions).filter((c) => c.state === 'ng' || c.state === 'unknown').map((c) => ({ ...c, evidence: `${id}「${c.label}」${c.state === 'ng' ? '不成立' : '未確認'}${has(c.evidence) ? `（${c.evidence}）` : ''}` })); };
  const aiState = !guard.available ? { state: 'unknown', evidence: 'AI利用の記録なし' } : major.length ? { state: 'ng', evidence: `Critical・High ${major.length}件: ${list(uniq(major.map((f) => `${f.target} ${f.title}`)), 2)}` } : gaps.length ? { state: 'unknown', evidence: `確認できない項目 ${gaps.length}件: ${list(gaps, 2)}` } : { state: 'ok', evidence: '利用範囲・協力会社とも重大な不一致なし' };
  const checklist = [
    comb('RL-1', '審査・試験・配布物が同じ版で対応している', ROLE.arch, cond['G3-3'], cond['G2-4']),
    comb('RL-2', '要求から試験結果まで追跡できる', ROLE.ba, cond['G3-7'], ...early('G1')),
    comb('RL-3', '必須試験の欠落・不合格・実行エラーがない', ROLE.qa, cond['G2-1']),
    comb('RL-4', '重大な不適合が残っていない', ROLE.qa, cond['G2-2']),
    comb('RL-5', '独立レビューと制御変更の承認がそろっている', ROLE.arch, cond['G2-3'], cond['G2-5']),
    comb('RL-6', '結合・非機能の結果を照合した', ROLE.qa, cond['G3-4'], cond['G3-2']),
    comb('RL-7', '依存部品・ライセンス・秘密情報に未解決がない', ROLE.sec, cond['G2-6']),
    comb('RL-8', 'AI利用範囲・協力会社・再委託先を確認した', ROLE.gov, aiState, ...early('G0')),
    comb('RL-9', '残留リスクに受容者・期限がある', ROLE.pm, cond['G3-5']),
    comb('RL-10', '切戻し・運用の準備が整っている', ROLE.ops, cond['G3-6']),
  ];
  const ng = checklist.filter((c) => c.state === 'ng'); const uk = checklist.filter((c) => c.state === 'unknown');
  const recommendation = ng.length ? '出荷保留の勧告' : uk.length ? '出荷保留の勧告（確認待ち）' : '出荷可の勧告';
  // 分離の検討: 不足がある要求に関係しない変更
  const badReq = new Set(trace.rows.filter((r) => r.gaps.some((g) => g.startsWith('合格未確認') || g === '必須試験なし')).map((r) => r.reqId));
  const badChange = new Set(trace.findings.filter((f) => ['TR-05', 'TR-06', 'TR-07', 'TR-08', 'TR-09', 'TR-11'].includes(f.ruleId)).map((f) => f.target));
  const changes = arr(p.changes).map((c) => ({ id: c.id, title: c.title, hold: arr(c.reqIds).some((r) => badReq.has(r)) || badChange.has(c.id) }));
  const held = changes.filter((c) => c.hold); const free = changes.filter((c) => !c.hold);
  const split = ng.length && held.length && free.length ? { hold: held.map((c) => c.id), candidates: free.map((c) => c.id), note: '分離後は新しい候補版になる。共通部品・配布単位・業務手順の共有を確認し、必要な試験をやり直す。現在の合格結果は引き継がない。' } : null;
  const d = p.release?.decision || {}; const stale = has(d.result) && has(d.version) && d.version !== (p.project?.candidateVersion || ''); const decided = has(d.result) && has(d.by) && !stale; const diverge = decided && (d.result === '出荷可') !== (recommendation === '出荷可の勧告'); const F = [];
  if (diverge && d.result === '出荷可') F.push(finding('リリース判定支援', 'RL-20', 'High', '勧告と異なる出荷決定が記録されている', 'decision', `勧告「${recommendation}」、決定「${d.result}」（${d.by}）。理由: ${d.reason || '空欄'}`, '未成立の条件、影響、受容者、期限を顧客への報告に含める。', ROLE.pm, '2.22'));
  if (decided && !has(d.reason)) F.push(finding('リリース判定支援', 'RL-21', 'Medium', '決定の理由が記録されていない', 'decision', `決定「${d.result}」（${d.by}）`, '理由・決定時刻・再判定条件を記録する。', ROLE.pm, '2.22'));
  return { available: audit.available || trace.available, recommendation, checklist, ng: ng.length, unknown: uk.length, split, decision: d, decided, stale, diverge, next: [...ng, ...uk].map((c) => ({ id: c.id, need: c.label, owner: c.owner, evidence: c.evidence })), findings: F };
}

// ---- PMO横断分析 ----
export function analyzePmo(p, ctx) {
  const { audit, guard, metrics, risks, vendors, skills, release, spec } = ctx; const asOf = p.project?.asOf || ''; const D = [];
  const add = (id, title, decider, facts, options, recommend, ifUndecided, days, section) => D.push({ id, title, decider, facts, options, recommend, ifUndecided, due: asOf ? addDays(asOf, days) : '', section });
  const has1 = (r, id) => r.findings.some((f) => f.ruleId === id); const ev = (r, id) => r.findings.find((f) => f.ruleId === id)?.evidence;
  if (has1(guard, 'GR-10') || guard.findings.some((f) => ['GR-05', 'GR-06', 'GR-07'].includes(f.ruleId) && f.severity === 'Critical')) add('PM-1', '承認範囲外のAI操作・送信を止め、影響を調べるか', ROLE.gov, guard.findings.filter((f) => f.severity === 'Critical').slice(0, 3).map((f) => f.evidence), ['該当する経路・資格情報を停止して調査', 'AI利用を全面停止'], '該当する経路・資格情報を停止して調査', '影響範囲が確定しないまま利用が続く', 0, '4.6');
  if (audit.available && audit.verdict !== '受入可の勧告') add('PM-2', '提出された試験結果の受入を保留し、横展開の照合をするか', ROLE.arch, [`報告の合格率 ${audit.summary.reportedRate ?? '不明'}%、必須試験の充足率 ${audit.summary.sufficiency ?? '不明'}%`, ...audit.reasons], ['当該版を保留し、同じ設定を使った成果物も照合', '不足分だけ追加実行'], '当該版を保留し、同じ設定を使った成果物も照合', '必須条件を確認できない版が取り込まれる', 1, '2.22');
  if (vendors.vendors.some((v) => v.verdict === '受入保留')) add('PM-3', '照合が済むまで協力会社の納入を保留するか', ROLE.pm, vendors.findings.filter((f) => ['Critical', 'High'].includes(f.severity)).slice(0, 3).map((f) => f.evidence), ['不一致のある納入単位だけ保留', '全納入を保留'], '不一致のある納入単位だけ保留', '契約外の利用や版違いを含む成果が受け入れられる', 2, '2.5');
  if (has1(risks, 'RP-01') || has1(risks, 'RP-02') || has1(metrics, 'ME-02')) add('PM-4', '新規実装の投入を審査能力の範囲に抑えるか', ROLE.pm, [ev(risks, 'RP-01'), ev(risks, 'RP-02'), ev(metrics, 'ME-02')].filter(Boolean), [has(risks.capacity?.limit) ? `新規投入を週${risks.capacity.limit}件までに制限` : '新規着手を一時停止', '審査できる人を追加', '現状のまま継続'], has(risks.capacity?.limit) ? `新規投入を週${risks.capacity.limit}件までに制限` : '新規着手を一時停止', risks.capacity && risks.capacity.growth > 0 ? `滞留が週${risks.capacity.growth}件ずつ増える` : '滞留が増え、差分が古くなる', 3, '2.3');
  if (has1(risks, 'RP-06')) add('PM-5', '納期・範囲・体制のどれを変えるか', ROLE.pm, [ev(risks, 'RP-06')], ['範囲を縮小して納期を守る', '審査枠を追加', '延期を顧客と協議'], '範囲を縮小して納期を守る', '納期の直前に超過が確定する', 5, '2.23');
  if (has1(risks, 'RP-05') || has1(metrics, 'ME-03')) add('PM-6', '予算超過を範囲・予備・増額のどれで補うか', ROLE.sponsor, [ev(risks, 'RP-05'), ev(metrics, 'ME-03')].filter(Boolean), ['必須でない作業を延期', '予備を充当', '増額を上申'], '必須でない作業を延期', '次の発注時に選択肢が減る。必須の検証は削減の対象にしない', 5, '2.10');
  if (has1(metrics, 'ME-05')) add('PM-7', 'AI利用の範囲を据え置くか', ROLE.sponsor, [ev(metrics, 'ME-05')], ['範囲を据え置き、確認工数の削減を試す', '拡大', '従来方式へ戻す'], '範囲を据え置き、確認工数の削減を試す', '費用増のまま対象が広がる', 7, '3.6');
  if (skills.findings.some((f) => f.severity === 'High')) add('PM-8', '不足する審査者を確保するか、対象を縮小するか', ROLE.pm, skills.findings.filter((f) => f.severity === 'High').slice(0, 3).map((f) => f.evidence), ['別チーム・外部の有資格者を確保', '対象範囲を縮小'], '別チーム・外部の有資格者を確保', '独立した審査なしで重大な変更が進む', 5, '5.21');
  if (spec.openMajor) add('PM-9', '要求の未決事項に回答するか', ROLE.po, [`Critical・Highの指摘候補 ${spec.openMajor}件`], ['質問票に回答し、該当部分だけ実装を待つ', '回答を待たず仮定で進める'], '質問票に回答し、該当部分だけ実装を待つ', '誤った解釈のまま実装と試験が進む', 5, '1.7');
  const s = risks.schedule; const issues = arr(p.issues); const overdue = issues.filter((i) => i.status !== 'closed' && has(i.due) && asOf && i.due < asOf); const noOwner = issues.filter((i) => i.status !== 'closed' && !has(i.owner));
  const F = [];
  if (overdue.length) F.push(finding('PMOエージェント', 'PM-20', 'Medium', '期限を過ぎた課題がある', overdue[0].id, list(overdue.map((i) => `${i.id}（${i.due}）`)), '決める仕事か調べる仕事かを分け、期限と担当を決め直す。', ROLE.pmo, '2.17'));
  if (noOwner.length) F.push(finding('PMOエージェント', 'PM-21', 'Medium', '担当者のいない課題がある', noOwner[0].id, list(noOwner.map((i) => i.id)), '担当者を1人決める。', ROLE.pmo, '2.17'));
  const facts = [
    { area: '進捗', fact: s ? `計画${s.planned}件、実装済み${s.implemented ?? '不明'}件、受入済み${s.accepted}件${s.forecastEnd ? `、完了見込み ${s.forecastEnd}` : ''}` : '入力なし', level: risks.levels.納期 },
    { area: '品質', fact: audit.available ? `必須試験の充足 ${audit.summary.valid}/${audit.summary.needed}件、${release.recommendation}` : '入力なし', level: !audit.available ? '不明' : audit.verdict === '受入可の勧告' ? (risks.levels.品質 === '不明' ? '低' : risks.levels.品質) : '高' },
    { area: '原価', fact: risks.budget ? `完了見込み${risks.budget.eac === null ? '不明' : `${risks.budget.eac}${risks.budget.unit}`}／予算${risks.budget.limit}${risks.budget.unit}` : '入力なし', level: risks.budget ? risks.levels.費用 : '不明' },
    { area: '検証能力', fact: risks.capacity ? `処理可能 週${risks.capacity.capacity}件、投入 週${risks.capacity.inflow ?? '不明'}件` : '入力なし', level: risks.levels.検証能力 },
    { area: '課題', fact: issues.length ? `未完了${issues.filter((i) => i.status !== 'closed').length}件、期限超過${overdue.length}件、担当なし${noOwner.length}件` : '入力なし', level: !issues.length ? '不明' : overdue.length || noOwner.length ? '中' : '低' },
  ];
  return { available: true, decisions: D, facts, findings: F };
}

// ---- 全体 ----
export function analyze(p, cat, extraCases = []) {
  const audit = auditTests(p); const spec = reviewRequirements(p, cat); const trace = checkTrace(p, audit); const guard = checkGuardrails(p, cat);
  const gates = evaluateGates(p, cat, { audit, trace, spec, guard }); const diagnosis = diagnose(p, cat); const harness = diagnoseHarness(p, cat);
  const metrics = computeMetrics(p, audit, cat, guard); const risks = predictRisks(p, metrics); const vendors = checkVendors(p); const skills = assessSkills(p, cat);
  const release = releaseDecision(p, { audit, trace, gates, guard, vendors }); const pmo = analyzePmo(p, { audit, guard, metrics, risks, vendors, skills, release, spec });
  const source = arr(p.sourceFindings); const imported = arr(p.aiFindings).map((f) => ({ ...f, status: '候補（AI）' }));
  const all = sortFindings([audit, spec, trace, guard, gates, diagnosis, harness, metrics, risks, vendors, skills, release, pmo].flatMap((r) => r.findings).concat(source, imported));
  const st = p.findingStatus || {}; const withKey = all.map((f) => { const k = findingKey(f); const s = st[k] || {}; return { ...f, key: k, progress: s.status || '未対応', assignee: s.assignee || '', due: s.due || '', note: s.note || '' }; });
  // 却下・解消で外せるのは指摘候補だけ。確定した所見は入力が直ったときに消える。AIの所見は人が採用するまで数えない
  const active = withKey.filter((f) => (f.status === '候補（AI）' ? f.progress === '採用' : !(['却下', '解消'].includes(f.progress) && f.status.startsWith('候補'))));
  const knowledge = matchKnowledge(active, [...cat.knowledge, ...extraCases]);
  return { audit, spec, trace, guard, gates, diagnosis, harness, metrics, risks, vendors, skills, release, pmo, knowledge, findings: withKey, active, counts: countSeverity(active) };
}

export function portfolio(projects, cat) {
  const rows = projects.map((p) => { const r = analyze(p, cat); const b = r.risks.budget; return { id: p.project.id, name: p.project.name, client: p.project.client || '', phase: p.project.phase || '', recommendation: r.release.available ? r.release.recommendation : '入力待ち', fit: r.diagnosis.fit, sufficiency: r.audit.summary.sufficiency, counts: r.counts, levels: r.risks.levels, delayDays: r.risks.schedule?.delayDays ?? null, budgetOver: b ? b.over : null, budgetLimit: b ? b.limit : null, eac: b ? b.eac : null, unit: b?.unit || '', costDiff: r.metrics.roi ? r.metrics.roi.costDiff : null, topRisk: r.active[0] ? `${r.active[0].title}（${r.active[0].target}）` : '' }; })
    .sort((a, b) => b.counts.Critical - a.counts.Critical || b.counts.High - a.counts.High || cmp(a.id, b.id));
  const t = (f) => rows.filter(f).length;
  return { rows, total: rows.length, hold: t((r) => r.recommendation.startsWith('出荷保留')), critical: sum(rows.map((r) => r.counts.Critical)), late: t((r) => r.delayDays > 0), overBudget: t((r) => r.budgetOver > 0), costDiff: sum(rows.map((r) => r.costDiff)), costKnown: t((r) => r.costDiff !== null) };
}

// ---- ソースコード・試験コードの走査 ----
const TEST_FILE = /(^|\/)(tests?|spec|__tests__)\/|(_test|\.test|\.spec|Test|Tests)\.[a-z]+$|(^|\/)test_[^/]+$/;
export function scanSource(files) {
  const F = []; const A = (...x) => F.push(finding('ソース走査', ...x)); const refs = {}; let tests = 0;
  const at = (text, i) => text.slice(0, i).split('\n').length;
  for (const f of files) {
    const t = f.text; const isTest = TEST_FILE.test(f.path);
    for (const m of t.matchAll(/\b(REQ|CHG|T)-?\d{2,}\b/g)) (refs[m[0]] ||= new Set()).add(f.path);
    for (const m of t.matchAll(/(sk-[A-Za-z0-9_-]{20,}|AKIA[0-9A-Z]{16}|AIza[0-9A-Za-z_-]{30,}|ghp_[A-Za-z0-9]{30,}|-----BEGIN [A-Z ]*PRIVATE KEY-----)/g)) A('SC-01', 'Critical', '認証情報がコードに含まれる', `${f.path}:${at(t, m.index)}`, `${m[0].slice(0, 6)}…（以降は伏せ字）`, '該当する認証情報を失効させ、コードと履歴から除く。', ROLE.sec, '4.3');
    for (const m of t.matchAll(/(password|passwd|secret|api_?key|token)["']?\s*[:=]\s*["'][^"'\s]{8,}["']/gi)) if (!/(example|dummy|xxx|changeme|your|placeholder|\*{3})/i.test(m[0])) A('SC-02', 'High', '認証情報らしい固定値がある', `${f.path}:${at(t, m.index)}`, `${m[1]} に固定値`, '実際の認証情報なら失効させ、環境側の保管に移す。', ROLE.sec, '4.3', { status: '候補' });
    if (!isTest) continue;
    for (const m of t.matchAll(/(@pytest\.mark\.(skip|xfail)|@unittest\.skip|\b(it|test|describe)\.skip\(|\bxit\(|@Disabled|@Ignore|t\.Skip\()/g)) A('SC-03', 'High', '試験がスキップされている', `${f.path}:${at(t, m.index)}`, m[0], '必須試験か確認する。スキップは別の審査と承認を受ける。', ROLE.qa, '4.3');
    for (const m of t.matchAll(/\b(it|test|describe)\.only\(|\bfit\(|\bfdescribe\(/g)) A('SC-04', 'High', '一部の試験だけを実行する指定がある', `${f.path}:${at(t, m.index)}`, m[0], '指定を外し、必須試験をすべて実行する。', ROLE.dev, '4.19');
    for (const m of t.matchAll(/assert\s+True\b|expect\(true\)\.toBe(?:Truthy)?\((?:true)?\)|assertTrue\(\s*[Tt]rue\s*\)|assertEquals?\((\w+),\s*\1\)/g)) A('SC-05', 'High', '常に成功する確認がある', `${f.path}:${at(t, m.index)}`, m[0], '業務結果を観測する確認に置き換える。', ROLE.qa, '4.18');
    for (const m of t.matchAll(/assert\s+(\w[\w.]*)\((.*?)\)\s*==\s*\1\(|expect\(\s*(\w[\w.]*)\(.*?\)\s*\)\.(?:toBe|toEqual|toStrictEqual)\(\s*\3\(/g)) A('SC-06', 'High', '期待値を試験対象と同じ関数で求めている', `${f.path}:${at(t, m.index)}`, m[0].slice(0, 80), '承認済みの業務例か手計算の値に置き換える。', ROLE.qa, '1.25');
    const blocks = [...t.matchAll(/^([ \t]*)(?:async\s+)?def\s+(test_\w+)\s*\(.*$/gm)];
    for (const m of blocks) { tests += 1; const rest = t.slice(m.index + m[0].length); const end = rest.search(new RegExp(`\\n${m[1]}(?=\\S)`)); const body = end < 0 ? rest : rest.slice(0, end); if (!/\bassert|raises\(|\.assert\w+\(|expect\(|\.verify\(/.test(body)) A('SC-07', 'High', '確認（assert）のない試験がある', `${f.path}:${at(t, m.index)}`, m[2], '操作後の状態・応答・記録のどれを確かめるかを決めて追加する。', ROLE.qa, '4.18'); }
    tests += [...t.matchAll(/^\s*(?:it|test)\s*\(/gm)].length;
  }
  return { files: files.length, testFiles: files.filter((f) => TEST_FILE.test(f.path)).length, tests, references: Object.fromEntries(Object.entries(refs).sort(([a], [b]) => cmp(a, b)).map(([k, v]) => [k, [...v]])), findings: sortFindings(F) };
}
