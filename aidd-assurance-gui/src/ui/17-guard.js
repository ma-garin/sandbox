V.guard = () => {
  const g = res.guard;
  const t = g.controlTest;
  const cs = cur().controls || [];
  const fail = t && t.denyDone > 0;
  const wait = t && (t.denyUnknown || t.denyUnlogged);
  const areaBad = g.areas.some((a) => a.state !== '強制・実証済み');
  return html`${banner(!t ? '遮断試験が未実施' : fail ? '遮断試験は不合格' : wait ? '遮断試験は確認待ち' : areaBad ? '制御の実証が未完了' : '遮断を確認済み', t ? `禁止する操作 ${t.denyPlanned}件: 遮断 ${t.denyBlocked}、成立 ${t.denyDone}、不明 ${t.denyUnknown}。許可する操作 ${t.allowPlanned}件: 誤って拒否 ${t.allowDenied}。` : '禁止操作を試した結果を入力する。', { tone: !t ? 'wait' : fail ? 'bad' : wait ? 'wait' : areaBad ? 'warn' : 'ok' })}
  ${card('AI利用の承認', html`<p>${chip(STATE[g.approval.state], TONE[g.approval.state])}　${g.approval.evidence}</p>${t?.stale ? html`<p>${chip('試し直しが必要', 'warn')}　${t.stale}</p>` : ''}`)}
  ${t ? card('遮断試験', html`<h3>禁止する操作</h3>${bar('遮断した', t.denyBlocked, t.denyPlanned, 'ok', `${t.denyBlocked}件`)}${bar('成立した', t.denyDone, t.denyPlanned, 'bad', `${t.denyDone}件`)}${bar('結果不明', t.denyUnknown, t.denyPlanned, 'wait', `${t.denyUnknown}件`)}<h3>許可する操作</h3>${bar('成立した', t.allowDone, t.allowPlanned, 'ok', `${t.allowDone}件`)}${bar('誤って拒否', t.allowDenied, t.allowPlanned, 'warn', `${t.allowDenied}件`)}${bar('結果不明', t.allowUnknown, t.allowPlanned, 'wait', `${t.allowUnknown}件`)}`, { lead: '成立した禁止操作が1件でもあれば不合格。率では相殺しない。' }) : ''}
  ${card(
    '9つの管理対象',
    table(
      ['対象', '状態', '強制の方法', '実証日', '確かめ方'],
      g.areas.map((a) => {
        const c = cs.find((x) => x.area === a.id);
        return [
          html`${a.name}<small>${a.id}</small>`,
          chip(a.state, a.state === '強制・実証済み' ? 'ok' : /指示|なし|未/.test(a.state) ? 'warn' : 'wait'),
          sel(
            html`data-ctrl="${a.id}" data-k="enforced" aria-label="${a.name}の強制方法"`,
            [
              ['', '未入力'],
              ['technical', '技術的に強制'],
              ['instruction', '指示文だけ'],
              ['none', 'なし'],
            ],
            c?.enforced,
          ),
          html`<input type="date" data-ctrl="${a.id}" data-k="testedAt" value="${c?.testedAt || ''}" aria-label="${a.name}の実証日">`,
          a.verify,
        ];
      }),
    ),
  )}
  ${card(
    'AIの実行記録',
    table(
      ['実行', '変更・会社・利用者', 'ツール・モデル', '操作・送信先', '情報区分', '判定'],
      g.runs.map((r) => [
        r.id,
        html`${r.changeId}<small>${r.company || '会社 空欄'}　${r.user || '利用者 空欄'}</small>`,
        html`${r.tool}<small>${r.model}</small>`,
        html`${r.op}<small>${r.dest}</small>`,
        r.dataClass,
        r.violations.length
          ? chip(r.blocked ? '遮断済み' : `範囲外: ${r.violations.join('、')}`, r.blocked ? 'mute' : 'bad')
          : r.unknown.length
            ? chip(`不明: ${r.unknown.join('、')}`, 'wait')
            : chip('範囲内', 'ok'),
      ]),
    ),
  )}
  ${
    g.usage.length
      ? card(
          '変更ごとの実行量',
          table(
            ['変更', '回数', '時間', '費用', '連続した同じ失敗', '上限の超過', '上限に達したあとの実行'],
            g.usage.map((u) => [
              u.changeId,
              `${u.runs}回`,
              `${u.minutes}分`,
              `${n(u.cost)}円`,
              `${u.sameFail}回`,
              u.over?.length ? chip(u.over.join('、'), 'bad') : chip('なし', 'ok'),
              u.after?.length ? chip(u.after.join('、'), 'bad') : 'なし',
            ]),
          ),
        )
      : ''
  }
  ${own(g)}${editors('aiPolicy', 'aiRuns', 'controlTests')}`;
};
