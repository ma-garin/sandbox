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
