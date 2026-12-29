// ---- 並べ替え、指摘の一括編集、入力の順番 ----
const setSort = (scope, key, dir) => {
  ui.sort = { ...ui.sort, [scope]: { key, dir } };
  render();
};
// 選んだ指摘は案件ごと。案件を替えたら空にする
const pickKeys = (keys) => {
  ui.sel = keys;
  render();
};
const bulkCard = (shownKeys, picked) =>
  card(
    '',
    html`<div class="row"><label class="pickf"><input type="checkbox" id="pick-all" data-pickall ${picked.length && picked.length === shownKeys.length ? new Raw('checked') : ''}>表示中をすべて選ぶ</label><span role="status">${picked.length}件を選択中</span></div>${
      picked.length
        ? html`<form data-form="bulk" class="filters" aria-label="選んだ指摘の一括編集"><label><span>一括: 担当</span><input id="bulk-assignee" name="assignee" placeholder="変えない"></label><label><span>一括: 期限</span><input type="date" id="bulk-due" name="due"></label><label><span>一括: 状況</span>${sel(html`id="bulk-status" name="status"`, [['', '変えない'], ...[...PROG, '採用'].map((x) => [x, x])], '')}</label><label><span>一括: 理由（却下・解消）</span><input id="bulk-note" name="note"></label><label><span>一括: 判断者（却下・解消）</span><input id="bulk-by" name="by"></label><div class="row"><button class="filled">まとめて変える</button></div></form>`
        : ''
    }`,
    { cls: 'noprint bulk' },
  );
