import * as STDMOD from './mod/standards.js';
const STD = M.standardsData;
NAV.find(([g]) => g === '判定')[1].push(['standards', 'AI指針との対応表']);
const STD_TONE = { 充足: 'ok', 未確認: 'wait', 対象外: 'mute' };
V.standards = () => {
  const out = STDMOD.assessStandards(cur(), res, STD);
  const form1 = (i) =>
    html`<form data-form="standard" class="ask"><input type="hidden" name="id" value="${i.id}"><input name="note" id="st-n-${i.id}" value="${i.note.note ?? ''}" placeholder="確認した内容と記録の場所" aria-label="${i.title} の確認記録"><input name="by" id="st-b-${i.id}" value="${i.note.by ?? ''}" placeholder="確認者" aria-label="${i.title} の確認者"><input name="naReason" id="st-x-${i.id}" value="${i.note.naReason ?? ''}" placeholder="対象外にする理由" aria-label="${i.title} の対象外の理由"><button class="tonal">保存</button></form>`;
  return html`${card('この対応表について', html`<p>${STD.disclaimer}</p><p>${STD.asOf}</p>`)}${out.map((f) =>
    card(
      f.name,
      html`<p><small>${f.source.version}　公表 ${f.source.published}　確かめた日 ${f.source.checked}　参照先: ${f.source.urls.map((u) => html`<a href="${u}">${new URL(u).hostname}</a> `)}</small></p>${table(
        ['項目', '判定', '判定に使う記録', '確認記録・対象外'],
        f.items.map((i) => [
          html`<b>${i.title}</b><small>${i.summary}</small>${i.applies ? html`<small>適用: ${i.applies}</small>` : ''}<small>${i.unverified}</small>`,
          chip(i.state, STD_TONE[i.state]),
          i.state === '対象外'
            ? `理由: ${i.note.naReason}`
            : html`${i.basis.map((b) => html`<small>${b.name}: ${b.ok ? '記録あり' : b.lacks?.length ? `不足: ${b.lacks.join('、')}` : '記録なし・不成立'}</small>`)}`,
          form1(i),
        ]),
      )}`,
      { lead: STDMOD.STATES.map((s) => `${s} ${f.items.filter((i) => i.state === s).length}件`).join('　') },
    ),
  )}`;
};
FORM.standard = (d) => {
  const rec = Object.fromEntries(['note', 'by', 'naReason'].map((k) => [k, String(d.get(k) || '').trim()]));
  const p = cur();
  const bad = [
    ['確認記録', rec.note],
    ['確認者', rec.by],
    ['対象外の理由', rec.naReason],
  ].filter(([, v]) => E.notName(v));
  if (bad.length || (rec.by && E.isAiName(p, rec.by))) {
    say(
      bad.length
        ? `${bad.map(([k, v]) => `${k}「${v}」`).join('、')}は、記入がないのと同じ。中身を書く。`
        : `確認者「${rec.by}」はAIの名前。人の名前を書く。`,
      'bad',
    );
    return;
  }
  if (rec.note || rec.by) rec.version = p.project?.candidateVersion || '';
  setProject({ ...p, standardsRecords: { ...p.standardsRecords, [d.get('id')]: rec } }, '対応表の記録を保存した。');
};
