// ---- 状態 ----
let state;
let ui = {
  view: 'dash',
  open: new Set(),
  find: { sev: '', feature: '', status: '', q: '' },
  page: {},
  report: 'pmo',
  imp: [],
  ask: null,
  kb: '',
  nav: false,
};
let past = [];
let future = []; // 取り消した操作。やり直しに使う
let res = null;
let notice = null;
let storageOk = true;
let hold = '';
let era = 0; // 全消去のたびに進む。読込みや確認の途中で変わっていたら、続きを行わない
let erasing = false;
const fresh = () => ({ v: SCHEMA, projects: makeSamples(CAT), current: 'PJ-LIB', cases: [] });
// 判定は案件と事例が同じなら同じ結果になる。直前の2件を覚え、同じ内容を判定し直さない
let judged = [];
const read = new Map(); // 読み終えた行。画面の案件は行を書き換えず差し替えるので、同じ行は読み直さない
const judge = (p, cases) => {
  const old = judged.find((x) => x.p === p && x.cases === cases);
  if (old) return old.res;
  const r = { ...E.analyze(p, CAT, cases, read), catalogVersion: CAT.version, appVersion: `${APP.version}（識別値 ${APP.build}）` };
  judged = [{ p, cases, res: r }, ...judged].slice(0, 2);
  return r;
};
let folio = null;
const portfolioOf = (l) => {
  if (!folio || folio.l.length !== l.length || folio.l.some((p, i) => p !== l[i])) folio = { l, res: E.portfolio(l, CAT) };
  return folio.res;
};
// 変わっていない一覧と行は、調べ直さない
const checked = new WeakSet();
const checkedRows = new Map();
const newRows = (k, l) => {
  if (!checkedRows.has(k)) checkedRows.set(k, new WeakSet());
  return l.filter((x) => !isObject(x) || !checkedRows.get(k).has(x));
};
const isObject = (v) => v !== null && typeof v === 'object';
const checkShapes = (p) => {
  if (!isObject(p) || Array.isArray(p)) return IO.checkProject(p);
  const news = Object.entries(p)
    .filter(([k, v]) => k === 'project' || !isObject(v) || !checked.has(v))
    .map(([k, v]) => [k, Array.isArray(v) ? newRows(k, v) : v]);
  IO.checkProject(Object.fromEntries(news));
  for (const [k, v] of news) if (Array.isArray(v)) for (const x of v) if (isObject(x)) checkedRows.get(k).add(x);
  for (const v of Object.values(p)) if (isObject(v)) checked.add(v);
  return p;
};
const NONE = [];
const usable = (p, cases = NONE) => {
  try {
    checkShapes(p);
    judge(p, cases);
    return true;
  } catch {
    return false;
  }
};
// 読んだ保存内容を確かめる。raw は、使えない部分があるときに退避する元の文字列
function accept(s, raw) {
  const retreat = (text) => {
    let kept = false;
    try {
      localStorage.setItem(`${KEY}:broken`, typeof raw === 'function' ? raw() : raw);
      kept = true;
    } catch {
      ui.raw = typeof raw === 'function' ? raw() : raw; // 容量が足りないので、この画面を閉じるまで持つ
    }
    notice = {
      t: 'bad',
      text: `${text}${kept ? '元のデータは「案件データ」の画面から保存できる。' : '元のデータは、この画面を閉じる前に「案件データ」の画面から保存する。'}`,
    };
    ui.partial = true;
  };
  try {
    if (![1, SCHEMA].includes(s?.v) || !Array.isArray(s.projects) || !s.projects.length) throw new Error('形式');
    const good = s.projects.filter((p) => usable(p));
    if (!good.length) throw new Error('形式');
    if (good.length < s.projects.length) retreat(`${s.projects.length - good.length}案件を読めなかったため、残りの案件だけを表示した。`);
    const saved = Array.isArray(s.cases) ? s.cases : [];
    const { active } = judge(good[0], NONE);
    const cases = saved.filter((c) => {
      try {
        return isObject(c) && !!E.matchKnowledge(active, [...CAT.knowledge, c]);
      } catch {
        return false;
      }
    });
    if (cases.length < saved.length) retreat(`${saved.length - cases.length}件の事例を読めなかったため、残りだけを使う。`);
    const { rev, ...rest } = s;
    return {
      ...rest,
      v: SCHEMA,
      projects: good,
      current: good.some((p) => p.project.id === s.current) ? s.current : good[0].project.id,
      cases,
    };
  } catch {
    retreat('保存データを読めなかったため、標本の案件を表示した。');
    return fresh();
  }
}
// AIを実行できていない所見データか。実行できていれば、所見が0件でも結果として扱う
const aiRan = (j) => !has(j.status) || ['done', 'partial', '完了', '一部失敗'].includes(j.status) || j.findings.length > 0;
const aiEvidence = (f) =>
  [
    String(f.evidence || ''),
    ...[
      ['interpretation', 'AIの解釈'],
      ['cause', 'AIが考えた原因（仮説）'],
    ]
      .filter(([k]) => has(f[k]) && !String(f.evidence || '').includes(String(f[k])))
      .map(([k, l]) => `${l}: ${f[k]}`),
  ]
    .filter(has)
    .join('／');
const store = KEEP.createStore({
  key: KEY,
  name: 'aiddAssurance',
  onStatus: (x) => {
    storageOk = x.ok;
    keepNote();
  },
});
const save = () => store.save(state, past, future);
const cur = () => state.projects.find((p) => p.project.id === state.current) || state.projects[0];
const analyzeNow = () => {
  res = judge(cur(), state.cases);
};
function commit(next, message) {
  // ここまでの間に別のタブが保存していたら、その内容を消さないように、この操作を記録しない
  const had = state;
  const refuse = () => say('別のタブで更新されたため、いまの操作は記録していない。表示を新しくした。もう一度操作する。', 'bad');
  const wait = look(true);
  if (wait) {
    wait.then(refuse);
    return;
  }
  if (state !== had) {
    refuse();
    return;
  }
  // 判定できないデータは保存しない
  const p = next.projects.find((x) => x.project.id === next.current);
  if (p && !usable(p, next.cases)) {
    say('この内容では判定できないため、反映しなかった。', 'bad');
    return;
  }
  past = [...past.slice(-19), state];
  future = [];
  state = withHistory(state, next, '', message);
  save();
  analyzeNow();
  ui.sent = true;
  if (message) notice = { t: 'ok', text: message };
  render();
}
const setProject = (p, message) =>
  commit({ ...state, projects: state.projects.map((x) => (x.project.id === state.current ? p : x)), current: p.project.id }, message);
const setIn = (o, path, v) => {
  if (!path.length) return v;
  const [k, ...rest] = path;
  if (Array.isArray(o)) return o.map((x, i) => (i === Number(k) ? setIn(x, rest, v) : x));
  return { ...(o || {}), [k]: setIn(o?.[k], rest, v) };
};
const getIn = (o, path) => path.reduce((x, k) => x?.[k], o);
