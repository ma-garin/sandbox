// ---- 描画 ----
const root = document.getElementById('app');
// 記入途中の欄（送信前の書式）は、描き直しても値を残す
const drafts = () =>
  [...root.querySelectorAll('[data-form] [id], input[id^="by-"]')]
    .filter((e) => 'value' in e && e.type !== 'submit')
    .map((e) => [e.id, e.value]);
const picks = () => [...root.querySelectorAll('input[name^="opt-"]:checked')].map((e) => [e.name, e.value]);
const clearForm = (sel1) =>
  root.querySelectorAll(sel1).forEach((e) => {
    if ('value' in e && e.tagName !== 'BUTTON' && !/^(checkbox|radio)$/.test(e.type)) e.value = '';
  });
// 保存できないことの警告。入力の途中でも出せるように、この欄だけを書き換える
const noteOf = () =>
  storageOk
    ? ''
    : html`<div class="error" role="alert"><p>ブラウザに保存できない。閉じる前に案件データを書き出す。</p>${btn('backup', '一括の控えを書き出す')}</div>`;
const keepNote = () => {
  const e = document.getElementById('keep-note');
  if (e && !!e.firstChild === storageOk) e.innerHTML = fmt(noteOf());
};
// 画面の作り直しは、行の多い案件で反映を遅くする。同じ画面の描き直しでは、前に描いた内容と比べて、変わった部品だけを入れ替える
let drawn = { at: '', dom: null }; // 前に描いた内容。画面に出した後に足した印や、入力中の値は含まない
const APART = '.toast,#keep-note'; // 描き直しを待たずに書き換える欄。毎回入れ替える
const UNIT = 'select,label,.paper'; // 中を分けずに、まとめて入れ替える部品
const bare = (e) => [...e.childNodes].every((n) => n.nodeType === 1 || (n.nodeType === 3 && !n.nodeValue.trim()));
const partsOf = (e) => [...e.children].filter((c) => !c.classList.contains('termhelp'));
const copyOf = (e) => document.importNode(e, true);
// 変わっていない部品も、作り直したときと同じく、確定していない入力と開閉を描いた内容に戻す。いま入力している欄だけは、消さずに残す
const FIELDS = 'input,textarea,select,details';
let typed = null;
root.addEventListener('input', (e) => (typed = e.target), true);
root.addEventListener('change', () => (typed = null), true);
const settle = (live, next) => {
  const pairs = [live, ...live.querySelectorAll(FIELDS)].filter((e) => e.matches(FIELDS));
  const to = [next, ...next.querySelectorAll(FIELDS)].filter((e) => e.matches(FIELDS));
  pairs.forEach((e, i) => {
    const n = to[i];
    if (e === typed && e === document.activeElement) return;
    if (e.tagName === 'DETAILS') {
      if (e.open !== n.open) e.open = n.open;
    } else if (e.tagName === 'SELECT') {
      if (e.selectedIndex !== n.selectedIndex) e.selectedIndex = n.selectedIndex;
    } else {
      if (e.checked !== n.checked) e.checked = n.checked;
      if (e.value !== n.value) e.value = n.value;
    }
  });
};
const patch = (live, old, next) => {
  if (old.isEqualNode(next)) {
    settle(live, next);
    return;
  }
  const [l, o, n] = [partsOf(live), [...old.children], [...next.children]];
  const same = live.tagName === next.tagName && n.length > 0 && o.length === n.length && l.length === n.length;
  if (!same || next.matches(UNIT) || !bare(old) || !bare(next)) {
    live.replaceWith(copyOf(next));
    return;
  }
  for (const { name } of [...old.attributes]) if (!next.hasAttribute(name)) live.removeAttribute(name);
  for (const { name, value } of next.attributes) if (old.getAttribute(name) !== value) live.setAttribute(name, value);
  if (live.tagName === 'DETAILS' && live.open !== next.open) live.open = next.open;
  l.forEach((e, i) => patch(e, o[i], n[i]));
};
const draw = (at, text) => {
  const t = document.createElement('template');
  t.innerHTML = text;
  const [dom, old, l] = [t.content, drawn.dom, partsOf(root)];
  const n = [...dom.children];
  if (drawn.at === at && old && old.children.length === n.length && l.length === n.length) {
    [...old.children].forEach((o, i) => patch(l[i], o, n[i]));
    root.querySelectorAll(APART).forEach((e) => e.replaceWith(copyOf(dom.querySelector(e.matches('.toast') ? '.toast' : '#keep-note'))));
  } else root.replaceChildren(copyOf(dom));
  drawn = { at, dom };
};
function render() {
  if (ui.wait || !state) return;
  if (hold) {
    ui.due = true;
    clearTimeout(render.w);
    render.w = setTimeout(() => {
      if (ui.due && hold === 'press') {
        hold = '';
        render();
      }
    }, 1500);
    return;
  }
  ui.due = false;
  shown = null;
  const at = `${ui.view}|${state.current}`;
  // 画面を移っても、書きかけの内容は案件と画面ごとに残す
  if (render.at && render.at !== at) ui.kept = { ...ui.kept, [render.at]: [drafts(), picks()] };
  const keep = render.at === at ? [drafts(), picks()] : ui.kept?.[at] || [[], []];
  render.at = at;
  // 対象版と条件は案件ごとに違うので、案件を替えたら入れ直す
  if (ui.impAt !== state.current) {
    ui.impAt = state.current;
    ui.imp = ui.imp.map(({ base, ...x }) => x);
  }
  // 開閉の通知は少し遅れて届くので、届く前に描き直すときは、いまの開閉を先に覚える
  root.querySelectorAll('details[id]').forEach((d) => d.open !== render.open?.get(d) && ui.open[d.open ? 'add' : 'delete'](d.id));
  const a = document.activeElement;
  const key =
    a && a !== document.body
      ? a.id
        ? `#${CSS.escape(a.id)}`
        : a.dataset?.find
          ? `[data-find="${CSS.escape(a.dataset.find)}"][data-k="${a.dataset.k}"]`
          : a.dataset?.act
            ? `[data-act="${a.dataset.act}"][data-arg="${CSS.escape(a.dataset.arg || '')}"]`
            : a.dataset?.gate
              ? `[data-gate="${a.dataset.gate}"][data-k="${a.dataset.k}"]`
              : a.dataset?.ctrl
                ? `[data-ctrl="${a.dataset.ctrl}"][data-k="${a.dataset.k}"]`
                : a.dataset?.harn
                  ? `[data-harn="${a.dataset.harn}"][data-k="${a.dataset.k}"]`
                  : ''
      : '';
  const pos = a?.selectionStart;
  const end = a?.selectionEnd;
  const y = window.scrollY;
  let body;
  try {
    body = V[ui.view]();
  } catch (e) {
    console.error(e);
    body = html`<section class="card"><h2>この画面を表示できない</h2><p>入力データの形式を確かめる。詳細: ${e.message}</p>${btn('go', '案件データを開く', { arg: 'data' })}</section>`;
  }
  const p = cur();
  document.title = `${titleOf(ui.view)}｜AI開発 品質保証PMO`;
  draw(
    at,
    html`<header class="top"><button type="button" class="menu" data-act="nav" aria-expanded="${String(ui.nav)}" aria-controls="nav" aria-label="メニュー">☰</button><a class="brand" href="#dash">AI開発 品質保証PMO</a><label class="pick"><span>案件</span><select id="project" data-ui="project">${state.projects.map((x) => html`<option value="${x.project.id}" ${x.project.id === state.current ? new Raw('selected') : ''}>${x.project.name}</option>`)}</select></label>${btn('undo', '元に戻す', { off: !past.length, cls: 'text', id: 'undo' })}${btn('redo', 'やり直す', { off: !future.length, cls: 'text', id: 'redo' })}</header>
  <nav id="nav" class="${ui.nav ? 'open' : ''}" aria-label="機能">${NAV.map(([g, l]) => html`<h2>${g}</h2>${l.map(([k, t]) => html`<a href="#${k}" ${ui.view === k ? new Raw('aria-current="page"') : ''}>${t}${k === 'findings' && res.counts.Critical ? html`<b>${res.counts.Critical}</b>` : ''}</a>`)}`)}<p class="ver" data-testid="version">版 ${APP.version}<br>識別値 ${APP.build}</p></nav>${ui.nav ? html`<div class="scrim" data-act="nav"></div>` : ''}
  <main id="main" tabindex="-1"><div class="head"><h1>${titleOf(ui.view)}</h1>${ui.view === 'dash' ? '' : html`<p>${p.project.name}　対象版 ${p.project.candidateVersion || '未入力'}　基準日 ${p.project.asOf || '未入力'}</p>`}</div><div id="keep-note" class="noprint">${noteOf()}</div>${body}</main>
  <div class="toast ${notice ? `on ${notice.t}` : ''}" role="status">${notice?.text || ''}</div>`.s,
  );
  render.open = new Map([...root.querySelectorAll('details[id]')].map((d) => [d, d.open]));
  mark();
  for (const [id, v] of keep[0]) {
    const e = document.getElementById(id);
    if (e && has(v)) e.value = v;
  }
  for (const [name, v] of keep[1]) {
    const e = [...root.querySelectorAll(`input[name="${CSS.escape(name)}"]`)].find((x) => x.value === v);
    if (e) e.checked = true;
  }
  if (ui.gone) {
    // 削除の後は、続けて押したEnterで次の行まで消えないように、ボタンではなく行か一覧に焦点を置く
    const near =
      root.querySelector(ui.gone.sel)?.closest('tr') ||
      (ui.gone.box && document.getElementById(ui.gone.box)?.querySelector('.grid')) ||
      document.getElementById('main');
    near.tabIndex = -1;
    near.focus({ preventScroll: true });
    ui.gone = null;
  } else if (key) {
    const e = root.querySelector(key);
    if (e) {
      e.focus({ preventScroll: true });
      if (pos !== null && pos !== undefined && e.setSelectionRange && e.type === 'text')
        try {
          e.setSelectionRange(pos, end ?? pos);
        } catch {
          /* 選択範囲を持たない欄 */
        }
    }
  }
  window.scrollTo(0, y);
  // 変更が画面に出てから、保存を始める。裏にあって画面に出ない間は、保存先が時間で始める
  if (store.status.pending) requestAnimationFrame(() => setTimeout(() => store.status.pending && store.flush(), 0));
  if (notice) {
    const m = notice;
    clearTimeout(render.t);
    render.t = setTimeout(() => {
      if (notice === m) {
        notice = null;
        const t = root.querySelector('.toast');
        if (t) t.className = 'toast';
      }
    }, 6000);
  }
}
const say = (text, t = 'ok') => {
  notice = { t, text };
  render();
};
const route = () => {
  const v = location.hash.slice(1);
  if (V[v]) {
    if (ui.view === 'knowledge' && v !== 'knowledge') ui.refused = [];
    ui.view = v;
    ui.nav = false;
    render();
    window.scrollTo(0, 0);
    document.getElementById('main')?.focus({ preventScroll: true });
  }
};
const go = (v) => {
  if (location.hash === `#${v}`) route();
  else location.hash = v;
};
