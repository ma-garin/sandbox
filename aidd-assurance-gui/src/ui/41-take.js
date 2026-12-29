// ---- 取込み ----
async function takeFiles(files) {
  const out = [];
  const src = [];
  const at = era;
  for (const f of files) {
    const path = f.webkitRelativePath || f.name;
    if (/(^|\/)(node_modules|\.git|dist|build|\.venv|venv|__pycache__)\//.test(path)) continue;
    try {
      const d = await IO.readFile(path, new Uint8Array(await f.arrayBuffer()));
      if (d.kind === 'source') src.push({ path, text: d.text });
      else out.push({ name: path, data: withMaps(d) });
    } catch (e) {
      if (!(f.webkitRelativePath && e instanceof IO.ImportError))
        out.push({ name: path, error: e instanceof IO.ImportError ? e.message : 'ファイルを解釈できない。形式を確かめる。' });
    }
  }
  if (src.length) out.push({ name: `ソースコード ${src.length}ファイル`, data: { kind: 'source', scan: E.scanSource(src) } });
  if (at !== era) return;
  ui.imp = [...out, ...ui.imp];
  render();
  document.getElementById('main')?.focus?.({ preventScroll: true });
}
// 描き直せない間に別のタブで更新された案件。画面の行番号は、更新前のこの案件のもの
let shown = null;
// 古い画面のままの操作は実行せず、先に新しい内容を見せる
const stale = () => {
  if (!shown) return false;
  say('別のタブで更新されたため、表示を新しくした。内容を確かめて、もう一度操作する。', 'bad');
  return true;
};
const toast = () => {
  const t = root.querySelector('.toast');
  if (t && notice) {
    t.className = `toast on ${notice.t}`;
    t.textContent = notice.text;
  }
};
const relocate = (path, from, to) => {
  const out = [];
  let a = from;
  let b = to;
  const idOf = (x) => x?.id ?? x?.testId;
  for (const k of path) {
    if (!Array.isArray(a) || !Array.isArray(b)) {
      out.push(k);
      a = a?.[k];
      b = b?.[k];
      continue;
    }
    const row = a[k];
    const id = idOf(row);
    const like = (x) => (has(id) ? idOf(x) === id : JSON.stringify(x) === JSON.stringify(row));
    const j = like(b[k]) ? Number(k) : b.findIndex(like);
    if (j < 0) return null;
    out.push(j);
    a = row;
    b = b[j];
  }
  return out;
};
const mergeList = (old, add, mode, key) => {
  if (mode === 'replace') return add;
  const ks = new Set(add.map(key));
  return [...(old || []).filter((x) => !ks.has(key(x))), ...add];
};
const addResults = (items, mode) => {
  const p = cur();
  const asOf = p.project.asOf || '';
  const later = items.filter((r) => has(asOf) && String(r.at || '') > asOf).length;
  setProject(
    { ...p, testResults: mode === 'replace' ? items : [...(p.testResults || []), ...items] },
    `試験結果 ${items.length}件を取り込んだ。${later ? `基準日 ${asOf} より後の実行日が ${later}件ある。「案件データ」で基準日を直すまで確認待ちになる。` : ''}`,
  );
};

// 台帳の行が、その事例から作ったものか。利用者が加えた事例の番号は端末ごとに振るので、別の端末の案件では同じ番号が別の事例を指すことがある
const fromCase = (x, k) =>
  x?.caseId === k.id && (CAT.knowledge.some((c) => c.id === k.id) || x.title === k.title || (has(x.measure) && x.measure === k.measure));

// 事例の読込み。使えない行は理由を画面に残し、登録済みの事例は変えない
// 台帳が参照している事例の番号。元の事例を消した後も、別の事例に使わない
const usedCaseIds = (incoming = []) =>
  state.projects
    .flatMap((p) => [...(p.risks || []), ...(p.issues || [])])
    .filter((x) => has(x?.caseId) && !incoming.some((k) => k.id === x.caseId && k.title === x.title))
    .map((x) => x.caseId);
const addCases = ({ cases: read, refused }) => {
  // 同じ番号の事例が2件あるときは、台帳に登録した事例を先に入れて、番号を変えない
  const known = (k) =>
    state.projects.some((p) => [...(p.risks || []), ...(p.issues || [])].some((x) => x?.caseId === k.id && x.title === k.title));
  const cases = [...read.filter(known), ...read.filter((k) => !known(k))];
  const r = IO.mergeCases(
    state.cases,
    cases,
    CAT.knowledge.map((k) => k.id),
    usedCaseIds(cases),
  );
  ui.refused = refused;
  const l = [
    r.added ? `事例 ${r.added}件を加えた` : '',
    r.skipped ? `同じ内容の ${r.skipped}件は飛ばした` : '',
    r.moved ? `${r.moved}件は番号を付け直した` : '',
    refused.length ? `${refused.length}件は断った` : '',
  ].filter(Boolean);
  const text = l.length ? `${l.join('。')}。` : '事例の行がなかった。';
  if (r.added) commit({ ...state, cases: r.cases }, text);
  else say(text, refused.length ? 'bad' : 'warn');
};
const readCases = async (file) => {
  let d;
  const at = era;
  ui.refused = [];
  try {
    d = await IO.readFile(file.name, new Uint8Array(await file.arrayBuffer()));
  } catch (e) {
    say(`「${file.name}」を読み込めない。${e instanceof IO.ImportError ? e.message : '形式を確かめる。'}`, 'bad');
    return;
  }
  if (at !== era) return;
  if (d.kind !== 'cases') {
    say(`「${file.name}」は事例のファイルではない。形式（schema）が aidd-cases/1 のJSONを選ぶ。`, 'bad');
    return;
  }
  addCases(d);
};
