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
