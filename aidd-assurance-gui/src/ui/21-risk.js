const planCard = (pl) => {
  if (pl.problem) return card('作業工程の見通し', html`<p>${chip('計算できない', 'wait')}　${pl.problem}</p>`);
  const day = has(cur().schedule?.dueDay) ? cur().schedule.dueDay : null;
  const end = Math.max(pl.finish, day || 0);
  const at = (d) => `${(d / end) * 100}%`;
  return card(
    '作業工程の見通し',
    html`<div class="plan">${pl.rows.map((w) => html`<div title="${w.title}: ${w.start}〜${w.end}稼働日目"><span>${w.title}</span><b><i class="${w.critical ? 'bad' : 's1'}" style="left:${at(w.start - 1)};width:${at(w.end - w.start + 1)}"></i>${day ? html`<u style="left:${at(day)}"></u>` : ''}</b><em>${w.start === w.end ? w.start : `${w.start}〜${w.end}`}</em></div>`)}</div><ul class="legend"><li><i class="bad"></i>遅れると完了が延びる作業</li><li><i class="s1"></i>余裕がある作業</li>${day ? html`<li>縦線は納期（${day}稼働日目）</li>` : ''}</ul>${pl.missed.map((x) => html`<p>${chip('試験枠を逃す', 'bad')}　${x.id} の準備は ${x.ready}稼働日目。${x.first.id}（締切 ${x.first.readyBy}）に間に合わず、${x.used ? `${x.used.id}（開始 ${x.used.start}）になる` : '使える枠がない'}。</p>`)}`,
    {
      lead: html`完了は <b>${pl.finish}稼働日目</b>。${day === null ? '納期の稼働日が未入力。' : pl.finish > day ? `納期（${day}稼働日目）を ${pl.finish - day}稼働日超える。` : `納期（${day}稼働日目）の内。`}${pl.slip > 0 ? `試験枠を逃した分で ${pl.slip}稼働日遅れる。` : ''}`,
    },
  );
};
V.risk = () => {
  const r = res.risks;
  const lv = r.levels;
  const worst = ['高', '中', '不明', '低'].find((x) => Object.values(lv).includes(x));
  return html`${banner(
    !r.available
      ? '入力待ち'
      : worst === '高'
        ? '破綻の兆候あり'
        : worst === '中'
          ? '注意が必要'
          : worst === '不明'
            ? '判断材料が不足'
            : '兆候なし',
    Object.entries(lv)
      .map(([k, v]) => `${k} ${v}`)
      .join('　'),
    { tone: !r.available ? 'wait' : tone(worst) },
  )}
  ${
    r.signals.length
      ? card(
          '実装の増加に、検証が追いついているか',
          html`${r.period.before || r.period.after ? html`<p class="meta">前は${r.period.before || '期間の記載なし'}、後は${r.period.after || '期間の記載なし'}の記録。</p>` : ''}<div class="signals">${r.signals.map(
            (s) => {
              const mx = Math.max(s.before, s.after, 1);
              return html`<div><h3>${s.label}　${s.level ? chip(s.level) : ''}</h3>${bar('前', s.before, mx, 'mute', n(s.before))}${bar('後', s.after, mx, s.level ? tone(s.level) : 's1', n(s.after))}<p>${s.note}</p></div>`;
            },
          )}</div>`,
        )
      : ''
  }
  <div class="two three">${r.capacity ? card('審査能力', html`${bar('処理できる件数', r.capacity.capacity, Math.max(r.capacity.capacity, r.capacity.inflow || 0), 'ok', `週${r.capacity.capacity}件`)}${bar('投入', r.capacity.inflow || 0, Math.max(r.capacity.capacity, r.capacity.inflow || 0), r.capacity.inflow > r.capacity.capacity ? 'bad' : 'mute', `週${r.capacity.inflow ?? '不明'}件`)}${r.capacity.limit === null ? html`<p>滞留の件数が未入力のため、新規投入の上限は不明。</p>` : html`<p>滞留 ${r.capacity.backlog}件を ${r.capacity.weeks}週で解消するには、新規投入を <b>週${r.capacity.limit}件</b>までにする。</p>`}`) : ''}
  ${r.schedule ? card('納期', html`${bar('計画', r.schedule.planned, r.schedule.planned, 'mute', `${r.schedule.planned}件`)}${bar('実装済み', r.schedule.implemented || 0, r.schedule.planned, 's1', `${n(r.schedule.implemented)}件`)}${bar('受入済み', r.schedule.accepted, r.schedule.planned, 'ok', `${r.schedule.accepted}件`)}<p>完了見込み <b>${r.schedule.forecastEnd || '計算できない'}</b>、納期 ${r.schedule.due || '未設定'}${r.schedule.delayDays > 0 ? `（${r.schedule.delayDays}日超過）` : ''}</p>`) : ''}
  ${r.budget ? card('費用', html`${bar('予算', r.budget.limit, Math.max(r.budget.eac, r.budget.limit), 'mute', `${n(r.budget.limit)}${r.budget.unit}`)}${r.budget.eac === null ? html`<p>完了見込みは <b>不明</b>。未入力: ${r.budget.missing.join('、')}</p>` : bar('完了見込み', r.budget.eac, Math.max(r.budget.eac, r.budget.limit), r.budget.over > 0 ? 'bad' : 'ok', `${n(r.budget.eac)}${r.budget.unit}`)}<p>発生済み ${n(r.budget.actual)}、契約確定 ${n(r.budget.committed)}、残作業 ${n(r.budget.remaining)}。${r.budget.eac === null ? '' : r.budget.over > 0 ? `${n(r.budget.over)}${r.budget.unit}の超過。` : r.budget.reserveUsed > 0 ? `予算内。ただし予備 ${n(r.budget.reserve)}${r.budget.unit}のうち ${n(r.budget.reserveUsed)}${r.budget.unit}を使う。` : '予算内。'}</p>`) : ''}</div>
  ${r.plan ? planCard(r.plan) : ''}
  <div class="two">${
    r.types.length
      ? card(
          '区分別の審査能力',
          html`${table(
            ['区分', '必要', '確保', '不足'],
            r.types.map((x) => [
              x.name,
              has(x.need) ? `${n(x.need)}時間` : '不明',
              has(x.hours) ? `${n(x.hours)}時間` : '不明',
              x.miss.length
                ? chip(`未入力: ${x.miss.join('、')}`, 'wait')
                : x.short > 0
                  ? chip(`${n(x.short)}時間`, 'bad')
                  : chip('なし', 'ok'),
            ]),
          )}${r.retest ? html`<p>再試験は ${n(r.retest.need)}件に対し ${n(r.retest.possible)}件まで回せる。${r.retest.short > 0 ? chip(`${n(r.retest.short)}件あふれる`, 'bad') : ''}</p>` : ''}`,
          { lead: '別の区分の余りは、不足の穴埋めに数えない。' },
        )
      : ''
  }
  ${
    r.schedule?.types?.length
      ? card(
          '区分別の受入の見込み',
          table(
            ['区分', '残り', '必要な速さ', '実績の平均', '必要な速さに届いた週'],
            r.schedule.types.map((x) => [
              x.name,
              `${n(x.remaining)}件`,
              has(x.needPerWeek) ? `週${n(x.needPerWeek)}件` : '不明',
              has(x.average) ? `週${n(x.average)}件` : '不明',
              html`${x.hit}/${x.observed}週${has(x.weeks) ? html`<small>実績のままなら ${n(x.weeks)}週</small>` : ''}`,
            ]),
          ),
        )
      : ''
  }
  ${
    r.hotspots.length
      ? card(
          '不具合が集まっている要求',
          r.hotspots.map((x) =>
            bar(x.id, x.count, Math.max(...r.hotspots.map((y) => y.count)), x.major ? 'bad' : 'mute', `${x.count}件（${x.rate}%）`),
          ),
          { lead: '赤は重大な不具合を含む要求。' },
        )
      : ''
  }</div>
  ${
    r.bySetting.length
      ? card(
          '生成の設定ごとの手戻り',
          table(
            ['ツール・モデル', '実行', '不合格・エラー', '変更', '結び付いた不具合', '変更1件当たり'],
            r.bySetting.map((x) => [
              html`${x.tool}<small>${x.model}</small>`,
              `${x.runs}回`,
              `${x.failed}回`,
              `${x.changes}件`,
              `${x.defects}件`,
              x.rate === null
                ? '計算できない'
                : html`${x.rate}件${x.few ? html`<small>変更が${res.thresholds.values.fewChanges}件未満。設定の優劣は判断できない</small>` : ''}`,
            ]),
          ),
          { lead: '不具合は、AIの実行記録と同じ変更に結び付いたものを数える。原因が設定にあるとは限らない。' },
        )
      : ''
  }
  ${card(
    'リスク台帳',
    table(
      ['リスク', '発生確率', '対策が見合う確率', '判断', '状態', '担当・期限'],
      r.register.map((x) => [
        html`${x.title}<small>${x.id}　兆候: ${x.trigger || '未記入'}</small>${x.measure ? html`<small>対策: ${x.measure}${x.caseId ? `（事例 ${x.caseId}）` : ''}</small>` : ''}`,
        has(x.probability) ? `${x.probability}%` : '不明',
        has(x.breakEven) ? `${x.breakEven}%以上` : '計算できない',
        x.advice,
        html`${x.state || '未入力'}${x.verifiedBy ? html`<small>確認 ${x.verifiedBy}</small>` : ''}`,
        html`${x.owner || '未定'}<small>${x.deadline || '期限なし'}${has(x.daysLeft) ? `（残り${x.daysLeft}日）` : ''}</small>`,
      ]),
    ),
  )}
  ${own(r)}${editors('trend', 'capacity', 'capacityTypes', 'retest', 'schedule', 'scheduleTypes', 'wbs', 'testSlots', 'budget', 'risks')}`;
};
