// 設計の点検結果。要求と同じ語句の規則と、根拠にした要求の版・承認の記録を見る
const DESIGN_TRACE = ['TR-22', 'TR-23', 'TR-24', 'TR-25', 'TR-26'];
const designMajor = () =>
  res.findings.filter(
    (f) => (DESIGN_TRACE.includes(f.ruleId) || (f.feature === '設計レビュー' && !f.settled)) && ['Critical', 'High'].includes(f.severity),
  ).length;
const designCard = (d) =>
  !d.total
    ? card('設計の点検', html`<p class="empty">設計の登録なし</p>`)
    : card(
        '設計の点検',
        html`${table(
          ['設計', '対応する要求', '版・承認者', '根拠にした要求の版', '指摘'],
          (cur().designs || []).map((x) => {
            const l = [
              ...res.findings.filter((f) => f.target === x.id && DESIGN_TRACE.includes(f.ruleId)),
              ...d.findings.filter((f) => f.target === x.id),
            ];
            return [
              html`${x.id}<small>${x.title || '件名なし'}</small>`,
              (x.reqIds || []).join('、') || 'なし',
              html`${x.version || '空欄'}<small>${x.approvedBy || '承認者 空欄'}</small>`,
              x.reqVersion || '空欄',
              l.length
                ? l.map((f) => html`${sev(f.severity)} ${f.title}<br>`)
                : has(x.text)
                  ? chip('なし', 'ok')
                  : chip('内容が空欄', 'wait'),
            ];
          }),
        )}${d.findings.length ? findings(d.findings, { track: true }) : ''}`,
        { lead: `内容を点検した設計 ${d.read}/${d.total}件。` },
      );
V.spec = () => {
  const s = res.spec;
  const reqs = cur().requirements || [];
  const mine = new Map();
  for (const f of res.findings) if (f.feature === '要求レビュー') mine.set(f.target, [...(mine.get(f.target) || []), f]);
  const by = (id) => mine.get(id) || [];
  const traced = new Map(res.trace.rows.map((x) => [x.reqId, x]));
  const mark = (t, l) => {
    const w = [...new Set(l.flatMap((f) => [...f.evidence.matchAll(/「([^」]+)」/g)].map((m) => m[1])))]
      .filter((x) => t.includes(x))
      .sort((a, b) => b.length - a.length);
    if (!w.length) return t;
    const re = new RegExp(`(${w.map((x) => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})`);
    return t.split(re).map((x) => (w.includes(x) ? html`<mark>${x}</mark>` : x));
  };
  return html`${s.available ? banner(s.openMajor ? '回答待ちの指摘あり' : designMajor() ? '設計に重大な指摘あり' : '重大な指摘なし', `要求 ${s.total}件のうち ${s.flagged}件に指摘。未解決のCritical・High ${s.openMajor}件。${designMajor() ? `設計のCritical・High ${designMajor()}件。` : ''}`, { tone: s.openMajor || designMajor() ? 'bad' : 'ok', side: btn('qcsv', '質問票を保存') }) : banner('入力待ち', '要求を入力するか、Word・Markdown・Excelから取り込む。', { tone: 'wait' })}
  ${card('要求を追加して点検', html`<form data-form="req" class="ask"><textarea id="newReq" name="text" rows="2" aria-label="追加する要求" placeholder="例: 現行どおり、翌営業日までに通知する。"></textarea><button class="filled">追加して点検</button></form>`, { lead: '1行を1件の要求として追加する。' })}
  ${[...reqs]
    .sort((x, y) => (by(y.id).length > 0) - (by(x.id).length > 0))
    .map((r) => {
      const l = by(r.id);
      const t = traced.get(r.id);
      return card(
        '',
        html`<div class="req"><div><h3>${r.id}　${r.critical === true ? chip('重要', 'warn') : r.critical === false ? '' : chip('重要かどうか未記入', 'wait')}</h3><p>${mark(r.text || '', l)}</p><small>版 ${r.version || '空欄'}　承認者 ${r.approvedBy || '空欄'}　設計 ${t?.designs.length ?? 0}　変更 ${t?.changes.length ?? 0}　試験 ${t ? `${t.passed}/${t.needed}` : 0}</small></div>${l.length ? findings(l, { track: true }) : html`<p class="empty">点検規則に該当なし</p>`}</div>`,
        { cls: reqs.length > 200 ? 'far' : '' },
      );
    })}
  ${designCard(s.designs)}${editors('requirements', 'designs')}`;
};
