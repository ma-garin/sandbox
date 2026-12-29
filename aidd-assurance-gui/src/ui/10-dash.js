// ---- 画面 ----
const V = {};
const CASE_COLS = [
  ['name', '案件'],
  ['recommendation', '勧告'],
  ['sufficiency', '必須試験の充足'],
  ['severe', '重大な所見'],
  ['cost', '費用・納期'],
  ['risk', 'リスク'],
];
const caseValue = (r, k) =>
  k === 'severe'
    ? r.counts.Critical * 100000 + r.counts.High
    : k === 'cost'
      ? r.delayDays
      : k === 'risk'
        ? Object.values(r.levels).filter((v) => v === '高').length
        : r[k];
const caseList = (rows) => {
  const s = ui.sort?.dash;
  const cell = (r) => [
    html`<button type="button" class="link" data-act="open" data-arg="${r.id}">${r.name}</button><small>${r.client || '顧客 未入力'}　${r.phase}</small>`,
    chip(r.recommendation),
    r.sufficiency === null ? '入力なし' : bar('', r.sufficiency, 100, r.sufficiency === 100 ? 'ok' : 'bad', `${r.sufficiency}%`),
    html`Critical ${r.counts.Critical}　High ${r.counts.High}<small>${r.topRisk}</small>`,
    html`${r.eac === null ? (r.budgetLimit === null ? '費用 入力なし' : '費用 不明') : `${n(r.eac)}／${n(r.budgetLimit)}${r.unit}`}<small>${r.delayDays > 0 ? `${r.delayDays}日超過の見込み` : r.planOver > 0 ? `工程表では ${r.planOver}稼働日の超過` : { unknown: '納期 不明', risk: '納期超過のおそれ', ok: '納期内の見込み' }[r.outlook] || '納期 入力なし'}</small>`,
    html`<div class="chips">${Object.entries(r.levels).map(([k, v]) => chip(`${k} ${v}`, tone(v)))}</div>`,
  ];
  return html`<div class="filters sortbar"><label><span>案件の並べ替え</span>${sel(html`data-sort="dash" id="ds-sort"`, [['', '元の順'], ...CASE_COLS], s?.key || '')}</label><label><span>順序</span>${sel(
    html`data-sortdir="dash" id="ds-dir"`,
    [
      ['1', '昇順'],
      ['-1', '降順'],
    ],
    String(s?.dir || 1),
  )}</label></div><table class="stack"><thead><tr>${CASE_COLS.map(([k, l]) => html`<th ${ariaSort(s, k)}>${sortBtn('dash', s, k, l)}</th>`)}</tr></thead><tbody>${sorted(rows, s, caseValue).map((r) => html`<tr>${cell(r).map((c, i) => html`<td data-l="${CASE_COLS[i][1]}">${c}</td>`)}</tr>`)}</tbody></table>`;
};
V.dash = () => {
  const pf = E.portfolio(state.projects, CAT);
  return html`<div class="stats">${stat('案件', pf.total)}${stat('出荷保留', pf.hold, '', pf.hold ? 'bad' : '')}${stat('Critical', pf.critical, '全案件の合計', pf.critical ? 'bad' : '')}${stat('納期超過の見込み', pf.late, '', pf.late ? 'warn' : '')}${stat('予算超過の見込み', pf.overBudget, '', pf.overBudget ? 'warn' : '')}${stat('AI利用の費用差', pf.costKnown ? `${signed(pf.costDiff)}円` : '不明', `入力済み ${pf.costKnown}／${pf.total}案件`)}</div>
  ${steps()}${card('案件', caseList(pf.rows), { side: html`<div class="row">${btn('newProject', '案件を作る')}${btn('go', '案件を取り込む', { arg: 'import' })}</div>` })}
  ${state.projects.some((p) => ['PJ-LIB', 'PJ-LIB2', 'PJ-INV'].includes(p.project.id)) ? card('標本の案件について', html`<p class="lead">組織・案件・金額・実績はすべて架空。初回提出は「13件合格」と報告されたが9件しか確認できない例、再提出はすべての条件がそろう例、請求照合は結果が揺れる例。</p>${btn('reset', '標本を初期状態に戻す', { cls: 'text' })}`, { cls: 'quiet' }) : ''}`;
};
