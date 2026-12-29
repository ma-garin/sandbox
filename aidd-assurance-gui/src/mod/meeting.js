// 会議の記録と、期限を過ぎた対応の催促文。
import { EXTRA } from '../report.js';
import { baselineOf } from './history.js';
const has = (v) => v !== undefined && v !== null && String(v).trim() !== '';
const rowsOf = (v) => (Array.isArray(v) ? v.filter((x) => x && typeof x === 'object' && !Array.isArray(x)) : []);
const clean = (v) => String(v ?? '').trim();
const one = (v) => clean(v).replace(/\s+/g, ' ');
export const meetingsOf = (p) => rowsOf(p?.meetings);
export const homeworkOf = (m) => rowsOf(m?.homework);
const decisionsOf = (m) => (Array.isArray(m?.decisions) ? m.decisions.map(one).filter(Boolean) : []);
/** 読める日付なら、通し日数にする。読めなければ null。 */
export function dayOf(v) {
  const m = clean(v)
    .normalize('NFKC')
    .match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})(?!\d)/);
  if (!m) return null;
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  return d.getUTCMonth() + 1 === Number(m[2]) && d.getUTCDate() === Number(m[3]) ? d.getTime() / 86400000 : null;
}
/** 会議を1件足すか、同じ番号の会議を直す。直した会議は、次の週次報告書にもう一度載る。 */
export function saveMeeting(p, m, { at, by }) {
  const l = meetingsOf(p);
  const old = l.find((x) => x.id === m.id);
  const no = Math.max(0, ...l.map((x) => Number(String(x.id).match(/^MT-(\d+)$/)?.[1]) || 0)) + 1;
  const id = old ? old.id : `MT-${String(no).padStart(2, '0')}`;
  const homework = homeworkOf(m)
    .filter((h) => has(h.text))
    .map((h, i) => ({ id: `${id}-${i + 1}`, text: one(h.text), owner: one(h.owner), due: clean(h.due), done: h.done === true }));
  const row = {
    id,
    date: clean(m.date),
    attendees: one(m.attendees),
    agenda: one(m.agenda),
    decisions: decisionsOf(m),
    homework,
    by,
    at,
  };
  return { ...p, meetings: old ? l.map((x) => (x === old ? row : x)) : [...l, row] };
}
export const setDone = (p, id, done) => ({
  ...p,
  meetings: meetingsOf(p).map((m) =>
    homeworkOf(m).some((h) => h.id === id) ? { ...m, homework: homeworkOf(m).map((h) => (h.id === id ? { ...h, done } : h)) } : m,
  ),
});
const openHomework = (p) => meetingsOf(p).flatMap((m) => homeworkOf(m).filter((h) => h.done !== true));
/** 前回の版を保存したあとに記録した会議。記録が遅れた会議も、次の報告書から漏れない。 */
export function recentMeetings(p, r, now) {
  const since = baselineOf(p, r, now)?.at;
  return meetingsOf(p)
    .filter((m) => !has(since) || !has(m.at) || String(m.at) >= String(since))
    .sort((a, b) => clean(a.date).localeCompare(clean(b.date)));
}
export function meetingReport(p, r, now, { table }) {
  if (!meetingsOf(p).length) return [];
  const l = recentMeetings(p, r, now);
  const base = dayOf(p.project.asOf) ?? dayOf(now);
  const left = openHomework(p);
  const late = (h) => (dayOf(h.due) !== null && base > dayOf(h.due) ? `${base - dayOf(h.due)}日超過` : '');
  return [
    '## 会議の決定',
    '',
    ...(l.length
      ? table(
          ['会議', '日付', '議題', '出席者', '決定'],
          l.map((m) => [m.id, m.date || '未入力', m.agenda || '未入力', m.attendees || '未入力', decisionsOf(m).join('／') || '決定なし']),
        )
      : ['前回の版のあとに記録した会議はない。']),
    '',
    ...(left.length
      ? [
          '### 残っている宿題',
          '',
          ...table(
            ['番号', '内容', '担当', '期限', '超過'],
            left.map((h) => [h.id, h.text, h.owner || '未定', h.due || '未設定', late(h)]),
          ),
          '',
        ]
      : []),
  ];
}
EXTRA.weekly.push(meetingReport);

// ---- 催促 ----
export const NOBODY = '担当未定';
/** 期限を過ぎて残っている対応を、担当ごとに分ける。unread は期限を日付として読めない件数。 */
export function overdue(p, r, base) {
  const today = dayOf(base);
  const all = [
    ...r.active.map((f) => ({ kind: '指摘', id: f.key, title: f.title, owner: f.assignee, due: f.due })),
    ...rowsOf(p.issues)
      .filter((i) => i.status !== 'closed')
      .map((i) => ({ kind: '課題', id: i.id, title: i.title, owner: i.owner, due: i.due })),
    ...rowsOf(p.risks)
      .filter((k) => k.state !== '効果確認済み')
      .map((k) => ({ kind: 'リスク対策', id: k.id, title: k.title, owner: k.owner, due: k.deadline })),
    ...openHomework(p).map((h) => ({ kind: '会議の宿題', id: h.id, title: h.text, owner: h.owner, due: h.due })),
  ].filter((x) => has(x.due));
  const items = all
    .map((x) => ({
      ...x,
      id: one(x.id) || '番号なし',
      title: one(x.title) || '件名なし',
      owner: one(x.owner).normalize('NFKC') || NOBODY,
      day: dayOf(x.due),
    }))
    .filter((x) => today !== null && x.day !== null && x.day < today)
    .map(({ day, ...x }) => ({ ...x, days: today - day }))
    .sort((a, b) => b.days - a.days);
  const owners = [...new Set(items.map((x) => x.owner))].sort((a, b) => (a === NOBODY) - (b === NOBODY) || a.localeCompare(b, 'ja'));
  return {
    groups: owners.map((owner) => ({ owner, items: items.filter((x) => x.owner === owner) })),
    unread: all.filter((x) => dayOf(x.due) === null).length,
  };
}
/** 担当1人分の催促文。 */
export function reminder(p, group, base) {
  const nobody = group.owner === NOBODY;
  return [
    nobody ? '担当の決まっていない対応について' : `${group.owner} 様`,
    '',
    `「${one(p.project.name)}」で、${clean(base)} の時点で期限を過ぎている対応が ${group.items.length}件あります。`,
    nobody ? '担当と新しい期限を決めてください。' : '状況と、完了の見込み日を返信してください。',
    '',
    ...group.items.flatMap((x, i) => [
      `${i + 1}. ${x.id}（${x.kind}）`,
      `   件名: ${x.title}`,
      `   期限: ${clean(x.due)}（${x.days}日超過）`,
    ]),
    '',
  ].join('\n');
}
