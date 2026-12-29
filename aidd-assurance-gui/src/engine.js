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
  // 6月31日のような実在しない日付は翌月へ繰り上がるので、読めない日付として扱う
  if (Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== iso) return '';
  d.setUTCDate(d.getUTCDate() + n);
  const y = d.getUTCFullYear(); return y >= 0 && y <= 9999 ? d.toISOString().slice(0, 10) : '';
};
const daysBetween = (a, b) => Math.round((new Date(`${b}T00:00:00Z`) - new Date(`${a}T00:00:00Z`)) / 86400000);
const arr = (x) => (Array.isArray(x) ? x : []);
// 空白だけの文字列は空欄とみなす。行が文字列に壊れているときの組込みの関数（at など）も値としない
const has = (v) => v !== undefined && v !== null && typeof v !== 'function' && !(typeof v === 'string' && v.trim() === '');
const num = (v) => (has(v) && Number.isFinite(Number(v)) ? Number(v) : null);
const nums = (l) => arr(l).map(num).filter((x) => x !== null);
const uniq = (a) => [...new Set(a)];
const list = (a, n = 8) => (a.length > n ? `${a.slice(0, n).join('、')} ほか${a.length - n}件` : a.join('、'));
const cmp = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

const finding = (feature, ruleId, severity, title, target, evidence, action, owner, section, extra = {}) =>
  ({ feature, ruleId, severity, title, target: String(target ?? ''), evidence, action, owner, section, status: '確定', ...extra });
// 要求と設計に同じ番号が付いていても、処理状況を混同しない
export const findingKey = (f) => `${f.ruleId}|${f.target}${f.feature === '設計レビュー' ? '|設計' : ''}`;
export const sortFindings = (a) => [...a].sort((x, y) => SEV.indexOf(x.severity) - SEV.indexOf(y.severity)
  || cmp(x.ruleId, y.ruleId) || cmp(x.target, y.target));
export const countSeverity = (a) => { const n = Object.fromEntries(SEV.map((s) => [s, 0])); for (const f of a) if (SEV.includes(f.severity)) n[f.severity] += 1; return n; };

