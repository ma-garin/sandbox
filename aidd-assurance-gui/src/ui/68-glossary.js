// 用語の説明。画面の専門の記号と言葉を、クリックかフォーカス＋Enterの1操作で読めるようにする。
const TERMS = [
  [
    'G0〜G5',
    /G[0-5][ab]?/,
    '関門（品質ゲート）の番号。G0は利用開始前、G1は実装着手前、G2は変更取込み前、G3は元請出荷前、G4aは契約上の検収、G4bは本番変更、G5は安定化・終結。',
  ],
  ['RL-番号', /RL-\d+/, 'リリース判定の出荷条件の番号。'],
  ['L0〜L3', /L[0-3](?![0-9A-Za-z])/, 'AIに許す操作の範囲。L0は参照・提案、数字が大きいほど強い操作になり、L3は人が管理する本番の操作。'],
  ['規則の番号', /(?:TA|SC|GR|RP|ME|VN|SK|GT|RV|DG|HN|PM)-\d+/, '所見を出した判定規則の番号。'],
  ['ハーネス', /ハーネス/, 'AIを動かすときの権限、隔離、上限、記録、停止などの仕組み一式。'],
  ['ガードレール', /ガードレール/, 'AIに許すツール・操作・送信先などの制限と、その強制の仕組み。'],
  ['関門', /関門|品質ゲート/, '次の作業へ進む前に条件を確かめる節目。'],
  ['必須試験', /必須試験/, '合格しなければ出荷できないと、実行の前に決めた試験。'],
  ['残留リスク', /残留リスク/, '対策のあとも残り、受容者と期限を決めて受け入れるリスク。'],
  ['切戻し', /切戻し/, '変更を取りやめて、前の版に戻すこと。'],
  ['遮断試験', /遮断試験/, '禁止した操作が実際に止まることを確かめる試験。'],
  ['欠陥注入', /欠陥注入|意図的な誤り/, 'わざと誤りを入れ、試験が失敗することを確かめる方法。'],
  ['独立レビュー', /独立レビュー/, '作成者以外の人による審査。'],
  ['同値分割', /同値分割/, '同じ扱いになる入力をまとめ、代表の値で試す技法。'],
  ['境界値分析', /境界値分析/, '扱いが変わる境目とその前後の値で試す技法。'],
  ['デシジョンテーブル', /デシジョンテーブル/, '条件の組合せと結果を表にして試す技法。'],
  ['状態遷移', /状態遷移/, '状態と、状態を変える出来事をたどって試す技法。'],
  ['経験ベース', /経験ベース/, '過去の経験から誤りが出やすい所を狙う技法。'],
  ['ISO/IEC 25010', /ISO\/IEC 25010(?::2023)?/, 'ソフトウェアと製品の品質特性を定める国際規格。'],
  ['P90', /P90/, '値を小さい順に並べて、下から90%の位置の値。'],
  ['ROI', /ROI/, '投資対効果。増やした費用に対して、得られた利益の割合。'],
  ['識別値', /識別値/, '配布物の中身が同じかを照合するための値（ハッシュ値など）。'],
  ['確定版', /確定版/, '承認者が確定した時点の必須試験の一覧。'],
];
const TERM_RE = new RegExp(TERMS.map(([, re]) => re.source).join('|'), 'g');
const explain = (word) => TERMS.find(([, re]) => new RegExp(`^(?:${re.source})$`).test(word));
const NEVER = 'abbr,.terms,.termhelp';
// 押すと別の働きをする部品。中の用語は印にせず、部品のすぐ前に説明のボタンを置く
const CONTROL = 'button,a,label,select,textarea,summary';
const BLOCK = 'main,.card,article,.fold>div,details>div';
const wordDef = new Map();
const defOf = (w) => {
  if (!wordDef.has(w)) wordDef.set(w, explain(w));
  return wordDef.get(w);
};
const narrow = window.matchMedia('(max-width: 700px)');
// 配置の計算を待たずに見えるかを調べる。古いブラウザは、この機能がないので配置から調べる
const shownNow = (e) => (e.checkVisibility ? e.checkVisibility() : e.getClientRects().length > 0);
const visible = (e) => !e.closest('details:not([open]) > :not(summary)') && shownNow(e);
// 説明のボタンを置く場所。[目印の部品, その前か後か]
const spotOf = (c) => {
  if (c.closest('nav')) {
    let a = c;
    while (a.nextElementSibling?.matches('a,.termhelp')) a = a.nextElementSibling;
    return [a.matches('.termhelp') ? a.previousElementSibling : a, 'afterend'];
  }
  let a = c;
  while (a.parentElement && a.parentElement !== root && !a.parentElement.matches(BLOCK)) a = a.parentElement;
  if (a.matches('.top')) return [root.querySelector('main .head'), 'afterend'];
  return [a, a.matches('header,.head') ? 'afterend' : 'beforebegin'];
};
// 部品の中にだけ見えている用語を選び、場所ごとにまとめる。本文に印があれば、そこで読めるので置かない。メニューは本文が隠れても使うので別に数える
const helpsOf = (held) => {
  const by = new Map();
  for (const e of root.querySelectorAll('main abbr.term')) {
    const d = defOf(e.textContent);
    by.set(d, [...(by.get(d) || []), e]);
  }
  const done = { nav: new Set(), main: new Set() };
  const out = new Map();
  for (const [c, text] of held) {
    const area = c.closest('nav') ? 'nav' : 'main';
    for (const [w] of text.matchAll(TERM_RE)) {
      const d = defOf(w);
      if (done[area].has(d)) continue;
      if (area === 'main' && by.get(d)?.some(visible)) {
        done[area].add(d);
        continue;
      }
      if (area === 'main' && !visible(c)) continue;
      done[area].add(d);
      const [at, where] = spotOf(c);
      const old = out.get(at) || { at, where, fold: at.matches('details'), area, words: [] };
      out.set(at, { ...old, words: [...old.words, d[0].includes(w) ? d[0] : w] });
    }
  }
  return [...out.values()];
};
let helps = [];
const openAt = new WeakMap();
const placeHelps = (held) => {
  const next = helpsOf(held).map((x) => {
    const sig = x.words.join('|');
    const old = helps.find((h) => h.at === x.at && h.sig === sig && h.el.isConnected);
    if (old) return old;
    const el = document.createElement('div');
    el.className = `termhelp noprint${x.fold ? ' on-fold' : ''}`;
    el.innerHTML = fmt(
      x.words.map(
        (w) =>
          html`<button type="button" id="th-${x.area}-${TERMS.findIndex(([name, re]) => name === w || new RegExp(`^(?:${re.source})$`).test(w))}" data-term="${w}" aria-label="「${w}」の説明"><i aria-hidden="true">?</i>${w}</button>`,
      ),
    );
    return { ...x, sig, el };
  });
  for (const h of helps) if (!next.includes(h)) h.el.remove();
  for (const h of next) if (!h.el.isConnected) h.at.insertAdjacentElement(h.where, h.el);
  helps = next;
};
const mark = () => {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const found = [];
  const held = [];
  while (walker.nextNode()) {
    const node = walker.currentNode;
    if (node.nodeValue.search(TERM_RE) < 0 || node.parentElement.closest(NEVER)) continue;
    const c = node.parentElement.closest(CONTROL);
    if (c) held.push([c, node.nodeValue]);
    else found.push(node);
  }
  const first = new Set();
  for (const node of found) {
    const text = node.nodeValue;
    const out = document.createDocumentFragment();
    const paper = node.parentElement.closest('.paper');
    let at = 0;
    for (const m of text.matchAll(TERM_RE)) {
      out.append(text.slice(at, m.index));
      const e = document.createElement('abbr');
      e.className = 'term';
      // 報告書は用語が多いので、Tab で止まるのは用語ごとに最初の1か所だけにする。ほかの所もクリックでは読める
      e.tabIndex = paper && first.has(defOf(m[0])) ? -1 : 0;
      if (paper) first.add(defOf(m[0]));
      e.textContent = m[0];
      out.append(e);
      at = m.index + m[0].length;
    }
    out.append(text.slice(at));
    node.replaceWith(out);
  }
  for (const e of root.querySelectorAll('main input:not([type=checkbox],[type=radio],[type=file],[type=date])')) {
    const text = e.value || e.placeholder;
    if (text.search(TERM_RE) >= 0) held.push([e, text]);
  }
  // 狭い画面の表は、見出しの行を隠して各行に見出しの語を出す
  if (narrow.matches) for (const e of root.querySelectorAll('main .stack thead abbr.term')) held.push([e.closest('table'), e.textContent]);
  placeHelps(held);
  root.querySelectorAll('details').forEach((d) => openAt.set(d, d.open));
  termWatch.takeRecords();
};
const pop = document.createElement('div');
pop.id = 'termpop';
pop.setAttribute('role', 'status');
pop.hidden = true;
document.body.append(pop);
const showTerm = (e) => {
  const t = e.target.closest?.('abbr.term,[data-term]');
  if (!t) {
    pop.hidden = true;
    return;
  }
  const word = t.dataset.term || t.textContent;
  const [name, , text] = TERMS.find(([k]) => k === word) || explain(word);
  // 言い換えの語（品質ゲートなど）は、どの語の説明かが分かるように並べる
  const same = name.includes(word) || !/[^ -~]/.test(word);
  pop.hidden = false;
  pop.textContent = `${name}${same ? '' : `（${word}）`}: ${text}`;
};
document.addEventListener('click', showTerm);
document.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && e.target.matches?.('abbr.term')) showTerm(e);
  if (e.key === 'Escape') pop.hidden = true;
});
window.addEventListener('hashchange', () => (pop.hidden = true));
const termWatch = new MutationObserver(mark);
termWatch.observe(root, { childList: true, subtree: true });
// 開閉や画面の幅で見える用語が変わったら、置き直す
root.addEventListener('toggle', (e) => openAt.get(e.target) !== e.target.open && mark(), true);
narrow.addEventListener('change', mark);

