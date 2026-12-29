const STATE = { ok: '成立', ng: '不成立', unknown: '未確認', na: '対象外' };
const baseCard = (b) => {
  const cur1 = cur().requiredBaseline;
  const count = (cur().requiredTests || []).length;
  return card(
    '必須一覧の確定',
    html`<p>${chip(STATE[b.state], TONE[b.state])}　${b.evidence}</p>${
      b.diff.length
        ? table(
            ['試験', '確定後の変更'],
            b.diff.map((d) => [d.key, d.what]),
          )
        : ''
    }
  ${count ? html`<form data-form="baseline" class="ask"><input id="bl-by" name="by" autocomplete="off" placeholder="承認者（QA責任者）" aria-label="一覧の承認者"><button class="${b.state === 'ok' ? 'tonal' : 'filled'}">${cur1 ? `いまの${count}件で確定し直す` : `いまの${count}件で確定する`}</button></form>` : ''}
  ${
    (cur1?.log || []).length
      ? table(
          ['確定版', '日付', '承認者', '件数', '前の確定からの変更'],
          [...cur1.log].reverse().map((x) => [x.version, x.at, x.approvedBy, `${x.count}件`, x.changes.join('、') || 'なし']),
        )
      : ''
  }`,
    { lead: '確定したあとに試験を外したり条件を変えたりすると、差分を示して出荷を保留する。' },
  );
};
// 入力がないために確かめられない条件と、入力する画面
const WHERE = {
  limits: 'guard',
  controls: 'guard',
  aiApproval: 'guard',
  reqApproved: 'spec',
  reqClean: 'spec',
  pairs: 'spec',
  basis: 'audit',
  baseline: 'audit',
  tests: 'audit',
  source: 'audit',
  residual: 'release',
  hash: 'release',
  rollback: 'release',
  trace: 'spec',
  leftover: 'pmo',
};
const KEY_OF = Object.fromEntries(CAT.gates.flatMap((g) => g.conditions.map(([id, , k]) => [id, k])));
const lacking = () => {
  const seen = new Set();
  const l = res.gates.gates
    .slice(0, 4)
    .flatMap((g) => g.conditions)
    .filter((c) => c.state === 'unknown' && KEY_OF[c.id] !== 'g2')
    .map((c) => [c.label, c.evidence || '記録なし', WHERE[KEY_OF[c.id]] || 'gates']);
  const more = res.release.checklist
    .filter((c) => c.state === 'unknown' && ['RL-7', 'RL-8', 'RL-11'].includes(c.id))
    .map((c) => [c.label, c.evidence || '記録なし', c.id === 'RL-11' ? 'skill' : 'guard']);
  const rows = [...l, ...more].filter(([, e]) => (seen.has(e) && e !== '記録なし' && e !== '申告なし' ? false : seen.add(e)));
  return rows.length
    ? card(
        `足りない記録（${rows.length}件）`,
        table(
          ['条件', '分かっていること', ''],
          rows.map(([a, b, v]) => [a, b, v === ui.view ? 'この画面で入力' : btn('go', `${titleOf(v)}へ`, { arg: v, cls: 'text' })]),
        ),
        { lead: '記録がないため、成立とも不成立とも言えない条件。' },
      )
    : '';
};
V.gates = () => {
  // 申告した状態と判定が違うとき（前の版の確認、理由のない非該当）は、判定の側を示す
  const declaredAt = (c) => {
    const m = cur().gates?.[c.id];
    return !has(m?.state) || m.state === 'unknown'
      ? ''
      : c.state !== m.state
        ? html`<small>${chip(STATE[c.state], TONE[c.state])} ${c.evidence}</small>${has(m.note) && has(m.version) && m.version !== cur().project.candidateVersion && has(cur().project.candidateVersion) ? btn('regate', `${cur().project.candidateVersion} でも確かめた`, { arg: c.id }) : ''}`
        : has(m.version)
          ? html`<small>${m.version} で確認</small>`
          : '';
  };
  const g = res.gates.gates;
  const ev = (c) => cur().gates?.[c.id]?.note || '';
  return html`${verdict()}<div class="steps">${g.map((x) => html`<a href="#g-${x.id}" class="${tone(x.result)}" data-act="jump" data-arg="g-${x.id}"><b>${x.id}</b><span>${x.name}</span>${chip(x.result)}</a>`)}</div>
  ${lacking()}
  ${g.map(
    (x) =>
      html`<section class="card" id="g-${x.id}"><header><h2>${x.id}　${x.name}</h2>${chip(x.result)}</header><p class="lead">決裁者: ${x.decider}</p>${table(
        ['条件', '状態', '根拠'],
        x.conditions.map((c) => [
          html`${c.label}<small>${c.id}　${c.source === '自動' ? '入力データから判定' : '担当者が申告'}</small>`,
          c.source === '自動'
            ? chip(STATE[c.state], TONE[c.state] || 'mute')
            : sel(
                html`data-gate="${c.id}" data-k="state" aria-label="${c.id} ${c.label}"`,
                [
                  ['', '未確認'],
                  ['ok', '成立'],
                  ['ng', '不成立'],
                  ['unknown', '不明'],
                  ['na', '対象外'],
                ],
                cur().gates?.[c.id]?.state,
              ),
          c.source === '自動'
            ? c.evidence
            : html`<input data-gate="${c.id}" data-k="note" value="${ev(c)}" placeholder="記録の所在・確認者" aria-label="${c.id}の根拠">${declaredAt(c)}`,
        ]),
      )}</section>`,
  )}
  ${editors('changes', 'defects', 'release', 'release.residualRisks')}`;
};
