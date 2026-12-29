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
const SKIP = 'abbr,button,a,label,select,option,textarea,summary,.paper,.toast,.terms';
const mark = () => {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const found = [];
  while (walker.nextNode()) {
    const node = walker.currentNode;
    if (node.nodeValue.search(TERM_RE) >= 0 && !node.parentElement.closest(SKIP)) found.push(node);
  }
  for (const node of found) {
    const text = node.nodeValue;
    const out = document.createDocumentFragment();
    let at = 0;
    for (const m of text.matchAll(TERM_RE)) {
      out.append(text.slice(at, m.index));
      const e = document.createElement('abbr');
      e.className = 'term';
      e.tabIndex = 0;
      e.textContent = m[0];
      out.append(e);
      at = m.index + m[0].length;
    }
    out.append(text.slice(at));
    node.replaceWith(out);
  }
};
const pop = document.createElement('div');
pop.id = 'termpop';
pop.setAttribute('role', 'status');
pop.hidden = true;
document.body.append(pop);
const showTerm = (e) => {
  const t = e.target.closest?.('abbr.term');
  if (!t) {
    pop.hidden = true;
    return;
  }
  const [name, , text] = explain(t.textContent);
  pop.textContent = `${name}: ${text}`;
  pop.hidden = false;
};
document.addEventListener('click', showTerm);
document.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && e.target.matches?.('abbr.term')) showTerm(e);
  if (e.key === 'Escape') pop.hidden = true;
});
window.addEventListener('hashchange', () => (pop.hidden = true));
new MutationObserver(mark).observe(root, { childList: true, subtree: true });

const CONTACT_KEY = `${KEY}:contact`;
const CONTACT_DEFAULT = 'このツールのリポジトリの Issues';
const contact = () => {
  try {
    return localStorage.getItem(CONTACT_KEY) || CONTACT_DEFAULT;
  } catch {
    return CONTACT_DEFAULT;
  }
};
const STEPS = [
  '「取込み」で資料を読み込むか、「案件データ」で入力する。',
  '各画面で判定と根拠を確かめ、「指摘一覧」で担当と期限を決める。',
  '「品質特性の網羅表」と「AI指針との対応表」で、抜けを確かめる。',
  '「報告書」で言語と章を選び、Word・Markdown・PDFで出力する。',
  '区切りごとに「案件データ」の「案件データを書き出す」でJSONを保存する。',
];
const RECOVERY = [
  [
    '保存できないと出たとき',
    [
      '画面を閉じずに「案件データを書き出す」でJSONを保存する。',
      'ブラウザの保存容量と、プライベートウィンドウでないことを確かめる。',
      '通常のウィンドウで開き直し、「取込み」でJSONを読み込む。',
    ],
  ],
  [
    'データが消えたとき',
    [
      '「案件データ」に「読めなかった保存データ」があれば「保存する」で退避する。',
      '書き出しておいたJSONを「取込み」で読み込む。',
      'JSONがなければ、元の資料から取り込み直す。ブラウザから消えたデータは戻せない。',
    ],
  ],
  [
    '画面が開かないとき',
    [
      '再読込し、直らなければ別の最新のブラウザで index.html を開く。',
      'index.html を配布元から取り直す。保存データは別の場所にあるので消えない。',
      'それでも開かないときは、開発者ツールの localStorage で aiddAssurance:state の値を控えてから問い合わせる。控える前に削除しない。',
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
  ${RECOVERY.map(([title, steps]) => card(title, html`<ol>${steps.map((s) => html`<li>${s}</li>`)}</ol>`))}
  ${card('問合せ先', html`<p data-testid="contact">${contact()}</p><form data-form="contact" class="ask"><input name="contact" id="ct" aria-label="問合せ先" placeholder="${CONTACT_DEFAULT}"><button class="tonal">問合せ先を変える</button></form>`, { lead: '空欄で保存すると既定に戻る。' })}`;
FORM.contact = (d) => {
  try {
    localStorage.setItem(CONTACT_KEY, String(d.get('contact') || '').trim());
    say('問合せ先を保存した。');
  } catch {
    say('ブラウザに保存できない。', 'bad');
  }
};
