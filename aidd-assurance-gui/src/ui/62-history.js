// ---- 版と変更履歴 ----
const WHO_KEY = 'aiddAssurance:editor';
// 変更者の名前は端末に残す。保存できない環境では、開いている間だけ覚える
let editorName = '';
try {
  editorName = localStorage.getItem(WHO_KEY) || '';
} catch {
  /* 保存できない環境 */
}
const editorOf = () => editorName || HIST.NO_NAME;
const stampNow = () => `${now()}:${pad(new Date().getSeconds())}`;
// commit・元に戻す・やり直すから呼ぶ。変わった項目を案件の履歴に加える
const withHistory = (from, to, via = '', note = '') => HIST.record(from, to, { at: stampNow(), by: editorName, via, note });
let ahead = null; // やり直しの行き先。取り消したあとに別の変更をすると使えない
const canRedo = () => !!ahead?.list.length && ahead.projects === state.projects && ahead.cases === state.cases;
const setAhead = (list) => {
  ahead = { list, projects: state.projects, cases: state.cases };
};
// 元に戻すときの新しい状態。戻す前の状態をやり直し用に残し、取消しを履歴に加える
const rewind = (last) => {
  const list = [...(canRedo() ? ahead.list : []), state];
  state = withHistory(state, last, '取消し', '削除を取り消した');
  setAhead(list);
  return state;
};
const LIST_NAMES = {
  findingStatus: '指摘',
  gates: '関門',
  harness: 'ハーネス',
  controls: '管理対象',
  diagnosis: '診断',
  decisionLog: '決定の記録',
  requiredBaseline: '必須一覧の確定',
  evidence: '証跡',
  meetings: '会議',
  snapshots: '版',
  sourceFindings: 'ソース走査の指摘',
  aiFindings: 'AIの所見',
  aiBrief: 'AIの要約',
  project: '案件',
  homework: '宿題',
};
const FIELD_NAMES = {
  status: '状況',
  assignee: '担当',
  due: '期限',
  note: '理由・根拠',
  by: '記入者・判断者',
  state: '状態',
  version: '対象版',
  answers: '回答',
  mode: '設問の範囲',
  decisions: '決定',
  decision: '決裁',
  homework: '宿題',
  attendees: '出席者',
  agenda: '議題',
  date: '日付',
  done: '完了',
  check: '照合',
  result: '結果',
  name: '名前',
  size: '大きさ',
  evidence: '根拠',
  owner: '担当',
  title: '件名',
  at: '日時',
  items: '一覧',
  log: '記録',
};
const FORM_NAMES = Object.fromEntries(Object.values(F).flatMap(([, l]) => l.map(([k, t]) => [k, t])));
// 履歴に残した項目の場所を、画面の言葉にする
const placeOf = (path) => {
  const l = (Array.isArray(path) ? path : []).map((x) => String(x ?? '不明'));
  if (FORM_NAMES[l.join('.')]) return FORM_NAMES[l.join('.')];
  const k = [2, 1].find((x) => Object.hasOwn(L, l.slice(0, x).join('.')));
  const head = k ? L[l.slice(0, k).join('.')][0] : LIST_NAMES[l[0]] || l[0] || '';
  const [id, ...rest] = l.slice(k || 1);
  const cols = k ? Object.fromEntries(L[l.slice(0, k).join('.')][1]) : {};
  const field1 = cols[rest.join('.')] || rest.map((x) => FIELD_NAMES[x] || x).join(' ');
  const alone = !rest.length && Object.hasOwn(FIELD_NAMES, id ?? '') ? FIELD_NAMES[id] : id;
  return [head, alone, field1].filter(has).join(' ');
};
const valueOf = (e, k) => {
  const p = Array.isArray(e.path) ? e.path : [];
  const v = e[k];
  return String(
    (p[0] === 'gates' && p[2] === 'state' && STATE[v]) || optionLabel(p[0], p.slice(2).join('.'), v) || (has(v) ? cell(v) : '空欄'),
  );
};
const judgeMoved = (c) => c.judge.filter((x) => x.changed);
const changeSummary = (c) =>
  html`<div class="stats">${stat('新規の指摘', c.added.length, '', c.added.some((f) => f.severity === 'Critical') ? 'bad' : c.added.length ? 'warn' : '')}${stat('解消した指摘', c.gone.length)}${stat('継続中の指摘', c.kept)}</div>
  ${table(
    ['判定', '前回', '今回'],
    judgeMoved(c).map((x) => [x.label, x.from, x.to]),
    { empty: `判定の変化はない（${c.judge[0].to}）` },
  )}`;
