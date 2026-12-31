package io.github.magarin.foldmirror;

import android.app.Activity;
import android.os.Bundle;
import android.view.MotionEvent;
import android.view.View;
import android.widget.EditText;
import android.widget.LinearLayout;

/** E2E テスト専用：操作が届いたことを記録する画面。ランチャーには出さない。 */
public class TestTargetActivity extends Activity {
    static volatile float touchX = -1;
    static volatile float touchY = -1;
    EditText input;

    @Override
    protected void onCreate(Bundle state) {
        super.onCreate(state);
        LinearLayout root = new LinearLayout(this);
        root.setOrientation(LinearLayout.VERTICAL);
        root.setPadding(0, 120, 0, 0);
        input = new EditText(this);
        root.addView(input);
        View area = new View(this);
        area.setOnTouchListener((view, event) -> {
            if (event.getActionMasked() == MotionEvent.ACTION_DOWN) {
                touchY = event.getRawY();
                touchX = event.getRawX();
            }
            return true;
        });
        root.addView(area, new LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, 0, 1));
        setContentView(root);
    }
}
