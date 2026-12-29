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
            .map(([k, x]) => `${k}:${x ?? ''}`)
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
  // 絞り込んでも、行は元の位置の番号で扱う。編集と削除は画面の並びに左右されない
  if (ui.gqAt !== state.current) {
    ui.gqAt = state.current;
    ui.gq = {};
  }
  const gk = path.replace(/\./g, ':');
  const words = (ui.gq?.[gk] || '').normalize('NFKC').toLowerCase().split(/\s+/).filter(Boolean);
  const text = (row) =>
    cols
      .map(([k, , t, o]) => {
        const v = getIn(row, k.split('.'));
        const opts = t === 'b' ? YN : t === 's' ? o : null;
        return opts ? (opts.find(([x]) => x === String(v ?? ''))?.[1] ?? v) : show(v, t);
      })
      .join('\n')
      .normalize('NFKC')
      .toLowerCase();
  const found = list.map((row, i) => [row, i]).filter(([row]) => !words.length || words.every((w) => text(row).includes(w)));
  const pg = Math.min(ui.page[path] || 0, Math.max(0, Math.ceil(found.length / PAGE) - 1));
  const part = found.slice(pg * PAGE, (pg + 1) * PAGE);
  return html`<div class="grid">${
    list.length
      ? html`<div class="row search"><label><span>${label}を絞り込む</span><input data-ui="gq.${gk}" id="gq-${gk.replace(/:/g, '-')}" value="${ui.gq?.[gk] || ''}"></label>${words.length ? html`<span class="count" role="status">${found.length}件／${list.length}件</span>` : ''}</div>`
      : ''
  }${
    part.length
      ? html`<table class="edit stack"><thead><tr>${cols.map(([, l]) => html`<th>${l}</th>`)}<th>${HIDDEN}</th></tr></thead><tbody>${part.map(
          ([, i]) => {
            return html`<tr>${cols.map(([k, l, t, o]) => html`<td data-l="${l}" class="t-${t || 't'}">${field(`${path}.${i}.${k}`, `${label}${i + 1}行目 ${l}`, t, o)}</td>`)}<td>${btn('rowDel', '削除', { arg: `${path}.${i}`, cls: 'text' })}</td></tr>`;
          },
        )}</tbody></table>`
      : html`<p class="empty">${list.length ? '条件に合う行はない' : '登録なし'}</p>`
  }<div class="row">${btn('rowAdd', `${label}を追加`, { arg: `${path}|${spec || path}` })}${found.length > PAGE ? html`<span>${pg * PAGE + 1}〜${Math.min(found.length, (pg + 1) * PAGE)}行／${found.length}行</span>${btn('page', '前', { arg: `${path}|${pg - 1}`, off: pg === 0, cls: 'text' })}${btn('page', '次', { arg: `${path}|${pg + 1}`, off: (pg + 1) * PAGE >= found.length, cls: 'text' })}` : ''}</div></div>`;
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
