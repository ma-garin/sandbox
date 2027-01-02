package jp.magarin.mincho;

import com.sun.net.httpserver.HttpServer;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Paths;

public class IssueTest {
    static int n;
    static void ok(boolean b, String name) { if (!b) throw new AssertionError(name); n++; }
    static String page(String d) { return "<html><meta name=\"issue\" content=\"" + d + "\"><section id=\"front\">朝</section></html>"; }
    static boolean fails(String url) { try { Issue.fetch(url); return false; } catch (java.io.IOException e) { return true; } }

    public static void main(String[] a) throws Exception {
        String bundled = new String(Files.readAllBytes(Paths.get(a[0])), StandardCharsets.UTF_8);
        ok(Issue.date(bundled).matches("\\d{4}-\\d{2}-\\d{2}"), "同梱の号に日付がある");
        ok(Issue.newer(page("2099-01-01"), bundled), "新しい号に替わる");
        ok(!Issue.newer(bundled, bundled), "同じ号では替わらない");
        ok(!Issue.newer(page("2000-01-01"), bundled), "古い号に戻らない");
        ok(!Issue.newer("<html>404</html>", bundled), "エラーページを載せない");
        ok(!Issue.newer(page("2099-01-01").replace("</html>", ""), bundled), "途中で切れた号を載せない");
        ok(!Issue.newer("", bundled) && Issue.newer(bundled, ""), "保存が無いとき");
        java.util.List<Issue.Head> h = Issue.heads(bundled);
        ok(h.size() == 5, "見出しが5本取れる");
        ok(h.get(0).id.equals("iran") && h.get(0).title.equals("中東、ふたたび戦火") && !h.get(0).urgent, "先頭の見出し");
        ok(h.stream().filter(x -> x.urgent).count() == 1, "要対応は1件");
        ok(Issue.heads(page("2099-01-01")).isEmpty(), "目次が無い号でも落ちない");
        HttpServer s = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        byte[] good = page("2099-01-01").getBytes(StandardCharsets.UTF_8);
        s.createContext("/good", x -> { x.sendResponseHeaders(200, good.length); x.getResponseBody().write(good); x.close(); });
        s.createContext("/none", x -> { x.sendResponseHeaders(404, -1); x.close(); });
        s.createContext("/big", x -> { try { x.sendResponseHeaders(200, 0); for (int i = 0; i < 40; i++) x.getResponseBody().write(new byte[100000]); } catch (java.io.IOException e) { } finally { x.close(); } });
        s.start();
        String b = "http://127.0.0.1:" + s.getAddress().getPort();
        ok(Issue.fetch(b + "/good").equals(page("2099-01-01")), "取得できる");
        ok(fails(b + "/none"), "404は失敗扱い");
        ok(fails(b + "/big"), "大きすぎる応答は捨てる");
        s.stop(0);
        System.out.println("IssueTest: " + n + " passed");
    }
}
