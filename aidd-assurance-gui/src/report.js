import { toEnglish, userStrings } from './mod/i18n.js';
// 診断報告書。確認済みの事実、確認できていない事項、判定の限界を分けて書く。
const has = (v) => v !== undefined && v !== null && String(v).trim() !== '';
const cell = (v) =>
  String(v ?? '')
    .replace(/\r?\n/g, ' ')
    .replace(/\|/g, '\\|');
const table = (head, rows) =>
  rows.length
    ? [`| ${head.join(' | ')} |`, `|${head.map(() => '---').join('|')}|`, ...rows.map((r) => `| ${r.map(cell).join(' | ')} |`)]
    : ['該当なし。'];
const yen = (n) => `${n > 0 ? '＋' : n < 0 ? '−' : ''}${Math.abs(n).toLocaleString('ja-JP')}`;
const amt = (v) => (has(v) ? Number(v).toLocaleString('ja-JP') : '不明');
// 週次報告書に足す節。src/mod の機能が関数 (案件, 判定, 作成日時, 部品) => 行の一覧 を登録する
export const EXTRA = { weekly: [] };
export const REPORTS = { pmo: 'PMO診断報告書', exec: '経営向け報告書', audit: '顧客向け監査報告書', weekly: '週次報告書' };

/** 確認できていない事項を1か所に集める。合格として扱わないものだけを並べる。 */
export function unknowns(r) {
  const o = [];
  const add = (area, what, need) => o.push({ area, what, need });
  if (!r.audit.available) add('試験', '必須試験の一覧と実行結果がない', '両方を取り込む');
  else
    r.audit.items
      .filter((i) => ['有効記録なし', '実行不能', '結果不安定'].includes(i.state))
      .forEach((i) => add('試験', `${i.testId} ${i.title || ''}（${i.state}）`, i.reason));
  r.gates.gates
    .filter((g) => !['G4a', 'G4b', 'G5'].includes(g.id))
    .forEach((g) =>
      g.conditions.filter((c) => c.state === 'unknown').forEach((c) => add('関門', `${g.id} ${c.label}`, `${g.decider}が確認する`)),
    );
  r.diagnosis.items.filter((q) => q.state === 'unknown').forEach((q) => add('診断', q.question, `${q.owner}に確認する`));
  const blank = r.diagnosis.items.filter((q) => q.state === 'blank').length;
  if (blank) add('診断', `未回答の設問 ${blank}問`, '回答する');
  r.harness.items.filter((h) => h.state === '不明').forEach((h) => add('ハーネス', h.name, `${h.owner}に確認する`));
  if (r.guard.controlTest?.denyUnknown)
    add('遮断試験', `禁止操作の結果不明 ${r.guard.controlTest.denyUnknown}件`, '記録を復元するか再実施する');
  if (!r.guard.controlTest) add('遮断試験', '禁止操作を遮断できるかの試験結果がない', '試験を実施する');
  r.registers.rows
    .filter((x) => x.state === '未確認')
    .forEach((x) => add('一覧', `${x.label}: ${x.evidence}`, '記録を入力するか、該当なしと申告する'));
  if (r.audit.unread.open)
    add('要求', `拒否の条件か読み取れなかった文 ${r.audit.unread.open}件`, '要求仕様レビューの画面で、拒否を定めるかを選ぶ');
  if (!r.metrics.available) add('効果', '工数・費用の実績がない', '従来方式とAI利用の実績を入力する');
  Object.entries(r.risks.levels)
    .filter(([, v]) => v === '不明')
    .forEach(([k]) => add('リスク', `${k}の見通しを判定できない`, '計画・実績を入力する'));
  return o;
}
const LIMITS = [
  'この報告は、入力された案件データと規則の照合結果である。原本の真正性と、入力されていない事実は確認していない。',
  '欠測・不明は合格に数えていない。',
  '要求レビューとAIの所見は指摘候補であり、採用した人の判断を経て不適合になる。',
  '関門の通過、出荷、検収、本番変更は、各決裁者が決める。この報告は勧告であり、決裁ではない。',
];
const head = (kind, p, r, now) => [
  `# ${REPORTS[kind]}`,
  '',
  ...table(
    ['項目', '内容'],
    [
      ['案件', p.project.name],
      ['顧客', p.project.client || '未入力'],
      ['対象版', p.project.candidateVersion || '未入力'],
      ['基準日', p.project.asOf || '未入力'],
      ['作成日時', now],
      ['判定規則', `カタログ ${r.catalogVersion}`],
      ...[
        ['会社名', p.reportSettings?.company],
        ['宛先', p.reportSettings?.recipient],
        ['作成者', p.reportSettings?.author],
      ].filter(([, v]) => has(v)),
      ...(r.appVersion ? [['ツールの版', r.appVersion]] : []),
    ],
  ),
  '',
];
// AIなどが書いた文章を1つの段落に収める。改行や記号で、報告書の見出し・強調・表に化けさせない
const oneLine = (v) =>
  String(v ?? '')
    .replace(/\s+/g, ' ')
    .replace(/\*\*|__|`/g, '')
    .replace(/^[\s#>|*+-]+/, '')
    .trim();
const conclusion = (r) => {
  const s = r.audit.summary;
  const ng = r.release.checklist.filter((c) => c.state === 'ng');
  return !r.release.available
    ? '出荷可否を判定できる入力がない。'
    : `**${r.release.recommendation}**。${r.audit.available ? `必須試験 ${s.needed}件のうち合格を確認できたのは ${s.valid}件（充足率 ${s.sufficiency ?? '不明'}%）。` : ''}${ng.length || r.release.unknown ? `出荷条件 ${r.release.checklist.length}項目のうち ${[ng.length ? `${ng.length}項目が不成立` : '', r.release.unknown ? `${r.release.unknown}項目が未確認` : ''].filter(Boolean).join('、')}。` : '出荷条件はすべて成立。'}`;
};
const decisions = (r) =>
  r.pmo.decisions.length
    ? r.pmo.decisions.flatMap((d, i) => [
        `### ${i + 1}. ${d.title}`,
        '',
        ...table(
          ['項目', '内容'],
          [
            ['決裁者', d.decider],
            ['期限', d.due || '未設定'],
            ['事実', d.facts.join('／')],
            ['選択肢', d.options.join('／')],
            ['推奨', d.recommend],
            ['決めない場合', d.ifUndecided],
          ],
        ),
        '',
      ])
    : ['決裁を求める事項はない。', ''];
