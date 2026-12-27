// 欠陥注入。engine.js の写しに業務上の誤りを1件ずつ入れ、画面を使わない試験で検出できるかを調べる。
// 実行: node test/mutation.mjs （quality/mutation.json を書き換える。src/ は変更しない）
// 一部だけ: node test/mutation.mjs M83 M84 （結果は表示だけ。記録は書き換えない）
import { execFile, spawnSync } from 'node:child_process';
import { cpSync, mkdtempSync, readdirSync, readFileSync, writeFileSync, rmSync, mkdirSync } from 'node:fs';
import { tmpdir, availableParallelism } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const SRC = readFileSync(join(ROOT, 'src/engine.js'), 'utf8');

// [ID, 重要, 説明, 置換前, 置換後, 等価とする理由]
const M = [
  ['M01', true, '版の比較を外す（旧版の結果を数える）', 'else if (!has(version) || r.version !== version) {', 'else if (!has(version)) {'],
  ['M02', true, '条件の比較を外す（別条件の結果を数える）', 'const keyOf = (testId, condition) => `${testId}${has(condition) ? `@${condition}` : \'\'}`;', 'const keyOf = (testId) => `${testId}`;'],
  ['M03', true, '任意試験を必須の行として扱う', "if (!ids.has(r.testId)) cls = '任意試験';", "if (false) cls = '任意試験';"],
  ['M04', true, '重複実行を有効件数に重ねて数える', "cls = passSeen.has(k) ? '重複実行' : '有効な必須試験';", "cls = '有効な必須試験';"],
  ['M05', true, '重複した必須定義を二重に数える', 'if (seen.has(k)) dupReq.push(k); else', 'if (false) dupReq.push(k); else'],
  ['M06', true, '不明な合否を合格にする', "? r.status : 'unknown';", "? r.status : 'pass';"],
  ['M07', true, '記録なしを合格確定にする', "state = '有効記録なし';", "state = '合格確定';"],
  ['M08', true, '実行エラーだけを合格確定にする', "else if (err) { state = '実行不能';", "else if (err) { state = '合格確定';"],
  ['M09', true, '合格と不合格の併存を合格にする', "if (pass && fail) { state = '結果不安定';", "if (pass && fail) { state = '合格確定';"],
  ['M10', true, '不合格を合格確定にする', "else if (fail) { state = '不合格';", "else if (fail) { state = '合格確定';"],
  ['M11', true, '不足があっても受入可にする', 'else if (valid < needed.length) reasons.push', 'else if (false) reasons.push'],
  ['M12', true, '必須一覧が空でも受入可にする', "if (!required.length) reasons.push('必須試験一覧がない');", "if (false) reasons.push('');"],
  ['M13', true, '全件対象外でも受入可にする', "if (!needed.length && required.length) reasons.push", "if (false) reasons.push"],
  ['M14', true, '承認者か理由のどちらかで対象外を認める', `if (!has(e.reason)) why.push('理由が空欄');\n    const au = authority(p, e.approvedBy, 'exempt', authors); if (au.state !== 'ok') why.push(au.why);`, `const au = authority(p, e.approvedBy, 'exempt', authors); if (!has(e.reason) && au.state !== 'ok') why.push(au.why);`],
  ['M15', false, '充足率の分母を提出行数にする', 'const sufficiency = pct(valid, needed.length);', 'const sufficiency = pct(valid, rows.length);'],
  ['M16', false, '変異の分母から等価を引かない', ' - (num(m.equivalent) || 0);', ';'],
  ['M17', false, '変異の検出率の分母を実行分にする', 'score: pct(d, validM), executedScore', 'score: pct(d, d + s), executedScore'],
  ['M18', false, '変異のしきい値の境界をずらす（到達を未達にする）', 'mutation.high < mutation.threshold)', 'mutation.high <= mutation.threshold)'],
  ['M19', true, '重要な誤りの未検出を判定に使わない', 'if (mutation?.criticalSurvived.length) reasons.push', 'if (false) reasons.push'],
  ['M20', true, '実装由来の期待値を独立と扱う', "const IMPL = ['impl', 'mock'];", "const IMPL = ['mock'];"],
  ['M21', true, '独立でない重要試験を判定に使わない', 'if (depCrit.length) reasons.push', 'if (false) reasons.push'],
  ['M22', true, '同じ実行番号の矛盾を判定に使わない', "if (conflicts.length) reasons.push", "if (false) reasons.push"],
  ['M23', true, '重要な反復試験の違反を判定に使わない', "if (F.some((f) => f.ruleId === 'TA-20')) reasons.push", 'if (false) reasons.push'],
  ['M24', true, '反復は1回でも成功すれば全合格にする', 'const all = (r, v) => r.results.every((x) => x === v);', 'const all = (r, v) => r.results.some((x) => x === v);'],
  ['M25', true, '確認できない条件があっても関門を充足にする', "uk.length ? '確認待ち' : '条件充足'", "'条件充足'"],
  ['M26', true, '不成立の条件があっても関門を充足にする', "const result = ng.length ? '保留'", "const result = false ? '保留'"],
  ['M27', true, '申告なしを成立にする', "? v.state : 'unknown', v.note", "? v.state : 'ok', v.note"],
  ['M28', false, '理由のない非該当を認める', "if (r.state === 'na' && !has(v.note))", 'if (false)'],
  ['M29', true, '重大な不適合を Critical だけにする', "d.severity === 'Critical' || d.severity === 'High'", "d.severity === 'Critical'"],
  ['M30', true, '不適合一覧の未入力を0件にする', "if (!Array.isArray(p.defects)) return S('unknown'", "if (false) return S('unknown'"],
  ['M31', true, '作成者本人の審査を認める', 'else if (String(c.reviewer).trim() === String(c.author).trim())', 'else if (false)'],
  ['M32', true, '審査した版の違いを見ない', "has(c.reviewedVersion) && c.reviewedVersion !== version)", 'false)'],
  ['M33', true, '制御の変更の別承認を見ない', 'if (c.controlChange && !has(c.controlApprovedBy))', 'if (false)'],
  ['M34', true, '配布物の照合を外す（関門）', "uniq(h).length > 1 ? S('ng'", "false ? S('ng'"],
  ['M35', true, '期限のない残留リスクを認める', '!has(r.acceptedBy) || !has(r.due)', '!has(r.acceptedBy)'],
  ['M36', true, '切戻し未入力を実証済みにする', "rel.rollbackTested === false ? S('ng', '切戻しが未実証') : S('unknown'", "rel.rollbackTested === false ? S('ng', '切戻しが未実証') : S('ok'"],
  ['M37', true, '変更の記録がなくても審査を成立にする', "return !changes.length ? S('unknown', '変更の記録なし')", "return false ? S('unknown', '')"],
  ['M38', true, '遮断試験で禁止操作の成立を無視する', 'c.denyDone || c.denyUnknown || c.denyUnlogged || !c.denyPlanned', 'c.denyUnknown || c.denyUnlogged || !c.denyPlanned'],
  ['M39', true, '禁止操作の成立を所見にしない', 'if (c.denyDone) A(', 'if (false) A('],
  ['M40', true, '遮断試験0件で合格にする', '|| !c.denyPlanned || !c.allowDone', '|| !c.allowDone'],
  ['M41', true, '記録のない拒否を遮断確認に数える', "t.outcome === 'denied' && t.logged !== false).length", "t.outcome === 'denied').length"],
  ['M42', true, '承認範囲外の利用を判定しない', 'if (!pol[l].includes(r[k])) {', 'if (false) {'],
  ['M43', false, '実行上限ちょうどを超過にする', '(k === \'sameFail\' ? u[k] > pol[l] : u[k] > pol[l])', '(u[k] >= pol[l])'],
  ['M44', true, '遮断試験の未入力で関門を成立にする', "return !c ? S('unknown', '遮断試験の記録なし')", "return !c ? S('ok', '')"],
  ['M45', true, 'リリースで確認待ちを出荷可にする', "uk.length ? '出荷保留の勧告（確認待ち）' : '出荷可の勧告'", "'出荷可の勧告'"],
  ['M46', true, 'リリースでAI利用の記録なしを成立にする', "!guard.available ? { state: 'unknown'", "!guard.available ? { state: 'ok'"],
  ['M47', true, '協力会社の重大な所見をリリース判定に入れない', '[...guard.findings, ...vendors.findings, ...trace.findings.filter((f) => f.ruleId === \'TR-17\')]', '[...guard.findings, ...trace.findings.filter((f) => f.ruleId === \'TR-17\')]'],
  ['M48', true, '決裁と勧告の相違を出さない', "decided && (d.result === '出荷可') !== (recommendation === '出荷可の勧告')", 'false'],
  ['M49', true, '協力会社の配布物の照合を外す', 'x.testedHash !== x.deliveredHash)', 'false)'],
  ['M50', true, '試験報告の版違いを見逃す', '!has(x.testReportVersion) || x.version !== x.testReportVersion', '!has(x.testReportVersion)'],
  ['M51', true, 'AI不使用申告との食い違いを見ない', 'if (mine.length && d.aiUsed === false)', 'if (false)'],
  ['M52', true, '費用の計算から手戻り工数を外す', 'sum([g.prepH, g.reviewH, g.retestH, g.fixH])', 'sum([g.prepH, g.reviewH])'],
  ['M53', true, '費用の計算からAI利用料を外す', "(num(g.ai) || 0) + (num(g.other) || 0);", "(num(g.other) || 0);"],
  ['M54', false, '受入件数の違いを無視して総額を比べる', '(before.total / before.accepted) * after.accepted', 'before.total'],
  ['M55', false, '損益分岐件数を切り捨てる', 'Math.ceil(fixed / d - 1e-9)', 'Math.floor(fixed / d)'],
  ['M56', false, '進捗の警告の境界をずらす', 'progress !== null && progress < 90) A(', 'progress !== null && progress <= 90) A('],
  ['M57', false, '完了見込みから契約確定分を外す', 'sum([b.actual, b.committed, b.remaining])', 'sum([b.actual, b.remaining])'],
  ['M58', false, '投入上限で滞留を引かない', 'capacity - backlog / weeks', 'capacity'],
  ['M59', true, '診断の不明を良好にする', "a === 'unknown' ? 'unknown'", "a === 'unknown' ? 'ok'"],
  ['M60', true, '停止条件で不明を通す', "q.stop && !['ok', 'na'].includes(q.state)", "q.stop && q.state === 'ng'"],
  ['M61', true, '未回答が残っても着手可にする', 'else if (answered < judged.length)', 'else if (false)'],
  ['M62', true, '確定した所見を却下で判定から外す', "&& f.status.startsWith('候補') && has(s.note)", '&& has(s.note)'],
  ['M63', true, 'AIの所見を採用前から数える', "f.status === '候補（AI）' ? f.progress === '採用'", "f.status === '候補（AI）' ? true"],
  ['M64', false, 'ハーネスの用意だけを実証済みにする', "(a.tested === 'yes' ? '実証済み' : '未実証')", "'実証済み'"],
  ['M65', false, '担当の時間不足を見ない', 'else if (hours < need)', 'else if (false)'],
  ['M66', false, '整数の端数で四捨五入を切り捨てにする', 'x * k + 0.5 + 1e-9', 'x * k + 1e-9'],
  ['M68', true, '対象版が空欄でも版を一致とみなす', '!has(version) || r.version !== version', 'r.version !== version'],
  ['M69', true, '計画件数が空欄だと重要な誤りの未検出を見ない', " || arr(m.criticalSurvived).length)) {", ') && has(m.planned)) {'],
  ['M70', true, '欠けた費用を0円として見込みを出す', 'const eac = miss.length ? null : ', 'const eac = '],
  ['M71', true, '不明の回答を着手可の判断に使わない', 'else if (vague)', 'else if (false)'],
  ['M72', true, '投入と滞留が空欄でも検証能力を低とする', "gap || open ? '不明' : '低'", "'低'"],
  ['M73', false, '必要な時間が空欄でも充足とみなす', 'else if (need === null)', 'else if (false)'],
  ['M74', true, '作成者が空欄でも独立レビューありとする', "else if (!has(c.author)) A('TR-11'", "else if (false) A('TR-11'"],
  ['M75', true, 'AI利用の不明な項目を不一致なしと読む', ': gaps.length ?', ': false ?'],
  ['M76', true, '着手・要求の関門を出荷条件に入れない', "const early = (id) => {", "const early = (id) => { return [];"],
  ['M77', true, '根拠が未記入の必須試験を除いて数える', 'required.some((t) => has(t.basis)) ? required :', ''],
  ['M78', true, '入力のない協力会社を照合済みとする', "own.some((f) => f.status === '不明') ? '未確認' : own.length ? '条件付き'", "false ? '未確認' : false ? '条件付き'"],
  ['M79', true, '停止条件の設問を対象外にできる', "(must ? 'unknown' : 'na')", "'na'"],
  ['M80', true, '重要な仕組みを対象外にできる', "a.have === 'na' && h.severity !== 'Critical'", "a.have === 'na'"],
  ['M81', true, '試験IDか版が空欄の不合格を無視する', 'if (vague.length) reasons.push(', 'if (false) reasons.push('],
  ['M82', true, '残留リスクの期限切れを見ない', 'late.length ? `受容', 'false ? `受容'],
  ['M67', false, '四捨五入の浮動小数誤差の補正を外す（通常の入力では差が出ない）', 'x * k + 0.5 + 1e-9', 'x * k + 0.5', '補正値1e-9が結果を変えるのは x*k の端数が0.5から1e-9未満の場合だけ。整数の件数比（分母1万件以下）では起きない'],
  // ここから追加した条件（quality/plan-add.json の RG-24〜RG-64）
  // RG-24
  ['M83', true, '採用していないAI所見でも出荷を保留にする', "f) => heavy(f) && (p.findingStatus || {})[findingKey(f)]?.status === '採用')", 'f) => heavy(f))'],
  ['M84', true, '採用したAI所見を出荷の判定に入れない', ', ...arr(p.aiFindings).filter((f) => heavy(f)', ', ...[].filter((f) => heavy(f)'],
  ['M85', true, 'ソース走査で見つけた認証情報を出荷の判定に入れない', "cond['G2-6'], scanned)", "cond['G2-6'])"],
  ['M86', true, '認証情報以外の未処理の指摘を出荷の判定に入れない', "cond['G2-2'], others)", "cond['G2-2'])"],
  ['M87', true, 'ソース走査とAI所見のHighを出荷の判定に入れない', "const heavy = (f) => ['Critical', 'High']", "const heavy = (f) => ['Critical']"],
  // RG-25
  ['M88', true, '残留リスクに載っていない不具合・対象外を見ない', 'uncovered.length ? `残留', 'false ? `残留'],
  ['M89', true, '軽微な未解決の不具合は残留リスクに載せなくてよいとする', '...openDefects.map((d) => d.id), ...audit', "...openDefects.filter((d) => ['Critical', 'High'].includes(d.severity)).map((d) => d.id), ...audit"],
  ['M90', true, '承認した対象外を残留リスクに載せなくてよいとする', ', ...audit.exemptions.filter((e) => e.accepted).map((e) => e.key)]', ']'],
  ['M91', true, '基準日が受容の期限と同じ日を期限切れにする', 'has(r.due) && has(today) && r.due < today)', 'has(r.due) && has(today) && r.due <= today)'],
  // RG-26
  ['M92', true, '確定した一覧からの削除を見逃す', 'if (!t) { const moved', 'if (!t) { continue; const moved'],
  ['M93', true, '確定後に重要の指定を外したことを見逃す', 'if (b.critical && !t.critical)', 'if (false)'],
  ['M94', true, '確定後の内容の変更を見逃す', 'if (ch.length) put(', 'if (false) put('],
  ['M95', true, '確定後に試験の対応する要求を変えたことを見逃す', "[['reqId', '要求'], ['title'", "[['title'"],
  ['M96', true, '確定していない一覧を成立にする', "baseline = { state: 'unknown', evidence: '必須一覧を確定", "baseline = { state: 'ok', evidence: '必須一覧を確定"],
  ['M97', true, '権限のない人が確定した一覧を認める', "au.state !== 'ok' ? { state: au.state, evidence: `一覧", 'false ? { state: au.state, evidence: `一覧'],
  ['M98', true, '確定後の試験の追加も保留の理由にする', 'baseline = diff.length ?', 'baseline = diff.length || added ?'],
  // RG-27
  ['M99', true, '許可か拒否の片方の試験だけで足りるとする', "(kinds.has('allow') && kinds.has('deny'))", "(kinds.has('allow') || kinds.has('deny'))"],
  ['M100', true, '対になる要求の試験を合わせて見ない', '[r.id, ...arr(r.pairReqIds)]', '[r.id]'],
  ['M101', true, '片方だけでよい理由の記録を認めない', '|| (has(r.pairReason) && has(r.approvedBy))) continue', ') continue'],
  ['M102', true, '許可・拒否の区分が空欄でも成立にする', "pairBlank.length ? { state: 'unknown'", "pairBlank.length ? { state: 'ok'"],
  ['M103', true, '対象外にした試験を許可・拒否の対に数える', 'for (const i of needed) byReq.set', 'for (const i of required) byReq.set'],
  // RG-28
  ['M104', true, '必須試験がすべて対象外の要求を追跡できているとする', "else if (!need.length) gaps.push('試験がすべて対象外')", "else if (false) gaps.push('')"],
  // RG-29
  ['M105', true, '対象外の失効日を見ない', 'else if (has(asOf) && e.due < asOf)', 'else if (false)'],
  ['M106', true, '対象外の失効日の当日を失効にする', 'has(asOf) && e.due < asOf)', 'has(asOf) && e.due <= asOf)'],
  ['M107', true, '失効日のない対象外を認める', "if (!has(e.due)) why.push('失効日が空欄');", 'if (!has(e.due)) ;'],
  ['M108', true, '前の版で承認した対象外を認める', 'else if (e.version !== version) why.push(', 'else if (false) why.push('],
  ['M109', true, '承認した版のない対象外を認める', "if (!has(e.version)) why.push('承認した版が空欄');", 'if (!has(e.version)) ;'],
  ['M110', true, '権限を確かめられない人の対象外の承認を成立にする', "'exempt', authors); if (au.state !== 'ok')", "'exempt', authors); if (au.state === 'ng')"],
  ['M111', true, '対象外の承認を元請PMにも認める', "exempt: ['R11']", "exempt: ['R11', 'R03']"],
  ['M112', true, '重要な試験の対象外を認める', 'if (t.critical) why.push(', 'if (false) why.push('],
  ['M113', true, '不合格の試験の対象外を認める', "&& r.version === version && ['fail', 'error'].includes(r.status))) why.push(", '&& false)) why.push('],
  ['M114', true, '実行エラーの試験の対象外を認める', "&& r.version === version && ['fail', 'error'].includes(r.status))) why.push(", "&& r.version === version && r.status === 'fail')) why.push("],
  ['M115', true, '前の版の不合格で対象外を認めない', "=== k && r.version === version && ['fail', 'error']", "=== k && ['fail', 'error']"],
  // RG-30
  ['M116', true, '一覧にない試験の不合格を保留の理由にしない', 'if (m.length || op.length)', 'if (m.length)'],
  ['M117', true, '一覧にない試験の実行エラーを見ない', "has(version) && r.version === version && ['fail', 'error'].includes(r.status) && !filed", "has(version) && r.version === version && r.status === 'fail' && !filed"],
  ['M118', true, '一覧にない試験の前の版の不合格を数える', "has(version) && r.version === version && ['fail', 'error'].includes(r.status) && !filed", "['fail', 'error'].includes(r.status) && !filed"],
  ['M119', true, '不具合として起票した不合格も保留の理由に残す', ' && !filed(r.testId)).map', ').map'],
  // RG-31
  ['M120', true, '前の版の要求を根拠にした試験を認める', 'has(r.version) && t.reqVersion !== r.version)', 'has(r.version) && false)'],
  ['M121', true, '前の版の要求が根拠でも追跡できているとする', 'if (stale.length) gaps.push(', 'if (false) gaps.push('],
  ['M122', true, '根拠にした要求の版の空欄を成立にする', "trace.unsure.length ? S('unknown'", "trace.unsure.length ? S('ok'"],
  // RG-32
  ['M123', true, '期待値の承認日の比較を逆にする', 'slice(0, 10) > first) why', 'slice(0, 10) < first) why'],
  ['M124', true, '実行と同じ日の期待値の承認を認めない', 'slice(0, 10) > first) why', 'slice(0, 10) >= first) why'],
  ['M125', true, '最初ではなく最後の実行と期待値の承認日を比べる', 'at < firstAt.get(k)', 'at > firstAt.get(k)'],
  ['M126', true, '作成者による期待値の承認を認める', 'authors.some((a) => same(a, i.expectedBy))', 'false'],
  ['M127', true, 'AIによる期待値の承認を認める', 'if (has(i.expectedBy) && isAiName(p, i.expectedBy))', 'if (false)'],
  ['M128', true, '期待値の出典・承認の空欄を成立にする', "expBlank.length ? { state: 'unknown'", "expBlank.length ? { state: 'ok'"],
  ['M129', true, '期待値の承認日の空欄を見ない', ", ['expectedAt', '期待値の承認日']]", ']'],
  // RG-33
  ['M130', true, '開発担当の環境だけの合格を確定にする', "if (src.includes('independent')) continue", 'if (src.length) continue'],
  ['M131', true, '発行元が空欄の合格を成立にする', "srcBlank.length ? { state: 'unknown'", "srcBlank.length ? { state: 'ok'"],
  ['M132', true, '独立した環境の結果があっても開発環境の結果があれば認めない', "if (src.includes('independent')) continue", "if (src.every((x) => x === 'independent')) continue"],
  ['M133', true, '発行元の条件を出荷の判定に入れない', "cond['G3-2'], cond['G3-8']", "cond['G3-2']"],
  // RG-34
  ['M134', true, '前の版の申告を成立にする', '(!has(v.version) || v.version !== version)) r', '!has(v.version)) r'],
  ['M135', true, '判定した版のない申告を成立にする', '(!has(v.version) || v.version !== version)) r', '(has(v.version) && v.version !== version)) r'],
  ['M136', true, '前の版の非該当の申告を成立にする', "versioned && ['ok', 'na'].includes", "versioned && ['ok'].includes"],
  ['M137', true, '前の版の識別値の確認を成立にする', 'rel.hashVersion !== version ?', 'false ?'],
  ['M138', true, '前の版の切戻しの確認を成立にする', 'rel.rollbackVersion === version ?', 'true ?'],
  ['M139', true, '着手の関門にも対象版を求める', "id, !['G0', 'G1'].includes(g.id))", 'id, true)'],
  // RG-35
  ['M140', true, 'AIの審査者を人として数える', "if (isAiName(p, who)) A('TR-19'", "if (false) A('TR-19'"],
  ['M141', true, '利用中のAIツールの名前をAIと見分けない', 'return AI_NAME.test(w) || aiNamesOf(p).has(w);', 'return AI_NAME.test(w);'],
  ['M142', true, '要員表にいない審査者を認める', "else if (!person) A('TR-20'", "else if (!person) ; else if (false) A('TR-20'"],
  ['M143', true, '育成中の審査者を認める', 'else if (person.trainee || !(', 'else if (!('],
  ['M144', true, '必要な段階に達していない審査者を認める', "person.trainee || !(able('R08') || able('R11'))", 'person.trainee'],
  ['M145', true, '必要な段階ちょうどの審査者を認めない', 'num(person?.levels?.[role]) >= (', 'num(person?.levels?.[role]) > ('],
  ['M146', true, '設計かQAのどちらかでよい審査の資格を両方に求める', "(able('R08') || able('R11'))", "(able('R08') && able('R11'))"],
  ['M147', true, 'AI・無資格の審査を関門で見ない', "['TR-06', 'TR-07', 'TR-11', 'TR-19', 'TR-20', 'TR-21'], `", "['TR-06', 'TR-07', 'TR-11'], `"],
  // RG-36
  ['M148', true, '権限のない人の制御変更の承認を認める', "if (au.state === 'ng') A('TR-09'", "if (false) A('TR-09'"],
  ['M149', true, '権限を確かめられない人の制御変更の承認を成立にする', "if (au.state === 'unknown') A('TR-09'", "if (false) A('TR-09'"],
  ['M150', true, '変更の作成者を承認者として認める', 'if (authors.some((a) => same(a, w))) return', 'if (false) return'],
  ['M151', true, 'AIを承認者として認める', "if (isAiName(p, w)) return { state: 'ng'", "if (false) return { state: 'ng'"],
  ['M152', true, '要員表で権限を確かめられない承認者を成立にする', "if (!m.length) return { state: 'unknown'", "if (!m.length) return { state: 'ok'"],
  ['M153', true, '要員表の人は割当ての役割を見ずに承認を認める', 'arr(person.assigned).some((r) => allowed.includes(r))', 'true'],
  ['M154', true, '残留リスクを権限のない人が受容しても認める', "...au.filter((x) => x.state === 'ng').map((x) => `${x.id}: ${x.why}`), uncovered", 'uncovered'],
  ['M155', true, '受容者の権限を確かめられなくても成立にする', "const un = [...au.filter((x) => x.state === 'unknown').map((x) => `${x.id}: ${x.why}`), ", 'const un = ['],
  ['M156', true, '権限のない人の決裁を有効にする', "&& !stale && power.state !== 'ng'", '&& !stale'],
  ['M157', true, '出荷の決裁をQA責任者にも認める', "ship: ['R01', 'R03']", "ship: ['R01', 'R03', 'R11']"],
  ['M158', true, '残留リスクの受容をQA責任者にも認める', "residual: ['R01', 'R02', 'R03']", "residual: ['R01', 'R02', 'R03', 'R11']"],
  ['M159', true, 'どの役割か決められない承認者を成立にする', "m.some((r) => allowed.includes(r)) ? { state: 'unknown'", "m.some((r) => allowed.includes(r)) ? { state: 'ok'"],
  // RG-37
  ['M160', true, '体制の入力がなくてもそろっているとする', "!needs.length ? { state: 'unknown', evidence: '必要な役割", "!needs.length ? { state: 'ok', evidence: '必要な役割"],
  ['M161', true, '重要な役割の不在を出荷の判定に入れない', "['不在', '段階不足'].includes(r.state)", "['段階不足'].includes(r.state)"],
  ['M162', true, '重要な役割の段階不足を出荷の判定に入れない', "['不在', '段階不足'].includes(r.state)", "['不在'].includes(r.state)"],
  ['M163', true, '開発と審査の兼務を出荷の判定に入れない', 'gone.length || conflict.length ?', 'gone.length ?'],
  ['M164', true, '体制を出荷の条件に入れない', "ctx.skills?.staffing || { state: 'unknown', evidence: '体制の入力なし' }", "{ state: 'ok', evidence: '' }"],
  // RG-38
  ['M165', true, '影響が大きい案件でセキュリティ担当の漏れを見ない', "...(p.project?.impact === '大' ? ['R12'] : []), ", ''],
  ['M166', true, 'AIを使う案件で利用承認の役割の漏れを見ない', ", ...(aiUsed ? ['R05'] : [])]", ']'],
  ['M167', true, '登録されていない必要な役割を出荷の判定に入れない', '[...unlisted.map((r) => `${name(r)} 未登録`), ', '['],
  ['M168', true, '誰も割り当てていない役割を示さない', 'if (q.length && !assigned.length) A(', 'if (false) A('],
  ['M169', true, '割当てのない重要な役割を出荷の判定に入れない', '...key.filter((r) => r.qualified.length && !r.assigned.length).map((r) => `${r.name} 割当てなし`), ', ''],
  ['M170', true, '変更のAI利用の申告だけではAIを使う案件とみなさない', 'arr(p.aiRuns).length > 0 || arr(p.changes).some((c) => c.aiUsed); const must', 'arr(p.aiRuns).length > 0; const must'],
  // RG-39
  ['M171', true, '本人による力量の評価を認める', "same(x.evaluator, x.id) ? '評価者が本人'", "false ? '評価者が本人'"],
  ['M172', true, '期限の切れた力量の評価を認める', 'has(x.reassessDue) && has(asOf) && x.reassessDue < asOf', 'false'],
  ['M173', true, '再評価日の当日を期限切れにする', 'x.reassessDue < asOf', 'x.reassessDue <= asOf'],
  ['M174', true, '実演の記録がない力量を数える', '(!has(x.assessedAt) || !has(x.evaluator) ?', '(false ?'],
  ['M175', true, '実演の記録がない重要な役割を出荷の判定に入れない', '...key.filter((r) => r.qualified.length && !r.rated).map((r) => `${r.name} 実演の記録なし`)]', ']'],
  ['M176', true, '変更の作成者を審査の代行に数える', 'Math.min(q.length, ...each)', 'q.length'],
  ['M177', true, '期限の切れた代行を代行に数える', 'has(asOf) && x.deputyUntil < asOf)', 'false)'],
  ['M178', true, '代行の期限の当日を期限切れにする', 'x.deputyUntil < asOf', 'x.deputyUntil <= asOf'],
  ['M179', false, '担当時間の合計がちょうど上限の人を超過にする', 'total(x) > num(x.weeklyHours);', 'total(x) >= num(x.weeklyHours);'],
  ['M180', false, '担当時間を合計せず最大の役割だけで見る', 'const total = (x) => sum(Object.values(x.hours || {}))', 'const total = (x) => Math.max(0, ...Object.values(x.hours || {}))'],
  // RG-40
  ['M181', true, 'AI不使用の申告と実行記録の食い違いを見ない', 'if (c.aiUsed === false && mine.length)', 'if (false)'],
  ['M182', true, '変更に書かれていないAI実行を見ない', "if (un.length) A('TR-18'", "if (false) A('TR-18'"],
  ['M183', true, 'AI不使用の申告の食い違いを出荷の判定に入れない', ", ...trace.findings.filter((f) => f.ruleId === 'TR-17')].filter(heavy)", '].filter(heavy)'],
  ['M184', true, '変更に書かれていないAI実行を出荷の判定に入れない', "['TR-10', 'TR-13', 'TR-14', 'TR-18']", "['TR-10', 'TR-13', 'TR-14']"],
  // RG-41
  ['M185', true, 'AI利用の承認の失効を見ない', "const bad = au.state === 'ng' || (has(until) && has(asOf) && until < asOf)", "const bad = au.state === 'ng'"],
  ['M186', true, 'AI利用の承認の期限の当日を失効にする', "const bad = au.state === 'ng' || (has(until) && has(asOf) && until < asOf)", "const bad = au.state === 'ng' || (has(until) && has(asOf) && until <= asOf)"],
  ['M187', true, '期限のないAI利用の承認を認める', "!has(until) ? '期限が空欄' :", "!has(until) ? '' :"],
  ['M188', true, '承認者のないAI利用の承認を認める', "'ai') : { state: 'unknown', why: '承認者が空欄' }", "'ai') : { state: 'ok', why: '' }"],
  ['M189', true, '権限のない人のAI利用の承認を認める', "const bad = au.state === 'ng' || (", 'const bad = ('],
  ['M190', true, '承認の期限の当日の実行を期限後とする', 'String(x.at).slice(0, 10) > until', 'String(x.at).slice(0, 10) >= until'],
  ['M191', true, '承認の期限より後の実行を見ない', 'String(x.at).slice(0, 10) > until', 'false'],
  // RG-42
  ['M192', true, '理由が空欄の失敗を別の失敗として数え直す', '(why === last || !has(why) || !has(last))', '(has(why) && why === last)'],
  ['M193', true, '同じ失敗の上限の未設定を見ない', ", ['maxSameFail', '同じ失敗の回数']]", ']'],
  ['M194', false, '回数の上限ちょうどの実行を上限のあととする', "sofar.n > cap('maxRuns')", "sofar.n >= cap('maxRuns')"],
  ['M195', false, '費用の上限のあとの実行を示さない', " || sofar.c > cap('maxCost')", ''],
  ['M196', false, '同じ失敗の上限のあとの実行を示さない', "else if (streak > cap('maxSameFail')) stopped = true", ''],
  // RG-43
  ['M197', true, '基準日より後の実証日を認める', 'has(asOf) && String(at).slice(0, 10) > asOf', 'false'],
  ['M198', true, '基準日と同じ日の実証を認めない', 'String(at).slice(0, 10) > asOf', 'String(at).slice(0, 10) >= asOf'],
  ['M199', true, '構成の変更より前の実証を認める', 'has(changed) && String(at).slice(0, 10) < changed ? `実証日', 'false ? `実証日'],
  ['M200', true, '構成の変更と同じ日の実証を認めない', 'String(at).slice(0, 10) < changed ? `実証日', 'String(at).slice(0, 10) <= changed ? `実証日'],
  ['M201', true, '読めない実証日を認める', '!validDate(at) ?', 'false ?'],
  ['M202', true, '構成の変更より前の遮断試験で関門を成立にする', ": c.stale ? S('unknown', c.stale) :", ':'],
  ['M203', true, '構成の変更より前の遮断試験を見ない', 'controlTest.stale = old.length ?', 'controlTest.stale = false ?'],
  ['M204', true, '基準日より後の遮断試験を認める', ': future.length ? `遮断', ': false ? `遮断'],
  // RG-44
  ['M205', true, '理由のない却下・解消を有効にする', ' && has(s.note) && has(s.by)', ' && has(s.by)'],
  ['M206', true, '判断者のない却下・解消を有効にする', ' && has(s.note) && has(s.by)', ' && has(s.note)'],
  ['M207', true, '要求が変わったあとも却下・解消を有効にする', " && (s.basis ?? '') === statusBasis(p, f);", ';'],
  ['M208', true, '要求の版の変更だけでは却下・解消を見直さない', "`${r.version ?? ''}|${r.text ?? ''}`", "`${r.text ?? ''}`"],
  ['M209', true, '要求の文の変更だけでは却下・解消を見直さない', "`${r.version ?? ''}|${r.text ?? ''}`", "`${r.version ?? ''}`"],
  // RG-45
  ['M210', false, '性能の要求の抜けを最初の1項目しか示さない', '.map((x) => x[0]); if (rule.items', '.map((x) => x[0]).slice(0, 1); if (rule.items'],
  ['M211', false, '性能の5項目がそろっていても指摘する', 'if (rule.items && !lack.length) continue;', ''],
  ['M212', false, '性能の項目が1つでも書かれていれば指摘しない', 'if (rule.items && !lack.length) continue;', 'if (rule.items && lack.length < rule.items.length) continue;'],
  // RG-46
  ['M213', true, '主体や操作が違う許可と拒否を矛盾にする', 'a.id === b.id || a.key !== b.key', 'a.id === b.id'],
  ['M214', true, '「できる」と書いた許可を読み取らない', '/(許可|できる|認める|可能)/', '/(許可|認める|可能)/'],
  ['M215', true, '「できない」と書いた拒否を読み取らない', '/(拒否|禁止|できない|認めない|不可)/', '/(拒否|禁止|認めない|不可)/'],
  // RG-47
  ['M216', true, '影響度が空欄の案件で専門審査を求めない', "im !== '大' ? S('unknown'", "im !== '大' ? S('na'"],
  ['M217', true, '影響が大きい案件で専門審査を求めない', "return im === '中' || im === '小' ?", "return im === '大' || im === '中' || im === '小' ?"],
  ['M218', true, '専門審査の条件を出荷の判定に入れない', "cond['G3-8'], cond['G3-9'])", "cond['G3-8'])"],
  // RG-48
  ['M219', true, '再現試験のない重大な不具合の解決を認める', '!(has(d.testId) && has(version) && passOf(d.testId))', 'false'],
  ['M220', true, '再現試験の合格を確かめずに解決とみなす', 'has(version) && passOf(d.testId)', 'has(version)'],
  ['M221', true, '前の版の再現試験の合格で解決とみなす', "same(r.testId, id) && r.version === version && r.status === 'pass')", "same(r.testId, id) && r.status === 'pass')"],
  ['M222', true, '再現試験に不合格もある不具合を解決とみなす', " && !audit.rows.some((r) => same(r.testId, id) && r.version === version && ['fail', 'error'].includes(r.status))", ''],
  ['M223', true, '再現試験を確かめられない不具合を関門で見ない', "no.length ? S('unknown', `再現", "no.length ? S('ok', `再現"],
  ['M224', true, '解決したHighの不具合には再現試験を求めない', "const major = ['Critical', 'High'].includes(d.severity);", "const major = d.severity === 'Critical';"],
  // RG-49
  ['M225', false, '本番の不具合の重複を除かずに数える', 'const found = [...new Map(arr(p.defects).filter((d) => d.escaped).map((d) => [d.id, d])).values()]', 'const found = arr(p.defects).filter((d) => d.escaped)'],
  ['M226', false, '観測が満了していない不具合を率に入れる', 'found.filter((d) => d.matured !== false)', 'found'],
  ['M227', false, '不具合のあった変更を重複して数える', 'pct(uniq(ripe.map((d) => d.changeId).filter(has)).length', 'pct(ripe.map((d) => d.changeId).filter(has).length'],
  ['M228', true, '本番の重大な不具合を示さない', "if (d.escaped && d.status !== 'closed' && major)", 'if (false)'],
  ['M229', true, '本番の重大な不具合を観測の満了まで待つ', "if (d.escaped && d.status !== 'closed' && major)", "if (d.escaped && d.matured !== false && d.status !== 'closed' && major)"],
  // RG-50
  ['M230', true, '区分の余りで別の区分の不足を埋める', "else if (x.short > 0) A('RP-11'", "else if (x.short > 0 && sum(types.map((y) => (y.hours || 0) - (y.need || 0))) < 0) A('RP-11'"],
  ['M231', false, '必要な時間と確保した時間が等しい区分を不足にする', "else if (x.short > 0) A('RP-11'", "else if (x.short >= 0) A('RP-11'"],
  ['M232', true, '審査能力の空欄を0にする', 'const need = miss.length ? null : round(x.items', 'const need = round(x.items'],
  ['M233', true, '再試験できる件数の不足を示さない', "if (retest.short) A('RP-11'", "if (false) A('RP-11'"],
  ['M234', false, '再試験できる件数を1日分で計算する', 'const possible = num(rt.perDay) * num(rt.days)', 'const possible = num(rt.perDay)'],
  // RG-51
  ['M235', true, '先行作業のうち最も早く終わるものに合わせる', 'Math.max(0, ...deps.map((d) => done.get(d.id).end))', '(deps.length ? Math.min(...deps.map((d) => done.get(d.id).end)) : 0)'],
  ['M236', false, '終了日を1日遅く数える', 'end: start + num(t.days) - 1', 'end: start + num(t.days)'],
  ['M237', true, '準備の期限を過ぎた枠を使う', 'x.start > ready && ready <= (num(x.readyBy) ?? x.start - 1)', 'x.start > ready'],
  ['M238', false, '準備の期限ちょうどに終えた作業を枠に入れない', 'ready <= (num(x.readyBy)', 'ready < (num(x.readyBy)'],
  ['M239', true, '準備の完了と同じ日に始まる枠を使う', 'x.start > ready && ready <= (num(x.readyBy) ?? x.start - 1)', 'x.start >= ready && ready <= (num(x.readyBy) ?? x.start)'],
  ['M240', true, '期限ちょうどの完了を超過にする', 'plan.finish > dueDay', 'plan.finish >= dueDay'],
  ['M241', false, '枠を逃したときの遅れを0にする', 'r.finish !== null && ideal !== null ? r.finish - ideal : null', 'r.finish !== null && ideal !== null ? 0 : null'],
  ['M242', true, '前後関係による期限の超過を示さない', 'if (late && !plan.missed.length) A(', 'if (false) A('],
  // RG-52
  ['M243', false, '予備の食い込みを示さない', 'if (budget.reserveUsed > 0)', 'if (false)'],
  ['M244', false, '予備に触れない見込みも予備の食い込みにする', 'if (budget.reserveUsed > 0)', 'if (budget.reserveUsed >= 0 && budget.reserveUsed !== null)'],
  ['M245', false, '予備を除く枠ではなく予算の全額と比べる', 'Math.max(0, eac - (b.limit - rv))', 'Math.max(0, eac - b.limit)'],
  ['M246', true, '契約額の超過を示さない', 'if (budget.loss > 0)', 'if (false)'],
  ['M247', true, '契約額と同じ見込みを赤字にする', 'if (budget.loss > 0)', 'if (budget.loss !== null && budget.loss >= 0)'],
  ['M248', false, '発生済みのリスクを超過額に重ねて入れる', ".filter((r) => r.state !== '発生済み').map((r) => num(r.avoidable)", '.map((r) => num(r.avoidable)'],
  // RG-53
  ['M249', true, '受入が実装を超える矛盾を見ない', 'im !== null && ac !== null && ac > im ?', 'false ?'],
  ['M250', true, '受入と実装が同じ件数を矛盾にする', 'ac !== null && ac > im ?', 'ac !== null && ac >= im ?'],
  ['M251', true, '受入が計画を超える矛盾を見ない', 'pl !== null && ac !== null && ac > pl ?', 'false ?'],
  ['M252', true, '実装が計画を超える矛盾を見ない', 'pl !== null && im !== null && im > pl ?', 'false ?'],
  ['M253', true, '矛盾した件数を納期の見込みに使う', "if (clash) levels.納期 = '不明';", ''],
  ['M254', false, '再開した件数を受入から引かない', 'o - (num(s.reopened) || 0) + (num(s.newAccepted) || 0) !== ac', 'o + (num(s.newAccepted) || 0) !== ac'],
  // RG-54
  ['M255', true, '最も速い形式で完了の時期を見積もる', 'Math.ceil(Math.max(...kinds', 'Math.ceil(Math.min(...kinds'],
  ['M256', true, '形式ごとの速さを使わず全体の平均で見積もる', 'kinds.length ? (kinds.some((x) => x.exact === null) ? null : Math.ceil(Math.max(...kinds.map((x) => x.exact)) - 1e-9)) : v > 0', 'v > 0'],
  ['M257', true, '受入の実績がない形式を0週とみなす', 'avg > 0 ? x.remaining / avg : null', 'avg > 0 ? x.remaining / avg : 0'],
  ['M258', false, '必要な件数ちょうどの週を届かないとする', 'w.filter((y) => y >= need)', 'w.filter((y) => y > need)'],
  // RG-55
  ['M259', true, '審査できる件数を損益の上限にしない', 'cap === null ? plan : Math.min(plan, cap)', 'plan'],
  ['M260', true, '審査できる件数まで処理できるとして損益を出す', 'cap === null ? plan : Math.min(plan, cap)', 'cap === null ? plan : Math.max(plan, cap)'],
  ['M261', false, '審査できる件数の月数を掛けない', 'num(be.reviewPerMonth) * num(be.months) : null', 'num(be.reviewPerMonth) : null'],
  // RG-56
  ['M262', false, '現行の合意から延期を引かない', ' - (num(pr.postponed) || 0) + (num(pr.added)', ' + (num(pr.added)'],
  ['M263', false, '現行の合意に追加を足さない', ' + (num(pr.added) || 0) : null', ' : null'],
  ['M264', false, '追加分の受入を現行の進捗に数えない', 'num(pr.originalAccepted) + (num(pr.addedAccepted) || 0)', 'num(pr.originalAccepted)'],
  ['M265', false, '当初の計画の遅れを警告に使わない', 'Math.min(rates.original, rates.current ?? rates.original)', '(rates.current ?? rates.original)'],
  // RG-57
  ['M266', true, '許容しないリスクの未確認を関門で見ない', ', ...untreated(p).map((r) => `許容しないリスク ${r.id} の対策の効果が未確認`)]', ']'],
  ['M267', true, '効果を確かめた人のないリスクを確認済みにする', "r.intolerable && !(r.state === '効果確認済み' && has(r.verifiedBy)));", "r.intolerable && r.state !== '効果確認済み');"],
  ['M268', true, '対策の効果を確かめていないリスクを示さない', "if (r.intolerable && !(r.state === '効果確認済み' && has(r.verifiedBy))) A(", 'if (false) A('],
  // RG-58
  ['M269', true, '失敗した配布の空欄を0にする', 'num(o.failed) === null ? null : pct(o.failed, o.deploys)', 'pct(o.failed || 0, o.deploys)'],
  ['M270', true, '計画外の配布の空欄を0にする', 'num(o.unplanned) === null ? null : pct(o.unplanned, o.deploys)', 'pct(o.unplanned || 0, o.deploys)'],
  ['M271', true, '未復旧の件数の空欄を0にする', 'unrecovered: num(o.unrecovered) }', 'unrecovered: o.unrecovered || 0 }'],
  ['M272', true, 'AI費用の空欄を0にして見込みを出す', "ai && !aiMiss.some((x) => x !== '予算') ? sum", 'ai ? sum'],
  ['M273', true, 'AI費用の空欄を示さない', "if (aiMiss.length) A('ME-10'", "if (false) A('ME-10'"],
  ['M274', true, '配布の実績の空欄を示さない', "if (miss.length) A('ME-10'", "if (false) A('ME-10'"],
  // RG-59
  ['M275', true, '禁止した操作が成立しても停止を勧告しない', 'guard?.controlTest?.denyDone ? `', 'false ? `'],
  ['M276', true, '未解決のCriticalがあっても停止を勧告しない', ".filter((d) => d.status !== 'closed' && d.severity === 'Critical').map((d) => `未解決のCritical", '.filter(() => false).map((d) => `未解決のCritical'],
  ['M277', true, '条件の未入力を満たしているとみなす', 'v === false ? ng : un);', "v === false ? ng : '');"],
  ['M278', true, '観測が満了していなくても拡大を勧告する', ': mt < mp ? `', ': false ? `'],
  ['M279', true, '観測がちょうど満了しても据え置きにする', ': mt < mp ? `', ': mt <= mp ? `'],
  ['M280', true, '費用が上限を超えても拡大を勧告する', ': over > 0 ? `', ': false ? `'],
  ['M281', true, '費用がちょうど上限でも据え置きにする', 'num(xp.spent) - ceiling) : null;', 'num(xp.spent) - ceiling + 1) : null;'],
  ['M282', true, '費用の未入力を超過なしとみなす', "over === null ? '費用の上限", "false ? '費用の上限"],
  // RG-60
  ['M283', true, '失敗0件の上限を95%でなく90%で計算する', '(1 - 0.05 ** (1 / n))', '(1 - 0.1 ** (1 / n))'],
  ['M284', true, '失敗の率の上限でなく実績で許容と比べる', 'raw <= allow + 1e-9', '(f / n) * 100 <= allow'],
  ['M285', false, '上限が許容ちょうどの標本を不足にする', 'raw <= allow + 1e-9', 'raw < allow - 1e-9'],
  ['M286', false, '許容する失敗の率が空欄の標本を示さない', 'for (const x of samples) if (x.ok !== true)', 'for (const x of samples) if (x.ok === false)'],
  // RG-61
  ['M287', true, '短い窓だけで失敗の枠の消費を通知する', 'longRate >= lim && shortRate >= lim', 'shortRate >= lim'],
  ['M288', true, '長い窓だけで失敗の枠の消費を通知する', 'longRate >= lim && shortRate >= lim', 'longRate >= lim'],
  ['M289', false, '消費の速さが基準ちょうどなら通知しない', 'longRate >= lim && shortRate >= lim', 'longRate > lim && shortRate > lim'],
  ['M290', true, '失敗の枠を使い切っても示さない', 'if (so.failed > allowed) A(', 'if (false) A('],
  ['M291', true, '失敗が枠ちょうどでも使い切ったとする', 'if (so.failed > allowed) A(', 'if (so.failed >= allowed) A('],
  ['M292', true, '結果不明の操作の空欄を0にする', 'num(so.unknown) === null || num(so.failed) + num(so.unknown) > allowed) A(', '(num(so.failed) + (num(so.unknown) || 0)) > allowed) A('],
  ['M293', true, '結果不明の操作を目標の判断に入れない', '|| num(so.failed) + num(so.unknown) > allowed) A(', ') A('],
  // RG-62
  ['M294', true, '契約に反する学習への利用を見ない', '() => c.training === false && a.training === true', '() => false'],
  ['M295', true, '契約より長い保持期間を見ない', '() => num(a.retentionDays) > num(c.retentionDays)', '() => false'],
  ['M296', true, '契約と同じ保持期間を違反にする', '() => num(a.retentionDays) > num(c.retentionDays)', '() => num(a.retentionDays) >= num(c.retentionDays)'],
  ['M297', true, '処理する場所の違いを見ない', '() => String(c.region).trim() !== String(a.region).trim()', '() => false'],
  ['M298', true, '記録を出せないことを見ない', '() => c.logs === true && a.logs === false', '() => false'],
  ['M299', true, '終結時に削除できないことを見ない', '() => c.deletion === true && a.deletion === false', '() => false'],
  ['M300', true, '情報の取扱いの空欄を一致とみなす', "if (missing.length) A('VN-15'", "if (false) A('VN-15'"],
  ['M301', true, '再委託を禁じた契約でも一覧にあれば認める', "c.subcontract === '禁止' || !arr(c.approvedSubs)", '!arr(c.approvedSubs)'],
  // RG-63
  ['M302', true, '担当か期限の片方があれば残課題を認める', 'open.filter((i) => !has(i.owner) || !has(i.due))', 'open.filter((i) => !has(i.owner) && !has(i.due))'],
  ['M303', true, '課題の一覧より申告を優先する', 'return !l.length ? declared(v, id, true) :', "return !l.length || v.state === 'ok' ? declared(v, id, true) :"],
  ['M304', true, '完了した課題にも担当と期限を求める', "const open = l.filter((i) => i.status !== 'closed'); const ng", 'const open = l; const ng'],
  // RG-64
  ['M305', true, '流出の増加を示さない', 'if (es !== null && es >= 5) A(', 'if (false) A('],
  ['M306', false, '流出の減少も増加とみなす', 'round(a.escapedRate - b.escapedRate, 1) : null; seen', 'Math.abs(round(a.escapedRate - b.escapedRate, 1)) : null; seen'],
  ['M307', false, '不具合が集まっている要求を示さない', 'if (hotspots[0] && hotspots[0].count', 'if (false && hotspots[0].count'],
  ['M308', true, '流出の率を品質の水準に使わない', "area(['RP-03', 'RP-17'], seen.rework || seen.escaped)", "area(['RP-03'], seen.rework || seen.escaped)"],
  ['M309', false, '不具合の少ない要求を先頭に示す', 'sort((x, y) => y.count - x.count || cmp(x.id', 'sort((x, y) => x.count - y.count || cmp(x.id'],
  // 第2段の実装後に見つけた誤りと、速度の修正
  ['M310', true, '丸めた上限で許容と比べる', 'raw <= allow + 1e-9', 'upper <= allow'],
  ['M311', true, '審査できる件数の片方が空欄でも上限なしで計算する', 'plan === null || half ? null', 'plan === null ? null'],
  ['M312', true, '初期費用の空欄を0円とみなして件数を出す', 'count: d > 0 && fixed !== null ?', 'count: d > 0 ?'],
  ['M313', true, '損益分岐の入力の空欄を示さない', "if (blank.length) A('ME-08'", "if (false) A('ME-08'"],
  ['M314', true, 'AI利用条件を変えても前のAIの名前で見分ける', 'old && old.policy === policy && ', 'old && '],
  ['M315', true, 'AIの実行記録を足しても前のAIの名前で見分ける', ' && old.count === runs.length', ''],
];