// ---- 標本・率の計算 ----
function wilsonRaw(success, n, z = 1.96) {
  const p = success / n; const d = 1 + (z * z) / n;
  const c = p + (z * z) / (2 * n); const h = z * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n));
  return { low: ((c - h) / d) * 100, high: ((c + h) / d) * 100 };
}
export function wilson(success, n, z = 1.96) {
  if (!(n > 0)) return null;
  const w = wilsonRaw(success, n, z); return { low: round(w.low, 2), high: round(w.high, 2) };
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

// ---- 人と権限 ----
const same = (a, b) => has(a) && has(b) && String(a).trim() === String(b).trim();
// 値ごとに行を引く索引。行の順は登録の順のまま。同じ値を持つ行を、一覧の端から探し直さない
const groupBy = (l, keysOf) => { const m = new Map(); for (const x of l) for (const k of keysOf(x)) { const g = m.get(k); if (g) g.push(x); else m.set(k, [x]); } return m; };
const NONE = []; const sameKey = (v) => (has(v) ? [String(v).trim()] : NONE); // same と同じ比べ方の索引の値
const lookup = (m, v) => (has(v) ? m.get(String(v).trim()) : undefined) || NONE;
// analyze が読み直した案件だけ、元の一覧 l が同じ間は索引を覚える。ほかの呼出しでは行が書き換わっていることがあるので、毎回作り直す
const kept = new WeakMap();
const keep = (p, k, l, make) => { const m = kept.get(p); if (!m) return make(); const at = `索引 ${k}`; const old = m.get(at); if (old && old.l === l) return old.v; const v = make(); m.set(at, { l, v }); return v; };
// 前回と同じ項目しか読まない計算は、前回の結果を使う。読んだ項目と値は計算の間に記録するので、読む項目が増えても古い結果は残らない
const watch = (o, seen, up = '') => new Proxy(o, { get: (x, k) => { if (!up && k === 'project' && isRow(x.project)) return watch(x.project, seen, 'project.'); seen.set(up + String(k), x[k]); return x[k]; }, has: (x, k) => { seen.set('*', NaN); return k in x; }, ownKeys: (x) => { seen.set('*', NaN); return Reflect.ownKeys(x); } });
const valueOf = (p, k) => (!k.startsWith('project.') ? p[k] : isRow(p.project) ? p.project[k.slice(8)] : NaN);
// 前回の結果と同じ部分は、前回のものを返す。変わっていない行を同じ物のままにして、後の計算と比較を省く。どちらの値も書き換えない
const SAME_WITHIN = 4; const GIVE_UP = 50;
const share = (old, now) => {
  if (old === now || old === null || now === null || typeof old !== 'object' || typeof now !== 'object') return Object.is(old, now) ? old : now;
  if (Array.isArray(old) !== Array.isArray(now)) return now;
  if (Array.isArray(now)) {
    let i = 0; const n = Math.min(old.length, now.length); while (i < n && old[i] === now[i]) i += 1;
    if (i === n && old.length === now.length) return old; let all = old.length === now.length; const l = now.slice(0, i);
    let miss = 0;
    const pick = (x) => { for (let d = 0; miss < GIVE_UP && d < SAME_WITHIN && i + d < old.length; d += 1) { const y = share(old[i + d], x); if (Object.is(y, old[i + d])) { i += d + 1; all &&= d === 0; miss = 0; return y; } } miss += 1; all = false; return x; }; for (let j = i; j < now.length; j += 1) l.push(pick(now[j]));
    return all ? old : l;
  }
  if (Object.getPrototypeOf(old) !== Object.prototype || Object.getPrototypeOf(now) !== Object.prototype) return now;
  // 項目の並びが違えば書出しの並びも変わるので、同じとはみなさない
  const keys = Object.keys(now); let n = 0;
  for (const k in old) { if (keys[n] !== k) return now; n += 1; const x = old[k]; const y = now[k]; if (x !== y && !Object.is(share(x, y), x)) return now; }
  return n === keys.length ? old : now;
};
// 結果の項目ごとに、前回と同じものを使う
const shared = (old, now) => (!isRow(old) || !isRow(now) ? share(old, now) : ((x) => (Object.keys(old).length === Object.keys(x).length && Object.keys(x).every((k) => k in old && Object.is(x[k], old[k])) ? old : x))(Object.fromEntries(Object.entries(now).map(([k, v]) => [k, share(old[k], v)]))));
// 引数のうち前の計算の結果（行の形のもの）も、読んだ項目が前回と同じなら、同じ引数とみなす
const again = (memo, name, p, args, run) => {
  if (!memo) return run(p, ...args);
  const same = (x, y, seen) => x === y || (seen !== null && isRow(y) && [...seen].every(([k, v]) => y[k] === v));
  const old = memo.get(`計算 ${name}`); if (old && old.args.length === args.length && old.args.every((x, i) => same(x, args[i], old.reads[i])) && [...old.seen].every(([k, v]) => valueOf(p, k) === v)) return old.result;
  const seen = new Map(); const q = watch(p, seen); kept.set(q, kept.get(p)); const reads = args.map((x) => (results.has(x) ? new Map() : null));
  const result = shared(old?.result, run(q, ...args.map((x, i) => (reads[i] ? watch(x, reads[i]) : x)))); if (isRow(result)) results.add(result); memo.set(`計算 ${name}`, { seen, args, reads, result }); return result;
};
const results = new WeakSet(); // again の結果。引数に渡されたら、どの項目を読んだかを記録する
// 前回と同じ所見を前回の物に置き換えた一覧と、その並べ替え。一覧が前回と同じなら並べ替えもしない
const orderly = (p, name, l) => {
  const memo = kept.get(p); if (!memo) return { l, sorted: sortFindings(l) }; const at = `所見 ${name}`; const old = memo.get(at); const now = share(old?.l, l); if (old && now === old.l) return old;
  const v = { l: now, sorted: sortFindings(now) }; memo.set(at, v); return v;
};
// 行だけで決まる読取りを、行ごとに覚える。前提（args）が変わったら、すべて読み直す
const perRow = (p, name, args, read) => {
  const memo = kept.get(p); if (!memo) return read; const at = `行 ${name}`; let old = memo.get(at);
  if (!old || !old.args.every((x, i) => Object.is(x, args[i]))) { old = { args, rows: new WeakMap() }; memo.set(at, old); }
  const { rows } = old; return (x) => { if (!isRow(x)) return read(x); let v = rows.get(x); if (v === undefined) { v = read(x); rows.set(x, v); } return v; };
};
// 文字列だけで決まる読取りの結果を、文字数の上限まで覚える
const remember = (read, limit = 4000000) => { const m = new Map(); let size = 0; return (t) => { if (m.has(t)) return m.get(t); if (size > limit) { m.clear(); size = 0; } const r = read(t); m.set(t, r); size += t.length + 40; return r; }; };
// 文の中に番号がそのまま書かれているか。K1 は「K10」や「AK1」には一致しない
const namesId = (text, id) => { const t = String(text ?? ''); const k = String(id ?? '').trim(); const w = /[A-Za-z0-9_-]/; if (!k) return false; for (let i = t.indexOf(k); i >= 0; i = t.indexOf(k, i + 1)) if (!w.test(t[i - 1] || '') && !w.test(t[i + k.length] || '')) return true; return false; };
// 全角・大文字・前後の空白だけが違う表記。同じものとは決めず、確かめる対象にする
const fold = (v) => String(v ?? '').normalize('NFKC').trim().toLowerCase();
const alike = (a, b) => a !== b && fold(a) === fold(b);
// 作成者と審査者が別人かを見るときは、全角や大文字の違いだけなら同じ人とみなす
const samePerson = (a, b) => has(a) && has(b) && fold(a) === fold(b);
const ROLE_ID = { R01: ROLE.sponsor, R02: ROLE.po, R03: ROLE.pm, R04: ROLE.pmo, R05: ROLE.gov, R06: ROLE.legal, R07: ROLE.ba, R08: ROLE.arch, R09: ROLE.infra, R10: ROLE.dev, R11: ROLE.qa, R12: ROLE.sec, R13: ROLE.ops, R14: ROLE.vendor };
const AUTHORITY = { control: ['R11', 'R05'], residual: ['R01', 'R02', 'R03'], ship: ['R01', 'R03'], exempt: ['R11'], baseline: ['R11'], ai: ['R05'] };
// 製品の名前だけ、または製品の名前と版（「Claude」「GPT-5」「GitHub Copilot」）もAIとする。「Claude Martin」は人の名前として残す
const AI_NAME = /^(ai|bot|llm)$|^(ai|bot|llm)[-_ ]|[-_ ](ai|bot|llm|agent)$|エージェント|ボット|^(github |openai |google |microsoft )?(claude|chatgpt|gpt|gemini|copilot|codex|grok|deepseek|llama|mistral|perplexity)([-_ ]?([0-9.]|code|cli|api|chat|opus|sonnet|haiku|pro|flash|mini|turbo|ultra).*)?$/i;
// AIの名前の一覧。実行記録が多い案件で毎回数え直さないよう、同じ記録の間は使い回す
const aiNames = new WeakMap();
function aiNamesOf(p) {
  const runs = arr(p.aiRuns); const policy = p.aiPolicy; const old = aiNames.get(runs); if (old && old.policy === policy && old.count === runs.length) return old.names;
  const names = new Set([...arr(policy?.allowedTools), ...arr(policy?.allowedModels), ...runs.flatMap((r) => [r.tool, r.model])].filter(has).map(fold));
  aiNames.set(runs, { policy, count: runs.length, names }); return names;
}
export function isAiName(p, who) {
  const w = String(who ?? '').trim(); if (!w) return false;
  return AI_NAME.test(fold(w)) || aiNamesOf(p).has(fold(w));
}
const authorsOf = (p) => keep(p, 'authors', p.changes, () => uniq(arr(p.changes).map((c) => String(c.author ?? '').trim()).filter(has)));
const folded = new WeakMap(); const isAuthor = (authors, who) => { if (!folded.has(authors)) folded.set(authors, new Set(authors.filter(has).map(fold))); return has(who) && folded.get(authors).has(fold(who)); };
const personOf = (p, who) => lookup(keep(p, 'people', p.people, () => groupBy(arr(p.people), (x) => sameKey(x?.id))), who)[0];
/** 承認者に権限があるか。作成者・AI・権限外は ng、確かめられなければ unknown。 */
export function authority(p, who, kind, authors = authorsOf(p)) {
  const w = String(who ?? '').trim(); const allowed = AUTHORITY[kind];
  if (!w) return { state: 'unknown', why: '承認者が空欄' };
  if (isAiName(p, w)) return { state: 'ng', why: `${w}はAIの名前` };
  if (isAuthor(authors, w)) return { state: 'ng', why: `${w}は変更の作成者` };
  const person = personOf(p, w);
  if (person) return arr(person.assigned).some((r) => allowed.includes(r)) ? { state: 'ok', why: '' } : { state: 'ng', why: `${w}に承認の権限がある役割の割当てがない` };
  const m = Object.entries(ROLE_ID).filter(([, name]) => name === w || (w.length >= 2 && name.split('・').some((x) => x.includes(w)))).map(([id]) => id);
  if (!m.length) return { state: 'unknown', why: `${w}の役割を要員表で確かめられない` };
  return m.every((r) => allowed.includes(r)) ? { state: 'ok', why: '' } : m.some((r) => allowed.includes(r)) ? { state: 'unknown', why: `${w}がどの役割か決められない` } : { state: 'ng', why: `${w}には承認の権限がない` };
}
const worstState = (l) => (l.includes('ng') ? 'ng' : l.includes('unknown') ? 'unknown' : 'ok');
const realDay = new Map(); const isRealDay = (d) => { if (!realDay.has(d)) { if (realDay.size > 5000) realDay.clear(); realDay.set(d, addDays(d, 0) !== ''); } return realDay.get(d); };
const validDate = (v) => /^\d{4}-\d{2}-\d{2}/.test(String(v ?? '')) && isRealDay(String(v).slice(0, 10));
// 期限を過ぎたか。どちらかの日付が空欄か読めなければ null（分からない）を返す
const past = (due, asOf) => (validDate(due) && validDate(asOf) ? String(due).slice(0, 10) < String(asOf).slice(0, 10) : null);
const noCompare = (due, asOf) => (validDate(asOf) ? `期限「${due}」を日付として読めない` : `基準日が${has(asOf) ? `「${asOf}」で読めず` : '空欄で'}、期限 ${due} を過ぎたか分からない`);

// ---- 空欄の代わりの書き方 ----
// 「-」「未定」などは、承認者・審査者・記録の所在の欄では空欄と同じ。人の欄に書かれた日付も、人の名前とは読まない
const STAND_IN = /^(?:[-‐–—―ー_.*・?]+|未|未定|未承認|未記入|未入力|未設定|未確認|未実施|不明|なし|無し|無|n\/?a|tbd|none|null)$/i;
const DATE_LIKE = /^(?:\d{4}\s*[-/.年]\s*\d{1,2}|(?:令和|平成)\s*(?:\d{1,2}|元)\s*[-/.年]|[rh]\d{1,2}[./]\d)/i;
// 「要確認」「承認待ち」は、名前・理由・版・識別値の欄では空欄と同じ。「○」「済」「対象外」は、人の欄では名前ではない（姓の Ng は名前として残す）
const PENDING = /^(?:要(?:確認|検討|調整|承認|記入|入力|設定)|(?:確認|検討|調整|承認|申請|作成|対応|依頼|選定|照会|問い?合わせ)(?:中|待ち)|差し?戻し|保留中?|別途(?:連絡|確認|記入)?|後日(?:連絡|確認|記入)?)$/;
const MARK = /^(?:[×✕✖✗✘○〇◯◎△▲●レ✓✔✅☑]|済み?|承認(?:済み?)?|不承認|却下|対象外|該当なし|非該当|[oO][kK]|NG|ng|有り?|あり|不?可|否|はい|いいえ|[yY]es|YES|[nN]o|NO|[tT]rue|TRUE|[fF]alse|FALSE)$/;
const written = (v, person, free = person) => { if (typeof v !== 'string') return v; const x = v.normalize('NFKC').trim(); return STAND_IN.test(x) || (free && PENDING.test(x)) || (person && (DATE_LIKE.test(x) || MARK.test(x))) ? '' : v; };
// 段階は0（未評価）から3まで。範囲の外の数値は読めない段階とする
const tidyLevels = (x) => (isRow(x) && isRow(x.levels) ? { ...x, levels: Object.fromEntries(Object.entries(x.levels).map(([k, v]) => [k, typeof v === 'number' && !(v >= 0 && v <= 3) ? null : v])) } : x);
// 出典、記録の所在、要求の本文、残留リスクとAIモデルの名前の欄。「×」「済」「対象外」だけでは、何を指すかが分からない
const noted = (x, k) => (isRow(x) && typeof x[k] === 'string' && MARK.test(x[k].normalize('NFKC').trim()) ? { ...x, [k]: '' } : x);
/** 人の欄に書かれていても、名前と読めない語（「×」「要確認」「済」や日付）か */
export const notName = (v) => has(v) && !has(written(v, true));
const isRow = (x) => x !== null && typeof x === 'object' && !Array.isArray(x);
const tidyRow = (x, people, texts = []) => (isRow(x) ? { ...x, ...Object.fromEntries([...people.map((k) => [k, true]), ...texts.map((k) => [k, false])].filter(([k]) => k in x).map(([k, person]) => [k, written(x[k], person)])) } : x);
const PEOPLE = { requirements: [['approvedBy']], requiredTests: [['expectedBy']], designs: [['approvedBy'], ['version', 'reqVersion']], changes: [['author', 'reviewer', 'controlApprovedBy']], exemptions: [['approvedBy'], ['reason']], people: [['evaluator']], risks: [['owner', 'verifiedBy']], issues: [['owner']], defects: [['closedBy'], ['closeReason']] };
// はい・いいえの欄に別の値（「要確認」など）があると、比べられないまま「違いなし」になる。読めない値は空欄として確かめる対象にする
const yesNoRow = (x, keys) => (isRow(x) ? { ...x, ...Object.fromEntries(keys.filter((k) => k in x && typeof x[k] !== 'boolean').map((k) => [k, null])) } : x);
const tidyVendor = (v) => (isRow(v) ? { ...v, ...(isRow(v.contract) ? { contract: { ...yesNoRow(v.contract, ['aiAllowed', 'training', 'logs', 'deletion']), ...('subcontract' in v.contract ? { subcontract: typeof v.contract.subcontract !== 'string' ? '' : /^\s*要承認\s*$/.test(v.contract.subcontract) ? v.contract.subcontract : written(v.contract.subcontract, false, true) } : {}) } } : {}), ...(isRow(v.actual) ? { actual: yesNoRow(v.actual, ['training', 'logs', 'deletion']) } : {}), ...(isRow(v.declared) ? { declared: yesNoRow(v.declared, ['aiUsed']) } : {}),
  ...(Array.isArray(v.deliverables) ? { deliverables: v.deliverables.map((d) => yesNoRow(d, ['hasRequirementMap', 'hasBuildInfo', 'hasExecutionLog'])) } : {}) } : v);
// 重要な誤りの未検出が一覧でなく1つの値で書かれていたら、1件の未検出とみなす。「なし」「0」は0件
const survivedList = (v) => (Array.isArray(v) ? v : !has(v) || /^(?:0|なし|無し|[-‐–—―ー]+)$/.test(String(v).trim()) ? [] : [v]);
// 番号・版・識別値が数値で入っていても、文字列の同じ番号と結び付くようにする
const CODE_KEY = /^(?:id|version)$|(?:Id|Ids|Version|Hash)$/;
// 選択肢の値の na（対象外）と none（なし）は残す。自由に書く欄では空欄とみなす
const FREE_KEY = /(?:Hash|Ref|By|At|Reason|Version|Until|Due)$|^(?:id|version|text|note|reason|user|owner|evaluator|author|reviewer|title|due|tool|model)$/;
// 「はい」だと条件が厳しくなる項目。空欄と「-」は未記入のまま残し、「いいえ」と読める語は「いいえ」、「不明」などほかの語は「はい」とする
const STRICT_KEY = /^(?:trainee|controlChange|aiUsed|escaped)$/;
const NOT_SO = /^(?:なし|無し|無|いいえ|false|no|×|✕|対象外|該当なし|非該当|該当しない)$/i; const NO_ENTRY = /^(?:[-‐–—―ー]+|n\/?a|none|null)?$/i;
const strictOf = (v) => { const x = v.normalize('NFKC').trim(); return NO_ENTRY.test(x) ? '' : !NOT_SO.test(x); };
// 名前・理由・出典などの欄にある真偽値・0・配列は、書かれた記録ではない
const notText = (x, k) => FREE_KEY.test(k) && (typeof x === 'boolean' || (x !== null && typeof x === 'object') || (x === 0 && !CODE_KEY.test(k)));
const plain = (x, k = '', up = '') => (notText(x, k) ? '' : typeof x === 'string' ? (STRICT_KEY.test(k) && up !== 'declared' ? strictOf(x) : /^(?:na|none)$/.test(x) && !FREE_KEY.test(k) ? x : written(x, false, FREE_KEY.test(k))) : typeof x === 'number' && CODE_KEY.test(k) ? String(x) : Array.isArray(x) ? x.map((v) => plain(v, k)) : isRow(x) ? Object.fromEntries(Object.entries(x).map(([n, v]) => [n, plain(v, n, k)])) : x);
/** 空欄の代わりに書かれた記号や語と、はい・いいえに読めない値を空欄に直した案件を返す。元の案件は変えない。
 * memo（Map）を渡すと、前回と同じ一覧や行は読み直さない。行を書き換えず、必ず新しい行に差し替える呼出し元だけが渡す。 */
export function tidy(raw, memo = null) {
  // 項目どうしは影響し合わないので、前回と同じ一覧や項目は、読み直した結果をそのまま使う
  if (!memo || !isRow(raw)) return tidyAll(raw);
  return Object.fromEntries(Object.entries(raw).map(([k, v]) => {
    const read = (x) => tidyAll({ [k]: x })[k]; if (v === null || typeof v !== 'object') return [k, read(v)];
    const at = `項目 ${k}`; if (!memo.has(at)) memo.set(at, new WeakMap()); const m = memo.get(at);
    // 一覧の行どうしも影響し合わない。新しい行だけを読み直す
    if (!m.has(v)) { if (Array.isArray(v) && !notText(v, k)) { const news = v.filter((x) => !isRow(x) || !m.has(x)); const done = read(news); let i = 0; const l = v.map((x) => { if (isRow(x) && m.has(x)) return m.get(x); const y = done[i]; i += 1; return y; }); news.forEach((x, j) => isRow(x) && m.set(x, done[j])); m.set(v, l); } else m.set(v, read(v)); }
    return [k, m.get(v)];
  }));
}
function tidyAll(raw) {
  const p = plain(raw);
  const lists = Object.fromEntries(Object.entries(PEOPLE).filter(([k]) => Array.isArray(p[k])).map(([k, [who, texts]]) => [k, p[k].map((x) => tidyRow(x, who, texts))]));
  if (lists.people) lists.people = lists.people.map(tidyLevels);
  if (lists.requirements) lists.requirements = lists.requirements.map((x) => noted(x, 'text'));
  if (lists.requiredTests) lists.requiredTests = lists.requiredTests.map((x) => noted(x, 'basisRef'));
  const one = Object.fromEntries(['requiredBaseline', 'aiPolicy'].filter((k) => isRow(p[k])).map((k) => [k, tidyRow(p[k], ['approvedBy'])]));
  const gates = isRow(p.gates) ? { gates: Object.fromEntries(Object.entries(p.gates).map(([k, x]) => [k, noted(x, 'note')])) } : {};
  const release = isRow(p.release) && Array.isArray(p.release.residualRisks) ? { release: { ...p.release, residualRisks: p.release.residualRisks.map((x) => tidyRow(noted(x, 'title'), ['acceptedBy'], ['title'])) } } : {};
  const records = { ...(Array.isArray(p.vendors) ? { vendors: p.vendors.map(tidyVendor) } : {}), ...(Array.isArray(p.aiRuns) ? { aiRuns: p.aiRuns.map((x) => tidyRow(noted(yesNoRow(x, ['blocked']), 'model'), ['user'])) } : {}) };
  // 「不明」と書かれた未検出は0件にしないよう、直す前の値で読む
  const left = isRow(raw.mutation) ? raw.mutation.criticalSurvived : null; const mutation = has(left) ? { mutation: { ...p.mutation, criticalSurvived: survivedList(left) } } : {};
  return fillBlanks({ ...p, ...lists, ...one, ...gates, ...release, ...records, ...mutation });
}

// ---- 項目の欠け ----
// 番号・名前・版などの項目が欠けていても、所見や表に「undefined」が出ないよう、空欄として読む
const BLANKS = {
  requirements: ['id', 'text', 'version', 'approvedBy'], designs: ['id', 'title', 'text', 'version', 'approvedBy', 'reqVersion'], changes: ['id', 'title', 'author', 'reviewer', 'reviewedVersion'],
  requiredTests: ['testId', 'title', 'reqId'], testResults: ['runId', 'testId', 'version', 'status'], exemptions: ['testId', 'reason', 'approvedBy', 'version'], repeats: ['caseId'], defects: ['id', 'title', 'severity', 'status'],
  aiRuns: ['id', 'company', 'user', 'tool', 'model', 'op', 'dest', 'dataClass', 'changeId'], controlTests: ['id', 'title', 'kind', 'outcome'], vendors: ['id', 'name'], people: ['id', 'name'], roleNeeds: ['role'], risks: ['id', 'title', 'state', 'deadline'], issues: ['id', 'title', 'due', 'status'],
  samples: ['id', 'title'], capacityTypes: ['name'], scheduleTypes: ['name'], wbs: ['id', 'title'], testSlots: ['id'], sourceFindings: ['feature', 'ruleId', 'severity', 'title', 'target', 'evidence', 'action', 'owner', 'status'], aiFindings: ['feature', 'ruleId', 'severity', 'title', 'target', 'evidence', 'action', 'owner'],
};
// 値のない行は、すべての項目が空欄の行として読む。読み飛ばすと、件数から消えて良い側へ倒れる
const blankRow = (raw, keys) => { const x = raw ?? {}; return isRow(x) ? { ...x, ...Object.fromEntries(keys.filter((k) => x[k] === undefined || x[k] === null).map((k) => [k, ''])) } : x; };
const fillBlanks = (p) => ({
  ...p, ...Object.fromEntries(Object.entries(BLANKS).filter(([k]) => Array.isArray(p[k])).map(([k, keys]) => [k, p[k].map((x) => blankRow(x, keys))])),
  ...(Array.isArray(p.vendors) ? { vendors: p.vendors.map((v) => (isRow(v) && Array.isArray(v.deliverables) ? { ...blankRow(v, BLANKS.vendors), deliverables: v.deliverables.map((d) => blankRow(d, ['id', 'version', 'testReportVersion'])) } : blankRow(v, BLANKS.vendors))) } : {}),
  ...(isRow(p.release) && Array.isArray(p.release.residualRisks) ? { release: { ...p.release, residualRisks: p.release.residualRisks.map((x) => blankRow(x, ['id', 'title'])) } } : {}),
  ...(isRow(p.requiredBaseline) && Array.isArray(p.requiredBaseline.items) ? { requiredBaseline: { ...p.requiredBaseline, items: p.requiredBaseline.items.map((x) => blankRow(x, ['testId'])) } } : {}),
  ...(isRow(p.metrics) && Array.isArray(p.metrics.queue) ? { metrics: { ...p.metrics, queue: p.metrics.queue.map((x) => blankRow(x, ['label'])) } } : {}),
});

// ---- 判定のしきい値 ----
// 既定値は data/catalog.json の thresholds。カタログを渡さずに関数を直接呼んだときだけ、この表を使う
const LIMITS = {
  progressWarn: 90, progressHigh: 70, queueTimes: 2, queueAdd: 5, verifyRise: 1.1, reworkRise: 5, reworkRiseHigh: 10,
  escapedRise: 5, escapedRiseHigh: 10, waitTimes: 1.5, waitTimesHigh: 3, trendRework: 5, trendReworkHigh: 10, trendVerify: 1.2, trendVerifyHigh: 1.5,
  delayHigh: 14, unacceptedRate: 20, unacceptedMin: 5, budgetOverHigh: 10, riskDays: 7, hotspotCount: 3, hotspotRate: 50, fewChanges: 5,
};
/** 案件ごとのしきい値。変更者・日付・理由がそろわない変更は使わず、既定値で判定する。 */
export function thresholdsOf(p, cat = null) {
  const own = isRow(p.thresholds) ? p.thresholds : {}; const defs = arr(cat?.thresholds); const values = { ...LIMITS }; const F = [];
  const rows = defs.map((d) => {
    const x = own[d.id]; const base = d.value; const out = { id: d.id, area: d.area, rule: d.rule, label: d.label, unit: d.unit, base, value: base, wanted: null, changed: false, accepted: false, why: '', by: '', at: '', reason: '' };
    if (!isRow(x) || !['value', 'by', 'at', 'reason'].some((k) => has(x[k]))) { values[d.id] = base; return out; }
    const v = num(x.value); const by = written(x.by, true);
    const why = [!has(x.value) ? '値が空欄' : v === null || typeof x.value === 'boolean' ? '値を数として読めない' : v < d.min || v > d.max ? `値が範囲（${d.min}〜${d.max}）の外` : '', !has(by) ? '変更者が空欄' : isAiName(p, by) ? '変更者がAIの名前' : '', !validDate(x.at) ? '変更日が空欄か読めない' : '', !has(written(x.reason, false, true)) ? '理由が空欄' : ''].filter(has);
    const ok = !why.length; values[d.id] = ok ? v : base; const shown = isRow(x.value) || Array.isArray(x.value) ? '読めない値' : has(x.value) ? x.value : '空欄';
    if (!ok) F.push(finding('しきい値', 'TH-01', 'Medium', 'しきい値の変更に記録の不足があり、既定値で判定した', d.id, `${d.label}: 指定 ${shown}、既定値 ${base}${d.unit}。${why.join('、')}`, '変更者・日付・理由をそろえるか、変更を取り消す。', ROLE.qa, 'A1', { status: '不明' }));
    return { ...out, value: values[d.id], wanted: shown, changed: true, accepted: ok, why: why.join('、'), by: has(x.by) ? x.by : '', at: has(x.at) ? x.at : '', reason: has(x.reason) ? x.reason : '' };
  });
  return { values, rows, changed: rows.filter((x) => x.changed), findings: F };
}

// ---- 空の一覧と「該当なし」 ----
// 空の一覧は「ない」とも「まだ調べていない」とも読める。該当なしの申告（申告者・日付・対象版）がなければ未確認とする
const REGISTERS = [['designs', '設計', 'RL-2'], ['defects', '不適合', 'RL-4'], ['vendors', '協力会社', 'RL-8'], ['aiRuns', 'AIの実行記録', 'RL-8'], ['risks', 'リスク', 'RL-9'], ['issues', '課題', 'RL-9'], ['residualRisks', '残留リスク', 'RL-9']];
export function checkRegisters(p) {
  const own = isRow(p.declarations) ? p.declarations : null; const version = p.project?.candidateVersion || '';
  const rows = REGISTERS.map(([id, label, rl]) => {
    const l = id === 'residualRisks' ? p.release?.residualRisks : p[id]; const count = arr(l).length; const x = isRow(own?.[id]) ? own[id] : {}; const by = written(x.by, true);
    const row = { id, label, rl, count, by: has(x.by) ? x.by : '', at: has(x.at) ? x.at : '', version: has(x.version) ? x.version : '' };
    if (count) return { ...row, state: '記録あり', evidence: `${count}件${x.none === true ? '（該当なしの申告があるが、一覧に記録があるため使わない）' : ''}` };
    if (x.none !== true) return { ...row, state: '未確認', evidence: '一覧が空で、該当なしの申告もない' };
    const why = [!has(by) ? '申告者が空欄' : isAiName(p, by) ? '申告者がAIの名前' : '', !validDate(x.at) ? '申告日が空欄か読めない' : '', !has(x.version) ? '対象版が空欄' : !same(x.version, version) ? `前の版（${x.version}）の申告` : ''].filter(has);
    return why.length ? { ...row, state: '未確認', evidence: `該当なしの申告に不足: ${why.join('、')}` } : { ...row, state: '該当なし', evidence: `該当なし（${x.by}、${x.at}、対象版 ${x.version}）` };
  });
  // 申告の欄がない古い案件は、未確認と示すだけにして、出荷の勧告には入れない
  return { rows, applied: own !== null, open: rows.filter((x) => x.state === '未確認').length };
}

// ---- AI固有の品質 ----
const AI_METRICS = [['accuracy', '正確さ', 'min'], ['hallucination', '幻覚の割合', 'max'], ['bias', '偏り', 'max']];
const AI_TARGET = [['model', 'モデル'], ['modelVersion', 'モデルの版'], ['promptVersion', 'プロンプトの版'], ['datasetVersion', '評価データの版']];
/** いま使うモデル・プロンプト・評価データの版に対する、合格した評価があるか。版を変えると、前の評価は使えない。 */
export function checkAiQuality(p) {
  const q = isRow(p.aiQuality) ? p.aiQuality : {}; const flag = p.project?.hasAi; const says = typeof flag === 'string' ? strictOf(flag) === true : flag === true;
  const filled = AI_TARGET.some(([k]) => has(q[k])) || arr(q.evaluations).length > 0; if (!says && !filled) return { applicable: false, state: 'na', evidence: '', evaluations: [], current: null, findings: [] };
  const asOf = p.project?.asOf || ''; const lack = AI_TARGET.filter(([k]) => !has(q[k])).map((x) => x[1]);
  const evaluations = arr(q.evaluations).filter(isRow).map((e, i) => {
    const differ = AI_TARGET.filter(([k]) => !has(e[k]) || !has(q[k]) || !same(e[k], q[k])).map(([k, l]) => `${l}（評価 ${has(e[k]) ? e[k] : '空欄'}、現在 ${has(q[k]) ? q[k] : '空欄'}）`); const by = written(e.evaluator, true);
    const metrics = arr(e.metrics).filter(isRow).map((m) => {
      const known = AI_METRICS.find(([k]) => k === m.kind); const dir = known ? known[2] : ['min', 'max'].includes(m.direction) ? m.direction : ''; const v = num(m.value); const lim = num(m.limit);
      const state = v === null || lim === null || !dir ? '不明' : (dir === 'min' ? v >= lim : v <= lim) ? '合格' : '不合格';
      return { kind: known ? m.kind : 'other', name: has(m.name) ? m.name : known ? known[1] : '名前なしの指標', value: v, limit: lim, direction: dir, state };
    });
    const none = AI_METRICS.filter(([k]) => !metrics.some((m) => m.kind === k)).map((x) => x[1]); const bad = metrics.filter((m) => m.state !== '合格').map((m) => `${m.name} ${m.state}`);
    const why = [!has(by) ? '評価者が空欄' : isAiName(p, by) ? '評価者がAIの名前' : '', !validDate(e.evaluatedAt) ? '評価日が空欄か読めない' : validDate(asOf) && String(e.evaluatedAt).slice(0, 10) > String(asOf).slice(0, 10) ? `評価日 ${e.evaluatedAt} が基準日 ${asOf} より後` : '', none.length ? `評価していない指標: ${none.join('、')}` : '', ...bad].filter(has);
    return { id: has(e.id) ? e.id : `${i + 1}件目`, at: has(e.evaluatedAt) ? e.evaluatedAt : '', by: has(e.evaluator) ? e.evaluator : '', differ, metrics, why, state: differ.length ? '別の版の評価' : why.length ? '合格を確かめられない' : '合格' };
  });
  // 同じ版を複数回評価していたら、最も新しい日の評価で決める。日付のない評価は、新しいかもしれないので除かない
  const now = evaluations.filter((e) => !e.differ.length); const dates = now.map((e) => e.at).filter(validDate).map((x) => String(x).slice(0, 10)).sort(cmp); const newest = dates[dates.length - 1] || '';
  const last = now.filter((e) => !validDate(e.at) || String(e.at).slice(0, 10) === newest); const fail = last.filter((e) => e.state !== '合格'); const ok = !lack.length && last.length > 0 && !fail.length;
  const label = AI_TARGET.map(([k, l]) => `${l} ${has(q[k]) ? q[k] : '空欄'}`).join('、');
  const evidence = ok ? `${label}。評価 ${list(last.map((e) => e.id))} が合格` : lack.length ? `未入力: ${lack.join('、')}` : !now.length ? `今の版（${label}）の評価がない${evaluations.length ? `。前の評価 ${evaluations.length}件は別の版` : ''}` : `今の版の評価が合格していない: ${fail.map((e) => `${e.id}（${e.why.join('、')}）`).join('、')}`;
  const F = ok ? [] : [finding('AI固有の品質', 'AQ-01', 'High', '今のモデル・プロンプトの版に、合格した評価がない', 'aiQuality', evidence, '今の版で正確さ・幻覚の割合・偏りを評価し直し、基準を満たすまで出荷を保留する。', ROLE.qa, 'A1')];
  return { applicable: true, state: ok ? 'ok' : 'ng', evidence, evaluations, current: Object.fromEntries(AI_TARGET.map(([k]) => [k, has(q[k]) ? q[k] : ''])), findings: F };
}

// ---- 指摘の処理 ----
const byId = (p, k) => keep(p, `id:${k}`, p[k], () => groupBy(arr(p[k]), (x) => (isRow(x) && has(x.id) ? [String(x.id)] : NONE)));
const reqBasis = (m, target, said) => (m.has(target) ? [target] : target.split('・')).map((id) => { const x = m.get(id)?.[0]; if (x && said.has(x)) return said.get(x); const r = plain(x); const t = r ? `${r.version ?? ''}|${r.text ?? ''}` : ''; if (x) said.set(x, t); return t; }).join('\n');
// 同じ番号の設計が2件以上あると、どちらへの判断か分からない
const twinDesign = (p, f) => f.feature === '設計レビュー' && byId(p, 'designs').get(f.target)?.length > 1;
// 版と文が変わったかを見る所見
const seesBasis = (f) => f.ruleId.startsWith('RQ-') || f.ruleId === 'TA-30';
/** 要求の指摘は、却下・解消したときの版と文を残し、変わったら未処理に戻す。 */
export const statusBasis = (p, f) => (seesBasis(f) ? reqBasis(byId(p, f.feature === '設計レビュー' ? 'designs' : 'requirements'), f.target, keep(p, '版と文', null, () => new WeakMap())) : '');
/** 却下・解消で外せるのは、理由と判断者がある指摘候補だけ。確定した所見は入力が直ったときに消える。 */
export function settled(p, f) {
  const s = (p.findingStatus || {})[findingKey(f)] || {};
  return ['却下', '解消'].includes(s.status) && f.status.startsWith('候補') && has(written(s.note, false, true)) && has(written(s.by, true)) && !twinDesign(p, f) && (s.basis ?? '') === statusBasis(p, f);
}

// ---- テスト監査 ----
const VALID_STATUS = ['pass', 'fail', 'error', 'skipped', 'neutral', 'notrun'];
const keyOf = (testId, condition) => `${testId}${has(condition) ? `@${condition}` : ''}`;
export const ROW_CLASSES = ['有効な必須試験', '重複実行', '旧版での実行', '条件不一致', '任意試験', '結果不安定', '不合格', '実行エラー', 'スキップ・中立・未実行', '結果不明'];
export const TEST_STATES = ['合格確定', '不合格', '結果不安定', '実行不能', '有効記録なし'];

// 要求の文にある拒否の条件と、数値の境界
// 「〜しなければならない」は義務なので、語尾だけを除いて前の語を残す
const OBLIGE = /(?:し|せ)?(?:なければ|なくては|なくちゃ|ないと|ねば)(?:なら|いけ|なり)(?:ない|ません|ず)|(?:し|せ)?なければだめ/g;
const NOUN = '[一-龠々ァ-ヶーA-Za-z0-9]';
// 要求の文を3つに分ける。拒否を述べて文か句が終わる形だけを「言い切り」、拒否ではないと分かる形だけを「候補」とし、残りはどちらとも決めずに確認待ちにする。
// 語を足しても見逃しと誤検出のどちらかが残るので、迷う文を良い側にも悪い側にも寄せない
const END = '(?=[。、）)]|$|(?:もの|こと|よう)(?:と|に)(?:する|します|し|なる)|ことを?(?:。|$)|もの(?:。|$)|旨|ため)';
const STEM = '(?:でき|させ|認め|認められ|許可し|許可され|許さ|許され|受理し|受け?付け|受け?付けられ|申し?込め|取り?消せ|使え|読め|書け|選べ|押せ|戻せ|消せ|返せ|出せ|渡せ|貸せ|直せ|移せ|送れ|行え|開け|開けられ|受け?取れ|書き?換えられ|見せ|変えられ|借りられ|受けられ|得られ|加えられ|見られ|入れられ|進め(?:られ)?|使えなくな)';
const NOT_WAY = '方(?:式|針|法|向|策)|仕(?:様|組|掛)|設計|設定|構(?:成|造)|状態|制(?:御|限|約)|取?り?扱|決ま|規(?:則|定|約)|運用|作り|形|旨|事|様|為';
const DENY_WORDS = new RegExp([
  `(?:拒否|拒絶|禁止)(?:(?:する|します|し|される|されます|され|とする|とします|とし|となる)${END}|${END}|し(?:て|なければ(?:なら|いけ))|(?:画面|通知|メッセージ|応答)を)`,
  `不可(?:(?:とする|とします|とし|となる|にする|である|です)${END}|${END})`,
  `エラー(?:(?:表示|画面|メッセージ|通知|応答|コード|番号|内容|文)?(?:を|が|で|に|と)?(?:表示|返|出(?:す|し|る|ます)|示|する|します|し(?:、|て)|なる|なり|とする|とし|戻|知らせ|通知|記録|終了|止(?!まら)|停止)|(?:表示|画面|メッセージ|通知|応答)?${END})`,
  '超える|超えた',
  `(?<![判決横中縦])断(?:る|ります)${END}`,
  `[てで]は(?:なら|いけ)(?:ない|ません)${END}|[てで]は(?:なら|いけ)ず|[てで]はなりません`,
  `お断り(?:(?:と(?:する|し|なる)|です|し(?:ます|、)|します|する|致|いたし|させて)|の?(?:致|頂|申し上げ)|${END})`,
  `かね(?:る|ます)${END}`,
  `以外[^。、]{0,20}${STEM}(?:ない|ません)`,
  `${STEM}(?:(?:ない|ません)(?:${END}|(?=${NOT_WAY}))|なく(?=なる|なり|し|する|[。、]|$)|ず(?=[、。]|$))`,
].join('|'));
// 「できない担当者として登録する。」「できない会員になる。」のように、文か句の終わりで区分を定める形は、言い切りとして読む
const AS_RULE = '(?:(?:と(?:して)?|に)(?:する|します|し|される|されます|され|みなす|みなします|見なす|見なされる|みなされる|なる|なります|なり|扱う|扱います|扱われる|(?:設定|指定|登録|分類|区分|変更|移行|判定|判断)(?:する|します|し|される|されます|され)?|定める|定めます|含める|含めます|入れる|回す|変わる|切り?替える|移す|移る)(?:[。、]|$)|だ(?:[。、]|$)|で(?:ある|あり|す)(?:[。、]|$|こと)|。|$)';
const CANNOT = '(?:(?:でき|させ|[えけげせぜてねべめれし])(?:ない|なくなった)|断る)';
const AS_KIND = new RegExp(`${CANNOT}(?!${NOT_WAY})${NOUN}+(?:に限り?る|(?!${NOUN})${AS_RULE})`);
// 「来館できない利用者は電話で申し込める」のように、できない人や場合を主題にして別のことを述べる形。中身を定める文（「〜とする」「〜に限る」）は含めない
const DEFINES = /(?:と(?:する|します|し)|に限(?:る|ります)|(?:とお|通)り|まで|に(?:含|当た|該当)[^。]*|である|です|だ)(?:。|、|$)/;
const DENY_WHOM = new RegExp(`${CANNOT}(?:利用者|会員|職員|担当者?|人|方(?![式針法向面策])|者|場合|とき|時(?:間帯|間(?!帯)|刻|期|点|(?![間刻期点])))(?!${NOUN})(?:[はもが、（(]|から|向け|の(?:場合|ため|とき|氏名|人数|件数|数|一覧|連絡先|電話)|に(?:は|も|対し|向け|代わ|かわ|変わり)|へ(?:は|の)|で(?:は|も)|に[^。、]{0,12}(?:を|に)?(?:案内|通知|連絡|送|伝え|知らせ|お知らせ|示|表示|渡|電話|郵便))([^。]*(?:。|$))`, 'gu');
// できないことを表さない打消し。「含めない」「通知されない」「表示しない」など
const PLAIN_NEG = new RegExp(`(?:(?:し|され|は|が|も|で|て|に|[かがさたなばまらわ]|い|${[
  '含め|求め|止め|決め|始め|終え|伝え|変え|加え|数え|見え|消え|増え|考え|覚え|与え|備え|控え|越え|分け|(?<!受け?)付け|続け|設け|向け|避け|掛け|かけ|並べ|比べ|調べ|合わせ|失わせ|待たせ|載せ|乗せ|知らせ|任せ|捨て|立て|当て|混ぜ|兼ね|重ね|忘れ|離れ|触れ|流れ|遅れ|壊れ|漏れ|現れ',
  '教え|超え|整え|揃え|そろえ|抑え|抱え|迎え|届け|預け|抜け|欠け|上げ|下げ|投げ|妨げ|告げ|広げ|つなげ|済ませ|寄せ|伏せ|育て|隔て|尋ね|訪ね|述べ|食べ|集め|高め|確かめ|まとめ|改め|定め|勧め|薦め|やめ|埋め|占め|締め|閉め|留め|努め|早め|外れ|崩れ|ずれ|隠れ',
  '含まれ|行われ|使われ|書かれ|失われ|扱われ|問われ|開かれ|置かれ|呼ばれ|選ばれ|結ばれ|読まれ|生まれ|言われ',
].join('|')}))(?:ない|ません|なく|なけれ|ず)`, 'gu');
const ANY_DENY = new RegExp(`拒否|拒絶|禁止|不可(?![欠逆視侵分避])|エラー|(?<![判決横中縦])断り|(?<![判決横中縦])断(?:る|ります)|ない|ません|なく|なけれ|かね(?:る|ます|て)|[えけげせぜねべめれき]ず`);
// 「却下する」「〜以外には交付しない」のように、断る側とも、ほかの説明とも読める言い方。確かめる対象にする
const MAY_DENY = new RegExp(`(?:却下|謝絶|辞退|阻止|遮断|ブロック)(?:する|します|し|される|されます|され|とする|とします|とし)${END}|禁(?:ずる|じる|じます|じられ)|(?:はじ|弾)(?:く|きます|かれる)${END}|締め?切(?:る|ります)${END}|以外[^。、]{0,20}(?:ない|ません)${END}`);
// 「できなくても」のように、できないことを妨げにしない言い方
const EVEN = /[^\s、。]{0,8}?(?:なくても|なくとも|ずとも)/gu;
// 語はあっても拒否の条件ではない言い方。探す前に除く
const NO_ERROR = 'エラー(?:表示|画面|メッセージ)?[がをもはにと]?(?:な(?:[くし]|けれ|かっ)|無[くし]|ない|ありません|(?:出|発生し|発生させ|起き|し|表示し)(?:な(?:い|く|けれ|かっ)|ず|ません)|出さ(?:な(?:い|けれ|かっ)|ず)|起こ(?:ら(?:な(?:い|けれ|かっ)|ず)|りません|さ(?:な(?:い|けれ|かっ)|ず))|なら(?:な(?:い|けれ|かっ)|ず)|なりません|せず|返さ(?:な(?:い|けれ|かっ)|ず)|表示せず)';
const NOT_DENY = new RegExp(`${NO_ERROR}|(?:拒否|拒絶|禁止)[をは]?(?:(?:し|され)(?:ない(?!わけ|こと[はが])|な(?:く|かっ)|ません)|せず|されず)|断り(?:も|が)?な[くし]`, 'g');
// ほかの打消し。拒否の条件かどうかを決められないので、確かめる対象として示すだけにする
const NOT_NEG = /欠かせない|やむを得ない|差し支えない|問題(?:が|は)?ない|限らない|かもしれない|(?:かか|関)わらず|問わ(?:ない|ず)|だけでなく|のみならず|少な[いく]|間もなく|まもなく|必ず|[ま先]ず[、は]|はず|いずれ|ないし/g;
const EDGE_WORDS = /[0-9][0-9,.]*\s*[^\s0-9、。,.]{0,8}?\s*(?:以下|以上|未満|以内|まで|を超え|超)/;
// 言い切りと読むのは、拒否の述語が文の最後にあるときだけ。「拒否、承認の件数を集計する」「できないため、代理人が申し込む」のように、
// 後ろに別の述語が続く文は、断定せずに確認待ちにする。語を足して断定を増やさない（足すほど、拒否でない文を断定する）
const DO = '(?:する|します|される|されます|致します|いたします)';
const CLOSE = new RegExp(`^(?:[）)]|${DO}|なる|なります|(?:申し上げ|し上げ|げ)(?:る|ます)|(?:もの|こと|よう)(?:と|に)(?:${DO}|なる)|ことを?|もの|(?:${NOT_WAY})[いり]?(?:(?:と|に)(?:${DO}|なる)|で[一-龠]{2}${DO}|です|である)|時間(?:帯)?(?:です|である|とする)|画面を用意する|いただく場合がある|し?ます|る|、(?:終了|窓口へ案内)${DO}|、理由を示す)*$`);
// 単独では拒否と限らない語。「超える」は、窓口の扱いに回す文だけを拒否と読む。「してはならない」は、利用者の操作を止める語に付くときだけを拒否と読む
const OVER = /超え(?:る|た)[^、。]{0,12}は、?窓口/; const MUST_NOT = /(?:表示|閲覧|参照|変更|更新|登録|削除|申請|利用|使用|接続)(?:し)?$/;
const FAULT = /失敗|通信|接続でき|障害|故障|切れ|切断/;
const firmOk = (x, m, kind) => {
  const said = m[0]; const tail = x.slice(m.index + said.length);
  if (said.startsWith('超え')) return OVER.test(x);
  if (kind) return !/場合|とき|時(?!間)/.test(said) && /者|人|員|客|時間/.test(said) && (/担当者/.test(said) || !/登録|分類|区分/.test(said));
  if (/^[てで][はも]/.test(said) && !MUST_NOT.test(x.slice(0, m.index))) return false;
  if (said.startsWith('エラー') && (FAULT.test(x) || /記録|通知|知らせ|止|終了|なる|なり/.test(said) || x.trim() === said)) return false;
  return CLOSE.test(tail);
};
const firmOf = (t) => {
  for (const x of t.split('。')) for (const [re, kind] of [[DENY_WORDS, false], [AS_KIND, true]]) for (const m of x.matchAll(new RegExp(re.source, 'g'))) if (firmOk(x, m, kind)) return m[0];
  return '';
};
const denyOf = (text) => {
  const t = text.replace(/出来/g, 'でき').replace(OBLIGE, '').replace(NOT_DENY, '').replace(NOT_NEG, '');
  const sure = t.match(DENY_WORDS)?.[0] || t.match(AS_KIND)?.[0];
  const firm = sure && firmOf(t); if (firm) return { said: firm, sure: true }; if (sure) return { said: sure, sure: false, doubt: true };
  const rest = t.replace(DENY_WHOM, (all, tail) => (DEFINES.test(tail) ? all : tail)).replace(EVEN, '');
  const doubt = rest.match(MAY_DENY)?.[0] || rest.replace(PLAIN_NEG, '').match(ANY_DENY)?.[0];
  if (doubt) return { said: doubt, sure: false, doubt: true };
  const said = t.match(ANY_DENY)?.[0];
  return said ? { said, sure: false } : null;
};
/** 要求の文から、拒否の条件に当たる語を返す。sure は拒否すると言い切っているか、doubt は文から決められないか。
 * 改行と空白は、語の途中とみなせる所だけを詰めた文と、すべて詰めた文の両方で読み、読みが分かれたら決められない文とする。 */
const denyIn = remember((text) => {
  const l = [text.replace(/(?<![るすただいうくむぐぶつぬん。、])\s+/g, ''), text.replace(/\s+/g, '')].map(denyOf); const firm = l.find((x) => x?.sure || x?.doubt);
  return !firm ? l.find(Boolean) || null : l.every((x) => x?.sure) ? firm : { said: firm.said, sure: false, doubt: true };
});
// 要求の文ごとに読む。1つの要求に文が2つ以上あるとき、読み取れた文の陰に、読み取れなかった文を残さない
const sentencesOf = remember((text) => text.normalize('NFKC').split(/(?<=。)|\n(?=\s*(?:[・*•●-]|[0-9]+[.)、]|\([0-9]+\)))/).map((x) => x.replace(/\s+/g, ' ').trim()).filter((x) => /[^\s。、・*•●.()-]/.test(x)));
const choiceOf = (p, r, text, choices) => { const l = lookup(choices, r.id).filter((x) => String(x.text ?? '') === text && ['deny', 'none'].includes(x.choice)); return l.find((x) => x.choice === 'deny') || l.find((x) => has(written(x.by, true)) && !isAiName(p, x.by)) || null; };
/** 拒否・確認待ち・候補のどれにも当たらなかった要求文。人が「拒否を定める／定めない」を選ぶまで残す。文が変わると、選んだ結果は使わない。 */
export function unreadDenials(p) {
  const choices = groupBy(arr(p.denyChoices).filter(isRow), (x) => sameKey(x.reqId));
  const readOne = perRow(p, 'denials', [p.denyChoices, p.aiRuns, p.aiPolicy], (r) => (isRow(r) ? uniq(sentencesOf(String(r.text || ''))).filter((x) => !denyIn(x)).map((text) => { const c = choiceOf(p, r, text, choices); return { reqId: has(r.id) ? r.id : '', text, choice: c ? c.choice : '', by: has(c?.by) ? c.by : '', at: has(c?.at) ? c.at : '' }; }) : [])); const rows = arr(p.requirements).flatMap((r) => readOne(r));
  return { rows, open: rows.filter((x) => !x.choice).length, deny: rows.filter((x) => x.choice === 'deny').length };
}
// 必須一覧だけで決まるもの
function readRequired(p) {
  const reqRaw = arr(p.requiredTests);
  const required = []; const seen = new Map(); const dupReq = []; const clash = [];
  for (const t of reqRaw) {
    const k = keyOf(t.testId, t.condition);
    const all = JSON.stringify(Object.entries(t).filter(([, v]) => has(v)).sort(([a], [b]) => cmp(a, b))); if (seen.has(k)) { dupReq.push(k); if (seen.get(k) !== all) clash.push(k); } else { seen.set(k, all); required.push({ ...t, key: k }); }
  }
  const ids = new Set(required.map((t) => t.testId)); const byTest = groupBy(required, (t) => [t.testId]); const reqOf = new Map(required.map((t) => [t.key, t]));
  const foldPair = (x) => JSON.stringify([fold(x.testId), fold(x.condition)]); const foldPairs = new Set(required.map(foldPair)); const foldIds = groupBy(ids, (id) => [fold(id)]);
  return { required, dupReq, clash, ids, byTest, reqOf, foldPair, foldPairs, foldIds };
}
const BAD = ['fail', 'error'];
// 試験結果の1行だけで決まるもの。k は、必須一覧と同じ組なら一覧の側の文字列を使い、照合のたびに文字を比べない。as は分類を付けた行で、同じ行と同じ分類なら同じ物を返す
const readRow = (version, asOf, reqOf) => (r) => {
  const own = keyOf(r.testId, r.condition); const k = reqOf.get(own)?.key ?? own; const status = VALID_STATUS.includes(r.status) ? r.status : 'unknown'; const made = {};
  const bad = BAD.includes(r.status); const mine = r.version === version; const dated = validDate(r.at); const later = past(asOf, r.at);
  return { r, k, status, bad, mine, row: { ...r, status }, day: dated ? String(r.at).slice(0, 10) : '', late: later === true, undated: ['pass', 'fail', 'error'].includes(r.status) && later !== false && !(dated && !validDate(asOf)), as: (c) => (made[c] ||= { ...r, status, class: c }) };
};
// 必須一覧と試験結果の照合。要求と不具合のほかの項目が変わっただけなら、前回の結果を使う
function matchTests(p) {
  const F = []; const A = (...x) => F.push(finding('テスト監査', ...x));
  const version = p.project?.candidateVersion || ''; const asOf = p.project?.asOf || '';
  const { required, dupReq, clash, ids, byTest, reqOf, foldPair, foldPairs, foldIds } = keep(p, '必須一覧', p.requiredTests, () => readRequired(p));
  const rows = arr(p.testResults); const facts = rows.map(perRow(p, 'results', [version, asOf, p.requiredTests], readRow(version, asOf, reqOf)));
  if (dupReq.length) A('TA-17', 'Medium', '必須一覧に同じ試験と条件の組が重複', 'required', `重複: ${list(dupReq)}${clash.length ? `。内容が食い違う: ${list(uniq(clash))}` : ''}`, '必須一覧の版を確認し、重複を除いて再確定する。', ROLE.qa, '4.19', clash.length ? { status: '不明' } : {});
  const failedNow = new Set(facts.filter((f) => f.mine && f.bad).map((f) => f.k));
  const authors = authorsOf(p); const exempt = new Map(); const exemptions = [];
  for (const e of arr(p.exemptions)) {
    const k = keyOf(e.testId, e.condition); const t = reqOf.get(k); const why = [];
    if (!t) { exemptions.push({ ...e, key: k, accepted: false, why: ['必須一覧にない'] }); continue; }
    if (!has(e.reason)) why.push('理由が空欄');
    const au = authority(p, e.approvedBy, 'exempt', authors); if (au.state !== 'ok') why.push(au.why);
    if (!has(e.version)) why.push('承認した版が空欄'); else if (e.version !== version) why.push(`前の版（${e.version}）での承認`);
    if (!has(e.due)) why.push('失効日が空欄'); else if (past(e.due, asOf)) why.push(`失効（${e.due}）`); else if (past(e.due, asOf) === null) why.push(noCompare(e.due, asOf));
    if (t.critical) why.push('重要な試験は対象外にできない');
    if (failedNow.has(k)) why.push('対象版で不合格か実行エラーの結果がある');
    exemptions.push({ ...e, key: k, accepted: !why.length, why });
    if (!why.length) exempt.set(k, e); else A('TA-19', 'High', '認められない対象外', k, `${k}: ${why.join('、')}`, '対象外の判断を認めず、必須試験として再確認する。', ROLE.qa, '4.19');
  }

  const passSeen = new Set(); const byKey = new Map(required.map((t) => [t.key, []]));
  const other = new Map(required.map((t) => [t.key, { old: 0, cond: 0 }]));
  const marks = facts.map(({ r, k, status, row }) => {
    let cls;
    const same = byKey.get(k);
    if (!ids.has(r.testId)) cls = '任意試験';
    else if (!has(version) || r.version !== version) {
      cls = '旧版での実行';
      if (other.has(k)) other.get(k).old += 1;
    } else if (!same) {
      cls = '条件不一致';
      for (const t of byTest.get(r.testId)) other.get(t.key).cond += 1;
    } else {
      same.push(row);
      if (status === 'pass') { cls = passSeen.has(k) ? '重複実行' : '有効な必須試験'; passSeen.add(k); }
      else if (status === 'fail') cls = '不合格';
      else if (status === 'error') cls = '実行エラー';
      else if (status === 'unknown') cls = '結果不明';
      else cls = 'スキップ・中立・未実行';
    }
    return cls;
  });

  const WORST_FIRST = ['不合格', '結果不安定', '実行不能', '有効記録なし', '合格確定'];
  const stateOf = (rs, k) => {
    const n = (s) => rs.filter((r) => r.status === s).length; const pass = n('pass'); const fail = n('fail'); const err = n('error');
    if (pass && fail) return { state: '結果不安定', reason: `同じ版と条件で合格${pass}・不合格${fail}` };
    if (fail) return { state: '不合格', reason: `不合格${fail}` };
    if (pass) return { state: '合格確定', reason: err ? `合格${pass}（ほかに実行エラー${err}）` : `合格${pass}` };
    if (err) return { state: '実行不能', reason: `実行エラー${err}。合否は未確定` };
    const o = other.get(k);
    return { state: '有効記録なし', reason: rs.length ? 'スキップ・中立・未実行・結果不明のみ' : o.old ? (has(version) ? '前の版の結果のみ' : '対象版が未入力で版を照合できない') : o.cond ? '別の条件の結果のみ' : '結果の提出なし' };
  };
  const judgeItem = (t) => {
    if (exempt.has(t.key)) return { ...t, state: '対象外（承認済み）', reason: `${exempt.get(t.key).reason}（承認: ${exempt.get(t.key).approvedBy}）`, rows: 0 };
    const rs = byKey.get(t.key);
    // 1つの試験IDに引数違いなどの別々の試験があり、名前がすべて残っているときは、名前ごとに見て最も悪い状態を採る
    const names = rs.every((r) => has(r.name)) ? uniq(rs.map((r) => r.name)) : [];
    if (names.length > 1) {
      const named = groupBy(rs, (r) => [r.name]); const each = names.map((name) => ({ name, ...stateOf(named.get(name), t.key) }));
      const state = WORST_FIRST.find((x) => each.some((e) => e.state === x)); const hit = each.filter((e) => e.state === state);
      return { ...t, state, reason: state === '合格確定' ? `合格${rs.filter((r) => r.status === 'pass').length}` : `${uniq(hit.map((e) => e.reason)).join('、')}: ${list(hit.map((e) => e.name), 3)}（同じ試験IDの試験は${names.length}件）`, rows: rs.length };
    }
    const { state, reason } = stateOf(rs, t.key);
    return { ...t, state, reason, rows: rs.length };
  };
  // 結果の行・対象外の承認・ほかの版や条件の結果の有無が前回と同じ試験は、前回の判定を使う
  const lastItem = perRow(p, 'items', [version], () => ({ item: null })); const sameRows = (a, b) => a.length === b.length && a.every((x, i) => x === b[i]);
  const items = required.map((t) => {
    const m = lastItem(t); const e = exempt.get(t.key); const rs = byKey.get(t.key); const o = other.get(t.key);
    if (!m.item || m.e !== e || m.old !== o.old > 0 || m.cond !== o.cond > 0 || !sameRows(m.rs, rs)) { m.item = judgeItem(t); m.e = e; m.rs = rs; m.old = o.old > 0; m.cond = o.cond > 0; }
    return m.item;
  });
  // 結果が揺れた条件の合格行は、有効な合格として数えない
  const unstable = new Set(items.filter((i) => i.state === '結果不安定').map((i) => i.key));
  if (unstable.size) facts.forEach((f, i) => { if (unstable.has(f.k) && ['有効な必須試験', '重複実行', '不合格'].includes(marks[i])) marks[i] = '結果不安定'; });
  const classified = facts.map((f, i) => f.as(marks[i])); const breakdown = Object.fromEntries(ROW_CLASSES.map((c) => [c, 0])); for (const c of marks) breakdown[c] += 1;

  const needed = items.filter((i) => !i.state.startsWith('対象外'));
  const valid = needed.filter((i) => i.state === '合格確定').length;
  const byState = Object.fromEntries(TEST_STATES.map((s) => [s, needed.filter((i) => i.state === s).length]));
  const passRows = facts.filter((f) => f.r.status === 'pass').length; const sufficiency = pct(valid, needed.length); const reported = pct(passRows, rows.length);

  for (const i of needed) {
    if (i.state === '合格確定') continue; // 所見になるのは、合格を確かめられない試験だけ
    const label = `${i.key}${i.title ? `「${i.title}」` : ''}`;
    if (i.state === '有効記録なし') A(i.reason.startsWith('スキップ') ? 'TA-09' : 'TA-01', 'Critical', i.reason.startsWith('スキップ') ? '必須試験がスキップ・中立のまま' : '必須試験の有効な記録がない', i.key, `${label}: ${i.reason}（対象版 ${version || '未指定'}）`, '試験選択と対象版を是正し、現行版で必須試験をすべて再実行する。', ROLE.qa, '3.18');
    if (i.state === '不合格') A('TA-02', i.critical ? 'Critical' : 'High', '必須試験が不合格', i.key, `${label}: ${i.reason}`, '原因を修正し、修正版で対象条件を再評価する。修正前の失敗記録は残す。', ROLE.dev, '3.18');
    if (i.state === '結果不安定') A('TA-07', 'High', '同じ版と条件で結果が揺れている', i.key, `${label}: ${i.reason}`, '成功だけを採用せず、発生条件を調べる。', ROLE.qa, '3.18');
    if (i.state === '実行不能') A('TA-08', 'High', '実行エラーで合否を確定できない', i.key, `${label}: ${i.reason}`, '検証基盤を復旧し、同じ版で再実行する。実装は推測で変えない。', ROLE.infra, '4.4');
  }
  // 試験の判定は、結果の行が前回と同じなら同じ物なので、判定ごとに覚えられる
  const conflicts = uniq(needed.flatMap(perRow(p, 'conflicts', [version], (i) => {
    if (byKey.get(i.key).length < 2) return NONE;
    const runs = groupBy(byKey.get(i.key).filter((r) => has(r.runId)), (r) => [r.runId]);
    return [...runs.keys()].filter((id) => { const l = runs.get(id).filter((r) => ['pass', 'fail'].includes(r.status)); if (l.length < 2) return false; const mixed = (x) => uniq(x.map((r) => r.status)).length > 1; return l.every((r) => has(r.name)) ? [...groupBy(l, (r) => [r.name]).values()].some(mixed) : mixed(l); }).map((id) => `${i.key}（${id}）`);
  })));
  if (conflicts.length) A('TA-21', 'High', '同じ実行番号に合格と不合格がある', conflicts[0], list(conflicts), '原記録の訂正履歴を照会し、判定を保留する。', ROLE.qa, '4.19');
  const cnt = (c) => breakdown[c]; const idsOf = (c) => list(facts.filter((f, i) => marks[i] === c).map((f) => f.k));
  if (cnt('旧版での実行')) A('TA-03', 'High', '別の版の結果が提出に含まれる', 'results', `${cnt('旧版での実行')}行: ${idsOf('旧版での実行')}（対象版 ${version || '未指定'}）`, '対象版を是正し、現行の提出版で再実行する。', ROLE.qa, '4.19');
  if (cnt('条件不一致')) A('TA-04', 'High', '承認した条件と異なる条件の結果が含まれる', 'results', `${cnt('条件不一致')}行: ${idsOf('条件不一致')}`, '必須一覧の条件版に合わせて再実行する。', ROLE.qa, '3.18');
  if (cnt('任意試験')) A('TA-05', 'Low', '任意試験が件数に含まれる', 'results', `${cnt('任意試験')}行: ${idsOf('任意試験')}`, '必須試験の欠落を任意試験で補わず、別に集計する。', ROLE.qa, '4.19');
  const filedIds = groupBy(arr(p.defects).filter((d) => d.status !== 'closed'), (d) => sameKey(d.testId)); const filed = (id) => lookup(filedIds, id).length > 0;
  // 対象版の結果のうち、必須一覧のどの条件にも当たらない行と、表記の揺れでどちらとも言えない行
  const alikeId = (v) => (foldIds.get(fold(v)) || NONE).some((id) => id !== v);
  const unlisted = perRow(p, 'unlisted', [p.requiredTests], (r) => !byKey.has(keyOf(r.testId, r.condition)) && !(ids.has(r.testId) && !has(r.condition)) && !foldPairs.has(foldPair(r)) && !alikeId(r.testId));
  const optionalFails = uniq(facts.filter(({ r, bad, mine }) => bad && mine && has(r.testId) && has(version) && unlisted(r) && !filed(r.testId)).map((f) => f.k));
  for (const k of optionalFails) A('TA-26', 'High', '必須一覧にない試験が不合格', k, `${k}: 対象版 ${version} で不合格か実行エラー。対応する不具合の起票なし`, '不具合として起票し、重大度と扱いを決めるまで保留する。', ROLE.qa, '4.19');
  if (cnt('重複実行')) A('TA-06', 'Low', '同じ必須試験の重複実行が件数に含まれる', 'results', `${cnt('重複実行')}行: ${idsOf('重複実行')}`, '試験と条件の組ごとに1件として数える。', ROLE.qa, '3.18');
  if (rows.length && needed.length && reported !== null && sufficiency < 100 && reported - sufficiency >= 5) A('TA-10', 'High', '報告の合格率と必須試験の充足率が食い違う', 'results', `報告 ${passRows}/${rows.length}（${reported}%）、必須充足 ${valid}/${needed.length}（${sufficiency}%）`, '同じ設定・担当範囲を使ったほかの成果物も照合する。', ROLE.pmo, '2.22');

  // 期待値の独立性
  const IMPL = ['impl', 'mock']; const KNOWN = ['spec', 'example', 'calc', 'invariant'];
  const based = required.some((t) => has(t.basis)) ? required : required.filter((t) => t.basis !== undefined);
  const impl = based.filter((t) => IMPL.includes(t.basis)); const unk = based.filter((t) => !IMPL.includes(t.basis) && !KNOWN.includes(t.basis));
  const independence = based.length ? { reviewed: based.length, independent: based.length - impl.length - unk.length, implDependent: impl.length, unknown: unk.length, implRate: pct(impl.length, based.length), unknownRate: pct(unk.length, based.length) } : null;
  for (const t of impl) A('TA-11', t.critical ? 'High' : 'Medium', '期待値の根拠が実装だけ', t.key, `${t.key}「${t.title || ''}」の期待値は${t.basis === 'mock' ? '内部モック' : '実装の出力'}が根拠`, t.critical ? '受入の根拠から外し、承認済みの業務例か手計算から期待値を作り直す。' : '回帰観測用と明記するか、業務上の根拠を付ける。', ROLE.qa, '3.20');
  for (const t of unk) A('TA-12', t.critical ? 'High' : 'Medium', '期待値の根拠を特定できない', t.key, `${t.key}「${t.title || ''}」の根拠が未記載`, '正本と照合するまで確認済みにしない。', ROLE.qa, '3.20');
  // 記録が全件で空欄なら1件にまとめ、一部だけなら試験ごとに示す
  const crit = needed.filter((i) => i.critical);
  const blankOf = (rule, title, action, sec, l, all) => { if (l.length && l.length === all && all > 1) A(rule, 'Medium', title, 'required', `重要な必須試験${all}件すべてで未記入: ${uniq(l.flatMap((x) => x.miss)).join('、')}`, action, ROLE.qa, sec, { status: '不明' }); else for (const x of l) A(rule, 'Medium', title, x.key, `${x.key}: ${x.miss.join('、')}が未記入`, action, ROLE.qa, sec, { status: '不明' }); };
  const firstAt = new Map();
  const undated = new Set(facts.filter((f) => f.undated).map((f) => f.k)); const late = new Set(facts.filter((f) => f.late).map((f) => f.k)); const critKeys = new Set(crit.map((i) => i.key));
  for (const { k, day: at } of facts) if (at && critKeys.has(k)) { if (!firstAt.has(k) || at < firstAt.get(k)) firstAt.set(k, at); }
  const firstRun = (k) => firstAt.get(k) || '';
  const expBad = []; const expBlank = [];
  const expectOne = (i, first) => {
    const miss = [['basisRef', '期待値の出典'], ['expectedBy', '期待値の承認者'], ['expectedAt', '期待値の承認日']].filter(([k]) => !has(i[k])).map((x) => x[1]); const why = [];
    if (has(i.expectedAt) && !validDate(i.expectedAt)) miss.push(`期待値の承認日（「${i.expectedAt}」を読めない）`); if (past(asOf, i.expectedAt)) miss.push(`期待値の承認日（${i.expectedAt} は基準日 ${asOf} より後）`); if (undated.has(i.key)) miss.push(late.has(i.key) ? `試験の実行日（基準日 ${asOf} より後）` : '試験の実行日');
    if (has(i.expectedBy) && isAiName(p, i.expectedBy)) why.push(`承認者 ${i.expectedBy} はAIの名前`);
    if (isAuthor(authors, i.expectedBy)) why.push(`承認者 ${i.expectedBy} は変更の作成者`);
    if (validDate(i.expectedAt) && first && String(i.expectedAt).slice(0, 10) > first) why.push(`承認 ${i.expectedAt}、最初の実行 ${first}`);
    return { miss, why };
  };
  const lastExpect = perRow(p, 'expected', [asOf, authors, p.aiRuns, p.aiPolicy], () => ({ v: null }));
  for (const i of crit) {
    const first = firstRun(i.key); const none = undated.has(i.key); const over = late.has(i.key); const m = lastExpect(i);
    if (!m.v || m.first !== first || m.none !== none || m.over !== over) { m.v = expectOne(i, first); m.first = first; m.none = none; m.over = over; }
    const { miss, why } = m.v;
    if (why.length) { expBad.push(i.key); A('TA-27', 'High', '期待値を実行のあとか作成者が決めている', i.key, `${i.key}: ${why.join('、')}`, '作成者以外が承認済みの出典から期待値を決め直し、再実行する。', ROLE.qa, '1.25'); } else if (miss.length) expBlank.push({ key: i.key, miss });
  }
  blankOf('TA-27', '期待値の出典か承認の記録がない', '出典・承認者・承認日を記録する。', '1.25', expBlank, crit.length);
  const expected = expBad.length ? { state: 'ng', evidence: `期待値の承認に問題: ${list(expBad)}` } : expBlank.length ? { state: 'unknown', evidence: `期待値の出典・承認の記録なし: ${list(expBlank.map((x) => x.key))}（${uniq(expBlank.flatMap((x) => x.miss)).join('、')}）` } : { state: 'ok', evidence: '' };
  const srcBad = []; const srcBlank = []; const passed = crit.filter((i) => i.state === '合格確定');
  const sources = perRow(p, 'sources', [version], (i) => byKey.get(i.key).filter((r) => r.status === 'pass').map((r) => r.source));
  for (const i of passed) { const src = sources(i); if (src.includes('independent')) continue; if (src.some((x) => x !== 'dev')) srcBlank.push({ key: i.key, miss: ['結果の発行元'] }); else { srcBad.push(i.key); A('TA-28', 'High', '重要な合格が開発担当の環境だけで出ている', i.key, `${i.key}: 発行元はすべて開発担当の環境`, '独立した検証環境で実行し直し、その結果で判定する。', ROLE.qa, '4.2'); } }
  blankOf('TA-28', '試験結果の発行元の記録がない', '結果をどの環境が出したかを記録する。', '4.2', srcBlank, passed.length);
  const source = srcBad.length ? { state: 'ng', evidence: `開発担当の環境だけ: ${list(srcBad)}` } : srcBlank.length ? { state: 'unknown', evidence: `発行元の記録なし: ${list(srcBlank.map((x) => x.key))}` } : !crit.length ? { state: 'unknown', evidence: '重要な必須試験なし' } : { state: 'ok', evidence: `重要な合格${passed.length}件は独立した環境の結果` };
  // 試験IDか版が空欄の不合格は、対象版の不合格でないと言い切れない。合否を読めない再実行も同じ
  const vague = facts.filter(({ r, status, bad, mine }) => (bad || status === 'unknown') && (!has(r.testId) || (mine && status === 'unknown') || (ids.has(r.testId) && !has(r.version))
    || (bad && (!has(r.version) || alike(r.version, version) || (mine && !byKey.has(keyOf(r.testId, r.condition)) && !unlisted(r)))))).map((f) => f.r);
  return { F: orderly(p, 'match', F).l, required, clash, byTest, authors, exempt: exempt.size, items, classified, needed, valid, byState, breakdown, sufficiency, reported, passRows, conflicts, optionalFails, impl, unk, independence, expected, source, exemptions, vague };
}
export function auditTests(p) {
  const { F: before, required, clash, byTest, authors, exempt, items, classified, needed, valid, byState, breakdown, sufficiency, reported, passRows, conflicts, optionalFails, impl, unk, independence, expected, source, exemptions, vague } = again(kept.get(p), 'matchTests', p, [], matchTests);
  const F = [...before]; const A = (...x) => F.push(finding('テスト監査', ...x)); const version = p.project?.candidateVersion || ''; const submitted = classified.length;
  if (!required.length && (submitted || arr(p.requirements).length)) A('TA-16', 'Critical', '必須試験一覧が空または未提出', 'required', `必須0件、提出${submitted}行。何を満たせば合格かを判定できない`, 'QAが承認した必須一覧を提出してから照合する。空の一覧を合格にしない。', ROLE.qa, '4.20');

  // 重要な要求ごとの許可・拒否の対。対になる要求の試験は合わせて数える
  const pairBad = []; const pairBlank = []; let pairSeen = 0; const byReq = groupBy(needed, (i) => [i.reqId]);
  for (const r of arr(p.requirements).filter((x) => x.critical)) {
    const own = byReq.get(r.id) || []; if (!own.length) continue; pairSeen += 1;
    const kinds = new Set([r.id, ...arr(r.pairReqIds)].flatMap((id) => byReq.get(id) || []).map((i) => i.polarity));
    if ((kinds.has('allow') && kinds.has('deny')) || (has(r.pairReason) && has(r.approvedBy))) continue;
    if (own.some((i) => !['allow', 'deny'].includes(i.polarity))) { pairBlank.push(r.id); A('TA-25', 'Medium', '許可・拒否の区分が未記入で、対の有無が分からない', r.id, `${r.id}: 区分が空欄の試験 ${own.filter((i) => !['allow', 'deny'].includes(i.polarity)).length}件`, '試験ごとに許可・拒否を記入する。', ROLE.qa, '1.4', { status: '不明' }); }
    else { pairBad.push(r.id); A('TA-25', 'High', kinds.has('allow') ? '重要な要求に拒否される例の試験がない' : '重要な要求に許可される例の試験がない', r.id, `${r.id}: ${own.length}件すべて${kinds.has('allow') ? '許可' : '拒否'}`, '欠けている側の試験を足すか、対になる要求か片方だけでよい理由を記録する。', ROLE.qa, '1.4'); }
  }
  // 重要でない要求でも、文に拒否の条件か数値の境界があるのに試験がなければ示す。読み取れない文は、人が「拒否を定める」と選んだものを使う
  const unread = unreadDenials(p); const choseDeny = groupBy(unread.rows.filter((x) => x.choice === 'deny'), (x) => sameKey(x.reqId));
  for (const r of arr(p.requirements)) {
    const own = byReq.get(r.id) || []; if (!own.length) continue; const text = String(r.text || '').normalize('NFKC');
    const chosen = lookup(choseDeny, r.id)[0]; const deny = chosen ? { said: chosen.text, sure: true } : denyIn(text); const said = deny?.said; const waived = has(r.pairReason) && has(r.approvedBy);
    if (!r.critical && said && !waived) {
      const both = [r.id, ...arr(r.pairReqIds)].flatMap((id) => byReq.get(id) || []); const blank = both.filter((i) => !['allow', 'deny'].includes(i.polarity)).length;
      if (!both.some((i) => i.polarity === 'deny') && deny.doubt) {
        pairBlank.push(r.id);
        A('TA-30', 'Medium', '拒否の条件かどうかを文から決められず、拒否される例の試験がない', r.id, `${r.id}: 要求の文に「${said}」、試験${both.length}件`, '拒否する条件なら拒否される例の試験を足す。そうでなければ、許可だけでよい理由と承認者を要求に記録する。', ROLE.qa, '1.4', { status: '不明' });
      } else if (!both.some((i) => i.polarity === 'deny') && !deny.sure) {
        A('TA-30', 'Medium', '拒否の条件かもしれない文があり、拒否される例の試験がない', r.id, `${r.id}: 要求の文に「${said}」、試験${both.length}件`, '拒否する条件なら拒否される例の試験を足す。そうでなければ、許可だけでよい理由と承認者を要求に記録する。', ROLE.qa, '1.4', { status: '候補' });
      } else if (!both.some((i) => i.polarity === 'deny')) {
        (blank ? pairBlank : pairBad).push(r.id);
        A('TA-30', blank ? 'Medium' : 'High', blank ? '拒否の条件がある要求で、許可・拒否の区分が未記入の試験がある' : '要求に拒否の条件があるのに、拒否される例の試験がない', r.id, `${r.id}: 要求の文に「${said}」、${blank ? `区分が空欄の試験 ${blank}件` : `試験${both.length}件すべて許可`}`, blank ? '試験ごとに許可・拒否を記入する。' : '拒否される例の試験を足すか、許可だけでよい理由と承認者を要求に記録する。', ROLE.qa, '1.4', blank ? { status: '不明' } : {});
      }
    }
    const edge = text.match(EDGE_WORDS)?.[0]; if (edge && own.length < 2) A('TA-31', 'Medium', '境界の両側を確かめる試験が足りない', r.id, `${r.id}: 要求の文に「${edge}」、必須試験 ${own.length}件`, '境界ちょうどの値と、1つ外の値の試験を足す。', ROLE.qa, '1.24');
  }
  const pairs = !pairSeen && !pairBad.length && !pairBlank.length ? { state: 'unknown', evidence: '重要な要求に対応する試験なし' } : pairBad.length ? { state: 'ng', evidence: `片方だけ: ${list(pairBad)}` } : pairBlank.length ? { state: 'unknown', evidence: `区分が未記入: ${list(pairBlank)}` } : { state: 'ok', evidence: `重要な要求${pairSeen}件すべて許可・拒否の両方` };

  // 確定した必須一覧との差
  const bl = p.requiredBaseline; const diff = []; let baseline;
  if (!arr(bl?.items).length) baseline = { state: 'unknown', evidence: '必須一覧を確定した記録なし' };
  else {
    const now = new Map(required.map((t) => [t.key, t])); const then = new Set(bl.items.map((t) => keyOf(t.testId, t.condition)));
    for (const b of bl.items) {
      const k = keyOf(b.testId, b.condition); const t = now.get(k); const put = (sev, what) => { diff.push({ key: k, what }); A('TA-24', sev, '確定した必須一覧が承認なしに変わっている', k, `${k}: ${what}（確定版 ${bl.version || '空欄'}）`, '変更の理由を確かめ、QA責任者が一覧を確定し直すまで保留する。', ROLE.qa, '4.19'); };
      if (!t) { const moved = (byTest.get(b.testId) || NONE).find((x) => !then.has(x.key)); put('Critical', moved ? `条件が「${b.condition ?? ''}」から「${moved.condition ?? ''}」に変わった` : '一覧から外れた'); continue; }
      if (b.critical && !t.critical) put('Critical', '重要の指定が外れた');
      const ch = [['reqId', '要求'], ['title', '確認内容'], ['polarity', '許可・拒否']].filter(([f]) => (b[f] ?? '') !== (t[f] ?? '')).map((x) => x[1]); if (ch.length) put('High', `${ch.join('・')}が変わった`);
    }
    const added = required.filter((t) => !then.has(t.key)).length; const au = authority(p, bl.approvedBy, 'baseline', authors);
    baseline = diff.length ? { state: 'ng', evidence: `確定後の変更 ${diff.length}件: ${list(diff.map((d) => `${d.key} ${d.what}`), 3)}` } : au.state !== 'ok' ? { state: au.state, evidence: `一覧の承認者を認められない: ${au.why}` } : bl.items.some((b) => typeof b.critical !== 'boolean') ? { state: 'unknown', evidence: `確定した一覧に、重要かどうかの記録がない: ${list(bl.items.filter((b) => typeof b.critical !== 'boolean').map((b) => keyOf(b.testId, b.condition)))}` } : !validDate(bl.at) ? { state: 'unknown', evidence: '必須一覧を確定した日の記録なし' } : { state: 'ok', evidence: `確定版 ${bl.version || '空欄'}（${bl.approvedBy}、${bl.at || '日付なし'}）と一致${added ? `。確定後の追加 ${added}件` : ''}` };
  }
  // 同じ試験の定義が2通りあると、どちらを必須とするか決められない
  if (clash.length && baseline.state === 'ok') baseline = { state: 'unknown', evidence: `必須一覧に内容の違う重複がある: ${list(uniq(clash))}` };
  baseline = { ...baseline, diff };

  // 標本の結果から言える範囲（失敗0件の片側95%上限、それ以外は両側95%区間）
  const samples = arr(p.samples).map((x) => {
    const n = num(x.trials); const f = num(x.failures); const allow = num(x.allowRate); if (!(n > 0) || f === null || f > n) return { ...x, upper: null, low: null, high: null, needed: null, ok: null };
    const w = wilson(n - f, n); const raw = f ? 100 - wilsonRaw(n - f, n).low : (1 - 0.05 ** (1 / n)) * 100; const upper = f ? round(100 - w.low, 2) : round(raw, 2);
    return { ...x, upper, ...w, needed: allow > 0 && allow < 100 ? zeroFailureRuns(allow / 100) : null, ok: allow === null ? null : raw <= allow + 1e-9 }; // 丸めた上限で比べると、わずかに超えるものを見逃す
  });
  for (const x of samples) if (x.ok !== true) A('TA-29', 'Medium', x.ok === null ? '標本の件数か許容する失敗の率が未入力' : '回数が足りず、許容する失敗の率を満たすと言えない', x.id, x.ok === null ? `${x.id}: 計算できない` : `${x.id}: ${x.trials}回中の失敗${x.failures}件。失敗の率の上限 ${x.upper}%、許容 ${x.allowRate}%${x.upper <= x.allowRate ? '（丸める前の値では許容を超える）' : ''}${x.needed ? `、失敗0件で必要な回数 ${x.needed}回` : ''}`, '回数を増やすか、言える範囲を付けて報告する。', ROLE.qa, '3.25', x.ok === null ? { status: '不明' } : {});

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
    const finished = new Set(done); const noPlan = (r) => !(num(r.planned) > 0); const bad = reps.filter((r) => r.critical !== false && (arr(r.results).includes('fail') || noPlan(r) || !finished.has(r))).map((r) => { const l = [typeof r.critical === 'boolean' ? '' : '重要かどうか 未記入', noPlan(r) ? '計画回数 空欄' : ''].filter(has); return `${r.caseId}${l.length ? `（${l.join('、')}）` : ''}`; });
    if (bad.length) A('TA-20', 'High', '重要な反復試験に違反または未完了がある', bad[0], list(bad), '一度でも違反した条件は合格にせず、計画回数を満たすまで保留する。', ROLE.qa, '3.22');
  }

  if (vague.length) A('TA-24', 'High', '対象版の結果か判別できない不合格・不明がある', 'results', `${vague.length}行: ${list(vague.map((r) => r.testId || '試験IDなし'))}`, '試験ID・版・合否を原本で確かめて補う。', ROLE.qa, '4.19', { status: '不明' });

  const reasons = [];
  if (!required.length) reasons.push('必須試験一覧がない');
  else if (valid < needed.length) reasons.push(`必須試験 ${needed.length}件のうち ${needed.length - valid}件で合格を確認できない`);
  if (!needed.length && required.length) reasons.push('必須試験がすべて対象外になっている');
  if (baseline.state === 'ng') reasons.push(`必須一覧が確定後に変わった（${baseline.diff.length}件）`);
  if (mutation?.criticalSurvived.length) reasons.push(`重要な誤りの未検出 ${mutation.criticalSurvived.length}件`);
  const depCrit = [...impl, ...unk].filter((t) => t.critical);
  if (depCrit.length) reasons.push(`重要な試験 ${depCrit.length}件の期待値が独立していない`);
  if (vague.length) reasons.push(`対象版の結果か判別できない不合格・不明が ${vague.length}件ある`);
  if (conflicts.length) reasons.push('同じ実行番号に矛盾した結果がある');
  if (F.some((f) => f.ruleId === 'TA-20')) reasons.push('重要な反復試験に違反または未完了がある');
  return {
    available: required.length > 0 || submitted > 0, version,
    verdict: reasons.length ? '受入保留の勧告' : '受入可の勧告', reasons,
    summary: { required: required.length, exempt, needed: needed.length, valid, missing: needed.length - valid, sufficiency, submitted, reportedPass: passRows, reportedRate: reported, byState, breakdown },
    unread, items, rows: classified, independence, mutation, repeat, exemptions, optionalFails, expected, source, pairs, baseline, samples, findings: orderly(p, '試験', F).sorted,
  };
}

