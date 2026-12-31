package io.github.magarin.foldmirror;

import android.app.Activity;
import android.app.AlertDialog;
import android.graphics.Color;
import android.os.Bundle;
import android.view.Gravity;
import android.view.KeyEvent;
import android.view.MotionEvent;
import android.view.SurfaceHolder;
import android.view.SurfaceView;
import android.view.View;
import android.view.WindowInsets;
import android.view.WindowInsetsController;
import android.view.WindowManager;
import android.widget.Button;
import android.widget.EditText;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;

/** 操作画面：Fold8 の映像と、右側の操作ボタン。 */
public class MirrorActivity extends Activity implements SurfaceHolder.Callback {
    static final String EXTRA_HOST = "host";
    static final String EXTRA_PORT = "port";
    static final String EXTRA_AUDIO = "audio";
    static final String EXTRA_SCREEN_OFF = "screenOff";

    private FrameLayout stage;
    private SurfaceView surfaceView;
    private TextView status;
    private Button screenButton;
    private ScrcpySession session;
    private int generation;
    private int videoWidth;
    private int videoHeight;
    private boolean phoneScreenOff;

    ScrcpySession session() {
        return session;
    }

    @Override
    protected void onCreate(Bundle state) {
        super.onCreate(state);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        getWindow().setDecorFitsSystemWindows(false);

        LinearLayout root = new LinearLayout(this);
        root.setBackgroundColor(Color.BLACK);
        stage = new FrameLayout(this);
        surfaceView = new SurfaceView(this);
        stage.addView(surfaceView, new FrameLayout.LayoutParams(FrameLayout.LayoutParams.MATCH_PARENT,
                FrameLayout.LayoutParams.MATCH_PARENT, Gravity.CENTER));
        status = new TextView(this);
        status.setTextColor(Color.WHITE);
        status.setTextSize(18);
        stage.addView(status, new FrameLayout.LayoutParams(FrameLayout.LayoutParams.WRAP_CONTENT,
                FrameLayout.LayoutParams.WRAP_CONTENT, Gravity.CENTER));
        root.addView(stage, new LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.MATCH_PARENT, 1));

        LinearLayout bar = new LinearLayout(this);
        bar.setOrientation(LinearLayout.VERTICAL);
        addButton(bar, "戻る", this::back);
        addButton(bar, "ホーム", () -> tapKey(KeyEvent.KEYCODE_HOME));
        addButton(bar, "履歴", () -> tapKey(KeyEvent.KEYCODE_APP_SWITCH));
        addButton(bar, "通知", () -> send(ControlMessages.expandNotifications()));
        addButton(bar, "文字入力", this::showTextDialog);
        screenButton = addButton(bar, "画面OFF", () -> setPhoneScreen(phoneScreenOff));
        addButton(bar, "音量＋", () -> tapKey(KeyEvent.KEYCODE_VOLUME_UP));
        addButton(bar, "音量－", () -> tapKey(KeyEvent.KEYCODE_VOLUME_DOWN));
        addButton(bar, "電源", () -> tapKey(KeyEvent.KEYCODE_POWER));
        addButton(bar, "切断", this::finish);
        ScrollView scroll = new ScrollView(this);
        scroll.addView(bar);
        int barWidth = Math.round(100 * getResources().getDisplayMetrics().density);
        root.addView(scroll, new LinearLayout.LayoutParams(barWidth, LinearLayout.LayoutParams.MATCH_PARENT));
        setContentView(root);

