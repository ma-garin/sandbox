// ---- 証跡 ----
const EV_TONE = { 一致: 'ok', 不一致: 'bad', 未照合: 'wait' };
const evState = (e) => chip(EVD.stateOf(e), EV_TONE[EVD.stateOf(e)]);
const evPick = (attrs, label, name) =>
  html`<label class="evpick text"><input type="file" ${attrs} aria-label="${name}"><span aria-hidden="true">${label}</span></label>`;
// 指摘・必須試験・関門の行に置く部品。付けた証跡の状態と、付けるための欄を出す
function evCell(kind, ref, title) {
  const l = EVD.evidenceFor(cur(), kind, ref);
  return html`<div class="evs">${l.map((e) => html`<span class="ev1">${evState(e)}<small>${e.name}</small>${evPick(html`data-evcheck="${e.id}"`, '照合', `${[e.id, e.name].filter(has).join(' ') || '証跡'} を照合するファイル`)}</span>`)}${evPick(html`data-evadd="${kind}" data-ref="${ref}" data-title="${title}"`, '証跡を付ける', `${title}（${ref}）に証跡を付ける`)}</div>`;
}
const evTests = () => {
  const l = res.audit.items || [];
  return l.length
    ? card(
        '必須試験の証跡',
        table(
          ['試験', '判定', '証跡'],
          l.map((i) => [
            html`${i.title || i.testId}<small>${i.testId}　${i.condition || ''}</small>`,
            chip(i.state),
            evCell('test', [i.testId, i.condition].filter(has).join('@'), i.title || i.testId),
          ]),
        ),
        { lead: 'ファイル自体は保存しない。名前・大きさ・SHA-256・登録者・日時を残し、指定し直したファイルと照合する。' },
      )
    : '';
};
const auditBase = V.audit;
V.audit = () => html`${auditBase()}${evTests()}`;
const gatesBase = V.gates;
V.gates = () =>
  html`${gatesBase()}${card(
    '関門の証跡',
    html`<ul class="evlist">${res.gates.gates.flatMap((g) => g.conditions.map((c) => html`<li><div><b>${c.label}</b><small>${c.id}　${g.name}</small></div>${chip(STATE[c.state], TONE[c.state] || 'mute')}${evCell('gate', c.id, c.label)}</li>`))}</ul>`,
    { lead: 'ファイル自体は保存しない。指定し直したファイルと、登録したときの SHA-256 を照合する。' },
  )}`;
const evAlive = (e) =>
  e.kind === 'finding'
    ? res.findings.some((f) => f.key === e.ref)
    : e.kind === 'test'
      ? (res.audit.items || []).some((i) => [i.testId, i.condition].filter(has).join('@') === e.ref)
      : res.gates.gates.some((g) => g.conditions.some((c) => c.id === e.ref));
V.evidence = () => {
  const l = EVD.evidenceOf(cur());
  const c = (s) => l.filter((e) => EVD.stateOf(e) === s).length;
  return html`<div class="stats">${stat('証跡', l.length)}${stat('一致', c('一致'))}${stat('不一致', c('不一致'), '', c('不一致') ? 'bad' : '')}${stat('未照合', c('未照合'))}</div>
  ${card(
    '登録した証跡',
    table(
      ['証跡', '対象', '登録', '照合', '操作'],
      l.map((e) => [
        html`<b>${e.name}</b><small>${e.id}　${n(e.size)}バイト</small><code class="sha">${e.sha256}</code>`,
        html`${EVD.KINDS[e.kind] || e.kind}　${e.title}<small>${e.ref}${evAlive(e) ? '' : '（いまの判定にない対象）'}</small>`,
        html`${e.at}<small>${e.by}</small>`,
        html`${evState(e)}${e.check ? html`<small>${e.check.at}　${e.check.by}　${e.check.name}（${n(e.check.size)}バイト）</small>${EVD.stateOf(e) === '不一致' ? html`<code class="sha">${e.check.sha256}</code>` : ''}` : ''}`,
        html`${evPick(html`data-evcheck="${e.id}"`, '照合', `${[e.id, e.name].filter(has).join(' ') || '証跡'} を照合するファイル`)}${btn('evDel', '外す', { arg: e.id, cls: 'text' })}`,
      ]),
      { empty: '証跡はまだない。指摘一覧・AIテスト監査・AI品質ゲートの各行から付ける' },
    ),
    { lead: 'ファイル自体は保存しない。同じファイルを指定し直すと「一致」、中身が違うと「不一致」になる。' },
  )}`;
};
NAV.find(([g]) => g === '作業')[1].push(['evidence', '証跡']);
// ファイルを読む間に案件を切り替えても、付けようとした案件に記録する
const onProject = (id, fn, message) => {
  if (!state.projects.some((p) => p.project.id === id)) {
    say('案件がなくなったため、証跡を記録しなかった。', 'bad');
    return;
  }
  commit({ ...state, projects: state.projects.map((p) => (p.project.id === id ? fn(p) : p)) });
  const [text, t] = message(state.projects.find((p) => p.project.id === id));
  say(text, t);
};
const takeEvidence = async (t) => {
  const file = t.files[0];
  if (!file || stale()) return;
  const id = state.current;
  const at = era;
  const { evadd, evcheck, ref, title } = t.dataset;
  if (file.size > 20e6) say(`「${file.name}」を読んでいる。`);
  let f;
  try {
    f = await EVD.fingerprint(file);
  } catch {
    say(`「${file.name}」を読めない。ファイルが開かれていないか、移動していないかを確かめる。`, 'bad');
    return;
  }
  if (at !== era) return;
  if (evadd) {
    if (!f.size) {
      say(`「${f.name}」は空のファイルのため、証跡にしなかった。`, 'bad');
      return;
    }
    onProject(
      id,
      (p) => EVD.addEvidence(p, { kind: evadd, ref, title }, f, { at: stampNow(), by: editorOf() }),
      () => [`「${f.name}」を証跡として記録した。ファイル自体は保存していないので、原本を保管する。`, 'ok'],
    );
    return;
  }
  onProject(
    id,
    (p) => EVD.checkEvidence(p, evcheck, f, { at: stampNow(), by: editorOf() }),
    (p) => {
      const e = EVD.evidenceOf(p).find((x) => x.id === evcheck);
      if (!e) return ['照合する証跡がなくなっている。', 'bad'];
      return EVD.stateOf(e) === '一致'
        ? [`一致。「${f.name}」は登録したときと同じ内容。`, 'ok']
        : [`不一致。「${f.name}」は、登録した「${e.name}」と内容が違う。`, 'bad'];
    },
  );
};
root.addEventListener('change', (e) => {
  if (e.target.dataset?.evadd || e.target.dataset?.evcheck) takeEvidence(e.target);
});
Object.assign(ACT, {
  evDel: async (id) => {
    const at = state.current;
    const e = EVD.evidenceOf(cur()).find((x) => x.id === id);
    if (e && (await confirmBox('証跡を外す', `「${e.name}」の記録を外す。外したことは変更履歴に残る。`, '外す')))
      onProject(
        at,
        (p) => EVD.removeEvidence(p, id),
        () => ['証跡を外した。', 'ok'],
      );
  },
});