const CONTACT_KEY = `${KEY}:contact`;
const CONTACT_DEFAULT = 'このツールのリポジトリの Issues';
const contact = () => readPref(CONTACT_KEY) || CONTACT_DEFAULT;
const STEPS = [
  '「取込み」で資料を読み込むか、「案件データ」で入力する。',
  '各画面で判定と根拠を確かめ、「指摘一覧」で担当と期限を決める。',
  '「品質特性の網羅表」と「AI指針との対応表」で、抜けを確かめる。',
  '「報告書」で言語と章を選び、Word・Markdown・PDFで出力する。',
  '区切りごとに「案件データ」の「一括の控えを書き出す」で、全案件・事例・設定を1つのファイルに残す。',
];
// 画面が開かないときに、保存先から一括の控えを作る。コンソールに貼り付けても動くように、画面のほかの処理を使わない
const rescue = async () => {
  const ask = (r) =>
    new Promise((ok, ng) => {
      r.onsuccess = () => ok(r.result);
      r.onerror = () => ng(r.error);
      r.onupgradeneeded = () => r.transaction.abort(); // 保存先がなければ、作らずに終える
    });
  const own = Object.entries(localStorage).filter(([k]) => k.startsWith('aiddAssurance:') && !/:state(:undo)?$/.test(k));
  let { rev, ...state } = JSON.parse(localStorage.getItem('aiddAssurance:state')) || {};
  if (!state.projects) {
    const db = await ask(indexedDB.open('aiddAssurance'));
    const get = (s, k) => ask(db.transaction(s).objectStore(s).get(k));
    const { now } = await get('meta', 'main');
    const item = async (k) => JSON.parse(await get('items', k));
    state = { ...now.rest, projects: await Promise.all(now.projects.map(item)), cases: await item(now.cases) };
  }
  const body = JSON.stringify({ state, settings: Object.fromEntries(own) });
  let h = 0x811c9dc5;
  for (let i = 0; i < body.length; i += 1) h = Math.imul(h ^ body.charCodeAt(i), 0x01000193);
  const mark = `${(h >>> 0).toString(16).padStart(8, '0')}-${body.length}`;
  const text = `{"schema":"aidd-backup/1","savedAt":"${new Date().toLocaleString('ja-JP')}","mark":"${mark}","body":${body}}`;
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
  a.download = 'aidd-backup.json';
  a.click();
};
ACT.rescue = () =>
  rescue().catch((e) => {
    root.querySelector('[data-rescue]').textContent =
      `保存データを読めない。ブラウザの保存データは消さずに問い合わせる。詳細: ${e.message}`;
  });