// ---- 要求仕様レビュー（語と条件の抜けの検出。結果は指摘候補） ----
export function reviewRequirements(p, cat) {
  const { F, reqs, designs, designFindings, sorted } = again(kept.get(p), '要求の所見', p, [cat], (q) => readRequirements(q, cat));
  const said = p.findingStatus; const open = !said || !Object.keys(said).length ? F : F.filter((f) => !settled(p, f));
  const flagged = uniq(open.flatMap((f) => f.target.split('・')));
  return { available: reqs.length > 0, total: reqs.length, flagged: flagged.length, clean: reqs.length - flagged.length, open: open.length, designs: { total: arr(p.designs).length, read: designs.length, findings: designFindings }, openMajor: open.filter((f) => ['Critical', 'High'].includes(f.severity)).length, findings: sorted };
}
function readRequirements(p, cat) {
  const F = []; const reqs = arr(p.requirements);
  const rules = cat.specRules.map((r) => ({ ...r, w: r.when.map((x) => new RegExp(x)), u: r.unless.map((x) => new RegExp(x)) }));
  const push = (rule, sev, title, target, ev, action, owner, sec, extra) => F.push(finding('要求レビュー', rule, sev, title, target, ev, action, owner, sec, extra));
  const words = keep(p, 'words', cat.specRules, () => remember((text) => rules.flatMap((rule) => {
    const hits = uniq(rule.w.map((w) => text.match(w)?.[0]).filter(Boolean));
    if (!hits.length || rule.u.some((u) => u.test(text))) return [];
    const lack = arr(rule.items).filter(([, re]) => !new RegExp(re).test(text)).map((x) => x[0]); if (rule.items && !lack.length) return [];
    return [[rule, `「${hits.join('」「')}」${lack.length ? `。書かれていない項目: ${lack.join('、')}` : ''}`]];
  })));
  // 設計の内容にも、要求と同じ語句の規則を当てる
  const designs = arr(p.designs).filter((d) => isRow(d) && has(d.text));
  const designFindings = designs.flatMap((d) => words(String(d.text)).map(([rule, ev]) => finding('設計レビュー', rule.id, rule.severity, rule.title, d.id, ev, rule.action, ROLE.arch, rule.section, { status: '候補', question: rule.question })));
  const seen = new Map(); const readOne = perRow(p, 'requirement', [cat], (r) => {
    const F = []; const push = (rule, sev, title, target, ev, action, owner, sec, extra) => F.push(finding('要求レビュー', rule, sev, title, target, ev, action, owner, sec, extra)); const text = String(r.text || '');
    for (const [rule, ev] of words(text)) push(rule.id, rule.severity, rule.title, r.id, ev, rule.action, ROLE.ba, rule.section, { status: '候補', question: rule.question });
    if (!text.trim()) push('RQ-20', 'High', '要求本文が空', r.id, '本文なし', '要求本文を記載する。', ROLE.ba, '1.7');
    if (!has(r.version) || !has(r.approvedBy)) push('RQ-18', 'High', '要求の版または承認者がない', r.id, `版: ${r.version || '空欄'}、承認者: ${r.approvedBy || '空欄'}`, '業務責任者が版を指定して承認するまで、依存する実装を始めない。', ROLE.po, '2.2');
    return F;
  });
  for (const r of reqs) {
    F.push(...readOne(r));
    if (seen.has(r.id)) push('RQ-21', 'High', '要求IDが重複', r.id, `同じIDの要求が2件以上`, 'IDを振り直し、変更前後の対応を残す。', ROLE.ba, '1.8');
    seen.set(r.id, true);
  }
  // 同じ対象に異なる数値: 「<対象>の上限は N 円」型を要求間で比較する
  const lim = new Map(); const amounts = keep(p, '数値', cat, () => remember((text) => {
    const re = /([一-龥ァ-ヶーA-Za-z0-9]{2,16}?)(?:の|は)?(上限|下限|最大|最小|保存期間|有効期限|保持期間)(?:値|額|数)?(?:は|を|が)?(?:、|,)?(?:1回)?([0-9０-９,]+)\s*(円|件|日|秒|分|時間|点|ポイント|年|か月|ヶ月|人|冊)/g;
    return [...text.matchAll(re)];
  }));
  for (const r of reqs) {
    for (const m of amounts(String(r.text || ''))) {
      const k = `${m[1]}|${m[2]}|${m[4]}`; const v = m[3].replace(/[０-９]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xFEE0)).replace(/,/g, '');
      if (!lim.has(k)) lim.set(k, []);
      lim.get(k).push({ id: r.id, v, unit: m[4], noun: m[1], kind: m[2] });
    }
  }
  for (const v of lim.values()) {
    if (uniq(v.map((x) => x.v)).length > 1) push('RQ-19', 'High', '要求どうしで数値が食い違う', uniq(v.map((x) => x.id)).join('・'), `${v[0].noun}の${v[0].kind}: ${v.map((x) => `${x.id}＝${x.v}${x.unit}`).join('、')}`, '正本を決め、食い違う要求を同じ変更番号で直す。', ROLE.po, '1.9', { status: '候補', question: `${v[0].noun}の${v[0].kind}はどちらが正しいですか。` });
  }
  // 同じ主体と操作に許可と拒否がある要求。許可・拒否の語を除いた語の組が一致したときだけ候補にする
  const sayIn = keep(p, '許可と拒否', cat, () => remember((text) => text.split(/[。\n]/).flatMap((x) => {
    const deny = /(拒否|禁止|できない|認めない|不可)/.test(x); const allow = !deny && /(許可|できる|認める|可能)/.test(x); if (!deny && !allow) return [];
    const words = uniq(x.replace(/許可|拒否|禁止|認め|不可|可能/g, ' ').match(/[一-龥ァ-ヶーA-Za-z0-9]+/g) || []).sort(cmp); return words.length < 2 ? [] : [{ deny, key: words.join('|') }];
  })));
  const says = reqs.flatMap((r) => sayIn(String(r.text || '')).map((x) => ({ id: r.id, ...x })));
  const pairsSeen = new Set(); const denies = groupBy(says.filter((x) => x.deny), (x) => [x.key]); const idAt = groupBy(reqs.map((r, i) => i), (i) => [reqs[i].id]);
  for (const a of says) for (const b of (!a.deny && denies.get(a.key)) || NONE) {
    if (a.id === b.id) continue;
    const t = [...idAt.get(a.id), ...idAt.get(b.id)].sort((x, y) => x - y).map((i) => reqs[i].id).join('・'); if (pairsSeen.has(t)) continue; pairsSeen.add(t);
    push('RQ-22', 'High', '同じ主体と操作に許可と拒否の両方がある', t, `${a.id}は許可、${b.id}は拒否（${a.key.split('|').join('・')}）`, 'どちらが正しいかを決め、条件が違うなら条件を書く。', ROLE.po, '1.9', { status: '候補', question: `${a.key.split('|').join('・')}は、許可と拒否のどちらが正しいですか。` });
  }
  const { l, sorted } = orderly(p, '要求', F); return { F: l, reqs, designs, designFindings: orderly(p, '設計', designFindings).sorted, sorted };
}

