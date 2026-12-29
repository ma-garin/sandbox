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
let res = null;
let notice = null;
let storageOk = true;
let hold = '';
const fresh = () => ({ v: SCHEMA, projects: makeSamples(CAT), current: 'PJ-LIB', cases: [] });
const usable = (p) => {
  try {
    IO.checkProject(p);
    E.analyze(p, CAT);
    return true;
  } catch {
    return false;
  }
};
function load() {
  let raw = null;
  try {
    raw = localStorage.getItem(KEY);
  } catch {
    storageOk = false;
  }
  if (!raw) return fresh();
  const retreat = (text) => {
    try {
      localStorage.setItem(`${KEY}:broken`, raw);
    } catch {
      /* 退避できなくても続ける */
    }
    notice = { t: 'bad', text: `${text}元のデータは「案件データ」の画面から保存できる。` };
  };
  try {
    const s = JSON.parse(raw);
    if (s.v !== SCHEMA || !Array.isArray(s.projects) || !s.projects.length) throw new Error('形式');
    const good = s.projects.filter(usable);
    if (!good.length) throw new Error('形式');
    if (good.length < s.projects.length) retreat(`${s.projects.length - good.length}案件を読めなかったため、残りの案件だけを表示した。`);
    const saved = Array.isArray(s.cases) ? s.cases : [];
    const cases = saved.filter((c) => {
      try {
        return !!c && typeof c === 'object' && !!E.analyze(good[0], CAT, [c]);
      } catch {
        return false;
      }
    });
    if (cases.length < saved.length) retreat(`${saved.length - cases.length}件の事例を読めなかったため、残りだけを使う。`);
    return { ...s, projects: good, current: good.some((p) => p.project.id === s.current) ? s.current : good[0].project.id, cases };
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
const save = () => {
  try {
    localStorage.setItem(KEY, JSON.stringify(state));
    storageOk = true;
  } catch {
    storageOk = false;
  }
};
const cur = () => state.projects.find((p) => p.project.id === state.current) || state.projects[0];
const analyzeNow = () => {
  res = { ...E.analyze(cur(), CAT, state.cases), catalogVersion: CAT.version };
};
function commit(next, message) {
  // 判定できないデータは保存しない
  const p = next.projects.find((x) => x.project.id === next.current);
  if (p && !usable(p)) {
    say('この内容では判定できないため、反映しなかった。', 'bad');
    return;
  }
  past = [...past.slice(-19), state];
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

