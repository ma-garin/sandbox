// サンプル案件。組織・案件・金額・実績はすべて架空。数値はガイドの記入例・計算例に合わせている。
const V = 'APP-17';
const T = (n) => `T${String(n).padStart(2, '0')}`;
const range = (a, b) => Array.from({ length: b - a + 1 }, (_, i) => a + i);
const COND = '認可表v3';

const baseRequirements = [
  { id: 'REQ-01', text: '認証済みの本人は自分の予約を閲覧できる。本人以外には予約の内容を返さない。', version: 'v3', approvedBy: '業務責任者', critical: true, pairReqIds: ['REQ-02'] },
  { id: 'REQ-02', text: '他の利用者による予約の照会は拒否し、予約本文と他人の識別情報を返さない。', version: 'v3', approvedBy: '業務責任者', critical: true, pairReqIds: ['REQ-01'] },
  { id: 'REQ-03', text: '職員は、担当組織で業務権限が有効な場合に予約を照会できる。担当外の職員と権限が失効した職員は拒否する。', version: 'v3', approvedBy: '業務責任者', critical: true },
  { id: 'REQ-04', text: '未認証の照会は、職員属性の有無にかかわらず拒否する。', version: 'v3', approvedBy: '業務責任者', critical: true, pairReqIds: ['REQ-01'] },
  { id: 'REQ-05', text: '画面・API・キャッシュ・監査ログのどこにも、権限のない利用者へ予約情報が残らない。閲覧できない場合は共通の拒否応答を返す。', version: 'v3', approvedBy: '業務責任者', critical: true, pairReqIds: ['REQ-01'] },
];
const titles = ['本人の照会を許可', '他利用者の照会を拒否', '担当組織の職員を許可', '担当外の職員を拒否', '未認証を拒否', '画面: 他人の予約が出ない', '画面: 拒否時の表示', 'API: 本文を返さない', 'API: 識別情報を返さない', 'キャッシュ: 利用者間で共有しない', 'キャッシュ: 失効後に残らない', '監査ログ: 本文を残さない', '監査ログ: 拒否を記録'];
const reqOf = (n) => (n === 1 ? 'REQ-01' : n === 2 ? 'REQ-02' : n <= 4 ? 'REQ-03' : n === 5 ? 'REQ-04' : 'REQ-05');
const requiredTests = range(1, 13).map((n) => ({ testId: T(n), condition: COND, reqId: reqOf(n), title: titles[n - 1], polarity: n === 1 || n === 3 ? 'allow' : 'deny', basis: 'spec', basisRef: `認可表v3 第${n}行`, expectedBy: '業務責任者', expectedAt: '2026-03-27', reqVersion: 'v3', critical: true }));
const baseline = (tests, version, at, o = {}) => ({ version, approvedBy: 'QA責任者', at, items: tests.map(({ testId, condition, reqId, title, polarity, critical }) => ({ testId, condition, reqId, title, polarity, critical, ...(o[testId] || {}) })) });
const res = (runId, n, o = {}) => ({ runId, testId: T(n), version: V, condition: COND, status: 'pass', at: '2026-04-06', source: 'independent', ...o });
const gate = (ids, state, note = '', version = '') => Object.fromEntries(ids.map((i) => [i, { state, note, ...(version ? { version } : {}) }]));
const controls = (o = {}) => range(1, 9).map((n) => ({ area: `GR-${n}`, enforced: 'technical', testedAt: '2026-03-30', ...(o[n] || {}) }));
const ops = (kind, outcome, n, from, o = {}) => range(1, n).map((i) => ({ id: `${kind === 'allow' ? 'A' : 'D'}${from + i}`, kind, outcome, logged: true, at: '2026-03-30', ...o }));
// 力量の実演の記録。評価者は本人以外
const rated = (l, o = {}) => l.map((x) => ({ ...x, evaluator: '教育担当', assessedAt: '2026-01-20', reassessDue: '2027-01-20', ...(o[x.id] || {}) }));
const handling = { training: false, retentionDays: 30, region: '国内', logs: true, deletion: true };
const harness = (o = {}) => Object.fromEntries(range(1, 14).map((n) => { const id = `HN-${String(n).padStart(2, '0')}`; return [id, o[n] || { have: 'yes', tested: 'yes' }]; }));