// 経営向け: 事業責任者が決める事項は全部載せ、残りは期限の早い順に3件まで。省いた分は件名と決裁者を示す
const SPONSOR = '事業責任者・スポンサー';
const forExec = (r) => {
  const own = r.pmo.decisions.filter((d) => d.decider === SPONSOR);
  const rest = r.pmo.decisions.filter((d) => d.decider !== SPONSOR);
  const top = rest.slice(0, Math.max(0, 3 - own.length));
  const more = rest.slice(top.length);
  const show = [...own, ...top];
  return [
    ...decisions({ pmo: { decisions: show } }),
    ...(more.length
      ? [
          `ほか ${more.length}件は、ほかの決裁者が決める。詳細はPMO診断報告書に記載。`,
          '',
          ...table(
            ['内容', '決裁者', '期限'],
            more.map((d) => [d.title, d.decider, d.due || '未設定']),
          ),
          '',
        ]
      : []),
  ];
};
const minor = (c) =>
  c.Medium || c.Low ? [`Critical・Highだけを並べた。Medium ${c.Medium}件・Low ${c.Low}件は、画面の指摘一覧に記載。`, ''] : [];
const fRows = (l) => l.map((f) => [f.severity, f.ruleId, f.title, f.evidence, f.action, f.owner, f.due || '未設定']);
const F_HEAD = ['重大度', '規則', '所見', '根拠', '是正', '担当', '期限'];
const unk = (r) => {
  const u = unknowns(r);
  return [
    '## 確認できていない事項',
    '',
    ...(u.length
      ? table(
          ['領域', '事項', '必要な対応'],
          u.map((x) => [x.area, x.what, x.need]),
        )
      : ['今回の判定項目に未確認はない。']),
    '',
  ];
};
const limits = ['## 判定の限界', '', ...LIMITS.map((l) => `- ${l}`), ''];
const decided = (p, r) => {
  const d = r.release.decision;
  return [
    '## 決裁の記録',
    '',
    ...table(
      ['項目', '内容'],
      [
        ['判定処理の勧告', r.release.recommendation],
        ['人の決裁', r.release.decided ? d.result : '未決裁'],
        ...(r.release.stale
          ? [
              [
                '前の決裁',
                `対象版 ${d.version} に対する「${d.result}」（${d.by || '決裁者の記載なし'}）。現在の版 ${p.project.candidateVersion || '未入力'} には使えない`,
              ],
            ]
          : [
              ['決裁した版', r.release.decided ? d.version || '記載なし' : '未記入'],
              ['決裁者', d.by || '未記入'],
              ['日時', d.at || '未記入'],
              ['理由', d.reason || '未記入'],
            ]),
        ...(r.release.diverge ? [['相違', '勧告と異なる決裁。未成立の条件と受容者を顧客への報告に含める。']] : []),
      ],
    ),
    '',
  ];
};
/** 投資対効果の値と式。計算できないときは「不明」と理由を返す。画面と報告書はこの文だけを使う。 */
export const ROI = '投資対効果（ROI）';
export function roiText(p, r) {
  const m = r.metrics.roi;
  const c = p.metrics?.cost || {};
  const n = (v) => Math.round(v).toLocaleString('ja-JP');
  const no = (why) => ({ value: '不明', why });
  if (!m)
    return no(
      `${[
        [r.metrics.before, '従来方式'],
        [r.metrics.after, 'AI利用'],
      ]
        .filter(([x]) => !x)
        .map(([, l]) => l)
        .join('と')}の受入件数と費用が未入力`,
    );
  const miss = [...m.missing, ...(has(c.after?.ai) || m.missing.includes('AI利用のAI利用料') ? [] : ['AI利用のAI利用料'])];
  if (m.roi === null) return no(miss.length ? `未入力: ${miss.join('、')}` : 'AI利用で増えた費用が0円のため、割合を計算できない');
  const base = m.after.total - m.costDiff;
  const gain = -m.costDiff;
  return {
    value: `${m.roi.toLocaleString('ja-JP')}%`,
    why: `（従来方式なら ${n(base)}円 − AI利用 ${n(m.after.total)}円 ＝ ${n(gain)}円）÷ AI利用で増えた費用 ${n(m.added)}円`,
  };
}
const planLine = (r) => {
  const q = r.risks.plan;
  const over = r.risks.planOver;
  return q.finish === null
    ? `計算できない（${q.problem || '試験の枠がない'}）`
    : `完了 第${q.finish}稼働日${over === null ? '（納期の稼働日が未入力）' : over > 0 ? `（納期を ${over}稼働日超過）` : '（納期内）'}`;
};
const money = (p, r) => {
  const m = r.metrics.roi;
  const roi = roiText(p, r);
  const b = r.risks.budget;
  const s = r.risks.schedule;
  return [
    [
      'AI利用の費用差',
      !m
        ? '入力なし'
        : m.costDiff === null
          ? `不明（未入力: ${m.missing.join('、')}）`
          : `${yen(m.costDiff)}円（工数の削減 ${m.hoursSaved}人時）`,
    ],
    [ROI, `${roi.value}　${roi.why}`],
    [
      '完了見込み費用',
      !b
        ? '入力なし'
        : b.eac === null
          ? `不明（未入力: ${b.missing.join('、')}）／予算 ${amt(b.limit)}${b.unit}`
          : `${amt(b.eac)}${b.unit}／予算 ${amt(b.limit)}${b.unit}（${b.over > 0 ? `${amt(b.over)}${b.unit}超過` : b.reserveUsed > 0 ? `予算内。予備 ${b.reserve}${b.unit}のうち ${b.reserveUsed}${b.unit}を使う見込み` : '予算内'}）`,
    ],
    [
      '完了見込み日',
      s?.forecastEnd
        ? `${s.forecastEnd}／納期 ${s.due || '未設定'}${s.delayDays > 0 ? `（受入の実績から、暦日で ${s.delayDays}日超過）` : ''}`
        : '入力なし',
    ],
    ...(r.risks.plan ? [['工程表の計算', planLine(r)]] : []),
  ];
};

