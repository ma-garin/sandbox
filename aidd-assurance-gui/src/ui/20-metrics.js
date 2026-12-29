const roiLine = () => {
  const x = R.roiText(cur(), res);
  return html`<p>${R.ROI}　<b>${x.value}</b>　<small>${x.why}</small></p>`;
};
V.metrics = () => {
  const m = res.metrics;
  const c = m.roi;
  const q = m.queue;
  const parts = (g) => {
    const x = cur().metrics.cost[g];
    const rate = x.rate || 0;
    return [
      ['作成・準備', (x.prepH || 0) * rate],
      ['レビュー・再試験', ((x.reviewH || 0) + (x.retestH || 0)) * rate],
      ['手戻り', (x.fixH || 0) * rate],
      ['AI利用料・その他', (x.ai || 0) + (x.other || 0)],
    ];
  };
  const known = !!c && c.costDiff !== null;
  const max = known ? Math.max(c.before.total, c.after.total) : 0;
  const u = (v, unit) => (has(v) ? `${n(v)}${unit}` : '不明');
  const sg = (v, unit) => (has(v) ? `${signed(v)}${unit}` : '不明');
  const qm = q ? Math.max(1, ...q.series.flatMap((d) => [d.inflow, d.judged, d.closing])) : 1;
  return html`${m.available ? '' : empty('実績の入力がない。下の入力データに記入する。')}<div class="stats many">${m.cards.map((k) => stat(html`${k.name}<small>${k.id}</small>`, has(k.value) ? html`${n(k.value)}<em>${k.unit}</em>` : '入力なし', k.detail, k.state))}</div>
  ${c ? card('AI利用の費用と効果', html`${known ? html`<div class="cost">${['before', 'after'].map((g) => html`<div><span>${g === 'before' ? '従来方式' : 'AI利用'}</span><div class="stackbar">${parts(g).map(([l, v], i) => (v ? html`<i class="s${i + 1}" style="width:${(v / max) * 100}%" title="${l}: ${n(v)}円"></i>` : ''))}</div><b>${n(c[g].total)}円</b></div>`)}<ul class="legend">${parts('before').map(([l], i) => html`<li><i class="s${i + 1}"></i>${l}</li>`)}</ul></div>` : ''}${table(['項目', '従来方式', 'AI利用', '差'], [...(known ? parts('before') : []).map(([l, v], i) => [l, `${n(v)}円`, `${n(parts('after')[i][1])}円`, `${signed(parts('after')[i][1] - v)}円`]), ['総費用', u(c.before.total, '円'), u(c.after.total, '円'), html`<b>${sg(c.costDiff, '円')}</b>`], ['工数', u(c.before.hours, '人時'), u(c.after.hours, '人時'), sg(has(c.hoursSaved) ? -c.hoursSaved : null, '人時')], ['受入1件の費用', u(c.before.unit, '円'), u(c.after.unit, '円'), sg(known ? c.after.unit - c.before.unit : null, '円')], ['1件の検証負荷', u(c.before.verifyPerItem, '人時'), u(c.after.verifyPerItem, '人時'), ''], ['手戻り比率', u(c.before.reworkRate, '%'), u(c.after.reworkRate, '%'), '']])}${roiLine()}`, { lead: !known ? `費用の差は不明。未入力: ${c.missing.join('、')}` : html`工数は ${n(Math.abs(c.hoursSaved))}人時${c.hoursSaved >= 0 ? '減った' : '増えた'}。総費用は <b>${signed(c.costDiff)}円</b>。${has(c.breakEvenHours) ? `追加費用の回収には ${n(c.breakEvenHours)}人時の削減が必要。` : ''}` }) : m.available ? card('AI利用の費用と効果', roiLine()) : ''}
  <div class="two">${q ? card('レビュー待ちの推移', html`<div class="days">${q.series.map((d) => html`<div title="${d.label}: 依頼${d.inflow} 判定${d.judged} 残り${d.closing ?? '不明'}"><div><i class="s1" style="height:${(d.inflow / qm) * 100}%"></i><i class="s2" style="height:${(d.judged / qm) * 100}%"></i></div><b>${d.closing ?? '不明'}</b><span>${d.label}</span></div>`)}</div><ul class="legend"><li><i class="s1"></i>依頼</li><li><i class="s2"></i>判定</li><li>数字は残り件数</li></ul>`, { lead: `${q.opening === null ? '期首が未入力のため、残り件数は不明。' : `期首 ${q.opening}件から ${q.closing}件。`}依頼 ${q.inflow}件、判定 ${q.judged}件。` }) : ''}
  ${m.breakeven ? card('損益分岐', breakevenBody(m.breakeven)) : ''}
  ${
    m.dora
      ? card(
          '本番運用の5指標',
          table(
            ['指標', '値'],
            [
              ['配布の頻度', `週${n(m.dora.frequency)}回`],
              ['変更のリードタイム', `中央値 ${n(m.dora.leadMedian)}時間、P90 ${n(m.dora.leadP90)}時間`],
              ['変更の失敗率', `${n(m.dora.changeFailRate)}%`],
              ['計画外の手直し率', `${n(m.dora.reworkRate)}%`],
              ['復旧時間', `中央値 ${n(m.dora.recoveryMedian)}時間、未復旧 ${n(m.dora.unrecovered)}件`],
            ],
          ),
        )
      : ''
  }</div>
  <div class="two">${m.expansion ? card('AI利用を広げるか', html`<p>${chip(m.expansion.decision, { 拡大: 'ok', 停止: 'bad', 縮小: 'bad' }[m.expansion.decision] || 'warn')}</p>${m.expansion.reasons.length ? html`<ul>${m.expansion.reasons.map((x) => html`<li>${x}</li>`)}</ul>` : ''}${has(m.expansion.ceiling) ? html`<p>目標の単価で許せる費用は ${n(m.expansion.ceiling)}円。${m.expansion.over > 0 ? `実績は ${n(m.expansion.over)}円の超過。` : '実績は範囲内。'}</p>` : ''}`) : ''}
  ${m.slo ? card('サービス目標の余裕', html`${bar('許せる失敗', m.slo.allowed, Math.max(m.slo.allowed, 1), 'mute', `${n(m.slo.allowed)}件`)}${bar('使った失敗', Math.max(0, m.slo.allowed - m.slo.left), Math.max(m.slo.allowed, 1), m.slo.left < 0 ? 'bad' : 's1', `${m.slo.used}%`)}<p>${m.slo.left < 0 ? `許せる件数を ${n(-m.slo.left)}件超えた。` : `残り ${n(m.slo.left)}件。`}消費の速さは長い窓 ${n(m.slo.longRate)}倍、短い窓 ${n(m.slo.shortRate)}倍。</p><p>${chip(m.slo.alert ? '通知する速さ' : '通知の条件に当たらない', m.slo.alert ? 'bad' : 'ok')}</p>`) : ''}</div>
  ${own(m)}${editors('progress', 'cost', 'metrics.queue', 'ops', 'slo', 'expansion')}`;
};
