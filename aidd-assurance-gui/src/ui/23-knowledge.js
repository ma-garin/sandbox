V.knowledge = () => {
  const q = ui.kb.trim().toLowerCase();
  const hit = new Map(res.knowledge.map((k) => [k.id, k]));
  const all = [...state.cases, ...CAT.knowledge]
    .filter((k) => !q || [k.id, k.title, k.cause, k.measure, ...(k.tags || [])].join(' ').toLowerCase().includes(q))
    .sort((a, b) => (hit.get(b.id)?.score || 0) - (hit.get(a.id)?.score || 0));
  const article = (k) => {
    const h = hit.get(k.id);
    return html`<article class="${h ? 'hit' : ''}"><h3>${k.title}</h3><p class="meta">${k.id}　${(k.tags || []).join('・')}　${sec(k.section)}</p><dl><dt>原因</dt><dd>${k.cause}</dd><dt>対策</dt><dd>${k.measure}</dd>${h ? html`<dt>該当</dt><dd>${h.matchedRules.join('、')}（${h.targets.slice(0, 4).join('、')}${h.targets.length > 4 ? ' ほか' : ''}）</dd>` : ''}</dl><div class="row">${[
      'risks',
      'issues',
    ].map((t) => {
      const l = t === 'risks' ? 'リスク' : '課題';
      return (cur()[t] || []).some((x) => fromCase(x, k))
        ? btn('caseTo', `${l}に登録済み`, { arg: `${t}|${k.id}`, cls: 'text', off: true })
        : btn('caseTo', `${l}に加える`, { arg: `${t}|${k.id}`, cls: 'text' });
    })}${state.cases.some((c) => c.id === k.id) ? btn('caseDel', '削除', { arg: k.id, cls: 'text' }) : ''}</div></article>`;
  };
  const early = new Set(E.prepareCases(cur(), CAT.knowledge, state.cases, res.findings).map((k) => k.id));
  const ready = E.prepareCases(cur(), CAT.knowledge, state.cases, res.findings).filter((k) => all.includes(k));
  const rest = all.filter((k) => !early.has(k.id));
  return html`${card('', html`<label class="search"><span>事例を探す</span><input id="kb" data-ui="kb" value="${ui.kb}" placeholder="例: 再委託、旧版"></label>`)}
  <div class="row">${btn('caseOut', '事例を書き出す')}<label class="tonal file"><input type="file" id="cases-file" accept=".json" aria-label="事例を読み込む">事例を読み込む</label><small>書き出すのは、追加した事例 ${state.cases.length}件だけ。</small></div>${ui.refused?.length ? html`<div class="error" role="alert"><p>読み込まなかった行</p><ul>${ui.refused.map((x) => html`<li>${x.row}行目: ${x.why}</li>`)}</ul></div>` : ''}
  ${ready.length ? card('着手前に確かめる事例', html`<p class="count">まだ指摘に出ていない事例のうち、この案件の入力に関係するもの ${ready.length}件。</p><div class="decisions">${ready.map((k) => article(k))}</div>`) : ''}
  <p class="count">${rest.length}件。この案件の所見に対応する事例 ${res.knowledge.length}件を先に表示。</p><h2${ready.length ? '' : new Raw(' class="vh"')}>事例の一覧</h2><div class="decisions">${rest.map((k) => article(k))}</div>
  ${card('事例を追加', html`<form data-form="case" class="form"><label class="wide"><span>題名</span><input name="title" id="kb-title"></label><label class="wide"><span>原因</span><textarea name="cause" id="kb-cause" rows="2"></textarea></label><label class="wide"><span>対策</span><textarea name="measure" id="kb-measure" rows="2"></textarea></label><label><span>分類（読点区切り）</span><input name="tags" id="kb-tags"></label><label><span>対応する規則（例 TA-01）</span><input name="rules" id="kb-rules" list="rules"></label><datalist id="rules">${[...new Set(res.findings.map((f) => f.ruleId))].map((x) => html`<option value="${x}">`)}</datalist><div class="wide"><button class="filled">追加する</button></div></form>`, { lead: '顧客名と個人名は書かない。追加した事例は全案件で使う。' })}`;
};
