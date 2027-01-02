package jp.magarin.widgethost;

import android.app.Activity;
import android.appwidget.AppWidgetHost;
import android.appwidget.AppWidgetHostView;
import android.appwidget.AppWidgetManager;
import android.content.ComponentName;
import android.os.Bundle;
import android.widget.FrameLayout;

/** ウィジェットを代表的な大きさで並べる、試験専用の画面。 */
public class Host extends Activity {
    // left, top, width, height (dp)
    static final int[][] P = {{16, 10, 170, 170}, {200, 10, 125, 125}, {16, 195, 360, 120}, {16, 330, 360, 185}, {16, 530, 360, 350}};
    AppWidgetHost host;

    @Override
    protected void onCreate(Bundle b) {
        super.onCreate(b);
        host = new AppWidgetHost(this, 7);
        host.deleteHost();
        host = new AppWidgetHost(this, 7);
        AppWidgetManager m = AppWidgetManager.getInstance(this);
        FrameLayout f = new FrameLayout(this);
        float d = getResources().getDisplayMetrics().density;
        ComponentName c = new ComponentName("jp.magarin.mincho", "jp.magarin.mincho.Widget");
        for (int[] p : P) {
            int id = host.allocateAppWidgetId();
            boolean ok = m.bindAppWidgetIdIfAllowed(id, c);
            android.util.Log.i("WIDGETHOST", "bind " + id + " " + ok);
            if (!ok) continue;
            AppWidgetHostView v = host.createView(getApplicationContext(), id, m.getAppWidgetInfo(id));
            v.setPadding(0, 0, 0, 0);
            FrameLayout.LayoutParams l = new FrameLayout.LayoutParams((int) (p[2] * d), (int) (p[3] * d));
            l.leftMargin = (int) (p[0] * d);
            l.topMargin = (int) (p[1] * d);
            f.addView(v, l);
        }
        f.setFitsSystemWindows(true);
        f.setBackgroundColor(0xff8a97a3);
        setContentView(f);
    }

    @Override protected void onStart() { super.onStart(); host.startListening(); }
    @Override protected void onStop() { super.onStop(); host.stopListening(); }
}
