// ISO/IEC 25010:2023 の品質特性と試験設計技法の網羅表。別名には副特性の名前も入れ、親の特性として読む。
export const CHARS = [
  ['func', '機能適合性', ['機能', '機能性', 'functionalsuitability', '機能完全性', '機能正確性', '機能適切性']],
  ['perf', '性能効率性', ['性能', 'performanceefficiency', '時間効率性', '資源効率性', '容量満足性']],
  ['compat', '互換性', ['compatibility', '共存性', '相互運用性']],
  [
    'interact',
    'インタラクション能力',
    [
      '使用性',
      'ユーザビリティ',
      'interactioncapability',
      'usability',
      '適切度認識性',
      '習得性',
      '運用操作性',
      'ユーザーエラー防止性',
      'アクセシビリティ',
    ],
  ],
  ['rel', '信頼性', ['reliability', '無欠陥性', '可用性', '耐障害性', '障害許容性', '回復性']],
  ['sec', 'セキュリティ', ['security', '機密性', 'インテグリティ', '完全性', '否認防止性', '責任追跡性', '真正性']],
  ['maint', '保守性', ['maintainability', 'モジュール性', '再利用性', '解析性', '修正性', '試験性']],
  ['flex', '柔軟性', ['移植性', 'flexibility', '適応性', '拡張性', '設置性', '置換性']],
  ['safety', '安全性', ['safety', '運用制約', 'リスク特定', 'フェールセーフ']],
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
