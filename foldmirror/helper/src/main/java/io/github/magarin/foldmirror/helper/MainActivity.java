package io.github.magarin.foldmirror.helper;

import android.app.Activity;
import android.app.StatusBarManager;
import android.content.ActivityNotFoundException;
import android.content.ComponentName;
import android.content.Intent;
import android.graphics.Color;
import android.graphics.Insets;
import android.graphics.Typeface;
import android.graphics.drawable.Icon;
import android.net.ConnectivityManager;
import android.net.LinkAddress;
import android.net.LinkProperties;
import android.net.Network;
import android.net.NetworkCapabilities;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.provider.Settings;
import android.view.View;
import android.view.WindowInsets;
import android.widget.Button;
import android.widget.CheckBox;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;
import android.widget.Toast;

import java.net.Inet4Address;

/** Fold8 側の準備：状態の確認、設定画面へのジャンプ、ワイヤレスデバッグのワンタップ切替。 */
public class MainActivity extends Activity {
    private final Handler handler = new Handler(Looper.getMainLooper());
    private final Runnable ticker = new Runnable() {
        @Override
        public void run() {
            render();
            handler.postDelayed(this, 1000);
        }
    };
    private OwnAddress ownAddress;
    private boolean wasWirelessOn;

    private TextView wifiRow;
    private Button wifiButton;
    private TextView developerRow;
    private Button aboutButton;
    private TextView aboutNote;
    private TextView wirelessRow;
    private Button toggleButton;
    private TextView toggleNote;
    private Button developerButton;
    private TextView tabletRow;
    private TextView tabletNote;
    private CheckBox keepPairingBox;
    private Button tileButton;
    private TextView addressRow;

    @Override
    protected void onCreate(Bundle state) {
        super.onCreate(state);
        ownAddress = new OwnAddress(this);

        LinearLayout column = new LinearLayout(this);
        column.setOrientation(LinearLayout.VERTICAL);
        column.setPadding(dp(20), dp(20), dp(20), dp(40));

        TextView title = text(column, 24);
        title.setTypeface(Typeface.DEFAULT, Typeface.BOLD);
        title.setText("FoldMirror 設定");
        text(column, 14).setText("タブレットからミラーリングするための、この端末の準備をします。");

        wifiRow = row(column);
        wifiButton = button(column, "Wi-Fi の設定を開く", v -> open(new Intent(Settings.ACTION_WIFI_SETTINGS)));

        developerRow = row(column);
        aboutButton = button(column, "端末情報を開く",
                v -> open(new Intent(Settings.ACTION_DEVICE_INFO_SETTINGS)));
        aboutNote = text(column, 13);
        aboutNote.setText("「ソフトウェア情報」→「ビルド番号」を7回タップすると ON になります。");

        wirelessRow = row(column);
        toggleButton = button(column, "", v -> toggle());
        toggleNote = text(column, 13);
        toggleNote.setText("確認画面が出たら「このネットワークでは常に許可」にチェックして「許可」。");
        developerButton = button(column, "開発者向けオプションを開く", v -> openDeveloperOptions());

        tabletRow = row(column);
        tabletNote = text(column, 13);
        tabletNote.setText("「ペア設定コードによるペア設定」を開き、6桁のコードをタブレットに入力して接続します。"
                + "一度つながると、この画面でワンタップ切替が使えます。");
        keepPairingBox = new CheckBox(this);
        keepPairingBox.setText("ペア設定を7日で解除しない");
        keepPairingBox.setOnClickListener(v -> write(() ->
                DebugSettings.setNeverExpires(this, keepPairingBox.isChecked())));
        column.addView(keepPairingBox);
        tileButton = button(column, "クイック設定にボタンを追加", v -> addTile());

        addressRow = text(column, 13);
        addressRow.setTextIsSelectable(true);

        ScrollView scroll = new ScrollView(this);
        scroll.addView(column);
        scroll.setOnApplyWindowInsetsListener((view, insets) -> {
            Insets bars = insets.getInsets(WindowInsets.Type.systemBars());
            view.setPadding(bars.left, bars.top, bars.right, bars.bottom);
            return WindowInsets.CONSUMED;
        });
        setContentView(scroll);
    }

    @Override
    protected void onResume() {
        super.onResume();
        wasWirelessOn = false;
        handler.post(ticker);
    }

    @Override
    protected void onPause() {
        handler.removeCallbacks(ticker);
        ownAddress.stop();
        super.onPause();
    }

