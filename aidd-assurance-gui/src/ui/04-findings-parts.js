// ---- 所見の一覧 ----
const PROG = ['未対応', '対応中', '解消', '却下'];
// 指摘候補の却下・解消には理由と判断者を求める。そろうまで未処理として数える
const closing = (f) => {
  if (!['解消', '却下'].includes(f.progress)) return '';
  if (['確定', '不明'].includes(f.status))
    return html`<small>${f.status === '確定' ? '確定した所見のため、' : ''}入力が直るまで判定に残る</small>`;
  const old = has(f.note) && has(f.by) && !f.settled;
  const box = (k, l, v) => html`<input data-find="${f.key}" data-k="${k}" aria-label="${f.title}の${l}" placeholder="${l}" value="${v}">`;
  return html`${box('note', '理由', f.note)}${box('by', '判断者', f.by)}<small>${f.settled ? '処理済み' : old ? '判断したあとに要求が変わった。確かめ直して、状況か理由を入れ直す' : '理由と判断者がそろうまで未処理に数える'}</small>`;
};
const findings = (list, o = {}) =>
  !list.length
    ? html`<p class="empty">${o.empty || '指摘なし'}</p>`
    : table(
        ['重大度', '所見と根拠', '是正', ...(o.track ? ['担当・期限・状況'] : [])],
        list.slice(0, o.max || 200).map((f) => [
          html`${sev(f.severity)}<small>${f.status}</small>`,
          html`<b>${f.title}</b><span class="ev">${f.evidence}</span><small>${f.feature}　${f.ruleId}　${sec(f.section)}</small>${f.question ? html`<span class="q">質問: ${f.question}</span>` : ''}${f.refs ? html`<small>根拠: ${f.refs.map((x) => (res.findings.some((y) => y.key === x) ? x : `${x}（照合できない）`)).join('、')}</small>` : ''}`,
          html`${f.action}<small>${f.owner}</small>`,
          ...(o.track
            ? [
                html`<div class="track">${sel(
                  html`data-find="${f.key}" data-k="status" aria-label="${f.title}の状況"`,
                  (f.status === '候補（AI）' ? ['未対応', '採用', '却下'] : PROG).map((x) => [x, x]),
                  f.progress,
                )}<input data-find="${f.key}" data-k="assignee" aria-label="${f.title}の担当" placeholder="担当" value="${f.assignee}"><input type="date" data-find="${f.key}" data-k="due" aria-label="${f.title}の期限" value="${f.due}">${closing(f)}${f.progress === '解消' ? btn('toCase', '事例にする', { arg: f.key, cls: 'text' }) : ''}</div>`,
              ]
            : []),
        ]),
        { cls: 'stack finds' },
      );
const own = (r, title = '指摘') =>
  card(title, findings(r.findings), { side: r.findings.length ? btn('go', '担当・期限を決める', { arg: 'findings', cls: 'text' }) : '' });

