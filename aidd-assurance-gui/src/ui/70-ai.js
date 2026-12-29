// ---- AIの分析。渡すファイルの書出しと、結果の読込みを1画面で行う ----
NAV[NAV.length - 1][1].splice(1, 0, ['ai', 'AIの分析']);
const aiWarnings = (j) => {
  const l = AI.versionWarnings(j, cur());
  return l.length
    ? html`<div class="error" role="alert"><p>この所見は、いまの案件と合わないことがある。</p><ul>${l.map((x) => html`<li>${x}</li>`)}</ul></div>`
    : '';
};
const aiNumber = (v) => (typeof v === 'number' ? n(v) : '不明');
const aiUsage = (u) => {
  if (!u || !Array.isArray(u.agents)) return '';
  const money = (v) => (typeof v === 'number' && u.currency ? `${v} ${u.currency}` : '不明');
  const rows = [...u.agents, { ...(u.total || {}), agent: '合計' }].filter((x) => x && typeof x === 'object');
  return table(
    ['担当', '呼出し', '入力トークン', '出力トークン', '金額'],
    rows.map((x) => [String(x.agent ?? ''), aiNumber(x.calls), aiNumber(x.inputTokens), aiNumber(x.outputTokens), money(x.cost)]),
  );
};
const aiPaper = (md) =>
  IO.mdBlocks(md).map((b) => {
    const t = (s) => s.split('**').map((x, i) => (i % 2 ? html`<b>${x}</b>` : x));
    if (b.t === 'h') return new Raw(`<h${b.n}>${fmt(t(b.x))}</h${b.n}>`);
    if (b.t === 'p') return html`<p>${t(b.x)}</p>`;
    if (b.t === 'li') return html`<ul>${b.items.map((i) => html`<li>${t(i)}</li>`)}</ul>`;
    const [head, ...rows] = b.rows;
    return html`<table class="stack"><thead><tr>${head.map((c) => html`<th>${c}</th>`)}</tr></thead><tbody>${rows.map((r) => html`<tr>${r.map((c, x) => html`<td data-l="${head[x]}">${t(c)}</td>`)}</tr>`)}</tbody></table>`;
  });
const AI_NAMES = { openai: 'OpenAI API版', adk: 'Google ADK版' };
const aiList = (l) => (Array.isArray(l) ? l.filter((x) => typeof x === 'string') : []);
V.ai = () => {
  const p = cur();
  const file = AI.handoff(p).name;
  const done = Object.entries(p.aiReports && typeof p.aiReports === 'object' ? p.aiReports : {}).filter(
    ([, r]) => r && typeof r === 'object',
  );
  return html`${card(
    'AIに分析させる',
    html`<ol class="ai-steps"><li>${btn('aiOut', 'AIへ渡すファイルを書き出す', { cls: 'filled' })}<small>${file}</small></li>
    <li>書き出したファイルを指定して、どちらかのコマンドを実行する。結果は同じフォルダにできる。<pre>python -m pmo_agents analyze ${file}
python -m pmo_agent analyze ${file}</pre></li>
    <li><label class="tonal file"><input type="file" id="ai-file" accept=".json" multiple aria-label="AIの結果を読む">AIの結果を読む</label><small>名前が「-result.json」で終わるファイルを選ぶ。所見は候補として取り込み、報告書はこの画面に表示する。</small></li></ol>`,
    { lead: 'この画面からは送信しない。送る内容は、コマンドに --show-input を付けると確かめられる。' },
  )}
  ${done.map(([by, r]) =>
    card(
      `${AI_NAMES[by] || by}の結果`,
      html`${aiList(r.warnings).length ? html`<div class="error" role="alert"><p>取り込んだときの警告</p><ul>${aiList(r.warnings).map((x) => html`<li>${x}</li>`)}</ul></div>` : ''}
      <p class="meta">${AI.statusLabel(r.status)}${has(r.reason) ? `（${r.reason}）` : ''}　対象版 ${r.candidateVersion || '不明'}　モデル ${r.model || '不明'}（応答 ${aiList(r.models).join('、') || '不明'}）　指示文 ${String(r.promptHash || '不明').slice(0, 19)}　${r.generatedAt || ''}</p>
      ${aiList(r.unread).length ? html`<p>AIが読んでいない要求 ${aiList(r.unread).length}件: ${aiList(r.unread).join('、')}</p>` : ''}
      ${aiUsage(r.usage)}
      ${has(r.report) ? html`<details class="fold" id="ai-report-${by}" ${ui.open.has(`ai-report-${by}`) ? new Raw('open') : ''}><summary>報告書を読む</summary><article class="paper">${aiPaper(String(r.report))}</article></details><div class="row">${btn('aiMd', '報告書を保存する', { arg: by })}</div>` : ''}`,
      { side: (p.aiFindings || []).length ? btn('go', '所見の採否を決める', { arg: 'findings', cls: 'text' }) : '' },
    ),
  )}`;
};
const readAi = async (files) => {
  const at = era;
  for (const file of files) {
    let d;
    try {
      d = await IO.readFile(file.name, new Uint8Array(await file.arrayBuffer()));
    } catch (e) {
      say(`「${file.name}」を読み込めない。${e instanceof IO.ImportError ? e.message : '形式を確かめる。'}`, 'bad');
      return;
    }
    if (at !== era) return;
    if (d.kind !== 'findings') {
      say(`「${file.name}」はAIの結果のファイルではない。名前が「-result.json」で終わるファイルを選ぶ。`, 'bad');
      return;
    }
    const j = d.data;
    if (j.projectId !== cur().project.id) {
      say(`この結果は案件「${j.projectId || '不明'}」のもの。今の案件（${cur().project.id}）には取り込まない。`, 'bad');
      return;
    }
    const by = String(j.generatedBy || 'ai');
    ui.open.add(`ai-report-${by}`);
    if (aiRan(j)) {
      ui.imp = [{ name: file.name, data: d }, ...ui.imp];
      ACT.impFind(0);
    } else
      setProject(
        { ...cur(), aiReports: AI.withRecord(cur(), j) },
        `報告書を取り込んだ。AIの所見はない（${AI.statusLabel(j.state || j.status)}）。`,
      );
    const l = aiList(cur().aiReports?.[by]?.warnings);
    if (l.length) say(`取り込んだが、警告が ${l.length}件ある。${l[0]}`, 'warn');
  }
  go('ai');
};
root.addEventListener('change', (e) => {
  if (e.target.id !== 'ai-file' || stale()) return;
  const files = [...e.target.files];
  if (files.length) readAi(files);
});
Object.assign(ACT, {
  aiOut: () => {
    const f = AI.handoff(cur());
    download(f.name, f.text, 'application/json');
  },
  aiMd: (by) => {
    const r = cur().aiReports?.[by];
    if (has(r?.report))
      download(`${cur().project.id}_${r.candidateVersion || 'no-version'}_${by}-report.md`, String(r.report), 'text/markdown');
  },
});
