// ---- 一括の控え・やり直し・全消去 ----
const BACKUP = 'aidd-backup/1';
const SELF = [KEY, `${KEY}:undo`];
const mb = (x) => (x < 1048576 ? `${Math.max(1, Math.round(x / 1024)).toLocaleString('ja-JP')}KB` : `${(x / 1048576).toFixed(1)}MB`);
// 案件・事例のほかに、このツールが端末に残した設定
const settings = () => {
  let kept = [];
  try {
    kept = Object.keys(localStorage);
  } catch {
    /* 使えない保存先には、何も残っていない */
  }
  return Object.fromEntries(
    [...new Set([...kept, ...prefMemory.keys()])]
      .filter((k) => k.startsWith('aiddAssurance:') && !SELF.includes(k))
      .map((k) => [k, readPref(k)]),
  );
};
const keepCard = () => {
  // 数えるのに全件を読むので、入力が続いている間は待つ
  clearTimeout(showUsage.t);
  showUsage.t = setTimeout(showUsage, 400);
  return card(
    '保存と控え',
    html`<p id="usage" aria-live="off">${ui.usage || '使用量を調べている。'}</p>
      <div class="row">${btn('backup', '一括の控えを書き出す')}<label class="tonal file"><input type="file" id="backup-file" accept=".json" aria-label="一括の控えから戻す">一括の控えから戻す</label>${btn('wipe', '全データを消去', { cls: 'text' })}</div>`,
    { lead: '控えには、全案件・事例・設定が1つのファイルに入る。保存先はこのブラウザだけなので、定期的に書き出して別の場所に置く。' },
  );
};
const showUsage = async () => {
  if (store.status.pending) await store.flush();
  const u = await store.usage();
  const where = { both: 'ブラウザ内（2か所）', local: 'ブラウザ内', idb: 'ブラウザ内（大容量の保存先）' }[u.where] || 'まだ保存していない';
  const rows = state.projects.reduce((s, p) => s + KEEP.rowsOf(p), 0);
  ui.usage = `使用量 ${mb(u.used)}${u.quota ? `（上限のめやす ${mb(u.quota)}、${((u.used / u.quota) * 100).toFixed(1)}%）` : ''}。案件 ${n(state.projects.length)}件、合計 ${n(rows)}行、事例 ${n(state.cases.length)}件。保存先: ${where}。保存形式 ${SCHEMA}。`;
  const e = document.getElementById('usage');
  if (e) e.textContent = ui.usage;
};
const backupOf = () => {
  const body = JSON.stringify({ state, settings: settings() });
  return `{"schema":"${BACKUP}","app":${JSON.stringify(APP)},"savedAt":"${now()}","count":${JSON.stringify({ projects: state.projects.length, cases: state.cases.length })},"mark":"${KEEP.mark(body)}","body":${body}}\n`;
};
// 1件でも読めない案件があれば、何も変えずに理由を返す
const readBackup = (text) => {
  let j;
  try {
    j = JSON.parse(text);
  } catch {
    throw new Error('JSONとして読めない。');
  }
  if (j?.schema !== BACKUP) throw new Error(`一括の控えではない。形式（schema）が ${BACKUP} のJSONを選ぶ。`);
  const s = j.body?.state;
  if (!Array.isArray(s?.projects) || !s.projects.length || !Array.isArray(s.cases)) throw new Error('案件か事例の一覧がない。');
  if (KEEP.mark(JSON.stringify(j.body)) !== j.mark) throw new Error('書き出した後に内容が変わっているか、途中で欠けている。');
  const bad = s.projects.find((p) => !usable(p, s.cases));
  if (bad) throw new Error(`「${bad?.project?.name || '名前のない案件'}」を判定できない。`);
  return j;
};
const restoreFrom = async (file) => {
  try {
    const j = readBackup(await file.text());
    const s = j.body.state;
    const yes = await confirmBox(
      '一括の控えから戻す',
      `${j.savedAt} の控え（案件 ${s.projects.length}件、事例 ${s.cases.length}件）に置き換える。いまの案件 ${state.projects.length}件と事例 ${state.cases.length}件は、直後なら「元に戻す」で戻せる。`,
      '置き換える',
    );
    if (yes) {
      for (const [k, v] of Object.entries(j.body.settings || {}))
        if (k.startsWith('aiddAssurance:') && !SELF.includes(k) && typeof v === 'string') writePref(k, v);
      const current = s.projects.some((p) => p.project.id === s.current) ? s.current : s.projects[0].project.id;
      commit({ ...s, v: SCHEMA, current }, `一括の控えから、案件 ${s.projects.length}件と事例 ${s.cases.length}件を戻した。`);
    } else render();
  } catch (e) {
    say(`「${file.name}」から戻せない。${e.message}いまのデータは変えていない。`, 'bad');
  }
  const input = document.getElementById('backup-file');
  if (input) input.value = '';
};
// 画面が覚えている内容を、書きかけも含めて初めの状態に戻す
const forget = () => {
  era += 1;
  store.cancel(true);
  past = [];
  future = [];
  judged = [];
  shown = null;
  hold = '';
  prefMemory.clear();
  render.at = null;
  // 書きかけの欄を取り除くと、ブラウザがその場で確定の知らせを出す。消した内容を保存し直さないように、先に状態を替え、知らせも受けない
  state = fresh();
  erasing = true;
  root.replaceChildren();
  erasing = false;
  ui = {
    view: ui.view,
    open: new Set(),
    find: { sev: '', feature: '', status: '', q: '' },
    page: {},
    report: 'pmo',
    imp: [],
    ask: null,
    kb: '',
    nav: false,
  };
  analyzeNow();
};
for (const ev of ['input', 'change', 'click', 'submit', 'focusout', 'compositionend'])
  window.addEventListener(
    ev,
    (e) => {
      if (erasing) e.stopImmediatePropagation();
    },
    true,
  );
Object.assign(ACT, {
  backup: () => download(`aidd-backup_${today()}.json`, backupOf(), 'application/json'),
  redo: async () => {
    const next = future[0];
    if (!next) return;
    // いま開いていない案件の内容が変わるときは、どの案件かを示して確かめる
    const other = next.projects.find(
      (p) => !state.projects.includes(p) && p.project.id !== state.current && state.projects.some((q) => q.project.id === p.project.id),
    );
    if (
      other &&
      !(await confirmBox(
        '別の案件の操作をやり直す',
        `やり直す操作は、いま開いている案件ではなく「${other.project.name}」のもの。表示も切り替わる。`,
        'やり直す',
      ))
    )
      return;
    if (future[0] !== next) return;
    past = [...past.slice(-19), state];
    state = withHistory(state, next, 'やり直し', '作成をやり直した');
    future = future.slice(1);
    save();
    analyzeNow();
    say('取り消した操作をやり直した。');
  },
  wipe: async () => {
    if (
      !(await confirmBox(
        '全データを消去',
        `このブラウザに残した案件 ${state.projects.length}件、事例 ${state.cases.length}件、設定、取消しの履歴、読めなかった保存データをすべて消す。元に戻せない。書き出したファイルは消えない。`,
        '全データを消去',
      ))
    )
      return;
    forget();
    const left = await store.wipe();
    if (left.length) say('一部のデータを消せなかった。ほかのタブを閉じて、もう一度消去する。', 'bad');
    else say('全データを消去した。標本の案件を表示している。');
  },
});