FORM.bulk = (d) => {
  const g = (k) => String(d.get(k) || '').trim();
  // 選んだあと絞り込みで隠れた指摘は変えない
  const keys = new Set([...root.querySelectorAll('[data-pick]:checked')].map((x) => x.dataset.pick));
  const targets = res.findings.filter((f) => keys.has(f.key));
  const change = Object.fromEntries(['assignee', 'due', 'status'].map((k) => [k, g(k)]).filter(([, v]) => v));
  if (!targets.length || !Object.keys(change).length) {
    say('指摘を選び、担当・期限・状況のいずれかを入力する。', 'bad');
    return;
  }
  const closes = ['解消', '却下'].includes(change.status);
  // 確定・不明の所見は、状況を変えても判定に残るので、理由と判断者を求めない
  if (closes && targets.some((f) => !['確定', '不明'].includes(f.status))) {
    const miss = [
      ['note', '理由'],
      ['by', '判断者'],
    ].find(([k]) => !g(k));
    if (miss) {
      say(`${change.status}にするには${miss[1]}を入力する。`, 'bad');
      document.getElementById(`bulk-${miss[0]}`)?.focus();
      return;
    }
  }
  // AIの候補と、それ以外の所見では、選べる状況が違う
  const allows = (f) => (f.status === '候補（AI）' ? ['未対応', '採用', '却下'] : PROG).includes(change.status);
  let skipped = 0;
  const p = cur();
  const next = Object.fromEntries(
    targets.map((f) => {
      const { status, ...rest } = change;
      const ok = status && allows(f);
      if (status && !ok) skipped += 1;
      const judged = ok ? { status, basis: f.basis, ...(closes && g('note') ? { note: g('note'), by: g('by') } : {}) } : {};
      return [f.key, { ...(p.findingStatus?.[f.key] || {}), ...rest, ...judged }];
    }),
  );
  ui.sel = [];
  setProject(
    { ...p, findingStatus: { ...p.findingStatus, ...next } },
    `${targets.length}件をまとめて変えた。「元に戻す」で1回で戻せる。${skipped ? `${skipped}件は、状況「${change.status}」を選べない所見のため状況を変えていない。` : ''}`,
  );
};
const SAMPLE_IDS = ['PJ-LIB', 'PJ-LIB2', 'PJ-INV'];
const reportKey = `${KEY}:reported`;
const reported = () => {
  try {
    return JSON.parse(localStorage.getItem(reportKey)) || [];
  } catch {
    return [];
  }
};
// 案件データの中身から数える。手入力でも取込みでも同じ結果になる
const stepList = (p) => [
  ['version', '対象版', has(p.project.candidateVersion)],
  ['requirements', '要求', (p.requirements || []).some((x) => has(x.text))],
  ['requiredTests', '必須試験', (p.requiredTests || []).some((x) => has(x.testId))],
  ['testResults', '試験結果', (p.testResults || []).some((x) => has(x.testId) && has(x.status) && x.status !== 'notrun')],
  ['report', '報告書', reported().includes(p.project.id)],
];
const steps = () => {
  const p = cur();
  if (SAMPLE_IDS.includes(p.project.id)) return '';
  const l = stepList(p);
  const next = l.find((x) => !x[2]);
  if (!next) return '';
  return card(
    '入力の順番',
    html`<ol class="flow">${l.map(([k, label, done]) => html`<li class="${done ? 'fin' : ''}"><button type="button" class="${k === next[0] ? 'filled' : 'assist'}" data-act="step" data-arg="${k}" ${k === next[0] ? new Raw('aria-current="step"') : ''}>${label}</button><small>${done ? '済み' : k === next[0] ? '次に入力' : 'まだ'}</small></li>`)}</ol>`,
    { lead: `「${p.project.name}」は ${l.filter((x) => x[2]).length}／${l.length} 済み。次の入力先は「${next[1]}」。`, cls: 'noprint' },
  );
};
const showReport = V.report;
V.report = () => {
  const id = cur().project.id;
  try {
    if (!reported().includes(id)) localStorage.setItem(reportKey, JSON.stringify([...reported(), id]));
  } catch {
    /* 記録できなくても報告書は出す */
  }
  return showReport();
};
const addRow = ACT.rowAdd;
Object.assign(ACT, {
  sortBy: (a) => {
    const [scope, key] = a.split('|');
    const s = ui.sort?.[scope];
    if (s?.key !== key) setSort(scope, key, 1);
    else setSort(scope, s.dir > 0 ? key : '', -1);
  },
  fopen: (key) => {
    ui.fopen = ui.fopen?.includes(key) ? ui.fopen.filter((x) => x !== key) : [...(ui.fopen || []), key];
    render();
  },
  // 追加した空の行が絞り込みで隠れないようにする
  rowAdd: (a) => {
    ui.gq = { ...ui.gq, [a.split('|')[0].replace(/\./g, ':')]: '' };
    addRow(a);
  },
  step: (k) => {
    go(k === 'report' ? 'report' : 'data');
    if (k === 'report') return;
    if (k !== 'version') ui.open.add(`d-${k}`);
    // 画面の切替えは hashchange で起きるので、描き終えてから移る
    setTimeout(() => {
      render();
      const e = k === 'version' ? document.getElementById('f-project-candidateVersion') : document.querySelector(`#d-${k} > summary`);
      e?.scrollIntoView({ block: 'center' });
      e?.focus({ preventScroll: true });
    }, 50);
  },
});
root.addEventListener('change', (e) => {
  const t = e.target;
  const d = t.dataset;
  if (d.pick !== undefined) pickKeys([...(ui.sel || []).filter((k) => k !== d.pick), ...(t.checked ? [d.pick] : [])]);
  else if (d.pickall !== undefined) pickKeys(t.checked ? [...root.querySelectorAll('[data-pick]')].map((x) => x.dataset.pick) : []);
  else if (d.sort) setSort(d.sort, t.value, ui.sort?.[d.sort]?.dir || 1);
  else if (d.sortdir) setSort(d.sortdir, ui.sort?.[d.sortdir]?.key || '', Number(t.value));
});
// 絞り込みの語句が変わったら、先頭のページから見せる
root.addEventListener(
  'input',
  (e) => {
    const k = e.target.dataset.ui;
    if (k?.startsWith('gq.')) ui.page[k.slice(3).replace(/:/g, '.')] = 0;
  },
  true,
);