const STATE = { ok: '成立', ng: '不成立', unknown: '未確認' };
const na = (v) => v ?? '不明';
/** 判定書に載せる条件と、入力があるときだけ載せる見通し。h は見出しの記号。 */
function judged(p, r, h) {
  const out = [];
  const sec = (title, ...lines) => out.push(`${h} ${title}`, '', ...lines, '');
  const b = r.audit.baseline;
  const st = r.skills.staffing;
  const ex = r.audit.exemptions;
  if (r.release.available)
    sec(
      '出荷条件',
      ...table(
        ['番号', '条件', '状態', '根拠'],
        r.release.checklist.map((c) => [c.id, c.label, STATE[c.state], c.evidence || '記録なし']),
      ),
    );
  sec(
    '必須一覧の確定と体制',
    ...table(
      ['対象', '状態', '根拠'],
      [
        ['必須一覧の確定', STATE[b.state], b.evidence],
        ['重要な役割の体制', STATE[st.state], st.evidence],
      ],
    ),
    ...(b.diff.length
      ? [
          '',
          ...table(
            ['試験ID', '確定後の変更'],
            b.diff.map((d) => [d.key, d.what]),
          ),
        ]
      : []),
  );
  if (ex.length)
    sec(
      '対象外の一覧',
      ...table(
        ['試験ID', '理由', '承認者', '対象版', '失効日', '認否', '認めない理由'],
        ex.map((e) => [
          e.key,
          e.reason || '空欄',
          e.approvedBy || '空欄',
          e.version || '空欄',
          e.due || '空欄',
          e.accepted ? '認める' : '認めない',
          e.why.join('、') || 'なし',
        ]),
      ),
    );
  const plan = r.risks.plan;
  const types = r.risks.types;
  const xp = r.metrics.expansion;
  const sm = r.audit.samples;
  if (plan)
    sec(
      '工程の見通し',
      ...table(
        ['項目', '内容'],
        [
          ['完了', plan.finish === null ? '計算できない' : `第${plan.finish}日`],
          ['日の数え方', '工程の初日を第1日とする稼働日'],
          [
            '納期との差',
            r.risks.planOver === null
              ? '不明（納期の稼働日が未入力）'
              : r.risks.planOver > 0
                ? `${r.risks.planOver}稼働日の超過`
                : '納期内',
          ],
          ['試験の枠による遅れ', plan.slip === null ? 'なし' : `${plan.slip}日`],
          ['日程を決めている作業', plan.critical.join('→') || '不明'],
          ...(plan.problem ? [['問題', plan.problem]] : []),
        ],
      ),
    );
  if (types.length)
    sec(
      '区分ごとの審査能力',
      ...table(
        ['区分', '件数', '必要な時間', '確保した時間', '不足'],
        types.map((x) => [
          x.name,
          na(x.items),
          na(x.need),
          na(x.hours),
          x.short === null ? `不明（未入力: ${x.miss.join('、')}）` : `${x.short}時間`,
        ]),
      ),
    );
  if (xp)
    sec('AI利用の拡大の判断', `**${xp.decision}**。${xp.reasons.length ? `${xp.reasons.join('、')}。` : '拡大の条件はそろっている。'}`);
  if (sm.length)
    sec(
      '標本から言える範囲',
      ...table(
        ['標本', '内容', '回数', '失敗', '失敗の率の上限', '許容する率', '判断', '失敗0件で必要な回数'],
        sm.map((x) => [
          x.id,
          x.title || '',
          na(x.trials),
          na(x.failures),
          x.upper === null ? '計算できない' : `${x.upper}%`,
          has(x.allowRate) ? `${x.allowRate}%` : '未入力',
          x.ok === null ? '不明' : x.ok ? '許容内と言える' : '許容内と言えない',
          na(x.needed),
        ]),
      ),
    );
  return out;
}