        surfaceView.setOnTouchListener(this::onSurfaceTouch);
        surfaceView.getHolder().addCallback(this);
        stage.addOnLayoutChangeListener((view, l, t, r, b, oldL, oldT, oldR, oldB) -> stage.post(this::fitSurface));
    }

    @Override
    public void onWindowFocusChanged(boolean hasFocus) {
        super.onWindowFocusChanged(hasFocus);
        WindowInsetsController insets = getWindow().getInsetsController();
        if (hasFocus && insets != null) {
            insets.hide(WindowInsets.Type.systemBars());
            insets.setSystemBarsBehavior(WindowInsetsController.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE);
        }
    }

    @Override
    public void surfaceCreated(SurfaceHolder holder) {
        if (session == null) {
            startSession();
        }
    }

    @Override
    public void surfaceChanged(SurfaceHolder holder, int format, int width, int height) {
    }

    @Override
    public void surfaceDestroyed(SurfaceHolder holder) {
        stopSession();
    }

    private void startSession() {
        final int current = ++generation;
        videoWidth = 0;
        videoHeight = 0;
        phoneScreenOff = false;
        screenButton.setText("画面OFF");
        status.setText("接続しています…");
        status.setVisibility(View.VISIBLE);
        session = new ScrcpySession(getApplicationContext(),
                getIntent().getStringExtra(EXTRA_HOST),
                getIntent().getIntExtra(EXTRA_PORT, 0),
                getIntent().getBooleanExtra(EXTRA_AUDIO, true),
                surfaceView.getHolder().getSurface(),
                new ScrcpySession.Listener() {
                    @Override
                    public void onVideoSize(int width, int height) {
                        runOnUiThread(() -> {
                            if (current == generation) {
                                showVideo(width, height);
                            }
                        });
                    }

                    @Override
                    public void onError(String message) {
                        runOnUiThread(() -> {
                            if (current == generation) {
                                showError(message);
                            }
                        });
                    }
                });
        session.start();
    }

    private void stopSession() {
        if (session != null) {
            generation++;
            session.stop();
            session = null;
        }
    }

    private void showVideo(int width, int height) {
        boolean first = videoWidth == 0;
        videoWidth = width;
        videoHeight = height;
        status.setVisibility(View.GONE);
        fitSurface();
        if (first && getIntent().getBooleanExtra(EXTRA_SCREEN_OFF, false)) {
            setPhoneScreen(false);
        }
    }

    private void showError(String message) {
        if (isFinishing() || isDestroyed()) {
            return;
        }
        status.setText("切断されました");
        status.setVisibility(View.VISIBLE);
        new AlertDialog.Builder(this)
                .setTitle("接続できませんでした")
                .setMessage(message)
                .setPositiveButton("もう一度", (dialog, which) -> {
                    stopSession();
                    if (surfaceView.getHolder().getSurface().isValid()) {
                        startSession();
                    }
                })
                .setNegativeButton("閉じる", (dialog, which) -> finish())
                .setCancelable(false)
                .show();
    }

    private void fitSurface() {
        if (videoWidth == 0 || stage.getWidth() == 0) {
            return;
        }
        float scale = Math.min((float) stage.getWidth() / videoWidth, (float) stage.getHeight() / videoHeight);
        int width = Math.round(videoWidth * scale);
        int height = Math.round(videoHeight * scale);
        FrameLayout.LayoutParams params = (FrameLayout.LayoutParams) surfaceView.getLayoutParams();
        if (params.width != width || params.height != height) {
            params.width = width;
            params.height = height;
            surfaceView.setLayoutParams(params);
        }
    }

    private boolean onSurfaceTouch(View view, MotionEvent event) {
        if (session == null || videoWidth == 0) {
            return true;
        }
        int action = event.getActionMasked();
        if (action == MotionEvent.ACTION_MOVE || action == MotionEvent.ACTION_CANCEL) {
            int type = action == MotionEvent.ACTION_MOVE ? ControlMessages.ACTION_MOVE : ControlMessages.ACTION_UP;
            for (int i = 0; i < event.getPointerCount(); i++) {
                sendTouch(type, event, i, view);
            }
        } else if (action == MotionEvent.ACTION_DOWN || action == MotionEvent.ACTION_POINTER_DOWN) {
            sendTouch(ControlMessages.ACTION_DOWN, event, event.getActionIndex(), view);
        } else if (action == MotionEvent.ACTION_UP || action == MotionEvent.ACTION_POINTER_UP) {
            sendTouch(ControlMessages.ACTION_UP, event, event.getActionIndex(), view);
        }
        return true;
    }

    private void sendTouch(int type, MotionEvent event, int index, View view) {
        int x = clamp(Math.round(event.getX(index) * videoWidth / view.getWidth()), videoWidth - 1);
        int y = clamp(Math.round(event.getY(index) * videoHeight / view.getHeight()), videoHeight - 1);
        send(ControlMessages.touch(type, event.getPointerId(index), x, y, videoWidth, videoHeight));
    }

    private static int clamp(int value, int max) {
        return Math.max(0, Math.min(value, max));
    }

    private void send(byte[] message) {
        if (session != null) {
            session.send(message);
        }
    }

    private void tapKey(int keycode) {
        send(ControlMessages.key(KeyEvent.ACTION_DOWN, keycode, 0));
        send(ControlMessages.key(KeyEvent.ACTION_UP, keycode, 0));
    }

    private void back() {
        send(ControlMessages.backOrScreenOn(KeyEvent.ACTION_DOWN));
        send(ControlMessages.backOrScreenOn(KeyEvent.ACTION_UP));
    }

    private void setPhoneScreen(boolean on) {
        send(ControlMessages.displayPower(on));
        phoneScreenOff = !on;
        screenButton.setText(on ? "画面OFF" : "画面ON");
    }

    private void showTextDialog() {
        EditText input = new EditText(this);
        input.setHint("Fold8 の入力欄に貼り付けます");
        input.setMinLines(2);
        new AlertDialog.Builder(this)
                .setTitle("文字入力")
                .setView(input)
                .setPositiveButton("送信", (dialog, which) -> {
                    String value = input.getText().toString();
                    if (!value.isEmpty()) {
                        send(ControlMessages.setClipboard(0, value, true));
                    }
                })
                .setNegativeButton("閉じる", null)
                .show();
    }

    /** タブレットの「戻る」操作は Fold8 へ送る。終了は「切断」ボタン。 */
    @Override
    @SuppressWarnings("deprecation")
    public void onBackPressed() {
        if (videoWidth == 0) {
            super.onBackPressed();
        } else {
            back();
        }
    }

    /** タブレットにつないだキーボードの入力は、そのまま Fold8 へ送る。 */
    @Override
    public boolean dispatchKeyEvent(KeyEvent event) {
        int code = event.getKeyCode();
        boolean fromKeyboard = event.getDevice() != null && !event.getDevice().isVirtual();
        boolean reserved = code == KeyEvent.KEYCODE_BACK || code == KeyEvent.KEYCODE_VOLUME_UP
                || code == KeyEvent.KEYCODE_VOLUME_DOWN || code == KeyEvent.KEYCODE_POWER;
        if (session != null && fromKeyboard && !reserved) {
            send(ControlMessages.key(event.getAction(), code, event.getMetaState()));
            return true;
        }
        return super.dispatchKeyEvent(event);
    }

    private Button addButton(LinearLayout bar, String label, Runnable action) {
        Button button = new Button(this);
        button.setText(label);
        button.setAllCaps(false);
        button.setOnClickListener(view -> action.run());
        bar.addView(button, new LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT,
                LinearLayout.LayoutParams.WRAP_CONTENT));
        return button;
    }
}
