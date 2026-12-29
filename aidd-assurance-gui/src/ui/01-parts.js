import * as E from './engine.js';
import * as IO from './io.js';
import * as R from './report.js';
import * as KEEP from './lib/store.js';
import * as PM from './lib/presets.js';
import * as HIST from './mod/history.js';
import * as EVD from './mod/evidence.js';
import * as MTG from './mod/meeting.js';
import * as AI from './mod/aifindings.js';
import { makeSamples, emptyProject } from './samples.js';

const CAT = JSON.parse(document.getElementById('catalog').textContent);
const KEY = 'aiddAssurance:state';
const SCHEMA = KEEP.FORMAT;
const APP = JSON.parse(document.getElementById('app-info').textContent);
// ---- 表示の部品。html`` は値をすべて文字として扱う ----
const esc = (s) =>
  String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
class Raw {
  constructor(s) {
    this.s = s;
  }
}
const fmt = (v) =>
  v === null || v === undefined || v === false || v === true
    ? ''
    : Array.isArray(v)
      ? v.map(fmt).join('')
      : v instanceof Raw
        ? v.s
        : esc(v);
const html = (st, ...v) => new Raw(st.reduce((o, s, i) => o + fmt(v[i - 1]) + s));
const has = (v) => v !== undefined && v !== null && String(v).trim() !== '';
const n = (v) => (typeof v === 'number' ? v.toLocaleString('ja-JP') : (v ?? '不明'));
const signed = (v) => (v > 0 ? `＋${n(v)}` : v < 0 ? `−${n(-v)}` : '0');
const pad = (x) => String(x).padStart(2, '0');
const today = () => {
  const d = new Date();
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
};
const now = () => {
  const d = new Date();
  return `${today()} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
};
const FRAMED = (() => {
  try {
    return window.self !== window.top;
  } catch {
    return true;
  }
})();
const TONE = {
  ok: 'ok',
  ng: 'bad',
  bad: 'bad',
  warn: 'warn',
  unknown: 'wait',
  条件充足: 'ok',
  保留: 'bad',
  確認待ち: 'wait',
  高: 'bad',
  中: 'warn',
  低: 'ok',
  不明: 'wait',
  合格確定: 'ok',
  不合格: 'bad',
  結果不安定: 'bad',
  実行不能: 'bad',
  有効記録なし: 'bad',
  '対象外（承認済み）': 'mute',
  有効な必須試験: 'ok',
  重複実行: 'mute',
  任意試験: 'mute',
  旧版での実行: 'bad',
  条件不一致: 'bad',
  実行エラー: 'bad',
  'スキップ・中立・未実行': 'bad',
  結果不明: 'wait',
  実証済み: 'ok',
  未実証: 'warn',
  不足: 'bad',
  対象外: 'mute',
  '強制・実証済み': 'ok',
  充足: 'ok',
  時間不足: 'warn',
  時間未確認: 'wait',
  代行なし: 'warn',
  段階不足: 'bad',
  不在: 'bad',
  照合済み: 'ok',
  未確認: 'wait',
  判断材料が不足: 'wait',
  受入保留: 'bad',
  着手可: 'ok',
  条件付きで着手可: 'warn',
  着手保留: 'bad',
  利用可: 'ok',
  AI実行の開始を保留: 'bad',
  不足を解消しながら限定利用: 'warn',
  出荷可の勧告: 'ok',
  受入可の勧告: 'ok',
  出荷保留の勧告: 'bad',
  受入保留の勧告: 'bad',
  '出荷保留の勧告（確認待ち）': 'wait',
};
const MARK = { ok: '✓', bad: '✕', warn: '!', wait: '?', mute: '–' };
const tone = (s) => TONE[s] || 'wait';
const chip = (label, t = tone(label)) =>
  html`<span class="chip ${t}${String(label).length < 17 ? ' short' : ''}"><i aria-hidden="true">${MARK[t] || ''}</i>${label}</span>`;
const sev = (s) => html`<span class="sev ${s}">${s}</span>`;
const btn = (act, label, o = {}) =>
  html`<button type="button" class="${o.cls || 'tonal'}" data-act="${act}" data-arg="${o.arg ?? ''}" ${o.off ? new Raw('disabled') : ''} ${o.id ? html`id="${o.id}"` : ''}>${label}</button>`;
const card = (title, body, o = {}) =>
  html`<section class="card ${o.cls || ''}">${title ? html`<header><h2>${title}</h2>${o.side || ''}</header>` : ''}${o.lead ? html`<p class="lead">${o.lead}</p>` : ''}${body}</section>`;
const HIDDEN = new Raw('<span class="vh">操作</span>'); // 見出しのない列も、読み上げでは内容が分かるようにする
const table = (heads, rows, o = {}) =>
  rows.length
    ? html`<table class="${o.cls || 'stack'}"><thead><tr>${heads.map((x) => html`<th>${x || HIDDEN}</th>`)}</tr></thead><tbody>${rows.map((r) => html`<tr>${r.map((c, i) => html`<td data-l="${heads[i]}">${c}</td>`)}</tr>`)}</tbody></table>`
    : html`<p class="empty">${o.empty || '該当なし'}</p>`;
const banner = (label, text, o = {}) =>
  html`<div class="banner ${o.tone || tone(label)}" data-testid="verdict"><strong><i aria-hidden="true">${MARK[o.tone || tone(label)]}</i>${label}</strong><p>${text}</p>${o.side || ''}</div>`;
const bar = (label, value, max, t, text) =>
  html`<div class="bar" title="${label}: ${text ?? value}"><span>${label}</span><b><i class="${t}" style="width:${max > 0 ? Math.max(value > 0 ? 1 : 0, Math.min(100, (value / max) * 100)) : 0}%"></i></b><em>${text ?? n(value)}</em></div>`;
const stat = (label, value, sub, t = '') =>
  html`<div class="stat ${t}${String(value).length > 7 ? ' long' : ''}"><span>${label}</span><strong>${value}</strong>${sub ? html`<small>${sub}</small>` : ''}</div>`;
const empty = (text, nav) => html`<div class="none"><p>${text}</p>${nav ? nav.map(([v, l]) => btn('go', l, { arg: v })) : ''}</div>`;
const sec = (s) => (has(s) ? html`<span class="ref">ガイド ${s}</span>` : '');
