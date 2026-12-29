// 表の見出しの並びごとに、選んだ取込み先と列の対応を覚える。案件データには含めず、端末ごとに持つ。
export const PRESETS = 'aidd-import-maps/1';
const MAX = 200;
const norm = (s) =>
  String(s ?? '')
    .normalize('NFKC')
    .toLowerCase()
    .replace(/\s+/g, '');
const heads = (row) => row.map(norm).join('\n').replace(/\n+$/, '');
/** 見出しの並びを表す文字列。part は、1つの表を種別で分けたときの区分。 */
export const presetKey = (row, part = '') => `${part}\n\n${heads(row)}`;
/** 覚えた対応が使える見出し行を、先頭の15行から探す。 */
export function findPreset(list, rows, part = '') {
  if (!list.length) return null;
  for (const [headerRow, r] of rows.slice(0, 15).entries()) {
    const found = heads(r) && list.find((x) => x.key === presetKey(r, part));
    if (found) return { ...found, headerRow };
  }
  return null;
}
export const forgetPreset = (list, key) => list.filter((x) => x.key !== key);
/** 覚えた対応を先頭に置いた新しい一覧。古いものから捨てる。 */
export const rememberPreset = (list, { header, part = '', target, mapping, at = '' }) => {
  const key = presetKey(header, part);
  return [{ key, part, header: header.map((x) => String(x ?? '')), target, mapping: { ...mapping }, at }, ...forgetPreset(list, key)].slice(
    0,
    MAX,
  );
};
export const exportPresets = (list) => ({ schema: PRESETS, maps: list });
/** 書き出した対応を読む。specs にない取込み先や、表にない列を指すものは断る。 */
export function readPresets(j, specs) {
  const good = [];
  const refused = [];
  for (const [i, x] of (Array.isArray(j?.maps) ? j.maps : []).entries()) {
    const spec = typeof x?.target === 'string' && Object.hasOwn(specs, x.target) ? specs[x.target] : null;
    const cols = x?.mapping && typeof x.mapping === 'object' && !Array.isArray(x.mapping) ? Object.entries(x.mapping) : [];
    const why =
      !Array.isArray(x?.header) || !x.header.every((h) => typeof h === 'string') || !heads(x.header)
        ? '見出しがない'
        : !spec
          ? '取込み先が分からない'
          : !cols.length || !cols.every(([c, k]) => Object.hasOwn(spec.cols, c) && Number.isInteger(k) && k >= 0 && k < x.header.length)
            ? '列の対応が正しくない'
            : '';
    if (why) refused.push({ row: i + 1, why });
    else {
      const part = typeof x.part === 'string' ? x.part : '';
      good.push({
        key: presetKey(x.header, part),
        part,
        header: [...x.header],
        target: x.target,
        mapping: Object.fromEntries(cols),
        at: typeof x.at === 'string' ? x.at : '',
      });
    }
  }
  return { maps: good, refused };
}
/** 読んだ対応を加える。同じ見出しの並びは、読んだ側で置き換える。 */
export const mergePresets = (own, incoming) => {
  const keys = new Set(incoming.map((x) => x.key));
  return [...incoming.filter((x, i) => incoming.findIndex((y) => y.key === x.key) === i), ...own.filter((x) => !keys.has(x.key))].slice(
    0,
    MAX,
  );
};
