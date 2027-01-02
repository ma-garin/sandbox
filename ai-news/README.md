# AI-News

Claudeが選んで書く自分専用の朝刊を、Galaxy Z Fold8 Ultraで読むAndroidアプリ。閉じると1ページ、開くと見開き2ページ。

- 紙面: `assets/issue.html`（1日分。発行日は `<meta name="issue">`）
- ウィジェット: ホーム画面に見出しを表示する（`Widget.java`）。大きさで2〜5本、タップでその記事を開く
- 更新: 起動時に `https://ma-garin.github.io/ai-news/issue.html` を見て、発行日が新しければ差し替える。圏外・未配信なら手元の号を表示する
- 作成: pushすると GitHub Actions が単体試験、APK作成、エミュレーター試験を行い、`claude/mincho-dist` ブランチに置く
- 書体: Zen Kaku Gothic New、BIZ UDPMincho（どちらも SIL OFL 1.1。ビルド時に取得）
- 内部ID: アプリIDは旧名のまま `jp.magarin.mincho`（上書き更新を保つため）