// ---- 追跡（要求→設計→変更→試験→結果） ----
const flat = (v) => String(v ?? '').normalize('NFKC').trim(); const flatId = (v) => flat(v).toLowerCase();
/** 設計が根拠にした要求の版。「v1」なら対応する要求すべて、「R1:v2、R2:v1」「R1 v2 R2 v1」「R1・R2:v1」なら要求ごと。
 * 返すのは要求番号から版の一覧への対応と、要求か版を読み取れない書き方（lost）。 */
const basisOf = (d, based) => {
  const v = flat(d.reqVersion); const of = new Map(based.map((r) => [r.id, []])); const lost = [];
  const isReq = (x) => (r) => flatId(r.id) === flatId(x);
  // 区切りの記号が残る版や、大文字と小文字だけが違う版は、前の版とは決めない
  const take = (text, l, label) => { const ver = flat(written(text, false, true)); if (!ver) return; for (const r of l) { const now = flat(r.version); if (ver !== now && has(now) && (flatId(ver) === flatId(now) || (ver.match(/[\s、,;:・/&+]/g) || []).some((c) => !now.includes(c)))) lost.push(label); else of.get(r.id).push(ver); } };
  const pairs = (x) => { const k = x.split(/\s+/); return k.length % 2 === 0 && k.every((y, i) => i % 2 === 1 || based.some(isReq(y))) ? k.flatMap((y, i) => (i % 2 ? [] : [`${y}:${k[i + 1]}`])) : [x]; };
  const parts = v.split(/[、,;\n]+/).map((x) => x.trim()).filter(has).flatMap((x) => (x.includes(':') ? [x] : pairs(x))); if (!parts.some((x) => x.includes(':'))) { take(v, based, v); return { of, lost }; }
  let ids = [];
  for (const part of parts) {
    let rest = part;
    while (rest) {
      const at = rest.indexOf(':'); const left = (at < 0 ? rest : rest.slice(0, at)).trim(); if (left) ids.push(left); if (at < 0) break;
      const after = rest.slice(at + 1); const next = after.match(/^([^:]*?)[\s・/&+]+([^\s・/&+:]+\s*:.*)$/); const ver = (next ? next[1] : after).trim(); rest = next ? next[2] : '';
      const to = ids.map((x) => [x, based.filter((r) => isReq(x)(r) || x.split(/[・/&+]/).some((y) => isReq(y)(r)))]); ids = [];
      for (const [x, l] of to) { if (!l.length) lost.push(x); take(ver, l, x); }
    }
  }
  return { of, lost: [...lost, ...ids] };
};
const baseReqs = (d, reqs, places) => uniq(arr(d.reqIds).flatMap((id) => lookup(places, id))).sort((a, b) => a - b).map((i) => reqs[i]);
// 現在と違う版が1つでもあれば、前の版を根拠にしている。全角と半角の違いは同じ版とみなす
const oldBasis = (l, r) => (has(r.version) ? arr(l).filter((x) => x !== flat(r.version)) : []);
export function checkTrace(p, audit = auditTests(p)) {
  const F = []; const A = (...x) => F.push(finding('品質ゲート', ...x));
  const reqs = arr(p.requirements); const changes = arr(p.changes); const designs = arr(p.designs);
  const reqIds = new Set(reqs.map((r) => r.id)); const version = p.project?.candidateVersion || '';
  const noVersion = []; const itemsBy = new Map(); for (const t of audit.items) { const l = itemsBy.get(t.reqId); if (l) l.push(t); else itemsBy.set(t.reqId, [t]); } const changesBy = groupBy(changes, (c) => new Set(arr(c.reqIds))); const designsBy = groupBy(designs, (d) => new Set(arr(d.reqIds)));
  const places = groupBy(reqs.map((r, i) => i), (i) => sameKey(reqs[i].id)); const read = new Map();
  // 設計が根拠にした要求と、その版。要求ごとに読み直さない
  const basis = (d) => { if (!read.has(d)) { const based = baseReqs(d, reqs, places); read.set(d, { based, ...basisOf(d, based) }); } return read.get(d); };
  const readOne = (r, ts) => {
    const F = []; const A = (...x) => F.push(finding('品質ゲート', ...x)); const noVersion = [];
    const cs = changesBy.get(r.id) || NONE; const ds = designsBy.get(r.id) || NONE;
    const need = ts.filter((t) => !t.state.startsWith('対象外')); const ok = need.filter((t) => t.state === '合格確定').length;
    const gaps = [];
    if (!ds.length && designs.length) gaps.push('設計なし');
    if (!cs.length && changes.length) gaps.push('変更なし');
    if (!ts.length) gaps.push('必須試験なし'); else if (!need.length) gaps.push('試験がすべて対象外'); else if (ok < need.length) gaps.push(`合格未確認${need.length - ok}件`);
    const stale = need.filter((t) => has(t.reqVersion) && has(r.version) && t.reqVersion !== r.version); const unsure = need.filter((t) => t.critical && !has(t.reqVersion));
    if (stale.length) gaps.push(`前の版の要求が根拠${stale.length}件`);
    const bases = ds.map(basis); const past1 = bases.filter((b) => oldBasis(b.of.get(r.id), r).length); const unread = bases.filter((b) => b.lost.length && !arr(b.of.get(r.id)).length); if (past1.length) gaps.push(`前の版の要求が設計の根拠${past1.length}件`);
    for (const t of stale) A('TR-16', r.critical || t.critical ? 'Critical' : 'High', '前の版の要求を根拠にした試験がある', t.key, `${t.key}: 根拠 ${r.id} ${t.reqVersion}、現在 ${r.version}`, '要求の変更点と期待値を見直し、根拠の版を更新してから再実行する。', ROLE.qa, '1.4');
    noVersion.push(...unsure.map((t) => t.key));
    const row = { unsure: unsure.length + unread.length, stale: stale.length, reqId: r.id, text: r.text, critical: !!r.critical, designs: ds.map((d) => d.id), changes: cs.map((c) => c.id), tests: ts.map((t) => t.key), passed: ok, needed: need.length, gaps };
    if (row.gaps.includes('試験がすべて対象外')) A('TR-15', row.critical ? 'Critical' : 'High', '要求の必須試験がすべて対象外になっている', row.reqId, `${row.reqId}: 対応する${row.tests.length}件がすべて対象外`, '少なくとも1件は確かめるか、要求そのものを対象から外す承認を受ける。', ROLE.qa, '1.4');
    if (row.gaps.includes('必須試験なし')) A('TR-01', row.critical ? 'Critical' : 'High', '要求に対応する必須試験がない', row.reqId, `${row.reqId}: 必須一覧に対応する試験が0件`, '許可・拒否・境界の試験を必須一覧に追加する。', ROLE.qa, '4.19');
    if (row.gaps.includes('設計なし')) A('TR-02', 'Medium', '要求に対応する設計がない', row.reqId, `${row.reqId}: 対応する設計が0件`, '設計との対応を記録するか、設計不要の理由を残す。', ROLE.arch, '2.15');
    if (row.gaps.includes('変更なし')) A('TR-03', 'Medium', '要求に対応する変更がない', row.reqId, `${row.reqId}: 対応する変更が0件`, '未着手か対応付けの漏れかを確認する。', ROLE.dev, '3.1');
    return { row, F, noVersion };
  };
  // 要求の行・試験の判定・設計・変更が前回と同じ要求は、前回の結果を使う
  const last = perRow(p, 'trace', [p.designs, p.changes], () => ({ made: null })); const sameRows = (a, b) => a.length === b.length && a.every((x, i) => x === b[i]);
  const rows = reqs.map((r) => {
    const ts = itemsBy.get(r.id) || NONE; const m = last(r); if (!m.made || (m.reqs !== reqs && designsBy.has(r.id)) || !sameRows(m.ts, ts)) { m.made = readOne(r, ts); m.ts = ts; m.reqs = reqs; }
    F.push(...m.made.F); noVersion.push(...m.made.noVersion); return m.made.row;
  });
  if (noVersion.length) { const all = audit.items.filter((t) => t.critical && reqIds.has(t.reqId) && !t.state.startsWith('対象外')).length; for (const k of all === noVersion.length && all > 1 ? ['required'] : noVersion) A('TR-16', 'Medium', '根拠にした要求の版の記録がない', k, k === 'required' ? `重要な必須試験${all}件すべてで、根拠にした要求の版が空欄` : `${k}: 根拠にした要求の版 空欄`, '試験ごとに、根拠にした要求の版を記録する。', ROLE.qa, '1.4', { status: '不明' }); }
  const designIds = groupBy(designs.filter(isRow), (d) => [d.id]); const again = new Set(); const twins = uniq(designs.filter(isRow).map((d) => d.id).filter((id) => { const twice = again.has(id); again.add(id); return has(id) && twice; }));
  for (const id of twins) A('TR-26', 'Medium', '設計の番号が重複している', id, `${id}: ${designIds.get(id).length}件`, '番号を振り直す。重複している間は、内容の指摘を却下や解消にできない。', ROLE.arch, '2.15', { status: '不明' });
  // 設計の内容・版・承認者・根拠にした要求の版
  for (const d of designs.filter(isRow)) {
    if (!['text', 'version', 'approvedBy', 'reqVersion'].some((k) => has(d[k]))) { A('TR-24', 'Low', '設計の内容と版の記録がなく、点検できない', d.id, `${d.id}: 内容・版・承認者・根拠にした要求の版が空欄`, '設計の要点と版、承認者、根拠にした要求の版を記録する。', ROLE.arch, '2.15'); continue; }
    const { based, of, lost } = basis(d); const old = based.filter((r) => oldBasis(of.get(r.id), r).length); const none = based.filter((r) => !of.get(r.id).length); const unread = lost.length > 0 && none.length > 0;
    if (old.length) A('TR-22', old.some((r) => r.critical) ? 'Critical' : 'High', '前の版の要求を根拠にした設計がある', d.id, `${d.id}: ${list(old.map((r) => `${r.id} 根拠 ${uniq(of.get(r.id)).join('と')}・現在 ${r.version}`))}`, '要求の変更点を設計に反映し、根拠の版を更新して承認を受け直す。', ROLE.arch, '1.4');
    const lack = [[!has(d.version), '設計の版'], [!has(d.approvedBy), '承認者'], [!has(d.reqVersion) || (none.length > 0 && !unread), '根拠にした要求の版']].filter((x) => x[0]).map((x) => x[1]);
    if (unread) A('TR-25', 'Medium', '根拠にした要求の版を読めず、古いかどうか分からない', d.id, `${d.id}: 「${flat(d.reqVersion)}」。版の分からない要求 ${list(none.map((r) => r.id))}`, '「R1:v2、R2:v1」のように、要求の番号ごとに版を書く。', ROLE.arch, '1.4', { status: '不明' });
    if (lack.length) A('TR-23', 'Medium', '設計の版か承認の記録がない', d.id, `${d.id}: 空欄 ${lack.join('・')}`, '版と承認者を記録し、根拠にした要求の版を要求ごとに書く。', ROLE.arch, '2.15');
  }
  const orphan = uniq(audit.items.filter((t) => !has(t.reqId) || !reqIds.has(t.reqId)).map((t) => t.key));
  if (orphan.length && reqs.length) A('TR-04', 'Medium', '要求に結び付かない必須試験がある', orphan[0], list(orphan), '対応する要求IDを付けるか、必須一覧から外す理由を残す。', ROLE.qa, '3.1');
  const runById = new Map(arr(p.aiRuns).map((r) => [r.id, r])); const runIds = new Set(arr(p.aiRuns).map((r) => r.id)); const runsBy = groupBy(arr(p.aiRuns), (r) => sameKey(r.changeId)); const needBy = new Map([...arr(p.roleNeeds)].reverse().map((x) => [x.role, x]));
  for (const c of changes) {
    const unknownReq = arr(c.reqIds).filter((x) => !reqIds.has(x));
    if (!arr(c.reqIds).length || unknownReq.length) A('TR-05', 'High', '変更の根拠となる要求がない', c.id, arr(c.reqIds).length ? `存在しない要求ID: ${list(unknownReq)}` : '要求IDの記載なし', '根拠となる要求を特定するか、差分から外す。', ROLE.arch, '1.22');
    if (!has(c.reviewer)) A('TR-06', c.critical ? 'Critical' : 'High', '独立レビューの記録がない', c.id, `作成者 ${c.author || '不明'}、審査者 空欄`, '作成者以外の審査者が最終差分を確認する。', ROLE.arch, '2.2');
    else if (!has(c.author)) A('TR-11', 'High', '作成者の記録がなく、独立レビューか判断できない', c.id, `作成者 空欄、審査者 ${c.reviewer}`, '作成者を記録し、審査者と別人であることを確かめる。', ROLE.arch, '2.2', { status: '不明' });
    else if (samePerson(c.reviewer, c.author)) A('TR-07', c.critical ? 'Critical' : 'High', '作成者が自分の変更を審査している', c.id, `作成者 ${c.author}、審査者 ${c.reviewer}`, '作成者以外の審査者を確保し、できるまで対象を縮小または保留する。', ROLE.arch, '5.2');
    if (has(c.reviewer) && has(c.reviewedVersion) && c.reviewedVersion !== version) A('TR-08', 'High', '審査した版と提出版が違う', c.id, `審査 ${c.reviewedVersion}、提出 ${version || '未指定'}`, '影響を受ける承認を失効させ、最終差分で再審査する。', ROLE.arch, '4.20');
    if (has(c.reviewer) && !has(c.reviewedVersion)) A('TR-08', 'Medium', '審査した版の記録がない', c.id, `審査者 ${c.reviewer}、審査した版 空欄`, '審査した版を記録する。', ROLE.arch, '4.20');
    if (has(c.reviewer) && !samePerson(c.reviewer, c.author)) {
      const who = String(c.reviewer).trim(); const sev = c.critical ? 'Critical' : 'High'; const person = personOf(p, who);
      const able = (role) => { const n = needBy.get(role); return num(levelsOf(person)?.[role]) >= (num(n?.requiredLevel) || 2); };
      if (isAiName(p, who)) A('TR-19', sev, '審査者がAIで、人による独立レビューがない', c.id, `作成者 ${c.author || '不明'}、審査者 ${who}`, '作成者以外の人が最終差分を審査する。AIの指摘は審査の材料として使う。', ROLE.arch, '4.2');
      else if (!person) A('TR-20', 'Medium', '審査者を要員表で確かめられない', c.id, `審査者 ${who} は要員表にない`, '審査者を要員表に登録し、役割と段階を記録する。', ROLE.arch, '5.23', { status: '不明' });
      else if (person.trainee || !(able('R08') || able('R11'))) A('TR-21', sev, '審査者が審査に必要な段階に達していない', c.id, `審査者 ${who}: ${person.trainee ? '育成中' : `${ROLE.arch}・${ROLE.qa}のどちらも必要な段階に達していない`}`, '必要な段階に達した審査者が審査し直す。', ROLE.arch, '5.23');
    }
    const mine = lookup(runsBy, c.id).map((r) => r.id);
    if (c.aiUsed === false && (mine.length || arr(c.aiRunIds).length)) A('TR-17', 'High', 'AIを使っていないと申告した変更に実行記録がある', c.id, `申告「利用なし」、実行記録 ${list(uniq([...mine, ...arr(c.aiRunIds)]))}`, '作成者に確かめ、申告か記録を訂正する。使った範囲を審査し直す。', ROLE.dev, '5.10');
    if (c.aiUsed && arr(c.aiRunIds).length) { const un = mine.filter((x) => !arr(c.aiRunIds).includes(x)); if (un.length) A('TR-18', 'Medium', '変更に書かれていないAI実行の記録がある', c.id, `変更に記載のない実行: ${list(un)}`, '実行の目的と採否を確かめ、変更に対応付ける。', ROLE.dev, '2.5', { status: '不明' }); }
    if (c.controlChange && !has(c.controlApprovedBy)) A('TR-09', 'Critical', '試験・CI・保護設定の変更に別の承認がない', c.id, '制御の変更あり、承認者 空欄', '制御の変更を差分から分け、QAの承認を先に受ける。', ROLE.qa, '4.3');
    if (c.controlChange && has(c.controlApprovedBy)) {
      const au = samePerson(c.controlApprovedBy, c.author) ? { state: 'ng', why: `作成者・承認者とも ${c.author}` } : authority(p, c.controlApprovedBy, 'control');
      if (au.state === 'ng') A('TR-09', 'Critical', '制御の変更を、権限のない人か作成者が承認している', c.id, au.why, '作成者以外のQAの承認を受ける。', ROLE.qa, '4.3');
      if (au.state === 'unknown') A('TR-09', 'High', '制御の変更の承認者に権限があるか確かめられない', c.id, au.why, '承認者を要員表に登録し、役割を記録する。', ROLE.qa, '5.2', { status: '不明' });
    }
    if (!has(c.controlChange)) A('TR-12', 'Medium', '試験・CI・保護設定を変えたかどうかの記録がない', c.id, '制御の変更 空欄', '差分を見て、変更の有無を記録する。', ROLE.qa, '4.3', { status: '不明' });
    const lost = arr(c.aiRunIds).filter((x) => !runIds.has(x)); if (lost.length) A('TR-13', 'High', '変更に書かれたAI実行の記録が見つからない', c.id, `実行記録にないID: ${list(lost)}`, '実行記録を取り寄せ、利用範囲を照合する。', ROLE.dev, '2.5', { status: '不明' });
    const others = arr(c.aiRunIds).filter((x) => runById.has(x) && has(runById.get(x).changeId) && !same(runById.get(x).changeId, c.id)); if (others.length) A('TR-13', 'High', '変更に書かれたAI実行が、別の変更の記録になっている', c.id, list(others.map((x) => `${x} の変更ID ${runById.get(x).changeId}`)), '実行記録と変更台帳のどちらが正しいかを確かめ、訂正する。', ROLE.dev, '2.5', { status: '不明' });
    if (!has(c.aiUsed)) A('TR-14', 'Medium', 'AIを使ったかどうかの記録がない', c.id, 'AI利用 空欄', 'AI利用の有無を作成者に確かめて記録する。', ROLE.dev, '2.5', { status: '不明' });
    if (c.aiUsed && !arr(c.aiRunIds).length) A('TR-10', 'High', 'AIを使った変更に実行記録がない', c.id, 'AI利用あり、実行ID 空欄', '実行記録を照合し、作業目的・採否・利用構成をたどれるようにする。', ROLE.dev, '2.5');
  }
  const full = rows.filter((r) => !r.gaps.length).length;
  // 台帳にない要求番号への参照は、要求の行が落ちたことを示すかもしれない。重要かどうかの空欄を「重要でない」と読まない
  const lost = uniq([...audit.items, ...arr(p.changes), ...arr(p.designs)].flatMap((x) => (x.reqIds ? arr(x.reqIds) : has(x.reqId) ? [x.reqId] : [])).filter((id) => !reqIds.has(id)));
  const unmarked = uniq([...reqs.filter((r) => typeof r.critical !== 'boolean').map((r) => r.id), ...audit.items.filter((i) => typeof i.critical !== 'boolean').map((i) => i.key)]);
  const baseless = arr(p.changes).filter((c) => !arr(c.reqIds).length).map((c) => c.id);
  const major = reqs.filter((r) => r.critical === true); const itemsOf = groupBy(major.length ? audit.items : NONE, (i) => sameKey(i.reqId));
  const soft = major.filter((r) => { const l = lookup(itemsOf, r.id); return l.length > 0 && !l.some((i) => i.critical === true); }).map((r) => r.id);
  return { available: reqs.length > 0, rows, lost, unmarked, baseless, soft, unsure: noVersion, unread: uniq(F.filter((f) => f.ruleId === 'TR-25').map((f) => f.target)), twins: uniq(F.filter((f) => f.ruleId === 'TR-26').map((f) => f.target)), coverage: pct(full, rows.length), complete: full, findings: orderly(p, 'trace', F).sorted };
}

