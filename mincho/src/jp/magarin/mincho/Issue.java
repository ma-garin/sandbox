package jp.magarin.mincho;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/** 1日分の紙面（HTML）の判定と取得。Android に依存しないので JVM だけで試験できる。 */
final class Issue {
    static final int MAX_BYTES = 2_000_000;
    private static final Pattern DATE =
            Pattern.compile("<meta name=\"issue\" content=\"(\\d{4}-\\d{2}-\\d{2})\">");

    private Issue() {}

    /** 発行日。紙面として読めないものは空文字を返す。 */
    static String date(String html) {
        if (html == null || !html.contains("id=\"front\"") || !html.contains("</html>")) return "";
        Matcher m = DATE.matcher(html);
        return m.find() ? m.group(1) : "";
    }

    static boolean newer(String candidate, String current) {
        return date(candidate).compareTo(date(current)) > 0;
    }

    static String read(InputStream in) throws IOException {
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        byte[] b = new byte[16384];
        for (int n; (n = in.read(b)) > 0; ) {
            out.write(b, 0, n);
            if (out.size() > MAX_BYTES) throw new IOException("too large");
        }
        return new String(out.toByteArray(), StandardCharsets.UTF_8);
    }

    static String fetch(String url) throws IOException {
        HttpURLConnection c = (HttpURLConnection) new URL(url).openConnection();
        c.setConnectTimeout(8000);
        c.setReadTimeout(12000);
        c.setInstanceFollowRedirects(false);
        try {
            if (c.getResponseCode() != 200) throw new IOException("HTTP " + c.getResponseCode());
            try (InputStream in = c.getInputStream()) {
                return read(in);
            }
        } finally {
            c.disconnect();
        }
    }
}
