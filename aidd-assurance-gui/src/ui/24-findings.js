const SHOWN = 200; // 画面に一度に出す指摘の数。印刷では全件を出す
V.findings = () => {
  const f = ui.find;
  const hit = res.findings.filter(
    (x) =>
      (!f.sev || x.severity === f.sev) &&
      (!f.feature || x.feature === f.feature) &&
      (!f.status || x.progress === f.status) &&
      (!f.q ||
        [x.title, x.evidence, x.target, x.ruleId, x.action, x.owner, x.assignee].join(' ').toLowerCase().includes(f.q.toLowerCase())),
  );
  const list = sorted(hit, ui.sort?.find, findValue);
  const opt = (l) => [['', 'すべて'], ...l.map((x) => [x, x])];
  if (ui.selAt !== state.current) {
    ui.selAt = state.current;
    ui.sel = [];
  }
  const max = ui.printing ? list.length : SHOWN;
  const shownKeys = list.slice(0, SHOWN).map((x) => x.key);
  const picked = shownKeys.filter((k) => ui.sel?.includes(k));
  return html`<div class="stats">${E.SEV.map((s) => stat(s, res.counts[s], '', s === 'Critical' && res.counts[s] ? 'bad' : ''))}</div>
  ${card(
    '',
    html`<div class="filters"><label><span>重大度</span>${sel(html`data-ui="find.sev" id="fl-sev"`, opt(E.SEV), f.sev)}</label><label><span>機能</span>${sel(html`data-ui="find.feature" id="fl-feature"`, opt([...new Set(res.findings.map((x) => x.feature))]), f.feature)}</label><label><span>状況</span>${sel(html`data-ui="find.status" id="fl-status"`, opt([...PROG, '採用']), f.status)}</label><label><span>語句</span><input data-ui="find.q" id="fl-q" value="${f.q}"></label><label><span>並べ替え</span>${sel(
      html`data-sort="find" id="fl-sort"`,
      [
        ['', '元の順'],
        ['severity', '重大度'],
        ['due', '期限'],
        ['assignee', '担当'],
      ],
      ui.sort?.find?.key || '',
    )}</label><label><span>順序</span>${sel(
      html`data-sortdir="find" id="fl-dir"`,
      [
        ['1', '昇順'],
        ['-1', '降順'],
      ],
      String(ui.sort?.find?.dir || 1),
    )}</label><div class="row wide">${btn('fcsv', 'CSV（Jira用）')}${btn('fxlsx', 'Excel')}</div></div>`,
    { cls: 'noprint' },
  )}
  <p class="count">${n(list.length)}件${list.length > max ? `のうち先頭${max}件` : ''}を表示。AIの所見は「採用」を選ぶまで件数に入らない。</p>${list.length ? bulkCard(shownKeys, picked) : ''}${card('', findings(list, { track: true, max, empty: '条件に合う指摘はない' }))}${list.length > max ? html`<p class="count">先頭の200件だけを表示。条件を絞るか、Excelで書き出す。印刷では全件が出る。</p>` : ''}`;
};
// 印刷の間だけ、画面で省いた指摘も出す
const printAll = (on) => {
  if (!state || !!ui.printing === on || ui.view !== 'findings' || res.findings.length <= SHOWN) return;
  ui = { ...ui, printing: on };
  render();
};
window.addEventListener('beforeprint', () => printAll(true));
window.addEventListener('afterprint', () => printAll(false));
window.matchMedia('print').addEventListener('change', (e) => printAll(e.matches));
