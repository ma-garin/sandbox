// Jira・TestRail・Redmine の書出しを見分け、種別ごとの表に分ける。製品に固有の見出しの組がそろったときだけ当てる。
const clean = (s) =>
  String(s ?? '')
    .normalize('NFKC')
    .trim();
const norm = (s) =>
  clean(s)
    .toLowerCase()
    .replace(/[\s_\-・()：:]/g, '');
const filled = (v) => clean(v) !== '';
// 製品の見出し。英語版と日本語版の名前を並べる
const PRODUCTS = [
  {
    name: 'Jira',
    heads: {
      key: ['Issue key', 'Work item key', 'Key', '課題キー', '作業項目キー', 'キー'],
      title: ['Summary', '要約'],
      type: ['Issue Type', 'Work type', '課題タイプ', '作業タイプ', '作業項目タイプ'],
      status: ['Status', 'ステータス'],
      priority: ['Priority', '優先度'],
      resolution: ['Resolution', '解決状況'],
      assignee: ['Assignee', '担当者'],
      due: ['Due date', 'Due', '期日', '期限'],
      made: ['Created', '作成日'],
      changed: ['Updated', '更新日'],
    },
    sign: ['key', 'title', 'type', 'status'],
  },
  {
    name: 'Redmine',
    heads: {
      key: ['#'],
      type: ['Tracker', 'トラッカー'],
      title: ['Subject', '題名'],
      status: ['Status', 'ステータス'],
      priority: ['Priority', '優先度'],
      assignee: ['Assignee', '担当者'],
      due: ['Due date', '期日'],
      start: ['Start date', '開始日'],
      made: ['Created', '作成日'],
      changed: ['Updated', '更新日'],
    },
    sign: ['key', 'type', 'title', 'status'],
  },
  {
    name: 'TestRail',
    heads: {
      key: ['Case ID', 'ケースID', 'ケース ID'],
      title: ['Title', 'タイトル'],
      run: ['Run ID', 'ランID', 'テストランID', '実行ID'],
      status: ['Status', 'ステータス'],
      priority: ['Priority', '優先度'],
      refs: ['References', '参照', '参照先'],
      version: ['Version', 'バージョン'],
      milestone: ['Milestone', 'マイルストーン'],
      runName: ['Run', 'Test Run', 'ラン', 'テストラン', '実行'],
      plan: ['Plan', 'Test Plan', 'テスト計画', '計画'],
      condition: ['Run Configuration', '構成', 'テストランの構成'],
      due: ['Tested On', 'テスト日', 'テスト日時', '実施日'],
      section: ['Section', 'セクション'],
    },
    sign: ['key', 'title', 'run', 'status'],
  },
  {
    name: 'TestRail',
    heads: {
      key: ['ID'],
      title: ['Title', 'タイトル'],
      section: ['Section', 'セクション'],
      hierarchy: ['Section Hierarchy', 'Section Depth', 'セクション階層', 'セクションの階層', 'セクションの深さ'],
      priority: ['Priority', '優先度'],
      refs: ['References', '参照', '参照先'],
    },
    sign: ['key', 'title', 'section', 'hierarchy'],
  },
];
const TYPES = [
  ['defects', '不具合', /^(bug|defect|バグ|不具合|障害|欠陥)$/],
  [
    'requirements',
    '要求',
    /^(story|user ?story|epic|requirement|(new )?feature( request)?|ストーリー|ユーザーストーリー|エピック|要求|要件|(新)?機能)$/,
  ],
  ['issues', '課題', /^(task|sub-?task|support|issue|タスク|サブタスク|サポート|課題)$/],
];
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const NUMERIC = /^(\d{1,2})([/.-])(\d{1,2})\2(\d{4})(?:\D|$)/;
const iso = (y, m, d) => `${y.length === 2 ? `20${y}` : y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
/** 日付の列の並び。月日の順は、12を超える数がどちらにあるかで決め、決められなければ '' */
const orderOf = (cells) => {
  const l = cells.map((v) => clean(v).match(NUMERIC)).filter(Boolean);
  const day = l.some((m) => Number(m[1]) > 12);
  const month = l.some((m) => Number(m[3]) > 12);
  return day === month ? '' : day ? 'dmy' : 'mdy';
};
const dateText = (v, order) => {
  const s = clean(v);
  const w =
    s.match(/^(\d{1,2})[/ -]([A-Za-z]{3})[a-z]*[/ -](\d{4}|\d{2})(?:\D|$)/) || s.match(/^(\d{1,2})\/(\d{1,2})月\/(\d{4}|\d{2})(?:\D|$)/);
  if (w) {
    const m = /^\d+$/.test(w[2]) ? Number(w[2]) : MONTHS.indexOf(w[2].toLowerCase()) + 1;
    return m ? iso(w[3], m, w[1]) : v;
  }
  const n = s.match(NUMERIC);
  return n && order ? iso(n[4], order === 'dmy' ? n[3] : n[1], order === 'dmy' ? n[1] : n[3]) : v;
};
const locate = (row, p) => {
  const h = row.map(norm);
  const at = Object.fromEntries(
    Object.entries(p.heads)
      .map(([k, names]) => [k, names.map((n) => h.indexOf(norm(n))).find((j) => j >= 0)])
      .filter(([, j]) => j !== undefined),
  );
  return p.sign.every((k) => at[k] !== undefined) ? at : null;
};
const pick = (at, map) =>
  Object.fromEntries(
    Object.entries(map)
      .filter(([, k]) => at[k] !== undefined)
      .map(([c, k]) => [c, at[k]]),
  );
const VERSION = /(?:^|[^\p{L}\p{N}.])(?!(?:19|20)\d\d\.)((?:v(?:er(?:sion)?)?\.? ?)?\d+(?:\.\d+)+(?:-[a-z0-9.]+)?|v\d+)(?![\p{L}\p{N}])/iu;
/** Version の列が空のランの書出しから、対象版の候補を1つ探す。マイルストーンはそのまま、ランと計画の名前は版らしい部分だけを使う。行によって違えば候補にしない。 */
const versionHint = (body, at, head) => {
  for (const k of at.version !== undefined && body.some(({ r }) => filled(r[at.version])) ? [] : ['milestone', 'runName', 'plan']) {
    if (at[k] === undefined) continue;
    const values = [...new Set(body.map(({ r }) => clean(r[at[k]])))];
    const found = [...new Set(values.map((v) => (k === 'milestone' ? v : (v.match(VERSION)?.[1] ?? ''))))];
    if (found.length === 1 && found[0]) return { value: found[0], from: `${head[at[k]]}「${values[0]}」` };
    if (found.some(filled)) return null;
  }
  return null;
};
/** 製品の書出しなら、取込み先ごとの表 [{ part, rows, nos, guess }] を返す。違えば null。nos は元の表の行番号。 */
export function productTables(rows, nos = rows.map((_, i) => i + 1)) {
  for (const p of PRODUCTS) {
    const headerRow = rows.slice(0, 5).findIndex((r) => locate(r, p));
    if (headerRow < 0) continue;
    const at = locate(rows[headerRow], p);
    const dates = ['due', 'start', 'made', 'changed'].map((k) => at[k]).filter((j) => j !== undefined);
    const order = orderOf(rows.slice(headerRow + 1).flatMap((r) => dates.map((j) => r[j])));
    // 手順を1行ずつ書き出した TestRail の表では、2つ目以降の手順の行に番号と件名がない
    const body = rows
      .map((r, i) => ({ r: r.map((v, j) => (dates.includes(j) ? dateText(v, order) : v)), no: nos[i], i }))
      .filter(({ r, i }) => i > headerRow && (filled(r[at.key]) || filled(r[at.title])));
    const head = rows[headerRow];
    const table = (part, list, target, mapping, more = {}) => ({
      part: `${p.name} ${part}`,
      rows: [head, ...list.map((x) => x.r)],
      nos: [nos[headerRow], ...list.map((x) => x.no)],
      guess: { headerRow: 0, target, mapping, product: p.name, ...more },
    });
    if (p.name === 'TestRail') {
      // すべて空の列は対応付けず、画面で対象版と条件を入れてもらう
      const used = Object.fromEntries(
        Object.entries(at).filter(([k, j]) => !['version', 'condition', 'refs'].includes(k) || body.some(({ r }) => filled(r[j]))),
      );
      const tests = table(
        '必須試験',
        body,
        'requiredTests',
        pick(used, { testId: 'key', title: 'title', reqId: 'refs', condition: 'condition', critical: 'priority' }),
      );
      if (at.run === undefined) return [tests];
      const hint = versionHint(body, at, head);
      return [
        table(
          '試験結果',
          body,
          'testResults',
          pick(used, { testId: 'key', status: 'status', runId: 'run', version: 'version', condition: 'condition', at: 'due' }),
          hint ? { hint } : {},
        ),
        tests,
      ];
    }
    const MAPS = {
      defects: { id: 'key', title: 'title', severity: 'priority', status: 'status', closedAs: 'resolution' },
      requirements: { id: 'key', text: 'title', critical: 'priority' },
      issues: { id: 'key', title: 'title', kind: 'type', owner: 'assignee', due: 'due', status: 'status' },
    };
    const kind = ({ r }) => TYPES.find(([, , re]) => re.test(clean(r[at.type]).toLowerCase()))?.[0];
    const out = TYPES.map(([t, label]) => [t, label, body.filter((x) => kind(x) === t)])
      .filter(([, , l]) => l.length)
      .map(([t, label, l]) => table(label, l, t, pick(at, MAPS[t])));
    const rest = body.filter((x) => !kind(x));
    // 知らない種別は取込み先を決めず、人に選んでもらう
    if (rest.length)
      out.push(
        table(
          `ほかの種別（${[...new Set(rest.map(({ r }) => clean(r[at.type]) || '空欄'))].slice(0, 5).join('、')}）`,
          rest,
          '',
          {},
          { rivals: [] },
        ),
      );
    return out.length ? out : null;
  }
  return null;
}