const RECOVERY = [
  [
    '保存できないと出たとき',
    [
      '画面を閉じずに「一括の控えを書き出す」を押し、全案件・事例・設定を1つのファイルに残す。',
      'ブラウザの保存容量と、プライベートウィンドウでないことを確かめる。',
      '通常のウィンドウで開き直し、「案件データ」の「一括の控えから戻す」でそのファイルを選ぶ。',
    ],
  ],
  [
    'データが消えたとき',
    [
      '「案件データ」に「読めなかった保存データ」があれば「保存する」で退避する。',
      '一括の控えがあれば、「案件データ」の「一括の控えから戻す」で選ぶ。いまの案件と事例は、控えの内容に置き換わる。',
      '案件ごとに書き出したJSONは、「取込み」で読み込む。',
      'どちらもなければ、元の資料から取り込み直す。ブラウザから消えたデータは戻せない。',
    ],
  ],
  [
    '画面が開かないとき',
    [
      '同じブラウザで再読込する。「画面を開けない」と出たら、「保存データを書き出す」を押すと、一括の控えがファイルに残る。',
      'index.html を配布元から取り直し、同じ名前で同じ場所に置いて、同じブラウザで開く。保存データは消えない。',
      'まだ開かないときは、そのページを開いたまま、開発者ツールのコンソールに下の「取り出すための文」を貼り付けて実行する。一括の控えがファイルに残る。',
      '別のブラウザで index.html を開き、「案件データ」の「一括の控えから戻す」でそのファイルを選ぶ。',
      'それでも直らないときは、ブラウザの保存データを消さずに問い合わせる。',
    ],
  ],
];
NAV.find(([g]) => g === '作業')[1].push(['glossary', '用語一覧'], ['help', '使い方と復旧']);
V.glossary = () =>
  card(
    '用語一覧',
    html`<div class="terms">${table(
      ['用語', '説明'],
      TERMS.map(([name, , text]) => [name, text]),
    )}</div>`,
  );
