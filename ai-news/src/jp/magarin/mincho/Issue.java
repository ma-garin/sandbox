package jp.magarin.mincho;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.List;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/** 1日分の紙面（HTML）の判定と取得。Android に依存しないので JVM だけで試験できる。 */
final class Issue {
    static final int MAX_BYTES = 2_000_000;
    private static final Pattern DATE =
            Pattern.compile("<meta name=\"issue\" content=\"(\\d{4}-\\d{2}-\\d{2})\">");

    private static final Pattern ROW = Pattern.compile(
            "<button class=\"toc\" data-go=\"([a-z][a-z0-9-]*)\"><b>([^<]+)</b><span>([^<]*)</span>");

    /** 目次の1行。 */
    static final class Head {
        final String id, title, reason;
        final boolean urgent;
        Head(String id, String title, String reason) {
            this.id = id;
            this.title = title;
            this.reason = reason;
            this.urgent = reason.contains("要対応");
        }
    }

    private Issue() {}

    /** 目次から見出しを取り出す。ウィジェットに使う。 */
    static List<Head> heads(String html) {
        List<Head> out = new ArrayList<>();
        Matcher m = ROW.matcher(html);
        while (m.find()) out.add(new Head(m.group(1), text(m.group(2)), text(m.group(3))));
        return out;
    }

    private static String text(String s) {
        return s.replace("&lt;", "<").replace("&gt;", ">").replace("&quot;", "\"").replace("&amp;", "&").trim();
    }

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
