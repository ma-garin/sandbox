// 短い列は折り返さず、長い列には最低限の幅を持たせる
const widths = (rows, draw) => draw(rows[0].map((_, x) => (rows.every((q) => (q[x] || '').length < 13) ? 'nb' : 'mw')));
const settingsOf = () => ({ ...R.REPORT_SETTINGS, ...cur().reportSettings });
const saveSettings = (patch, message) => setProject({ ...cur(), reportSettings: { ...settingsOf(), ...patch } }, message);
const chapters = () => R.chaptersOf(ui.report, cur(), res, now());
const saveChapters = (list) => saveSettings({ chapters: { ...settingsOf().chapters, [ui.report]: list } });
const settingsCard = () => {
  const s = settingsOf();
  const sel = (on) => (on ? new Raw('selected') : '');
  const field = (k, label) => html`<label><span>${label}</span><input name="${k}" id="rs-${k}" value="${s[k]}"></label>`;
  return card(
    '報告書の設定',
    html`<form data-form="reportSettings" class="form"><label><span>出力の言語</span><select name="lang" id="rs-lang"><option value="ja" ${sel(s.lang !== 'en')}>日本語</option><option value="en" ${sel(s.lang === 'en')}>英語（English）</option></select></label>${field('company', '社名')}${field('recipient', '宛先')}${field('author', '作成者')}<label><span>表紙</span><input type="checkbox" name="cover" id="rs-cover" aria-label="表紙を付ける" ${s.cover ? new Raw('checked') : ''}></label><div class="wide"><button class="filled">設定を保存する</button></div></form>
    <details id="d-chapters" ${ui.open.has('d-chapters') ? new Raw('open') : ''}><summary>章の選択と順（${R.REPORTS[ui.report]}）</summary>${table(
      ['章', '出力', '順'],
      chapters().map((c, i) => [
        c.id,
        btn('chapterToggle', c.on === false ? '載せない' : '載せる', { arg: c.id, cls: 'text' }),
        btn('chapterUp', '上へ', { arg: c.id, cls: 'text', off: !i }),
      ]),
    )}</details>`,
    { lead: '設定は案件ごとに保存する。英語版でも、利用者が入力した文は原文のまま残る。' },
  );
};
V.report = () => {
  const { text: md, missing } = R.renderReport(ui.report, cur(), res, now(), state.cases);
  return html`<div class="noprint">${card('', html`<div class="row"><div class="seg" role="group" aria-label="報告書の種類">${Object.entries(R.REPORTS).map(([k, l]) => html`<button type="button" data-act="rep" data-arg="${k}" aria-pressed="${String(ui.report === k)}">${l}</button>`)}</div><div class="row">${btn('repDocx', 'Word')}${btn('repMd', 'Markdown')}${btn('repCopy', 'コピー')}${FRAMED ? '' : btn('print', '印刷・PDF')}</div></div>`)}${settingsCard()}${missing.length ? html`<p class="error" role="alert">英語の対訳がない文が ${missing.length}件あり、原文のまま出る。</p>` : ''}</div><article class="paper" id="paper">${IO.mdBlocks(
    md,
  ).map((b) => {
    const t = (s) => s.split('**').map((x, i) => (i % 2 ? html`<b>${x}</b>` : x));
    return b.t === 'break'
      ? html`<div class="pagebreak"></div>`
      : b.t === 'h'
        ? new Raw(`<h${b.n}>${fmt(t(b.x))}</h${b.n}>`)
        : b.t === 'p'
          ? html`<p>${t(b.x)}</p>`
          : b.t === 'li'
            ? html`<ul>${b.items.map((i) => html`<li>${t(i)}</li>`)}</ul>`
            : html`<table class="stack">${widths(b.rows, (kind) => b.rows.map((r, y) => (y ? html`<tr>${r.map((c, x) => html`<td data-l="${b.rows[0][x]}" class="${kind[x]}">${t(c)}</td>`)}</tr>` : html`<thead><tr>${r.map((c) => html`<th>${c}</th>`)}</tr></thead>`)))}</table>`;
  })}</article>`;
};
