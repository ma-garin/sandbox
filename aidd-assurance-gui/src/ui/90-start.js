// ボタンを押している間に描き直すと、押した部品が消えてクリックが届かない。指を離すまで待つ
document.addEventListener(
  'pointerdown',
  (e) => {
    ui.typing = null;
    hold = e.target.closest?.('select') ? 'select' : 'press';
  },
  true,
);
const release = () =>
  setTimeout(() => {
    hold = '';
    if (ui.due) render();
  }, 0);
for (const ev of ['pointerup', 'pointercancel'])
  document.addEventListener(
    ev,
    () => {
      if (hold === 'press') release();
    },
    true,
  );
document.addEventListener(
  'click',
  () => {
    if (hold === 'press') hold = '';
  },
  true,
);
document.addEventListener(
  'keydown',
  (e) => {
    ui.typing = e.target.type === 'date' ? e.target : null;
  },
  true,
);
document.addEventListener(
  'focusout',
  () => {
    if (hold === 'select' || hold === 'date') release();
  },
  true,
);
root.addEventListener('click', (e) => {
  const b = e.target.closest('[data-act]');
  if (!b || b.disabled) return;
  if (b.tagName === 'A') e.preventDefault();
  const wait = look(true);
  if (wait) {
    wait.then(() => {
      if (!stale() && b.isConnected) b.click();
    });
    return;
  }
  if (stale() || !b.isConnected) return;
  const { act, arg } = b.dataset;
  ui.gone = ['rowDel', 'caseDel', 'impDrop'].includes(act)
    ? { sel: act === 'rowDel' ? `[data-act="rowDel"][data-arg="${CSS.escape(arg)}"]` : 'main', box: b.closest('details')?.id }
    : null;
  ACT[act]?.(arg);
});
root.addEventListener('submit', (e) => {
  e.preventDefault();
  const f = e.target.dataset.form;
  if (!FORM[f]) return;
  const wait = look(true);
  if (wait) {
    wait.then(() => {
      if (!stale() && e.target.isConnected) e.target.requestSubmit();
    });
    return;
  }
  if (stale() || !e.target.isConnected) return;
  notice = null;
  FORM[f](new FormData(e.target));
  if (f !== 'ask' && notice?.t !== 'bad') clearForm(`[data-form="${f}"] [id]`);
});
root.addEventListener(
  'toggle',
  (e) => {
    if (e.target.tagName === 'DETAILS') ui.open[e.target.open ? 'add' : 'delete'](e.target.id);
  },
  true,
);
root.addEventListener('input', (e) => {
  const k = e.target.dataset.ui;
  if (e.isComposing || e.target.tagName !== 'INPUT' || !k) return;
  ui = setIn(ui, k.split('.'), e.target.value);
  render();
});
root.addEventListener('compositionend', (e) => {
  const k = e.target.dataset.ui;
  if (k && e.target.tagName === 'INPUT') {
    ui = setIn(ui, k.split('.'), e.target.value);
    render();
  }
});
root.addEventListener('change', function changed(e) {
  const t = e.target;
  const wait = look(true);
  if (wait) {
    wait.then(() => changed(e));
    return;
  }
  if (!t.isConnected) return;
  const d = t.dataset;
  const p = cur();
  // 次の欄へ移る操作を終えてから描き直す
  const later = (f) => {
    ui.wait = true;
    try {
      f();
    } finally {
      ui.wait = false;
    }
    setTimeout(render, 0);
  };
  if (t.tagName === 'SELECT') hold = '';
  if (t.type === 'date' && ui.typing === t) hold = 'date';
  if (t.id === 'backup-file') {
    if (t.files[0]) restoreFrom(t.files[0]);
    return;
  }
  if (t.id === 'cases-file') {
    const f = t.files[0];
    if (f) readCases(f);
    return;
  }
  if (t.id === 'files' || t.id === 'folder') {
    takeFiles([...t.files]);
    return;
  }
  if (/^cand-/.test(t.name || '')) {
    const j = Number(t.value);
    ui.imp = ui.imp.map((x, i) =>
      i === Number(t.name.slice(5)) ? { ...x, off: [...(x.off || []).filter((v) => v !== j), ...(t.checked ? [] : [j])] } : x,
    );
    return;
  }
  // 番号で行が決まる記録の文は、そのまま残す。選択は、新しい内容を見てからやり直してもらう
  if ((d.find || d.gate || d.harn || d.ctrl) && shown && t.tagName === 'SELECT') {
    later(stale);
    return;
  }
  if (d.ui === 'project') {
    state = { ...state, current: t.value };
    save();
    analyzeNow();
    ui.ask = null;
    ui.page = {};
    later(render);
    return;
  }
  if (d.ui && t.tagName === 'SELECT') {
    ui = setIn(ui, d.ui.split('.'), t.value);
    later(render);
    return;
  }
  if (d.path) {
    const v = parse(t.value, d.type);
    const mark = {
      'release.testedHash': 'hashVersion',
      'release.reviewedHash': 'hashVersion',
      'release.deliverHash': 'hashVersion',
      'release.rollbackTested': 'rollbackVersion',
    }[d.path];
    if (v === BAD) {
      later(() => say(`読み取れないため、元の値に戻した。${HINT[d.type]}`, 'bad'));
      return;
    }
    later(() => {
      const path = shown ? relocate(d.path.split('.'), shown, cur()) : d.path.split('.');
      if (!path || (shown && shown.project.id !== cur().project.id)) {
        shown = null;
        say('別のタブでこの行が消えた。いまの入力は記録していない。', 'bad');
        render();
        return;
      }
      if (path.length === 3 && path[0] === 'people' && path[2] === 'id' && ui.assess?.person && getIn(cur(), path) === ui.assess.person)
        ui.assess = { ...ui.assess, person: has(v) ? v : '（IDを空欄にした要員）' };
      // 選ばずに始めた診断も、途中で別の人や役割へ替わらないように固定する
      if (path[0] === 'people' && path[2] === 'assess')
        ui.assess = { ...ui.assess, person: getIn(cur(), ['people', path[1], 'id']), role: path[3] };
      const q = setIn(cur(), path, v);
      setProject(mark ? setIn(q, ['release', mark], q.project.candidateVersion || '') : q);
    });
    return;
  }
  if (d.find) {
    later(() => {
      const q = cur();
      setProject({
        ...q,
        findingStatus: {
          ...q.findingStatus,
          [d.find]: {
            ...(q.findingStatus?.[d.find] || {}),
            [d.k]: t.value,
            ...(['status', 'note', 'by'].includes(d.k) ? { basis: res.findings.find((f) => f.key === d.find)?.basis ?? '' } : {}),
          },
        },
      });
    });
    return;
  }
  if (d.gate) {
    later(() => {
      const q = cur();
      setProject({
        ...q,
        gates: {
          ...q.gates,
          [d.gate]: {
            ...(q.gates?.[d.gate] || {}),
            [d.k]: t.value,
            ...(d.k === 'state' ? { version: q.project.candidateVersion || '' } : {}),
          },
        },
      });
    });
    return;
  }
  if (d.harn) {
    later(() => {
      const q = cur();
      setProject({ ...q, harness: { ...q.harness, [d.harn]: { ...(q.harness?.[d.harn] || {}), [d.k]: t.value } } });
    });
    return;
  }
  if (d.ctrl) {
    const l = p.controls || [];
    const has1 = l.some((c) => c.area === d.ctrl);
    later(() =>
      setProject({
        ...cur(),
        controls: has1 ? l.map((c) => (c.area === d.ctrl ? { ...c, [d.k]: t.value } : c)) : [...l, { area: d.ctrl, [d.k]: t.value }],
      }),
    );
    return;
  }
  if (d.imp !== undefined) {
    const i = Number(d.imp);
    ui.imp = ui.imp.map((x, j) => (j === i ? { ...x, base: { ...baseOf(i), [d.k]: t.value } } : x));
    later(render);
    return;
  }
  if (d.map) {
    const [i, k] = d.map.split('.').map(Number);
    const x = ui.imp[i];
    const tb = x.data.tables[k];
    const m = x.map?.[k] || tb.guess || { target: '', headerRow: 0, mapping: {} };
    let nx;
    if (d.k === 'target')
      nx = {
        ...m,
        target: t.value,
        choices: undefined,
        rivals: undefined,
        ...(t.value ? IO.guessColumns(tb.rows, m.headerRow, t.value) : { mapping: {} }),
      };
    else if (d.k === 'headerRow')
      nx = {
        ...m,
        headerRow: Number(t.value),
        choices: undefined,
        ...(m.target ? IO.guessColumns(tb.rows, Number(t.value), m.target) : { mapping: {} }),
      };
    else {
      const mp = { ...m.mapping, [d.k]: Number(t.value) };
      if (t.value === '') delete mp[d.k];
      nx = { ...m, mapping: mp };
    }
    ui.imp = ui.imp.map((y, j) => (j === i ? { ...y, map: { ...y.map, [k]: nx } } : y));
    later(render);
  }
});
for (const ev of ['dragover', 'dragleave', 'drop'])
  document.addEventListener(ev, (e) => {
    if (![...(e.dataTransfer?.types || [])].includes('Files')) return;
    e.preventDefault();
    document.getElementById('drop')?.classList.toggle('over', ev === 'dragover');
    if (ev === 'drop') {
      if (ui.view !== 'import') {
        ui.view = 'import';
        history.replaceState(null, '', '#import');
      }
      takeFiles([...e.dataTransfer.files]);
    }
  });
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && ui.nav) {
    ui.nav = false;
    render();
  }
});
window.addEventListener('hashchange', route);
// 別のタブで保存された内容に替える
// live は、利用者の操作の途中。描き直さずに知らせ、古い画面のままの操作として扱わせる
const adopt = (next, raw, live) => {
  const same = (x) => JSON.stringify([x.projects, x.cases]);
  if (same(next) === same(state)) return;
  const at = state.current;
  const before = cur();
  store.cancel();
  state = accept(next, raw);
  if (state.projects.some((p) => p.project.id === at)) state = { ...state, current: at };
  past = [];
  future = [];
  analyzeNow();
  notice = { t: 'ok', text: '別のタブで更新された内容を読み込んだ。' };
  const a = document.activeElement;
  if (live || (a && 'defaultValue' in a && a.value !== a.defaultValue)) {
    shown = shown || before;
    notice = { t: 'bad', text: '別のタブで更新された。いまの表示は更新前のもの。入力を終えると新しくなる。' };
    toast();
  } else render();
};
const receive = (value, live) => {
  if (!value) {
    // 別のタブで全消去された。残っている内容を保存し直さない
    forget();
    say('別のタブで全データが消去された。', 'warn');
    return undefined;
  }
  let next;
  try {
    next = JSON.parse(value);
  } catch {
    return undefined;
  }
  if (next?.store !== 'idb') {
    store.see(next?.rev);
    adopt(next, value, live);
    return undefined;
  }
  if (next.rev <= store.rev()) return undefined;
  const at = era;
  return store
    .readDb()
    .then((got) => {
      if (at !== era || !got || got.rev <= store.rev()) return;
      store.see(got.rev);
      adopt(got.state, () => JSON.stringify(got.state), live);
    })
    .catch(() => at === era && say('別のタブで更新された内容を読み込めない。このタブを開き直す。', 'bad'));
};
// 通知（storage イベント）が届かないブラウザでも気付けるように、操作の直前と画面に戻ったときに自分で確かめる。
// 大きいデータは読み終わるまで待つので、そのときだけ Promise を返す
const look = (live = false) => {
  if (!state) return undefined;
  const x = store.peek();
  return x === undefined ? undefined : receive(x, live);
};
// 何も操作しなくても気付くように、表に出ている間は定期的にも確かめる。通知が一度でも届けば、このブラウザでは要らないので止める
let watch = 0;
const patrol = () => {
  if (!document.hidden) look();
  watch = setTimeout(patrol, store.size() > 200000 ? 1000 : 100);
};
window.addEventListener('storage', (e) => {
  if (e.isTrusted) clearTimeout(watch);
  if (!state || (e.key !== KEY && e.key !== null)) return;
  store.heard(e.newValue);
  receive(e.newValue, false);
});
window.addEventListener('focus', () => look());
document.addEventListener('visibilitychange', () => {
  if (!document.hidden) look();
});
// 保存が終わっていないか、保存できていないときだけ、閉じる前に確かめる
window.addEventListener('beforeunload', (e) => {
  if (store.status.ok && (!store.status.pending || store.status.mirrored)) return;
  store.flush();
  e.preventDefault();
  e.returnValue = '';
});
document.addEventListener('visibilitychange', () => {
  if (document.hidden && store.status.pending) store.flush();
});
window.addEventListener('error', (e) => {
  notice = { t: 'bad', text: `処理に失敗した。直前の操作は反映されていない可能性がある（${e.message}）。` };
  toast();
});
const start = async () => {
  const got = await store.load();
  const next = !got ? fresh() : got.state ? accept(got.state, got.raw || (() => JSON.stringify(got.state))) : accept(null, got.raw);
  if (got?.from === 'idb' && got.raw) {
    try {
      localStorage.setItem(`${KEY}:broken`, got.raw);
    } catch {
      /* 新しい方の内容は読めているので続ける */
    }
  }
  const fine = (l) => (ui.partial ? [] : l.filter((s) => s.projects.length && s.projects.every(isObject)));
  past = fine(got?.past || []);
  future = fine(got?.future || []);
  state = next;
  analyzeNow();
  if (V[location.hash.slice(1)]) ui.view = location.hash.slice(1);
  render();
  // 旧い形式は、全件を読めたときだけ、その場で新しい形式と保存先へ移す
  const at = era;
  if (got?.from === 'old' && !ui.partial && !look() && at === era) save();
  patrol();
};
start().catch((e) => {
  root.innerHTML =
    html`<main><div class="card error" role="alert"><p>画面を開けない。このファイルを開き直す。詳細: ${e.message}</p><p data-rescue>開き直しても直らないときは、保存データを一括の控えとして書き出す。</p>${btn('rescue', '保存データを書き出す')}</div></main>`.s;
});
