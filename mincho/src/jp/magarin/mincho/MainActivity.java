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
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;

/** 紙面を表示し、開いたときに新しい号があれば差し替える。 */
public class MainActivity extends Activity {
    private static final String BASE = "https://ma-garin.github.io/mincho/";
    private static final long INTERVAL_MS = 10 * 60 * 1000;
    private static final String FONT_CSS =
            face("BIZ UDPMincho", "400", "body-ja", "") + face("BIZ UDPMincho", "400", "body-la", LATIN())
            + face("Shippori Mincho B1", "800", "head-ja", "") + face("Shippori Mincho B1", "800", "head-la", LATIN());

    private WebView web;
    private volatile String shown = "";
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

        String bundled = open("issue.html", true);
        String saved = open("issue.html", false);
        show(Issue.newer(saved, bundled) ? saved : bundled);
    }

    @Override
    protected void onResume() {
        super.onResume();
        long now = SystemClock.elapsedRealtime();
        if (checking || now - lastCheck < INTERVAL_MS) return;
        checking = true;
        lastCheck = now;
        new Thread(this::check).start();
    }

    private void check() {
        String html = null;
        try {
            String got = Issue.fetch(BASE + "issue.html");
            if (Issue.newer(got, shown)) {
                save(got);
                html = got;
            }
        } catch (IOException ignored) {
            // 圏外や未配信のときは、手元の号をそのまま見せる
        }
        final String next = html;
        runOnUiThread(() -> {
            checking = false;
            if (next != null && !isDestroyed()) show(next);
        });
    }

    private void show(String html) {
        shown = html;
        web.loadDataWithBaseURL(BASE, html, "text/html", "utf-8", null);
    }

    private String open(String name, boolean bundled) {
        try (InputStream in = bundled ? getAssets().open(name) : new FileInputStream(new File(getFilesDir(), name))) {
            return Issue.read(in);
        } catch (IOException e) {
            return "";
        }
    }

    private void save(String html) throws IOException {
        File tmp = new File(getFilesDir(), "issue.tmp");
        try (FileOutputStream out = new FileOutputStream(tmp)) {
            out.write(html.getBytes(StandardCharsets.UTF_8));
        }
        if (!tmp.renameTo(new File(getFilesDir(), "issue.html"))) throw new IOException("rename");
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
