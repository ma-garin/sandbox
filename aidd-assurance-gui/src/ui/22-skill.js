// 観点別の力量診断。段階は案として示し、登録は人が押したときだけ行う
const ASPECT_OPTS = [
  ['', '未評価'],
  ['未達', '未達（支援付きにも達しない）'],
  ['支援付き', '支援付きでできる'],
  ['単独', '単独でできる'],
  ['審査', '他者を審査し、例外を裁定できる'],
];
const assessCard = () => {
  const ps = (cur().people || []).filter((x) => has(x.id));
  const lead =
    '第1段階は支援付きで実行できる、第2段階は単独で実行できる、第3段階は他者を審査し例外を裁定できる。5つの観点のうち、最も低い観点に合わせる。';
  if (!ps.length) return card('観点別の力量診断', html`<p class="empty">要員を登録すると診断できる。</p>`, { lead });
  const at = (cur().people || []).findIndex((x) => x.id === (ui.assess?.person || ps[0].id));
  if (at < 0)
    return card(
      '観点別の力量診断',
      html`<p class="empty">選んでいた要員 ${ui.assess.person} は一覧にない。診断する要員を選び直す。</p><div class="form"><label><span>要員</span>${sel(html`data-ui="assess.person" id="as-person"`, [['', '選ぶ'], ...ps.map((x) => [x.id, x.id])], '')}</label></div>`,
      { lead },
    );
  const who = cur().people[at];
  const role = ui.assess?.role || (who.assigned || [])[0] || Object.keys(who.levels || {})[0] || 'R11';
  const a = who.assess?.[role] || {};
  const path = `people.${at}.assess.${role}`;
  const d = E.diagnoseLevel(a);
  const now1 = who.levels?.[role];
  const result =
    d.level === null
      ? html`${chip('段階は決められない', 'wait')}　未評価: ${d.blank.join('、')}`
      : d.level === 0
        ? html`${chip('支援付きにも達しない', 'bad')}　未達: ${d.failed.join('、')}`
        : html`${chip(`第${d.level}段階（案）`, 'ok')}　この段階にとどめている観点: ${d.lowest.join('、')}`;
  return card(
    '観点別の力量診断',
    html`<div class="form"><label><span>要員</span>${sel(
      html`data-ui="assess.person" id="as-person"`,
      ps.map((x) => [x.id, x.id]),
      who.id,
    )}</label><label><span>役割</span>${sel(html`data-ui="assess.role" id="as-role"`, roleOpts, role)}</label>${E.ASPECTS.map(([k, l]) => html`<label><span>${l}</span>${field(`${path}.${k}`, l, 's', ASPECT_OPTS)}</label>`)}<label><span>評価者</span>${field(`${path}.evaluator`, '観点別の評価者')}</label><label><span>評価日</span>${field(`${path}.assessedAt`, '観点別の評価日', 'd')}</label></div><p id="as-result">${result}</p><p class="meta">いま登録している段階: ${has(now1) ? `第${now1}段階` : 'なし'}${d.level !== null && String(now1) === String(d.level) ? '（案と同じ）' : ''}</p>${d.level !== null && !(has(a.evaluator) && has(a.assessedAt)) ? html`<p id="as-proof">${chip('評価者と評価日が必要', 'wait')}　空欄のうちは、実演の記録として数えない。</p>` : ''}<div class="row">${btn('assessSave', 'この段階で登録する', { arg: `${who.id}|${role}`, off: d.level === null || String(now1) === String(d.level), cls: 'filled' })}</div>`,
    { lead },
  );
};
V.skill = () => {
  const s = res.skills;
  const need = cur().roleNeeds || [];
  return html`${
    s.available
      ? banner(
          s.fulfilled === s.roles.length ? '必要な役割は充足' : '不足している役割あり',
          `必要な ${s.roles.length}役割のうち充足 ${s.fulfilled}。不足: ${
            s.roles
              .filter((r) => r.state !== '充足')
              .map((r) => r.name)
              .join('、') || 'なし'
          }`,
          { tone: s.fulfilled === s.roles.length ? 'ok' : 'bad' },
        )
      : banner('入力待ち', '必要な役割と要員を入力する。', { tone: 'wait' })
  }
  ${s.available ? html`<p class="count">出荷判定での体制の扱い: ${chip(STATE[s.staffing.state], TONE[s.staffing.state])}　${s.staffing.evidence}</p>` : ''}${
    s.available
      ? card(
          '役割の充足',
          table(
            ['役割', '状態', '有資格者', '確保時間', '候補'],
            s.roles.map((r) => [
              html`${r.name}<small>${r.role}　必要 第${r.requiredLevel}段階</small>`,
              chip(r.state),
              r.qualified.join('、') || 'なし',
              bar(
                '',
                r.hours,
                Math.max(r.hours, r.needHours || 0),
                r.needHours === null ? 'wait' : r.hours >= r.needHours ? 'ok' : 'bad',
                `${r.hours}/${r.needHours ?? '不明'}${r.needHours === null ? '' : '時間'}`,
              ),
              r.candidates.map((c) => `${c.id} 第${c.level}段階${c.trainee ? '（育成中）' : ''}`).join('、') || 'なし',
            ]),
          ),
        )
      : ''
  }
  ${s.training.length ? card('90日の育成案', html`<div class="decisions">${s.training.map((t) => html`<article><h3>${t.person}　${t.name}</h3><p class="meta">第${t.from}段階から第${t.to}段階</p><ol>${t.steps.map((x) => html`<li>${x}</li>`)}</ol></article>`)}</div>`) : ''}
  ${assessCard()}
  ${card(
    '15の役割と実演課題',
    table(
      ['役割', '実演で確かめること', '必要', ''],
      CAT.roles.map((r) => [
        html`${r.name}<small>${r.id}</small>`,
        r.demo,
        need.some((x) => x.role === r.id) ? chip('対象', 'ok') : '',
        need.some((x) => x.role === r.id) ? '' : btn('needRole', '必要な役割に加える', { arg: r.id, cls: 'text' }),
      ]),
    ),
    { lead: '段階は経験年数ではなく、実演で判定する。' },
  )}
  ${own(s)}${editors('people', 'roleNeeds')}`;
};