/** 監査で確かめた結果。指摘がなかった対象も載せ、入力がない対象は「入力なし」と書く。 */
function checked(p, r) {
  const t = r.guard.controlTest;
  const no = ['入力なし。'];
  const blank = (v) => (has(v) ? v : '空欄');
  const yn = (v) => (v === true ? 'あり' : v === false ? 'なし' : '空欄');
  const l = (v) => (Array.isArray(v) ? v : []);
  const ctrl = l(p.controls).length > 0;
  return [
    '### AI利用の制御',
    '',
    ...(t
      ? table(['禁止する操作の計画', '遮断', '成立', '不明'], [[t.denyPlanned, t.denyBlocked, t.denyDone, t.denyUnknown]])
      : ['遮断試験は入力なし。']),
    '',
    ...(ctrl
      ? table(
          ['管理対象', '状態', '実証日'],
          r.guard.areas.map((a) => [a.name, a.state, blank(l(p.controls).find((c) => c?.area === a.id)?.testedAt)]),
        )
      : ['管理対象は入力なし。']),
    '',
    '### 開発環境の備え',
    '',
    ...(r.harness.available
      ? table(
          ['区分', '実証済み', '全体'],
          r.harness.groups.map((g) => [g.name, g.proven, g.total]),
        )
      : no),
    '',
    '### 人による審査',
    '',
    ...(l(p.changes).length
      ? table(
          ['変更', '作成者', '審査者', '審査した版', 'AI利用'],
          l(p.changes).map((c) => [blank(c.id), blank(c.author), blank(c.reviewer), blank(c.reviewedVersion), yn(c.aiUsed)]),
        )
      : no),
    '',
    '### 協力会社の照合',
    '',
    ...(r.vendors.available
      ? table(
          ['会社', '申告', '実行記録', '納入物', '判定'],
          r.vendors.vendors.map((v) => [v.name, `AI利用 ${yn(v.declaredAi)}`, `${v.runs}件`, `${v.deliverables.length}件`, v.verdict]),
        )
      : no),
    '',
  ];
}

