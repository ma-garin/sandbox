package io.github.magarin.foldmirror.helper;

import android.Manifest;
import android.content.Context;
import android.content.pm.PackageManager;
import android.provider.Settings;

/** デバッグ関連の端末設定。書き込みには WRITE_SECURE_SETTINGS（タブレットが接続時に付与）が要る。 */
final class DebugSettings {
    private static final String WIRELESS = "adb_wifi_enabled";
    private static final String ALLOWED_TIME = "adb_allowed_connection_time";
    private static final long DEFAULT_ALLOWED_TIME = 604_800_000L; // 7日

    private DebugSettings() {
    }

    static boolean canWrite(Context context) {
        return context.checkSelfPermission(Manifest.permission.WRITE_SECURE_SETTINGS)
                == PackageManager.PERMISSION_GRANTED;
    }

    static boolean isDeveloper(Context context) {
        return Settings.Global.getInt(context.getContentResolver(),
                Settings.Global.DEVELOPMENT_SETTINGS_ENABLED, 0) == 1;
    }

    static boolean isWirelessOn(Context context) {
        return Settings.Global.getInt(context.getContentResolver(), WIRELESS, 0) == 1;
    }

    static void setWireless(Context context, boolean on) {
        Settings.Global.putInt(context.getContentResolver(), WIRELESS, on ? 1 : 0);
    }

    static boolean neverExpires(Context context) {
        return Settings.Global.getLong(context.getContentResolver(), ALLOWED_TIME, DEFAULT_ALLOWED_TIME) == 0;
    }

    static void setNeverExpires(Context context, boolean never) {
        Settings.Global.putLong(context.getContentResolver(), ALLOWED_TIME, never ? 0 : DEFAULT_ALLOWED_TIME);
    }
}