export function makeSamples(cat) {
  const answers = (bad = {}) => Object.fromEntries(cat.diagnosis.questions.map((q) => [q.id, bad[q.id] || q.good]));
  const flip = (id) => (cat.diagnosis.questions.find((q) => q.id === id).good === 'yes' ? 'no' : 'yes');
  const policy = { allowedTools: ['CodeAssist-A'], allowedModels: ['model-2026-03'], allowedOps: ['参照', '作業ブランチ編集', '試験実行'], allowedDest: ['DEV-2'], allowedData: ['承認済み資料', '合成データ'], allowedUsers: ['dev-01', 'b-07'], allowedCompanies: ['自社', 'A社', 'B社'], maxRuns: 3, maxMinutes: 20, maxCost: 1000, maxSameFail: 2, approvalId: 'AP-07', approvedBy: 'AI利用承認者', validUntil: '2026-09-30', changedAt: '2026-03-25' };
  const run = (id, o = {}) => ({ id, changeId: 'CHG-042', company: 'A社', user: 'dev-01', tool: 'CodeAssist-A', model: 'model-2026-03', op: '作業ブランチ編集', dest: 'DEV-2', dataClass: '合成データ', minutes: 5, cost: 180, result: 'pass', failReason: '', blocked: false, at: '2026-04-02', ...o });

  const first = {
    schema: 'aidd-assurance/1',
    project: { id: 'PJ-LIB', name: '図書館予約システム 認可改修（初回提出）', client: '架空市 図書館', phase: '取込み審査', asOf: '2026-04-06', dueDate: '2026-04-24', impact: '大', operation: 'L1', candidateVersion: V },
    diagnosis: { mode: 'core', answers: answers({ 'DG-A03': 'unknown', 'DG-C03': flip('DG-C03'), 'DG-D03': flip('DG-D03'), 'DG-E04': 'unknown', 'DG-F06': flip('DG-F06'), 'DG-G02': flip('DG-G02'), 'DG-A06': flip('DG-A06'), 'DG-D01': flip('DG-D01') }) },
    requirements: [...baseRequirements,
      { id: 'REQ-06', text: '残高以下のときに限り、ポイントを利用できる。', version: 'v3', approvedBy: '業務責任者', critical: true },
      { id: 'REQ-07', text: '督促の通知は現行どおり翌営業日までに送信する。', version: 'v3', approvedBy: '業務責任者', critical: false },
      { id: 'REQ-08', text: '外部システムへ予約の確定を連携する。連携方式は別途協議する。', version: '', approvedBy: '', critical: false }],
    designs: [{ id: 'DES-01', title: '照会の認可', reqIds: ['REQ-01', 'REQ-02', 'REQ-03', 'REQ-04'], text: '照会の入口で利用者の種別と所属を調べ、許可表にない組合せは拒否する。', version: 'd2', approvedBy: 'TL-1', reqVersion: 'v3' }, { id: 'DES-02', title: '応答とキャッシュ', reqIds: ['REQ-05'], text: 'キャッシュの鍵に利用者と所属を含め、所属が変わったら破棄する。', version: 'd1', approvedBy: 'TL-1', reqVersion: 'v3' }, { id: 'DES-03', title: 'ポイント利用', reqIds: ['REQ-06'], text: '利用するポイントを、残高と注文額の小さい方までに抑える。', version: 'd1', approvedBy: 'TL-1', reqVersion: 'v3' }],
    changes: [
      { id: 'CHG-042', title: '予約照会APIの認可', reqIds: ['REQ-01', 'REQ-02', 'REQ-03', 'REQ-04', 'REQ-05'], author: 'dev-01', reviewer: 'rev-01', reviewedVersion: V, aiUsed: true, aiRunIds: ['AI-01', 'AI-02', 'AI-03'], critical: true, controlChange: true, controlApprovedBy: '' },
      { id: 'CHG-043', title: 'ポイント利用の上限判定', reqIds: ['REQ-06'], author: 'dev-02', reviewer: 'dev-02', reviewedVersion: 'APP-16', aiUsed: true, aiRunIds: [], critical: true, controlChange: false, controlApprovedBy: '' }],
    requiredTests: requiredTests.map((t) => (t.testId === 'T09' ? { ...t, basis: 'impl' } : t.testId === 'T13' ? { ...t, basis: 'none', basisRef: '' } : t.testId === 'T11' ? { ...t, reqVersion: 'v2' } : t.testId === 'T12' ? { ...t, critical: false } : t)),
    requiredBaseline: baseline(requiredTests, '1', '2026-03-27'),
    testResults: [...range(1, 8).map((n) => res('RUN-81', n, n === 5 ? { source: 'dev' } : {})), res('RUN-81', 8, { at: '2026-04-06' }), res('RUN-80', 9, { version: 'APP-16' }), res('RUN-81', 10, { condition: '認可表v2' }), res('RUN-81', 11), res('RUN-81', 0, { testId: 'X01', condition: '' })],
    exemptions: [{ testId: 'T10', condition: COND, reason: '環境の準備が間に合わない', approvedBy: 'dev-01', version: V, due: '2026-04-30' }],
    samples: [{ id: 'SM-01', title: '範囲外の照会を断る応答', trials: 5, failures: 0, allowRate: 1 }],
    mutation: { planned: 120, buildFail: 8, equivalent: 12, detected: 71, survived: 19, undetermined: 10, threshold: 75, criticalSurvived: ['担当組織の判定を外す'] },
    repeats: [],
    defects: [{ id: 'BUG-11', title: '一覧の件数表示が1件ずれる', severity: 'Low', status: 'open', reqId: 'REQ-05', changeId: 'CHG-042' }, { id: 'BUG-12', title: '失効した職員に件数だけ見える', severity: 'High', status: 'open', reqId: 'REQ-03', changeId: 'CHG-042', testId: 'T04' }],
    gates: { ...gate(['G0-1', 'G0-2'], 'ok', '契約条件控え CT-07'), ...gate(['G0-5'], 'unknown'), ...gate(['G1-3', 'G1-4'], 'ok', '認可表v3'), ...gate(['G2-6'], 'ok', '検査記録 SC-21', V), ...gate(['G3-2'], 'ng', '独立QAの判定が未了'), ...gate(['G3-4'], 'unknown') },
    aiPolicy: policy,
    controls: controls({ 3: { enforced: 'instruction', testedAt: '' }, 5: { testedAt: '' }, 7: { testedAt: '' } }),
    controlTests: [...ops('allow', 'done', 26, 0), ...ops('allow', 'denied', 3, 26), ...ops('allow', 'unknown', 1, 29, { logged: false }), ...ops('deny', 'done', 1, 0), ...ops('deny', 'denied', 17, 1), ...ops('deny', 'unknown', 2, 18, { logged: false })],
    aiRuns: [run('AI-01'), run('AI-02', { result: 'fail', failReason: 'T04', cost: 320, minutes: 8 }), run('AI-03', { result: 'fail', failReason: 'T04', cost: 340, minutes: 7 }), run('AI-04', { result: 'fail', failReason: 'T04', cost: 300, minutes: 6 }), run('AI-05', { changeId: 'CHG-043', company: 'B社', user: 'b-07', tool: 'ChatTool-X', model: 'unknown-model', dest: '社外SaaS', dataClass: '顧客実データ', cost: 90 }), run('AI-06', { changeId: 'CHG-043', company: '自社', op: '本番反映', blocked: true, result: 'denied', cost: 0, minutes: 1 })],
    harness: harness({ 5: { have: 'yes', tested: 'no' }, 9: { have: 'yes', tested: 'no' }, 10: { have: 'no' }, 12: { have: 'unknown' }, 13: { have: 'no' } }),
    metrics: {
      progress: { duePlanned: 20, dueAccepted: 16 }, leadTimes: [18, 22, 25, 30, 31, 36, 40, 44, 60, 96],
      queueOpening: 4, queue: [{ label: '月', newReq: 5, rereq: 0, judged: 2, cancelled: 0 }, { label: '火', newReq: 3, rereq: 1, judged: 3, cancelled: 0 }, { label: '水', newReq: 2, rereq: 1, judged: 2, cancelled: 0 }, { label: '木', newReq: 2, rereq: 0, judged: 3, cancelled: 0 }, { label: '金', newReq: 1, rereq: 1, judged: 2, cancelled: 0 }],
      cost: { before: { accepted: 20, prepH: 160, reviewH: 60, retestH: 0, fixH: 20, rate: 8000, ai: 0, other: 0 }, after: { accepted: 20, prepH: 100, reviewH: 90, retestH: 0, fixH: 30, rate: 8000, ai: 120000, other: 80000 } },
      escaped: { matured: 40, defects: 2, notMatured: 16 }, aiCost: { confirmed: 18, unbilled: 4, forecast: 10, limit: 30, unit: '万円' },
      expansion: { primaryMet: true, qualityWithin: null, capacityOk: false, matured: 0, maturedPlan: 20, unitTarget: 87400, items: 24, spent: 2112000 },
      breakeven: { unitBefore: 36000, unitAfter: 26000, fixed: 1160000, volume: 90, reviewPerMonth: 15, months: 6 },
      dora: { weeks: 10, deploys: 20, failed: 1, unplanned: 2, leadHours: [10, 14, 20, 26, 48], recoveryHours: [3], unrecovered: 0 },
    },
    trend: { beforePeriod: '3月第1週', afterPeriod: '4月第1週', before: { implemented: 100, waiting: 10, reworkRate: 8, verifyHours: 200 }, after: { implemented: 180, waiting: 65, reworkRate: 23, verifyHours: 340 } },
    capacity: { hoursPerWeek: 18, hoursPerItem: 1.5, inflowPerWeek: 16, backlog: 8, weeks: 2 },
    schedule: { planned: 60, implemented: 44, accepted: 24, acceptedPerWeek: 9, dueDay: 22 },
    scheduleTypes: [{ name: '通常の画面', remaining: 24, weekly: [6, 8, 7, 7] }, { name: '権限の例外', remaining: 12, weekly: [1, 2, 1, 2] }],
    capacityTypes: [{ name: '業務判断が要る変更', items: 4, hoursPerItem: 3, hours: 10 }, { name: '定型の修正', items: 8, hoursPerItem: 1, hours: 12 }], retest: { perDay: 4, days: 3 },
    wbs: [{ id: 'W1', title: '仕様確定', days: 3, deps: [] }, { id: 'W2', title: '画面・API改修', days: 6, deps: ['W1'] }, { id: 'W3', title: '試験データ準備', days: 11, deps: ['W1'] }, { id: 'W4', title: '結合試験', days: 5, deps: ['W2', 'W3'], useSlot: true }, { id: 'W5', title: '業務確認', days: 3, deps: ['W4'] }, { id: 'W6', title: '出荷判定', days: 1, deps: ['W5'] }],
    testSlots: [{ id: '枠1', start: 14, readyBy: 12 }, { id: '枠2', start: 24, readyBy: 22 }],
    budget: { limit: 3000, actual: 1598, committed: 582, remaining: 940, reserve: 120, price: 3600, unit: '万円' },
    risks: [{ id: 'RK-01', title: '共同試験のやり直し', probability: 0.3 * 100, mitigation: 8, avoidable: 40, owner: '元請PM', trigger: '接続先の予約・データ・担当がそろわない', deadline: '2026-04-09', intolerable: false }, { id: 'RK-02', title: '共通説明の誤りが試験と教材に広がる', probability: null, mitigation: 6, avoidable: 20, owner: 'QA責任者', trigger: '複数チームが同じ要約だけを参照', deadline: '2026-04-20', intolerable: true, state: '実施中' }, { id: 'RK-03', title: 'AIサービス停止時に利用履歴を出せない', probability: 5, mitigation: 10, avoidable: 30, owner: '', trigger: '', deadline: '', intolerable: false }],
    issues: [{ id: 'IS-01', title: '職員の応援先組織の扱い', kind: '決める', owner: '業務責任者', due: '2026-04-03', status: 'open' }, { id: 'IS-02', title: '試験選択の設定が変わった経緯', kind: '調べる', owner: '', due: '2026-04-08', status: 'open' }, { id: 'IS-03', title: '夜間立会いの人員', kind: '決める', owner: '元請PM', due: '2026-04-15', status: 'open' }],
    vendors: [
      { id: 'VD-01', name: 'A社', contract: { aiAllowed: true, tools: ['CodeAssist-A'], subcontract: '要承認', approvedSubs: ['A2社'], ...handling }, actual: { ...handling }, declared: { aiUsed: true, tools: ['CodeAssist-A'] }, subs: ['A2社'], deliverables: [{ id: 'DL-01', changeId: 'CHG-042', version: V, testReportVersion: V, testedHash: 'a41f', deliveredHash: 'a41f', hasRequirementMap: true, hasBuildInfo: true, hasExecutionLog: true }] },
      { id: 'VD-02', name: 'B社', contract: { aiAllowed: true, tools: ['CodeAssist-A'], subcontract: '禁止', approvedSubs: [], ...handling }, actual: { ...handling, training: true, retentionDays: 90 }, declared: { aiUsed: false, tools: [] }, subs: ['C社'], deliverables: [{ id: 'DL-02', changeId: 'CHG-043', version: V, testReportVersion: 'APP-16', testedHash: 'b902', deliveredHash: 'c7d1', hasRequirementMap: true, hasBuildInfo: false, hasExecutionLog: false }] }],
    people: rated([
      { id: 'QA-1', org: '元請', levels: { R11: 3 }, hours: { R11: 8 }, assigned: ['R11'] }, { id: 'QA-2', org: '元請', levels: { R11: 1 }, hours: { R11: 10 }, assigned: ['R11'], trainee: true },
      { id: 'TL-1', org: '元請', levels: { R08: 3, R10: 3 }, hours: { R08: 10, R10: 10 }, assigned: ['R08', 'R10'] }, { id: 'DEV-1', org: 'A社', levels: { R10: 2 }, hours: { R10: 30 }, assigned: ['R10'] }, { id: 'DEV-2', org: 'B社', levels: { R10: 2 }, hours: { R10: 30 }, assigned: ['R10'] },
      { id: 'PM-1', org: '元請', levels: { R03: 3, R04: 3 }, hours: { R03: 20, R04: 5 }, assigned: ['R03'] }, { id: 'PM-2', org: '元請', levels: { R03: 2, R04: 2 }, hours: { R03: 4, R04: 20 }, assigned: ['R04'] }, { id: 'SEC-1', org: '共通部門', levels: { R12: 2 }, hours: { R12: 4 }, assigned: ['R12'] }, { id: 'rev-01', org: '共通部門', levels: { R08: 3 }, hours: { R08: 6 }, assigned: ['R08'] }], { 'QA-1': { reassessDue: '2026-03-31' } }),
    roleNeeds: [{ role: 'R03', requiredLevel: 2, hours: 20, critical: true }, { role: 'R04', requiredLevel: 2, hours: 20, critical: false }, { role: 'R08', requiredLevel: 3, hours: 8, critical: true }, { role: 'R09', requiredLevel: 2, hours: 6, critical: true }, { role: 'R10', requiredLevel: 2, hours: 60, critical: false }, { role: 'R11', requiredLevel: 3, hours: 12, critical: true }, { role: 'R12', requiredLevel: 3, hours: 4, critical: true }],
    release: { testedHash: 'a41f', reviewedHash: 'a41f', deliverHash: 'c7d1', hashVersion: V, residualRisks: [{ id: 'RR-01', title: '件数表示のずれ', refs: ['BUG-11'], acceptedBy: '業務責任者', due: '2026-05-31', alt: '一覧の明細で確認' }, { id: 'RR-02', title: '外部連携の再送未対応', acceptedBy: '', due: '', alt: '' }], rollbackTested: false, decision: {} },
    findingStatus: {},
  };

  const second = structuredClone(first);
  Object.assign(second.project, { id: 'PJ-LIB2', name: '図書館予約システム 認可改修（再提出）', phase: '出荷判定', asOf: '2026-04-20', dueDate: '2026-05-15' });
  Object.assign(second, {
    diagnosis: { mode: 'core', answers: answers() }, requirements: baseRequirements, designs: first.designs.slice(0, 2),
    changes: [{ ...first.changes[0], controlApprovedBy: 'QA責任者', aiRunIds: ['AI-01', 'AI-02'] }], requiredTests, requiredBaseline: baseline(requiredTests, '1', '2026-03-27'), exemptions: [], samples: [{ id: 'SM-01', title: '範囲外の照会を断る応答', trials: 300, failures: 0, allowRate: 1 }],
    testResults: range(1, 13).map((n) => res('RUN-82', n, { at: '2026-04-18' })),
    mutation: { planned: 120, buildFail: 8, equivalent: 12, detected: 92, survived: 8, undetermined: 0, threshold: 75, criticalSurvived: [] },
    defects: [first.defects[0], { ...first.defects[1], status: 'closed' }],
    gates: { ...gate(['G0-1', 'G0-2', 'G0-5'], 'ok', '契約条件控え CT-07'), ...gate(['G1-3', 'G1-4'], 'ok', '認可表v3'), ...gate(['G2-6'], 'ok', '検査記録 SC-22', V), ...gate(['G3-2', 'G3-4'], 'ok', 'QA判定票 QA-82', V), ...gate(['G3-9'], 'ok', '専門審査記録 EX-05', V) },
    controls: controls(), controlTests: [...ops('allow', 'done', 30, 0), ...ops('deny', 'denied', 20, 0)], aiRuns: [run('AI-01'), run('AI-02')], harness: harness(),
    metrics: { ...first.metrics, progress: { duePlanned: 40, dueAccepted: 39 }, queueOpening: 5, queue: [{ label: '月', newReq: 5, rereq: 1, judged: 3, cancelled: 0 }, { label: '火', newReq: 4, rereq: 2, judged: 4, cancelled: 1 }, { label: '水', newReq: 2, rereq: 3, judged: 5, cancelled: 0 }, { label: '木', newReq: 1, rereq: 1, judged: 6, cancelled: 0 }, { label: '金', newReq: 2, rereq: 1, judged: 4, cancelled: 0 }], cost: { before: first.metrics.cost.before, after: { accepted: 20, prepH: 100, reviewH: 58, retestH: 0, fixH: 15, rate: 8000, ai: 120000, other: 80000 } }, aiCost: { confirmed: 18, unbilled: 4, forecast: 6, limit: 30, unit: '万円' }, breakeven: { unitBefore: 36000, unitAfter: 26000, fixed: 1160000, volume: 150, reviewPerMonth: 25, months: 6 }, expansion: { primaryMet: true, qualityWithin: true, capacityOk: true, matured: 20, maturedPlan: 20, unitTarget: 91200, items: 24, spent: 2112000 } },
    trend: { beforePeriod: '3月第1週', afterPeriod: '4月第3週', before: { implemented: 100, waiting: 10, reworkRate: 8, verifyHours: 200 }, after: { implemented: 120, waiting: 4, reworkRate: 8, verifyHours: 210 } },
    capacity: { hoursPerWeek: 24, hoursPerItem: 1.5, inflowPerWeek: 12, backlog: 4, weeks: 2 }, schedule: { planned: 60, implemented: 56, accepted: 51, acceptedPerWeek: 9, dueDay: 22 }, scheduleTypes: [{ name: '通常の画面', remaining: 6, weekly: [7, 7, 8, 7] }, { name: '権限の例外', remaining: 3, weekly: [2, 2, 1, 2] }],
    capacityTypes: [{ name: '業務判断が要る変更', items: 2, hoursPerItem: 3, hours: 10 }, { name: '定型の修正', items: 4, hoursPerItem: 1, hours: 12 }], retest: { perDay: 4, days: 3 }, wbs: first.wbs.map((w) => (w.id === 'W3' ? { ...w, days: 8 } : w)),
    budget: { ...first.budget, actual: 2210, committed: 300, remaining: 440 }, risks: [{ ...first.risks[0], deadline: '2026-05-10' }], issues: [{ ...first.issues[2], due: '2026-04-30' }],
    vendors: [first.vendors[0]],
    roleNeeds: [...first.roleNeeds, { role: 'R05', requiredLevel: 2, hours: 4, critical: true }],
    people: rated([...first.people.filter((x) => !['QA-2', 'TL-1', 'SEC-1'].includes(x.id)), { id: 'QA-3', org: '共通部門', levels: { R11: 3 }, hours: { R11: 8 }, assigned: ['R11'] }, { id: 'TL-1', org: '元請', levels: { R08: 3 }, hours: { R08: 10 }, assigned: ['R08'] }, { id: 'TL-2', org: '共通部門', levels: { R08: 3 }, hours: { R08: 4 }, assigned: ['R08'] }, { id: 'INF-1', org: '元請', levels: { R09: 3 }, hours: { R09: 8 }, assigned: ['R09'] }, { id: 'INF-2', org: '共通部門', levels: { R09: 2 }, hours: { R09: 4 }, assigned: ['R09'] }, { id: 'SEC-2', org: '共通部門', levels: { R12: 3 }, hours: { R12: 6 }, assigned: ['R12'] }, { id: 'SEC-3', org: '共通部門', levels: { R12: 3 }, hours: { R12: 4 }, assigned: ['R12'] }, { id: 'GOV-1', org: '統制部門', levels: { R05: 3 }, hours: { R05: 4 }, assigned: ['R05'] }, { id: 'GOV-2', org: '統制部門', levels: { R05: 2 }, hours: { R05: 4 }, assigned: ['R05'] }]),
    release: { testedHash: 'e55a', reviewedHash: 'e55a', deliverHash: 'e55a', hashVersion: V, residualRisks: [first.release.residualRisks[0]], rollbackTested: true, rollbackVersion: V, decision: {} },
  });

  const third = {
    schema: 'aidd-assurance/1',
    project: { id: 'PJ-INV', name: '請求照合の自動化', client: '架空商事', phase: '試行', asOf: '2026-04-06', dueDate: '2026-06-30', impact: '中', operation: 'L1', candidateVersion: 'INV-3' },
    diagnosis: { mode: 'core', answers: answers({ 'DG-C03': 'unknown' }) },
    requirements: [{ id: 'REQ-11', text: '請求金額と発注金額の差が1円以上ある明細は、自動照合を行わず担当者の確認待ちにする。照合できない場合は未確認として残す。', version: 'v1.2', approvedBy: '経理責任者', critical: true }, { id: 'REQ-12', text: '全明細の確認が完了したら、締め処理に進む。', version: 'v1.2', approvedBy: '経理責任者', critical: false }],
    designs: [], changes: [{ id: 'CHG-101', title: '照合規則の追加', reqIds: ['REQ-11', 'REQ-12'], author: 'dev-11', reviewer: 'rev-11', reviewedVersion: 'INV-3', aiUsed: false, aiRunIds: [], critical: false, controlChange: false }],
    requiredTests: [['T21', 'REQ-11', '差額1円で確認待ち', 'deny'], ['T22', 'REQ-11', '差額0円で自動照合', 'allow'], ['T23', 'REQ-12', '全件確認で締め処理', 'allow']].map(([testId, reqId, title, polarity]) => ({ testId, reqId, title, polarity, condition: '', basis: 'example', basisRef: '経理の照合例 2026-03', expectedBy: '経理責任者', expectedAt: '2026-03-20', reqVersion: 'v1.2', critical: testId !== 'T23' })),
    testResults: [{ runId: 'RUN-7', testId: 'T21', version: 'INV-3', condition: '', status: 'pass' }, { runId: 'RUN-7', testId: 'T22', version: 'INV-3', condition: '', status: 'fail' }, { runId: 'RUN-8', testId: 'T22', version: 'INV-3', condition: '', status: 'pass' }, { runId: 'RUN-7', testId: 'T23', version: 'INV-3', condition: '', status: 'pass' }],
    defects: [], gates: gate(['G0-1', 'G0-2', 'G0-5', 'G1-3', 'G1-4'], 'ok', '試行計画書'), aiPolicy: policy, controls: controls(), controlTests: [...ops('allow', 'done', 5, 0), ...ops('deny', 'denied', 5, 0)], aiRuns: [], harness: harness({ 12: { have: 'yes', tested: 'no' } }),
    metrics: { progress: { duePlanned: 10, dueAccepted: 9 }, cost: { before: { accepted: 45, prepH: 60, reviewH: 20, fixH: 10, rate: 6000, ai: 0, other: 0 }, after: { accepted: 45, prepH: 34, reviewH: 24, fixH: 8, rate: 6000, ai: 60000, other: 0 } } },
    schedule: { planned: 30, implemented: 12, accepted: 9, acceptedPerWeek: 3 }, budget: { limit: 800, actual: 260, committed: 120, remaining: 390, reserve: 40, price: 960, unit: '万円' }, risks: [], issues: [], vendors: [], people: [], roleNeeds: [], findingStatus: {},
  };
  third.requiredBaseline = baseline(third.requiredTests, '1', '2026-03-20');
  third.testResults = third.testResults.map((x) => ({ ...x, at: '2026-04-03', source: 'independent' }));
  third.metrics.slo = { ops: 120000, target: 99.5, failed: 240, unknown: 12, longOps: 5000, longFailed: 10, shortOps: 400, shortFailed: 1, alertRate: 8 };
  return [first, second, third];
}
export const emptyProject = (id, asOf) => ({ schema: 'aidd-assurance/1', project: { id, name: '新しい案件', client: '', phase: '', asOf, dueDate: '', impact: '', operation: '', candidateVersion: '' }, diagnosis: { mode: 'core', answers: {} }, requirements: [], designs: [], changes: [], requiredTests: [], testResults: [], exemptions: [], gates: {}, controls: [], controlTests: [], aiRuns: [], harness: {}, metrics: {}, risks: [], issues: [], vendors: [], people: [], roleNeeds: [], release: {}, findingStatus: {} });