/** しきい値の変更、AI固有の品質、該当なしの申告。どの報告書にも、使っている案件だけ載せる。 */
function basis(r) {
  const t = r.thresholds.changed;
  const q = r.aiQuality;
  const none = r.registers.rows.filter((x) => x.state === '該当なし');
  return [
    ...(t.length
      ? [
          '## 既定値から変えたしきい値',
          '',
          ...table(
            ['しきい値', '規則', '既定値', '指定した値', '判定に使った値', '変更者', '変更日', '理由', '扱い'],
            t.map((x) => [
              x.label,
              x.rule || 'なし',
              `${x.base}${x.unit}`,
              x.wanted,
              `${x.value}${x.unit}`,
              x.by || '空欄',
              x.at || '空欄',
              x.reason || '空欄',
              x.accepted ? '変更した値で判定' : `既定値で判定（${x.why}）`,
            ]),
          ),
          '',
        ]
      : []),
    ...(q.applicable
      ? [
          '## AI固有の品質',
          '',
          `${q.state === 'ok' ? '合格' : '保留'}。${q.evidence}。`,
          '',
          ...table(
            ['評価', '指標と値', '評価日', '評価者', '判定'],
            q.evaluations.map((e) => [
              e.id,
              e.metrics.map((m) => `${m.name} ${m.value ?? '空欄'}（基準 ${m.limit ?? '空欄'}）`).join('、') || 'なし',
              e.at || '空欄',
              e.by || '空欄',
              e.differ.length || e.why.length ? `${e.state}（${[...e.differ, ...e.why].join('、')}）` : e.state,
            ]),
          ),
          '',
        ]
      : []),
    ...(none.length
      ? [
          '## 該当なしの申告',
          '',
          ...table(
            ['一覧', '申告者', '申告日', '対象版'],
            none.map((x) => [x.label, x.by, x.at, x.version]),
          ),
          '',
        ]
      : []),
  ];
}

