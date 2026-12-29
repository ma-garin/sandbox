// ---- 覚えた列の対応 ----
// 案件をまたいで使うため、案件データとは別に持つ。保存できない環境では、開いている間だけ覚える
const MAP_KEY = 'aiddAssurance:maps';
let mapsMemory = [];
const mapsAll = () => {
  try {
    const raw = localStorage.getItem(MAP_KEY);
    return raw ? PM.readPresets(JSON.parse(raw), IO.IMPORTS).maps : mapsMemory;
  } catch {
    return mapsMemory;
  }
};
const mapsSave = (list) => {
  mapsMemory = list;
  try {
    localStorage.setItem(MAP_KEY, JSON.stringify(PM.exportPresets(list)));
    return true;
  } catch {
    return false;
  }
};
/** 読んだ表に、覚えた対応を当てる。元の推定は auto に残し、忘れたときに戻す。 */
const withMaps = (d) => {
  const list = d.tables ? mapsAll() : [];
  if (!list.length) return d;
  return {
    ...d,
    tables: d.tables.map((t) => {
      const p = PM.findPreset(list, t.rows, t.part);
      if (!p || t.split === 'rows') return t; // 補った見出しでは、取込み先を決めない
      const { choices } = IO.guessColumns(t.rows, p.headerRow, p.target);
      return {
        ...t,
        auto: t.guess,
        guess: { target: p.target, headerRow: p.headerRow, mapping: { ...p.mapping }, saved: p.key, ...(choices ? { choices } : {}) },
      };
    }),
  };
};
const savedNote = (arg) =>
  html`<div class="row" data-testid="map-saved"><span>${chip('覚えた列の対応を使用', 'ok')}</span><small>違うところは下で選び直す。取り込むと、直した対応を次から使う。</small>${btn('mapForget', 'この対応を忘れる', { arg, cls: 'text' })}</div>`;
const mapsFold = () => {
  const list = mapsAll();
  return list.length
    ? fold(
        'maps',
        `覚えた列の対応 ${list.length}件`,
        html`<p>同じ見出しの表を取り込むと、案件が違っても自動で使う。別の端末へは、書き出したファイルを取り込んで移す。</p>${table(
          ['取込み先', '列の対応', ''],
          list.map((x, i) => [
            IO.IMPORTS[x.target].label + (x.part ? `（${x.part}）` : ''),
            Object.entries(x.mapping)
              .map(([c, j]) => `${IO.IMPORTS[x.target].cols[c][0]} ← ${x.header[j].replace(/\s+/g, ' ') || `${j + 1}列目`}`)
              .join('、'),
            btn('mapDrop', '忘れる', { arg: i, cls: 'text' }),
          ]),
        )}<div class="row">${btn('mapExport', '列の対応を書き出す')}</div>`,
      )
    : '';
};
const pure = (m) => JSON.stringify([m?.target || '', m?.headerRow ?? 0, Object.entries(m?.mapping || {}).sort()]);
/** 取り込んだ表の対応を覚える。自動の推定のままで正しかった表は覚えず、前に覚えた対応があれば消す。 */
const mapsLearn = (t, m) => {
  const header = t.rows[m.headerRow] || [];
  const list = mapsAll();
  const key = PM.presetKey(header, t.part);
  const known = list.find((x) => x.key === key);
  if (pure(m) === pure('auto' in t ? t.auto : t.guess)) {
    if (known) mapsSave(PM.forgetPreset(list, key));
    return '';
  }
  const next = PM.rememberPreset(list, { header, part: t.part, target: m.target, mapping: m.mapping, at: today() });
  const kept = mapsSave(next);
  if (known && pure({ ...known, headerRow: 0 }) === pure({ ...m, headerRow: 0 })) return '';
  return `この見出しの列の対応を${known ? '新しくした' : '覚えた'}。${kept ? '' : '保存できないため、画面を閉じると忘れる。'}`;
};
const unmapped = ({ auto, ...t }) => ({ ...t, guess: auto });
// 忘れた対応を当てていた表は、元の推定に戻す
const mapsUndo = (key) => {
  mapsSave(PM.forgetPreset(mapsAll(), key));
  ui.imp = ui.imp.map((x) => {
    if (!x.data?.tables) return x;
    const hit = (t) => t.guess?.saved === key;
    return {
      ...x,
      map: Object.fromEntries(Object.entries(x.map || {}).filter(([k]) => !hit(x.data.tables[k]))),
      data: { ...x.data, tables: x.data.tables.map((t) => (hit(t) ? unmapped(t) : t)) },
    };
  });
  notice = { t: 'ok', text: '列の対応を忘れた。' };
  render();
};
const takeTable = ACT.impTable;
Object.assign(ACT, {
  impTable: (a) => {
    const [i, k] = a.split('.').map(Number);
    const x = ui.imp[i];
    const t = x.data.tables[k];
    const m = x.map?.[k] || t.guess;
    const before = state;
    takeTable(a);
    if (state === before) return;
    const text = mapsLearn(t, m);
    if (text && notice) {
      notice = { ...notice, text: `${notice.text}${text}` };
      toast();
    }
  },
  mapForget: (a) => {
    const [i, k] = a.split('.').map(Number);
    mapsUndo(ui.imp[i].data.tables[k].guess.saved);
  },
  mapDrop: (a) => mapsUndo(mapsAll()[Number(a)].key),
  mapExport: () => download('列の対応.json', JSON.stringify(PM.exportPresets(mapsAll()), null, 2), 'application/json'),
  impMaps: (a) => {
    const { maps } = ui.imp[a].data;
    mapsSave(PM.mergePresets(mapsAll(), maps));
    // すでに読んである表にも当てる
    const again = (x) => ({ ...x, data: withMaps({ ...x.data, tables: x.data.tables.map((t) => (t.guess?.saved ? unmapped(t) : t)) }) });
    ui.imp = ui.imp.filter((_, i) => i !== Number(a)).map((x) => (x.data?.tables ? again(x) : x));
    notice = { t: 'ok', text: `列の対応 ${maps.length}件を加えた。` };
    render();
  },
});
