// ISO/IEC 25010:2023 の品質特性と試験設計技法の網羅表。
export const CHARS = [
  ['func', '機能適合性', ['機能', '機能性', 'functionalsuitability']],
  ['perf', '性能効率性', ['性能', 'performanceefficiency']],
  ['compat', '互換性', ['compatibility']],
  ['interact', 'インタラクション能力', ['使用性', 'ユーザビリティ', 'interactioncapability', 'usability']],
  ['rel', '信頼性', ['reliability']],
  ['sec', 'セキュリティ', ['security']],
  ['maint', '保守性', ['maintainability']],
  ['flex', '柔軟性', ['移植性', 'flexibility']],
  ['safety', '安全性', ['safety']],
];
export const TECHS = [
  ['ep', '同値分割', ['同値', 'equivalencepartitioning']],
  ['bva', '境界値分析', ['境界値', 'boundaryvalueanalysis']],
  ['dt', 'デシジョンテーブル', ['決定表', 'decisiontable']],
  ['st', '状態遷移', ['statetransition']],
  ['comb', '組合せ', ['ペアワイズ', '直交表', 'pairwise']],
  ['uc', 'ユースケース', ['usecase']],
  ['exp', '経験ベース', ['探索的', 'エラー推測', 'チェックリスト', 'exploratory']],
  ['other', 'その他', ['other']],
];
const list = (v) => (Array.isArray(v) ? v.filter((x) => x && typeof x === 'object') : []); // 値のない行は数えない
const has = (v) => v !== undefined && v !== null && String(v).trim() !== '';
const norm = (s) =>
  String(s)
    .normalize('NFKC')
    .replace(/[\s_-]/g, '')
    .toLowerCase();
/** 表の文字から id の一覧にする。読めない語は unknown に残す。 */
export function readTags(value, table) {
  const ids = [];
  const unknown = [];
  for (const word of String(value ?? '')
    .split(/[、,，;；/／\n]+/)
    .filter((x) => x.trim())) {
    const hit = table.find(([id, name, alias]) => [id, name, ...alias].some((a) => norm(a) === norm(word)));
    if (hit) ids.push(hit[0]);
    else unknown.push(word.trim());
  }
  return { ids: [...new Set(ids)], unknown };
}
export function coverage(p) {
  const tests = list(p.requiredTests);
  const waivers = list(p.coverageWaivers);
  const rows = list(p.requirements).map((req) => {
    const mine = tests.filter((t) => t.reqId === req.id).map((t) => ({ id: t.testId, chars: readTags(t.quality, CHARS).ids }));
    const cells = CHARS.map(([char]) => {
      const ids = mine.filter((t) => t.chars.includes(char)).map((t) => t.id);
      const waiver = waivers.find((w) => w.reqId === req.id && w.char === char && has(w.reason));
      return { char, tests: ids, reason: waiver?.reason || '', state: ids.length ? 'covered' : waiver ? 'waived' : 'gap' };
    });
    return { reqId: req.id, text: req.text || '', cells };
  });
  const gaps = rows.flatMap((r) =>
    r.cells.filter((c) => c.state === 'gap').map((c) => ({ reqId: r.reqId, char: c.char, name: CHARS.find(([id]) => id === c.char)[1] })),
  );
  const tagged = tests.map((t) => readTags(t.technique, TECHS));
  const techniques = TECHS.map(([id, name]) => ({ id, name, count: tagged.filter((t) => t.ids.includes(id)).length }));
  const unreadable = tests.flatMap((t) => [...readTags(t.quality, CHARS).unknown, ...readTags(t.technique, TECHS).unknown]);
  return { rows, gaps, techniques, untagged: tagged.filter((t) => !t.ids.length).length, unreadable: [...new Set(unreadable)] };
}
