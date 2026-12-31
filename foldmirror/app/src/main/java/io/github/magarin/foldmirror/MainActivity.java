package io.github.magarin.foldmirror;

import android.app.Activity;
import android.content.Intent;
import android.content.SharedPreferences;
import android.graphics.Insets;
import android.graphics.Typeface;
import android.os.Bundle;
import android.text.InputType;
import android.util.Log;
import android.view.Gravity;
import android.view.View;
import android.view.WindowInsets;
import android.widget.Button;
import android.widget.CheckBox;
import android.widget.EditText;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;

import java.util.List;

/** 接続画面：Fold8 の自動検出、初回のペア設定、接続。 */
public class MainActivity extends Activity {
    private Discovery discovery;
    private LinearLayout devices;
    private TextView pairingState;
    private EditText codeInput;
    private EditText pairAddressInput;
    private EditText connectAddressInput;
    private CheckBox audioBox;
    private CheckBox screenOffBox;
    private Button pairButton;
    private String pairingResult;

    @Override
    protected void onCreate(Bundle state) {
        super.onCreate(state);
        SharedPreferences prefs = getPreferences(MODE_PRIVATE);

        LinearLayout column = new LinearLayout(this);
        column.setOrientation(LinearLayout.VERTICAL);
        column.setPadding(dp(24), dp(24), dp(24), dp(48));
        column.setFocusableInTouchMode(true);

        column.addView(text("FoldMirror", 28, true));
        column.addView(note("Fold8 の画面をこのタブレットに表示して操作します。2台を同じ Wi-Fi につないでください。"));

        column.addView(heading("1. はじめての1回：ペア設定"));
        column.addView(note("Fold8 で「設定 → 開発者向けオプション → ワイヤレスデバッグ」を ON にし、"
                + "「ペア設定コードによるペア設定」を開いたままにします。"
                + "Fold8 に「FoldMirror 設定」アプリを入れると、必要な画面をそこから開けます。"));
        pairingState = note("");
        column.addView(pairingState);
        codeInput = input("6桁のペア設定コード", InputType.TYPE_CLASS_NUMBER);
        column.addView(codeInput);
        pairButton = button("ペア設定する", v -> pair());
        column.addView(pairButton);

        column.addView(heading("2. つなぐ"));
        devices = new LinearLayout(this);
        devices.setOrientation(LinearLayout.VERTICAL);
        column.addView(devices);
        audioBox = check("音もタブレットで鳴らす", prefs.getBoolean("audio", true));
        screenOffBox = check("接続中は Fold8 の画面を消す", prefs.getBoolean("screenOff", false));
        column.addView(audioBox);
        column.addView(screenOffBox);

        column.addView(heading("自動で見つからないとき"));
        connectAddressInput = input("接続用の IPアドレス:ポート（例 192.168.1.10:37123）", InputType.TYPE_CLASS_TEXT);
        connectAddressInput.setText(prefs.getString("address", ""));
        column.addView(connectAddressInput);
        column.addView(button("この宛先に接続", v -> connectManually()));
        pairAddressInput = input("ペア設定画面の IPアドレス:ポート（ペア設定のときだけ）", InputType.TYPE_CLASS_TEXT);
        column.addView(pairAddressInput);

        ScrollView scroll = new ScrollView(this);
        int width = Math.min(getResources().getDisplayMetrics().widthPixels, dp(640));
        scroll.addView(column, new FrameLayout.LayoutParams(width, FrameLayout.LayoutParams.WRAP_CONTENT,
                Gravity.CENTER_HORIZONTAL));
        scroll.setOnApplyWindowInsetsListener((view, insets) -> {
            Insets bars = insets.getInsets(WindowInsets.Type.systemBars() | WindowInsets.Type.ime());
            view.setPadding(bars.left, bars.top, bars.right, bars.bottom);
            return WindowInsets.CONSUMED;
        });
        setContentView(scroll);
        discovery = new Discovery(this, this::render);
    }

    @Override
    protected void onResume() {
        super.onResume();
        discovery.start();
    }

    @Override
    protected void onPause() {
        discovery.stop();
        super.onPause();
    }

