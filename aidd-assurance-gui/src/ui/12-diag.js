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
