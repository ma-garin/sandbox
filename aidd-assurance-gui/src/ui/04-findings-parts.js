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
// 並べ替えの状態は aria-sort で伝える。見出しを押すと昇順、もう一度押すと降順、3回目で元の順
const ariaSort = (s, ...keys) => (keys.includes(s?.key) ? new Raw(`aria-sort="${s.dir > 0 ? 'ascending' : 'descending'}"`) : '');
const sortBtn = (scope, s, key, label) =>
  html`<button type="button" class="sort" data-act="sortBy" data-arg="${scope}|${key}">${label}<i aria-hidden="true">${s?.key === key ? (s.dir > 0 ? '▲' : '▼') : '↕'}</i></button>`;
// 値のない行は、昇順でも降順でも後ろに置く。元の配列は並べ替えない
const sorted = (list, s, get) => {
  if (!s?.key) return list;
  const none = (v) => v === null || v === undefined || v === '';
  return [...list].sort((x, y) => {
    const a = get(x, s.key);
    const b = get(y, s.key);
    if (none(a) || none(b)) return none(a) - none(b);
    return s.dir * (typeof a === 'number' && typeof b === 'number' ? a - b : String(a).localeCompare(String(b), 'ja', { numeric: true }));
  });
};
// 重大度は、昇順で軽いものから
const findValue = (f, k) => (k === 'severity' ? E.SEV.length - E.SEV.indexOf(f.severity) : f[k]);
const printed = (f) =>
  html`<dl class="pv"><dt>担当</dt><dd>${f.assignee || '未定'}</dd><dt>期限</dt><dd>${f.due || '未定'}</dd><dt>状況</dt><dd>${f.progress}</dd>${has(f.note) ? html`<dt>理由</dt><dd>${f.note}</dd>` : ''}${has(f.by) ? html`<dt>判断者</dt><dd>${f.by}</dd>` : ''}</dl>`;
// 根拠に書かれた番号が、いまの指摘にあるか
let foundKeys = { of: null, keys: new Set() };
const isFound = (k) => {
  if (foundKeys.of !== res.findings) foundKeys = { of: res.findings, keys: new Set(res.findings.map((y) => y.key)) };
  return foundKeys.keys.has(k);
};
const findCells = (f) => [
  html`${sev(f.severity)}<small>${f.status}</small>`,
  html`<b>${f.title}</b><span class="ev">${f.evidence}</span><small>${f.feature}　${f.ruleId}　${sec(f.section)}</small>${f.question ? html`<span class="q">質問: ${f.question}</span>` : ''}${
    f.refs
      ? html`<small>根拠: ${f.refs
          .filter(has)
          .map((x) => (isFound(x) ? x : `${x}（照合できない）`))
          .join('、')}</small>`
      : ''
  }`,
  html`${f.action}<small>${f.owner}</small>`,
];
const trackCell = (f) =>
  html`<div class="track">${sel(
    html`data-find="${f.key}" data-k="status" aria-label="${f.title}の状況"`,
    (f.status === '候補（AI）' ? ['未対応', '採用', '却下'] : PROG).map((x) => [x, x]),
    f.progress,
  )}<input data-find="${f.key}" data-k="assignee" aria-label="${f.title}の担当" placeholder="担当" value="${f.assignee}"><input type="date" data-find="${f.key}" data-k="due" aria-label="${f.title}の期限" value="${f.due}">${closing(f)}${f.progress === '解消' ? btn('toCase', '事例にする', { arg: f.key, cls: 'text' }) : ''}${printed(f)}</div>`;
// 指摘一覧の表。行を選ぶ欄と、狭い画面で1件ずつ開くボタンを持つ
const tracked = (list, o) => {
  const s = ui.sort?.find;
  const picked = new Set(ui.sel);
  const opened = new Set(ui.fopen);
  return html`<table class="stack finds tracked"><thead><tr><th ${ariaSort(s, 'severity')}>${sortBtn('find', s, 'severity', '重大度')}</th><th>所見と根拠</th><th>是正</th><th ${ariaSort(s, 'due', 'assignee')}>${sortBtn('find', s, 'assignee', '担当')}・${sortBtn('find', s, 'due', '期限')}・状況</th></tr></thead><tbody>${list
    .slice(0, o.max || 200)
    .map((f) => {
      const [a, b, c] = findCells(f);
      const on = opened.has(f.key);
      return html`<tr class="${on ? 'open' : ''}"><td data-l="重大度"><label class="pickf"><input type="checkbox" data-pick="${f.key}" aria-label="${f.title}を選ぶ" ${picked.has(f.key) ? new Raw('checked') : ''}></label>${a}</td><td data-l="所見と根拠">${b}<button type="button" class="text more" data-act="fopen" data-arg="${f.key}" aria-expanded="${String(on)}" aria-label="${f.title}を${on ? '閉じる' : '開く'}">${on ? '閉じる' : '開く'}</button></td><td data-l="是正">${c}</td><td data-l="担当・期限・状況">${trackCell(f)}${evCell('finding', f.key, f.title)}</td></tr>`;
    })}</tbody></table>`;
};
const findings = (list, o = {}) =>
  !list.length
    ? html`<p class="empty">${o.empty || '指摘なし'}</p>`
    : o.track
      ? tracked(list, o)
      : table(['重大度', '所見と根拠', '是正'], list.slice(0, o.max || 200).map(findCells), { cls: 'stack finds' });
const own = (r, title = '指摘') =>
  card(title, findings(r.findings), { side: r.findings.length ? btn('go', '担当・期限を決める', { arg: 'findings', cls: 'text' }) : '' });