    private void render() {
        List<Discovery.Endpoint> pairable = discovery.pairable();
        if (!pairable.isEmpty()) {
            pairingResult = null;
            pairingState.setText("ペア設定の画面を検出しました（" + pairable.get(0) + "）。コードを入力してください。");
        } else {
            pairingState.setText(pairingResult != null ? pairingResult : "ペア設定の画面を探しています…");
        }
        devices.removeAllViews();
        List<Discovery.Endpoint> connectable = discovery.connectable();
        if (connectable.isEmpty()) {
            devices.addView(note("Fold8 を探しています…（ワイヤレスデバッグが ON の間だけ見つかります）"));
        }
        for (Discovery.Endpoint endpoint : connectable) {
            devices.addView(button("接続する　" + endpoint, v -> open(endpoint)));
        }
    }

    private void pair() {
        String code = codeInput.getText().toString().trim();
        if (!code.matches("\\d{6}")) {
            codeInput.setError("6桁の数字を入力してください");
            return;
        }
        List<Discovery.Endpoint> found = discovery.pairable();
        Discovery.Endpoint target = found.isEmpty()
                ? Discovery.Endpoint.parse(pairAddressInput.getText().toString()) : found.get(0);
        if (target == null) {
            pairingState.setText("ペア設定の画面が見つかりません。下の欄に IPアドレス:ポート を入力してください。");
            return;
        }
        pairButton.setEnabled(false);
        pairingState.setText("ペア設定中…");
        new Thread(() -> {
            String failure = null;
            try {
                new AdbManager(getApplicationContext()).pair(target.host, target.port, code);
            } catch (Exception e) {
                Log.e(ScrcpySession.TAG, "pairing failed", e);
                failure = String.valueOf(e.getMessage());
            }
            String reason = failure;
            runOnUiThread(() -> {
                pairButton.setEnabled(true);
                if (reason == null) {
                    pairingResult = "ペア設定できました。「2. つなぐ」の接続ボタンを押してください。";
                    codeInput.setText("");
                } else {
                    pairingResult = "ペア設定できませんでした。コードを確認して、もう一度お試しください。（" + reason + "）";
                }
                pairingState.setText(pairingResult);
            });
        }, "adb-pair").start();
    }

    private void connectManually() {
        Discovery.Endpoint endpoint = Discovery.Endpoint.parse(connectAddressInput.getText().toString());
        if (endpoint == null) {
            connectAddressInput.setError("192.168.1.10:37123 の形式で入力してください");
            return;
        }
        open(endpoint);
    }

    private void open(Discovery.Endpoint endpoint) {
        getPreferences(MODE_PRIVATE).edit()
                .putBoolean("audio", audioBox.isChecked())
                .putBoolean("screenOff", screenOffBox.isChecked())
                .putString("address", endpoint.toString())
                .apply();
        startActivity(new Intent(this, MirrorActivity.class)
                .putExtra(MirrorActivity.EXTRA_HOST, endpoint.host)
                .putExtra(MirrorActivity.EXTRA_PORT, endpoint.port)
                .putExtra(MirrorActivity.EXTRA_AUDIO, audioBox.isChecked())
                .putExtra(MirrorActivity.EXTRA_SCREEN_OFF, screenOffBox.isChecked()));
    }

    private TextView text(String value, int size, boolean bold) {
        TextView view = new TextView(this);
        view.setText(value);
        view.setTextSize(size);
        view.setTypeface(Typeface.DEFAULT, bold ? Typeface.BOLD : Typeface.NORMAL);
        return view;
    }

    private TextView note(String value) {
        TextView view = text(value, 15, false);
        view.setPadding(0, dp(6), 0, dp(6));
        return view;
    }

    private TextView heading(String value) {
        TextView view = text(value, 19, true);
        view.setTextColor(getColor(R.color.primary));
        view.setPadding(0, dp(28), 0, dp(4));
        return view;
    }

    private EditText input(String hint, int type) {
        EditText view = new EditText(this);
        view.setHint(hint);
        view.setInputType(type);
        view.setSingleLine(true);
        return view;
    }

    private Button button(String label, View.OnClickListener listener) {
        Button view = new Button(this);
        view.setText(label);
        view.setAllCaps(false);
        view.setOnClickListener(listener);
        return view;
    }

    private CheckBox check(String label, boolean checked) {
        CheckBox view = new CheckBox(this);
        view.setText(label);
        view.setChecked(checked);
        return view;
    }

    private int dp(int value) {
        return Math.round(value * getResources().getDisplayMetrics().density);
    }
}
