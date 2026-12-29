# 利用者向け手引き

画面の「使い方と復旧」にも同じ内容がある。用語は [GLOSSARY.md](GLOSSARY.md) と画面の「用語一覧」を参照。

## 手順

1. `index.html` をブラウザで開く。
2. 「取込み」で資料を読み込むか、「案件データ」で入力する。
3. 各画面で判定と根拠を確かめ、「指摘一覧」で担当と期限を決める。
4. 「品質特性の網羅表」で、必須試験に品質特性と技法を付け、空白を確かめる。CSV・Excelの「品質特性」「試験技法」の列からも取り込める。要らない欄は理由を付けて「不要」と申告する。
5. 「AI指針との対応表」で、項目ごとの充足・未確認・対象外を確かめる。法的な適合は保証しない。版・公表日・確かめた日・参照先と、EU AI Act の適用時期も同じ画面に出る。2026年12月29日の確認は検索結果の抜粋によるもので、原典の本文とは照合していないため、使う前に原典で確認する。
6. 「報告書」で言語（日本語・英語）、章の選択と順、表紙、社名、宛先、作成者を設定し、Word・Markdown・PDF（印刷）で出力する。設定は案件ごとに保存する。英語版でも利用者が入力した文は原文のまま残る。
7. 区切りごとに「案件データ」の「一括の控えを書き出す」で、全案件・事例・設定を1つのファイルに残す。1案件だけを渡すときは「案件データを書き出す」を使う。

画面と報告書のプレビューで下線（点線）の付いた記号と言葉は、クリックするか、Tabで移ってEnterを押すと説明が出る。ボタン・選択肢・入力欄の見出しなど、押すと別の働きをする部品の中の用語は、その部品の前にある「?」の付いたボタンで説明が出る（同じ画面では用語ごとに1か所）。Escで閉じる。印刷と書き出しには出ない。

## 復旧手順

### 保存できないと出たとき

1. 画面を閉じずに「一括の控えを書き出す」を押し、全案件・事例・設定を1つのファイルに残す。
2. ブラウザの保存容量と、プライベートウィンドウでないことを確かめる。
3. 通常のウィンドウで開き直し、「案件データ」の「一括の控えから戻す」でそのファイルを選ぶ。

### データが消えたとき

1. 「案件データ」に「読めなかった保存データ」があれば「保存する」で退避する。
2. 一括の控えがあれば、「案件データ」の「一括の控えから戻す」で選ぶ。いまの案件と事例は、控えの内容に置き換わる。
3. 案件ごとに書き出したJSONは、「取込み」で読み込む。
4. どちらもなければ、元の資料から取り込み直す。ブラウザから消えたデータは戻せない。

### 画面が開かないとき

1. 同じブラウザで再読込する。「画面を開けない」と出たら、「保存データを書き出す」を押すと、一括の控えがファイルに残る。
2. `index.html` を配布元から取り直し、同じ名前で同じ場所に置いて、同じブラウザで開く。保存データは消えない。
3. まだ開かないときは、そのページを開いたまま、開発者ツールのコンソールに下の「取り出すための文」を貼り付けて実行する。一括の控えがファイルに残る。
4. 別のブラウザで `index.html` を開き、「案件データ」の「一括の控えから戻す」でそのファイルを選ぶ。
5. それでも直らないときは、ブラウザの保存データを消さずに問い合わせる。

取り出すための文（保存先を読むだけで、中身は変えない。画面の「使い方と復旧」にも同じ文がある）:

```js
(async () => {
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
})();
```

## 問合せ先

既定は、このツールのリポジトリの Issues。画面の「使い方と復旧」の問合せ先の欄で変えられる（ブラウザごとに保存）。
