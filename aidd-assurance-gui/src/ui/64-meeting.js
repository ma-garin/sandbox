// ---- 会議と催促 ----
const dunBase = () => (MTG.dayOf(ui.dun) !== null ? ui.dun : has(cur().project.asOf) ? cur().project.asOf : today());
const MT_ROWS = 3;
const mtForm = () => {
  const m = MTG.meetingsOf(cur()).find((x) => x.id === ui.mtEdit);
  const hw = MTG.homeworkOf(m);
  const inp = (k, l, v, o = {}) =>
    html`<label class="${o.cls || ''}"><span>${l}</span><input id="mt-${k}" name="${k}" type="${o.t || 'text'}" autocomplete="off" value="${v}"></label>`;
  return html`<form data-form="meeting"><div class="form">${inp('date', '日付', m?.date ?? '', { t: 'date' })}${inp('attendees', '出席者', m?.attendees ?? '')}${inp('agenda', '議題', m?.agenda ?? '')}</div>
  <label class="wide"><span>決定（1行に1件）</span><textarea id="mt-decisions" name="decisions" rows="3">${(m?.decisions || []).join('\n')}</textarea></label>
  <h3>宿題</h3>${Array.from({ length: Math.max(ui.mtRows || MT_ROWS, hw.length) }, (_, i) => html`<div class="form hw">${inp(`hw-${i}`, `宿題${i + 1}の内容`, hw[i]?.text ?? '')}${inp(`hwo-${i}`, `宿題${i + 1}の担当`, hw[i]?.owner ?? '')}${inp(`hwd-${i}`, `宿題${i + 1}の期限`, hw[i]?.due ?? '', { t: 'date' })}</div>`)}
  <div class="row"><button class="filled">${m ? `${m.id || '会議'} を直す` : '会議を記録'}</button>${btn('mtRow', '宿題の行を足す', { cls: 'text' })}${m ? btn('mtCancel', '直すのをやめる', { cls: 'text' }) : ''}</div></form>`;
};
V.meeting = () => {
  const p = cur();
  const base = dunBase();
  const { groups, unread } = MTG.overdue(p, res, base);
  return html`${card(
    '期限を過ぎた対応の催促',
    html`<div class="filters"><label><span>基準日</span><input type="date" data-dun="1" id="dun-base" aria-label="催促の基準日" value="${base}"></label></div>${unread ? html`<p class="error">期限を日付として読めない対応が ${unread}件ある。催促文には入れていない。</p>` : ''}${
      groups.length
        ? groups.map(
            (g) =>
              html`<section class="dun"><header><h3>${g.owner}（${g.items.length}件）</h3>${btn('dunCopy', '催促文をコピー', { arg: g.owner, id: `dun-${g.owner}` })}</header>${table(
                ['番号', '件名', '期限', '超過'],
                g.items.map((x) => [html`${x.id}<small>${x.kind}</small>`, x.title, x.due, `${x.days}日`]),
              )}</section>`,
          )
        : html`<p class="empty">期限を過ぎた対応はない</p>`
    }`,
    { lead: '指摘・課題・リスク対策・会議の宿題のうち、期限を過ぎて終わっていないものを担当ごとに集める。' },
  )}
  ${card(ui.mtEdit ? '会議の記録を直す' : '会議を記録', mtForm(), { lead: '決定は、次の週次報告書に載る。宿題は、期限を過ぎると上の催促に入る。' })}
  ${card(
    '会議の一覧',
    table(
      ['会議', '議題・出席者', '決定', '宿題', '操作'],
      [...MTG.meetingsOf(p)]
        .reverse()
        .map((m) => [
          html`${m.date || '日付なし'}<small>${m.id}　${m.by}</small>`,
          html`${m.agenda || '議題 未入力'}<small>${m.attendees || '出席者 未入力'}</small>`,
          (m.decisions || []).length ? html`<ul>${m.decisions.map((d) => html`<li>${d}</li>`)}</ul>` : 'なし',
          MTG.homeworkOf(m).length
            ? html`<div class="hwl">${MTG.homeworkOf(m).map((h) => html`<label><input type="checkbox" data-hw="${h.id}" ${h.done ? new Raw('checked') : ''}><span>${h.text}<small>${h.owner || '担当 未定'}　${h.due || '期限 未設定'}${h.done ? '　完了' : ''}</small></span></label>`)}</div>`
            : 'なし',
          html`${btn('mtEdit', '直す', { arg: m.id, cls: 'text' })}${btn('mtDel', '削除', { arg: m.id, cls: 'text' })}`,
        ]),
      { empty: '会議の記録はない' },
    ),
  )}`;
};
NAV.find(([g]) => g === '作業')[1].push(['meeting', '会議と催促']);
root.addEventListener('change', (e) => {
  const d = e.target.dataset || {};
  if (d.dun) {
    ui = { ...ui, dun: e.target.value };
    setTimeout(render, 0);
  } else if (d.hw && !stale())
    setProject(MTG.setDone(cur(), d.hw, e.target.checked), e.target.checked ? '宿題を完了にした。' : '宿題を未完了に戻した。');
});
const mtOpen = (id) => {
  clearForm('[data-form="meeting"] [id]');
  ui = { ...ui, mtEdit: id, mtRows: MT_ROWS };
  render();
};
Object.assign(ACT, {
  dunCopy: async (owner) => {
    const g = MTG.overdue(cur(), res, dunBase()).groups.find((x) => x.owner === owner);
    if (!g) return;
    const text = MTG.reminder(cur(), g, dunBase());
    try {
      await navigator.clipboard.writeText(text);
      say(`${owner}への催促文をコピーした。`);
    } catch {
      showText(`${owner}への催促文`, text);
    }
  },
  mtRow: () => {
    ui = { ...ui, mtRows: Math.max(ui.mtRows || MT_ROWS, root.querySelectorAll('.hw').length) + 1 };
    render();
  },
  mtEdit: (id) => {
    mtOpen(id);
    document.getElementById('mt-date')?.focus();
  },
  mtCancel: () => mtOpen(''),
  mtDel: async (id) => {
    const at = state.current;
    if ((await confirmBox('会議の記録を削除', `${id} を削除する。削除したことは変更履歴に残る。`, '削除')) && state.current === at) {
      const p = cur();
      if (ui.mtEdit === id) ui = { ...ui, mtEdit: '' };
      setProject({ ...p, meetings: MTG.meetingsOf(p).filter((m) => m.id !== id) }, '会議の記録を削除した。');
    }
  },
});
Object.assign(FORM, {
  meeting: (d) => {
    const g = (k) => String(d.get(k) || '').trim();
    const old = MTG.meetingsOf(cur()).find((m) => m.id === ui.mtEdit);
    const homework = [...d.keys()]
      .filter((k) => /^hw-\d+$/.test(k))
      .map((k) => Number(k.slice(3)))
      .map((i) => ({
        text: g(`hw-${i}`),
        owner: g(`hwo-${i}`),
        due: g(`hwd-${i}`),
        done: MTG.homeworkOf(old).some((h) => h.done === true && h.text === g(`hw-${i}`)),
      }));
    const lost = homework.findIndex((h) => !h.text && (h.owner || h.due));
    const miss = !g('date')
      ? ['日付', 'date']
      : !g('agenda')
        ? ['議題', 'agenda']
        : lost >= 0
          ? [`宿題${lost + 1}の内容`, `hw-${lost}`]
          : null;
    if (miss) {
      say(`${miss[0]}を入力する。`, 'bad');
      document.getElementById(`mt-${miss[1]}`)?.focus();
      return;
    }
    const m = {
      id: old?.id,
      date: g('date'),
      attendees: g('attendees'),
      agenda: g('agenda'),
      decisions: g('decisions').split('\n'),
      homework,
    };
    ui = { ...ui, mtEdit: '', mtRows: MT_ROWS };
    setProject(MTG.saveMeeting(cur(), m, { at: stampNow(), by: editorOf() }), old ? `${old.id} を直した。` : '会議を記録した。');
  },
});
