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
