package io.github.magarin.foldmirror.helper;

import android.app.PendingIntent;
import android.content.Intent;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.service.quicksettings.Tile;
import android.service.quicksettings.TileService;
import android.util.Log;

/** クイック設定の「無線デバッグ」ボタン。権限がまだ無いときはアプリを開く。 */
public class WirelessDebugTileService extends TileService {
    private final Handler handler = new Handler(Looper.getMainLooper());

    @Override
    public void onStartListening() {
        update();
    }

    @Override
    public void onClick() {
        if (!DebugSettings.canWrite(this)) {
            openApp();
        } else if (isLocked()) {
            unlockAndRun(this::toggle);
        } else {
            toggle();
        }
    }

    private void toggle() {
        try {
            DebugSettings.setWireless(this, !DebugSettings.isWirelessOn(this));
        } catch (SecurityException e) {
            Log.w("FoldMirrorSettings", "cannot change wireless debugging", e);
            openApp();
            return;
        }
        update();
        // Wi-Fi 未接続などでシステムが戻すことがあるので、少し後にもう一度反映する
        handler.postDelayed(this::update, 1500);
    }

    private void update() {
        Tile tile = getQsTile();
        if (tile == null) {
            return;
        }
        boolean on = DebugSettings.isWirelessOn(this);
        tile.setState(on ? Tile.STATE_ACTIVE : Tile.STATE_INACTIVE);
        tile.setLabel("無線デバッグ");
        tile.setSubtitle(on ? "ON" : "OFF");
        tile.updateTile();
    }

    @SuppressWarnings("deprecation")
    private void openApp() {
        Intent intent = new Intent(this, MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
            startActivityAndCollapse(PendingIntent.getActivity(this, 0, intent, PendingIntent.FLAG_IMMUTABLE));
        } else {
            startActivityAndCollapse(intent);
        }
    }
}
