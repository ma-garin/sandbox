package jp.magarin.mincho;

import android.content.Context;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;

/** 手元の号の読み書き。アプリとウィジェットの両方が使う。 */
final class Store {
    static final String BASE = "https://ma-garin.github.io/ai-news/";
    private static final String NAME = "issue.html";

    private Store() {}

    /** 保存した号と同梱の号のうち、新しいほう。 */
    static String current(Context c) {
        String bundled = open(c, true), saved = open(c, false);
        return Issue.newer(saved, bundled) ? saved : bundled;
    }

    /** 配信先に新しい号があれば保存する。圏外や未配信のときは手元の号を残す。 */
    static synchronized boolean refresh(Context c) {
        try {
            String got = Issue.fetch(BASE + NAME);
            if (!Issue.newer(got, current(c))) return false;
            File tmp = new File(c.getFilesDir(), "issue.tmp");
            try (FileOutputStream out = new FileOutputStream(tmp)) {
                out.write(got.getBytes(StandardCharsets.UTF_8));
            }
            if (!tmp.renameTo(new File(c.getFilesDir(), NAME))) return false;
            Widget.redraw(c);
            return true;
        } catch (IOException e) {
            return false;
        }
    }

    private static String open(Context c, boolean bundled) {
        try (InputStream in = bundled ? c.getAssets().open(NAME) : new FileInputStream(new File(c.getFilesDir(), NAME))) {
            return Issue.read(in);
        } catch (IOException e) {
            return "";
        }
    }
}
