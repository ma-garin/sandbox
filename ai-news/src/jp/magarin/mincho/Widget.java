package jp.magarin.mincho;

import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.util.SizeF;
import android.util.TypedValue;
import android.view.View;
import android.widget.RemoteViews;
import java.time.LocalDate;
import java.time.format.DateTimeFormatter;
import java.time.format.DateTimeParseException;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;

/** ホーム画面の見出し一覧。大きさに合わせて本数と詳しさを変える。 */
public class Widget extends AppWidgetProvider {
    /** 幅dp, 高さdp, 見出しの本数（0は小型）, 1なら詳しく出す（小型は日付と件数、一覧は理由） */
    private static final int[][] SIZES = {
        {110, 110, 0, 0}, {150, 110, 0, 1}, {240, 110, 2, 0}, {240, 160, 3, 0}, {240, 230, 5, 0}, {240, 330, 5, 1},
    };

    static void redraw(Context c) {
        AppWidgetManager m = AppWidgetManager.getInstance(c);
        for (int id : m.getAppWidgetIds(new ComponentName(c, Widget.class))) draw(c, m, id);
    }

    @Override
    public void onUpdate(Context c, AppWidgetManager m, int[] ids) {
        for (int id : ids) draw(c, m, id);
        Refresh.start(c);
    }

    @Override
    public void onAppWidgetOptionsChanged(Context c, AppWidgetManager m, int id, Bundle options) {
        if (Build.VERSION.SDK_INT < 31) draw(c, m, id);
    }

    @Override
    public void onDisabled(Context c) {
        Refresh.stop(c);
    }

    private static void draw(Context c, AppWidgetManager m, int id) {
        String html = Store.current(c);
        String date = date(Issue.date(html));
        List<Issue.Head> heads = Issue.heads(html);
        if (Build.VERSION.SDK_INT >= 31) {
            Map<SizeF, RemoteViews> all = new LinkedHashMap<>();
            for (int[] s : SIZES) all.put(new SizeF(s[0], s[1]), view(c, date, heads, s));
            m.updateAppWidget(id, new RemoteViews(all));
            return;
        }
        Bundle o = m.getAppWidgetOptions(id);
        int w = o.getInt(AppWidgetManager.OPTION_APPWIDGET_MIN_WIDTH), h = o.getInt(AppWidgetManager.OPTION_APPWIDGET_MAX_HEIGHT);
        int[] best = SIZES[0];
        for (int[] s : SIZES) if (s[0] <= w && s[1] <= h) best = s;
        m.updateAppWidget(id, view(c, date, heads, best));
    }

    private static RemoteViews view(Context c, String date, List<Issue.Head> heads, int[] size) {
        boolean small = size[2] == 0;
        RemoteViews v = new RemoteViews(c.getPackageName(), small ? R.layout.widget_small : R.layout.widget_list);
        v.setTextViewText(R.id.date, small && size[3] == 0 ? date.replaceAll("月(\\d+)日.*", "/$1") : date);
        v.setOnClickPendingIntent(android.R.id.background, open(c, ""));
        if (small) {
            long urgent = heads.stream().filter(h -> h.urgent).count();
            v.setTextViewText(R.id.title, heads.isEmpty() ? c.getString(R.string.empty) : heads.get(0).title);
            if (size[3] == 0) {
                v.setInt(R.id.title, "setMaxLines", 2);
                v.setTextViewTextSize(R.id.title, TypedValue.COMPLEX_UNIT_SP, 15);
            }
            v.setTextViewText(R.id.more, heads.size() < 2 ? "" : "ほか" + (heads.size() - 1) + "本" + (urgent > 0 ? "・要対応" + (size[3] == 1 ? urgent + "件" : "") : ""));
            return v;
        }
        v.removeAllViews(R.id.rows);
        for (int i = 0; i < Math.min(size[2], heads.size()); i++) {
            Issue.Head h = heads.get(i);
            RemoteViews r = new RemoteViews(c.getPackageName(), R.layout.widget_row);
            r.setTextViewText(R.id.title, h.title);
            r.setTextViewText(R.id.reason, h.reason);
            r.setViewVisibility(R.id.reason, size[3] == 1 ? View.VISIBLE : View.GONE);
            r.setViewVisibility(R.id.urgent, h.urgent ? View.VISIBLE : View.GONE);
            r.setViewVisibility(R.id.line, i == 0 ? View.INVISIBLE : View.VISIBLE);
            r.setOnClickPendingIntent(R.id.row, open(c, h.id));
            v.addView(R.id.rows, r);
        }
        return v;
    }

    private static PendingIntent open(Context c, String article) {
        Intent i = new Intent(c, MainActivity.class).setAction(Intent.ACTION_VIEW)
                .setData(Uri.fromParts("ai-news", "open-" + article, null))
                .putExtra(MainActivity.GO, article).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        return PendingIntent.getActivity(c, 0, i, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
    }

    private static String date(String iso) {
        try {
            return LocalDate.parse(iso).format(DateTimeFormatter.ofPattern("M月d日（E）", Locale.JAPANESE));
        } catch (DateTimeParseException e) {
            return "";
        }
    }
}