    private void render() {
        String ip = wifiAddress();
        boolean developer = DebugSettings.isDeveloper(this);
        boolean wireless = DebugSettings.isWirelessOn(this);
        boolean granted = DebugSettings.canWrite(this);

        status(wifiRow, "Wi-Fi", ip != null, ip != null ? "接続中 " + ip : "未接続");
        show(wifiButton, ip == null);
        status(developerRow, "開発者向けオプション", developer, developer ? "ON" : "OFF");
        show(aboutButton, !developer);
        show(aboutNote, !developer);
        status(wirelessRow, "ワイヤレスデバッグ", wireless, wireless ? "ON" : "OFF");
        show(toggleButton, granted);
        toggleButton.setText(wireless ? "ワイヤレスデバッグを OFF にする" : "ワイヤレスデバッグを ON にする");
        show(toggleNote, granted && !wireless);
        show(developerButton, developer);
        status(tabletRow, "タブレットと接続", granted, granted ? "設定済み" : "まだ");
        show(tabletNote, !granted);
        show(keepPairingBox, granted);
        keepPairingBox.setChecked(granted && DebugSettings.neverExpires(this));
        show(tileButton, granted && Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU);

        // ポートは ON にするたびに変わるので、切り替わったら調べ直す
        if (wireless != wasWirelessOn) {
            wasWirelessOn = wireless;
            if (wireless) {
                ownAddress.start();
            } else {
                ownAddress.stop();
            }
        }
        show(addressRow, ownAddress.value() != null);
        addressRow.setText("タブレットで自動で見つからないとき：" + ownAddress.value());
    }

    private void toggle() {
        write(() -> DebugSettings.setWireless(this, !DebugSettings.isWirelessOn(this)));
    }

    private void write(Runnable change) {
        try {
            change.run();
        } catch (SecurityException e) {
            Toast.makeText(this, "この端末では変更できませんでした。開発者向けオプションから操作してください。",
                    Toast.LENGTH_LONG).show();
        }
        render();
    }

    private void openDeveloperOptions() {
        // ワイヤレスデバッグの行まで移動して強調する（対応していない端末では一覧の先頭が開く）
        Bundle arguments = new Bundle();
        arguments.putString(":settings:fragment_args_key", "toggle_adb_wireless");
        open(new Intent(Settings.ACTION_APPLICATION_DEVELOPMENT_SETTINGS)
                .putExtra(":settings:fragment_args_key", "toggle_adb_wireless")
                .putExtra(":settings:show_fragment_args", arguments));
    }

    private void open(Intent intent) {
        try {
            startActivity(intent);
        } catch (ActivityNotFoundException e) {
            Toast.makeText(this, "この画面を開けませんでした。設定アプリから開いてください。", Toast.LENGTH_LONG).show();
        }
    }

    private void addTile() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            getSystemService(StatusBarManager.class).requestAddTileService(
                    new ComponentName(this, WirelessDebugTileService.class), "無線デバッグ",
                    Icon.createWithResource(this, R.drawable.ic_tile), getMainExecutor(), result -> {
                    });
        }
    }

    /** インターネットに出られない Wi-Fi でも見つかるよう、全ネットワークから探す。 */
    @SuppressWarnings("deprecation")
    private String wifiAddress() {
        ConnectivityManager manager = getSystemService(ConnectivityManager.class);
        for (Network network : manager.getAllNetworks()) {
            NetworkCapabilities capabilities = manager.getNetworkCapabilities(network);
            LinkProperties properties = manager.getLinkProperties(network);
            if (capabilities == null || properties == null
                    || !capabilities.hasTransport(NetworkCapabilities.TRANSPORT_WIFI)
                    || capabilities.hasTransport(NetworkCapabilities.TRANSPORT_VPN)) {
                continue;
            }
            for (LinkAddress address : properties.getLinkAddresses()) {
                if (address.getAddress() instanceof Inet4Address) {
                    return address.getAddress().getHostAddress();
                }
            }
        }
        return null;
    }

    private static void status(TextView view, String name, boolean ok, String value) {
        view.setText((ok ? "✓ " : "― ") + name + "：" + value);
        view.setTextColor(ok ? Color.rgb(29, 138, 78) : Color.rgb(196, 98, 10));
    }

    private static void show(View view, boolean visible) {
        view.setVisibility(visible ? View.VISIBLE : View.GONE);
    }

    private TextView row(LinearLayout parent) {
        TextView view = text(parent, 17);
        view.setTypeface(Typeface.DEFAULT, Typeface.BOLD);
        view.setPadding(0, dp(18), 0, dp(4));
        return view;
    }

    private TextView text(LinearLayout parent, int size) {
        TextView view = new TextView(this);
        view.setTextSize(size);
        view.setPadding(0, dp(4), 0, dp(4));
        parent.addView(view);
        return view;
    }

    private Button button(LinearLayout parent, String label, View.OnClickListener listener) {
        Button view = new Button(this);
        view.setText(label);
        view.setAllCaps(false);
        view.setOnClickListener(listener);
        parent.addView(view);
        return view;
    }

    private int dp(int value) {
        return Math.round(value * getResources().getDisplayMetrics().density);
    }
}