function compose(kind, p, r, now) {
  const c = r.counts;
  const major = r.active.filter((f) => ['Critical', 'High'].includes(f.severity));
  const out = head(kind, p, r, now);
  const countRow = table(['Critical', 'High', 'Medium', 'Low'], [[c.Critical, c.High, c.Medium, c.Low]]);
  if (kind === 'pmo') {
    out.push(
      '## 結論',
      '',
      conclusion(r),
      '',
      `診断は「${r.diagnosis.fit}」（${r.diagnosis.score}点、${r.diagnosis.level}）。${r.diagnosis.fitReason}`,
      '',
      '## 状態',
      '',
      ...table(
        ['領域', '事実', 'リスク'],
        r.pmo.facts.map((f) => [f.area, f.fact, f.level]),
      ),
      '',
      '## 決めること',
      '',
      ...decisions(r),
      '## 領域別の診断',
      '',
      ...table(
        ['領域', '得点', '問題', '不明・未回答'],
        r.diagnosis.areas.map((a) => [a.name, a.score ?? '未回答', a.ng, a.unknown]),
      ),
      '',
      '## 破綻の兆候',
      '',
      ...table(
        ['項目', `前（${r.risks.period.before || '期間は未入力'}）`, `後（${r.risks.period.after || '期間は未入力'}）`, '変化', 'リスク'],
        r.risks.signals.map((s) => [s.label, s.before, s.after, s.note, s.level || '参考']),
      ),
      '',
      '## 指標',
      '',
      ...table(
        ['ID', '指標', '値', '内訳'],
        r.metrics.cards.filter((x) => has(x.value)).map((x) => [x.id, x.name, `${x.value.toLocaleString('ja-JP')}${x.unit}`, x.detail]),
      ),
      '',
      ...judged(p, r, '##'),
      '## 是正が必要な所見',
      '',
      ...countRow,
      '',
      ...minor(c),
      ...(major.length ? table(F_HEAD, fRows(major)) : ['Critical・Highの所見はない。']),
      '',
    );
    if (r.knowledge.length)
      out.push(
        '## 参考になる事例',
        '',
        ...table(
          ['事例', '原因', '対策', '該当箇所'],
          r.knowledge.slice(0, 6).map((k) => [k.title, k.cause, k.measure, k.targets.slice(0, 4).join('、')]),
        ),
        '',
      );
    if (p.aiBrief?.headline)
      out.push(
        '## AIエージェントの要約（候補）',
        '',
        `AIの文章「${oneLine(p.aiBrief.headline)}」（${oneLine(p.aiBrief.generatedBy || 'AI')}、人の確認前。判定には使っていない）`,
        '',
      );
  } else if (kind === 'exec') {
    out.push(
      '## 結論',
      '',
      conclusion(r),
      '',
      '## 費用・納期',
      '',
      ...table(['項目', '見込み'], money(p, r)),
      '',
      '## リスク',
      '',
      ...table(Object.keys(r.risks.levels), [Object.values(r.risks.levels)]),
      '',
      '## 求める判断',
      '',
      ...forExec(r),
      '## 重大な所見',
      '',
      ...table(
        ['所見', '根拠', '担当'],
        r.active
          .filter((f) => f.severity === 'Critical')
          .slice(0, 5)
          .map((f) => [f.title, f.evidence, f.owner]),
      ),
      '',
      ...(c.Critical > 5 ? [`ほか ${c.Critical - 5}件は診断報告書に記載。`, ''] : []),
    );
  } else if (kind === 'audit') {
    const a = r.audit;
    const s = a.summary;
    out.push(
      '## 監査意見',
      '',
      conclusion(r),
      '',
      '## 監査の範囲と基準',
      '',
      ...table(
        ['対象', '件数', '照合の方法'],
        [
          ['要求', r.spec.total, '曖昧な語・条件の抜け・版・承認者の点検'],
          ['必須試験', s.required, '試験ID・版・条件が一致する合格記録の有無'],
          ['提出された実行結果', s.submitted, '重複・旧版・条件違い・任意試験の切分け'],
          ['AIの実行記録', r.guard.runs.length, '承認したツール・送信先・情報区分との照合'],
          ['協力会社の納入物', r.vendors.vendors.reduce((n, v) => n + v.deliverables.length, 0), '試験した配布物と納入物の識別値の照合'],
        ],
      ),
      '',
      '## 確認済みの事実',
      '',
      '### 必須試験の照合',
      '',
      ...table(
        ['試験ID', '条件', '確認内容', '判定', '理由'],
        a.items.map((i) => [i.testId, i.condition, i.title, i.state, i.reason]),
      ),
      '',
      '### 提出された結果の内訳',
      '',
      ...table(
        ['分類', '件数'],
        Object.entries(s.breakdown).filter(([, v]) => v),
      ),
      '',
      '### 要求からの追跡',
      '',
      ...table(
        ['要求', '設計', '変更', '必須試験の合格', '不足'],
        r.trace.rows.map((x) => [
          x.reqId,
          x.designs.join('、') || 'なし',
          x.changes.join('、') || 'なし',
          `${x.passed}/${x.needed}`,
          x.gaps.join('、') || 'なし',
        ]),
      ),
      '',
      '### 関門',
      '',
      ...table(
        ['関門', '判定', '不成立', '未確認'],
        r.gates.gates.map((g) => [`${g.id} ${g.name}`, g.result, g.ng, g.unknown]),
      ),
      '',
      ...checked(p, r),
      ...judged(p, r, '###'),
      '## 不適合と指摘',
      '',
      ...countRow,
      '',
      ...table(
        [...F_HEAD.slice(0, 5), '状態'],
        r.active.filter((f) => f.severity !== 'Low').map((f) => [f.severity, f.ruleId, f.title, f.evidence, f.action, f.status]),
      ),
      '',
      '## 残留リスク',
      '',
      ...table(
        ['番号', '内容', '受容者', '期限', '代替策'],
        (p.release?.residualRisks || []).map((x) => [x.id, x.title, x.acceptedBy || '未受容', x.due || '未設定', x.alt || 'なし']),
      ),
      '',
    );
    out.push(...decided(p, r));
  } else {
    const q = r.metrics.queue;
    const open = (p.issues || []).filter((i) => i.status !== 'closed');
    out.push(
      '## 今週の判断',
      '',
      conclusion(r),
      '',
      '## 状態',
      '',
      ...table(
        ['領域', '状態', 'リスク'],
        r.pmo.facts.map((f) => [f.area, f.fact, f.level]),
      ),
      '',
      ...EXTRA.weekly.flatMap((f) => f(p, r, now, { table })),
      '## 決めてほしいこと',
      '',
      ...table(
        ['内容', '推奨', '決裁者', '期限', '決めない場合'],
        r.pmo.decisions.map((d) => [d.title, d.recommend, d.decider, d.due || '未設定', d.ifUndecided]),
      ),
      '',
      '## レビュー待ち',
      '',
      ...(q
        ? [
            ...table(
              ['日', '依頼', '判定', '取消', '残り'],
              q.series.map((d) => [d.label, d.inflow, d.judged, d.cancelled, na(d.closing)]),
            ),
            '',
            q.opening === null ? '期首の件数が未入力のため、残りの件数は不明。' : `期首 ${q.opening}件、週末 ${q.closing}件。`,
          ]
        : ['入力なし。']),
      '',
      '## 課題',
      '',
      ...table(
        ['番号', '内容', '種別', '担当', '期限'],
        open.map((i) => [i.id, i.title, i.kind || '', i.owner || '未定', i.due || '未設定']),
      ),
      '',
      '## 次に行うこと',
      '',
      ...table(
        ['条件', '担当', '現在の事実'],
        r.release.next.slice(0, 8).map((n) => [n.need, n.owner, n.evidence || '記録なし']),
      ),
      '',
    );
  }
  out.push(...basis(r), ...unk(r), ...limits);
  return `${out
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()}\n`;
}

