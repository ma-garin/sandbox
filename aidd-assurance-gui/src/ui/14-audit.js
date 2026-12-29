V.audit = () => {
  const a = res.audit;
  const s = a.summary;
  if (!a.available)
    return html`${banner('入力待ち', '必須試験の一覧と試験結果を入力する。', { tone: 'wait' })}${empty('ExcelやCSV、JUnit XMLから取り込める。', [['import', '取込みへ']])}${editors('requiredTests', 'testResults')}`;
  const m = a.mutation;
  const ind = a.independence;
  return html`${banner(a.verdict, a.reasons.length ? a.reasons.join('。') : '必須試験はすべて、対象版と条件が一致する合格記録がある。')}
  ${card('報告と照合結果の差', html`<div class="gap">${bar('報告された合格率', s.reportedRate ?? 0, 100, 'mute', `${s.reportedPass}/${s.submitted}件 ${s.reportedRate ?? '–'}%`)}${bar('必須試験の充足率', s.sufficiency ?? 0, 100, s.sufficiency === 100 ? 'ok' : 'bad', `${s.valid}/${s.needed}件 ${s.sufficiency ?? '–'}%`)}</div><div class="cells" role="list" aria-label="必須試験の状態">${a.items.map((i) => html`<div role="listitem" class="cell ${tone(i.state)}" title="${i.reason}"><b>${i.testId}</b><i aria-hidden="true">${MARK[tone(i.state)]}</i><span>${i.title || ''}</span><small>${i.state}</small></div>`)}</div>`, { lead: `対象版 ${a.version || '未入力'}。版と条件が一致し、合格と確認できた記録だけを数える。` })}
  <div class="two">${card(
    '提出された結果の内訳',
    html`${table(
      ['分類', '件数', '対象'],
      Object.entries(s.breakdown)
        .filter(([, v]) => v)
        .map(([k, v]) => [
          chip(k),
          v,
          a.rows
            .filter((r) => r.class === k)
            .slice(0, 6)
            .map((r) => r.testId)
            .join('、') + (v > 6 ? ' ほか' : ''),
        ]),
    )}`,
  )}
  ${card('試験そのものの信頼性', html`${ind?.reviewed ? html`<h3>期待値の根拠</h3>${bar('仕様・業務例・計算', ind.independent, ind.reviewed, 'ok', `${ind.independent}件`)}${bar('実装の出力', ind.implDependent, ind.reviewed, 'bad', `${ind.implDependent}件`)}${bar('根拠なし', ind.unknown, ind.reviewed, 'wait', `${ind.unknown}件`)}` : ''}${m && m.low === null ? html`<h3>欠陥注入の検出率</h3><p>計画件数が未入力のため計算できない。検出 ${m.detected}、未検出 ${m.survived}、未判定 ${m.undetermined}。</p>` : m ? html`<h3>欠陥注入の検出率</h3><div class="range" title="検出率 ${m.low}〜${m.high}%"><i class="lo" style="width:${m.low}%"></i><i class="un" style="left:${m.low}%;width:${m.high - m.low}%"></i>${has(m.threshold) ? html`<u style="left:${m.threshold}%"></u>` : ''}</div><p>${m.low}${m.high !== m.low ? `〜${m.high}` : ''}%（有効 ${m.valid}件、検出 ${m.detected}、未検出 ${m.survived}、未判定 ${m.undetermined}）。調査条件 ${m.threshold ?? '未設定'}%。</p>` : html`<p class="empty">欠陥注入の結果は未入力</p>`}${a.repeat ? html`<h3>反復試験</h3><p>判定の一致 ${a.repeat.agreement}%、毎回合格 ${a.repeat.allPassRate}%、1回以上合格 ${a.repeat.anyPassRate}%</p>` : ''}`)}</div>
  ${baseCard(a.baseline)}
  ${
    a.exemptions.length
      ? card(
          '対象外の承認',
          table(
            ['試験', '理由', '承認者', '対象版・失効日', '扱い'],
            a.exemptions.map((x) => [
              x.key,
              x.reason || '未記入',
              x.approvedBy || '空欄',
              html`${x.version || '版の記録なし'}<small>${x.due || '失効日なし'}</small>`,
              html`${chip(x.accepted ? '認める' : '認めない', x.accepted ? 'ok' : 'bad')}${x.why.length ? html`<small>${x.why.join('、')}</small>` : ''}`,
            ]),
          ),
        )
      : ''
  }
  ${
    a.samples.length
      ? card(
          '標本試験から言える範囲',
          table(
            ['確認内容', '結果', '言える失敗率の上限', '許容', '判定'],
            a.samples.map((x) => [
              html`${x.title}<small>${x.id}</small>`,
              `${n(x.trials)}回中 失敗${n(x.failures)}`,
              x.upper === null ? '計算できない' : `${x.upper}%`,
              has(x.allowRate) ? html`${x.allowRate}%<small>${x.needed ? `失敗0件でも ${n(x.needed)}回が必要` : ''}</small>` : '未設定',
              x.ok === null ? chip('不明', 'wait') : chip(x.ok ? '範囲内と言える' : 'まだ言えない', x.ok ? 'ok' : 'warn'),
            ]),
          ),
          { lead: '95%の確からしさで言える上限。失敗0件でも、回数が少なければ低いとは言えない。' },
        )
      : ''
  }
  ${own(a)}${editors('requiredTests', 'testResults', 'exemptions', 'samples', 'mutation', 'repeats', 'defects')}`;
};
