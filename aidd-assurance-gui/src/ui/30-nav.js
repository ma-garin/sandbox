const NAV = [
  [
    '概況',
    [
      ['dash', '経営ダッシュボード'],
      ['pmo', 'PMOエージェント'],
    ],
  ],
  [
    '判定',
    [
      ['diag', 'プロジェクト診断'],
      ['spec', '要求仕様レビュー'],
      ['audit', 'AIテスト監査'],
      ['gates', 'AI品質ゲート'],
      ['release', 'リリース判定支援'],
    ],
  ],
  [
    '統制',
    [
      ['guard', 'ガードレール管理'],
      ['harness', 'ハーネス診断'],
      ['vendor', '協力会社管理'],
    ],
  ],
  [
    '管理',
    [
      ['metrics', 'メトリクス管理'],
      ['risk', 'リスク予測'],
      ['skill', 'スキルマネジメント'],
      ['knowledge', 'ナレッジ管理'],
    ],
  ],
  [
    '作業',
    [
      ['findings', '指摘一覧'],
      ['import', '取込み'],
      ['data', '案件データ'],
      ['report', '報告書'],
    ],
  ],
];
const titleOf = (v) => NAV.flatMap(([, l]) => l).find(([k]) => k === v)?.[1];

// 本文へ移動するリンク。描き直しの外に置き、最初の Tab で出る。ハッシュは画面の切替えに使うので変えない
// macOS の Safari は、設定を変えないと a と button を Tab で通らないので、tabindex を付けた要素にする
const skip = document.createElement('div');
skip.className = 'skip';
skip.tabIndex = 0;
skip.setAttribute('role', 'link');
skip.textContent = '本文へ移動';
const skipTo = (e) => {
  if (e.type === 'keydown' && e.key !== 'Enter') return;
  e.preventDefault();
  document.getElementById('main')?.focus();
};
skip.addEventListener('click', skipTo);
skip.addEventListener('keydown', skipTo);
document.body.prepend(skip);