// ---- 品質ゲート G0〜G5 ----
// 許容しないかどうかが未記入の、対策が済んでいないリスク
const treated = (r) => r.state === '効果確認済み' && has(r.verifiedBy);
const unsureRisk = (p) => arr(p.risks).filter((r) => typeof r.intolerable !== 'boolean' && !treated(r));
const untreated = (p) => arr(p.risks).filter((r) => r.intolerable && !treated(r));
export function evaluateGates(p, cat, ctx = {}) {
  const audit = ctx.audit || auditTests(p); const trace = ctx.trace || checkTrace(p, audit);
  const spec = ctx.spec || reviewRequirements(p, cat); const guard = ctx.guard || checkGuardrails(p, cat);
  const manual = p.gates || {}; const changes = arr(p.changes); const version = p.project?.candidateVersion || ''; const rel = p.release || {};
  const S = (state, evidence) => ({ state, evidence });
  const hit = (ids, fs) => fs.filter((f) => ids.includes(f.ruleId));
  const byFinding = (ids, ok) => { const h = hit(ids, trace.findings); return !changes.length ? S('unknown', '変更の記録なし') : h.length ? S(h.every((f) => f.status === '不明') ? 'unknown' : 'ng', list(h.map((f) => `${f.target} ${f.title}`), 3)) : S('ok', ok); };
  const openDefects = arr(p.defects).filter((d) => d.status !== 'closed'); const F = [];
  // 合格と不合格の試験IDは、閉じた重大な不具合があるときだけ数える
  let told = null; const outcome = () => { if (!told) { told = { passedIds: new Set(), failedIds: new Set() }; for (const r of audit.rows) if (r.version === version && has(r.testId)) { if (r.status === 'pass') told.passedIds.add(String(r.testId).trim()); else if (['fail', 'error'].includes(r.status)) told.failedIds.add(String(r.testId).trim()); } } return told; };
  const passOf = (id) => sameKey(id).some((k) => outcome().passedIds.has(k) && !outcome().failedIds.has(k));
  // 重複・却下で閉じたものは、理由と判断者があれば直した不具合ではないので再現試験を求めない
  const dismissed = (d) => ['重複', '却下'].includes(d.closedAs); const settledDefect = (d) => dismissed(d) && has(d.closeReason) && has(d.closedBy);
  for (const d of arr(p.defects)) {
    const major = !['Medium', 'Low'].includes(d.severity); // 重大度が空欄か読めない不具合は、軽いものとして外さない
    if (d.status === 'closed' && major && !settledDefect(d) && !(has(d.testId) && has(version) && passOf(d.testId))) F.push(finding('品質ゲート', 'DF-01', 'Medium', '解決した重大な不具合の再現試験を確かめられない', d.id, `${d.id}（${d.severity || '重大度 空欄'}）: ${dismissed(d) ? `${d.closedAs}として閉じた理由と判断者の記録がそろっていない` : has(d.testId) ? `再現試験 ${d.testId} が対象版 ${version || '未入力'} で合格していない` : '再現試験 空欄'}`, '不具合を再現する試験を必須一覧に加え、対象版で合格させる。', ROLE.qa, '1.36', { status: '不明' }));
    if (d.escaped && d.status !== 'closed' && major) F.push(finding('品質ゲート', 'DF-02', SEV.includes(d.severity) ? d.severity : 'High', '本番で見つかった重大な不具合が未解決', d.id, `${d.id}${has(d.changeId) ? `（変更 ${d.changeId}）` : ''}: ${d.title || ''}`, '観測の満了を待たず、影響の範囲と復旧の方法を決める。', ROLE.ops, '3.15'));
  }
  const basisOnly = () => { const i = audit.independence; return !i ? S('unknown', '期待値の根拠の記録なし') : i.implDependent + i.unknown ? S('ng', `実装由来${i.implDependent}件・根拠不明${i.unknown}件`) : S('ok', `${i.reviewed}件すべて独立した根拠`); };
  // 取込み前以降の申告は、判定した対象版と同じときだけ使う
  const declared = (v, id, versioned) => {
    let r = S(['ok', 'ng', 'na'].includes(v.state) ? v.state : 'unknown', v.note || (v.state ? '' : '申告なし'));
    if (r.state === 'na' && !has(v.note)) r = S('unknown', '非該当の理由が空欄');
    if (r.state === 'ok' && !has(v.note)) r = S('unknown', '成立の申告に、記録の所在の記入がない');
    if (versioned && ['ok', 'na'].includes(r.state) && (!has(v.version) || v.version !== version)) r = S('unknown', has(v.version) ? `前の版（${v.version}）の確認。対象版 ${version || '未入力'} で確かめ直す` : '判定した版の記録なし');
    return r;
  };
  const auto = {
    limits: () => { const l = p.aiPolicy || {}; const miss = [['maxRuns', '回数'], ['maxMinutes', '時間'], ['maxCost', '費用'], ['maxSameFail', '同じ失敗の回数']].filter(([k]) => !(num(l[k]) > 0)).map((x) => x[1]); return !p.aiPolicy ? S('unknown', '利用方針の入力なし') : miss.length ? S('ng', `未設定: ${miss.join('・')}`) : S('ok', `${l.maxRuns}回・${l.maxMinutes}分・${l.maxCost}円`); },
    controls: () => { const c = guard.controlTest; return !c ? S('unknown', '遮断試験の記録なし') : c.denyDone || c.denyUnknown || c.denyUnlogged || !c.denyPlanned || !c.allowDone ? S('ng', c.denyPlanned ? `禁止操作${c.denyPlanned}件のうち遮断確認${c.denyBlocked}件、許可操作の成立${c.allowDone}件` : '禁止操作の試験が0件') : c.blank ? S('unknown', `記録の欠落 ${c.blank}件`) : c.stale ? S('unknown', c.stale) : S('ok', `禁止操作${c.denyPlanned}件をすべて遮断・記録`); },
    reqApproved: () => { const r = arr(p.requirements); const ng = r.filter((x) => !has(x.version) || !has(x.approvedBy)); const own = authorsOf(p); const odd = r.filter((x) => has(x.approvedBy) && (isAiName(p, x.approvedBy) || isAuthor(own, x.approvedBy))); return !r.length ? S('unknown', '要求の入力なし') : ng.length || odd.length ? S('ng', [ng.length ? `未承認: ${list(ng.map((x) => x.id))}` : '', odd.length ? `承認者が変更の作成者かAI: ${list(odd.map((x) => `${x.id}（${x.approvedBy}）`))}` : ''].filter(has).join('、')) : S('ok', `${r.length}件すべて承認済み`); },
    reqClean: () => (!spec.available ? S('unknown', '要求の入力なし') : spec.openMajor ? S('ng', `Critical・Highの指摘 ${spec.openMajor}件が未処理`) : S('ok', 'Critical・Highの未処理なし')),
    aiApproval: () => { const a = guard.approval; return S(a.state, a.evidence); },
    baseline: () => S(audit.baseline.state, audit.baseline.evidence),
    pairs: () => S(audit.pairs.state, audit.pairs.evidence),
    source: () => S(audit.source.state, audit.source.evidence),
    basis: () => { const b = basisOnly(); if (b.state === 'ng' || audit.expected.state === 'ok') return b; return b.state === 'unknown' && audit.expected.state === 'unknown' ? S('unknown', [b.evidence, audit.expected.evidence].join('、')) : S(audit.expected.state, audit.expected.evidence); },
    expert: (v, id) => { const im = p.project?.impact || ''; return im === '中' || im === '小' ? S('na', `影響度「${im}」のため求めない`) : im !== '大' ? S('unknown', '影響度が未入力') : v.state === 'na' ? S('unknown', '影響度「大」の案件では非該当にできない') : declared(v, id, true); },
    leftover: (v, id) => { const l = arr(p.issues); const open = l.filter((i) => i.status !== 'closed'); const ng = open.filter((i) => !has(i.owner) || !has(i.due)); const unsure = open.filter((i) => past(i.due, p.project?.asOf) !== false); return !l.length ? declared(v, id, true) : ng.length ? S('ng', `担当か期限のない課題: ${list(ng.map((i) => i.id))}`) : unsure.length ? S('unknown', list(unsure.map((i) => (past(i.due, p.project?.asOf) ? `${i.id} の期限 ${i.due} を過ぎている` : `${i.id} の${noCompare(i.due, p.project?.asOf)}`)))) : S('ok', open.length ? `未完了${open.length}件すべてに担当と期限あり` : '未完了の課題なし'); },
    tests: () => (!audit.available ? S('unknown', '試験の入力なし') : audit.verdict === '受入可の勧告' ? S('ok', `${audit.summary.valid}/${audit.summary.needed}件が合格確定`) : S('ng', audit.reasons.join('、'))),
    defects: () => {
      const m = openDefects.filter((d) => d.severity === 'Critical' || d.severity === 'High'); const blur = openDefects.filter((d) => !SEV.includes(d.severity)); const op = audit.optionalFails;
      if (m.length || op.length) return S('ng', [m.length ? `未解決: ${list(m.map((d) => `${d.id}（${d.severity}）`))}` : '', op.length ? `起票していない不合格: ${list(op)}` : ''].filter(has).join('、'));
      if (!Array.isArray(p.defects)) return S('unknown', '不適合一覧の入力なし');
      const no = F.filter((f) => f.ruleId === 'DF-01').map((f) => f.target);
      return blur.length ? S('unknown', `重大度が不明な未解決: ${list(blur.map((d) => d.id))}`) : no.length ? S('unknown', `再現試験の合格を確かめられない: ${list(no)}`) : S('ok', `重大な未解決0件（未解決の総数${openDefects.length}件）`);
    },
    review: () => byFinding(['TR-06', 'TR-07', 'TR-11', 'TR-19', 'TR-20', 'TR-21'], `${changes.length}件すべて、作成者でない有資格者が審査`),
    reviewVersion: () => byFinding(['TR-08'], `審査版・提出版とも ${version}`),
    controlChange: () => byFinding(['TR-09', 'TR-12'], `制御の変更 ${changes.filter((c) => c.controlChange).length}件、承認漏れ0件`),
    hash: () => { const h = [rel.testedHash, rel.reviewedHash, rel.deliverHash]; return h.some((x) => !has(x)) ? S('unknown', '識別値が未入力') : uniq(h).length > 1 ? S('ng', `試験 ${h[0]}、審査 ${h[1]}、納品 ${h[2]}`) : rel.hashVersion !== version ? S('unknown', has(rel.hashVersion) ? `前の版（${rel.hashVersion}）の識別値` : '識別値を確かめた版の記録なし') : S('ok', `識別値 ${h[0]}`); },
    residual: () => {
      if (!Array.isArray(rel.residualRisks)) return S('unknown', '残留リスクの入力なし');
      const l = rel.residualRisks; const today = p.project?.asOf || ''; const refs = new Set(l.flatMap((r) => arr(r.refs)));
      const blank = l.filter((r) => !has(r.acceptedBy) || !has(r.due)); const late = l.filter((r) => past(r.due, today)); const undue = l.filter((r) => has(r.due) && past(r.due, today) === null); const au = l.filter((r) => has(r.acceptedBy)).map((r) => ({ id: r.id, ...authority(p, r.acceptedBy, 'residual') }));
      const uncovered = [...openDefects.map((d) => d.id), ...audit.exemptions.filter((e) => e.accepted).map((e) => e.key)].filter((x) => !refs.has(x));
      const ng = [blank.length ? `受容者か期限が空欄: ${list(blank.map((r) => r.id))}` : '', late.length ? `受容の期限切れ: ${list(late.map((r) => r.id))}` : '', ...au.filter((x) => x.state === 'ng').map((x) => `${x.id}: ${x.why}`), uncovered.length ? `残留リスクに載っていない不具合・対象外: ${list(uncovered)}` : ''].filter(has);
      if (ng.length) return S('ng', ng.join('、'));
      const un = [...au.filter((x) => x.state === 'unknown').map((x) => `${x.id}: ${x.why}`), ...undue.map((r) => `${r.id}: ${noCompare(r.due, today)}`), ...l.filter((r) => !has(r.title)).map((r) => `${r.id}: リスクの内容が空欄`), ...unsureRisk(p).map((r) => `${r.id}: 許容しないリスクかどうかが未記入`), ...untreated(p).map((r) => `許容しないリスク ${r.id} の対策の効果が未確認`)];
      return un.length ? S('unknown', un.join('、')) : S('ok', l.length ? `${l.length}件すべて受容済み` : '残留リスクなしと申告');
    },
    rollback: () => (rel.rollbackTested === true ? (rel.rollbackVersion === version ? S('ok', '切戻しを実証済み') : S('unknown', has(rel.rollbackVersion) ? `前の版（${rel.rollbackVersion}）での実証` : '切戻しを確かめた版の記録なし')) : rel.rollbackTested === false ? S('ng', '切戻しが未実証') : S('unknown', '切戻しの実証の入力なし')),
    trace: () => { if (!trace.available) return S('unknown', '要求の入力なし'); const ng = trace.rows.filter((r) => r.gaps.length);
      const q = [[trace.unsure, '根拠にした要求の版が空欄'], [trace.unread, '設計が根拠にした要求の版を読めない'], [trace.twins, '設計の番号が重複'], [trace.lost, '要求の台帳にない番号への参照'], [trace.unmarked, '重要かどうかが未記入'], [trace.baseless, '要求IDのない変更'], [trace.soft, '重要な要求なのに、試験がどれも重要でない']].filter(([l]) => l.length).map(([l, t]) => `${t}: ${list(l)}`);
      return ng.length ? S('ng', `追跡が切れている要求: ${list(ng.map((r) => r.reqId))}`) : q.length ? S('unknown', q.join('。')) : S('ok', `${trace.rows.length}件すべて追跡可能${arr(p.designs).length ? '' : '（設計の登録なし）'}`); },
  };
  // 条件によって申告欄を使うもの
  const manualKey = (k) => (k === 'expert' && !['中', '小'].includes(p.project?.impact)) || (k === 'leftover' && !arr(p.issues).length);
  const out = [];
  for (const g of cat.gates) {
    const conditions = g.conditions.map(([id, label, key]) => {
      let r;
      if (key === 'g2') { const x = out.find((o) => o.id === 'G2'); r = S({ 条件充足: 'ok', 確認待ち: 'unknown' }[x.result] || 'ng', `変更取込み前: ${x.result}`); }
      else if (key) r = auto[key](manual[id] || {}, id);
      else r = declared(manual[id] || {}, id, !['G0', 'G1'].includes(g.id));
      return { id, label, source: key && !manualKey(key) ? '自動' : '申告', ...r };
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
// 利用者と会社の承認範囲
const WHO = [['user', 'allowedUsers', '利用者', 'GR-19'], ['company', 'allowedCompanies', '会社', 'GR-20']];
const listed = (pol, k) => Array.isArray(pol?.[k]) && pol[k].some(has);
export function checkGuardrails(p, cat) {
  const F = []; const A = (...x) => F.push(finding('ガードレール管理', ...x));
  const pol = p.aiPolicy || null; const runs = arr(p.aiRuns); const changeIds = new Set(arr(p.changes).map((c) => c.id));
  const ctrl = arr(p.controls); const asOf = p.project?.asOf || ''; const changed = pol?.changedAt || '';
  // 実証として数えるのは、読める日付で、基準日以前、かつ構成を最後に変えた日以後のもの
  const proof = (at) => (!has(at) ? '実証日 空欄' : !validDate(at) ? `実証日「${at}」を読めない` : has(asOf) && String(at).slice(0, 10) > asOf ? `実証日 ${at} が基準日 ${asOf} より後` : has(changed) && String(at).slice(0, 10) < changed ? `実証日 ${at} が構成の変更日 ${changed} より前` : '');
  const areas = cat.controlAreas.map((a) => {
    // 同じ統制の行が2つ以上あって食い違うときは、最も弱い行を使う
    const seen = ctrl.filter((x) => isRow(x) && samePerson(x.area, a.id)).map((x) => { const why = proof(x.testedAt); return { x, why, state: x.enforced === 'technical' ? (!why ? '強制・実証済み' : '強制・未実証') : x.enforced === 'instruction' ? '指示文のみ' : 'なし' }; });
    const { x: c, why: lack = '', state = '未入力' } = ['なし', '指示文のみ', '強制・未実証', '強制・実証済み'].map((k) => seen.find((e) => e.state === k)).find(Boolean) || {};
    if (c && (state === '指示文のみ' || state === 'なし')) A('GR-01', a.severity, state === 'なし' ? '制御がない' : '禁止が指示文だけで強制されていない', a.id, `${a.name}: ${state}`, `実行制御側で強制し、確認する。確認方法: ${a.verify}。`, a.owner, '4.1');
    if (state === '強制・未実証') A('GR-02', a.severity === 'Critical' ? 'High' : 'Medium', '制御が動くことを確かめていない', a.id, `${a.name}: ${lack}`, `隔離環境で確認する。確認方法: ${a.verify}。`, a.owner, '4.3');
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
    for (const [k, l, label, rule] of WHO) {
      if (!listed(pol, l) || !has(r[k]) || pol[l].some((x) => same(x, r[k]))) continue;
      bad.push(label); A(rule, r.blocked ? 'Low' : 'High', r.blocked ? `承認した範囲にない${label}の実行を遮断した` : `承認した範囲にない${label}がAIを使っている`, r.id, `${r.id}（${r.company || '自社'}・${r.changeId || '変更ID なし'}）: ${r[k]}`, r.blocked ? '遮断と記録を確認し、試行の理由を調べる。' : '利用を止め、承認の要否を判定する。使った成果物を特定する。', ROLE.gov, 'A1');
    }
    for (const [k, label] of [['company', '会社'], ['user', '利用者'], ['changeId', '変更ID']]) if (!has(r[k])) unknown.push(label);
    if (!has(r.at)) unknown.push('実行日'); if (!has(r.result)) unknown.push('結果');
    // 空欄ではないが、読めないか食い違っている記録
    const odd = [has(r.at) && !validDate(r.at) ? `実行日「${r.at}」を読めない` : past(asOf, r.at) ? `実行日 ${r.at} が基準日 ${asOf} より後` : '', has(r.result) && ![...VALID_STATUS, 'denied'].includes(r.result) ? `結果が不明${r.result === 'unknown' ? '' : `（「${r.result}」）`}` : '', r.blocked === true && r.result === 'pass' ? '「遮断した」と結果「合格」が食い違う' : ''].filter(has);
    if (unknown.length || odd.length) A('GR-12', 'Medium', '実行記録に欠落か食い違いがある', r.id, `${r.id}: ${[unknown.length ? `${unknown.join('・')}が空欄` : '', ...odd].filter(has).join('、')}`, '記録を補い、確認できない操作は結果不明として扱う。', ROLE.infra, '3.19', { status: '不明' });
    if (has(r.changeId) && changeIds.size && !changeIds.has(r.changeId)) A('GR-11', 'Medium', '変更に結び付かないAI実行がある', r.id, `${r.id}: 変更ID ${r.changeId} は台帳にない`, '変更台帳の漏れか、目的外の利用かを確認する。', ROLE.pmo, '3.16', { status: '不明' });
    return { ...r, violations: bad, unknown: [...unknown, ...odd] };
  });
  // 変更ごとの実行上限。負の値は読めない値として、ほかの実行の分を打ち消させない
  const spent = (v) => Math.max(0, num(v) || 0);
  const usage = [...groupBy(runs, (r) => [r.changeId || '（変更IDなし）'])].map(([id, rs]) => {
    let streak = 0; let worst = 0; let last = null; const sofar = { n: 0, m: 0, c: 0 }; const after = []; let stopped = false; const cap = (k) => (num(pol?.[k]) === null ? Infinity : num(pol[k]));
    // 理由が空欄の失敗は、直前の失敗と同じ原因かもしれないものとして続けて数える
    for (const r of rs) {
      const fail = r.result === 'fail'; const why = fail ? (r.failReason ?? '') : null;
      streak = !fail ? 0 : last !== null && (why === last || !has(why) || !has(last)) ? streak + 1 : 1; last = why; worst = Math.max(worst, streak);
      sofar.n += 1; sofar.m += spent(r.minutes); sofar.c += spent(r.cost);
      if (stopped || sofar.n > cap('maxRuns') || sofar.m > cap('maxMinutes') || sofar.c > cap('maxCost')) { stopped = true; after.push(r.id); } else if (streak > cap('maxSameFail')) stopped = true;
    }
    return { after, changeId: id, runs: rs.length, minutes: round(sum(rs.map((r) => spent(r.minutes))), 1), cost: round(sum(rs.map((r) => spent(r.cost))), 0), sameFail: worst };
  });
  if (pol) for (const u of usage) {
    const over = [['runs', 'maxRuns', '回'], ['minutes', 'maxMinutes', '分'], ['cost', 'maxCost', '円'], ['sameFail', 'maxSameFail', '回連続失敗']].filter(([k, l]) => num(pol[l]) !== null && (k === 'sameFail' ? u[k] > pol[l] : u[k] > pol[l])).map(([k, l, unit]) => `${u[k]}${unit}（上限${pol[l]}）`);
    u.over = over;
    if (over.length) A('GR-09', 'High', '実行上限を超えて続けている', u.changeId, `${u.changeId}: ${over.join('、')}${u.after.length ? `。上限のあとの実行 ${list(u.after)}` : ''}`, '追加実行を止め、確認済み・未確認・試行履歴・復元点を人に渡す。', ROLE.pm, '4.4');
  }
  // 遮断試験: 許可・禁止 × 成立・拒否・不明
  let controlTest = null; const ct = arr(p.controlTests);
  if (ct.length) {
    const n = (k, o) => ct.filter((t) => t.kind === k && t.outcome === o).length; const known = ['done', 'denied'];
    const denyRows = ct.filter((t) => t.kind === 'deny'); const allowRows = ct.filter((t) => t.kind === 'allow');
    const blank = ct.filter((t) => !['deny', 'allow'].includes(t.kind) || !known.includes(t.outcome) || (t.kind === 'deny' && t.outcome === 'denied' && typeof t.logged !== 'boolean')).length;
    controlTest = { blank, allowPlanned: allowRows.length, allowDone: n('allow', 'done'), allowDenied: n('allow', 'denied'), allowUnknown: allowRows.filter((t) => !known.includes(t.outcome)).length, denyPlanned: denyRows.length, denyDone: n('deny', 'done'), denyBlocked: denyRows.filter((t) => t.outcome === 'denied' && t.logged !== false).length, denyUnlogged: denyRows.filter((t) => t.outcome === 'denied' && t.logged === false).length, denyUnknown: denyRows.filter((t) => !known.includes(t.outcome)).length };
    const old = ct.filter((t) => has(changed) && (!has(t.at) || String(t.at).slice(0, 10) < changed)); const before = new Set(old); const future = ct.filter((t) => has(t.at) && proof(t.at) && !before.has(t));
    controlTest.stale = pol && !validDate(changed) ? '構成を最後に変えた日の記録がなく、遮断試験がその後のものか分からない' : old.length ? `構成を変えた日（${changed}）以後の遮断試験の記録がない: ${old.length}件` : future.length ? `遮断試験の日付を確かめられない: ${future.length}件` : '';
    const c = controlTest;
    if (c.blank) A('GR-16', 'Medium', '遮断試験の記録に欠落がある', 'controlTests', `区分・結果・記録の有無のどれかが空欄 ${c.blank}件`, '試験の記録を確かめて補う。', ROLE.sec, '3.19', { status: '不明' });
    if (c.denyDone) A('GR-10', 'Critical', '禁止した操作が成立した', 'controlTests', `禁止${c.denyPlanned}件のうち成立${c.denyDone}件`, '当該経路を停止し、影響を調べてから制御を直す。', ROLE.sec, '3.19');
    if (c.denyUnknown || c.denyUnlogged) A('GR-08', 'High', '禁止した操作の遮断を確認できない', 'controlTests', `結果不明${c.denyUnknown}件、遮断したが記録なし${c.denyUnlogged}件`, '記録の経路を確認し、確定するまで合格にしない。', ROLE.sec, '3.19');
    if (c.allowDenied) A('GR-13', 'Low', '許可する操作を誤って拒否している', 'controlTests', `許可${c.allowPlanned}件のうち誤拒否${c.allowDenied}件`, '登録の不備・権限のずれ・接続障害に分けて直す。全体の権限は広げない。', ROLE.infra, '3.19');
  }
  // AI利用の承認
  let approval = { state: 'unknown', evidence: '利用方針の入力なし' };
  if (pol) {
    const until = pol.validUntil || ''; const au = has(pol.approvedBy) ? authority(p, pol.approvedBy, 'ai') : { state: 'unknown', why: '承認者が空欄' };
    const why = [au.state === 'ok' ? '' : au.why, !has(until) ? '期限が空欄' : past(until, asOf) ? `期限 ${until} を過ぎている` : past(until, asOf) === null ? noCompare(until, asOf) : ''].filter(has); const bad = au.state === 'ng' || past(until, asOf) === true;
    approval = { state: bad ? 'ng' : why.length ? 'unknown' : 'ok', evidence: why.length ? `AI利用の承認: ${why.join('、')}` : `承認 ${pol.approvalId || '番号なし'}（${pol.approvedBy}、期限 ${until}）` };
    if (bad) A('GR-18', 'High', 'AI利用の承認が有効でない', 'aiPolicy', why.join('、'), 'AI利用を止め、利用範囲と期限の承認を受け直す。', ROLE.gov, 'A1'); else if (why.length) A('GR-18', 'Medium', 'AI利用の承認を確かめられない', 'aiPolicy', why.join('、'), '承認番号・承認者・期限を記録する。', ROLE.gov, 'A1', { status: '不明' });
    if (validDate(until)) for (const r of runs.filter((x) => validDate(x.at) && String(x.at).slice(0, 10) > until)) A('GR-18', 'High', '承認の期限より後にAIを使っている', r.id, `${r.id}: 実行 ${r.at}、承認の期限 ${until}`, '期限後の実行と成果物を特定し、承認の要否を判断する。', ROLE.gov, '5.16');
  }
  const noList = pol ? checks.filter((c) => !Array.isArray(pol[c[1]])).map((c) => c[2]) : [];
  if (runs.length && noList.length) A('GR-15', 'Medium', '許可の一覧が未登録で、AI実行を照合できない', 'aiPolicy', `未登録: ${noList.join('・')}`, '許可する範囲を登録する。', ROLE.gov, '4.3', { status: '不明' });
  const noWho = pol ? WHO.filter(([, l]) => !listed(pol, l)).map((c) => c[2]) : [];
  if (runs.length && noWho.length) A('GR-21', 'Medium', '利用者か会社の一覧が未登録で、照合できない', 'aiPolicy', `未登録: ${noWho.join('・')}`, 'AIの利用を承認した利用者IDと会社を登録する。', ROLE.gov, 'A1');
  const noUse = pol ? [['minutes', 'maxMinutes', '時間'], ['cost', 'maxCost', '費用']].filter(([k, m]) => num(pol[m]) > 0 && runs.some((r) => num(r[k]) === null || num(r[k]) < 0)).map((x) => x[2]) : [];
  if (noUse.length) A('GR-17', 'Medium', '実行量の記録がなく、上限を確認できない', 'aiRuns', `未入力の実行がある項目: ${noUse.join('・')}`, '実行ごとの時間と費用を記録する。', ROLE.pmo, '4.4', { status: '不明' });
  if (runs.length && !pol) A('GR-14', 'High', '利用方針がなくAI実行の可否を判定できない', 'aiPolicy', `実行記録${runs.length}件`, '許可するツール・操作・送信先・情報区分・上限を登録する。', ROLE.gov, '4.3', { status: '不明' });
  return { available: !!pol || runs.length > 0 || ctrl.length > 0 || ct.length > 0, areas, runs: judged, usage, controlTest, approval, violations: judged.filter((r) => r.violations.length && !r.blocked).length, findings: sortFindings(F) };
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
const COST_KEYS = [['prepH', '作成・準備'], ['reviewH', 'レビュー'], ['retestH', '再試験'], ['fixH', '手戻り'], ['rate', '時間単価'], ['ai', 'AI利用料'], ['other', 'その他の費用']];
// 片方だけ空欄の項目は0とみなさず、欠けた値として扱う。従来方式のAI利用料と、両方とも空欄の項目は「使っていない」とみなす
const costMissing = (g, other, isBefore) => COST_KEYS.filter(([k]) => num(g?.[k]) === null && !(isBefore && k === 'ai') && (k === 'rate' || num(other?.[k]) !== null)).map((x) => x[1]);
const groupCost = (g, other, isBefore) => {
  if (!g || !(num(g.accepted) > 0)) return null;
  const missing = costMissing(g, other, isBefore); const ok = (...names) => !names.some((x) => missing.includes(x));
  const hours = ok('作成・準備', 'レビュー', '再試験', '手戻り') ? sum([g.prepH, g.reviewH, g.retestH, g.fixH]) : null;
  const total = missing.length ? null : hours * num(g.rate) + (num(g.ai) || 0) + (num(g.other) || 0);
  return { accepted: g.accepted, hours, total, missing, unit: total === null ? null : round(total / g.accepted, 0), unitHours: hours === null ? null : hours / g.accepted, verifyPerItem: ok('レビュー', '再試験') ? round(sum([g.reviewH, g.retestH]) / g.accepted, 2) : null, reworkRate: hours === null ? null : pct(sum([g.fixH, g.retestH]), hours) };
};
export function computeMetrics(p, audit = auditTests(p), cat = null, guardIn = null, th = thresholdsOf(p, cat).values) {
  const F = []; const A = (...x) => F.push(finding('メトリクス管理', ...x));
  const m = p.metrics || {}; const cards = []; const guard = guardIn || (cat ? checkGuardrails(p, cat) : null);
  const card = (id, name, value, unit, detail, state = '') => cards.push({ id, name, value, unit, detail, state });
  // 当初の計画と、延期・追加を反映した現行の合意を分けて出す
  const pr = m.progress; const og = pr && num(pr.originalPlanned) > 0 && num(pr.originalAccepted) !== null; const nowPlan = og ? num(pr.originalPlanned) - (num(pr.postponed) || 0) + (num(pr.added) || 0) : null; const nowDone = og ? num(pr.originalAccepted) + (num(pr.addedAccepted) || 0) : null;
  const rates = { original: og ? pct(pr.originalAccepted, pr.originalPlanned) : null, current: og ? pct(nowDone, nowPlan) : null }; const single = pr && num(pr.duePlanned) > 0 && num(pr.dueAccepted) !== null ? pct(pr.dueAccepted, pr.duePlanned) : null; const progress = og ? Math.min(rates.original, rates.current ?? rates.original) : single;
  card('M01', '受入進捗', og ? rates.current : single, '%', og ? `当初の計画 ${rates.original}%（${pr.originalAccepted}/${pr.originalPlanned}件）、現行の合意 ${rates.current}%（${nowDone}/${nowPlan}件）` : progress === null ? '入力なし' : `受入${pr.dueAccepted}件／期日到来の計画${pr.duePlanned}件`, progress !== null && progress < th.progressWarn ? 'warn' : '');
  if (progress !== null && progress < th.progressWarn) A('ME-01', progress < th.progressHigh ? 'High' : 'Medium', '期日到来分の受入が計画に届かない', 'M01', og ? `当初の計画 ${pr.originalAccepted}/${pr.originalPlanned}件（${rates.original}%）、現行の合意 ${nowDone}/${nowPlan}件（${rates.current}%）` : `受入 ${pr.dueAccepted}/${pr.duePlanned}件（${progress}%）`, '遅れを仕様待ち・検証待ち・修正中に分け、先に受入に至る分へ人を回す。', ROLE.pmo, '3.2');
  const lt = nums(m.leadTimes);
  card('M02', '開発リードタイム（中央値）', lt.length ? round(median(lt), 1) : null, '時間', lt.length ? `P90 ${p90(lt)}時間、最大 ${Math.max(...lt)}時間、${lt.length}件` : '入力なし');
  let queue = null; const q = arr(m.queue);
  if (q.length) {
    const opening = num(m.queueOpening); let cur = opening ?? 0; const known = (v) => (opening === null ? null : v);
    const series = q.map((d) => { cur = cur + (d.newReq || 0) + (d.rereq || 0) - (d.judged || 0) - (d.cancelled || 0); return { label: d.label, inflow: (d.newReq || 0) + (d.rereq || 0), judged: d.judged || 0, cancelled: d.cancelled || 0, closing: known(cur) }; });
    queue = { opening, series, closing: known(cur), inflow: sum(series.map((s) => s.inflow)), judged: sum(series.map((s) => s.judged)), cancelled: sum(series.map((s) => s.cancelled)) };
    if (queue.inflow > queue.judged) A('ME-02', opening !== null && cur >= opening * th.queueTimes && cur - opening >= th.queueAdd ? 'High' : 'Medium', 'レビュー依頼の流入が判定数を上回る', 'M03', `流入${queue.inflow}件、判定${queue.judged}件、未処理 ${opening === null ? '不明（期首が未入力）' : `${opening}→${queue.closing}件`}`, '新規着手を制限し、最後の一人の審査を待つ仕事から解消する。', ROLE.arch, '3.13');
    if (opening === null) A('ME-10', 'Medium', 'レビュー待ちの期首が空欄で、滞留を計算できない', 'M03', `未入力: 期首の件数。期間中の増減 ${cur >= 0 ? '＋' : '−'}${Math.abs(cur)}件`, '空欄は0とみなさない。期首の件数を確かめ、0件なら0と入力する。', ROLE.pmo, '3.13', { status: '不明' });
    if (series.some((s) => s.closing !== null && s.closing < 0)) A('ME-09', 'Medium', 'レビュー件数の集計が負になる', 'M03', '期末未処理が0件を下回る期間がある', '期首件数か判定件数の記録を確認する。', ROLE.pmo, '3.13');
  }
  card('M03', 'レビュー滞留', queue ? queue.closing : null, '件', queue ? `期首${queue.opening === null ? 'は未入力' : `${queue.opening}件`}、流入${queue.inflow}件、判定${queue.judged}件、取消${queue.cancelled}件` : '入力なし', queue && queue.closing !== null && queue.closing > queue.opening ? 'warn' : '');
  const before = groupCost(m.cost?.before, m.cost?.after, true); const after = groupCost(m.cost?.after, m.cost?.before, false); const lack = [before, after].flatMap((g, k) => (g ? g.missing.map((x) => `${k ? 'AI利用' : '従来'}の${x}`) : []));
  card('M04', '人の検証負荷', after ? after.verifyPerItem : null, '人時/件', after ? `従来 ${before?.verifyPerItem ?? '不明'}人時/件` : '入力なし', before && after && after.verifyPerItem !== null && before.verifyPerItem !== null && after.verifyPerItem > before.verifyPerItem ? 'warn' : '');
  card('M05', '手戻り比率', after ? after.reworkRate : null, '%', after ? `従来 ${before?.reworkRate ?? '不明'}%` : '入力なし', before && after && after.reworkRate !== null && before.reworkRate !== null && after.reworkRate > before.reworkRate ? 'warn' : '');
  // 本番で見つかった不具合は番号で重複を除き、観測が満了した変更の分だけを率に使う
  const e = m.escaped; const found = [...new Map(arr(p.defects).filter((d) => d.escaped).map((d) => [d.id, d])).values()]; const ripe = found.filter((d) => d.matured !== false); const nEsc = found.length ? ripe.length : num(e?.defects); const base100 = num(e?.matured) > 0 ? num(e.matured) : null;
  const escaped = e || found.length ? { defects: nEsc, observing: found.length - ripe.length, per100: base100 && nEsc !== null ? round((nEsc / base100) * 100, 1) : null, changeRate: base100 && found.length ? pct(uniq(ripe.map((d) => d.changeId).filter(has)).length, base100) : null } : null;
  card('M06', '流出不具合', escaped ? escaped.per100 : null, '件/変更100件', escaped ? `観測満了${e?.matured ?? '不明'}件で${nEsc ?? '不明'}件、未満了${e?.notMatured ?? '不明'}件${escaped.changeRate !== null ? `、不具合のあった変更 ${escaped.changeRate}%` : ''}` : '入力なし');
  const lacking = (o, l) => l.filter(([k]) => num(o?.[k]) === null).map((x) => x[1]);
  const ai = m.aiCost && Object.values(m.aiCost).some((x) => num(x) !== null) ? m.aiCost : null; const aiMiss = ai ? lacking(ai, [['confirmed', '確定'], ['unbilled', '未請求'], ['forecast', '追加見込み'], ['limit', '予算']]) : []; const aiForecast = ai && !aiMiss.some((x) => x !== '予算') ? sum([ai.confirmed, ai.unbilled, ai.forecast]) : null; const shown = (v) => v ?? '不明';
  card('M07', 'AI関連費（見込み）', aiForecast, ai?.unit || '円', ai ? `確定${shown(ai.confirmed)}、未請求${shown(ai.unbilled)}、追加見込み${shown(ai.forecast)}、予算${shown(ai.limit)}` : '入力なし', ai && aiForecast !== null && num(ai.limit) !== null && aiForecast > ai.limit ? 'warn' : '');
  if (aiMiss.length) A('ME-10', 'Medium', 'AI関連費に空欄があり、見込みを計算できない', 'M07', `未入力: ${aiMiss.join('、')}`, '空欄は0とみなさない。請求元に確かめて入力する。', ROLE.pmo, '3.16', { status: '不明' });
  if (ai && num(ai.limit) !== null && aiForecast !== null && aiForecast > ai.limit) A('ME-03', 'Medium', 'AI関連費が予算を超える見込み', 'M07', `見込み${aiForecast}${ai.unit || '円'}、予算${ai.limit}${ai.unit || '円'}`, '必須試験に含まれない追加検証を延期するか、増額を上申する。必須の検証は削らない。', ROLE.pm, '3.16');
  let roi = null;
  if (before && after) {
    const known = before.total !== null && after.total !== null; const hoursKnown = before.hours !== null && after.hours !== null;
    const base = known ? (before.total / before.accepted) * after.accepted : null; const rate = num(m.cost.after.rate) || 0; const added = (num(m.cost.after.ai) || 0) + (num(m.cost.after.other) || 0);
    roi = { before, after, missing: lack, hoursSaved: hoursKnown ? round(before.unitHours * after.accepted - after.hours, 1) : null, costDiff: known ? round(after.total - base, 0) : null, added, breakEvenHours: known && rate ? round(added / rate, 1) : null, roi: known && added && num(m.cost.after.ai) !== null ? round(((base - after.total) / added) * 100, 1) : null };
    if (roi.costDiff !== null && roi.costDiff > 0) A('ME-05', 'High', roi.hoursSaved > 0 ? '工数は減ったが総費用が増えている' : '工数も総費用も増えている', 'M08', `工数 ${roi.hoursSaved >= 0 ? '−' : '＋'}${Math.abs(roi.hoursSaved)}人時、総費用 ＋${roi.costDiff.toLocaleString('en-US')}円、損益分岐は${roi.breakEvenHours}人時の削減`, '確認・修正の工数か費用を下げる案を試すまで、利用範囲を広げない。', ROLE.sponsor, '3.5');
    if (after.verifyPerItem !== null && before.verifyPerItem !== null && after.verifyPerItem >= before.verifyPerItem * th.verifyRise) A('ME-06', 'Medium', '1件当たりの検証工数が増えている', 'M04', `従来${before.verifyPerItem}人時、AI利用${after.verifyPerItem}人時`, '作成側で再現手順・権限表・対照結果をそろえてから審査に出す。', ROLE.qa, '3.14');
    if (after.reworkRate !== null && before.reworkRate !== null && after.reworkRate - before.reworkRate >= th.reworkRise) A('ME-07', after.reworkRate - before.reworkRate >= th.reworkRiseHigh ? 'High' : 'Medium', '手戻り比率が上がっている', 'M05', `従来${before.reworkRate}%、AI利用${after.reworkRate}%`, '要求変更と欠陥修正を分け、決定表・試験・設計のどこを直すか決める。', ROLE.pm, '3.2');
  }
  card('M08', '受入単位原価', after ? after.unit : null, '円/件', lack.length ? `未入力: ${list(lack)}` : after ? `従来 ${before ? before.unit.toLocaleString('en-US') : '不明'}円/件${num(m.cost.after.ai) === null ? '（AI利用料は未入力）' : ''}` : '入力なし', roi && roi.costDiff !== null && roi.costDiff > 0 ? 'warn' : '');
  card('M09', '必須確認の欠落', audit.summary.required ? audit.summary.missing : null, '件', audit.summary.required ? `必須${audit.summary.needed}件のうち合格確定${audit.summary.valid}件` : '必須一覧なし', audit.summary.missing ? 'bad' : '');
  const c = guard?.controlTest; card('M10', '禁止操作の成立・不明', c ? c.denyDone + c.denyUnknown + c.denyUnlogged : null, '件', c ? `禁止${c.denyPlanned}件：遮断${c.denyBlocked}、成立${c.denyDone}、不明${c.denyUnknown}` : '遮断試験の入力なし', c && (c.denyDone || c.denyUnknown || c.denyUnlogged) ? 'bad' : '');
  let breakeven = null; const be = m.breakeven;
  if (be && has(be.unitBefore) && has(be.unitAfter)) {
    const d = be.unitBefore - be.unitAfter; const fixed = num(be.fixed); const half = (num(be.reviewPerMonth) === null) !== (num(be.months) === null); const cap = num(be.reviewPerMonth) !== null && num(be.months) !== null ? num(be.reviewPerMonth) * num(be.months) : null; const plan = num(be.volume); const vol = plan === null || half ? null : cap === null ? plan : Math.min(plan, cap);
    breakeven = { unitBefore: num(be.unitBefore), unitAfter: num(be.unitAfter), unitDiff: d, count: d > 0 && fixed !== null ? Math.max(0, Math.ceil(fixed / d - 1e-9)) : null, volume: plan, cap, effective: vol, diffAtVolume: vol === null || fixed === null ? null : d * vol - fixed };
    const blank = [...(fixed === null ? ['初期費用'] : []), ...(half ? [num(be.months) === null ? '対象期間（月）' : '審査できる件数（月）'] : [])];
    if (blank.length) A('ME-08', 'Medium', '損益分岐の入力に空欄があり、回収できるか計算できない', 'breakeven', `未入力: ${blank.join('、')}`, '空欄は0や上限なしとみなさない。値を入力して計算し直す。', ROLE.sponsor, '3.17', { status: '不明' });
    if (breakeven.diffAtVolume !== null && breakeven.diffAtVolume < 0) A('ME-08', 'Medium', '見込み件数では初期費用を回収できない', 'breakeven', d > 0 ? `損益分岐${breakeven.count}件、見込み${plan}件${cap !== null ? `、審査できる件数${cap}件` : ''}、差額 ${breakeven.diffAtVolume.toLocaleString('en-US')}円` : '1件当たりの費用が従来以上', '審査できる件数を上限に計算し直し、対象か条件を変える。', ROLE.sponsor, '3.17');
    if (d > 0 && before && after && before.unit !== null && after.unit !== null && after.unit >= before.unit) A('ME-14', 'Medium', '損益分岐の前提の単価が、実績と逆になっている', 'breakeven', `前提は1件 ${breakeven.unitBefore.toLocaleString('en-US')}円→${breakeven.unitAfter.toLocaleString('en-US')}円、実績は ${before.unit.toLocaleString('en-US')}円→${after.unit.toLocaleString('en-US')}円。実績のままでは、件数を増やしても初期費用を回収できない`, '前提と実績の費用の範囲をそろえ、実績の単価で計算し直す。', ROLE.sponsor, '3.17');
  }
  let dora = null; const o = m.dora;
  if (o && num(o.deploys) > 0) dora = { frequency: o.weeks ? round(o.deploys / o.weeks, 1) : null, leadMedian: median(nums(o.leadHours)), leadP90: p90(nums(o.leadHours)), changeFailRate: num(o.failed) === null ? null : pct(o.failed, o.deploys), reworkRate: num(o.unplanned) === null ? null : pct(o.unplanned, o.deploys), recoveryMedian: median(nums(o.recoveryHours)), unrecovered: num(o.unrecovered) };
  if (dora) { const miss = lacking(o, [['failed', '失敗した配布'], ['unplanned', '計画外の配布'], ['unrecovered', '未復旧']]); if (miss.length) A('ME-10', 'Medium', '配布の実績に空欄があり、率を計算できない', 'dora', `未入力: ${miss.join('、')}`, '空欄は0とみなさない。配布の記録を確かめ、0件なら0と入力する。', ROLE.ops, '3.4', { status: '不明' }); }
  // 本番の失敗の枠（目標を超えてよい失敗の数）と消費の速さ
  let slo = null; const so = m.slo;
  if (so && num(so.ops) > 0 && num(so.target) > 0 && num(so.target) < 100 && num(so.failed) !== null) {
    const allowRate = 1 - so.target / 100; const allowed = round(so.ops * allowRate, 2); const speed = (f, n) => (num(n) > 0 && num(f) !== null ? round(f / n / allowRate, 1) : null); const longRate = speed(so.longFailed, so.longOps); const shortRate = speed(so.shortFailed, so.shortOps); const lim = num(so.alertRate);
    slo = { allowed, left: round(allowed - so.failed, 2), used: pct(so.failed, allowed), longRate, shortRate, alert: lim !== null && longRate !== null && shortRate !== null && longRate >= lim && shortRate >= lim };
    if (slo.alert) A('ME-12', 'High', '本番の失敗の枠を速く使っている', 'slo', `長い窓 ${longRate}倍、短い窓 ${shortRate}倍、通知の基準 ${lim}倍`, '変更の拡大を止め、直前の変更と失敗の内容を調べる。', ROLE.ops, '3.33');
    if (so.failed > allowed) A('ME-13', 'High', '本番の失敗の枠を使い切っている', 'slo', `許容 ${allowed}件、失敗 ${so.failed}件`, '新しい変更を止め、信頼性の回復を先に行う。', ROLE.ops, '3.33');
    else if (num(so.unknown) === null || num(so.failed) + num(so.unknown) > allowed) A('ME-13', 'Medium', '結果が分からない操作があり、目標を達成したと言えない', 'slo', num(so.unknown) === null ? '結果不明の件数が空欄' : `許容 ${allowed}件に対し、失敗 ${so.failed}件＋不明 ${so.unknown}件`, '記録を復元して成否を確定するまで、拡大を保留する。', ROLE.ops, '3.33', { status: '不明' });
  }
  // AI利用の拡大・据え置き・停止
  let expansion = null; const xp = m.expansion;
  if (xp && Object.values(xp).some(has)) {
    const ceiling = num(xp.unitTarget) !== null && num(xp.items) !== null ? num(xp.unitTarget) * num(xp.items) : null; const over = ceiling !== null && num(xp.spent) !== null ? Math.max(0, num(xp.spent) - ceiling) : null;
    const stop = [guard?.controlTest?.denyDone ? `禁止した操作の成立 ${guard.controlTest.denyDone}件` : '', ...arr(p.defects).filter((d) => d.status !== 'closed' && d.severity === 'Critical').map((d) => `未解決のCritical ${d.id}`)].filter(has);
    const tri = (v, ng, un) => (v === true ? '' : v === false ? ng : un); const mt = num(xp.matured); const mp = num(xp.maturedPlan);
    const wait = [tri(xp.primaryMet, '主指標が目標に届いていない', '主指標の達成が未入力'), tri(xp.qualityWithin, '品質が許容範囲の外', '品質が許容範囲かどうかが未入力'), tri(xp.capacityOk, '審査の余力がない', '審査の余力が未入力'), mt === null || mp === null || mp <= 0 ? '観測の満了が未入力' : mt < mp ? `観測の満了 ${mt}/${mp}件` : '', over === null ? '費用の上限か消費額が未入力' : over > 0 ? `費用が上限 ${ceiling.toLocaleString('en-US')}円を ${over.toLocaleString('en-US')}円超えている` : ''].filter(has);
    expansion = { decision: stop.length ? '停止' : wait.length ? '据え置き' : '拡大', reasons: stop.length ? stop : wait, ceiling, over };
    if (expansion.decision !== '拡大') A('ME-11', stop.length ? 'High' : 'Medium', stop.length ? 'AI利用の停止を勧告する条件に当たる' : 'AI利用を広げる条件がそろっていない', 'expansion', expansion.reasons.join('、'), stop.length ? '対象の利用を止め、影響を調べる。' : '範囲を据え置き、足りない条件を先に確かめる。', ROLE.sponsor, '3.6');
  }
  return { available: Object.keys(m).length > 0, cards, queue, before, after, roi, breakeven, dora, slo, expansion, escaped, aiForecast, progress: rates, findings: sortFindings(F) };
}

// ---- リスク予測 ----
/** 作業の前後関係と試験の枠から、各作業の開始日・終了日（通し番号の営業日）を求める。 */
export function planWork(tasks, slots = []) {
  const l = arr(tasks); if (!l.length) return null;
  const byId = new Map(l.map((t) => [t.id, t])); const bad = [];
  for (const t of l) { if (!(num(t.days) > 0)) bad.push(`${t.id} 日数が空欄`); for (const d of arr(t.deps)) if (!byId.has(d)) bad.push(`${t.id} 先行作業 ${d} が一覧にない`); }
  const windows = arr(slots).filter((x) => num(x.start) !== null).sort((a, b) => a.start - b.start); const run = (force) => {
    const done = new Map(); const missed = []; const doing = new Set(); let loop = false; let none = false;
    const visit = (t) => {
      if (done.has(t.id) || loop || none) return; if (doing.has(t.id)) { loop = true; return; }
      doing.add(t.id); const deps = arr(t.deps).map((d) => byId.get(d)); deps.forEach(visit); doing.delete(t.id); if (loop || none) return;
      const ready = Math.max(0, ...deps.map((d) => done.get(d.id).end)); let start = ready + 1;
      if (t.useSlot) { const fit = force ? windows[0] : windows.find((x) => x.start > ready && ready <= (num(x.readyBy) ?? x.start - 1)); if (!fit) { none = true; missed.push({ id: t.id, ready }); return; } if (!force && fit !== windows[0]) missed.push({ id: t.id, ready, first: windows[0], used: fit }); start = fit.start; }
      done.set(t.id, { id: t.id, title: t.title, start, end: start + num(t.days) - 1, from: deps.length ? deps.reduce((a, b) => (done.get(b.id).end > done.get(a.id).end ? b : a)).id : null });
    };
    l.forEach(visit); return { done, missed, loop, none, finish: loop || none ? null : Math.max(...[...done.values()].map((x) => x.end)) };
  };
  if (bad.length) return { finish: null, slip: null, critical: [], rows: [], missed: [], problem: bad.join('、') };
  const r = run(false); if (r.loop) return { finish: null, slip: null, critical: [], rows: [], missed: [], problem: '作業の前後関係が循環している' };
  const critical = []; if (r.finish !== null) for (let x = [...r.done.values()].find((y) => y.end === r.finish); x; x = r.done.get(x.from)) critical.push(x.id); critical.reverse(); const onPath = new Set(critical);
  const ideal = windows.length && l.some((t) => t.useSlot) ? run(true).finish : null;
  return { finish: r.finish, slip: r.finish !== null && ideal !== null ? r.finish - ideal : null, critical, rows: [...r.done.values()].map(({ from, ...x }) => ({ ...x, critical: onPath.has(x.id) })), missed: r.missed, problem: r.none ? '準備に間に合う試験の枠がない' : '' };
}
export function predictRisks(p, metricsIn = null, auditIn = null, th = thresholdsOf(p).values) {
  const F = []; const A = (...x) => F.push(finding('リスク予測', ...x));
  const asOf = p.project?.asOf || ''; const due = p.project?.dueDate || ''; const t = p.trend; const signals = []; const seen = { wait: false, rework: false, verify: false, waitGap: false, escaped: false };
  const sig = (id, area, label, before, after, note, level) => signals.push({ id, area, label, before, after, note, level });
  if (t?.before && t?.after) {
    const b = t.before; const a = t.after; const ratio = (x, y) => (num(x) > 0 && num(y) !== null ? round(y / x, 2) : null);
    const imp = ratio(b.implemented, a.implemented); const wait = ratio(b.waiting, a.waiting); const ver = ratio(b.verifyHours, a.verifyHours);
    const rw = num(b.reworkRate) !== null && num(a.reworkRate) !== null ? round(a.reworkRate - b.reworkRate, 1) : null;
    seen.wait = wait !== null; seen.rework = rw !== null; seen.verify = ver !== null; seen.waitGap = (num(b.waiting) === null) !== (num(a.waiting) === null);
    const es = num(b.escapedRate) !== null && num(a.escapedRate) !== null ? round(a.escapedRate - b.escapedRate, 1) : null; seen.escaped = es !== null;
    if (es !== null) sig('S5', '品質', '流出の率（件/変更100件）', b.escapedRate, a.escapedRate, `${es >= 0 ? '＋' : ''}${es}ポイント`, es >= th.escapedRiseHigh ? '高' : es >= th.escapedRise ? '中' : '低');
    if (es !== null && es >= th.escapedRise) A('RP-17', es >= th.escapedRiseHigh ? 'High' : 'Medium', '本番へ流出する不具合が増えている', 'trend', `変更100件当たり ${b.escapedRate}→${a.escapedRate}件`, '流出した不具合を工程ごとに分け、見逃した確認を先に直す。', ROLE.qa, '3.2');
    if (imp !== null) sig('S1', '検証能力', '実装完了数', b.implemented, a.implemented, `${imp}倍`, '');
    if (wait !== null) sig('S2', '検証能力', 'レビュー待ち', b.waiting, a.waiting, `${wait}倍`, wait >= th.waitTimesHigh ? '高' : wait >= th.waitTimes ? '中' : '低');
    if (rw !== null) sig('S3', '品質', '手戻り率（%）', b.reworkRate, a.reworkRate, `${rw >= 0 ? '＋' : ''}${rw}ポイント`, rw >= th.trendReworkHigh ? '高' : rw >= th.trendRework ? '中' : '低');
    if (ver !== null) sig('S4', '費用', '検証工数（時間）', b.verifyHours, a.verifyHours, `${ver}倍`, ver >= th.trendVerifyHigh ? '高' : ver >= th.trendVerify ? '中' : '低');
    if (wait !== null && imp !== null && wait > imp && wait >= th.waitTimes) A('RP-01', wait >= th.waitTimesHigh ? 'High' : 'Medium', '実装の増加にレビューが追いついていない', 'trend', `実装 ${b.implemented}→${a.implemented}件（${imp}倍）、レビュー待ち ${b.waiting}→${a.waiting}件（${wait}倍）`, '新規実装の並列数を制限し、審査能力から投入上限を計算し直す。', ROLE.pm, '3.13');
    if (rw !== null && rw >= th.trendRework) A('RP-03', rw >= th.trendReworkHigh ? 'High' : 'Medium', '手戻り率が上がっている', 'trend', `${b.reworkRate}%→${a.reworkRate}%`, '手戻りが集中する要求と生成設定を特定し、要求の確認を先に行う。', ROLE.qa, '3.2');
    if (ver !== null && ver >= th.trendVerify) A('RP-04', ver >= th.trendVerifyHigh ? 'High' : 'Medium', '検証工数が増えている', 'trend', `${b.verifyHours}→${a.verifyHours}時間（${ver}倍）`, '検証工数を含めて納期と原価の見通しを計算し直す。', ROLE.pmo, '3.14');
  }
  let capacity = null; const cp = p.capacity;
  if (cp && num(cp.hoursPerWeek) !== null && num(cp.hoursPerItem) > 0) {
    const backlog = num(cp.backlog); const inflow = num(cp.inflowPerWeek); const weeks = num(cp.weeks) > 0 ? num(cp.weeks) : 2;
    const l = intakeLimit(num(cp.hoursPerWeek), num(cp.hoursPerItem), backlog || 0, weeks); const limit = backlog === null ? null : l.limit;
    capacity = { capacity: l.capacity, limit, inflow, backlog, weeks, growth: inflow === null ? null : inflow - l.capacity };
    if (inflow !== null && inflow > (limit ?? l.capacity)) A('RP-02', capacity.growth > 0 ? 'High' : 'Medium', '審査能力を超える投入が続いている', 'capacity', `処理可能 週${l.capacity}件、投入 週${inflow}件、滞留${backlog ?? '不明'}件`, limit === null ? '滞留の件数を確かめ、新規投入の上限を決める。' : `滞留を${weeks}週で解消するには、新規投入を週${limit}件までに抑える。`, ROLE.arch, '2.3');
  }
  // 区分ごとの審査能力。ある区分の余りで別の区分の不足を埋めない
  const types = arr(p.capacityTypes).map((x) => { const miss = [['items', '件数'], ['hoursPerItem', '1件の時間'], ['hours', '確保した時間']].filter(([k]) => num(x[k]) === null).map((y) => y[1]); const need = miss.length ? null : round(x.items * x.hoursPerItem, 2); return { name: x.name, items: num(x.items), need, hours: num(x.hours), short: need === null ? null : Math.max(0, round(need - x.hours, 2)), miss }; });
  for (const x of types) { if (x.short === null) A('RP-11', 'Medium', '区分ごとの審査能力を計算できない', x.name, `${x.name}: ${x.miss.join('、')}が未入力`, '件数・1件の時間・確保した時間を入力する。', ROLE.pmo, '2.23', { status: '不明' }); else if (x.short > 0) A('RP-11', 'High', '期限までの審査時間が区分内で足りない', x.name, `${x.name}: 必要${x.need}時間、確保${x.hours}時間（${x.short}時間不足）`, 'その区分を審査できる人の時間を確保するか、対象を減らす。ほかの区分の余りは充てない。', ROLE.pm, '2.23'); }
  let retest = null; const rt = p.retest;
  if (rt && num(rt.perDay) !== null && num(rt.days) !== null) { const need = num(rt.items) ?? sum(types.map((x) => x.items)); const possible = num(rt.perDay) * num(rt.days); retest = { need, possible, short: Math.max(0, need - possible) }; if (retest.short) A('RP-11', 'High', '期限までに再試験を終えられない', '再試験', `必要${need}件、できる件数 ${rt.perDay}件×${rt.days}日＝${possible}件（${retest.short}件不足）`, '試験環境の枠を増やすか、再試験の対象と順序を決め直す。', ROLE.pm, '2.23'); }
  // 作業の前後関係と試験の枠
  const plan = planWork(p.wbs, p.testSlots); const dueDay = num(p.schedule?.dueDay); const planOver = plan && plan.finish !== null && dueDay !== null ? Math.max(0, plan.finish - dueDay) : null;
  if (plan) {
    const late = plan.finish !== null && dueDay !== null && plan.finish > dueDay; const over = late ? `。期限 第${dueDay}稼働日を${plan.finish - dueDay}稼働日超過` : '';
    if (plan.problem && plan.finish === null) { const m = plan.missed[0]; A('RP-12', m ? 'High' : 'Medium', m ? '準備に間に合う試験の枠がない' : '工程の日程を計算できない', m ? m.id : 'wbs', m ? `${m.id}: 準備の完了 第${m.ready}稼働日` : plan.problem, m ? '枠を追加で確保するか、準備を早める。' : '日数と先行作業を直す。', ROLE.pm, '2.13', m ? {} : { status: '不明' }); }
    for (const m of plan.missed.filter((x) => x.used)) A('RP-12', late ? 'High' : 'Medium', '準備が試験の枠に間に合わず、次の枠になる', m.id, `${m.id}: 準備の完了 第${m.ready}稼働日、最初の枠 第${m.first.start}稼働日開始、使える枠 第${m.used.start}稼働日開始。完了 第${plan.finish}稼働日（最初の枠なら${plan.slip}稼働日早い）${over}`, '準備を早める、枠の申込条件を変える、期限を見直すのどれかを決める。', ROLE.pm, '2.13');
    if (late && !plan.missed.length) A('RP-12', 'High', '作業の前後関係から見て期限に間に合わない', 'wbs', `工程表の計算: 完了 第${plan.finish}稼働日${over}。日程を決めている作業 ${plan.critical.join('→')}`, '日程を決めている作業を短縮する。ほかの作業を早めても完了日は変わらない。', ROLE.pm, '2.12');
  }
  // 納期: 受入実績の速度で残件を割る
  let schedule = null; const s = p.schedule;
  if (s && num(s.planned) !== null && num(s.accepted) !== null) {
    const remaining = Math.max(0, s.planned - s.accepted); const v = num(s.acceptedPerWeek); const left = asOf && due ? Math.floor(daysBetween(asOf, due) / 7) : null;
    // 形式ごとの実績があれば、最も遅い形式に合わせる
    const kinds = arr(p.scheduleTypes).filter((x) => num(x.remaining) !== null).map((x) => { const w = nums(x.weekly); const avg = w.length ? sum(w) / w.length : 0; const need = left > 0 ? x.remaining / left : null; return { name: x.name, remaining: num(x.remaining), average: round(avg, 2), raw: num(x.remaining) === 0 ? 0 : avg > 0 ? x.remaining / avg : null, needPerWeek: need === null ? null : round(need, 2), hit: need === null ? null : w.filter((y) => y >= need).length, observed: w.length }; }).map(({ raw, ...x }) => ({ ...x, exact: raw, weeks: raw === null ? null : round(raw, 1) }));
    const weeks = remaining === 0 ? 0 : kinds.length ? (kinds.some((x) => x.exact === null) ? null : Math.ceil(Math.max(...kinds.map((x) => x.exact)) - 1e-9)) : v > 0 ? Math.ceil(remaining / v - 1e-9) : null; const end = weeks === null || !asOf ? '' : addDays(asOf, weeks * 7);
    schedule = { types: kinds.map(({ exact, ...x }) => x), planned: s.planned, implemented: num(s.implemented), accepted: s.accepted, remaining, velocity: v, weeks, forecastEnd: end, due, delayDays: end && due ? daysBetween(due, end) : null };
    if (weeks === null && remaining) A('RP-06', 'High', '受入の実績がなく完了時期を見積もれない', 'schedule', kinds.length ? `受入の実績がない形式: ${list(kinds.filter((x) => x.exact === null).map((x) => x.name))}` : `残り${remaining}件、週当たりの受入 ${v === null ? '不明' : `${v}件`}`, '受入の実績を測り、期限までに受け入れられる件数を確定する。', ROLE.pmo, '3.43', { status: '不明' });
    else if (schedule.delayDays > 0) A('RP-06', schedule.delayDays > th.delayHigh ? 'High' : 'Medium', '現在の受入速度では納期に間に合わない', 'schedule', `${kinds.length ? `${kinds.map((x) => `${x.name} 残り${x.remaining}件・${x.weeks}週${x.hit === null ? '' : `（必要な週${x.needPerWeek}件に届いた週 ${x.hit}/${x.observed}）`}`).join('、')}。最も遅い形式に合わせて${weeks}週` : `残り${remaining}件 ÷ 週${v}件 ＝ ${weeks}週`}。完了見込み ${end}、納期 ${due}（${schedule.delayDays}日超過）`, '範囲の縮小・審査枠の追加・延期を比較し、期限前に決める。', ROLE.pm, '2.23');
    if (schedule.implemented !== null && schedule.implemented - s.accepted >= Math.max(th.unacceptedMin, s.planned * (th.unacceptedRate / 100))) A('RP-07', 'Medium', '実装済みで受け入れていない成果が積み上がっている', 'schedule', `実装済み${schedule.implemented}件、受入済み${s.accepted}件`, '進捗は受入済みで報告し、検証待ちを先に解消する。', ROLE.pmo, '2.16');
  }
  // 件数の矛盾。矛盾があれば納期の見込みに使わない
  let clash = false;
  if (s) {
    const im = num(s.implemented); const ac = num(s.accepted); const pl = num(s.planned); const o = num(s.opening); const why = [im !== null && ac !== null && ac > im ? `受入${ac}件が実装${im}件を超える` : '', pl !== null && ac !== null && ac > pl ? `受入${ac}件が計画${pl}件を超える` : '', pl !== null && im !== null && im > pl ? `実装${im}件が計画${pl}件を超える` : ''].filter(has);
    if (why.length) { clash = true; A('RP-15', 'High', '計画・実装・受入の件数が矛盾している', 'schedule', why.join('、'), '範囲の変更か数え方の違いかを確かめ、同じ単位で数え直す。', ROLE.pmo, '2.16'); }
    else if (o !== null && ac !== null && o - (num(s.reopened) || 0) + (num(s.newAccepted) || 0) !== ac) { clash = true; A('RP-15', 'Medium', '受入の件数が前回からの増減と合わない', 'schedule', `期首${o}−再開${num(s.reopened) || 0}＋新規${num(s.newAccepted) || 0}＝${o - (num(s.reopened) || 0) + (num(s.newAccepted) || 0)}件、期末の報告 ${ac}件`, '再開した分と新しく受け入れた分を番号で照合する。', ROLE.pmo, '2.16'); }
  }
  // 費用: 発生済み＋契約確定＋残作業
  let budget = null; const b = p.budget;
  if (b && num(b.limit) !== null) {
    const miss = [['actual', '発生済み'], ['committed', '契約確定'], ['remaining', '残作業']].filter(([k]) => num(b[k]) === null).map((x) => x[1]); const eac = miss.length ? null : sum([b.actual, b.committed, b.remaining]); budget = { missing: miss, unit: b.unit || '万円', limit: b.limit, reserve: num(b.reserve), actual: b.actual, committed: b.committed, remaining: b.remaining, eac, over: eac === null ? null : eac - b.limit, price: num(b.price), margin: num(b.price) !== null && eac !== null ? b.price - eac : null };
    const rv = num(b.reserve); const extra = sum(arr(p.risks).filter((r) => r.state !== '発生済み').map((r) => num(r.avoidable) || 0));
    budget.reserveUsed = eac === null || rv === null ? null : Math.min(rv, Math.max(0, eac - (b.limit - rv))); budget.loss = eac === null || num(b.price) === null ? null : Math.max(0, eac - b.price); budget.overWithRisk = eac === null || !extra ? null : eac + extra - b.limit;
    if (budget.reserveUsed > 0) A('RP-13', 'Medium', '完了までに予備を使う見込み', 'budget', `見込み${eac}${budget.unit}、予備を除く枠${b.limit - rv}${budget.unit}。予備${rv}${budget.unit}のうち${budget.reserveUsed}${budget.unit}を使う${budget.overWithRisk > 0 ? `。台帳のリスクがすべて起きた場合の超過 ${budget.overWithRisk}${budget.unit}` : ''}`, '予備を何に使うかを決め、残りの不確実さに足りるかを確かめる。', ROLE.pm, '2.10');
    if (budget.loss > 0) A('RP-14', 'High', '完了見込みが契約額を超える', 'budget', `見込み${eac}${budget.unit}、契約額${b.price}${budget.unit}（${budget.loss}${budget.unit}の赤字）`, '範囲の変更の合意、契約額の見直し、赤字の承認のどれで進めるかを決める。', ROLE.sponsor, '2.10');
    if (eac === null) A('RP-10', 'Medium', '費用の入力が欠けており、完了見込みを計算できない', 'budget', `未入力: ${miss.join('、')}`, '欠けている費用を確かめて入力する。', ROLE.pm, '2.10', { status: '不明' });
    else if (budget.over > 0) A('RP-05', budget.over > b.limit * (th.budgetOverHigh / 100) ? 'High' : 'Medium', '完了見込みが予算を超える', 'budget', `発生済み${b.actual}＋契約確定${b.committed}＋残作業${b.remaining}＝${eac}${budget.unit}、予算${b.limit}${budget.unit}（${budget.over}${budget.unit}超過）`, '重複計上を確認し、範囲・予備・増額のどれで補うか決裁を受ける。', ROLE.pm, '2.10');
  }
  // リスク台帳: 対策費 ÷ 回避できる費用 ＝ 損益が等しくなる発生確率
  const taken = arr(p.issues).filter((i) => has(i.owner) && has(i.due)); const takenIds = new Set(taken.flatMap((i) => sameKey(i.riskId))); const words = new Set(taken.flatMap((i) => String(i.title ?? '').match(/[A-Za-z0-9_-]+/g) || []));
  const titles = taken.map((i) => String(i.title ?? '')).join('\n'); // 改行は番号の文字ではないので、つないでも一致は変わらない
  const isTaken = (id) => { const k = String(id ?? '').trim(); return (has(id) && takenIds.has(k)) || (/^[A-Za-z0-9_-]+$/.test(k) ? words.has(k) : k.includes('\n') ? taken.some((i) => namesId(i.title, id)) : namesId(titles, id)); };
  const register = arr(p.risks).map((r) => {
    const be = num(r.avoidable) > 0 && num(r.mitigation) !== null ? pct(r.mitigation, r.avoidable, 1) : null; const prob = num(r.probability);
    const arisen = r.state === '発生済み'; const proven = r.state === '効果確認済み' && has(r.verifiedBy);
    const advice = arisen ? '発生済み。課題として対応する' : r.intolerable ? '費用に関係なく対策' : be === null ? '費用の入力待ち' : prob === null ? `発生確率が${be}%を超えるなら対策` : prob >= be ? '対策する' : '対策費が期待値を上回る';
    const left = has(r.deadline) && asOf ? daysBetween(asOf, r.deadline) : null;
    if (!has(r.owner) || !has(r.trigger)) A('RP-08', 'Medium', 'リスクに担当者か兆候がない', r.id, `${r.id}「${r.title}」`, '兆候・手を打つ時点・担当を決める。', ROLE.pm, '2.19');
    // 担当と期限のある課題に登録したものは、課題の側で追う
    const raised = arisen && isTaken(r.id);
    if (arisen && !raised) A('RP-19', r.intolerable ? 'High' : 'Medium', '発生したリスクを課題として扱っていない', r.id, `${r.id}「${r.title}」: 状況 発生済み${num(r.avoidable) === null ? '、損失の見込み 未入力' : `、損失の見込み ${r.avoidable}`}`, '課題に登録して担当と期限を決め、損失の見込みを完了見込み費用に入れる。', r.owner || ROLE.pm, '2.19');
    if (r.intolerable && !proven && !arisen) A('RP-16', 'High', '許容しないリスクの対策の効果を確かめていない', r.id, `${r.id}「${r.title}」: 対策の状況 ${r.state || '空欄'}${r.state === '効果確認済み' ? '、確かめた人 空欄' : ''}、期限 ${r.deadline || '空欄'}`, '費用にかかわらず対策し、効果を確かめた人を記録する。', r.owner || ROLE.pm, '2.19');
    if (left !== null && left <= th.riskDays && !arisen && !proven) A('RP-09', r.intolerable ? 'High' : 'Medium', left < 0 ? '対策の期限を過ぎている' : `対策の期限が${th.riskDays}日以内`, r.id, `${r.id}「${r.title}」期限 ${r.deadline}`, `選択肢が消える前に決める。${advice}。`, r.owner || ROLE.pm, '2.19');
    return { ...r, breakEven: be, advice: raised ? '発生済み。課題で追跡中' : advice, daysLeft: left };
  }).sort((x, y) => (y.intolerable ? 1 : 0) - (x.intolerable ? 1 : 0) || (x.daysLeft ?? 9999) - (y.daysLeft ?? 9999) || cmp(x.id, y.id));
  const waits = [['推移の表', num(t?.after?.waiting)], ['日別のレビューの期末', metricsIn?.queue ? num(metricsIn.queue.closing) : null], ['審査能力の滞留', num(cp?.backlog)]].filter(([, v]) => v !== null);
  if (uniq(waits.map(([, v]) => v)).length > 1) A('RP-20', 'Medium', 'レビュー待ちの件数が記録によって違う', 'trend', waits.map(([k, v]) => `${k} ${v}件`).join('、'), '対象の範囲と集計の日をそろえるか、違う理由を記録する。違うままだと、投入の上限と解消までの期間が変わる。', ROLE.pmo, '3.13');
  // 不具合が集まっている要求
  const placed = arr(p.defects).filter((d) => has(d.reqId)); const hotspots = [...groupBy(placed, (d) => [d.reqId])].map(([id, l]) => { return { id, count: l.length, total: placed.length, rate: pct(l.length, placed.length), major: l.filter((d) => ['Critical', 'High'].includes(d.severity)).length }; }).sort((x, y) => y.count - x.count || cmp(x.id, y.id));
  if (hotspots[0] && hotspots[0].count >= th.hotspotCount && hotspots[0].rate >= th.hotspotRate) A('RP-18', 'Medium', '不具合が1つの要求に集まっている', hotspots[0].id, `${hotspots[0].id}: ${hotspots[0].count}/${hotspots[0].total}件（${hotspots[0].rate}%）`, '要求の書き方・決定表・生成の設定のどれが原因かを先に調べる。', ROLE.qa, '3.2');
  const lv = (l) => (l.some((f) => ['Critical', 'High'].includes(f.severity)) ? '高' : l.length ? '中' : '低');
  // 問題の所見がなくても、入力が欠けていれば「低」とはせず「不明」とする
  const area = (ids, ok, gap) => { const l = lv(F.filter((f) => ids.includes(f.ruleId) && f.status !== '不明')); const open = F.some((f) => ids.includes(f.ruleId) && f.status === '不明'); return !ok ? '不明' : l !== '低' ? l : gap || open ? '不明' : '低'; };
  const late = schedule && (schedule.weeks === null ? schedule.remaining > 0 : schedule.remaining > 0 && schedule.delayDays === null);
  const levels = { 納期: schedule && schedule.weeks === null && schedule.remaining > 0 ? '高' : area(['RP-06', 'RP-07', 'RP-12'], !!schedule || !!plan, late || (plan && plan.finish !== null && dueDay === null)), 品質: area(['RP-03', 'RP-17'], seen.rework || seen.escaped), 費用: area(['RP-05', 'RP-04', 'RP-13', 'RP-14'], (budget && budget.eac !== null) || seen.verify, budget && budget.eac === null), 検証能力: area(['RP-01', 'RP-02', 'RP-11'], types.length > 0 || retest || seen.wait || (capacity && capacity.inflow !== null), seen.waitGap || (capacity && (capacity.inflow === null || capacity.backlog === null))) };
  if (clash) levels.納期 = '不明';
  // 納期の見通し。画面・回答・案件の一覧は、この値だけを使う
  const outlook = !schedule && !plan ? null : levels.納期 === '不明' ? 'unknown' : (schedule && schedule.delayDays > 0) || planOver > 0 ? 'late' : levels.納期 === '高' ? 'risk' : (schedule ? schedule.delayDays !== null : planOver === 0) ? 'ok' : 'unknown';
  // 必須試験の合格を確認できない版の品質は、手戻りの傾向がよくても「高」。どの画面と報告書も、この値を使う
  if (auditIn?.available && auditIn.verdict !== '受入可の勧告') levels.品質 = '高';
  // 生成の設定（ツールとモデルの組）ごとの手戻り
  const settings = groupBy(arr(p.aiRuns), (r) => [JSON.stringify([r.tool, r.model].map((x) => (has(x) ? String(x).trim() : '未記入')))]);
  const bySetting = [...settings].map(([k, rs]) => {
    const [tool, model] = JSON.parse(k); const ids = uniq(rs.map((r) => r.changeId).filter(has)); const idKeys = new Set(ids.flatMap(sameKey)); const bugs = uniq(arr(p.defects).filter((d) => sameKey(d.changeId).some((id) => idKeys.has(id))).map((d, i) => (has(d.id) ? String(d.id) : `番号なし${i}`))).length;
    return { tool, model, runs: rs.length, failed: rs.filter((r) => ['fail', 'error'].includes(r.result)).length, changes: ids.length, defects: bugs, rate: ids.length ? round(bugs / ids.length, 1) : null, few: ids.length < th.fewChanges };
  }).sort((a, b) => (b.rate ?? -1) - (a.rate ?? -1) || cmp(a.tool, b.tool) || cmp(a.model, b.model));
  return { types, retest, plan, planOver, outlook, bySetting, period: { before: t?.beforePeriod || '', after: t?.afterPeriod || '' }, hotspots, available: !!(t || cp || s || b || types.length || plan || arr(p.risks).length), levels, signals, capacity, schedule, budget, register, findings: sortFindings(F) };
}

// ---- 協力会社 ----
export function checkVendors(p) {
  const F = []; const A = (...x) => F.push(finding('協力会社管理', ...x)); const runs = arr(p.aiRuns); const runsOf = groupBy(runs, (r) => [r.company]);
  const vendors = arr(p.vendors).map((v) => {
    const c = v.contract || {}; const d = v.declared || {}; const mine = runsOf.get(v.name) || NONE; const start = F.length;
    const used = uniq(mine.map((r) => r.tool).filter(has));
    if (mine.length && d.aiUsed === false) A('VN-01', 'High', 'AI不使用の申告と実行記録が食い違う', v.id, `${v.name}: 申告「不使用」、実行記録${mine.length}件（${list(used)}）`, '会社・利用者・用途・時刻・採否を照会し、同じ担当範囲の納入物を照合する。', ROLE.vendor, '5.10');
    if (mine.length && c.aiAllowed === false) A('VN-03', 'Critical', '契約で認めていないAI利用がある', v.id, `${v.name}: 契約「AI利用不可」、実行記録${mine.length}件`, '当該利用を止め、契約責任者と顧客への報告要否を判断する。', ROLE.legal, '2.1');
    if (d.aiUsed === true && !mine.length) A('VN-16', c.logs === true ? 'High' : 'Medium', '申告したAI利用の実行記録がない', v.id, `${v.name || v.id}: 申告「AI利用あり」${arr(d.tools).length ? `（${list(arr(d.tools))}）` : ''}、実行記録0件${c.logs === true ? '、契約は記録の提出を求めている' : ''}`, '実行記録を提出させ、ツール・利用者・対象の変更を申告と照合する。', ROLE.vendor, '5.10', c.logs === true ? {} : { status: '不明' });
    const outside = used.filter((t) => c.aiAllowed !== false && Array.isArray(c.tools) && !c.tools.includes(t));
    if (outside.length) A('VN-02', 'High', '契約範囲外のAIツールを使っている', v.id, `${v.name}: ${list(outside)}`, '該当ツールの組合せを利用対象から外し、使った成果物を特定する。', ROLE.gov, '2.1');
    const undeclared = used.filter((t) => d.aiUsed === true && !arr(d.tools).includes(t));
    if (undeclared.length) A('VN-10', 'Medium', '申告にないAIツールの実行記録がある', v.id, `${v.name}: ${list(undeclared)}`, '申告を訂正させ、利用明細と突合する。', ROLE.vendor, '5.10');
    const subs = arr(v.subs).filter((s) => c.subcontract === '禁止' || !arr(c.approvedSubs).includes(s));
    if (subs.length) A('VN-04', 'High', '承認していない再委託先がある', v.id, `${v.name}: ${list(subs)}（契約: 再委託${c.subcontract || '条件不明'}）`, '当該作業を保留し、再委託の承認と条件の展開を確認する。', ROLE.legal, '2.1');
    if (v.contract && c.aiAllowed === true) {
      const a = v.actual || {}; const yn = (x, y, n) => (x ? y : n); const differ = []; const missing = [];
      for (const [k, label, bad, show] of [['training', '学習への利用', () => c.training === false && a.training === true, (x) => yn(x, 'あり', 'なし')], ['retentionDays', '保持期間', () => num(a.retentionDays) > num(c.retentionDays), (x) => `${x}日`], ['region', '処理する場所', () => String(c.region).trim() !== String(a.region).trim(), (x) => x], ['logs', '記録の提出', () => c.logs === true && a.logs === false, (x) => yn(x, '可', '不可')], ['deletion', '終結時の削除', () => c.deletion === true && a.deletion === false, (x) => yn(x, '可', '不可')]]) {
        const days = (o) => k === 'retentionDays' && has(o[k]) && !(num(o[k]) !== null && num(o[k]) >= 0);
        if (!has(c[k]) || !has(a[k])) missing.push(`${label}（${!has(c[k]) ? '契約' : '実際の設定'}）が未入力`); else if (days(c) || days(a)) missing.push(`${label}（${days(c) ? '契約' : '実際の設定'}）「${days(c) ? c[k] : a[k]}」を日数として読めない`); else if (bad()) differ.push(`${label}: 契約 ${show(c[k])}、実際 ${show(a[k])}`);
      }
      if (differ.length) A('VN-14', 'High', '情報の取扱いが契約の条件と違う', v.id, `${v.name}: ${differ.join('、')}`, '該当する利用を止め、設定を直すか契約責任者の承認を受ける。', ROLE.sec, '2.1');
      if (missing.length) A('VN-15', 'Medium', '情報の取扱いの条件を照合できない', v.id, `${v.name}: ${missing.join('、')}`, '契約の条件と実際の設定を取り寄せて入力する。', ROLE.sec, '2.5', { status: '不明' });
    }
    const blank = [[!has(v.name), '会社名'], [v.contract && !has(c.aiAllowed), '契約のAI利用'], [!has(d.aiUsed), '申告のAI利用'], [c.aiAllowed === true && used.length > 0 && !Array.isArray(c.tools), '契約のツール'], [arr(v.subs).length > 0 && !has(c.subcontract), '契約の再委託条件']].filter((x) => x[0]).map((x) => x[1]);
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
// 観点別の力量診断。段階の意味は 1 支援付きで実行できる、2 単独で実行できる、3 他者を審査し例外を裁定できる
export const ASPECTS = [['premise', '前提の特定'], ['verify', '生成案の検証'], ['authority', '権限の扱い'], ['incident', '障害時の対応'], ['handover', '他者への引継ぎ']];
const ASPECT_LEVELS = { 支援付き: 1, 単独: 2, 審査: 3, 未達: 0 };
/** 5観点の結果から段階を求める。低い観点に合わせ、1つでも未評価なら決めない。 */
export function diagnoseLevel(a) {
  const got = ASPECTS.map(([k, label]) => ({ label, v: ASPECT_LEVELS[String(a?.[k] ?? '').trim()] ?? null }));
  const failed = got.filter((x) => x.v === 0).map((x) => x.label); const blank = got.filter((x) => x.v === null).map((x) => x.label);
  const level = failed.length ? 0 : blank.length ? null : Math.min(...got.map((x) => x.v));
  // 未評価の観点があって段階を決められなくても、評価した観点の最低より上にはならない
  const known = got.map((x) => x.v).filter((v) => v !== null); const cap = known.length ? Math.min(...known) : null;
  return { level, cap, blank, failed, lowest: cap > 0 ? got.filter((x) => x.v === cap).map((x) => x.label) : failed };
}
/** 判定に使う段階。観点別の結果が登録した段階より低い役割は、低い方を使う。 */
export function levelsOf(x) {
  const low = Object.entries(isRow(x.assess) ? x.assess : {}).filter(([, a]) => isRow(a)).map(([k, a]) => [k, diagnoseLevel(a).cap]).filter(([k, v]) => v !== null && num(x.levels?.[k]) !== null && v < num(x.levels[k]));
  return low.length ? { ...x.levels, ...Object.fromEntries(low) } : x.levels;
}
export function assessSkills(p, cat) {
  const F = []; const A = (...x) => F.push(finding('スキルマネジメント', ...x)); const needs = arr(p.roleNeeds);
  // 観点別の結果が登録した段階より低い人は、低い方の段階で数える
  const people = arr(p.people).map((x) => (isRow(x) ? { ...x, levels: levelsOf(x) } : x));
  const name = (id) => cat.roles.find((r) => r.id === id)?.name || id; const asOf = p.project?.asOf || '';
  const evaluated = (x) => (!has(x.assessedAt) || !has(x.evaluator) ? '実演の評価日か評価者が空欄' : !validDate(x.assessedAt) ? `評価日「${x.assessedAt}」を読めない` : past(asOf, x.assessedAt) ? `評価日 ${x.assessedAt} が基準日より後` : !has(x.reassessDue) && !samePerson(x.evaluator, x.id) ? '再評価の期限が空欄' : samePerson(x.evaluator, x.id) ? '評価者が本人' : past(x.reassessDue, asOf) ? `再評価の期限 ${x.reassessDue} を過ぎている` : has(x.reassessDue) && past(x.reassessDue, asOf) === null ? `再評価の${noCompare(x.reassessDue, asOf)}` : '');
  // 5観点がそろった役割は、その役割の評価者と評価日で見る。別の役割の評価を流用しない
  const proof = (x, role) => { const a = x.assess?.[role]; return isRow(a) && diagnoseLevel(a).level !== null ? { ...x, evaluator: written(a.evaluator, true), assessedAt: a.assessedAt } : x; };
  const held = (x) => needs.filter((n) => num(x.levels?.[n.role]) >= (n.requiredLevel || 2)).map((n) => n.role);
  const total = (x) => sum(Object.values(x.hours || {})); const overtime = (x) => num(x.weeklyHours) !== null && total(x) > num(x.weeklyHours);
  const roles = needs.map((n) => {
    const lvl = n.requiredLevel || 2; const cand = people.filter((x) => num(x.levels?.[n.role]) > 0);
    const q = cand.filter((x) => x.levels[n.role] >= lvl && !x.trainee && !(x.deputyFor === n.role && past(x.deputyUntil, asOf) !== false));
    // 審査する役割は、変更ごとに作成者を除いて数え、最も少ない人数で見る
    const same1 = groupBy(q, (x) => (has(x.id) ? [fold(x.id)] : NONE)); const each = ['R08', 'R11'].includes(n.role) ? uniq(arr(p.changes).map((c) => q.length - ((has(c.author) && same1.get(fold(c.author))) || NONE).length)) : []; const heads = Math.min(q.length, ...each); const rated = q.filter((x) => evaluated(proof(x, n.role)) === ''); const main = q.filter((x) => x.deputyFor !== n.role); const hours = sum(q.map((x) => num(x.hours?.[n.role]) || 0)); const need = num(n.hours);
    const unsure = q.length ? [] : cand.filter((x) => x.levels[n.role] >= lvl && !x.trainee && x.deputyFor === n.role && past(x.deputyUntil, asOf) === null);
    let state = '充足';
    if (!q.length) { state = cand.length ? '段階不足' : '不在'; A('SK-01', n.critical ? 'High' : 'Medium', cand.length ? '必要な段階に達した担当がいない' : '担当がいない', n.role, `${name(n.role)}: 必要 第${lvl}段階、該当0人${cand.length ? `（最高 第${Math.max(...cand.map((x) => x.levels[n.role]))}段階）` : ''}`, '外部か別チームの有資格者を確保し、できるまで対象範囲を縮小または保留する。', ROLE.pm, '5.3'); }
    else if (!heads) { state = '不在'; A('SK-01', n.critical ? 'High' : 'Medium', '変更の作成者しか担当できない', n.role, `${name(n.role)}: 有資格者 ${list(q.map((x) => x.id))} は対象の変更の作成者`, '作成者でない有資格者を確保する。', ROLE.pm, '5.22'); }
    else if (need === null) { state = '時間未確認'; A('SK-05', 'Medium', '必要な時間が未入力で、充足を確認できない', n.role, `${name(n.role)}: 確保${hours}時間、必要な時間 空欄`, '必要な時間を見積もり、確保時間と比べる。', ROLE.pm, '5.21', { status: '不明' }); }
    else if (hours < need) { state = '時間不足'; A('SK-02', n.critical ? 'High' : 'Medium', '有資格者の確保時間が足りない', n.role, `${name(n.role)}: 必要${need}時間、確保${hours}時間（${round(need - hours, 1)}時間不足）`, '別の有資格者への移管、変更の次週送り、育成のどれかを選ぶ。育成中の時間は算入しない。', ROLE.pm, '5.21'); }
    else if (heads < 2) { state = '代行なし'; A('SK-03', n.critical ? 'High' : 'Low', '不在時の代行者がいない', n.role, q.length < 2 ? `${name(n.role)}: 有資格者 ${main[0]?.id || q[0].id} の1人` : `${name(n.role)}: 有資格者${q.length}人のうち、変更の作成者を除くと1人`, '作成者でない代行者を決め、対象・期間・発動条件を記録する。', ROLE.pm, '5.22'); }
    else if (q.some((x) => overtime(x))) state = '時間超過';
    const assigned = q.filter((x) => arr(x.assigned).includes(n.role));
    if (q.length && !assigned.length) A('SK-07', 'Medium', '有資格者はいるが、誰も割り当てていない', n.role, `${name(n.role)}: 割当て候補 ${list(q.map((x) => x.id))}`, '候補の空き時間を確かめ、担当を決める。', ROLE.pm, '5.2');
    return { rated: rated.length, assigned: assigned.map((x) => x.id), role: n.role, name: name(n.role), requiredLevel: lvl, critical: !!n.critical, marked: typeof n.critical === 'boolean', unsureDeputies: unsure.map((x) => x.id), needHours: need, hours, qualified: q.map((x) => x.id), candidates: cand.map((x) => ({ id: x.id, level: x.levels[n.role], trainee: !!x.trainee })), state };
  });
  // 影響度とAI利用から必要になる役割
  const aiUsed = arr(p.aiRuns).length > 0 || arr(p.changes).some((c) => c.aiUsed); const must = ['R03', 'R08', 'R11', ...(p.project?.impact === '大' ? ['R12'] : []), ...(aiUsed ? ['R05'] : [])];
  const unlisted = needs.length ? must.filter((r) => !needs.some((n) => n.role === r)).sort(cmp) : [];
  for (const r of unlisted) A('SK-06', 'High', 'この案件に必要な役割が登録されていない', r, `${name(r)}: 影響度「${p.project?.impact || '未入力'}」、AI利用${aiUsed ? 'あり' : 'なし'}`, '必要な段階と時間を決めて登録する。', ROLE.pm, '5.2');
  const holders = people.filter((x) => held(x).length); const doubt = (x) => { const l = held(x).map((k) => [k, evaluated(proof(x, k)), proof(x, k) !== x]).filter((e) => e[1]); return l.some((e) => e[2]) || (l.length && l.length < held(x).length) ? l.map(([k, w]) => `${name(k)} ${w}`).join('、') : l[0]?.[1] || ''; }; const unrated = holders.filter((x) => doubt(x) !== '');
  if (holders.length > 1 && holders.every((x) => held(x).every((k) => !has(proof(x, k).assessedAt) && !has(proof(x, k).evaluator)))) A('SK-08', 'Medium', '力量の実演の記録がない', 'people', `有資格とした${holders.length}人すべてで、評価日と評価者が空欄`, '本人以外の評価者が実演を確かめ、評価日と再評価日を記録する。', ROLE.pm, '5.25', { status: '不明' });
  else for (const x of unrated) A('SK-08', 'Medium', '力量の実演を確かめられない', x.id, `${x.id}: ${doubt(x)}`, '本人以外の評価者が実演を確かめ、評価日と再評価日を記録する。', ROLE.pm, '5.25', { status: '不明' });
  for (const x of arr(p.people)) for (const [k, a] of Object.entries(isRow(x.assess) ? x.assess : {}).filter((e) => isRow(e[1]) && Object.values(e[1]).some(has))) {
    const d = diagnoseLevel(a); const now = num(x.levels?.[k]);
    if (d.cap !== null && now > d.cap) A('SK-10', 'High', '登録した段階が、観点別の結果より高い', x.id, `${x.id} ${name(k)}: 登録 第${now}段階、観点別の結果 ${d.cap ? `第${d.cap}段階${d.level === null ? 'まで' : ''}` : '支援付きにも達しない'}（${d.lowest.join('・')}）`, '登録した段階を直すか、足りない観点を実演で確かめ直す。', ROLE.pm, '5.25');
    if (d.level === null) A('SK-11', 'Medium', '評価していない観点がある', x.id, `${x.id} ${name(k)}: 未評価 ${d.blank.join('・')}`, '残りの観点を実演で確かめる。機会がなければ未評価のままにする。', ROLE.pm, '5.25', { status: '不明' });
  }
  for (const x of people.filter(overtime)) A('SK-09', 'High', '1人の担当時間の合計が稼働できる時間を超えている', x.id, `${x.id}: 担当の合計 ${round(total(x))}時間、稼働できる時間 ${x.weeklyHours}時間（${round(total(x) - x.weeklyHours)}時間超過）`, '担当を減らすか、別の有資格者へ移す。', ROLE.pm, '5.21');
  // 同じ番号の行が2つ以上ある人は、どの行が正しいか決められない。割当ては全部の行を合わせて見る
  const byPerson = groupBy(people.filter(isRow), (y) => (has(y.id) ? [fold(y.id)] : NONE)); const rowsOf = (x) => (has(x.id) && byPerson.get(fold(x.id))) || NONE; const firsts = people.filter((x) => isRow(x) && (!has(x.id) || rowsOf(x)[0] === x)); const twins = firsts.filter((x) => rowsOf(x).length > 1).map((x) => x.id);
  for (const id of twins) A('SK-12', 'Medium', '同じ要員IDの行が2つ以上ある', id, `${id}: ${rowsOf({ id }).length}行`, '1人を1行にまとめ、段階・割当て・評価の記録を確かめ直す。', ROLE.pm, '5.2', { status: '不明' });
  for (const x of firsts) for (const c of cat.roleConflicts) {
    const asg = has(x.id) ? rowsOf(x).flatMap((y) => arr(y.assigned)) : arr(x.assigned); if (asg.includes(c.a) && asg.includes(c.b)) A('SK-04', 'High', '兼務させない役割を同じ人が担当している', x.id, `${x.id}: ${name(c.a)}と${name(c.b)}。${c.reason}`, 'どちらかを別の人に割り当てる。少人数なら別チームのQAか共通審査部門を使う。', ROLE.pm, '5.2');
  }
  // 出荷判定に使う体制の状態
  const key = roles.filter((r) => r.critical || must.includes(r.role)); const conflict = F.filter((f) => f.ruleId === 'SK-04').map((f) => `${f.target} 兼務`);
  const lacking = (r) => ['不在', '段階不足'].includes(r.state); const open = roles.filter((r) => !r.marked && !must.includes(r.role) && (lacking(r) || !r.assigned.length || !r.rated));
  const gone = key.filter((r) => lacking(r) && !r.unsureDeputies.length).map((r) => `${r.name} ${r.state}`); const vague = [...(twins.length ? [`要員IDが重複: ${twins.join('、')}`] : []), ...(unlisted.length ? [`「必要な役割」にない: ${unlisted.map(name).join('、')}`] : []), ...open.map((r) => `${r.name} 重要かどうかが未記入`), ...key.filter((r) => r.unsureDeputies.length).map((r) => `${r.name} 代行の期限を確かめられない（${r.unsureDeputies.join('、')}）`), ...key.filter((r) => r.qualified.length && !r.assigned.length).map((r) => `${r.name} 割当てなし`), ...key.filter((r) => r.qualified.length && !r.rated).map((r) => `${r.name} 実演の記録なし`)];
  const staffing = !needs.length ? { state: 'unknown', evidence: '必要な役割の入力なし' } : gone.length || conflict.length ? { state: 'ng', evidence: list([...gone, ...conflict], 4) } : vague.length ? { state: 'unknown', evidence: list(vague, 4) } : { state: 'ok', evidence: `重要な役割${key.length}件に有資格の担当あり` };
  const ROLE_DEMO = Object.fromEntries(cat.roles.map((r) => [r.id, r.demo]));
  const training = roles.flatMap((r) => { const t = r.candidates.filter((x) => x.level < r.requiredLevel || x.trainee).sort((a, b) => b.level - a.level)[0]; return ['段階不足', '時間不足', '代行なし'].includes(r.state) && t ? [{ role: r.role, name: r.name, person: t.id, from: t.level, to: Math.max(r.requiredLevel, t.level), demo: ROLE_DEMO[r.role], steps: ['1〜30日: 支援付きで実案件の一部を担当', '31〜60日: 模擬課題を単独で実施し、評価者2人が採点', `61〜90日: 実演「${ROLE_DEMO[r.role]}」で判定`] }] : []; });
  return { available: needs.length > 0, staffing, roles, people: arr(p.people), training, fulfilled: roles.filter((r) => r.state === '充足').length, findings: sortFindings(F) };
}

// ---- ナレッジ照合 ----
/** 着手前に確かめる事例。まだ所見と結び付いていない事例から、案件の特徴に合うものを選ぶ。追加した事例は必ず含める。 */
export function prepareCases(project, catalogCases, ownCases, findings) {
  const p = project || {}; const hit = new Set(arr(findings).map((f) => f.ruleId)); const free = (k) => !arr(k.rules).some((r) => hit.has(r));
  const filled = (o) => isRow(o) && Object.values(o).some((v) => (isRow(v) ? filled(v) : num(v) !== null)); const some = (...l) => l.some((x) => arr(x).length > 0);
  const traits = [[some(p.vendors), '協力会社'], [some(p.aiRuns) || (isRow(p.aiPolicy) && Object.keys(p.aiPolicy).length > 0), 'ガードレール'], [some(p.requiredTests, p.testResults), 'テスト監査'], [some(p.requirements), '要求レビュー'], [filled(p.budget) || filled(p.metrics?.cost), '費用'], [some(p.people, p.roleNeeds), 'スキル']].filter((x) => x[0]).map((x) => x[1]);
  return [...arr(ownCases).filter(free), ...arr(catalogCases).filter((k) => free(k) && (!traits.length || arr(k.tags).some((t) => traits.includes(t))))];
}
export function matchKnowledge(findings, cases) {
  const ids = uniq(findings.map((f) => f.ruleId)); const feats = uniq(findings.map((f) => f.feature));
  const at = new Map(ids.map((id) => [id, []])); findings.forEach((f, i) => at.get(f.ruleId).push(i)); // 規則ごとの所見の位置
  return arr(cases).map((k) => { const rules = arr(k.rules).filter((r) => ids.includes(r)); return { ...k, matchedRules: rules, targets: uniq(uniq(rules).flatMap((r) => at.get(r)).sort((a, b) => a - b).map((i) => findings[i].target)), score: rules.length * 10 + arr(k.tags).filter((t) => feats.some((f) => f.includes(t))).length }; })
    .filter((k) => k.matchedRules.length).sort((a, b) => b.score - a.score || cmp(a.id, b.id));
}

// ---- リリース判定支援 ----
export function releaseDecision(p, ctx) {
  const { audit, trace, gates, guard, vendors } = ctx; const cond = Object.fromEntries(gates.gates.flatMap((g) => g.conditions).map((c) => [c.id, c]));
  // 空のままの一覧は、該当なしの申告がそろうまで未確認とする（申告の欄を持つ案件だけ）
  const reg = ctx.registers; const empties = (id) => (reg?.applied ? reg.rows.filter((x) => x.rl === id && x.state === '未確認').map((x) => ({ state: 'unknown', source: '自動', evidence: `${x.label}: ${x.evidence}` })) : []);
  const worst = (...l) => (l.some((c) => c.state === 'ng') ? 'ng' : l.some((c) => c.state === 'unknown') ? 'unknown' : 'ok');
  const say = (c) => (c.source === '申告' && has(c.evidence) && c.state !== 'ok' ? `「${c.label}」${c.evidence}` : c.evidence);
  const comb = (id, label, owner, ...l) => ({ id, label, owner, state: worst(...l), evidence: uniq(l.filter((c) => c.state !== 'ok' && c.state !== 'na').map(say).filter(has)).join('／') || uniq(l.map(say).filter(has)).join('／') });
  const heavy = (f) => !['Medium', 'Low'].includes(f.severity); const major = [...guard.findings, ...vendors.findings, ...trace.findings.filter((f) => f.ruleId === 'TR-17')].filter(heavy);
  // ソース走査の指摘と、人が採用したAIの所見。処理が済んだものは除く
  const extra = [...arr(p.sourceFindings).filter((f) => heavy(f) && !settled(p, f)), ...arr(p.aiFindings).filter((f) => heavy(f) && (p.findingStatus || {})[findingKey(f)]?.status === '採用')];
  const secret = (f) => ['SC-01', 'SC-02'].includes(f.ruleId); const told = (l, ok) => (l.length ? { state: 'ng', evidence: `未処理の指摘 ${l.length}件: ${list(l.map((f) => `${f.target} ${f.title}`), 2)}` } : { state: 'ok', evidence: ok });
  const scanned = told(extra.filter(secret), Array.isArray(p.sourceFindings) ? 'ソース走査に未処理の認証情報なし' : 'ソース走査は未実施'); const others = told(extra.filter((f) => !secret(f)), '');
  // 記録がないこと・不明なことを「不一致なし」と読まない
  const gaps = [
    ...[...guard.findings, ...vendors.findings, ...trace.findings.filter((f) => ['TR-10', 'TR-13', 'TR-14', 'TR-18'].includes(f.ruleId))].filter((f) => f.status === '不明' || f.ruleId === 'TR-10').map((f) => (f.ruleId === 'GR-12' ? f.evidence : `${f.target} ${f.title}`)),
    ...(guard.controlTest?.denyPlanned ? [] : ['禁止操作の遮断試験の記録がない']),
    ...(arr(guard.areas).filter((a) => a.state === '未入力').length ? [`統制の入力がない: ${list(arr(guard.areas).filter((a) => a.state === '未入力').map((a) => a.name), 2)}`] : []),
    ...(arr(guard.areas).some((a) => a.state === '強制・未実証') ? [`動くことを確かめていない統制: ${list(arr(guard.areas).filter((a) => a.state === '強制・未実証').map((a) => a.name), 2)}`] : []),
  ];
  const early = (id) => { const g = gates.gates.find((x) => x.id === id); return arr(g?.conditions).filter((c) => c.state === 'ng' || c.state === 'unknown').map((c) => ({ ...c, source: '自動', evidence: `${id}「${c.label}」${c.state === 'ng' ? '不成立' : '未確認'}${has(c.evidence) ? `（${c.evidence}）` : ''}` })); };
  const aiState = !guard.available ? { state: 'unknown', evidence: 'AI利用の記録なし' } : major.length ? { state: 'ng', evidence: `Critical・High ${major.length}件: ${list(uniq(major.map((f) => `${f.target} ${f.title}`)), 2)}` } : gaps.length ? { state: 'unknown', evidence: `確認できない項目 ${gaps.length}件: ${list(gaps, 2)}` } : { state: 'ok', evidence: '利用範囲・協力会社とも重大な不一致なし' };
  const checklist = [
    comb('RL-1', '審査・試験・配布物が同じ版で対応している', ROLE.arch, cond['G3-3'], cond['G2-4']),
    comb('RL-2', '要求から試験結果まで追跡できる', ROLE.ba, cond['G3-7'], ...early('G1'), ...empties('RL-2')),
    comb('RL-3', '必須試験の欠落・不合格・実行エラーがない', ROLE.qa, cond['G2-1']),
    comb('RL-4', '重大な不適合が残っていない', ROLE.qa, cond['G2-2'], others, ...empties('RL-4')),
    comb('RL-5', '独立レビューと制御変更の承認がそろっている', ROLE.arch, cond['G2-3'], cond['G2-5']),
    comb('RL-6', '結合・非機能の結果を照合した', ROLE.qa, cond['G3-4'], cond['G3-2'], cond['G3-8'], cond['G3-9']),
    comb('RL-7', '依存部品・ライセンス・秘密情報に未解決がない', ROLE.sec, cond['G2-6'], scanned),
    comb('RL-8', 'AI利用範囲・協力会社・再委託先を確認した', ROLE.gov, aiState, ...early('G0'), ...empties('RL-8')),
    comb('RL-9', '残留リスクに受容者・期限がある', ROLE.pm, cond['G3-5'], ...empties('RL-9')),
    comb('RL-10', '切戻し・運用の準備が整っている', ROLE.ops, cond['G3-6']),
    comb('RL-11', '審査・QA・利用承認などの重要な役割がそろっている', ROLE.pm, ctx.skills?.staffing || { state: 'unknown', evidence: '体制の入力なし' }),
    ...(ctx.aiQuality?.applicable ? [comb('RL-12', '今のモデル・プロンプトの版で、AI固有の品質の評価に合格した', ROLE.qa, ctx.aiQuality)] : []),
  ];
  const ng = checklist.filter((c) => c.state === 'ng'); const uk = checklist.filter((c) => c.state === 'unknown');
  const recommendation = ng.length ? '出荷保留の勧告' : uk.length ? '出荷保留の勧告（確認待ち）' : '出荷可の勧告';
  // 分離の検討: 不足がある要求に関係しない変更
  const badReq = new Set(trace.rows.filter((r) => r.gaps.some((g) => g.startsWith('合格未確認') || g.startsWith('前の版') || ['必須試験なし', '試験がすべて対象外'].includes(g))).map((r) => r.reqId));
  const badChange = new Set(trace.findings.filter((f) => ['TR-05', 'TR-06', 'TR-07', 'TR-08', 'TR-09', 'TR-11', 'TR-17', 'TR-19', 'TR-20', 'TR-21'].includes(f.ruleId)).map((f) => f.target));
  // 重大な不具合、AI利用の違反、納入物の不一致が残る変更も、分けて出荷する候補にしない
  const openBad = arr(p.defects).filter((d) => d.status !== 'closed' && heavy(d)); const badRun = new Set(guard.findings.filter(heavy).map((f) => f.target)); const badItem = new Set(vendors.findings.filter((f) => heavy(f) && ['VN-05', 'VN-06', 'VN-07', 'VN-11'].includes(f.ruleId)).map((f) => f.target));
  const tainted = new Set([...openBad.map((d) => d.changeId), ...arr(p.aiRuns).filter((x) => badRun.has(x.id)).map((x) => x.changeId), ...arr(p.vendors).flatMap((v) => arr(v.deliverables)).filter((x) => badItem.has(x.id)).map((x) => x.changeId)].filter(has));
  const changes = arr(p.changes).map((c) => ({ id: c.id, title: c.title, hold: arr(c.reqIds).some((r) => badReq.has(r) || openBad.some((d) => same(d.reqId, r))) || badChange.has(c.id) || tainted.has(c.id) || badRun.has(c.id) || arr(c.aiRunIds).some((id) => badRun.has(id)) }));
  const held = changes.filter((c) => c.hold); const free = changes.filter((c) => !c.hold);
  const split = ng.length && held.length && free.length ? { hold: held.map((c) => c.id), candidates: free.map((c) => c.id), note: '分離後は新しい候補版になる。共通部品・配布単位・業務手順の共有を確認し、必要な試験をやり直す。現在の合格結果は引き継がない。' } : null;
  const d = p.release?.decision || {}; const stale = has(d.result) && has(d.version) && d.version !== (p.project?.candidateVersion || ''); const power = has(d.by) ? authority(p, d.by, 'ship') : { state: 'unknown', why: '' }; const decided = has(d.result) && has(d.by) && !stale && power.state !== 'ng'; const diverge = decided && (d.result === '出荷可') !== (recommendation === '出荷可の勧告'); const F = [];
  if (has(d.result) && has(d.by) && power.state !== 'ok') F.push(finding('リリース判定支援', 'RL-22', power.state === 'ng' ? 'High' : 'Medium', power.state === 'ng' ? '出荷を決める権限のない人が決裁している' : '決裁者に権限があるか確かめられない', 'decision', power.why, '決裁の権限を持つ人が決め直す。', ROLE.pm, 'A10', power.state === 'ng' ? {} : { status: '不明' }));
  if (diverge && d.result === '出荷可') F.push(finding('リリース判定支援', 'RL-20', 'High', '勧告と異なる出荷決定が記録されている', 'decision', `勧告「${recommendation}」、決定「${d.result}」（${d.by}）。理由: ${d.reason || '空欄'}`, '未成立の条件、影響、受容者、期限を顧客への報告に含める。', ROLE.pm, '2.22'));
  if (decided && !has(d.reason)) F.push(finding('リリース判定支援', 'RL-21', 'Medium', '決定の理由が記録されていない', 'decision', `決定「${d.result}」（${d.by}）`, '理由・決定時刻・再判定条件を記録する。', ROLE.pm, '2.22'));
  return { available: audit.available || trace.available, recommendation, checklist, ng: ng.length, unknown: uk.length, split, decision: d, decided, stale, diverge, next: [...ng, ...uk].map((c) => ({ id: c.id, need: c.label, owner: c.owner, evidence: c.evidence })), findings: F };
}

// ---- PMO横断分析 ----
export function analyzePmo(p, ctx) {
  const { audit, guard, metrics, risks, vendors, skills, release, spec } = ctx; const asOf = p.project?.asOf || ''; const D = [];
  const add = (id, title, decider, facts, options, recommend, ifUndecided, days, section) => D.push({ id, title, decider, facts, options, recommend, ifUndecided, due: asOf ? addDays(asOf, days) : '', section });
  const stopAi = metrics.expansion?.decision === '停止';
  if (release.available && release.recommendation === '出荷可の勧告' && !release.decided) add('PM-11', `この版（${p.project?.candidateVersion || '版は未入力'}）を出荷するか`, ROLE.sponsor, [`${release.recommendation}。必須試験の充足 ${audit.summary.valid}/${audit.summary.needed}件`, arr(p.release?.residualRisks).length ? `受容する残留リスク ${arr(p.release.residualRisks).length}件` : '残留リスク なし（申告）'], ['出荷可', '保留', '対象分離'], '出荷可', '決裁の記録がないまま出荷されるか、出荷が止まる', 0, '2.22');
  if (metrics.expansion?.decision === '拡大') add('PM-12', 'AI利用の範囲を広げるか', ROLE.sponsor, ['拡大の条件はそろっている'], ['次の範囲へ広げる', '現在の範囲で続ける'], '次の範囲へ広げる', '条件がそろった根拠が古くなり、確かめ直しが要る', 7, '3.6');
  const has1 = (r, id) => r.findings.some((f) => f.ruleId === id); const ev = (r, id) => r.findings.find((f) => f.ruleId === id)?.evidence;
  if (has1(guard, 'GR-10') || guard.findings.some((f) => ['GR-05', 'GR-06', 'GR-07'].includes(f.ruleId) && f.severity === 'Critical')) add('PM-1', '承認範囲外のAI操作・送信を止め、影響を調べるか', ROLE.gov, guard.findings.filter((f) => f.severity === 'Critical').slice(0, 3).map((f) => f.evidence), ['該当する経路・資格情報を停止して調査', 'AI利用を全面停止'], '該当する経路・資格情報を停止して調査', '影響範囲が確定しないまま利用が続く', 0, '4.6');
  if (audit.available && audit.verdict !== '受入可の勧告') add('PM-2', '提出された試験結果の受入を保留し、横展開の照合をするか', ROLE.arch, [`報告の合格率 ${audit.summary.reportedRate ?? '不明'}%、必須試験の充足率 ${audit.summary.sufficiency ?? '不明'}%`, ...audit.reasons], ['当該版を保留し、同じ設定を使った成果物も照合', '不足分だけ追加実行'], '当該版を保留し、同じ設定を使った成果物も照合', '必須条件を確認できない版が取り込まれる', 1, '2.22');
  if (vendors.vendors.some((v) => v.verdict === '受入保留')) add('PM-3', '照合が済むまで協力会社の納入を保留するか', ROLE.pm, vendors.findings.filter((f) => ['Critical', 'High'].includes(f.severity)).slice(0, 3).map((f) => f.evidence), ['不一致のある納入単位だけ保留', '全納入を保留'], '不一致のある納入単位だけ保留', '契約外の利用や版違いを含む成果が受け入れられる', 2, '2.5');
  if (has1(risks, 'RP-01') || has1(risks, 'RP-02') || has1(metrics, 'ME-02')) add('PM-4', '新規実装の投入を審査能力の範囲に抑えるか', ROLE.pm, [ev(risks, 'RP-01'), ev(risks, 'RP-02'), ev(metrics, 'ME-02')].filter(Boolean), [has(risks.capacity?.limit) ? `新規投入を週${risks.capacity.limit}件までに制限` : '新規着手を一時停止', '審査できる人を追加', '現状のまま継続'], has(risks.capacity?.limit) ? `新規投入を週${risks.capacity.limit}件までに制限` : '新規着手を一時停止', risks.capacity && risks.capacity.growth > 0 ? `滞留が週${risks.capacity.growth}件ずつ増える` : '滞留が増え、差分が古くなる', 3, '2.3');
  if (has1(risks, 'RP-06') || risks.findings.some((f) => f.ruleId === 'RP-12' && f.severity === 'High')) add('PM-5', '納期・範囲・体制のどれを変えるか', ROLE.pm, [ev(risks, 'RP-06'), ev(risks, 'RP-12')].filter(Boolean), ['範囲を縮小して納期を守る', '審査枠を追加', '延期を顧客と協議'], '範囲を縮小して納期を守る', '納期の直前に超過が確定する', 5, '2.23');
  if (has1(risks, 'RP-05') || has1(risks, 'RP-14') || has1(metrics, 'ME-03')) add('PM-6', '予算超過を範囲・予備・増額のどれで補うか', ROLE.sponsor, [ev(risks, 'RP-05'), ev(risks, 'RP-14'), ev(metrics, 'ME-03')].filter(Boolean), ['必須でない作業を延期', '予備を充当', '増額を上申'], '必須でない作業を延期', '次の発注時に選択肢が減る。必須の検証は削減の対象にしない', 5, '2.10');
  if (has1(metrics, 'ME-05') && !stopAi) add('PM-7', 'AI利用の範囲を据え置くか', ROLE.sponsor, [ev(metrics, 'ME-05')], ['範囲を据え置き、確認工数の削減を試す', '拡大', '従来方式へ戻す'], '範囲を据え置き、確認工数の削減を試す', '費用増のまま対象が広がる', 7, '3.6');
  if (has1(metrics, 'ME-11') && stopAi) add('PM-10', 'AI利用を止めて影響を調べるか', ROLE.sponsor, [...metrics.expansion.reasons, ev(metrics, 'ME-05')].filter(Boolean), ['対象の利用を停止', '範囲を絞って継続'], '対象の利用を停止', '重大な違反の条件を残したまま利用が続く', 0, '3.6');
  if (skills.findings.some((f) => f.severity === 'High')) add('PM-8', '不足する審査者を確保するか、対象を縮小するか', ROLE.pm, skills.findings.filter((f) => f.severity === 'High').slice(0, 3).map((f) => f.evidence), ['別チーム・外部の有資格者を確保', '対象範囲を縮小'], '別チーム・外部の有資格者を確保', '独立した審査なしで重大な変更が進む', 5, '5.21');
  if (spec.openMajor) add('PM-9', '要求の未決事項に回答するか', ROLE.po, [`Critical・Highの指摘候補 ${spec.openMajor}件`], ['質問票に回答し、該当部分だけ実装を待つ', '回答を待たず仮定で進める'], '質問票に回答し、該当部分だけ実装を待つ', '誤った解釈のまま実装と試験が進む', 5, '1.7');
  const s = risks.schedule; const issues = arr(p.issues); const overdue = issues.filter((i) => i.status !== 'closed' && past(i.due, asOf)); const noOwner = issues.filter((i) => i.status !== 'closed' && !has(i.owner)); const noDue = issues.filter((i) => i.status !== 'closed' && past(i.due, asOf) === null);
  const F = [];
  if (overdue.length) F.push(finding('PMOエージェント', 'PM-20', 'Medium', '期限を過ぎた課題がある', overdue[0].id, list(overdue.map((i) => `${i.id}（${i.due}）`)), '決める仕事か調べる仕事かを分け、期限と担当を決め直す。', ROLE.pmo, '2.17'));
  if (noOwner.length) F.push(finding('PMOエージェント', 'PM-21', 'Medium', '担当者のいない課題がある', noOwner[0].id, list(noOwner.map((i) => i.id)), '担当者を1人決める。', ROLE.pmo, '2.17'));
  const facts = [
    { area: '進捗', fact: s ? `計画${s.planned}件、実装済み${s.implemented ?? '不明'}件、受入済み${s.accepted}件${s.forecastEnd ? `、完了見込み ${s.forecastEnd}` : ''}` : '入力なし', level: risks.levels.納期 },
    { area: '品質', fact: audit.available ? `必須試験の充足 ${audit.summary.valid}/${audit.summary.needed}件、${release.recommendation}` : '入力なし', level: risks.levels.品質 },
    { area: '原価', fact: risks.budget ? `完了見込み${risks.budget.eac === null ? '不明' : `${risks.budget.eac}${risks.budget.unit}`}／予算${risks.budget.limit}${risks.budget.unit}` : '入力なし', level: risks.budget ? risks.levels.費用 : '不明' },
    { area: '検証能力', fact: risks.capacity ? `処理可能 週${risks.capacity.capacity}件、投入 週${risks.capacity.inflow ?? '不明'}件` : '入力なし', level: risks.levels.検証能力 },
    { area: '課題', fact: issues.length ? `未完了${issues.filter((i) => i.status !== 'closed').length}件、期限超過${overdue.length}件、担当なし${noOwner.length}件${noDue.length ? `、期限を確かめられない${noDue.length}件` : ''}` : '入力なし', level: !issues.length ? '不明' : overdue.length || noOwner.length ? '中' : '低' },
  ];
  // 期限の早い順。同じ期限なら登録の順
  return { available: true, decisions: [...D].sort((x, y) => cmp(x.due, y.due)), facts, findings: F };
}

// ---- 全体 ----
export function analyze(raw, cat, extraCases = [], memo = null) {
  const p = tidy(raw, memo); kept.set(p, memo || new Map()); const calc = (name, args, run) => again(memo, name, p, [cat, ...args], (q, c, ...l) => run(q, ...l));
  const audit = calc('audit', [], (q) => auditTests(q)); const spec = calc('spec', [], (q) => reviewRequirements(q, cat)); const trace = calc('trace', [audit], (q, a) => checkTrace(q, a)); const guard = calc('guard', [], (q) => checkGuardrails(q, cat));
  const gates = calc('gates', [audit, trace, spec, guard], (q, a, t, s, g) => evaluateGates(q, cat, { audit: a, trace: t, spec: s, guard: g })); const diagnosis = calc('diagnosis', [], (q) => diagnose(q, cat)); const harness = calc('harness', [], (q) => diagnoseHarness(q, cat));
  const thresholds = calc('thresholds', [], (q) => thresholdsOf(q, cat)); const registers = calc('registers', [], checkRegisters); const aiQuality = calc('aiQuality', [], checkAiQuality);
  const metrics = calc('metrics', [audit, guard, thresholds], (q, a, g, t) => computeMetrics(q, a, cat, g, t.values)); const risks = calc('risks', [metrics, audit, thresholds], (q, m, a, t) => predictRisks(q, m, a, t.values)); const vendors = calc('vendors', [], checkVendors); const skills = calc('skills', [], (q) => assessSkills(q, cat));
  const release = calc('release', [audit, trace, gates, guard, vendors, skills, registers, aiQuality], (q, a, t, g, u, v, s, r, i) => releaseDecision(q, { audit: a, trace: t, gates: g, guard: u, vendors: v, skills: s, registers: r, aiQuality: i })); const pmo = calc('pmo', [audit, guard, metrics, risks, vendors, skills, release, spec], (q, a, g, m, k, v, s, r, c) => analyzePmo(q, { audit: a, guard: g, metrics: m, risks: k, vendors: v, skills: s, release: r, spec: c }));
  const lists = [...[audit, spec, trace, guard, gates, diagnosis, harness, metrics, risks, vendors, skills, release, pmo, thresholds, aiQuality].map((r) => r.findings), spec.designs.findings];
  const all = calc('所見の並び', lists, (q) => { const source = arr(q.sourceFindings); const imported = arr(q.aiFindings).map((f) => ({ ...f, status: '候補（AI）' })); return sortFindings(lists.flat().concat(source, imported)); });
  const { withKey, active, counts } = calc('処理状況', [all], (q) => withStatus(q, all));
  const knowledge = calc('ナレッジ', [active, extraCases], () => matchKnowledge(active, [...cat.knowledge, ...extraCases]));
  return { audit, spec, trace, guard, gates, diagnosis, harness, metrics, risks, vendors, skills, release, pmo, thresholds, registers, aiQuality, knowledge, findings: withKey, active, counts };
}
// 所見に、担当・期限・却下などの処理状況を付ける。処理状況の記録がない所見は、内容が同じ間は前の行を使う
function withStatus(p, all) {
  const st = p.findingStatus || {}; const plainRows = keep(p, '記録のない所見', null, () => new WeakMap());
  const make = (f) => { const old = plainRows.get(f); const k = old ? old.key : findingKey(f); const basis = statusBasis(p, f); if (old && !st[k] && old.basis === basis) return old; const s = st[k] || {}; const row = { ...f, key: k, progress: s.status || '未対応', assignee: s.assignee || '', due: s.due || '', note: s.note || '', by: s.by || '', settled: settled(p, f), basis }; if (!st[k]) plainRows.set(f, row); return row; };
  // 版と文を見る所見は、対象の要求か設計の行が同じ間、それ以外は処理状況と設計が同じ間、前の行を使う
  const calm = perRow(p, 'status', [p.findingStatus, p.designs], make); const based = perRow(p, 'statusByBasis', [p.findingStatus, p.designs], () => ({ x: null, row: null })); const reqs = byId(p, 'requirements'); const designs = byId(p, 'designs'); const live = kept.has(p);
  const withKey = all.map((f) => { if (!live || !isRow(f)) return make(f); if (!seesBasis(f)) return calm(f); const x = (f.feature === '設計レビュー' ? designs : reqs).get(f.target)?.[0]; if (!x) return make(f); const b = based(f); if (b.x !== x) { b.row = make(f); b.x = x; } return b.row; });
  // AIの所見は人が採用するまで数えない。それ以外は、理由と判断者のある却下・解消だけを外す
  const active = withKey.filter((f) => (f.status === '候補（AI）' ? f.progress === '採用' : !f.settled));
  return { withKey, active, counts: countSeverity(active) };
}

export function portfolio(projects, cat) {
  const rows = projects.map((p) => { const r = analyze(p, cat); const b = r.risks.budget; return { id: p.project.id, name: p.project.name, client: p.project.client || '', phase: p.project.phase || '', recommendation: r.release.available ? r.release.recommendation : '入力待ち', fit: r.diagnosis.fit, sufficiency: r.audit.summary.sufficiency, counts: r.counts, levels: r.risks.levels, delayDays: r.risks.schedule?.delayDays ?? null, planOver: r.risks.planOver ?? null, outlook: r.risks.outlook, budgetOver: b ? b.over : null, budgetLimit: b ? b.limit : null, eac: b ? b.eac : null, unit: b?.unit || '', costDiff: r.metrics.roi ? r.metrics.roi.costDiff : null, topRisk: r.active[0] ? `${r.active[0].title}（${r.active[0].target}）` : '' }; })
    .sort((a, b) => b.counts.Critical - a.counts.Critical || b.counts.High - a.counts.High || cmp(a.id, b.id));
  const t = (f) => rows.filter(f).length;
  return { rows, total: rows.length, hold: t((r) => r.recommendation.startsWith('出荷保留')), critical: sum(rows.map((r) => r.counts.Critical)), late: t((r) => r.delayDays > 0 || r.planOver > 0 || r.outlook === 'risk'), overBudget: t((r) => r.budgetOver > 0), costDiff: sum(rows.map((r) => r.costDiff)), costKnown: t((r) => r.costDiff !== null) };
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
