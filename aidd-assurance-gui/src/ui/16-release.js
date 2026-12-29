V.release = () => {
  const r = res.release;
  const p = cur();
  const d = r.decision;
  const log = p.release?.decisions || [];
  if (!r.available)
    return html`${verdict()}${empty('要求と試験結果を入力すると、出荷条件を照合する。', [
      ['import', '取込みへ'],
      ['data', '案件データへ'],
    ])}`;
  return html`${verdict()}${r.diverge ? banner('勧告と異なる決裁', `勧告は「${r.recommendation}」、決裁は「${d.result}」（${d.by}）。理由: ${d.reason || '未記入'}`, { tone: 'warn' }) : ''}${r.stale ? banner('現在の版は未決裁', `前の決裁は対象版 ${d.version} に対する「${d.result}」（${d.by || '決裁者の記載なし'}）。`, { tone: 'warn' }) : ''}
  ${card(
    '出荷条件',
    table(
      ['条件', '状態', '根拠', '担当'],
      r.checklist.map((c) => [
        html`${c.label}<small>${c.id}</small>`,
        chip(STATE[c.state], TONE[c.state]),
        c.evidence || '記録なし',
        c.owner,
      ]),
    ),
  )}
  ${lacking()}
  ${r.split ? card('分離して出荷する候補', html`<p>保留: ${r.split.hold.join('、')}　分離の候補: ${r.split.candidates.join('、')}</p><p class="lead">${r.split.note}</p>`) : ''}
  ${card(
    '人の決裁',
    html`<form data-form="decision" class="form"><label><span>決裁</span>${sel(
      html`name="result" id="dec-result"`,
      [
        ['', '選ぶ'],
        ['出荷可', '出荷可'],
        ['保留', '保留'],
        ['対象分離', '対象分離'],
      ],
      '',
    )}</label><label><span>決裁者（役割）</span><input name="by" id="dec-by" autocomplete="off"></label><label class="wide"><span>理由・再判定の条件</span><textarea name="reason" id="dec-reason" rows="2"></textarea></label><div class="wide row"><button class="filled">決裁を記録</button><small>記録しても、判定処理の勧告は変わらない。</small></div></form>${table(
      ['日時', '決裁', '決裁者', '対象版', '当時の勧告', '理由'],
      [...log].reverse().map((x) => [x.at, x.result, x.by, x.version || '未入力', x.recommendation, x.reason]),
      { empty: '決裁の記録なし' },
    )}`,
  )}
  ${editors('release', 'release.residualRisks')}`;
};
