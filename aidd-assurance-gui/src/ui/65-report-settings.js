// 報告書の設定の操作。ACT と FORM の定義より後に置く。
Object.assign(ACT, {
  chapterToggle: (id) => saveChapters(chapters().map((c) => (c.id === id ? { ...c, on: c.on === false } : c))),
  chapterUp: (id) => {
    const l = chapters();
    const i = l.findIndex((c) => c.id === id);
    if (i > 0) saveChapters(l.map((c, j) => (j === i - 1 ? l[i] : j === i ? l[i - 1] : c)));
  },
});
FORM.reportSettings = (d) =>
  saveSettings(
    {
      lang: d.get('lang') === 'en' ? 'en' : 'ja',
      cover: d.get('cover') === 'on',
      ...Object.fromEntries(['company', 'recipient', 'author'].map((k) => [k, String(d.get(k) || '').trim()])),
    },
    '報告書の設定を保存した。',
  );