const only = process.argv.slice(2); const run = only.length ? M.filter((x) => only.includes(x[0])) : M;
const tests = readdirSync(join(ROOT, 'test')).filter((f) => f.endsWith('.test.mjs'))
  .filter((f) => !/browser\.mjs|playwright|build\.mjs|index\.html/.test(readFileSync(join(ROOT, 'test', f), 'utf8'))).sort();
const base = mkdtempSync(join(tmpdir(), 'mut-'));
const make = (name) => { const d = join(base, name); mkdirSync(d); for (const s of ['src', 'data', 'test', 'quality', 'package.json']) cpSync(join(ROOT, s), join(d, s), { recursive: true }); return d; };
const runTests = (dir) => new Promise((done) => {
  execFile(process.execPath, ['--test', '--test-reporter=tap', ...tests.map((f) => join('test', f))], { cwd: dir, timeout: 60000, maxBuffer: 32 * 1024 * 1024 }, (err, out) => {
    done({ timedOut: !!err?.killed, failed: new Set([...out.matchAll(/^\s*not ok \d+ - (.*)$/gm)].map((m) => m[1])), ran: Number(out.match(/^# tests (\d+)/m)?.[1] || 0) });
  });
});

const baseline = await runTests(make('baseline'));
if (!baseline.ran) throw new Error('基準の実行ができない');
const out = { planned: run.length, buildFail: 0, equivalent: 0, detected: 0, survived: 0, undetermined: 0, threshold: 80, criticalSurvived: [], survivors: [] };
let next = 0;
async function worker(w) {
  const dir = make(`w${w}`);
  while (next < run.length) {
    const [id, critical, description, from, to, equivalent] = run[next++];
    if (SRC.split(from).length !== 2) { out.buildFail += 1; console.error(`${id} ビルド失敗（置換元が1か所に決まらない）: ${description}`); continue; }
    const file = join(dir, 'src/engine.js'); writeFileSync(file, SRC.replace(from, () => to));
    if (spawnSync(process.execPath, ['--check', file]).status !== 0) { out.buildFail += 1; console.error(`${id} ビルド失敗（構文）`); continue; }
    if (equivalent) { out.equivalent += 1; console.log(`${id} 等価: ${equivalent}`); continue; }
    const r = await runTests(dir);
    if (r.timedOut) { out.undetermined += 1; continue; }
    // 基準で失敗している試験（製品の不具合）は検出の根拠にしない
    if ([...r.failed].some((n) => !baseline.failed.has(n)) || r.ran < baseline.ran) out.detected += 1;
    else { out.survived += 1; if (critical) out.criticalSurvived.push(id); out.survivors.push({ id, description, reason: '画面を使わない試験に、この条件の違いを観測する例がない' }); }
  }
}
await Promise.all(Array.from({ length: Math.min(4, availableParallelism()) }, (_, i) => worker(i)));
rmSync(base, { recursive: true, force: true });
out.survivors.sort((a, b) => a.id.localeCompare(b.id)); out.criticalSurvived.sort();
if (!only.length) writeFileSync(join(ROOT, 'quality/mutation.json'), `${JSON.stringify(out, null, 2)}\n`);
const valid = out.planned - out.buildFail - out.equivalent;
console.log(`試験 ${tests.join(', ')}（基準の失敗 ${baseline.failed.size}件）`);
console.log(`検出 ${out.detected}/${valid}（${((out.detected / valid) * 100).toFixed(1)}%）、未検出 ${out.survived}、ビルド失敗 ${out.buildFail}、等価 ${out.equivalent}`);
console.log(out.survivors.map((s) => `${s.id} ${s.description}`).join('\n'));
