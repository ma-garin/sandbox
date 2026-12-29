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
