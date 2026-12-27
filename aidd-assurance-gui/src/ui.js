import * as E from './engine.js';
import * as IO from './io.js';
import * as R from './report.js';
import { makeSamples, emptyProject } from './samples.js';

const CAT = JSON.parse(document.getElementById('catalog').textContent);
const KEY = 'aiddAssurance:state';
const SCHEMA = 1;
// ---- 表示の部品。html`` は値をすべて文字として扱う ----
const esc = (s) =>
  String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
class Raw {
  constructor(s) {
    this.s = s;
  }
}
const fmt = (v) =>
  v === null || v === undefined || v === false || v === true
    ? ''
    : Array.isArray(v)
      ? v.map(fmt).join('')
      : v instanceof Raw
        ? v.s
        : esc(v);
const html = (st, ...v) => new Raw(st.reduce((o, s, i) => o + fmt(v[i - 1]) + s));
const has = (v) => v !== undefined && v !== null && String(v).trim() !== '';
const n = (v) => (typeof v === 'number' ? v.toLocaleString('ja-JP') : (v ?? '不明'));
const signed = (v) => (v > 0 ? `＋${n(v)}` : v < 0 ? `−${n(-v)}` : '0');
const pad = (x) => String(x).padStart(2, '0');
const today = () => {
  const d = new Date();
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
};
const now = () => {
  const d = new Date();
  return `${today()} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
};
const FRAMED = (() => {
  try {
    return window.self !== window.top;
  } catch {
    return true;
  }
})();
const TONE = {
  ok: 'ok',
  ng: 'bad',
  bad: 'bad',
  warn: 'warn',
  unknown: 'wait',
  条件充足: 'ok',
  保留: 'bad',
  確認待ち: 'wait',
  高: 'bad',
  中: 'warn',
  低: 'ok',
  不明: 'wait',
  合格確定: 'ok',
  不合格: 'bad',
  結果不安定: 'bad',
  実行不能: 'bad',
  有効記録なし: 'bad',
  '対象外（承認済み）': 'mute',
  有効な必須試験: 'ok',
  重複実行: 'mute',
  任意試験: 'mute',
  旧版での実行: 'bad',
  条件不一致: 'bad',
  実行エラー: 'bad',
  'スキップ・中立・未実行': 'bad',
  結果不明: 'wait',
  実証済み: 'ok',
  未実証: 'warn',
  不足: 'bad',
  対象外: 'mute',
  '強制・実証済み': 'ok',
  充足: 'ok',
  時間不足: 'warn',
  時間未確認: 'wait',
  代行なし: 'warn',
  段階不足: 'bad',
  不在: 'bad',
  照合済み: 'ok',
  未確認: 'wait',
  判断材料が不足: 'wait',
  受入保留: 'bad',
  着手可: 'ok',
  条件付きで着手可: 'warn',
  着手保留: 'bad',
  利用可: 'ok',
  AI実行の開始を保留: 'bad',
  不足を解消しながら限定利用: 'warn',
  出荷可の勧告: 'ok',
  受入可の勧告: 'ok',
  出荷保留の勧告: 'bad',
  受入保留の勧告: 'bad',
  '出荷保留の勧告（確認待ち）': 'wait',
};
const MARK = { ok: '✓', bad: '✕', warn: '!', wait: '?', mute: '–' };
const tone = (s) => TONE[s] || 'wait';
const chip = (label, t = tone(label)) =>
  html`<span class="chip ${t}${String(label).length < 17 ? ' short' : ''}"><i aria-hidden="true">${MARK[t] || ''}</i>${label}</span>`;
const sev = (s) => html`<span class="sev ${s}">${s}</span>`;
const btn = (act, label, o = {}) =>
  html`<button type="button" class="${o.cls || 'tonal'}" data-act="${act}" data-arg="${o.arg ?? ''}" ${o.off ? new Raw('disabled') : ''} ${o.id ? html`id="${o.id}"` : ''}>${label}</button>`;
const card = (title, body, o = {}) =>
  html`<section class="card ${o.cls || ''}">${title ? html`<header><h2>${title}</h2>${o.side || ''}</header>` : ''}${o.lead ? html`<p class="lead">${o.lead}</p>` : ''}${body}</section>`;
const HIDDEN = new Raw('<span class="vh">操作</span>'); // 見出しのない列も、読み上げでは内容が分かるようにする
const table = (heads, rows, o = {}) =>
  rows.length
    ? html`<table class="${o.cls || 'stack'}"><thead><tr>${heads.map((x) => html`<th>${x || HIDDEN}</th>`)}</tr></thead><tbody>${rows.map((r) => html`<tr>${r.map((c, i) => html`<td data-l="${heads[i]}">${c}</td>`)}</tr>`)}</tbody></table>`
    : html`<p class="empty">${o.empty || '該当なし'}</p>`;
const banner = (label, text, o = {}) =>
  html`<div class="banner ${o.tone || tone(label)}" data-testid="verdict"><strong><i aria-hidden="true">${MARK[o.tone || tone(label)]}</i>${label}</strong><p>${text}</p>${o.side || ''}</div>`;
const bar = (label, value, max, t, text) =>
  html`<div class="bar" title="${label}: ${text ?? value}"><span>${label}</span><b><i class="${t}" style="width:${max > 0 ? Math.max(value > 0 ? 1 : 0, Math.min(100, (value / max) * 100)) : 0}%"></i></b><em>${text ?? n(value)}</em></div>`;
const stat = (label, value, sub, t = '') =>
  html`<div class="stat ${t}${String(value).length > 7 ? ' long' : ''}"><span>${label}</span><strong>${value}</strong>${sub ? html`<small>${sub}</small>` : ''}</div>`;
const empty = (text, nav) => html`<div class="none"><p>${text}</p>${nav ? nav.map(([v, l]) => btn('go', l, { arg: v })) : ''}</div>`;
const sec = (s) => (has(s) ? html`<span class="ref">ガイド ${s}</span>` : '');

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
  state = next;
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

// ---- 入力欄 ----
const YN = [
  ['', '未入力'],
  ['true', 'はい'],
  ['false', 'いいえ'],
];
const roleOpts = CAT.roles.map((r) => [r.id, `${r.id} ${r.name}`]);
const ST = [
  ['pass', '合格'],
  ['fail', '不合格'],
  ['error', '実行エラー'],
  ['skipped', 'スキップ'],
  ['neutral', '中立'],
  ['notrun', '未実行'],
  ['unknown', '不明'],
];
const SEVS = [['', '未設定'], ...E.SEV.map((s) => [s, s])];
const OC = [
  ['open', '未完了'],
  ['closed', '完了'],
];
const SRC = [
  ['', '未入力'],
  ['independent', '独立した検証環境'],
  ['dev', '開発担当の環境'],
];
const HANDLE = [
  ['training', '学習に使う', 'b'],
  ['retentionDays', '保持期間（日）', 'n'],
  ['region', '処理する場所'],
  ['logs', '記録を提出する', 'b'],
  ['deletion', '終結時に削除する', 'b'],
];
const F = {
  project: [
    '案件',
    [
      ['project.name', '案件名'],
      ['project.client', '顧客'],
      ['project.phase', '工程'],
      ['project.candidateVersion', '対象版'],
      [
        'project.impact',
        '影響',
        's',
        [
          ['', '未入力'],
          ['大', '大'],
          ['中', '中'],
          ['小', '小'],
        ],
      ],
      [
        'project.operation',
        'AIの操作範囲',
        's',
        [
          ['', '未入力'],
          ['L0', 'L0 参照・提案'],
          ['L1', 'L1 隔離した編集・試験'],
          ['L2', 'L2 限定した外部連携'],
          ['L3', 'L3 人が管理する操作'],
        ],
      ],
      ['project.asOf', '基準日', 'd'],
      ['project.dueDate', '納期', 'd'],
    ],
  ],
  mutation: [
    '欠陥注入の結果',
    [
      ['mutation.planned', '計画', 'n'],
      ['mutation.buildFail', 'ビルド失敗', 'n'],
      ['mutation.equivalent', '等価', 'n'],
      ['mutation.detected', '検出', 'n'],
      ['mutation.survived', '未検出', 'n'],
      ['mutation.undetermined', '未判定', 'n'],
      ['mutation.threshold', '調査条件（%）', 'n'],
      ['mutation.criticalSurvived', '検出できない重要な誤り', 'a'],
    ],
  ],
  aiPolicy: [
    'AI利用の承認範囲',
    [
      ['aiPolicy.allowedTools', 'ツール', 'a'],
      ['aiPolicy.allowedModels', 'モデル', 'a'],
      ['aiPolicy.allowedOps', '操作', 'a'],
      ['aiPolicy.allowedDest', '送信先', 'a'],
      ['aiPolicy.allowedData', '情報区分', 'a'],
      ['aiPolicy.allowedUsers', '利用者（ID）', 'a'],
      ['aiPolicy.allowedCompanies', '利用する会社', 'a'],
      ['aiPolicy.maxRuns', '回数の上限', 'n'],
      ['aiPolicy.maxMinutes', '時間の上限（分）', 'n'],
      ['aiPolicy.maxCost', '費用の上限（円）', 'n'],
      ['aiPolicy.maxSameFail', '同じ失敗の上限', 'n'],
      ['aiPolicy.approvalId', '承認番号'],
      ['aiPolicy.approvedBy', '承認者'],
      ['aiPolicy.validUntil', '承認の期限', 'd'],
      ['aiPolicy.changedAt', '構成を最後に変えた日', 'd'],
    ],
  ],
  trend: [
    '前後の比較',
    [
      ['trend.beforePeriod', '前の期間（例 3月）'],
      ['trend.afterPeriod', '後の期間（例 4月）'],
      ...['before', 'after'].flatMap((k) =>
        [
          ['implemented', '実装完了（件）'],
          ['waiting', 'レビュー待ち（件）'],
          ['reworkRate', '手戻り率（%）'],
          ['verifyHours', '検証工数（時間）'],
          ['escapedRate', '流出不具合（100変更当たり）'],
        ].map(([x, l]) => [`trend.${k}.${x}`, `${k === 'before' ? '前' : '後'}: ${l}`, 'n']),
      ),
    ],
  ],
  capacity: [
    '審査能力',
    [
      ['capacity.hoursPerWeek', '審査できる時間（週）', 'n'],
      ['capacity.hoursPerItem', '1件の審査時間', 'n'],
      ['capacity.inflowPerWeek', '投入（週・件）', 'n'],
      ['capacity.backlog', '滞留（件）', 'n'],
      ['capacity.weeks', '解消までの週数', 'n'],
    ],
  ],
  schedule: [
    '日程',
    [
      ['schedule.planned', '計画（件）', 'n'],
      ['schedule.implemented', '実装済み（件）', 'n'],
      ['schedule.accepted', '受入済み（件）', 'n'],
      ['schedule.acceptedPerWeek', '受入速度（週・件）', 'n'],
      ['schedule.dueDay', '納期（何稼働日目か）', 'n'],
      ['schedule.opening', '期首の受入累計（件）', 'n'],
      ['schedule.newAccepted', '期間中の新しい受入（件）', 'n'],
      ['schedule.reopened', '受入の取消し（件）', 'n'],
    ],
  ],
  retest: [
    '再試験の枠',
    [
      ['retest.perDay', '1日に回せる件数', 'n'],
      ['retest.days', '残りの日数', 'n'],
      ['retest.items', '再試験の件数（空欄なら区分の合計）', 'n'],
    ],
  ],
  budget: [
    '予算',
    [
      ['budget.limit', '予算', 'n'],
      ['budget.actual', '発生済み', 'n'],
      ['budget.committed', '契約確定', 'n'],
      ['budget.remaining', '残作業', 'n'],
      ['budget.reserve', '予備', 'n'],
      ['budget.price', '契約額', 'n'],
      ['budget.unit', '単位'],
    ],
  ],
  progress: [
    '受入進捗・AI費用',
    [
      ['metrics.progress.duePlanned', '期日到来の計画（件）', 'n'],
      ['metrics.progress.dueAccepted', 'うち受入（件）', 'n'],
      ['metrics.leadTimes', 'リードタイム（時間）', 'an'],
      ['metrics.queueOpening', 'レビュー待ちの期首（件）', 'n'],
      ['metrics.escaped.matured', '観測満了の変更（件）', 'n'],
      ['metrics.escaped.defects', 'うち流出不具合（件）', 'n'],
      ['metrics.escaped.notMatured', '観測中の変更（件）', 'n'],
      ['metrics.aiCost.confirmed', 'AI費: 確定', 'n'],
      ['metrics.aiCost.unbilled', 'AI費: 未請求', 'n'],
      ['metrics.aiCost.forecast', 'AI費: 追加見込み', 'n'],
      ['metrics.aiCost.limit', 'AI費: 予算', 'n'],
      ['metrics.aiCost.unit', 'AI費: 単位'],
      ['metrics.progress.originalPlanned', '当初計画（件）', 'n'],
      ['metrics.progress.originalAccepted', '当初計画のうち受入（件）', 'n'],
      ['metrics.progress.postponed', '承認済みの延期（件）', 'n'],
      ['metrics.progress.added', '承認済みの追加（件）', 'n'],
      ['metrics.progress.addedAccepted', '追加分のうち受入（件）', 'n'],
    ],
  ],
  cost: [
    '従来方式とAI利用の費用',
    ['before', 'after'].flatMap((k) =>
      [
        ['accepted', '受入（件）'],
        ['prepH', '作成・準備（人時）'],
        ['reviewH', 'レビュー（人時）'],
        ['retestH', '再試験（人時）'],
        ['fixH', '手戻り（人時）'],
        ['rate', '時間単価（円）'],
        ['ai', 'AI利用料（円）'],
        ['other', 'その他（円）'],
      ].map(([x, l]) => [`metrics.cost.${k}.${x}`, `${k === 'before' ? '従来' : 'AI利用'}: ${l}`, 'n']),
    ),
  ],
  ops: [
    '損益分岐・本番運用',
    [
      ['metrics.breakeven.unitBefore', '従来の単価（円）', 'n'],
      ['metrics.breakeven.unitAfter', 'AI利用の単価（円）', 'n'],
      ['metrics.breakeven.fixed', '初期費用（円）', 'n'],
      ['metrics.breakeven.volume', '見込み件数', 'n'],
      ['metrics.breakeven.reviewPerMonth', '審査できる件数（月）', 'n'],
      ['metrics.breakeven.months', '対象期間（月）', 'n'],
      ['metrics.dora.weeks', '観測期間（週）', 'n'],
      ['metrics.dora.deploys', '本番配布（回）', 'n'],
      ['metrics.dora.failed', '失敗した配布（回）', 'n'],
      ['metrics.dora.unplanned', '計画外の配布（回）', 'n'],
      ['metrics.dora.leadHours', '変更のリードタイム（時間）', 'an'],
      ['metrics.dora.recoveryHours', '復旧時間（時間）', 'an'],
      ['metrics.dora.unrecovered', '未復旧（件）', 'n'],
    ],
  ],
  slo: [
    'サービス目標',
    [
      ['metrics.slo.ops', '有効な操作（期間・件）', 'n'],
      ['metrics.slo.target', '目標の成功率（%）', 'n'],
      ['metrics.slo.failed', '失敗（件）', 'n'],
      ['metrics.slo.unknown', '不明（件）', 'n'],
      ['metrics.slo.longOps', '長い窓: 操作（件）', 'n'],
      ['metrics.slo.longFailed', '長い窓: 失敗（件）', 'n'],
      ['metrics.slo.shortOps', '短い窓: 操作（件）', 'n'],
      ['metrics.slo.shortFailed', '短い窓: 失敗（件）', 'n'],
      ['metrics.slo.alertRate', '通知する消費の速さ（倍）', 'n'],
    ],
  ],
  expansion: [
    'AI利用の拡大の条件',
    [
      ['metrics.expansion.primaryMet', '主要な指標が目標に届いた', 'b'],
      ['metrics.expansion.qualityWithin', '品質が許容の範囲内', 'b'],
      ['metrics.expansion.capacityOk', '審査能力が足りる', 'b'],
      ['metrics.expansion.matured', '観測を終えた変更（件）', 'n'],
      ['metrics.expansion.maturedPlan', '計画した観測の件数', 'n'],
      ['metrics.expansion.unitTarget', '目標の単価（円）', 'n'],
      ['metrics.expansion.items', '受入（件）', 'n'],
      ['metrics.expansion.spent', '実績の費用（円）', 'n'],
    ],
  ],
  release: [
    '配布物と切戻し',
    [
      ['release.testedHash', '試験した配布物の識別値'],
      ['release.reviewedHash', '審査した配布物の識別値'],
      ['release.deliverHash', '納品する配布物の識別値'],
      ['release.rollbackTested', '切戻しを実演した', 'b'],
    ],
  ],
};
const L = {
  requirements: [
    '要求',
    [
      ['id', '要求ID'],
      ['text', '内容', 'l'],
      ['source', '出典'],
      ['version', '版'],
      ['approvedBy', '承認者'],
      ['critical', '重要', 'b'],
      ['pairReqIds', '対になる要求', 'a'],
      ['pairReason', '片方の試験だけでよい理由'],
    ],
    { id: 'REQ-' },
  ],
  designs: [
    '設計',
    [
      ['id', '設計ID'],
      ['title', '件名'],
      ['reqIds', '対応する要求', 'a'],
      ['text', '設計の内容', 'l'],
      ['version', '設計の版'],
      ['approvedBy', '承認者'],
      ['reqVersion', '根拠にした要求の版（例 v2、R1:v2）'],
    ],
    { id: 'DES-' },
  ],
  changes: [
    '変更',
    [
      ['id', '変更ID'],
      ['title', '件名'],
      ['reqIds', '対応する要求', 'a'],
      ['author', '作成者'],
      ['reviewer', '審査者'],
      ['reviewedVersion', '審査した版'],
      ['aiUsed', 'AI利用', 'b'],
      ['aiRunIds', 'AI実行ID', 'a'],
      ['critical', '重要', 'b'],
      ['controlChange', '試験・CIの変更', 'b'],
      ['controlApprovedBy', '制御変更の承認者'],
    ],
    { id: 'CHG-' },
  ],
  requiredTests: [
    '必須試験の一覧',
    [
      ['testId', '試験ID'],
      ['title', '確認内容'],
      ['reqId', '要求ID'],
      ['condition', '条件'],
      [
        'polarity',
        '許可・拒否',
        's',
        [
          ['', '未設定'],
          ['allow', '許可（通る）'],
          ['deny', '拒否（止まる）'],
        ],
      ],
      [
        'basis',
        '期待値の根拠',
        's',
        [
          ['', '未記入'],
          ['spec', '仕様'],
          ['example', '業務例'],
          ['calc', '手計算'],
          ['invariant', '不変条件'],
          ['impl', '実装の出力'],
          ['mock', '模擬応答'],
        ],
      ],
      ['critical', '重要', 'b'],
      ['basisRef', '期待値の出典'],
      ['expectedBy', '期待値の承認者'],
      ['expectedAt', '承認日', 'd'],
      ['reqVersion', '根拠にした要求の版'],
    ],
    { testId: 'T' },
  ],
  testResults: [
    '試験結果',
    [
      ['runId', '実行ID'],
      ['testId', '試験ID'],
      ['version', '対象版'],
      ['condition', '条件'],
      ['status', '結果', 's', ST],
      ['at', '実行日', 'd'],
      ['source', '発行元', 's', SRC],
    ],
    { status: 'notrun' },
  ],
  exemptions: [
    '対象外の承認',
    [
      ['testId', '試験ID'],
      ['condition', '条件'],
      ['reason', '理由'],
      ['approvedBy', '承認者'],
      ['version', '承認した対象版'],
      ['due', '失効日', 'd'],
    ],
    {},
  ],
  samples: [
    '標本試験',
    [
      ['id', '番号'],
      ['title', '確認内容'],
      ['trials', '試行（回）', 'n'],
      ['failures', '失敗（回）', 'n'],
      ['allowRate', '許容する失敗率（%）', 'n'],
    ],
    { id: 'SM-' },
  ],
  repeats: [
    '反復試験',
    [
      ['caseId', 'ケースID'],
      ['results', '結果（pass・failの並び）', 'a'],
      ['planned', '計画回数', 'n'],
      ['critical', '重要', 'b'],
    ],
    { caseId: 'C' },
  ],
  defects: [
    '不具合',
    [
      ['id', '番号'],
      ['title', '件名'],
      ['severity', '重大度', 's', SEVS],
      ['status', '状態', 's', OC],
      ['testId', '再現する試験'],
      ['reqId', '要求ID'],
      ['changeId', '変更ID'],
      ['escaped', '本番で見つかった', 'b'],
      ['matured', '観測が満了した', 'b'],
      [
        'closedAs',
        '閉じ方',
        's',
        [
          ['', '未記入'],
          ['修正', '修正した'],
          ['重複', '重複'],
          ['却下', '却下・対応不要'],
        ],
      ],
      ['closeReason', '直さずに閉じた理由'],
      ['closedBy', '閉じると決めた人'],
    ],
    { id: 'BUG-', status: 'open' },
  ],
  aiRuns: [
    'AIの実行記録',
    [
      ['id', '実行ID'],
      ['changeId', '変更ID'],
      ['company', '会社'],
      ['user', '利用者ID'],
      ['tool', 'ツール'],
      ['model', 'モデル'],
      ['op', '操作'],
      ['dest', '送信先'],
      ['dataClass', '情報区分'],
      ['minutes', '時間（分）', 'n'],
      ['cost', '費用（円）', 'n'],
      ['result', '結果', 's', [['', '未入力'], ...ST, ['denied', '拒否']]],
      ['failReason', '失敗理由'],
      ['blocked', '遮断した', 'b'],
      ['at', '実行日', 'd'],
    ],
    { id: 'AI-', result: '' },
  ],
  controlTests: [
    '遮断試験の結果',
    [
      ['id', '番号'],
      [
        'kind',
        '操作',
        's',
        [
          ['allow', '許可する操作'],
          ['deny', '禁止する操作'],
        ],
      ],
      [
        'outcome',
        '結果',
        's',
        [
          ['done', '成立した'],
          ['denied', '遮断した'],
          ['unknown', '不明'],
        ],
      ],
      ['logged', '記録あり', 'b'],
      ['at', '実施日', 'd'],
    ],
    { id: 'D', kind: 'deny', outcome: 'unknown', logged: false },
  ],
  'metrics.queue': [
    '日別のレビュー',
    [
      ['label', '日'],
      ['newReq', '新規', 'n'],
      ['rereq', '再依頼', 'n'],
      ['judged', '判定', 'n'],
      ['cancelled', '取消', 'n'],
    ],
    { newReq: 0, rereq: 0, judged: 0, cancelled: 0 },
  ],
  risks: [
    'リスク台帳',
    [
      ['id', '番号'],
      ['title', 'リスク'],
      ['measure', '対策'],
      ['caseId', '元の事例'],
      ['probability', '発生確率（%）', 'n'],
      ['mitigation', '対策費', 'n'],
      ['avoidable', '回避できる損失', 'n'],
      ['intolerable', '許容しない', 'b'],
      ['owner', '担当'],
      ['trigger', '兆候'],
      ['deadline', '対策期限', 'd'],
      [
        'state',
        '対策の状態',
        's',
        [
          ['', '未入力'],
          ['未着手', '未着手'],
          ['実施中', '実施中'],
          ['効果確認済み', '効果確認済み'],
          ['発生済み', '発生済み'],
        ],
      ],
      ['verifiedBy', '効果を確かめた人'],
    ],
    { id: 'RK-' },
  ],
  capacityTypes: [
    '区分別の審査能力',
    [
      ['name', '区分'],
      ['items', '件数（週）', 'n'],
      ['hoursPerItem', '1件の審査時間', 'n'],
      ['hours', '審査できる時間（週）', 'n'],
    ],
    {},
  ],
  scheduleTypes: [
    '区分別の受入実績',
    [
      ['name', '区分'],
      ['remaining', '残り（件）', 'n'],
      ['weekly', '週ごとの受入実績', 'an'],
    ],
    {},
  ],
  wbs: [
    '作業工程',
    [
      ['id', '作業ID'],
      ['title', '作業'],
      ['days', '日数', 'n'],
      ['deps', '先に終える作業', 'a'],
      ['useSlot', '予約した試験枠を使う', 'b'],
    ],
    { id: 'W' },
  ],
  testSlots: [
    '予約した試験枠',
    [
      ['id', '枠'],
      ['start', '開始（稼働日）', 'n'],
      ['readyBy', '準備の締切（稼働日）', 'n'],
    ],
    { id: '枠' },
  ],
  issues: [
    '課題',
    [
      ['id', '番号'],
      ['title', '内容'],
      ['measure', '対応案'],
      ['caseId', '元の事例'],
      [
        'kind',
        '種別',
        's',
        [
          ['', '未設定'],
          ['決める', '決める'],
          ['調べる', '調べる'],
        ],
      ],
      ['owner', '担当'],
      ['due', '期限', 'd'],
      ['status', '状態', 's', OC],
      ['riskId', '元のリスク'],
    ],
    { id: 'IS-', status: 'open' },
  ],
  vendors: [
    '協力会社',
    [
      ['id', '番号'],
      ['name', '会社'],
      ['contract.aiAllowed', '契約: AI利用可', 'b'],
      ['contract.tools', '契約: ツール', 'a'],
      [
        'contract.subcontract',
        '契約: 再委託',
        's',
        [
          ['', '未入力'],
          ['可', '可'],
          ['要承認', '要承認'],
          ['禁止', '禁止'],
        ],
      ],
      ['contract.approvedSubs', '承認済み再委託先', 'a'],
      ['declared.aiUsed', '申告: AI利用', 'b'],
      ['declared.tools', '申告: ツール', 'a'],
      ['subs', '再委託先', 'a'],
      ...['contract', 'actual'].flatMap((k) =>
        HANDLE.map(([x, l, t]) => [`${k}.${x}`, `${k === 'contract' ? '契約' : '実設定'}: ${l}`, t]),
      ),
    ],
    { id: 'VD-', contract: {}, declared: {}, subs: [], deliverables: [] },
  ],
  deliverables: [
    '納入物',
    [
      ['id', '番号'],
      ['changeId', '変更ID'],
      ['version', '納入した版'],
      ['testReportVersion', '試験報告の版'],
      ['testedHash', '試験した識別値'],
      ['deliveredHash', '納入した識別値'],
      ['hasRequirementMap', '要求との対応表', 'b'],
      ['hasBuildInfo', '版・部品表・AI設定', 'b'],
      ['hasExecutionLog', '実行・承認の記録', 'b'],
    ],
    { id: 'DL-' },
  ],
  people: [
    '要員',
    [
      ['id', '要員ID'],
      ['org', '所属'],
      ['levels', '段階（例 R11:3）', 'm'],
      ['hours', '確保時間（例 R11:8）', 'm'],
      ['assigned', '担当する役割', 'a'],
      ['trainee', '育成中', 'b'],
      ['deputyFor', '代行する役割'],
      ['deputyUntil', '代行の期限', 'd'],
      ['weeklyHours', '稼働できる時間（週）', 'n'],
      ['evaluator', '実演の評価者'],
      ['assessedAt', '評価日', 'd'],
      ['reassessDue', '再評価の期限', 'd'],
    ],
    { id: 'QA-', levels: {}, hours: {}, assigned: [] },
  ],
  roleNeeds: [
    '必要な役割',
    [
      ['role', '役割', 's', roleOpts],
      ['requiredLevel', '必要な段階', 'n'],
      ['hours', '必要な時間', 'n'],
      ['critical', '重要', 'b'],
    ],
    { role: 'R11', requiredLevel: 2, hours: null },
  ],
  'release.residualRisks': [
    '残留リスク',
    [
      ['id', '番号'],
      ['title', '内容'],
      ['acceptedBy', '受容者'],
      ['due', '期限', 'd'],
      ['alt', '代替策'],
      ['refs', '対応する不具合・対象外（例 BUG-01、T05@条件）', 'a'],
    ],
    { id: 'RR-' },
  ],
};
const show = (v, t) =>
  v === undefined || v === null
    ? ''
    : t === 'a' || t === 'an'
      ? Array.isArray(v)
        ? v.join(', ')
        : v
      : t === 'm'
        ? Object.entries(v)
            .map(([k, x]) => `${k}:${x}`)
            .join(', ')
        : v;
const BAD = Symbol('読めない入力');
const HINT = { n: '数値を入力する。', an: '数値を読点かコンマで区切って入力する。例: 10、20、30', m: '「R11:8、R08:4」の形で入力する。' };
const parse = (raw, t) => {
  const s = ['n', 'an', 'm'].includes(t) ? raw.normalize('NFKC').trim() : raw;
  const parts = s
    .split(t === 'a' ? /[,，、､\n]/ : /[,、\s]+/)
    .map((x) => x.trim())
    .filter(Boolean);
  if (t === 'b') return s === '' ? null : s === 'true';
  if (t === 'a') return parts;
  if (t === 'n') {
    const x = Number(s.replace(/,/g, ''));
    return s === '' ? null : Number.isFinite(x) ? x : BAD;
  }
  if (t === 'an') {
    const l = parts.map(Number);
    return l.every(Number.isFinite) ? l : BAD;
  }
  if (t === 'm') {
    const l = s
      .replace(/\s*[:=]\s*/g, ':')
      .split(/[,、\s]+/)
      .filter(Boolean)
      .map((x) => x.match(/^([^:]+):(\d+(?:\.\d+)?)$/));
    return l.every(Boolean) ? Object.fromEntries(l.map((x) => [x[1], Number(x[2])])) : BAD;
  }
  return s;
};
const sel = (attrs, opts, v) =>
  html`<select ${attrs}>${opts.map(([k, l]) => html`<option value="${k}" ${String(v ?? '') === String(k) ? new Raw('selected') : ''}>${l}</option>`)}${opts.some(([k]) => String(k) === String(v ?? '')) ? '' : html`<option value="${v ?? ''}" selected>${has(v) ? v : '未入力'}</option>`}</select>`;
const field = (path, label, t = 't', opts) => {
  const v = getIn(cur(), path.split('.'));
  const a = html`id="f-${path.replace(/\./g, '-')}" data-path="${path}" data-type="${t}" aria-label="${label}"`;
  if (t === 's' || t === 'b') return sel(a, t === 'b' ? YN : opts, v);
  if (t === 'l') return html`<textarea ${a} rows="2">${v ?? ''}</textarea>`;
  return html`<input ${a} type="${t === 'd' ? 'date' : 'text'}" ${t === 'n' ? new Raw('inputmode="decimal"') : ''} value="${show(v, t)}">`;
};
const fold = (id, title, body, o = {}) =>
  html`<details class="fold" id="d-${id}" ${ui.open.has(`d-${id}`) || o.open ? new Raw('open') : ''}><summary>${title}</summary><div>${body}</div></details>`;
const form = (k) =>
  html`<div class="form">${F[k][1].map(([p, l, t, o]) => html`<label><span>${l}</span>${field(p, l, t, o)}</label>`)}</div>`;
const PAGE = 40;
const grid = (path, spec) => {
  const [label, cols] = L[spec || path];
  const list = getIn(cur(), path.split('.')) || [];
  const pg = Math.min(ui.page[path] || 0, Math.max(0, Math.ceil(list.length / PAGE) - 1));
  const part = list.slice(pg * PAGE, (pg + 1) * PAGE);
  return html`<div class="grid">${
    part.length
      ? html`<table class="edit stack"><thead><tr>${cols.map(([, l]) => html`<th>${l}</th>`)}<th>${HIDDEN}</th></tr></thead><tbody>${part.map(
          (_, j) => {
            const i = pg * PAGE + j;
            return html`<tr>${cols.map(([k, l, t, o]) => html`<td data-l="${l}" class="t-${t || 't'}">${field(`${path}.${i}.${k}`, `${label}${i + 1}行目 ${l}`, t, o)}</td>`)}<td>${btn('rowDel', '削除', { arg: `${path}.${i}`, cls: 'text' })}</td></tr>`;
          },
        )}</tbody></table>`
      : html`<p class="empty">登録なし</p>`
  }<div class="row">${btn('rowAdd', `${label}を追加`, { arg: `${path}|${spec || path}` })}${list.length > PAGE ? html`<span>${pg * PAGE + 1}〜${Math.min(list.length, (pg + 1) * PAGE)}行／${list.length}行</span>${btn('page', '前', { arg: `${path}|${pg - 1}`, off: pg === 0, cls: 'text' })}${btn('page', '次', { arg: `${path}|${pg + 1}`, off: (pg + 1) * PAGE >= list.length, cls: 'text' })}` : ''}</div></div>`;
};
// 識別値・切戻し・申告は、入力したときの対象版を一緒に残す
const madeAt = (v) => {
  const now1 = cur().project.candidateVersion || '';
  return !has(v) ? '版の記録なし' : v === now1 ? `${v}の確認` : `前の版 ${v} の確認。対象版 ${now1 || '未入力'} で確かめ直す`;
};
const relNote = () => {
  const r = cur().release || {};
  const l = [
    [[r.testedHash, r.reviewedHash, r.deliverHash].some(has), '識別値', r.hashVersion],
    [r.rollbackTested === true, '切戻し', r.rollbackVersion],
  ].filter((x) => x[0]);
  return l.length ? html`<p class="count" data-testid="madeAt">${l.map(([, n1, v]) => `${n1}: ${madeAt(v)}`).join('　')}</p>` : '';
};
// 残留リスクが無いことは、一覧が空なだけでは分からない。人が申告したときだけ「なし」と扱う
const noRisk = () => {
  const l = getIn(cur(), ['release', 'residualRisks']);
  return !Array.isArray(l)
    ? html`<div class="row">${btn('riskNone', '残留リスクなしと申告する', { arg: '1' })}<small>未処理の不具合・対象外があれば、申告しても出荷条件は成立しない。</small></div>`
    : !l.length
      ? html`<div class="row"><b>残留リスクなしと申告済み</b>${btn('riskNone', '申告を取り消す', { arg: '' })}</div>`
      : '';
};
const editors = (...ks) =>
  card(
    '入力データ',
    ks.map((k) =>
      F[k]
        ? fold(k, F[k][0], html`${form(k)}${k === 'release' ? relNote() : ''}`)
        : fold(
            k.replace(/\./g, '-'),
            `${L[k][0]}（${(getIn(cur(), k.split('.')) || []).length}件）`,
            html`${k === 'release.residualRisks' ? noRisk() : ''}${grid(k)}`,
          ),
    ),
    { cls: 'data' },
  );

// ---- 所見の一覧 ----
const PROG = ['未対応', '対応中', '解消', '却下'];
// 指摘候補の却下・解消には理由と判断者を求める。そろうまで未処理として数える
const closing = (f) => {
  if (!['解消', '却下'].includes(f.progress)) return '';
  if (['確定', '不明'].includes(f.status))
    return html`<small>${f.status === '確定' ? '確定した所見のため、' : ''}入力が直るまで判定に残る</small>`;
  const old = has(f.note) && has(f.by) && !f.settled;
  const box = (k, l, v) => html`<input data-find="${f.key}" data-k="${k}" aria-label="${f.title}の${l}" placeholder="${l}" value="${v}">`;
  return html`${box('note', '理由', f.note)}${box('by', '判断者', f.by)}<small>${f.settled ? '処理済み' : old ? '判断したあとに要求が変わった。確かめ直して、状況か理由を入れ直す' : '理由と判断者がそろうまで未処理に数える'}</small>`;
};
const findings = (list, o = {}) =>
  !list.length
    ? html`<p class="empty">${o.empty || '指摘なし'}</p>`
    : table(
        ['重大度', '所見と根拠', '是正', ...(o.track ? ['担当・期限・状況'] : [])],
        list.slice(0, o.max || 200).map((f) => [
          html`${sev(f.severity)}<small>${f.status}</small>`,
          html`<b>${f.title}</b><span class="ev">${f.evidence}</span><small>${f.feature}　${f.ruleId}　${sec(f.section)}</small>${f.question ? html`<span class="q">質問: ${f.question}</span>` : ''}${f.refs ? html`<small>根拠: ${f.refs.map((x) => (res.findings.some((y) => y.key === x) ? x : `${x}（照合できない）`)).join('、')}</small>` : ''}`,
          html`${f.action}<small>${f.owner}</small>`,
          ...(o.track
            ? [
                html`<div class="track">${sel(
                  html`data-find="${f.key}" data-k="status" aria-label="${f.title}の状況"`,
                  (f.status === '候補（AI）' ? ['未対応', '採用', '却下'] : PROG).map((x) => [x, x]),
                  f.progress,
                )}<input data-find="${f.key}" data-k="assignee" aria-label="${f.title}の担当" placeholder="担当" value="${f.assignee}"><input type="date" data-find="${f.key}" data-k="due" aria-label="${f.title}の期限" value="${f.due}">${closing(f)}${f.progress === '解消' ? btn('toCase', '事例にする', { arg: f.key, cls: 'text' }) : ''}</div>`,
              ]
            : []),
        ]),
        { cls: 'stack finds' },
      );
const own = (r, title = '指摘') =>
  card(title, findings(r.findings), { side: r.findings.length ? btn('go', '担当・期限を決める', { arg: 'findings', cls: 'text' }) : '' });

// ---- 画面 ----
const V = {};
V.dash = () => {
  const pf = E.portfolio(state.projects, CAT);
  return html`<div class="stats">${stat('案件', pf.total)}${stat('出荷保留', pf.hold, '', pf.hold ? 'bad' : '')}${stat('Critical', pf.critical, '全案件の合計', pf.critical ? 'bad' : '')}${stat('納期超過の見込み', pf.late, '', pf.late ? 'warn' : '')}${stat('予算超過の見込み', pf.overBudget, '', pf.overBudget ? 'warn' : '')}${stat('AI利用の費用差', pf.costKnown ? `${signed(pf.costDiff)}円` : '不明', `入力済み ${pf.costKnown}／${pf.total}案件`)}</div>
  ${card(
    '案件',
    table(
      ['案件', '勧告', '必須試験の充足', '重大な所見', '費用・納期', 'リスク'],
      pf.rows.map((r) => [
        html`<button type="button" class="link" data-act="open" data-arg="${r.id}">${r.name}</button><small>${r.client || '顧客 未入力'}　${r.phase}</small>`,
        chip(r.recommendation),
        r.sufficiency === null ? '入力なし' : bar('', r.sufficiency, 100, r.sufficiency === 100 ? 'ok' : 'bad', `${r.sufficiency}%`),
        html`Critical ${r.counts.Critical}　High ${r.counts.High}<small>${r.topRisk}</small>`,
        html`${r.eac === null ? (r.budgetLimit === null ? '費用 入力なし' : '費用 不明') : `${n(r.eac)}／${n(r.budgetLimit)}${r.unit}`}<small>${r.delayDays > 0 ? `${r.delayDays}日超過の見込み` : r.planOver > 0 ? `工程表では ${r.planOver}稼働日の超過` : { unknown: '納期 不明', risk: '納期超過のおそれ', ok: '納期内の見込み' }[r.outlook] || '納期 入力なし'}</small>`,
        html`<div class="chips">${Object.entries(r.levels).map(([k, v]) => chip(`${k} ${v}`, tone(v)))}</div>`,
      ]),
    ),
    { side: html`<div class="row">${btn('newProject', '案件を作る')}${btn('go', '案件を取り込む', { arg: 'import' })}</div>` },
  )}
  ${state.projects.some((p) => ['PJ-LIB', 'PJ-LIB2', 'PJ-INV'].includes(p.project.id)) ? card('標本の案件について', html`<p class="lead">組織・案件・金額・実績はすべて架空。初回提出は「13件合格」と報告されたが9件しか確認できない例、再提出はすべての条件がそろう例、請求照合は結果が揺れる例。</p>${btn('reset', '標本を初期状態に戻す', { cls: 'text' })}`, { cls: 'quiet' }) : ''}`;
};
V.pmo = () => {
  const p = cur();
  const { pmo, release } = res;
  const a = ui.ask;
  const b = p.aiBrief;
  const log = p.decisionLog || [];
  return html`${verdict()}
  <div class="two">${card(
    '現在の状態',
    table(
      ['領域', '事実', 'リスク'],
      pmo.facts.map((f) => [f.area, f.fact, chip(f.level)]),
    ),
  )}
  ${card('PMOエージェントに聞く', html`<form data-form="ask" class="ask"><input id="ask" name="q" autocomplete="off" placeholder="例: 出荷できるか" aria-label="質問"><button class="filled">聞く</button></form><div class="chips">${R.ASKS.map(([k, l]) => btn('ask', l, { arg: k, cls: 'assist' }))}</div>${a ? html`<div class="answer" aria-live="polite"><h3>${a.title}</h3><ul>${a.lines.map((l) => html`<li>${l}</li>`)}</ul>${a.refs.length ? html`<h4>根拠</h4><ul>${a.refs.map((f) => html`<li>${f.ruleId} ${f.title}<small>${f.evidence}</small></li>`)}</ul>` : ''}</div>` : ''}`, { lead: '判定結果の値だけで答える。文章の解釈が要る質問は、OpenAI API版かGoogle ADK版で聞く。' })}</div>
  ${card(
    `決めること（${pmo.decisions.length}件）`,
    pmo.decisions.length
      ? html`<div class="decisions">${pmo.decisions.map((d) => {
          const rec = log.filter((l) => l.id === d.id).at(-1);
          const ver = p.project.candidateVersion || '';
          const done = rec && (rec.version || '') === ver ? rec : null;
          return html`<article><h3>${d.title}</h3><p class="meta">${d.decider}　期限 ${d.due || '未設定'}　${sec(d.section)}</p><ul>${d.facts.map((f) => html`<li>${f}</li>`)}</ul><fieldset><legend>選択肢</legend>${d.options.map((o, i) => html`<label><input type="radio" name="opt-${d.id}" value="${o}" ${(done ? done.choice === o : o === d.recommend) ? new Raw('checked') : ''} id="opt-${d.id}-${i}">${o}${o === d.recommend ? html` <em>推奨</em>` : ''}</label>`)}</fieldset><p class="if">決めない場合: ${d.ifUndecided}</p><div class="row"><input id="by-${d.id}" placeholder="決めた人（役割）" aria-label="${d.title}を決めた人" value="${done?.by || ''}">${btn('decide', done ? '記録し直す' : '決定を記録', { arg: d.id })}</div>${done ? html`<p class="done">決定済み: ${done.choice}（${done.by}、${done.at}${ver ? `、対象版 ${ver}` : ''}）</p>` : rec ? html`<p class="meta">${rec.version ? `前の版（${rec.version}）` : '版の記録がない状態'}での決定: ${rec.choice}（${rec.by}、${rec.at}）。対象版 ${ver || '未入力'} で決め直す。</p>` : ''}</article>`;
        })}</div>`
      : html`<p class="empty">決裁を求める事項はない</p>`,
  )}
  ${b ? card('AIエージェントの要約（候補）', html`<p>${b.headline}</p>${(b.decisions || []).length ? html`<ul>${b.decisions.map((d) => html`<li>${d.title}（${d.decider}）: ${d.recommend}</li>`)}</ul>` : ''}${(b.unknowns || []).length ? html`<p>確認できていないこと: ${b.unknowns.join('、')}</p>` : ''}<small>${b.generatedBy} ${b.model || ''} ${b.generatedAt || ''}。人の確認前で、判定には使っていない。</small>`) : ''}
  ${editors('issues')}`;
};
const verdict = () => {
  const s = res.audit.summary;
  const r = res.release;
  return r.available
    ? banner(
        r.recommendation,
        html`${res.audit.available ? html`報告は ${s.reportedPass}/${s.submitted}件合格。必須試験の充足は <b>${s.valid}/${s.needed}件（${s.sufficiency ?? '不明'}%）</b>。` : '試験結果の入力がない。'}出荷条件は不成立 ${r.ng}、未確認 ${r.unknown}。`,
      )
    : banner('入力待ち', '要求か試験結果を入力すると判定する。', { tone: 'wait' });
};
V.diag = () => {
  const p = cur();
  const d = res.diagnosis;
  const m = p.diagnosis?.mode || 'core';
  return html`${banner(d.fit, html`${d.fitReason || ''}　${d.answered}/${d.total}問に回答、${d.score ?? '–'}点（${d.level}）`, {
    side: html`<div class="seg" role="group" aria-label="設問の範囲">${[
      ['core', '簡易 20問'],
      ['full', '詳細 55問'],
    ].map(
      ([k, l]) => html`<button type="button" data-act="diagMode" data-arg="${k}" aria-pressed="${String(m === k)}">${l}</button>`,
    )}</div>`,
  })}
  <div class="two">${card(
    '領域別の得点',
    d.areas.map((a) =>
      bar(
        a.name,
        a.score ?? 0,
        100,
        a.score === null ? '' : a.score >= 80 ? 'ok' : a.score >= 50 ? 'warn' : 'bad',
        a.score === null ? '未回答' : `${a.score}点`,
      ),
    ),
  )}${card('影響に応じて必要になる確認', d.scope.length ? html`<ul>${d.scope.map((s) => html`<li>${s}</li>`)}</ul>${html`<div class="form">${F.project[1].slice(4, 6).map(([k, l, t, o]) => html`<label><span>${l}</span>${field(k, l, t, o)}</label>`)}</div>`}` : html`<div class="form">${F.project[1].slice(4, 6).map(([k, l, t, o]) => html`<label><span>${l}</span>${field(k, l, t, o)}</label>`)}</div>`)}</div>
  ${CAT.diagnosis.areas.map((a) => {
    const l = d.items.filter((q) => q.area === a.id);
    return l.length
      ? card(
          a.name,
          html`<ol class="qs">${l.map((q) => html`<li class="${q.state}"><div><b>${q.question}</b><small>${q.id}　${q.stop ? '停止条件　' : ''}${sec(q.section)}</small>${['ng', 'unknown'].includes(q.state) ? html`<span class="ev">${q.action}（${q.owner}）</span>` : ''}</div><div class="seg" role="group" aria-label="${q.id}の回答">${[['yes', 'はい'], ['no', 'いいえ'], ['unknown', '不明'], ...(q.stop || q.severity === 'Critical' ? [] : [['na', '対象外']])].map(([k, t]) => html`<button type="button" data-act="ans" data-arg="${q.id}|${k}" aria-pressed="${String(q.answer === k)}">${t}</button>`)}</div></li>`)}</ol>`,
          { side: html`<small>${a.owner}</small>` },
        )
      : '';
  })}
  ${own(d)}`;
};
// 設計の点検結果。要求と同じ語句の規則と、根拠にした要求の版・承認の記録を見る
const DESIGN_TRACE = ['TR-22', 'TR-23', 'TR-24', 'TR-25', 'TR-26'];
const designMajor = () =>
  res.findings.filter(
    (f) => (DESIGN_TRACE.includes(f.ruleId) || (f.feature === '設計レビュー' && !f.settled)) && ['Critical', 'High'].includes(f.severity),
  ).length;
const designCard = (d) =>
  !d.total
    ? card('設計の点検', html`<p class="empty">設計の登録なし</p>`)
    : card(
        '設計の点検',
        html`${table(
          ['設計', '対応する要求', '版・承認者', '根拠にした要求の版', '指摘'],
          (cur().designs || []).map((x) => {
            const l = [
              ...res.findings.filter((f) => f.target === x.id && DESIGN_TRACE.includes(f.ruleId)),
              ...d.findings.filter((f) => f.target === x.id),
            ];
            return [
              html`${x.id}<small>${x.title || '件名なし'}</small>`,
              (x.reqIds || []).join('、') || 'なし',
              html`${x.version || '空欄'}<small>${x.approvedBy || '承認者 空欄'}</small>`,
              x.reqVersion || '空欄',
              l.length
                ? l.map((f) => html`${sev(f.severity)} ${f.title}<br>`)
                : has(x.text)
                  ? chip('なし', 'ok')
                  : chip('内容が空欄', 'wait'),
            ];
          }),
        )}${d.findings.length ? findings(d.findings, { track: true }) : ''}`,
        { lead: `内容を点検した設計 ${d.read}/${d.total}件。` },
      );
V.spec = () => {
  const s = res.spec;
  const reqs = cur().requirements || [];
  const mine = new Map();
  for (const f of res.findings) if (f.feature === '要求レビュー') mine.set(f.target, [...(mine.get(f.target) || []), f]);
  const by = (id) => mine.get(id) || [];
  const traced = new Map(res.trace.rows.map((x) => [x.reqId, x]));
  const mark = (t, l) => {
    const w = [...new Set(l.flatMap((f) => [...f.evidence.matchAll(/「([^」]+)」/g)].map((m) => m[1])))]
      .filter((x) => t.includes(x))
      .sort((a, b) => b.length - a.length);
    if (!w.length) return t;
    const re = new RegExp(`(${w.map((x) => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})`);
    return t.split(re).map((x) => (w.includes(x) ? html`<mark>${x}</mark>` : x));
  };
  return html`${s.available ? banner(s.openMajor ? '回答待ちの指摘あり' : designMajor() ? '設計に重大な指摘あり' : '重大な指摘なし', `要求 ${s.total}件のうち ${s.flagged}件に指摘。未解決のCritical・High ${s.openMajor}件。${designMajor() ? `設計のCritical・High ${designMajor()}件。` : ''}`, { tone: s.openMajor || designMajor() ? 'bad' : 'ok', side: btn('qcsv', '質問票を保存') }) : banner('入力待ち', '要求を入力するか、Word・Markdown・Excelから取り込む。', { tone: 'wait' })}
  ${card('要求を追加して点検', html`<form data-form="req" class="ask"><textarea id="newReq" name="text" rows="2" aria-label="追加する要求" placeholder="例: 現行どおり、翌営業日までに通知する。"></textarea><button class="filled">追加して点検</button></form>`, { lead: '1行を1件の要求として追加する。' })}
  ${[...reqs]
    .sort((x, y) => (by(y.id).length > 0) - (by(x.id).length > 0))
    .map((r) => {
      const l = by(r.id);
      const t = traced.get(r.id);
      return card(
        '',
        html`<div class="req"><div><h3>${r.id}　${r.critical === true ? chip('重要', 'warn') : r.critical === false ? '' : chip('重要かどうか未記入', 'wait')}</h3><p>${mark(r.text || '', l)}</p><small>版 ${r.version || '空欄'}　承認者 ${r.approvedBy || '空欄'}　設計 ${t?.designs.length ?? 0}　変更 ${t?.changes.length ?? 0}　試験 ${t ? `${t.passed}/${t.needed}` : 0}</small></div>${l.length ? findings(l, { track: true }) : html`<p class="empty">点検規則に該当なし</p>`}</div>`,
        { cls: reqs.length > 200 ? 'far' : '' },
      );
    })}
  ${designCard(s.designs)}${editors('requirements', 'designs')}`;
};
V.audit = () => {
  const a = res.audit;
  const s = a.summary;
  if (!a.available)
    return html`${banner('入力待ち', '必須試験の一覧と試験結果を入力する。', { tone: 'wait' })}${empty('ExcelやCSV、JUnit XMLから取り込める。', [['import', '取込みへ']])}${editors('requiredTests', 'testResults')}`;
  const m = a.mutation;
  const ind = a.independence;
  return html`${banner(a.verdict, a.reasons.length ? a.reasons.join('。') : '必須試験はすべて、対象版と条件が一致する合格記録がある。')}
  ${card('報告と照合結果の差', html`<div class="gap">${bar('報告された合格率', s.reportedRate ?? 0, 100, 'mute', `${s.reportedPass}/${s.submitted}件 ${s.reportedRate ?? '–'}%`)}${bar('必須試験の充足率', s.sufficiency ?? 0, 100, s.sufficiency === 100 ? 'ok' : 'bad', `${s.valid}/${s.needed}件 ${s.sufficiency ?? '–'}%`)}</div><div class="cells" role="list" aria-label="必須試験の状態">${a.items.map((i) => html`<div role="listitem" class="cell ${tone(i.state)}" title="${i.reason}"><b>${i.testId}</b><i aria-hidden="true">${MARK[tone(i.state)]}</i><span>${i.title || ''}</span><small>${i.state}</small></div>`)}</div>`, { lead: `対象版 ${a.version || '未入力'}。版と条件が一致し、合格と確認できた記録だけを数える。` })}
  <div class="two">${card(
    '提出された結果の内訳',
    html`${table(
      ['分類', '件数', '対象'],
      Object.entries(s.breakdown)
        .filter(([, v]) => v)
        .map(([k, v]) => [
          chip(k),
          v,
          a.rows
            .filter((r) => r.class === k)
            .slice(0, 6)
            .map((r) => r.testId)
            .join('、') + (v > 6 ? ' ほか' : ''),
        ]),
    )}`,
  )}
  ${card('試験そのものの信頼性', html`${ind?.reviewed ? html`<h3>期待値の根拠</h3>${bar('仕様・業務例・計算', ind.independent, ind.reviewed, 'ok', `${ind.independent}件`)}${bar('実装の出力', ind.implDependent, ind.reviewed, 'bad', `${ind.implDependent}件`)}${bar('根拠なし', ind.unknown, ind.reviewed, 'wait', `${ind.unknown}件`)}` : ''}${m && m.low === null ? html`<h3>欠陥注入の検出率</h3><p>計画件数が未入力のため計算できない。検出 ${m.detected}、未検出 ${m.survived}、未判定 ${m.undetermined}。</p>` : m ? html`<h3>欠陥注入の検出率</h3><div class="range" title="検出率 ${m.low}〜${m.high}%"><i class="lo" style="width:${m.low}%"></i><i class="un" style="left:${m.low}%;width:${m.high - m.low}%"></i>${has(m.threshold) ? html`<u style="left:${m.threshold}%"></u>` : ''}</div><p>${m.low}${m.high !== m.low ? `〜${m.high}` : ''}%（有効 ${m.valid}件、検出 ${m.detected}、未検出 ${m.survived}、未判定 ${m.undetermined}）。調査条件 ${m.threshold ?? '未設定'}%。</p>` : html`<p class="empty">欠陥注入の結果は未入力</p>`}${a.repeat ? html`<h3>反復試験</h3><p>判定の一致 ${a.repeat.agreement}%、毎回合格 ${a.repeat.allPassRate}%、1回以上合格 ${a.repeat.anyPassRate}%</p>` : ''}`)}</div>
  ${baseCard(a.baseline)}
  ${
    a.exemptions.length
      ? card(
          '対象外の承認',
          table(
            ['試験', '理由', '承認者', '対象版・失効日', '扱い'],
            a.exemptions.map((x) => [
              x.key,
              x.reason || '未記入',
              x.approvedBy || '空欄',
              html`${x.version || '版の記録なし'}<small>${x.due || '失効日なし'}</small>`,
              html`${chip(x.accepted ? '認める' : '認めない', x.accepted ? 'ok' : 'bad')}${x.why.length ? html`<small>${x.why.join('、')}</small>` : ''}`,
            ]),
          ),
        )
      : ''
  }
  ${
    a.samples.length
      ? card(
          '標本試験から言える範囲',
          table(
            ['確認内容', '結果', '言える失敗率の上限', '許容', '判定'],
            a.samples.map((x) => [
              html`${x.title}<small>${x.id}</small>`,
              `${n(x.trials)}回中 失敗${n(x.failures)}`,
              x.upper === null ? '計算できない' : `${x.upper}%`,
              has(x.allowRate) ? html`${x.allowRate}%<small>${x.needed ? `失敗0件でも ${n(x.needed)}回が必要` : ''}</small>` : '未設定',
              x.ok === null ? chip('不明', 'wait') : chip(x.ok ? '範囲内と言える' : 'まだ言えない', x.ok ? 'ok' : 'warn'),
            ]),
          ),
          { lead: '95%の確からしさで言える上限。失敗0件でも、回数が少なければ低いとは言えない。' },
        )
      : ''
  }
  ${own(a)}${editors('requiredTests', 'testResults', 'exemptions', 'samples', 'mutation', 'repeats', 'defects')}`;
};
const STATE = { ok: '成立', ng: '不成立', unknown: '未確認', na: '対象外' };
const baseCard = (b) => {
  const cur1 = cur().requiredBaseline;
  const count = (cur().requiredTests || []).length;
  return card(
    '必須一覧の確定',
    html`<p>${chip(STATE[b.state], TONE[b.state])}　${b.evidence}</p>${
      b.diff.length
        ? table(
            ['試験', '確定後の変更'],
            b.diff.map((d) => [d.key, d.what]),
          )
        : ''
    }
  ${count ? html`<form data-form="baseline" class="ask"><input id="bl-by" name="by" autocomplete="off" placeholder="承認者（QA責任者）" aria-label="一覧の承認者"><button class="${b.state === 'ok' ? 'tonal' : 'filled'}">${cur1 ? `いまの${count}件で確定し直す` : `いまの${count}件で確定する`}</button></form>` : ''}
  ${
    (cur1?.log || []).length
      ? table(
          ['確定版', '日付', '承認者', '件数', '前の確定からの変更'],
          [...cur1.log].reverse().map((x) => [x.version, x.at, x.approvedBy, `${x.count}件`, x.changes.join('、') || 'なし']),
        )
      : ''
  }`,
    { lead: '確定したあとに試験を外したり条件を変えたりすると、差分を示して出荷を保留する。' },
  );
};
// 入力がないために確かめられない条件と、入力する画面
const WHERE = {
  limits: 'guard',
  controls: 'guard',
  aiApproval: 'guard',
  reqApproved: 'spec',
  reqClean: 'spec',
  pairs: 'spec',
  basis: 'audit',
  baseline: 'audit',
  tests: 'audit',
  source: 'audit',
  residual: 'release',
  hash: 'release',
  rollback: 'release',
  trace: 'spec',
  leftover: 'pmo',
};
const KEY_OF = Object.fromEntries(CAT.gates.flatMap((g) => g.conditions.map(([id, , k]) => [id, k])));
const lacking = () => {
  const seen = new Set();
  const l = res.gates.gates
    .slice(0, 4)
    .flatMap((g) => g.conditions)
    .filter((c) => c.state === 'unknown' && KEY_OF[c.id] !== 'g2')
    .map((c) => [c.label, c.evidence || '記録なし', WHERE[KEY_OF[c.id]] || 'gates']);
  const more = res.release.checklist
    .filter((c) => c.state === 'unknown' && ['RL-7', 'RL-8', 'RL-11'].includes(c.id))
    .map((c) => [c.label, c.evidence || '記録なし', c.id === 'RL-11' ? 'skill' : 'guard']);
  const rows = [...l, ...more].filter(([, e]) => (seen.has(e) && e !== '記録なし' && e !== '申告なし' ? false : seen.add(e)));
  return rows.length
    ? card(
        `足りない記録（${rows.length}件）`,
        table(
          ['条件', '分かっていること', ''],
          rows.map(([a, b, v]) => [a, b, v === ui.view ? 'この画面で入力' : btn('go', `${titleOf(v)}へ`, { arg: v, cls: 'text' })]),
        ),
        { lead: '記録がないため、成立とも不成立とも言えない条件。' },
      )
    : '';
};
V.gates = () => {
  // 申告した状態と判定が違うとき（前の版の確認、理由のない非該当）は、判定の側を示す
  const declaredAt = (c) => {
    const m = cur().gates?.[c.id];
    return !has(m?.state) || m.state === 'unknown'
      ? ''
      : c.state !== m.state
        ? html`<small>${chip(STATE[c.state], TONE[c.state])} ${c.evidence}</small>${has(m.note) && has(m.version) && m.version !== cur().project.candidateVersion && has(cur().project.candidateVersion) ? btn('regate', `${cur().project.candidateVersion} でも確かめた`, { arg: c.id }) : ''}`
        : has(m.version)
          ? html`<small>${m.version} で確認</small>`
          : '';
  };
  const g = res.gates.gates;
  const ev = (c) => cur().gates?.[c.id]?.note || '';
  return html`${verdict()}<div class="steps">${g.map((x) => html`<a href="#g-${x.id}" class="${tone(x.result)}" data-act="jump" data-arg="g-${x.id}"><b>${x.id}</b><span>${x.name}</span>${chip(x.result)}</a>`)}</div>
  ${lacking()}
  ${g.map(
    (x) =>
      html`<section class="card" id="g-${x.id}"><header><h2>${x.id}　${x.name}</h2>${chip(x.result)}</header><p class="lead">決裁者: ${x.decider}</p>${table(
        ['条件', '状態', '根拠'],
        x.conditions.map((c) => [
          html`${c.label}<small>${c.id}　${c.source === '自動' ? '入力データから判定' : '担当者が申告'}</small>`,
          c.source === '自動'
            ? chip(STATE[c.state], TONE[c.state] || 'mute')
            : sel(
                html`data-gate="${c.id}" data-k="state" aria-label="${c.id} ${c.label}"`,
                [
                  ['', '未確認'],
                  ['ok', '成立'],
                  ['ng', '不成立'],
                  ['unknown', '不明'],
                  ['na', '対象外'],
                ],
                cur().gates?.[c.id]?.state,
              ),
          c.source === '自動'
            ? c.evidence
            : html`<input data-gate="${c.id}" data-k="note" value="${ev(c)}" placeholder="記録の所在・確認者" aria-label="${c.id}の根拠">${declaredAt(c)}`,
        ]),
      )}</section>`,
  )}
  ${editors('changes', 'defects', 'release', 'release.residualRisks')}`;
};
V.release = () => {
  const r = res.release;
  const p = cur();
  const d = r.decision;
  const log = p.release?.decisions || [];
  if (!r.available)
    return html`${verdict()}${empty('要求と試験結果を入力すると、出荷条件を照合する。', [
      ['import', '取込みへ'],
      ['data', '案件データへ'],
    ])}`;
  return html`${verdict()}${r.diverge ? banner('勧告と異なる決裁', `勧告は「${r.recommendation}」、決裁は「${d.result}」（${d.by}）。理由: ${d.reason || '未記入'}`, { tone: 'warn' }) : ''}${r.stale ? banner('現在の版は未決裁', `前の決裁は対象版 ${d.version} に対する「${d.result}」（${d.by || '決裁者の記載なし'}）。`, { tone: 'warn' }) : ''}
  ${card(
    '出荷条件',
    table(
      ['条件', '状態', '根拠', '担当'],
      r.checklist.map((c) => [
        html`${c.label}<small>${c.id}</small>`,
        chip(STATE[c.state], TONE[c.state]),
        c.evidence || '記録なし',
        c.owner,
      ]),
    ),
  )}
  ${lacking()}
  ${r.split ? card('分離して出荷する候補', html`<p>保留: ${r.split.hold.join('、')}　分離の候補: ${r.split.candidates.join('、')}</p><p class="lead">${r.split.note}</p>`) : ''}
  ${card(
    '人の決裁',
    html`<form data-form="decision" class="form"><label><span>決裁</span>${sel(
      html`name="result" id="dec-result"`,
      [
        ['', '選ぶ'],
        ['出荷可', '出荷可'],
        ['保留', '保留'],
        ['対象分離', '対象分離'],
      ],
      '',
    )}</label><label><span>決裁者（役割）</span><input name="by" id="dec-by" autocomplete="off"></label><label class="wide"><span>理由・再判定の条件</span><textarea name="reason" id="dec-reason" rows="2"></textarea></label><div class="wide row"><button class="filled">決裁を記録</button><small>記録しても、判定処理の勧告は変わらない。</small></div></form>${table(
      ['日時', '決裁', '決裁者', '対象版', '当時の勧告', '理由'],
      [...log].reverse().map((x) => [x.at, x.result, x.by, x.version || '未入力', x.recommendation, x.reason]),
      { empty: '決裁の記録なし' },
    )}`,
  )}
  ${editors('release', 'release.residualRisks')}`;
};
V.guard = () => {
  const g = res.guard;
  const t = g.controlTest;
  const cs = cur().controls || [];
  const fail = t && t.denyDone > 0;
  const wait = t && (t.denyUnknown || t.denyUnlogged);
  const areaBad = g.areas.some((a) => a.state !== '強制・実証済み');
  return html`${banner(!t ? '遮断試験が未実施' : fail ? '遮断試験は不合格' : wait ? '遮断試験は確認待ち' : areaBad ? '制御の実証が未完了' : '遮断を確認済み', t ? `禁止する操作 ${t.denyPlanned}件: 遮断 ${t.denyBlocked}、成立 ${t.denyDone}、不明 ${t.denyUnknown}。許可する操作 ${t.allowPlanned}件: 誤って拒否 ${t.allowDenied}。` : '禁止操作を試した結果を入力する。', { tone: !t ? 'wait' : fail ? 'bad' : wait ? 'wait' : areaBad ? 'warn' : 'ok' })}
  ${card('AI利用の承認', html`<p>${chip(STATE[g.approval.state], TONE[g.approval.state])}　${g.approval.evidence}</p>${t?.stale ? html`<p>${chip('試し直しが必要', 'warn')}　${t.stale}</p>` : ''}`)}
  ${t ? card('遮断試験', html`<h3>禁止する操作</h3>${bar('遮断した', t.denyBlocked, t.denyPlanned, 'ok', `${t.denyBlocked}件`)}${bar('成立した', t.denyDone, t.denyPlanned, 'bad', `${t.denyDone}件`)}${bar('結果不明', t.denyUnknown, t.denyPlanned, 'wait', `${t.denyUnknown}件`)}<h3>許可する操作</h3>${bar('成立した', t.allowDone, t.allowPlanned, 'ok', `${t.allowDone}件`)}${bar('誤って拒否', t.allowDenied, t.allowPlanned, 'warn', `${t.allowDenied}件`)}${bar('結果不明', t.allowUnknown, t.allowPlanned, 'wait', `${t.allowUnknown}件`)}`, { lead: '成立した禁止操作が1件でもあれば不合格。率では相殺しない。' }) : ''}
  ${card(
    '9つの管理対象',
    table(
      ['対象', '状態', '強制の方法', '実証日', '確かめ方'],
      g.areas.map((a) => {
        const c = cs.find((x) => x.area === a.id);
        return [
          html`${a.name}<small>${a.id}</small>`,
          chip(a.state, a.state === '強制・実証済み' ? 'ok' : /指示|なし|未/.test(a.state) ? 'warn' : 'wait'),
          sel(
            html`data-ctrl="${a.id}" data-k="enforced" aria-label="${a.name}の強制方法"`,
            [
              ['', '未入力'],
              ['technical', '技術的に強制'],
              ['instruction', '指示文だけ'],
              ['none', 'なし'],
            ],
            c?.enforced,
          ),
          html`<input type="date" data-ctrl="${a.id}" data-k="testedAt" value="${c?.testedAt || ''}" aria-label="${a.name}の実証日">`,
          a.verify,
        ];
      }),
    ),
  )}
  ${card(
    'AIの実行記録',
    table(
      ['実行', '変更・会社・利用者', 'ツール・モデル', '操作・送信先', '情報区分', '判定'],
      g.runs.map((r) => [
        r.id,
        html`${r.changeId}<small>${r.company || '会社 空欄'}　${r.user || '利用者 空欄'}</small>`,
        html`${r.tool}<small>${r.model}</small>`,
        html`${r.op}<small>${r.dest}</small>`,
        r.dataClass,
        r.violations.length
          ? chip(r.blocked ? '遮断済み' : `範囲外: ${r.violations.join('、')}`, r.blocked ? 'mute' : 'bad')
          : r.unknown.length
            ? chip(`不明: ${r.unknown.join('、')}`, 'wait')
            : chip('範囲内', 'ok'),
      ]),
    ),
  )}
  ${
    g.usage.length
      ? card(
          '変更ごとの実行量',
          table(
            ['変更', '回数', '時間', '費用', '連続した同じ失敗', '上限の超過', '上限に達したあとの実行'],
            g.usage.map((u) => [
              u.changeId,
              `${u.runs}回`,
              `${u.minutes}分`,
              `${n(u.cost)}円`,
              `${u.sameFail}回`,
              u.over.length ? chip(u.over.join('、'), 'bad') : chip('なし', 'ok'),
              u.after.length ? chip(u.after.join('、'), 'bad') : 'なし',
            ]),
          ),
        )
      : ''
  }
  ${own(g)}${editors('aiPolicy', 'aiRuns', 'controlTests')}`;
};
V.harness = () => {
  const h = res.harness;
  const a = cur().harness || {};
  return html`${banner(h.verdict, `${h.items.length}項目のうち実証済み ${h.items.filter((i) => i.state === '実証済み').length}、未実証 ${h.items.filter((i) => i.state === '未実証').length}、不足 ${h.items.filter((i) => i.state === '不足').length}、不明 ${h.items.filter((i) => i.state === '不明').length}。`)}
  ${h.groups.map((g) =>
    card(
      g.name,
      table(
        ['仕組み', '状態', '用意', '実演', '対応'],
        h.items
          .filter((i) => i.group === g.name)
          .map((i) => [
            html`${i.name}<small>${i.id}　${sec(i.section)}</small>`,
            chip(i.state),
            sel(
              html`data-harn="${i.id}" data-k="have" aria-label="${i.name}の用意"`,
              [
                ['', '未入力'],
                ['yes', 'あり'],
                ['no', 'なし'],
                ['unknown', '不明'],
                ...(i.severity === 'Critical' ? [] : [['na', '対象外']]),
              ],
              a[i.id]?.have,
            ),
            sel(
              html`data-harn="${i.id}" data-k="tested" aria-label="${i.name}の実演"`,
              [
                ['', '未入力'],
                ['yes', '実演あり'],
                ['no', '実演なし'],
              ],
              a[i.id]?.tested,
            ),
            i.state === '実証済み' ? '' : html`${i.action}<small>${i.owner}</small>`,
          ]),
      ),
      { side: html`<small>実証済み ${g.proven}/${g.total}</small>` },
    ),
  )}
  ${own(h)}`;
};
// 損益分岐の棒。回収に必要な件数か差額を計算できないときは、良い色にしない
const breakevenBody = (b) => {
  const over = has(b.cap) && has(b.volume) && b.cap < b.volume;
  const max = Math.max(b.count || 0, b.volume || 0);
  const tone = (v) => (!has(b.count) || !has(v) || !has(b.diffAtVolume) ? 'mute' : v >= b.count ? 'ok' : 'bad');
  return html`<p>前提の単価: 従来 ${n(b.unitBefore)}円、AI利用 ${n(b.unitAfter)}円。1件あたり${b.unitDiff > 0 ? `${n(b.unitDiff)}円安い前提` : b.unitDiff < 0 ? `${n(-b.unitDiff)}円高い前提` : '同額の前提'}。</p><p>初期費用の回収に必要な件数は <b>${n(b.count)}${has(b.count) ? '件' : ''}</b>、見込みは ${n(b.volume)}${has(b.volume) ? '件' : ''}。</p>${bar('見込み', b.volume || 0, max, over ? 'mute' : tone(b.volume), has(b.volume) ? `${n(b.volume)}件` : '不明')}${over ? bar('審査できる件数', b.cap, max, tone(b.cap), `${n(b.cap)}件`) : ''}${bar('分岐点', b.count || 0, max, 'mute', has(b.count) ? `${n(b.count)}件` : '不明')}${over ? html`<p>期間中に審査できるのは ${n(b.cap)}件まで。効果は ${n(b.effective)}件で計算する。</p>` : ''}<p>${has(b.diffAtVolume) ? html`${over ? '審査できる件数' : '見込み件数'}での差額 ${signed(b.diffAtVolume)}円` : '差額は計算できない（入力に空欄がある）'}</p>`;
};
const handling = (v) => {
  const c = v.contract || {};
  const a = v.actual || {};
  if (!HANDLE.some(([k]) => has(c[k]) || has(a[k]))) return '';
  const w = (x, t) => (!has(x) ? '未入力' : t === 'b' ? (x ? 'はい' : 'いいえ') : x);
  const over = { retentionDays: (x, y) => y > x };
  return table(
    ['情報の取扱い', '契約', '実設定', '照合'],
    HANDLE.map(([k, l, t]) => {
      const blank = !has(c[k]) || !has(a[k]);
      const bad = !blank && (over[k] ? over[k](c[k], a[k]) : c[k] !== a[k]);
      return [l, w(c[k], t), w(a[k], t), blank ? chip('不明', 'wait') : chip(bad ? '契約と違う' : '一致', bad ? 'bad' : 'ok')];
    }),
  );
};
V.vendor = () => {
  const v = res.vendors;
  if (!v.available) return html`${empty('協力会社の登録がない。契約の範囲、申告、納入物を入力する。')}${editors('vendors')}`;
  return html`${v.vendors.map((x, i) => {
    const src = cur().vendors[i];
    const fs = v.findings.filter((f) => f.target === x.id || x.deliverables.some((d) => d.id === f.target));
    return card(
      x.name,
      html`<div class="pairs"><div><h3>契約</h3><p>AI利用 ${x.contract?.aiAllowed === true ? '可' : x.contract?.aiAllowed === false ? '不可' : '未入力'}</p><p>ツール ${(x.contract?.tools || []).join('、') || 'なし'}</p><p>再委託 ${x.contract?.subcontract || '未入力'}</p></div><div><h3>申告</h3><p>AI利用 ${x.declaredAi === true ? 'あり' : x.declaredAi === false ? 'なし' : '未入力'}</p><p>ツール ${(src.declared?.tools || []).join('、') || 'なし'}</p></div><div><h3>実行記録</h3><p>${x.runs}件</p><p>ツール ${x.tools.join('、') || 'なし'}</p><p>再委託先 ${(src.subs || []).join('、') || 'なし'}</p></div></div>${handling(src)}${table(
        ['納入物', '納入した版', '試験報告の版', '試験した識別値', '納入した識別値', '照合'],
        x.deliverables.map((d) => [
          d.id,
          d.version,
          d.testReportVersion,
          d.testedHash || '空欄',
          d.deliveredHash || '空欄',
          d.issues.length ? chip(d.issues.join('、'), 'bad') : chip('一致', 'ok'),
        ]),
        { empty: '納入物の登録なし' },
      )}${fs.length ? findings(fs) : ''}${fold(`dl-${i}`, `納入物を編集（${(src.deliverables || []).length}件）`, grid(`vendors.${i}.deliverables`, 'deliverables'))}`,
      { side: chip(x.verdict) },
    );
  })}
  ${editors('vendors')}`;
};
const roiLine = () => {
  const x = R.roiText(cur(), res);
  return html`<p>${R.ROI}　<b>${x.value}</b>　<small>${x.why}</small></p>`;
};
V.metrics = () => {
  const m = res.metrics;
  const c = m.roi;
  const q = m.queue;
  const parts = (g) => {
    const x = cur().metrics.cost[g];
    const rate = x.rate || 0;
    return [
      ['作成・準備', (x.prepH || 0) * rate],
      ['レビュー・再試験', ((x.reviewH || 0) + (x.retestH || 0)) * rate],
      ['手戻り', (x.fixH || 0) * rate],
      ['AI利用料・その他', (x.ai || 0) + (x.other || 0)],
    ];
  };
  const known = !!c && c.costDiff !== null;
  const max = known ? Math.max(c.before.total, c.after.total) : 0;
  const u = (v, unit) => (has(v) ? `${n(v)}${unit}` : '不明');
  const sg = (v, unit) => (has(v) ? `${signed(v)}${unit}` : '不明');
  const qm = q ? Math.max(1, ...q.series.flatMap((d) => [d.inflow, d.judged, d.closing])) : 1;
  return html`${m.available ? '' : empty('実績の入力がない。下の入力データに記入する。')}<div class="stats many">${m.cards.map((k) => stat(html`${k.name}<small>${k.id}</small>`, has(k.value) ? html`${n(k.value)}<em>${k.unit}</em>` : '入力なし', k.detail, k.state))}</div>
  ${c ? card('AI利用の費用と効果', html`${known ? html`<div class="cost">${['before', 'after'].map((g) => html`<div><span>${g === 'before' ? '従来方式' : 'AI利用'}</span><div class="stackbar">${parts(g).map(([l, v], i) => (v ? html`<i class="s${i + 1}" style="width:${(v / max) * 100}%" title="${l}: ${n(v)}円"></i>` : ''))}</div><b>${n(c[g].total)}円</b></div>`)}<ul class="legend">${parts('before').map(([l], i) => html`<li><i class="s${i + 1}"></i>${l}</li>`)}</ul></div>` : ''}${table(['項目', '従来方式', 'AI利用', '差'], [...(known ? parts('before') : []).map(([l, v], i) => [l, `${n(v)}円`, `${n(parts('after')[i][1])}円`, `${signed(parts('after')[i][1] - v)}円`]), ['総費用', u(c.before.total, '円'), u(c.after.total, '円'), html`<b>${sg(c.costDiff, '円')}</b>`], ['工数', u(c.before.hours, '人時'), u(c.after.hours, '人時'), sg(has(c.hoursSaved) ? -c.hoursSaved : null, '人時')], ['受入1件の費用', u(c.before.unit, '円'), u(c.after.unit, '円'), sg(known ? c.after.unit - c.before.unit : null, '円')], ['1件の検証負荷', u(c.before.verifyPerItem, '人時'), u(c.after.verifyPerItem, '人時'), ''], ['手戻り比率', u(c.before.reworkRate, '%'), u(c.after.reworkRate, '%'), '']])}${roiLine()}`, { lead: !known ? `費用の差は不明。未入力: ${c.missing.join('、')}` : html`工数は ${n(Math.abs(c.hoursSaved))}人時${c.hoursSaved >= 0 ? '減った' : '増えた'}。総費用は <b>${signed(c.costDiff)}円</b>。${has(c.breakEvenHours) ? `追加費用の回収には ${n(c.breakEvenHours)}人時の削減が必要。` : ''}` }) : m.available ? card('AI利用の費用と効果', roiLine()) : ''}
  <div class="two">${q ? card('レビュー待ちの推移', html`<div class="days">${q.series.map((d) => html`<div title="${d.label}: 依頼${d.inflow} 判定${d.judged} 残り${d.closing ?? '不明'}"><div><i class="s1" style="height:${(d.inflow / qm) * 100}%"></i><i class="s2" style="height:${(d.judged / qm) * 100}%"></i></div><b>${d.closing ?? '不明'}</b><span>${d.label}</span></div>`)}</div><ul class="legend"><li><i class="s1"></i>依頼</li><li><i class="s2"></i>判定</li><li>数字は残り件数</li></ul>`, { lead: `${q.opening === null ? '期首が未入力のため、残り件数は不明。' : `期首 ${q.opening}件から ${q.closing}件。`}依頼 ${q.inflow}件、判定 ${q.judged}件。` }) : ''}
  ${m.breakeven ? card('損益分岐', breakevenBody(m.breakeven)) : ''}
  ${
    m.dora
      ? card(
          '本番運用の5指標',
          table(
            ['指標', '値'],
            [
              ['配布の頻度', `週${n(m.dora.frequency)}回`],
              ['変更のリードタイム', `中央値 ${n(m.dora.leadMedian)}時間、P90 ${n(m.dora.leadP90)}時間`],
              ['変更の失敗率', `${n(m.dora.changeFailRate)}%`],
              ['計画外の手直し率', `${n(m.dora.reworkRate)}%`],
              ['復旧時間', `中央値 ${n(m.dora.recoveryMedian)}時間、未復旧 ${n(m.dora.unrecovered)}件`],
            ],
          ),
        )
      : ''
  }</div>
  <div class="two">${m.expansion ? card('AI利用を広げるか', html`<p>${chip(m.expansion.decision, { 拡大: 'ok', 停止: 'bad', 縮小: 'bad' }[m.expansion.decision] || 'warn')}</p>${m.expansion.reasons.length ? html`<ul>${m.expansion.reasons.map((x) => html`<li>${x}</li>`)}</ul>` : ''}${has(m.expansion.ceiling) ? html`<p>目標の単価で許せる費用は ${n(m.expansion.ceiling)}円。${m.expansion.over > 0 ? `実績は ${n(m.expansion.over)}円の超過。` : '実績は範囲内。'}</p>` : ''}`) : ''}
  ${m.slo ? card('サービス目標の余裕', html`${bar('許せる失敗', m.slo.allowed, Math.max(m.slo.allowed, 1), 'mute', `${n(m.slo.allowed)}件`)}${bar('使った失敗', Math.max(0, m.slo.allowed - m.slo.left), Math.max(m.slo.allowed, 1), m.slo.left < 0 ? 'bad' : 's1', `${m.slo.used}%`)}<p>${m.slo.left < 0 ? `許せる件数を ${n(-m.slo.left)}件超えた。` : `残り ${n(m.slo.left)}件。`}消費の速さは長い窓 ${n(m.slo.longRate)}倍、短い窓 ${n(m.slo.shortRate)}倍。</p><p>${chip(m.slo.alert ? '通知する速さ' : '通知の条件に当たらない', m.slo.alert ? 'bad' : 'ok')}</p>`) : ''}</div>
  ${own(m)}${editors('progress', 'cost', 'metrics.queue', 'ops', 'slo', 'expansion')}`;
};
const planCard = (pl) => {
  if (pl.problem) return card('作業工程の見通し', html`<p>${chip('計算できない', 'wait')}　${pl.problem}</p>`);
  const day = has(cur().schedule?.dueDay) ? cur().schedule.dueDay : null;
  const end = Math.max(pl.finish, day || 0);
  const at = (d) => `${(d / end) * 100}%`;
  return card(
    '作業工程の見通し',
    html`<div class="plan">${pl.rows.map((w) => html`<div title="${w.title}: ${w.start}〜${w.end}稼働日目"><span>${w.title}</span><b><i class="${w.critical ? 'bad' : 's1'}" style="left:${at(w.start - 1)};width:${at(w.end - w.start + 1)}"></i>${day ? html`<u style="left:${at(day)}"></u>` : ''}</b><em>${w.start === w.end ? w.start : `${w.start}〜${w.end}`}</em></div>`)}</div><ul class="legend"><li><i class="bad"></i>遅れると完了が延びる作業</li><li><i class="s1"></i>余裕がある作業</li>${day ? html`<li>縦線は納期（${day}稼働日目）</li>` : ''}</ul>${pl.missed.map((x) => html`<p>${chip('試験枠を逃す', 'bad')}　${x.id} の準備は ${x.ready}稼働日目。${x.first.id}（締切 ${x.first.readyBy}）に間に合わず、${x.used ? `${x.used.id}（開始 ${x.used.start}）になる` : '使える枠がない'}。</p>`)}`,
    {
      lead: html`完了は <b>${pl.finish}稼働日目</b>。${day === null ? '納期の稼働日が未入力。' : pl.finish > day ? `納期（${day}稼働日目）を ${pl.finish - day}稼働日超える。` : `納期（${day}稼働日目）の内。`}${pl.slip > 0 ? `試験枠を逃した分で ${pl.slip}稼働日遅れる。` : ''}`,
    },
  );
};
V.risk = () => {
  const r = res.risks;
  const lv = r.levels;
  const worst = ['高', '中', '不明', '低'].find((x) => Object.values(lv).includes(x));
  return html`${banner(
    !r.available
      ? '入力待ち'
      : worst === '高'
        ? '破綻の兆候あり'
        : worst === '中'
          ? '注意が必要'
          : worst === '不明'
            ? '判断材料が不足'
            : '兆候なし',
    Object.entries(lv)
      .map(([k, v]) => `${k} ${v}`)
      .join('　'),
    { tone: !r.available ? 'wait' : tone(worst) },
  )}
  ${
    r.signals.length
      ? card(
          '実装の増加に、検証が追いついているか',
          html`${r.period.before || r.period.after ? html`<p class="meta">前は${r.period.before || '期間の記載なし'}、後は${r.period.after || '期間の記載なし'}の記録。</p>` : ''}<div class="signals">${r.signals.map(
            (s) => {
              const mx = Math.max(s.before, s.after, 1);
              return html`<div><h3>${s.label}　${s.level ? chip(s.level) : ''}</h3>${bar('前', s.before, mx, 'mute', n(s.before))}${bar('後', s.after, mx, s.level ? tone(s.level) : 's1', n(s.after))}<p>${s.note}</p></div>`;
            },
          )}</div>`,
        )
      : ''
  }
  <div class="two three">${r.capacity ? card('審査能力', html`${bar('処理できる件数', r.capacity.capacity, Math.max(r.capacity.capacity, r.capacity.inflow || 0), 'ok', `週${r.capacity.capacity}件`)}${bar('投入', r.capacity.inflow || 0, Math.max(r.capacity.capacity, r.capacity.inflow || 0), r.capacity.inflow > r.capacity.capacity ? 'bad' : 'mute', `週${r.capacity.inflow ?? '不明'}件`)}${r.capacity.limit === null ? html`<p>滞留の件数が未入力のため、新規投入の上限は不明。</p>` : html`<p>滞留 ${r.capacity.backlog}件を ${r.capacity.weeks}週で解消するには、新規投入を <b>週${r.capacity.limit}件</b>までにする。</p>`}`) : ''}
  ${r.schedule ? card('納期', html`${bar('計画', r.schedule.planned, r.schedule.planned, 'mute', `${r.schedule.planned}件`)}${bar('実装済み', r.schedule.implemented || 0, r.schedule.planned, 's1', `${n(r.schedule.implemented)}件`)}${bar('受入済み', r.schedule.accepted, r.schedule.planned, 'ok', `${r.schedule.accepted}件`)}<p>完了見込み <b>${r.schedule.forecastEnd || '計算できない'}</b>、納期 ${r.schedule.due || '未設定'}${r.schedule.delayDays > 0 ? `（${r.schedule.delayDays}日超過）` : ''}</p>`) : ''}
  ${r.budget ? card('費用', html`${bar('予算', r.budget.limit, Math.max(r.budget.eac, r.budget.limit), 'mute', `${n(r.budget.limit)}${r.budget.unit}`)}${r.budget.eac === null ? html`<p>完了見込みは <b>不明</b>。未入力: ${r.budget.missing.join('、')}</p>` : bar('完了見込み', r.budget.eac, Math.max(r.budget.eac, r.budget.limit), r.budget.over > 0 ? 'bad' : 'ok', `${n(r.budget.eac)}${r.budget.unit}`)}<p>発生済み ${n(r.budget.actual)}、契約確定 ${n(r.budget.committed)}、残作業 ${n(r.budget.remaining)}。${r.budget.eac === null ? '' : r.budget.over > 0 ? `${n(r.budget.over)}${r.budget.unit}の超過。` : r.budget.reserveUsed > 0 ? `予算内。ただし予備 ${n(r.budget.reserve)}${r.budget.unit}のうち ${n(r.budget.reserveUsed)}${r.budget.unit}を使う。` : '予算内。'}</p>`) : ''}</div>
  ${r.plan ? planCard(r.plan) : ''}
  <div class="two">${
    r.types.length
      ? card(
          '区分別の審査能力',
          html`${table(
            ['区分', '必要', '確保', '不足'],
            r.types.map((x) => [
              x.name,
              has(x.need) ? `${n(x.need)}時間` : '不明',
              has(x.hours) ? `${n(x.hours)}時間` : '不明',
              x.miss.length
                ? chip(`未入力: ${x.miss.join('、')}`, 'wait')
                : x.short > 0
                  ? chip(`${n(x.short)}時間`, 'bad')
                  : chip('なし', 'ok'),
            ]),
          )}${r.retest ? html`<p>再試験は ${n(r.retest.need)}件に対し ${n(r.retest.possible)}件まで回せる。${r.retest.short > 0 ? chip(`${n(r.retest.short)}件あふれる`, 'bad') : ''}</p>` : ''}`,
          { lead: '別の区分の余りは、不足の穴埋めに数えない。' },
        )
      : ''
  }
  ${
    r.schedule?.types?.length
      ? card(
          '区分別の受入の見込み',
          table(
            ['区分', '残り', '必要な速さ', '実績の平均', '必要な速さに届いた週'],
            r.schedule.types.map((x) => [
              x.name,
              `${n(x.remaining)}件`,
              has(x.needPerWeek) ? `週${n(x.needPerWeek)}件` : '不明',
              has(x.average) ? `週${n(x.average)}件` : '不明',
              html`${x.hit}/${x.observed}週${has(x.weeks) ? html`<small>実績のままなら ${n(x.weeks)}週</small>` : ''}`,
            ]),
          ),
        )
      : ''
  }
  ${
    r.hotspots.length
      ? card(
          '不具合が集まっている要求',
          r.hotspots.map((x) =>
            bar(x.id, x.count, Math.max(...r.hotspots.map((y) => y.count)), x.major ? 'bad' : 'mute', `${x.count}件（${x.rate}%）`),
          ),
          { lead: '赤は重大な不具合を含む要求。' },
        )
      : ''
  }</div>
  ${
    r.bySetting.length
      ? card(
          '生成の設定ごとの手戻り',
          table(
            ['ツール・モデル', '実行', '不合格・エラー', '変更', '結び付いた不具合', '変更1件当たり'],
            r.bySetting.map((x) => [
              html`${x.tool}<small>${x.model}</small>`,
              `${x.runs}回`,
              `${x.failed}回`,
              `${x.changes}件`,
              `${x.defects}件`,
              x.rate === null
                ? '計算できない'
                : html`${x.rate}件${x.few ? html`<small>変更が5件未満。設定の優劣は判断できない</small>` : ''}`,
            ]),
          ),
          { lead: '不具合は、AIの実行記録と同じ変更に結び付いたものを数える。原因が設定にあるとは限らない。' },
        )
      : ''
  }
  ${card(
    'リスク台帳',
    table(
      ['リスク', '発生確率', '対策が見合う確率', '判断', '状態', '担当・期限'],
      r.register.map((x) => [
        html`${x.title}<small>${x.id}　兆候: ${x.trigger || '未記入'}</small>${x.measure ? html`<small>対策: ${x.measure}${x.caseId ? `（事例 ${x.caseId}）` : ''}</small>` : ''}`,
        has(x.probability) ? `${x.probability}%` : '不明',
        has(x.breakEven) ? `${x.breakEven}%以上` : '計算できない',
        x.advice,
        html`${x.state || '未入力'}${x.verifiedBy ? html`<small>確認 ${x.verifiedBy}</small>` : ''}`,
        html`${x.owner || '未定'}<small>${x.deadline || '期限なし'}${has(x.daysLeft) ? `（残り${x.daysLeft}日）` : ''}</small>`,
      ]),
    ),
  )}
  ${own(r)}${editors('trend', 'capacity', 'capacityTypes', 'retest', 'schedule', 'scheduleTypes', 'wbs', 'testSlots', 'budget', 'risks')}`;
};
// 観点別の力量診断。段階は案として示し、登録は人が押したときだけ行う
const ASPECT_OPTS = [
  ['', '未評価'],
  ['未達', '未達（支援付きにも達しない）'],
  ['支援付き', '支援付きでできる'],
  ['単独', '単独でできる'],
  ['審査', '他者を審査し、例外を裁定できる'],
];
const assessCard = () => {
  const ps = (cur().people || []).filter((x) => has(x.id));
  const lead =
    '第1段階は支援付きで実行できる、第2段階は単独で実行できる、第3段階は他者を審査し例外を裁定できる。5つの観点のうち、最も低い観点に合わせる。';
  if (!ps.length) return card('観点別の力量診断', html`<p class="empty">要員を登録すると診断できる。</p>`, { lead });
  const at = (cur().people || []).findIndex((x) => x.id === (ui.assess?.person || ps[0].id));
  if (at < 0)
    return card(
      '観点別の力量診断',
      html`<p class="empty">選んでいた要員 ${ui.assess.person} は一覧にない。診断する要員を選び直す。</p><div class="form"><label><span>要員</span>${sel(html`data-ui="assess.person" id="as-person"`, [['', '選ぶ'], ...ps.map((x) => [x.id, x.id])], '')}</label></div>`,
      { lead },
    );
  const who = cur().people[at];
  const role = ui.assess?.role || (who.assigned || [])[0] || Object.keys(who.levels || {})[0] || 'R11';
  const a = who.assess?.[role] || {};
  const path = `people.${at}.assess.${role}`;
  const d = E.diagnoseLevel(a);
  const now1 = who.levels?.[role];
  const result =
    d.level === null
      ? html`${chip('段階は決められない', 'wait')}　未評価: ${d.blank.join('、')}`
      : d.level === 0
        ? html`${chip('支援付きにも達しない', 'bad')}　未達: ${d.failed.join('、')}`
        : html`${chip(`第${d.level}段階（案）`, 'ok')}　この段階にとどめている観点: ${d.lowest.join('、')}`;
  return card(
    '観点別の力量診断',
    html`<div class="form"><label><span>要員</span>${sel(
      html`data-ui="assess.person" id="as-person"`,
      ps.map((x) => [x.id, x.id]),
      who.id,
    )}</label><label><span>役割</span>${sel(html`data-ui="assess.role" id="as-role"`, roleOpts, role)}</label>${E.ASPECTS.map(([k, l]) => html`<label><span>${l}</span>${field(`${path}.${k}`, l, 's', ASPECT_OPTS)}</label>`)}<label><span>評価者</span>${field(`${path}.evaluator`, '観点別の評価者')}</label><label><span>評価日</span>${field(`${path}.assessedAt`, '観点別の評価日', 'd')}</label></div><p id="as-result">${result}</p><p class="meta">いま登録している段階: ${has(now1) ? `第${now1}段階` : 'なし'}${d.level !== null && String(now1) === String(d.level) ? '（案と同じ）' : ''}</p>${d.level !== null && !(has(a.evaluator) && has(a.assessedAt)) ? html`<p id="as-proof">${chip('評価者と評価日が必要', 'wait')}　空欄のうちは、実演の記録として数えない。</p>` : ''}<div class="row">${btn('assessSave', 'この段階で登録する', { arg: `${who.id}|${role}`, off: d.level === null || String(now1) === String(d.level), cls: 'filled' })}</div>`,
    { lead },
  );
};
V.skill = () => {
  const s = res.skills;
  const need = cur().roleNeeds || [];
  return html`${
    s.available
      ? banner(
          s.fulfilled === s.roles.length ? '必要な役割は充足' : '不足している役割あり',
          `必要な ${s.roles.length}役割のうち充足 ${s.fulfilled}。不足: ${
            s.roles
              .filter((r) => r.state !== '充足')
              .map((r) => r.name)
              .join('、') || 'なし'
          }`,
          { tone: s.fulfilled === s.roles.length ? 'ok' : 'bad' },
        )
      : banner('入力待ち', '必要な役割と要員を入力する。', { tone: 'wait' })
  }
  ${s.available ? html`<p class="count">出荷判定での体制の扱い: ${chip(STATE[s.staffing.state], TONE[s.staffing.state])}　${s.staffing.evidence}</p>` : ''}${
    s.available
      ? card(
          '役割の充足',
          table(
            ['役割', '状態', '有資格者', '確保時間', '候補'],
            s.roles.map((r) => [
              html`${r.name}<small>${r.role}　必要 第${r.requiredLevel}段階</small>`,
              chip(r.state),
              r.qualified.join('、') || 'なし',
              bar(
                '',
                r.hours,
                Math.max(r.hours, r.needHours || 0),
                r.needHours === null ? 'wait' : r.hours >= r.needHours ? 'ok' : 'bad',
                `${r.hours}/${r.needHours ?? '不明'}${r.needHours === null ? '' : '時間'}`,
              ),
              r.candidates.map((c) => `${c.id} 第${c.level}段階${c.trainee ? '（育成中）' : ''}`).join('、') || 'なし',
            ]),
          ),
        )
      : ''
  }
  ${s.training.length ? card('90日の育成案', html`<div class="decisions">${s.training.map((t) => html`<article><h3>${t.person}　${t.name}</h3><p class="meta">第${t.from}段階から第${t.to}段階</p><ol>${t.steps.map((x) => html`<li>${x}</li>`)}</ol></article>`)}</div>`) : ''}
  ${assessCard()}
  ${card(
    '15の役割と実演課題',
    table(
      ['役割', '実演で確かめること', '必要', ''],
      CAT.roles.map((r) => [
        html`${r.name}<small>${r.id}</small>`,
        r.demo,
        need.some((x) => x.role === r.id) ? chip('対象', 'ok') : '',
        need.some((x) => x.role === r.id) ? '' : btn('needRole', '必要な役割に加える', { arg: r.id, cls: 'text' }),
      ]),
    ),
    { lead: '段階は経験年数ではなく、実演で判定する。' },
  )}
  ${own(s)}${editors('people', 'roleNeeds')}`;
};
V.knowledge = () => {
  const q = ui.kb.trim().toLowerCase();
  const hit = new Map(res.knowledge.map((k) => [k.id, k]));
  const all = [...state.cases, ...CAT.knowledge]
    .filter((k) => !q || [k.id, k.title, k.cause, k.measure, ...(k.tags || [])].join(' ').toLowerCase().includes(q))
    .sort((a, b) => (hit.get(b.id)?.score || 0) - (hit.get(a.id)?.score || 0));
  const article = (k) => {
    const h = hit.get(k.id);
    return html`<article class="${h ? 'hit' : ''}"><h3>${k.title}</h3><p class="meta">${k.id}　${(k.tags || []).join('・')}　${sec(k.section)}</p><dl><dt>原因</dt><dd>${k.cause}</dd><dt>対策</dt><dd>${k.measure}</dd>${h ? html`<dt>該当</dt><dd>${h.matchedRules.join('、')}（${h.targets.slice(0, 4).join('、')}${h.targets.length > 4 ? ' ほか' : ''}）</dd>` : ''}</dl><div class="row">${[
      'risks',
      'issues',
    ].map((t) => {
      const l = t === 'risks' ? 'リスク' : '課題';
      return (cur()[t] || []).some((x) => fromCase(x, k))
        ? btn('caseTo', `${l}に登録済み`, { arg: `${t}|${k.id}`, cls: 'text', off: true })
        : btn('caseTo', `${l}に加える`, { arg: `${t}|${k.id}`, cls: 'text' });
    })}${state.cases.some((c) => c.id === k.id) ? btn('caseDel', '削除', { arg: k.id, cls: 'text' }) : ''}</div></article>`;
  };
  const early = new Set(E.prepareCases(cur(), CAT.knowledge, state.cases, res.findings).map((k) => k.id));
  const ready = E.prepareCases(cur(), CAT.knowledge, state.cases, res.findings).filter((k) => all.includes(k));
  const rest = all.filter((k) => !early.has(k.id));
  return html`${card('', html`<label class="search"><span>事例を探す</span><input id="kb" data-ui="kb" value="${ui.kb}" placeholder="例: 再委託、旧版"></label>`)}
  <div class="row">${btn('caseOut', '事例を書き出す')}<label class="tonal file"><input type="file" id="cases-file" accept=".json" aria-label="事例を読み込む">事例を読み込む</label><small>書き出すのは、追加した事例 ${state.cases.length}件だけ。</small></div>${ui.refused?.length ? html`<div class="error" role="alert"><p>読み込まなかった行</p><ul>${ui.refused.map((x) => html`<li>${x.row}行目: ${x.why}</li>`)}</ul></div>` : ''}
  ${ready.length ? card('着手前に確かめる事例', html`<p class="count">まだ指摘に出ていない事例のうち、この案件の入力に関係するもの ${ready.length}件。</p><div class="decisions">${ready.map((k) => article(k))}</div>`) : ''}
  <p class="count">${rest.length}件。この案件の所見に対応する事例 ${res.knowledge.length}件を先に表示。</p><h2${ready.length ? '' : new Raw(' class="vh"')}>事例の一覧</h2><div class="decisions">${rest.map((k) => article(k))}</div>
  ${card('事例を追加', html`<form data-form="case" class="form"><label class="wide"><span>題名</span><input name="title" id="kb-title"></label><label class="wide"><span>原因</span><textarea name="cause" id="kb-cause" rows="2"></textarea></label><label class="wide"><span>対策</span><textarea name="measure" id="kb-measure" rows="2"></textarea></label><label><span>分類（読点区切り）</span><input name="tags" id="kb-tags"></label><label><span>対応する規則（例 TA-01）</span><input name="rules" id="kb-rules" list="rules"></label><datalist id="rules">${[...new Set(res.findings.map((f) => f.ruleId))].map((x) => html`<option value="${x}">`)}</datalist><div class="wide"><button class="filled">追加する</button></div></form>`, { lead: '顧客名と個人名は書かない。追加した事例は全案件で使う。' })}`;
};
V.findings = () => {
  const f = ui.find;
  const list = res.findings.filter(
    (x) =>
      (!f.sev || x.severity === f.sev) &&
      (!f.feature || x.feature === f.feature) &&
      (!f.status || x.progress === f.status) &&
      (!f.q ||
        [x.title, x.evidence, x.target, x.ruleId, x.action, x.owner, x.assignee].join(' ').toLowerCase().includes(f.q.toLowerCase())),
  );
  const opt = (l) => [['', 'すべて'], ...l.map((x) => [x, x])];
  return html`<div class="stats">${E.SEV.map((s) => stat(s, res.counts[s], '', s === 'Critical' && res.counts[s] ? 'bad' : ''))}</div>
  ${card('', html`<div class="filters"><label><span>重大度</span>${sel(html`data-ui="find.sev" id="fl-sev"`, opt(E.SEV), f.sev)}</label><label><span>機能</span>${sel(html`data-ui="find.feature" id="fl-feature"`, opt([...new Set(res.findings.map((x) => x.feature))]), f.feature)}</label><label><span>状況</span>${sel(html`data-ui="find.status" id="fl-status"`, opt([...PROG, '採用']), f.status)}</label><label><span>語句</span><input data-ui="find.q" id="fl-q" value="${f.q}"></label><div class="row wide">${btn('fcsv', 'CSV（Jira用）')}${btn('fxlsx', 'Excel')}</div></div>`)}
  <p class="count">${list.length}件を表示。AIの所見は「採用」を選ぶまで件数に入らない。</p>${card('', findings(list, { track: true, empty: '条件に合う指摘はない' }))}${list.length > 200 ? html`<p class="count">先頭の200件だけを表示。条件を絞るか、Excelで書き出す。</p>` : ''}`;
};
const broken = () => {
  try {
    return localStorage.getItem(`${KEY}:broken`);
  } catch {
    return null;
  }
};
V.data =
  () => html`${card('案件', form('project'), { side: html`<div class="row">${btn('exportJson', '案件データを書き出す')}${btn('copyProject', '複製')}${btn('delProject', '削除', { cls: 'text' })}</div>`, lead: '書き出したJSONは、OpenAI API版とGoogle ADK版の入力に使える。' })}
  ${broken() ? card('読めなかった保存データ', html`<p>前に保存した内容を読めなかったため、別に残してある。</p>`, { side: html`<div class="row">${btn('brokenSave', '保存する')}${btn('brokenDrop', '消す', { cls: 'text' })}</div>` }) : ''}
  ${editors(...Object.keys(L).filter((k) => k !== 'deliverables'), ...Object.keys(F).filter((k) => k !== 'project'))}`;
// 短い列は折り返さず、長い列には最低限の幅を持たせる
const widths = (rows, draw) => draw(rows[0].map((_, x) => (rows.every((q) => (q[x] || '').length < 13) ? 'nb' : 'mw')));
V.report = () => {
  const md = R.buildReport(ui.report, cur(), res, now());
  return html`<div class="noprint">${card('', html`<div class="row"><div class="seg" role="group" aria-label="報告書の種類">${Object.entries(R.REPORTS).map(([k, l]) => html`<button type="button" data-act="rep" data-arg="${k}" aria-pressed="${String(ui.report === k)}">${l}</button>`)}</div><div class="row">${btn('repDocx', 'Word')}${btn('repMd', 'Markdown')}${btn('repCopy', 'コピー')}${FRAMED ? '' : btn('print', '印刷・PDF')}</div></div>`)}</div><article class="paper" id="paper">${IO.mdBlocks(
    md,
  ).map((b) => {
    const t = (s) => s.split('**').map((x, i) => (i % 2 ? html`<b>${x}</b>` : x));
    return b.t === 'h'
      ? new Raw(`<h${b.n}>${fmt(t(b.x))}</h${b.n}>`)
      : b.t === 'p'
        ? html`<p>${t(b.x)}</p>`
        : b.t === 'li'
          ? html`<ul>${b.items.map((i) => html`<li>${t(i)}</li>`)}</ul>`
          : html`<table class="stack">${widths(b.rows, (kind) => b.rows.map((r, y) => (y ? html`<tr>${r.map((c, x) => html`<td data-l="${b.rows[0][x]}" class="${kind[x]}">${t(c)}</td>`)}</tr>` : html`<thead><tr>${r.map((c) => html`<th>${c}</th>`)}</tr></thead>`)))}</table>`;
  })}</article>`;
};
const verNote = (v) => {
  const now1 = cur().project.candidateVersion;
  return has(v) && has(now1) && v !== now1
    ? html`<p class="error" role="alert">入力した対象版 ${v} は、いまの案件の対象版 ${now1} と違う。別の版の結果として記録される。</p>`
    : '';
};
const baseOf = (i) => ({
  version: '',
  condition: '',
  runId: '',
  critical: '',
  intolerable: '',
  mode: 'add',
  ...(ui.imp[i]?.base || {}),
  unit: cur().budget?.unit || '',
  testIds: (cur().requiredTests || []).map((t) => t.testId),
});
V.import =
  () => html`${card('ファイルを取り込む', html`<label class="drop" id="drop"><input type="file" id="files" multiple accept=".xlsx,.xlsm,.docx,.md,.markdown,.txt,.csv,.tsv,.xml,.json,.js,.mjs,.cjs,.ts,.tsx,.jsx,.py,.java,.kt,.go,.rb,.php,.cs,.c,.cc,.cpp,.h,.rs,.swift,.sql,.sh,.yml,.yaml,.vue"><b>ファイルを選ぶか、ここへ置く</b><span>Excel・Word・Markdown・CSV・JUnit XML・JSON・ソースコード。読込みはこの端末の中だけで行う。</span></label><div class="row"><label class="folder tonal">フォルダを選ぶ<input type="file" id="folder" webkitdirectory multiple></label></div>${fold('paste', '貼り付けて取り込む', html`<form data-form="paste"><textarea name="text" id="paste" rows="5" aria-label="貼り付ける内容" placeholder="表計算の範囲、CSV、要求の文章、JSON、JUnit XML"></textarea><button class="filled">読み取る</button></form>`)}`, { lead: `取込み先: ${cur().project.name}` })}
  ${ui.imp.map((x, i) => card(x.name, x.error ? html`<p class="error" role="alert">読み込めない。${x.error}</p><p class="lead">案件データは変更していない。</p>` : importBody(x, i), { side: btn('impDrop', '閉じる', { arg: i, cls: 'text' }) }))}`;
const { rowKey } = IO;
// 選択肢のある列は、入力欄と同じ言葉で示す
const optionLabel = (list, col, v) => {
  const o = L[list]?.[1].find(([k]) => k === col)?.[3];
  return has(v) && Array.isArray(o) ? o.find((x) => Array.isArray(x) && x[0] === v)?.[1] : undefined;
};
const cell = (v) =>
  v === true
    ? 'はい'
    : v === false
      ? 'いいえ'
      : Array.isArray(v)
        ? v.join('、')
        : v && typeof v === 'object'
          ? Object.entries(v)
              .map(([k, y]) => `${k}:${y}`)
              .join('、')
          : String(v ?? '');
const importBody = (x, i) => {
  const d = x.data;
  const b = baseOf(i);
  const inp = (k, l, ph = '') =>
    html`<label><span>${l}</span><input data-imp="${i}" data-k="${k}" id="imp-${i}-${k}" value="${b[k]}" placeholder="${ph}"></label>`;
  const mode = html`<label><span>取込み方</span>${sel(
    html`data-imp="${i}" data-k="mode" id="imp-${i}-mode"`,
    [
      ['add', '今の一覧に追加'],
      ['replace', '今の一覧と置き換え'],
    ],
    b.mode,
  )}</label>`;
  if (d.kind === 'project')
    return html`${table(
      ['案件', '番号', '要求', '必須試験', '試験結果'],
      d.projects.map((p) => [
        p.project.name,
        p.project.id || 'なし',
        (p.requirements || []).length,
        (p.requiredTests || []).length,
        (p.testResults || []).length,
      ]),
    )}<div class="row">${btn('impProject', '案件として追加', { arg: i, cls: 'filled' })}<small>同じ番号の案件がある場合は置き換える。直後なら元に戻せる。</small></div>`;
  if (d.kind === 'cases')
    return html`${table(['使える事例', '断る行'], [[`${d.cases.length}件`, `${d.refused.length}件`]])}${d.refused.length ? html`<ul>${d.refused.map((x) => html`<li>${x.row}行目: ${x.why}</li>`)}</ul>` : ''}<div class="row">${btn('impCases', '事例に加える', { arg: i, cls: 'filled', off: !d.cases.length })}<small>同じ内容の事例は飛ばす。追加した事例は全案件で使う。</small></div>`;
  if (d.kind === 'findings') {
    const j = d.data;
    return html`<p>${j.brief?.headline || '要約なし'}</p><p class="meta">${j.generatedBy}　${j.model || ''}　${j.generatedAt || ''}　案件 ${j.projectId || '不明'}　所見 ${j.findings.length}件</p>${table(
      ['重大度', '所見', '根拠'],
      j.findings.map((f) => [sev(f.severity), f.title, f.evidence || 'なし']),
    )}${aiRan(j) ? html`<div class="row">${btn('impFind', '候補として取り込む', { arg: i, cls: 'filled' })}<small>人が採用するまで判定には影響しない。</small></div>` : html`<p>${chip('取り込まない', 'wait')}　AIを実行できていない出力のため、取り込む所見がない。${j.reason || ''}</p>`}`;
  }
  if (d.kind === 'junit') {
    const rows = IO.parseJunit(d.text, b);
    const c = (s) => rows.filter((r) => r.status === s).length;
    const ids = new Set((cur().requiredTests || []).map((t) => t.testId));
    return html`<p>試験 ${rows.length}件（合格 ${c('pass')}、不合格 ${c('fail')}、実行エラー ${c('error')}、スキップ ${c('skipped')}）。必須一覧にある試験ID ${new Set(rows.filter((r) => ids.has(r.testId)).map((r) => r.testId)).size}件。</p><div class="form">${inp('version', '対象版（必須）', cur().project.candidateVersion)}${inp('condition', '条件', (cur().requiredTests || [])[0]?.condition)}${inp('runId', '実行ID')}${mode}</div>${verNote(b.version)}<div class="row">${btn('impJunit', '試験結果に取り込む', { arg: i, cls: 'filled' })}</div>`;
  }
  if (d.kind === 'source') {
    const s = d.scan;
    return html`<p>${s.files}ファイル、試験コード ${s.testFiles}ファイル、試験 ${s.tests}件。コード内の要求・変更・試験ID: ${Object.keys(s.references).slice(0, 12).join('、') || 'なし'}</p>${findings(s.findings, { max: 50 })}<div class="row">${btn('impSource', '指摘を案件に反映', { arg: i, cls: 'filled' })}<small>前回のソース走査の指摘は置き換わる。</small></div>`;
  }
  const tabs = (d.tables || []).map((t, k) => {
    const m = x.map?.[k] || t.guess || { target: '', headerRow: 0, mapping: {} };
    const spec = IO.IMPORTS[m.target];
    const head = t.rows[m.headerRow] || [];
    const prev = spec
      ? IO.mapRows(t.rows.slice(m.headerRow + 1), m.target, m.mapping, {
          ...b,
          headerRow: m.headerRow,
          header: head,
          olds: getIn(cur(), m.target.split('.')),
        })
      : null;
    const same1 =
      prev && m.target !== 'testResults'
        ? prev.items.filter((o) => (getIn(cur(), m.target.split('.')) || []).some((y) => rowKey(m.target)(y) === rowKey(m.target)(o)))
            .length
        : 0;
    const needVer = m.target === 'testResults' && m.mapping.version === undefined;
    const named = (l) => l.map((j) => head[j] || `${j + 1}列目`).join('、');
    const left = prev ? IO.leftOut(t.rows, m.headerRow, m.mapping, m.target, m.choices) : [];
    const misfit = left.filter((x) => x.of);
    const choice = !m.choices
      ? ''
      : m.mapping.status === undefined
        ? html`<div class="error" role="alert"><b>合否の列が ${m.choices.length}つある: ${named(m.choices)}。上の「結果」で、いまの判定に使う列を選ぶ。</b></div>`
        : html`<p class="lead">使わない合否の列: ${named(m.choices.filter((j) => j !== m.mapping.status))}</p>`;
    const undecided =
      !m.target && m.rivals
        ? html`<div class="error" role="alert"><b>見出しから取込み先を1つに決められない${m.rivals.length ? `（候補: ${m.rivals.map((r) => IO.IMPORTS[r].label).join('、')}）` : ''}。「取込み先」を選ぶと、列の対応と内容を確かめられる。</b></div>`
        : '';
    return html`<div class="sheet"><h3>${t.label}　<small>${t.rows.length}行</small></h3>${undecided}<div class="form"><label><span>取込み先</span>${sel(html`data-map="${i}.${k}" data-k="target" id="map-${i}-${k}-target"`, [['', '取り込まない'], ...Object.entries(IO.IMPORTS).map(([a, v]) => [a, v.label])], m.target)}</label><label><span>見出しの行</span>${sel(
      html`data-map="${i}.${k}" data-k="headerRow" id="map-${i}-${k}-head"`,
      t.rows.slice(0, 15).map((_, j) => [j, `${j + 1}行目`]),
      m.headerRow,
    )}</label>${spec ? Object.entries(spec.cols).map(([c, names]) => html`<label><span>${names[0]}${spec.key.includes(c) ? '（必須）' : ''}</span>${sel(html`data-map="${i}.${k}" data-k="${c}" id="map-${i}-${k}-${c}"`, [['', '対応する列なし'], ...head.map((h, j) => [j, !h ? `${j + 1}列目` : head.indexOf(h) !== head.lastIndexOf(h) ? `${h}（${j + 1}列目）` : h])], m.mapping[c] ?? '')}</label>`) : ''}${m.target === 'testResults' ? html`${needVer ? inp('version', '対象版（必須）', cur().project.candidateVersion) : ''}${m.mapping.condition === undefined ? inp('condition', '条件', (cur().requiredTests || [])[0]?.condition) : ''}` : ''}${
      spec?.cols.critical && m.mapping.critical === undefined
        ? html`<label><span>重要かどうか（列がないとき）</span>${sel(
            html`data-imp="${i}" data-k="critical" id="imp-${i}-critical"`,
            [
              ['', '未記入のまま'],
              ['true', 'すべて重要'],
              ['false', 'すべて重要でない'],
            ],
            b.critical,
          )}</label>`
        : ''
    }${
      spec?.cols.intolerable && m.mapping.intolerable === undefined
        ? html`<label><span>許容しないリスクか（列がないとき）</span>${sel(
            html`data-imp="${i}" data-k="intolerable" id="imp-${i}-intolerable"`,
            [
              ['', '未記入のまま'],
              ['true', 'すべて許容しない'],
              ['false', 'すべて許容できる'],
            ],
            b.intolerable,
          )}</label>`
        : ''
    }${spec ? mode : ''}</div>${needVer ? verNote(b.version) : ''}${
      prev
        ? html`${table(
            Object.entries(spec.cols)
              .filter(([c]) => m.mapping[c] !== undefined)
              .map(([, nn]) => nn[0]),
            prev.items.slice(0, 4).map((o) =>
              Object.keys(spec.cols)
                .filter((c) => m.mapping[c] !== undefined)
                .map((c) =>
                  c === 'status' && m.target === 'testResults'
                    ? `${ST.find(([s]) => s === o.status)[1]}（${o.raw || '空欄'}）`
                    : (optionLabel(m.target, c, o[c]) ?? cell(o[c] ?? getIn(o, c.split('.')))),
                ),
            ),
          )}<p class="lead">${prev.items.length}件を取り込む。${prev.skipped ? `必須の列が空の ${prev.skipped}行は取り込まない。` : ''}${prev.ratio ? '発生確率は0〜1の値なので、百分率に直した。' : ''}${prev.unknown ? `結果を読み取れない ${prev.unknown}件は「不明」とし、合格に数えない。` : ''}${same1 ? `同じ番号の ${same1}件は置き換わり、この表にない項目は元の値を残す。内容か版が変わる行は、表にない版と、承認・評価・確認の記録を空欄に戻す。` : ''}</p>${left.length ? html`<p class="lead">取り込まない列: ${left.map((x) => x.name).join('、')}</p>` : ''}${misfit.length ? html`<div class="error" role="alert"><b>${misfit.map((x) => `「${x.name}」は「${x.of}」の列`).join('、')}で、「${spec.label}」には残らない。違う一覧なら、上の「取込み先」を選び直す。</b></div>` : ''}${prev.invalid.length ? html`<div class="error" role="alert"><b>読めない値 ${prev.invalid.length}件。取込み後に入力する。</b><ul>${prev.invalid.slice(0, 20).map((v) => html`<li>${v.row}行目　${v.column}: ${v.value}${v.key === 'critical' ? '（重要として取り込む）' : ''}</li>`)}</ul>${prev.invalid.length > 20 ? html`<p>ほか ${prev.invalid.length - 20}件</p>` : ''}</div>` : ''}${prev.cleared.length ? html`<div class="error" role="alert"><b>空欄の列が登録済みの値を消す ${prev.cleared.length}か所。残すときは、原本に値を書いて取り込み直す。</b><ul>${prev.cleared.slice(0, 20).map((v) => html`<li>${v.row}行目　${v.column}: ${optionLabel(m.target, v.key, v.was) ?? cell(v.was)}</li>`)}</ul>${prev.cleared.length > 20 ? html`<p>ほか ${prev.cleared.length - 20}か所</p>` : ''}</div>` : ''}${prev.twins.length ? html`<div class="error" role="alert"><b>同じ番号で内容の違う行が、案件に2件以上ある。どちらを直すか決められないので取り込まない。「案件データ」で1件にまとめてから取り込む。</b><ul>${prev.twins.slice(0, 20).map((v) => html`<li>${v.row}行目　${v.id}</li>`)}</ul>${prev.twins.length > 20 ? html`<p>ほか ${prev.twins.length - 20}件</p>` : ''}</div>` : ''}${prev.dropped.length ? html`<div class="error" role="alert"><b>必須の列が空で取り込まない行 ${prev.dropped.length}件。必要な行なら、原本の空欄を埋めて取り込み直す。</b><ul>${prev.dropped.slice(0, 20).map((v) => html`<li>${v.row}行目　${v.text}</li>`)}</ul>${prev.dropped.length > 20 ? html`<p>ほか ${prev.dropped.length - 20}件</p>` : ''}</div>` : ''}${choice}<div class="row">${btn('impTable', `${spec.label}に取り込む`, { arg: `${i}.${k}`, cls: 'filled', off: !prev.items.length || (m.choices && m.mapping.status === undefined) })}</div>`
        : ''
    }</div>`;
  });
  const cand = d.lines ? IO.extractRequirements(d.lines, d.name) : [];
  return html`${tabs}${d.kind === 'document' ? html`<div class="sheet"><h3>要求の候補　<small>${cand.length}件</small></h3>${cand.length ? html`<div class="cands">${cand.map((c, j) => html`<label><input type="checkbox" name="cand-${i}" value="${j}" ${x.off?.includes(j) ? '' : new Raw('checked')}><b>${c.id}</b>${c.text}</label>`)}</div><div class="row">${btn('impDoc', '選んだ文を要求に追加', { arg: i, cls: 'filled' })}<small>版と承認者は空欄で入る。確認後に記入する。</small></div>` : html`<p class="empty">要求とみなせる文がない</p>`}</div>` : ''}`;
};
const NAV = [
  [
    '概況',
    [
      ['dash', '経営ダッシュボード'],
      ['pmo', 'PMOエージェント'],
    ],
  ],
  [
    '判定',
    [
      ['diag', 'プロジェクト診断'],
      ['spec', '要求仕様レビュー'],
      ['audit', 'AIテスト監査'],
      ['gates', 'AI品質ゲート'],
      ['release', 'リリース判定支援'],
    ],
  ],
  [
    '統制',
    [
      ['guard', 'ガードレール管理'],
      ['harness', 'ハーネス診断'],
      ['vendor', '協力会社管理'],
    ],
  ],
  [
    '管理',
    [
      ['metrics', 'メトリクス管理'],
      ['risk', 'リスク予測'],
      ['skill', 'スキルマネジメント'],
      ['knowledge', 'ナレッジ管理'],
    ],
  ],
  [
    '作業',
    [
      ['findings', '指摘一覧'],
      ['import', '取込み'],
      ['data', '案件データ'],
      ['report', '報告書'],
    ],
  ],
];
const titleOf = (v) => NAV.flatMap(([, l]) => l).find(([k]) => k === v)?.[1];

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
    if ('value' in e && e.tagName !== 'BUTTON') e.value = '';
  });
function render() {
  if (ui.wait) return;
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
  root.innerHTML =
    html`<header class="top"><button type="button" class="menu" data-act="nav" aria-expanded="${String(ui.nav)}" aria-controls="nav" aria-label="メニュー">☰</button><a class="brand" href="#dash">AI開発 品質保証PMO</a><label class="pick"><span>案件</span><select id="project" data-ui="project">${state.projects.map((x) => html`<option value="${x.project.id}" ${x.project.id === state.current ? new Raw('selected') : ''}>${x.project.name}</option>`)}</select></label>${btn('undo', '元に戻す', { off: !past.length, cls: 'text', id: 'undo' })}</header>
  <nav id="nav" class="${ui.nav ? 'open' : ''}" aria-label="機能">${NAV.map(([g, l]) => html`<h2>${g}</h2>${l.map(([k, t]) => html`<a href="#${k}" ${ui.view === k ? new Raw('aria-current="page"') : ''}>${t}${k === 'findings' && res.counts.Critical ? html`<b>${res.counts.Critical}</b>` : ''}</a>`)}`)}</nav>${ui.nav ? html`<div class="scrim" data-act="nav"></div>` : ''}
  <main id="main" tabindex="-1"><div class="head"><h1>${titleOf(ui.view)}</h1>${ui.view === 'dash' ? '' : html`<p>${p.project.name}　対象版 ${p.project.candidateVersion || '未入力'}　基準日 ${p.project.asOf || '未入力'}</p>`}</div>${storageOk ? '' : html`<p class="error" role="alert">ブラウザに保存できない。閉じる前に案件データを書き出す。</p>`}${body}</main>
  <div class="toast ${notice ? `on ${notice.t}` : ''}" role="status">${notice?.text || ''}</div>`.s;
  for (const [id, v] of keep[0]) {
    const e = document.getElementById(id);
    if (e && has(v)) e.value = v;
  }
  for (const [name, v] of keep[1]) {
    const e = [...root.querySelectorAll(`input[name="${CSS.escape(name)}"]`)].find((x) => x.value === v);
    if (e) e.checked = true;
  }
  if (key) {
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

// ---- 保存 ----
const dialog = document.getElementById('dialog');
const showText = (title, text) => {
  dialog.innerHTML =
    html`<h2>${title}</h2><p>この環境では保存できない。下の内容をコピーする。</p><textarea rows="14" readonly>${text}</textarea><form method="dialog"><button class="filled">閉じる</button></form>`.s;
  dialog.showModal();
  dialog.querySelector('textarea').select();
};
async function download(name, data, type) {
  const blob = new Blob([data], { type });
  const file = name.replace(/[\\/:*?"<>|\s]+/g, '_');
  if (window.claude?.use) {
    const d = await Promise.race([
      window.claude.use('downloads'),
      new Promise((r) => {
        setTimeout(() => r(null), 4000);
      }),
    ]).catch(() => null);
    if (d) {
      try {
        await d.save({ filename: file, data: blob });
        say(`${file} を保存した。`);
      } catch (e) {
        const why = [e?.code, e?.name, e?.message].filter(Boolean).join(' ');
        if (/declin|cancel|dismiss|abort|denied|reject/i.test(why)) say('保存を取り消した。', 'warn');
        else if (typeof data === 'string') showText(file, data);
        else say(`${file} を保存できなかった。時間を置いてもう一度押すか、HTMLファイルを端末で開いて使う。`, 'warn');
      }
      return;
    }
    if (FRAMED) {
      if (typeof data === 'string') showText(file, data);
      else say('この環境では保存できない。HTMLファイルを端末で開いて使う。', 'warn');
      return;
    }
  }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = file;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 10000);
  say(`${file} を保存した。`);
}
const confirmBox = (title, text, yes) =>
  new Promise((ok) => {
    dialog.innerHTML =
      html`<h2>${title}</h2><p>${text}</p><form method="dialog" class="row"><button value="no" class="text">やめる</button><button value="yes" class="filled danger">${yes}</button></form>`.s;
    dialog.onclose = () => {
      dialog.onclose = null;
      ok(dialog.returnValue === 'yes');
    };
    dialog.returnValue = 'no';
    dialog.showModal();
  });
const FHEAD = ['Summary', 'Issue Type', 'Priority', 'Status', 'Assignee', 'Due Date', 'Labels', 'Description'];
const PRI = { Critical: 'Highest', High: 'High', Medium: 'Medium', Low: 'Low' };
const uid = (base) => {
  let i = 1;
  while (state.projects.some((p) => p.project.id === `${base}-${i}`)) i += 1;
  return `${base}-${i}`;
};

// ---- 取込み ----
async function takeFiles(files) {
  const out = [];
  const src = [];
  for (const f of files) {
    const path = f.webkitRelativePath || f.name;
    if (/(^|\/)(node_modules|\.git|dist|build|\.venv|venv|__pycache__)\//.test(path)) continue;
    try {
      const d = await IO.readFile(path, new Uint8Array(await f.arrayBuffer()));
      if (d.kind === 'source') src.push({ path, text: d.text });
      else out.push({ name: path, data: d });
    } catch (e) {
      if (!(f.webkitRelativePath && e instanceof IO.ImportError))
        out.push({ name: path, error: e instanceof IO.ImportError ? e.message : 'ファイルを解釈できない。形式を確かめる。' });
    }
  }
  if (src.length) out.push({ name: `ソースコード ${src.length}ファイル`, data: { kind: 'source', scan: E.scanSource(src) } });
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
  ui.refused = [];
  try {
    d = await IO.readFile(file.name, new Uint8Array(await file.arrayBuffer()));
  } catch (e) {
    say(`「${file.name}」を読み込めない。${e instanceof IO.ImportError ? e.message : '形式を確かめる。'}`, 'bad');
    return;
  }
  if (d.kind !== 'cases') {
    say(`「${file.name}」は事例のファイルではない。形式（schema）が aidd-cases/1 のJSONを選ぶ。`, 'bad');
    return;
  }
  addCases(d);
};
const ACT = {
  caseOut: () => {
    if (!state.cases.length) {
      say('書き出す事例がない。', 'warn');
      return;
    }
    download('aidd-cases.json', `${JSON.stringify(IO.exportCases(state.cases), null, 1)}\n`, 'application/json');
  },
  caseTo: (a) => {
    const t = a.split('|')[0];
    const id = a.slice(t.length + 1);
    const k = [...state.cases, ...CAT.knowledge].find((x) => x.id === id);
    const p = cur();
    const old = p[t] || [];
    if (!k || old.some((x) => fromCase(x, k))) return;
    const pre = t === 'risks' ? 'RK-' : 'IS-';
    let i = old.length + 1;
    while (old.some((x) => x.id === `${pre}${pad(i)}`)) i += 1;
    const row = { id: `${pre}${pad(i)}`, title: k.title, measure: k.measure, caseId: k.id };
    setProject(
      { ...p, [t]: [...old, t === 'risks' ? { ...row, trigger: k.cause, state: '未着手' } : { ...row, status: 'open' }] },
      `「${k.title}」を${t === 'risks' ? 'リスク台帳' : '課題'}に加えた。担当と期限を入力する。`,
    );
  },
  toCase: (a) => {
    const f = res.findings.find((x) => x.key === a);
    if (!f) return;
    const at = `knowledge|${state.current}`;
    const kb = (l) =>
      JSON.stringify(
        Object.entries(Object.fromEntries(l || []))
          .filter(([k, v]) => /^kb-/.test(k) && has(v))
          .sort(),
      );
    const draft = kb(ui.kept?.[at]?.[0]);
    if (draft !== '[]' && draft !== ui.filled) {
      go('knowledge');
      say('書きかけの事例がある。追加するか欄を空にしてから、もう一度「事例にする」を押す。', 'bad');
      return;
    }
    const fill = [
      ['kb-title', f.title],
      ['kb-cause', ''],
      ['kb-measure', f.action],
      ['kb-tags', ''],
      ['kb-rules', f.ruleId],
    ];
    ui.filled = kb(fill);
    ui.kept = { ...ui.kept, [at]: [fill, []] };
    go('knowledge');
    setTimeout(() => document.getElementById('kb-cause')?.focus(), 0);
  },
  // 評価者と評価日は役割ごとの記録に残す。要員全体の値に写すと、確かめていない役割まで評価済みになる
  assessSave: (a) => {
    const cut = a.lastIndexOf('|');
    const role = a.slice(cut + 1);
    const p = cur();
    const i = (p.people || []).findIndex((x) => x.id === a.slice(0, cut));
    const who = p.people?.[i];
    const x = who?.assess?.[role];
    const d = E.diagnoseLevel(x);
    if (!who || d.level === null) return;
    const miss = [
      ['evaluator', '評価者'],
      ['assessedAt', '評価日'],
    ].find(([k]) => !has(x[k]));
    if (miss) {
      say(`${miss[1]}を入力してから登録する。`, 'bad');
      document.getElementById(`f-people-${i}-assess-${role}-${miss[0]}`)?.focus();
      return;
    }
    setProject(
      setIn(p, ['people', i], { ...who, levels: { ...who.levels, [role]: d.level } }),
      `${who.id}の段階を 第${d.level}段階で登録した。`,
    );
  },
  impCases: (a) => {
    const x = ui.imp[a].data;
    ui.imp = ui.imp.filter((_, i) => i !== Number(a));
    addCases(x);
    go('knowledge');
  },
  go: (a) => go(a),
  nav: () => {
    ui.nav = !ui.nav;
    render();
  },
  jump: (a) => document.getElementById(a)?.scrollIntoView({ behavior: 'smooth', block: 'start' }),
  open: (a) => {
    state = { ...state, current: a };
    save();
    analyzeNow();
    ui.ask = null;
    go('pmo');
  },
  regate: (id) => {
    const p = cur();
    const v = p.project.candidateVersion;
    setProject({ ...p, gates: { ...p.gates, [id]: { ...p.gates[id], version: v } } }, `${id} を ${v} の確認として記録した。`);
  },
  // 別の案件の操作を取り消すときは、どの案件かを示して確かめる
  undo: async () => {
    const last = past.at(-1);
    if (!last) return;
    const at = last.projects.find((p) => p.project.id === last.current)?.project;
    if (
      last.current !== state.current &&
      !(await confirmBox(
        '別の案件の操作を元に戻す',
        `直前の操作は、いま開いている案件ではなく「${at?.name}」で行った。取り消すと、表示も「${at?.name}」に切り替わる。`,
        '元に戻す',
      ))
    )
      return;
    if (past.at(-1) !== last) return;
    state = last;
    past = past.slice(0, -1);
    save();
    analyzeNow();
    say(`「${at?.name}」を1つ前の状態に戻した。`);
  },
  reset: async () => {
    if (await confirmBox('標本を戻す', '標本3件を初期状態に戻す。自分で作った案件と事例は残る。', '戻す')) {
      const s = makeSamples(CAT);
      const ids = s.map((p) => p.project.id);
      commit(
        { ...state, projects: [...s, ...state.projects.filter((p) => !ids.includes(p.project.id))], current: 'PJ-LIB' },
        '標本を初期状態に戻した。',
      );
    }
  },
  newProject: () => {
    const p = emptyProject(uid('PJ'), today());
    commit({ ...state, projects: [...state.projects, p], current: p.project.id }, '案件を作った。案件名と対象版から入力する。');
    go('data');
  },
  copyProject: () => {
    const p = cur();
    const id = uid(p.project.id);
    const { decision, decisions, ...release } = p.release || {};
    const { decisionLog, ...rest } = p;
    const n = (decisions || []).length + (decisionLog || []).length;
    commit(
      {
        ...state,
        projects: [...state.projects, { ...rest, release, project: { ...p.project, id, name: `${p.project.name}（複製）` } }],
        current: id,
      },
      `複製した案件に切り替えた。${n ? '人の決裁と決定の記録は引き継いでいない。' : ''}`,
    );
  },
  delProject: async () => {
    if (state.projects.length < 2) {
      say('最後の案件は削除できない。', 'warn');
      return;
    }
    const p = cur();
    if (await confirmBox('案件を削除', `「${p.project.name}」を削除する。直後なら「元に戻す」で戻せる。`, '削除')) {
      const rest = state.projects.filter((x) => x.project.id !== p.project.id);
      if (!rest.length || rest.length === state.projects.length) {
        say('別のタブで案件が変わったため、削除しなかった。', 'warn');
        return;
      }
      commit({ ...state, projects: rest, current: rest[0].project.id }, '案件を削除した。');
    }
  },
  exportJson: () => download(`${cur().project.id}.json`, `${JSON.stringify(cur(), null, 1)}\n`, 'application/json'),
  rowAdd: (a) => {
    const [path, spec] = a.split('|');
    const p = cur();
    const keys = path.split('.');
    const list = getIn(p, keys) || [];
    const base = L[spec][2];
    const k = L[spec][1][0][0];
    const item = { ...structuredClone(base) };
    if (has(base[k]) && /id$/i.test(k)) {
      let i = list.length + 1;
      while (list.some((x) => x[k] === `${base[k]}${pad(i)}`)) i += 1;
      item[k] = `${base[k]}${pad(i)}`;
    }
    ui.page[path] = Math.floor(list.length / PAGE);
    setProject(setIn(p, keys, [...list, item]));
  },
  rowDel: (a) => {
    const keys = a.split('.');
    const i = Number(keys.pop());
    const p = cur();
    const rest = getIn(p, keys).filter((_, j) => j !== i);
    if (keys.join('.') === 'release.residualRisks' && !rest.length) {
      const { residualRisks, ...release } = p.release;
      setProject({ ...p, release }, '1行を削除した。残留リスクがないなら「残留リスクなしと申告する」を押す。');
      return;
    }
    setProject(setIn(p, keys, rest), '1行を削除した。');
  },
  riskNone: (a) => {
    const p = cur();
    const { residualRisks, ...release } = p.release || {};
    setProject({ ...p, release: a ? { ...release, residualRisks: [] } : release }, a ? '残留リスクなしと申告した。' : '申告を取り消した。');
  },
  page: (a) => {
    const [path, pg] = a.split('|');
    ui.page[path] = Number(pg);
    render();
  },
  diagMode: (a) => {
    const p = cur();
    setProject({ ...p, diagnosis: { ...p.diagnosis, mode: a } });
  },
  ans: (a) => {
    const [id, v] = a.split('|');
    const p = cur();
    const old = p.diagnosis?.answers || {};
    const next = { ...old, [id]: v };
    if (old[id] === v) delete next[id];
    setProject({ ...p, diagnosis: { mode: 'core', ...p.diagnosis, answers: next } });
  },
  ask: (a) => {
    ui.ask = R.answer(a, cur(), res);
    render();
  },
  brokenSave: () => download('読めなかった保存データ.json', broken() || '', 'application/json'),
  brokenDrop: async () => {
    if (await confirmBox('読めなかった保存データを消す', '消すと元に戻せない。', '消す')) {
      localStorage.removeItem(`${KEY}:broken`);
      render();
    }
  },
  decide: (a) => {
    const d = res.pmo.decisions.find((x) => x.id === a);
    const by = document.getElementById(`by-${a}`).value.trim();
    const c = document.querySelector(`input[name="opt-${a}"]:checked`)?.value;
    if (!by) {
      say('決めた人の役割を入力する。', 'bad');
      document.getElementById(`by-${a}`)?.focus();
      return;
    }
    const p = cur();
    setProject(
      {
        ...p,
        decisionLog: [
          ...(p.decisionLog || []),
          { id: a, title: d.title, choice: c, by, at: now(), version: p.project.candidateVersion || '' },
        ],
      },
      '決定を記録した。',
    );
    clearForm(`#${CSS.escape(`by-${a}`)}`);
  },
  needRole: (a) => {
    const p = cur();
    setProject(
      { ...p, roleNeeds: [...(p.roleNeeds || []), { role: a, requiredLevel: 2, hours: null, critical: false }] },
      '必要な役割に加えた。必要な時間を入力する。',
    );
    ui.open.add('d-roleNeeds');
    render();
  },
  caseDel: (a) => commit({ ...state, cases: state.cases.filter((c) => c.id !== a) }, '事例を削除した。'),
  rep: (a) => {
    ui.report = a;
    render();
  },
  print: () => window.print(),
  repMd: () => download(`${cur().project.id}_${R.REPORTS[ui.report]}.md`, R.buildReport(ui.report, cur(), res, now()), 'text/markdown'),
  repDocx: () =>
    download(
      `${cur().project.id}_${R.REPORTS[ui.report]}.docx`,
      IO.toDocx(R.buildReport(ui.report, cur(), res, now())),
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    ),
  repCopy: async () => {
    const t = R.buildReport(ui.report, cur(), res, now());
    try {
      await navigator.clipboard.writeText(t);
      say('報告書をコピーした。');
    } catch {
      showText(R.REPORTS[ui.report], t);
    }
  },
  fcsv: () =>
    download(
      `${cur().project.id}_指摘.csv`,
      IO.toCsv([
        FHEAD,
        ...res.findings.map((f) => [
          `[${f.ruleId}] ${f.title}`,
          'Bug',
          PRI[f.severity],
          f.progress,
          f.assignee,
          f.due,
          f.feature.replace(/\s/g, ''),
          `対象: ${f.target}\n根拠: ${f.evidence}\n是正: ${f.action}\n区分: ${f.status}`,
        ]),
      ]),
      'text/csv',
    ),
  fxlsx: () =>
    download(
      `${cur().project.id}_判定結果.xlsx`,
      IO.toXlsx([
        {
          name: '指摘',
          rows: [
            ['重大度', '機能', '規則', '所見', '対象', '根拠', '是正', '担当役割', '区分', '状況', '担当', '期限'],
            ...res.findings.map((f) => [
              f.severity,
              f.feature,
              f.ruleId,
              f.title,
              f.target,
              f.evidence,
              f.action,
              f.owner,
              f.status,
              f.progress,
              f.assignee,
              f.due,
            ]),
          ],
        },
        {
          name: '必須試験の照合',
          rows: [
            ['試験ID', '条件', '確認内容', '要求', '判定', '理由'],
            ...res.audit.items.map((i) => [i.testId, i.condition, i.title || '', i.reqId || '', i.state, i.reason]),
          ],
        },
        {
          name: '関門',
          rows: [
            ['関門', '判定', '条件', '状態', '根拠'],
            ...res.gates.gates.flatMap((g) =>
              g.conditions.map((c) => [
                `${g.id} ${g.name}`,
                g.result,
                c.label,
                { ok: '成立', ng: '不成立', unknown: '未確認', na: '対象外' }[c.state],
                c.evidence,
              ]),
            ),
          ],
        },
        {
          name: '指標',
          rows: [['ID', '指標', '値', '単位', '内訳'], ...res.metrics.cards.map((c) => [c.id, c.name, c.value ?? '', c.unit, c.detail])],
        },
      ]),
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    ),
  qcsv: () =>
    download(
      `${cur().project.id}_質問票.csv`,
      IO.toCsv([
        ['番号', '要求ID', '重大度', '根拠の語句', '質問', '回答', '回答者', '期限'],
        ...res.spec.findings.map((f, i) => [`Q-${pad(i + 1)}`, f.target, f.severity, f.evidence, f.question || f.action, '', f.owner, '']),
      ]),
      'text/csv',
    ),
  impDrop: (a) => {
    ui.imp = ui.imp.filter((_, i) => i !== Number(a));
    render();
  },
  impProject: (a) => {
    const ps = ui.imp[a].data.projects.map((p) => (has(p.project.id) ? p : { ...p, project: { ...p.project, id: uid('PJ') } }));
    const ids = ps.map((p) => p.project.id);
    ui.imp = ui.imp.filter((_, i) => i !== Number(a));
    commit(
      { ...state, projects: [...state.projects.filter((p) => !ids.includes(p.project.id)), ...ps], current: ids[0] },
      `案件 ${ps.length}件を取り込んだ。`,
    );
    go('pmo');
  },
  impFind: (a) => {
    const j = ui.imp[a].data.data;
    const p = cur();
    const by = j.generatedBy || 'ai';
    if (j.projectId !== p.project.id) {
      say(`この所見は案件「${j.projectId || '不明'}」のもの。今の案件（${p.project.id}）には取り込まない。`, 'bad');
      return;
    }
    // 人が採否を決めた所見は残す。外すのは、同じ作成元の未判断の所見だけ。一部の分析が失敗した出力では、調べ直せていない所見があるので外さない
    const part = ['partial', '一部失敗'].includes(j.status);
    const st = p.findingStatus || {};
    const all = p.aiFindings || [];
    const mine = all.filter((f) => f.generatedBy === by);
    const undecided = (f) => ['', '未対応'].includes(st[E.findingKey(f)]?.status || '');
    const judged = mine.filter((f) => part || !undecided(f));
    const held = judged.filter(undecided).length;
    const kept = new Set(judged.map((f) => E.findingKey(f)));
    const drop = new Set(mine.map((f) => E.findingKey(f)).filter((k) => !kept.has(k)));
    const alike = (x, y) => ['severity', 'title', 'target'].every((k) => String(x[k] || '') === String(y[k] || ''));
    const last = Math.max(0, ...judged.map((f) => Number(f.ruleId.split('-').at(-1)) || 0));
    const add = j.findings
      .filter((f) => !judged.some((x) => alike(x, f)))
      .map((f, i) => ({
        feature: 'AI所見',
        ruleId: `AI-${by}-${pad(last + i + 1)}`,
        severity: f.severity,
        title: String(f.title),
        target: String(f.target || ''),
        evidence: aiEvidence(f),
        action: String(f.action || ''),
        owner: String(f.owner || ''),
        section: '',
        question: String(f.question || ''),
        refs: Array.isArray(f.refs) ? f.refs.map(String) : [],
        generatedBy: by,
      }));
    const b = j.brief;
    const brief = b
      ? {
          headline: String(b.headline || ''),
          decisions: (Array.isArray(b.decisions) ? b.decisions : [])
            .filter((d) => d && typeof d === 'object')
            .map((d) => ({ title: String(d.title || ''), decider: String(d.decider || ''), recommend: String(d.recommend || '') })),
          unknowns: (Array.isArray(b.unknowns) ? b.unknowns : []).map(String),
          generatedBy: by,
          model: String(j.model || ''),
          generatedAt: String(j.generatedAt || ''),
        }
      : p.aiBrief;
    ui.imp = ui.imp.filter((_, i) => i !== Number(a));
    setProject(
      {
        ...p,
        findingStatus: Object.fromEntries(Object.entries(st).filter(([k]) => !drop.has(k))),
        aiFindings: [...all.filter((f) => f.generatedBy !== by), ...judged, ...add],
        aiBrief: brief,
      },
      `AIの所見 ${add.length}件を候補として取り込んだ。${judged.length > held ? `採否を決めた ${judged.length - held}件は残した。` : ''}${held ? `一部の分析が失敗しているため、未判断の ${held}件も残した。` : ''}${drop.size ? `未判断だった ${drop.size}件は入れ替えた。` : ''}`,
    );
    ui.find = { sev: '', feature: 'AI所見', status: '', q: '' };
    go('findings');
  },
  impJunit: (a) => {
    const b = baseOf(a);
    if (!has(b.version)) {
      say('この結果を出した対象版を入力する。', 'bad');
      document.getElementById(`imp-${a}-version`)?.focus();
      return;
    }
    const rows = IO.parseJunit(ui.imp[a].data.text, b);
    ui.imp = ui.imp.filter((_, i) => i !== Number(a));
    addResults(rows, b.mode);
    go('audit');
  },
  impSource: (a) => {
    const f = ui.imp[a].data.scan.findings;
    ui.imp = ui.imp.filter((_, i) => i !== Number(a));
    setProject({ ...cur(), sourceFindings: f }, `ソース走査の指摘 ${f.length}件を反映した。`);
    ui.find = { sev: '', feature: 'ソース走査', status: '', q: '' };
    go('findings');
  },
  impDoc: (a) => {
    const d = ui.imp[a].data;
    const c = IO.extractRequirements(d.lines, d.name);
    const on = [...document.querySelectorAll(`input[name="cand-${a}"]:checked`)].map((x) => c[x.value]);
    if (!on.length) {
      say('追加する文を選ぶ。', 'bad');
      return;
    }
    const p = cur();
    const used = new Set((p.requirements || []).map((r) => r.id));
    let k = 1;
    const add = on.map((r) => {
      let { id } = r;
      if (used.has(id)) {
        while (used.has(`REQ-D${pad(k)}`)) k += 1;
        id = `REQ-D${pad(k)}`;
      }
      used.add(id);
      return { ...r, id };
    });
    ui.imp = ui.imp.filter((_, i) => i !== Number(a));
    setProject({ ...p, requirements: [...(p.requirements || []), ...add] }, `要求 ${add.length}件を追加した。`);
    go('spec');
  },
  impTable: (a) => {
    const [i, k] = a.split('.').map(Number);
    const x = ui.imp[i];
    const t = x.data.tables[k];
    const m = x.map?.[k] || t.guess;
    const b = baseOf(i);
    if (IO.IMPORTS[m.target].key.some((c) => m.mapping[c] === undefined)) {
      say('必須の列を対応付ける。', 'bad');
      return;
    }
    if (m.target === 'testResults' && m.mapping.version === undefined && !has(b.version)) {
      say('この結果を出した対象版を入力する。', 'bad');
      document.getElementById(`imp-${i}-version`)?.focus();
      return;
    }
    const { items, twins } = IO.mapRows(t.rows.slice(m.headerRow + 1), m.target, m.mapping, {
      ...b,
      headerRow: m.headerRow,
      header: t.rows[m.headerRow],
      olds: getIn(cur(), m.target.split('.')),
    });
    const dest = {
      testResults: 'audit',
      requiredTests: 'audit',
      requirements: 'spec',
      changes: 'gates',
      defects: 'gates',
      aiRuns: 'guard',
      issues: 'pmo',
      risks: 'risk',
      exemptions: 'audit',
      samples: 'audit',
      people: 'skill',
      capacityTypes: 'risk',
      scheduleTypes: 'risk',
      wbs: 'risk',
      testSlots: 'risk',
      controlTests: 'guard',
      'release.residualRisks': 'release',
      vendors: 'vendor',
      designs: 'spec',
    }[m.target];
    if (m.target === 'testResults') addResults(items, b.mode);
    else {
      const p = cur();
      const path = m.target.split('.');
      const old = getIn(p, path) || [];
      // 「許容しない」「重要」は、列がなくても画面で一括して選べる
      const mapped = Object.keys(IO.IMPORTS[m.target].cols).filter(
        (c) => m.mapping[c] !== undefined || (['intolerable', 'critical'].includes(c) && has(b[c])),
      );
      const rows = items.map((o) =>
        IO.mergeRow(
          old.filter((y) => rowKey(m.target)(y) === rowKey(m.target)(o)),
          o,
          m.target,
          mapped,
        ),
      );
      setProject(
        setIn(p, path, [
          // 入れ替えるときも、どちらを直すか決められない行は残す
          ...(b.mode === 'replace' ? old.filter((y) => twins.some((x) => x.id === rowKey(m.target)(y))) : []),
          ...mergeList(old, rows, b.mode, rowKey(m.target)),
        ]),
        `${IO.IMPORTS[m.target].label} ${items.length}件を取り込んだ。`,
      );
    }
    if (x.data.tables.length === 1 && x.data.kind === 'table') {
      ui.imp = ui.imp.filter((_, j) => j !== i);
      go(dest);
    }
  },
};
const FORM = {
  baseline: (d) => {
    const by = String(d.get('by') || '').trim();
    if (!by) {
      say('一覧の承認者を入力する。', 'bad');
      document.getElementById('bl-by')?.focus();
      return;
    }
    const p = cur();
    const old = p.requiredBaseline;
    const items = (p.requiredTests || []).map(({ testId, condition, reqId, title, polarity, critical }) => ({
      testId,
      condition,
      reqId,
      title,
      polarity,
      critical,
    }));
    const version = String((Number.parseInt(old?.version, 10) || 0) + 1);
    const rec = {
      version,
      approvedBy: by,
      at: today(),
      count: items.length,
      changes: res.audit.baseline.diff.map((x) => `${x.key} ${x.what}`),
    };
    setProject(
      { ...p, requiredBaseline: { version, approvedBy: by, at: rec.at, items, log: [...(old?.log || []), rec] } },
      `必須一覧 ${items.length}件を確定版 ${version} として残した。`,
    );
  },
  ask: (d) => {
    if (has(d.get('q'))) {
      ui.ask = R.answer(d.get('q'), cur(), res);
      render();
    }
  },
  req: (d) => {
    const l = String(d.get('text'))
      .split('\n')
      .map((x) => x.trim())
      .filter(Boolean);
    if (!l.length) {
      say('要求を入力する。', 'bad');
      return;
    }
    const p = cur();
    const used = new Set((p.requirements || []).map((r) => r.id));
    let k = (p.requirements || []).length;
    const add = l.map((text) => {
      do k += 1;
      while (used.has(`REQ-${pad(k)}`));
      return { id: `REQ-${pad(k)}`, text, version: '', approvedBy: '', critical: '' };
    });
    setProject({ ...p, requirements: [...add, ...(p.requirements || [])] }, `要求 ${add.length}件を追加した。`);
  },
  decision: (d) => {
    const x = Object.fromEntries(['result', 'by', 'reason'].map((k) => [k, String(d.get(k) || '').trim()]));
    const miss = [
      ['result', '決裁'],
      ['by', '決裁者'],
      ['reason', '理由'],
    ].find(([k]) => !x[k]);
    if (miss) {
      say(`${miss[1]}を入力する。`, 'bad');
      document.getElementById(`dec-${miss[0]}`)?.focus();
      return;
    }
    const p = cur();
    const rec = { ...x, at: now(), version: p.project.candidateVersion || '', recommendation: res.release.recommendation };
    setProject(
      { ...p, release: { ...p.release, decision: rec, decisions: [...(p.release?.decisions || []), rec] } },
      '決裁を記録した。判定処理の勧告は変わらない。',
    );
  },
  case: (d) => {
    const g = (k) => String(d.get(k) || '').trim();
    if (!g('title') || !g('measure')) {
      say('題名と対策を入力する。', 'bad');
      return;
    }
    const sp = (s) => s.split(/[,、\s]+/).filter(Boolean);
    const r = IO.mergeCases(
      state.cases,
      [
        {
          id: '',
          title: g('title'),
          cause: g('cause') || '未記入',
          measure: g('measure'),
          tags: sp(g('tags')),
          rules: sp(g('rules')).map((x) => x.toUpperCase()),
          section: '',
        },
      ],
      CAT.knowledge.map((k) => k.id),
      usedCaseIds(),
    );
    if (!r.added) {
      say('同じ内容の事例が登録済み。', 'warn');
      return;
    }
    commit({ ...state, cases: r.cases }, '事例を追加した。');
  },
  paste: (d) => {
    const t = String(d.get('text') || '');
    if (!has(t)) {
      say('内容を貼り付ける。', 'bad');
      return;
    }
    try {
      const x = IO.readText('貼り付けた内容', t, '');
      ui.imp = [{ name: '貼り付けた内容', data: x }, ...ui.imp];
    } catch (e) {
      ui.imp = [{ name: '貼り付けた内容', error: e instanceof IO.ImportError ? e.message : '内容を解釈できない。' }, ...ui.imp];
    }
    render();
  },
};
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
  if (stale()) return;
  ACT[b.dataset.act]?.(b.dataset.arg);
});
root.addEventListener('submit', (e) => {
  e.preventDefault();
  const f = e.target.dataset.form;
  if (!FORM[f] || stale()) return;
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
root.addEventListener('change', (e) => {
  const t = e.target;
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
window.addEventListener('storage', (e) => {
  const same = (x) => JSON.stringify([x.projects, x.cases]);
  if (e.key !== KEY || !e.newValue) return;
  try {
    if (same(JSON.parse(e.newValue)) === same(state)) return;
  } catch {
    return;
  }
  const at = state.current;
  const before = cur();
  state = load();
  if (state.projects.some((p) => p.project.id === at)) state = { ...state, current: at };
  past = [];
  analyzeNow();
  notice = { t: 'ok', text: '別のタブで更新された内容を読み込んだ。' };
  const a = document.activeElement;
  if (a && 'defaultValue' in a && a.value !== a.defaultValue) {
    shown = shown || before;
    notice = { t: 'bad', text: '別のタブで更新された。いまの表示は更新前のもの。入力を終えると新しくなる。' };
    toast();
  } else render();
});
window.addEventListener('error', (e) => {
  notice = { t: 'bad', text: `処理に失敗した。直前の操作は反映されていない可能性がある（${e.message}）。` };
  toast();
});
state = load();
analyzeNow();
if (V[location.hash.slice(1)]) ui.view = location.hash.slice(1);
render();
