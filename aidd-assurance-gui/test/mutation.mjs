// 欠陥注入。engine.js の写しに業務上の誤りを1件ずつ入れ、画面を使わない試験で検出できるかを調べる。
// 実行: node test/mutation.mjs （quality/mutation.json を書き換える。src/ は変更しない）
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
  ['M14', true, '承認者か理由のどちらかで対象外を認める', 'if (has(e.approvedBy) && has(e.reason))', 'if (has(e.approvedBy) || has(e.reason))'],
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
  ['M47', true, '協力会社の重大な所見をリリース判定に入れない', '[...guard.findings, ...vendors.findings]', '[...guard.findings]'],
  ['M48', true, '決裁と勧告の相違を出さない', "decided && (d.result === '出荷可') !== (recommendation === '出荷可の勧告')", 'false'],
  ['M49', true, '協力会社の配布物の照合を外す', 'x.testedHash !== x.deliveredHash)', 'false)'],
  ['M50', true, '試験報告の版違いを見逃す', '!has(x.testReportVersion) || x.version !== x.testReportVersion', '!has(x.testReportVersion)'],
  ['M51', true, 'AI不使用申告との食い違いを見ない', 'if (mine.length && d.aiUsed === false)', 'if (false)'],
  ['M52', true, '費用の計算から手戻り工数を外す', 'sum([g.prepH, g.reviewH, g.retestH, g.fixH])', 'sum([g.prepH, g.reviewH])'],
  ['M53', true, '費用の計算からAI利用料を外す', "(num(g.ai) || 0) + (num(g.other) || 0);", "(num(g.other) || 0);"],
  ['M54', false, '受入件数の違いを無視して総額を比べる', '(before.total / before.accepted) * after.accepted', 'before.total'],
  ['M55', false, '損益分岐件数を切り捨てる', 'Math.ceil(be.fixed / d - 1e-9)', 'Math.floor(be.fixed / d)'],
  ['M56', false, '進捗の警告の境界をずらす', 'progress !== null && progress < 90) A(', 'progress !== null && progress <= 90) A('],
  ['M57', false, '完了見込みから契約確定分を外す', 'sum([b.actual, b.committed, b.remaining])', 'sum([b.actual, b.remaining])'],
  ['M58', false, '投入上限で滞留を引かない', 'capacity - backlog / weeks', 'capacity'],
  ['M59', true, '診断の不明を良好にする', "a === 'unknown' ? 'unknown'", "a === 'unknown' ? 'ok'"],
  ['M60', true, '停止条件で不明を通す', "q.stop && !['ok', 'na'].includes(q.state)", "q.stop && q.state === 'ng'"],
  ['M61', true, '未回答が残っても着手可にする', 'else if (answered < judged.length)', 'else if (false)'],
  ['M62', true, '確定した所見を却下で判定から外す', "f.status.startsWith('候補'))));", 'true)));'],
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
  ['M82', true, '残留リスクの期限切れを見ない', '!ng.length && late.length ?', 'false ?'],
  ['M67', false, '四捨五入の浮動小数誤差の補正を外す（通常の入力では差が出ない）', 'x * k + 0.5 + 1e-9', 'x * k + 0.5', '補正値1e-9が結果を変えるのは x*k の端数が0.5から1e-9未満の場合だけ。整数の件数比（分母1万件以下）では起きない'],
];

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
const out = { planned: M.length, buildFail: 0, equivalent: 0, detected: 0, survived: 0, undetermined: 0, threshold: 80, criticalSurvived: [], survivors: [] };
let next = 0;
async function worker(w) {
  const dir = make(`w${w}`);
  while (next < M.length) {
    const [id, critical, description, from, to, equivalent] = M[next++];
    if (!SRC.includes(from)) { out.buildFail += 1; console.error(`${id} ビルド失敗（置換元なし）: ${description}`); continue; }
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
writeFileSync(join(ROOT, 'quality/mutation.json'), `${JSON.stringify(out, null, 2)}\n`);
const valid = out.planned - out.buildFail - out.equivalent;
console.log(`試験 ${tests.join(', ')}（基準の失敗 ${baseline.failed.size}件）`);
console.log(`検出 ${out.detected}/${valid}（${((out.detected / valid) * 100).toFixed(1)}%）、未検出 ${out.survived}、ビルド失敗 ${out.buildFail}、等価 ${out.equivalent}`);
console.log(out.survivors.map((s) => `${s.id} ${s.description}`).join('\n'));