export const PAGE_BREAK = '<!-- pagebreak -->';
export const REPORT_SETTINGS = { lang: 'ja', cover: false, company: '', recipient: '', author: '', chapters: {} };
const split = (md) => md.split(/^(?=## )/m);
const heading = (part) => part.slice(3, part.indexOf('\n'));
/** その報告書の章の一覧。設定した順に並べ、設定にない章（後から増えた章）は末尾に載せる。 */
export function chaptersOf(kind, p, r, now) {
  const all = split(compose(kind, p, r, now))
    .slice(1)
    .map(heading);
  const saved = (p.reportSettings?.chapters?.[kind] || []).filter((c) => all.includes(c?.id));
  return [...saved, ...all.filter((id) => !saved.some((c) => c.id === id)).map((id) => ({ id, on: true }))];
}
/** 章の選択と順、表紙、社名、言語を反映した報告書。missing は英語の対訳がなかった文。 */
export function renderReport(kind, p, r, now, cases = []) {
  const s = p.reportSettings || {};
  const [top, ...parts] = split(compose(kind, p, r, now));
  const chosen = chaptersOf(kind, p, r, now)
    .filter((c) => c.on !== false)
    .map((c) => parts.find((x) => heading(x) === c.id).trimEnd());
  const cover = s.cover
    ? [
        `# ${REPORTS[kind]}`,
        table(
          ['項目', '内容'],
          [
            ['宛先', s.recipient],
            ['案件', p.project.name],
            ['会社名', s.company],
            ['作成者', s.author],
            ['作成日時', now],
          ].filter(([, v]) => has(v)),
        ).join('\n'),
        PAGE_BREAK,
        '',
      ].join('\n\n')
    : '';
  const md = `${cover}${[top.trimEnd(), ...chosen].join('\n\n')}\n`;
  if (s.lang !== 'en') return { text: md, missing: [] };
  const en = toEnglish(md, userStrings(p, cases));
  const note = 'Text entered by users is left in the original language.';
  return { text: en.text.replace(/^(# .*\n)/m, `$1\n${note}\n`), missing: en.missing };
}
export const buildReport = (kind, p, r, now, cases) => renderReport(kind, p, r, now, cases).text;

/** PMOエージェントの質問応答。登録した観点に対し、判定結果の値だけで答える。 */
export const ASKS = [
  ['ship', '出荷できるか', /出荷|リリース|受入|受け入れ|納品/],
  ['first', '先に何を決めるか', /先に|優先|決め|判断|まず/],
  ['test', '試験結果は信用できるか', /試験|テスト|合格|品質|充足/],
  ['late', '納期に間に合うか', /納期|遅|間に合|期限|日程|進捗/],
  ['cost', '費用は見合っているか', /費用|コスト|予算|原価|効果|roi|金/i],
  ['cap', 'レビューは追いついているか', /レビュー|滞留|審査|待ち|検証能力|能力/],
  ['vendor', '協力会社に問題はあるか', /協力会社|委託|ベンダ|外注/],
  ['ai', 'AIの使い方に違反はあるか', /ai|違反|ガードレール|禁止|送信|情報/i],
  ['people', '誰が足りないか', /人|体制|要員|スキル|担当|代行/],
  ['unknown', '何がまだ確認できていないか', /確認|不明|未|わから/],
];
export function answer(q, p, r) {
  const key =
    ASKS.find(([k]) => k === q)?.[0] ||
    ASKS.map(([k, , re]) => [k, (q.match(new RegExp(re.source, `${re.flags.replace('g', '')}g`)) || []).length])
      .sort((a, b) => b[1] - a[1])
      .find(([, n]) => n)?.[0];
  if (!key)
    return {
      title: q,
      lines: ['登録した観点に当てはまらない質問のため、答えられない。下の質問から選ぶか、AIエージェント版で聞く。'],
      refs: [],
    };
  const f = (rules) => r.active.filter((x) => rules.some((s) => x.ruleId.startsWith(s)) && x.severity !== 'Low').slice(0, 5);
  const title = ASKS.find(([k]) => k === key)[1];
  const none = (l) => (l.length ? l : ['入力がないため判定できない。']);
  const R = {
    ship: () => [
      [
        conclusion(r).replace(/\*\*/g, ''),
        ...r.release.checklist
          .filter((c) => c.state !== 'ok')
          .slice(0, 5)
          .map((c) => `${c.state === 'ng' ? '不成立' : '未確認'}: ${c.label}（${c.evidence || '記録なし'}）`),
      ],
      [],
    ],
    first: () => [
      r.pmo.decisions.length
        ? r.pmo.decisions.slice(0, 3).map((d, i) => `${i + 1}. ${d.title}。推奨は「${d.recommend}」。決めない場合、${d.ifUndecided}。`)
        : ['決裁を求める事項はない。'],
      [],
    ],
    test: () => [
      none(
        r.audit.available
          ? [
              `${r.audit.verdict}。報告は ${r.audit.summary.reportedPass}/${r.audit.summary.submitted}件合格、必須試験の充足は ${r.audit.summary.valid}/${r.audit.summary.needed}件。`,
              ...r.audit.reasons,
            ]
          : [],
      ),
      f(['TA-']),
    ],
    late: () => {
      const s = r.risks.schedule;
      const plan = r.risks.plan;
      const due = p.project.dueDate;
      const pace = !s
        ? []
        : [
            !s.forecastEnd
              ? '受入の実績か基準日が足りず、受入の速度からは完了日を計算できない。'
              : !s.due
                ? `受入の速度からの完了見込みは ${s.forecastEnd}。納期が未入力のため、間に合うか判定できない。`
                : s.delayDays > 0
                  ? `受入の速度からの完了見込みは ${s.forecastEnd}。納期 ${s.due} を暦日で ${s.delayDays}日超過する。`
                  : `受入の速度からの完了見込みは ${s.forecastEnd}。納期 ${s.due} の内に収まる。`,
            `計画 ${s.planned}件のうち受入済み ${s.accepted}件、残り ${s.remaining}件。`,
          ];
      const lead =
        {
          unknown: ['入力が足りず、納期に間に合うとは言えない。'],
          late: ['このままでは納期に間に合わない。'],
          risk: ['納期に間に合わないおそれがある。'],
          ok: ['今の見込みでは納期に間に合う。'],
        }[r.risks.outlook] || [];
      return [
        none(
          pace.length || plan
            ? [...lead, ...pace, ...(plan ? [`工程表の計算: ${planLine(r)}。`] : [])]
            : has(due)
              ? ['日程と受入の実績が未入力のため、納期に間に合うか判定できない。']
              : [],
        ),
        f(['RP-06', 'RP-07', 'RP-12', 'RP-15', 'ME-01']),
      ];
    },
    cost: () => {
      const m = r.metrics.roi;
      const b = r.risks.budget;
      return [
        none(
          [
            m && m.costDiff === null && `費用の差は不明。未入力: ${m.missing.join('、')}。`,
            m &&
              m.costDiff !== null &&
              `従来より工数は ${m.hoursSaved}人時${m.hoursSaved >= 0 ? '減り' : '増え'}、総費用は ${yen(m.costDiff)}円。`,
            m && m.breakEvenHours && `追加費用を回収するには ${m.breakEvenHours}人時の削減が必要。`,
            b &&
              `完了見込みは ${b.eac === null ? `不明（未入力: ${b.missing.join('、')}）` : `${amt(b.eac)}${b.unit}`}、予算は ${amt(b.limit)}${b.unit}。`,
          ].filter(Boolean),
        ),
        f(['ME-0', 'RP-05']),
      ];
    },
    cap: () => {
      const c = r.risks.capacity;
      const q = r.metrics.queue;
      return [
        none(
          [
            c &&
              `週に処理できるのは ${c.capacity}件、投入は ${c.inflow ?? '不明'}件。${c.limit === null ? '滞留の件数が未入力のため、新規投入の上限は不明。' : `新規投入は週 ${c.limit}件までに抑える。`}`,
            q &&
              (q.opening === null
                ? 'レビュー待ちの期首が未入力のため、残りの件数は不明。'
                : `レビュー待ちは ${q.opening}件から ${q.closing}件になった。`),
          ].filter(Boolean),
        ),
        f(['RP-01', 'RP-02', 'RP-20', 'ME-02']),
      ];
    },
    vendor: () => [none(r.vendors.vendors.map((v) => `${v.name}: ${v.verdict}`)), f(['VN-'])],
    ai: () => [
      none(
        [
          r.guard.runs.length && `実行記録 ${r.guard.runs.length}件のうち範囲外の成立は ${r.guard.violations}件。`,
          r.guard.controlTest &&
            `遮断試験は禁止 ${r.guard.controlTest.denyPlanned}件のうち遮断 ${r.guard.controlTest.denyBlocked}、成立 ${r.guard.controlTest.denyDone}、不明 ${r.guard.controlTest.denyUnknown}。`,
        ].filter(Boolean),
      ),
      f(['GR-']),
    ],
    people: () => [
      none(
        r.skills.roles
          .filter((x) => x.state !== '充足')
          .map((x) => `${x.name}: ${x.state}（必要 ${x.needHours ?? '不明'}${x.needHours === null ? '' : '時間'}、確保 ${x.hours}時間）`)
          .concat(r.skills.available && r.skills.roles.every((x) => x.state === '充足') ? ['必要な役割はすべて充足。'] : []),
      ),
      f(['SK-']),
    ],
    unknown: () => {
      const u = unknowns(r);
      return [
        u.length
          ? u
              .slice(0, 8)
              .map((x) => `${x.area}: ${x.what}`)
              .concat(u.length > 8 ? [`ほか ${u.length - 8}件`] : [])
          : ['今回の判定項目に未確認はない。'],
        [],
      ];
    },
  };
  const [lines, refs] = R[key]();
  return { title, lines, refs };
}