const LOG_PAGE = 50;
V.history = () => {
  const p = cur();
  const c = HIST.changesOf(p, res, stampNow());
  const vs = [...HIST.versionsOf(p)].reverse();
  const log = [...HIST.logOf(p)].reverse();
  const cut = HIST.cutOf(p);
  const bad = HIST.brokenAt(p);
  const pg = Math.min(ui.page.history || 0, Math.max(0, Math.ceil(log.length / LOG_PAGE) - 1));
  return html`${card(
    '変更者の名前',
    html`<form data-form="editor" class="ask"><input id="who" name="who" autocomplete="off" maxlength="60" placeholder="例: 品質管理 担当1" aria-label="変更者の名前"><button class="${editorName ? 'tonal' : 'filled'}">この名前で記録する</button></form><p>いまの名前: <b data-testid="editor">${editorOf()}</b></p>`,
    { lead: 'この端末に残り、次からの変更に付く。案件データを共有すると、相手にも名前が見える。' },
  )}
  ${card(
    '週ごとの版',
    html`${c ? html`<p>${HIST.edition(c.base.no)}（${c.base.at || '日時は未入力'} 保存、対象版 ${c.base.version || '未入力'}）との差</p>${changeSummary(c)}` : html`<p class="empty">比べる版がまだない。今週の判定結果を版として残すと、次から差を示す。</p>`}
  ${table(
    ['版', '保存した日時・人', '対象版・基準日', '勧告', '指摘', '前の版からの変化'],
    vs
      .slice(0, 30)
      .map((s) => [
        HIST.edition(s.no),
        html`${s.at}<small>${s.by}</small>`,
        html`${s.version || '未入力'}<small>${s.asOf || '基準日 未入力'}</small>`,
        chip(s.rec),
        html`${E.SEV.map((k, i) => `${k} ${s.counts?.[i] ?? '不明'}`).join('　')}`,
        s.diff ? `新規 ${s.diff.added ?? '不明'}、解消 ${s.diff.gone ?? '不明'}、継続 ${s.diff.kept ?? '不明'}` : 'なし',
      ]),
    { empty: '保存した版はない' },
  )}`,
    {
      side: btn('verSave', '今週の版を保存', { cls: 'filled' }),
      lead: `判定結果の写しを案件データに残す。差は週次報告書とダッシュボードにも出る。版は新しい ${HIST.MAX_VERSIONS}件まで残る。`,
    },
  )}
  ${card(
    `変更履歴（${log.length}件）`,
    html`${bad ? html`<p class="error" role="alert">履歴の ${bad}件目から、記録のつながりが合わない。画面の外で書き換えられたか、一部が抜けている。</p>` : ''}${table(
      ['日時・変更者', '項目', '前の値', '後の値'],
      log
        .slice(pg * LOG_PAGE, (pg + 1) * LOG_PAGE)
        .map((e) => [
          html`${e.at}<small>${e.by}</small>`,
          html`${placeOf(e.path)}<small>${[e.op, e.via].filter(has).join('　')}</small>`,
          html`<span class="hv">${e.op === '追加' ? 'なし' : valueOf(e, 'from')}</span>`,
          html`<span class="hv">${e.op === '削除' ? 'なし' : valueOf(e, 'to')}</span>`,
        ]),
      { cls: 'stack hist', empty: '変更の記録はない' },
    )}${log.length > LOG_PAGE ? html`<div class="row"><span>${pg * LOG_PAGE + 1}〜${Math.min(log.length, (pg + 1) * LOG_PAGE)}件／${log.length}件</span>${btn('page', '新しい方', { arg: `history|${pg - 1}`, off: pg === 0, cls: 'text' })}${btn('page', '古い方', { arg: `history|${pg + 1}`, off: (pg + 1) * LOG_PAGE >= log.length, cls: 'text' })}</div>` : ''}${cut ? html`<p class="cut" data-testid="cut">古い ${cut.count}件（${cut.first}〜${cut.last}）は、件数の上限 ${HIST.MAX_LOG}件を超えたためまとめた。内容は残っていない。</p>` : ''}`,
    {
      side: log.length ? btn('histCsv', 'CSV') : '',
      lead: '入力・取込み・取消し・やり直しを自動で残す。画面から書き換えや削除はできない。',
    },
  )}`;
};
const dashBase = V.dash;
V.dash = () => {
  const rows = state.projects.flatMap((p) => {
    if (!HIST.versionsOf(p).length) return [];
    const r = p === cur() ? res : { ...E.analyze(p, CAT, state.cases), catalogVersion: CAT.version };
    const c = HIST.changesOf(p, r, stampNow());
    return c ? [[p, c]] : [];
  });
  return html`${dashBase()}${card(
    '前回からの変化',
    table(
      ['案件', '比べた版', '新規', '解消', '継続', '判定の変化'],
      rows.map(([p, c]) => [
        p.project.name,
        html`${HIST.edition(c.base.no)}<small>${c.base.at || ''}</small>`,
        `${c.added.length}件`,
        `${c.gone.length}件`,
        `${c.kept}件`,
        judgeMoved(c)
          .map((x) => `${x.label}: ${x.from}→${x.to}`)
          .join('、') || 'なし',
      ]),
      { empty: '保存した版がない。「版と変更履歴」で今週の版を保存すると、次から差を示す。' },
    ),
  )}`;
};
NAV.find(([g]) => g === '作業')[1].push(['history', '版と変更履歴']);
Object.assign(ACT, {
  verSave: () => {
    const p = HIST.saveVersion(cur(), res, { at: stampNow(), by: editorOf() });
    const s = p.snapshots.at(-1);
    setProject(
      p,
      `${HIST.edition(s.no)}を保存した。${s.diff ? `${HIST.edition(s.diff.base)}から、新規 ${s.diff.added}件、解消 ${s.diff.gone}件、継続 ${s.diff.kept}件。` : ''}`,
    );
  },
  redo: () => {
    if (!canRedo()) return;
    const list = ahead.list;
    past = [...past.slice(-19), state];
    state = withHistory(state, list.at(-1), 'やり直し', '作成をやり直した');
    setAhead(list.slice(0, -1));
    save();
    analyzeNow();
    say(`「${cur().project.name}」の取り消した操作をやり直した。`);
  },
  histCsv: () =>
    download(
      `${cur().project.id}_変更履歴.csv`,
      IO.toCsv([
        ['日時', '変更者', '操作', '項目', '前の値', '後の値'],
        ...HIST.logOf(cur()).map((e) => [
          e.at,
          e.by,
          [e.op, e.via].filter(has).join(' '),
          placeOf(e.path),
          String(e.from ?? ''),
          String(e.to ?? ''),
        ]),
      ]),
      'text/csv',
    ),
});
Object.assign(FORM, {
  editor: (d) => {
    const v = String(d.get('who') || '').trim();
    if (!v) {
      say('変更者の名前を入力する。', 'bad');
      document.getElementById('who')?.focus();
      return;
    }
    editorName = v;
    try {
      localStorage.setItem(WHO_KEY, v);
      say(`次の変更から「${v}」で記録する。`);
    } catch {
      say(`次の変更から「${v}」で記録する。この環境では名前を端末に残せないため、開き直したら入れ直す。`, 'warn');
    }
  },
});
