import * as CV from './mod/coverage.js';
NAV.find(([g]) => g === '判定')[1].push(['coverage', '品質特性の網羅表']);
const tagForm = (t) => {
  const pick = (name, options, value) => {
    const chosen = CV.readTags(value, options).ids;
    return html`<select name="${name}" multiple size="3" aria-label="${t.testId} の${name === 'quality' ? '品質特性' : '技法'}">${options.map(([id, label]) => html`<option value="${label}" ${chosen.includes(id) ? new Raw('selected') : ''}>${label}</option>`)}</select>`;
  };
  return html`<form data-form="coverTag" class="ask"><input type="hidden" name="testId" value="${t.testId}"><input type="hidden" name="condition" value="${t.condition ?? ''}">${pick('quality', CV.CHARS, t.quality)}${pick('technique', CV.TECHS, t.technique)}<button class="tonal">${t.testId} を保存</button></form>`;
};
V.coverage = () => {
  const c = CV.coverage(cur());
  const mark = (x) =>
    x.state === 'covered'
      ? chip(x.tests.join('、'), 'ok')
      : x.state === 'waived'
        ? html`<span title="${x.reason}">${chip('不要', 'mute')}</span>`
        : chip('空白', 'warn');
  return html`${card(
    '要求×品質特性',
    table(
      ['要求', ...CV.CHARS.map((x) => x[1])],
      c.rows.map((r) => [r.reqId, ...r.cells.map(mark)]),
      { cls: 'stack cover', empty: '要求がない' },
    ),
    { lead: 'ISO/IEC 25010:2023 の9特性。必須試験に付けた特性で数える。' },
  )}
  ${card(
    `空白の一覧（${c.gaps.length}件）`,
    table(
      ['要求', '品質特性'],
      c.gaps.map((g) => [g.reqId, g.name]),
      { empty: '空白はない' },
    ),
  )}
  ${card(
    '技法ごとの件数',
    html`${table(
      ['技法', '試験の件数'],
      c.techniques.map((t) => [t.name, `${t.count}件`]),
    )}<p>技法が未入力の試験 ${c.untagged}件。${c.unreadable.length ? `読めない語: ${c.unreadable.join('、')}` : ''}</p>`,
  )}
  ${card(
    'この要求には不要、の申告',
    html`<form data-form="waiver" class="form"><label><span>要求</span><select name="reqId" id="wv-req">${c.rows.map((r) => html`<option value="${r.reqId}">${r.reqId}</option>`)}</select></label><label><span>品質特性</span><select name="char" id="wv-char">${CV.CHARS.map(([id, label]) => html`<option value="${id}">${label}</option>`)}</select></label><label class="wide"><span>理由</span><input name="reason" id="wv-reason"></label><div class="wide"><button class="filled">不要と申告する</button></div></form>${table(
      ['要求', '品質特性', '理由', ''],
      (cur().coverageWaivers || []).map((w, i) => [
        w?.reqId,
        CV.CHARS.find(([id]) => id === w?.char)?.[1] ?? w?.char,
        w?.reason,
        btn('waiverDel', '取り消す', { arg: i, cls: 'text' }),
      ]),
      { empty: '申告はない' },
    )}`,
  )}
  ${card('試験に特性と技法を付ける', html`${(cur().requiredTests || []).length ? (cur().requiredTests || []).map((t) => html`<div><p>${t.testId} ${t.title ?? ''}（${t.reqId ?? '要求なし'}）</p>${tagForm(t)}</div>`) : html`<p class="empty">必須試験がない</p>`}`, { lead: '複数を選べる。CSV・Excelの「品質特性」「試験技法」の列からも取り込める。' })}`;
};
Object.assign(FORM, {
  coverTag: (d) => {
    const p = cur();
    const hit = (t) => String(t.testId) === d.get('testId') && String(t.condition ?? '') === d.get('condition');
    // 選択肢にない語は、選択欄に出せないので、そのまま残す
    const next = (k, table, old) => [...d.getAll(k), ...CV.readTags(old, table).unknown].join('、');
    const patch = (t) => ({ quality: next('quality', CV.CHARS, t.quality), technique: next('technique', CV.TECHS, t.technique) });
    setProject({ ...p, requiredTests: p.requiredTests.map((t) => (hit(t) ? { ...t, ...patch(t) } : t)) }, '特性と技法を保存した。');
  },
  waiver: (d) => {
    const w = { reqId: String(d.get('reqId') || ''), char: String(d.get('char')), reason: String(d.get('reason') || '').trim() };
    if (!w.reqId || !w.reason) {
      say('要求と理由を入力する。', 'bad');
      return;
    }
    const p = cur();
    const others = (p.coverageWaivers || []).filter((x) => x && (x.reqId !== w.reqId || x.char !== w.char));
    setProject({ ...p, coverageWaivers: [...others, w] }, '不要の申告を保存した。');
  },
});
ACT.waiverDel = (i) =>
  setProject({ ...cur(), coverageWaivers: cur().coverageWaivers.filter((_, j) => j !== Number(i)) }, '申告を取り消した。');