V.help = () =>
  html`${card('手順', html`<ol>${STEPS.map((s) => html`<li>${s}</li>`)}</ol>${btn('go', '用語一覧を開く', { arg: 'glossary' })}`)}
  ${RECOVERY.map(([title, steps]) => card(title, html`<ol data-recovery>${steps.map((s) => html`<li>${s}</li>`)}</ol>`))}
  ${card('取り出すための文', html`<textarea id="rescue-code" rows="8" readonly aria-label="取り出すための文">${`(${rescue})();`}</textarea>`, { lead: '「画面が開かないとき」に使う。保存先を読むだけで、中身は変えない。同じ文は手引き（docs/MANUAL.md）にもある。' })}
  ${card('問合せ先', html`<p data-testid="contact">${contact()}</p><form data-form="contact" class="ask"><input name="contact" id="ct" aria-label="問合せ先" placeholder="${CONTACT_DEFAULT}"><button class="tonal">問合せ先を変える</button></form>`, { lead: '空欄で保存すると既定に戻る。' })}`;
FORM.contact = (d) => {
  if (writePref(CONTACT_KEY, String(d.get('contact') || '').trim())) say('問合せ先を保存した。');
  else say('この環境では問合せ先を端末に残せないため、開き直すと既定に戻る。', 'warn');
};
