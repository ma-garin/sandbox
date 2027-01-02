package jp.magarin.mincho;

import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.net.Uri;
import android.os.Bundle;
import android.os.SystemClock;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.nio.charset.StandardCharsets;

/** 紙面を表示し、開いたときに新しい号があれば差し替える。 */
public class MainActivity extends Activity {
    private static final String BASE = Store.BASE;
    /** ウィジェットから渡される、最初に開く記事の名前 */
    static final String GO = "go";
    private static final long INTERVAL_MS = 10 * 60 * 1000;
    private static final String FONT_CSS =
            face("BIZ UDPMincho", "400", "body-ja", "") + face("BIZ UDPMincho", "400", "body-la", LATIN())
            + face("Zen Kaku Gothic New", "900", "head-ja", "") + face("Zen Kaku Gothic New", "900", "head-la", LATIN());

    private WebView web;
    private volatile String shown = "";
    private String target = "";
    private long lastCheck = -INTERVAL_MS;
    private boolean checking;

    private static String LATIN() { return "unicode-range:U+0020-007E,U+00A0-00FF;"; }

    private static String face(String family, String weight, String file, String range) {
        return "@font-face{font-family:'" + family + "';font-weight:" + weight + ";font-display:block;" + range
                + "src:url(" + BASE + "f/" + file + ".woff2) format('woff2')}";
    }

    @Override
    protected void onCreate(Bundle state) {
        super.onCreate(state);
        web = new WebView(this);
        web.setBackgroundColor(getColor(R.color.paper));
        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(false);
        s.setTextZoom(100);
        web.setWebViewClient(new Client());
        setContentView(web);

        target = target(getIntent());
        show(Store.current(this));
    }

    private static String target(Intent i) {
        String g = i == null ? null : i.getStringExtra(GO);
        return g != null && g.matches("[a-z][a-z0-9-]{0,30}") ? g : "";
    }

    @Override
    protected void onNewIntent(Intent i) {
        super.onNewIntent(i);
        target = target(i);
        jump();
    }

    /** 書体の読み込みでページ割りが決まったあとに、指定の記事を開く。 */
    private void jump() {
        if (target.isEmpty()) return;
        web.evaluateJavascript("document.fonts.ready.then(()=>setTimeout(()=>{const b=document.querySelector('[data-go=\""
                + target + "\"]');if(b)b.click()},80))", null);
        target = "";
    }

    @Override
    protected void onResume() {
        super.onResume();
        String stored = Store.current(this);
        if (Issue.newer(stored, shown)) show(stored);
        long now = SystemClock.elapsedRealtime();
        if (checking || now - lastCheck < INTERVAL_MS) return;
        checking = true;
        lastCheck = now;
        new Thread(this::check).start();
    }

    private void check() {
        final boolean updated = Store.refresh(this);
        runOnUiThread(() -> {
            checking = false;
            if (updated && !isDestroyed()) show(Store.current(this));
        });
    }

    private void show(String html) {
        shown = html;
        web.loadDataWithBaseURL(BASE, html, "text/html", "utf-8", null);
    }

    /** 戻る操作は、途中のページなら1面へ、1面ならアプリを閉じる。 */
    @Override
    public void onBackPressed() {
        web.evaluateJavascript("(()=>{const v=document.getElementById('view');if(!v||v.scrollLeft<2)return 0;"
                + "v.scrollTo({left:0,behavior:'smooth'});return 1})()", r -> {
            if (!"1".equals(r)) finish();
        });
    }

    @Override
    protected void onDestroy() {
        web.destroy();
        super.onDestroy();
    }

    private final class Client extends WebViewClient {
        @Override
        public void onPageFinished(WebView v, String url) {
            jump();
        }

        @Override
        public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest r) {
            Uri u = r.getUrl();
            if ("https".equals(u.getScheme()) || "http".equals(u.getScheme())) {
                try {
                    startActivity(new Intent(Intent.ACTION_VIEW, u));
                } catch (ActivityNotFoundException ignored) {
                    // ブラウザが無い端末では何もしない
                }
            }
            return true;
        }

        /** 書体は端末内から渡し、それ以外の外部通信は紙面に許さない。 */
        @Override
        public WebResourceResponse shouldInterceptRequest(WebView v, WebResourceRequest r) {
            String u = r.getUrl().toString();
            if (u.startsWith("data:") || u.startsWith("blob:")) return null;
            if (u.startsWith("https://fonts.googleapis.com/")) {
                return new WebResourceResponse("text/css", "utf-8",
                        new ByteArrayInputStream(FONT_CSS.getBytes(StandardCharsets.UTF_8)));
            }
            if (u.matches("\\Q" + BASE + "f/\\E[a-z-]+\\.woff2")) {
                try {
                    return new WebResourceResponse("font/woff2", null,
                            getAssets().open(u.substring(BASE.length())));
                } catch (IOException ignored) {
                    // 下の空の応答を返す
                }
            }
            return new WebResourceResponse("text/plain", "utf-8", new ByteArrayInputStream(new byte[0]));
        }
    }
}
