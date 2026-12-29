const broken = () => {
  try {
    return localStorage.getItem(`${KEY}:broken`) || ui.raw || null;
  } catch {
    return ui.raw || null;
  }
};
V.data =
  () => html`${steps()}${card('案件', form('project'), { side: html`<div class="row">${btn('exportJson', '案件データを書き出す')}${btn('copyProject', '複製')}${btn('delProject', '削除', { cls: 'text' })}</div>`, lead: '書き出したJSONは、OpenAI API版とGoogle ADK版の入力に使える。' })}
  ${broken() ? card('読めなかった保存データ', html`<p>前に保存した内容を読めなかったため、別に残してある。</p>`, { side: html`<div class="row">${btn('brokenSave', '保存する')}${btn('brokenDrop', '消す', { cls: 'text' })}</div>` }) : ''}
  ${keepCard()}
  ${editors(...Object.keys(L).filter((k) => k !== 'deliverables'), ...Object.keys(F).filter((k) => k !== 'project'))}`;
