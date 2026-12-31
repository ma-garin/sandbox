package io.github.magarin.foldmirror;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;
import static org.junit.Assert.fail;

import android.content.Context;
import android.content.Intent;
import android.graphics.ImageFormat;
import android.graphics.Rect;
import android.hardware.HardwareBuffer;
import android.media.Image;
import android.media.ImageReader;
import android.os.Handler;
import android.os.HandlerThread;
import android.os.SystemClock;
import android.view.WindowManager;

import androidx.test.core.app.ActivityScenario;
import androidx.test.core.app.ApplicationProvider;
import androidx.test.ext.junit.runners.AndroidJUnit4;
import androidx.test.platform.app.InstrumentationRegistry;
import androidx.test.uiautomator.By;
import androidx.test.uiautomator.UiDevice;
import androidx.test.uiautomator.UiObject2;
import androidx.test.uiautomator.Until;

import org.junit.Test;
import org.junit.runner.RunWith;

import java.io.File;
import java.io.IOException;
import java.io.UncheckedIOException;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.AtomicReference;
import java.util.function.BooleanSupplier;
import java.util.function.Supplier;
import java.util.regex.Pattern;

/** エミュレータ自身の adbd（tcpip 5555）へつなぎ、映像の受信と操作の到達を確かめる。 */
@RunWith(AndroidJUnit4.class)
public class MirrorE2ETest {
    private static final String HOST = "127.0.0.1";
    private static final int PORT = 5555;

    private final Context context = ApplicationProvider.getApplicationContext();
    private final UiDevice device = UiDevice.getInstance(InstrumentationRegistry.getInstrumentation());

    @Test
    public void videoArrivesAndTapAndJapaneseTextReachTheDevice() {
        allowDebuggingDialogIfShown();
        HandlerThread thread = new HandlerThread("frames");
        thread.start();
        ImageReader reader = ImageReader.newInstance(1200, 1920, ImageFormat.PRIVATE, 4,
                HardwareBuffer.USAGE_GPU_SAMPLED_IMAGE);
        reader.setOnImageAvailableListener(source -> {
            Image image = source.acquireLatestImage();
            if (image != null) {
                image.close();
            }
        }, new Handler(thread.getLooper()));
        AtomicReference<int[]> size = new AtomicReference<>();
        AtomicReference<String> error = new AtomicReference<>();
        ScrcpySession session = new ScrcpySession(context, HOST, PORT, false, reader.getSurface(),
                new ScrcpySession.Listener() {
                    @Override
                    public void onVideoSize(int width, int height) {
                        size.set(new int[]{width, height});
                    }

                    @Override
                    public void onError(String message) {
                        error.set(message);
                    }
                });
        try (ActivityScenario<TestTargetActivity> scenario = ActivityScenario.launch(TestTargetActivity.class)) {
            TestTargetActivity.touchX = -1;
            session.start();
            waitFor(() -> "映像が届かない: " + error.get(),
                    () -> size.get() != null && session.decodedFrames() > 0);
            int width = size.get()[0];
            int height = size.get()[1];

            session.send(ControlMessages.touch(ControlMessages.ACTION_DOWN, 0, width / 2, height / 2, width, height));
            session.send(ControlMessages.touch(ControlMessages.ACTION_UP, 0, width / 2, height / 2, width, height));
            waitFor(() -> "タップが届かない: " + error.get(), () -> TestTargetActivity.touchX >= 0);
            Rect screen = context.getSystemService(WindowManager.class).getMaximumWindowMetrics().getBounds();
            assertEquals(screen.width() / 2f, TestTargetActivity.touchX, screen.width() * 0.05f);
            assertEquals(screen.height() / 2f, TestTargetActivity.touchY, screen.height() * 0.05f);

            scenario.onActivity(activity -> activity.input.requestFocus());
            SystemClock.sleep(1000);
            session.send(ControlMessages.setClipboard(0, "こんにちは", true));
            AtomicReference<String> typed = new AtomicReference<>("");
            waitFor(() -> "日本語が入力されない: " + typed.get(), () -> {
                scenario.onActivity(activity -> typed.set(activity.input.getText().toString()));
                return typed.get().contains("こんにちは");
            });
            assertNull(error.get());
        } finally {
            session.stop();
            thread.quitSafely();
        }
    }

    @Test
    public void mirrorScreenDecodesAndHomeButtonControlsDevice() throws Exception {
        File shots = context.getExternalFilesDir("shots");
        try (ActivityScenario<MainActivity> ignored = ActivityScenario.launch(MainActivity.class)) {
            SystemClock.sleep(2000);
            device.takeScreenshot(new File(shots, "1-connect.png"));
        }
        allowDebuggingDialogIfShown();
        Intent intent = new Intent(context, MirrorActivity.class)
                .putExtra(MirrorActivity.EXTRA_HOST, HOST)
                .putExtra(MirrorActivity.EXTRA_PORT, PORT)
                .putExtra(MirrorActivity.EXTRA_AUDIO, true);
        try (ActivityScenario<MirrorActivity> scenario = ActivityScenario.launch(intent)) {
            AtomicInteger frames = new AtomicInteger();
            waitFor(() -> "映像が表示されない", () -> {
                scenario.onActivity(activity -> frames.set(
                        activity.session() == null ? 0 : activity.session().decodedFrames()));
                return frames.get() > 0;
            });
            SystemClock.sleep(3000);
            device.takeScreenshot(new File(shots, "2-mirror.png"));
            UiObject2 home = device.wait(Until.findObject(By.text("ホーム")), 5000);
            home.click();
            waitFor(() -> "ホームボタンが効かない",
                    () -> !context.getPackageName().equals(device.getCurrentPackageName()));
        }
    }

    @Test
    public void connectionGrantsHelperAndHelperTurnsOnWirelessDebugging() throws Exception {
        String helper = "io.github.magarin.foldmirror.helper";
        String permission = "android.permission.WRITE_SECURE_SETTINGS";
        File shots = context.getExternalFilesDir("shots");
        allowDebuggingDialogIfShown();
        device.executeShellCommand("pm revoke " + helper + " " + permission);
        HandlerThread thread = new HandlerThread("frames2");
        thread.start();
        ImageReader reader = ImageReader.newInstance(1200, 1920, ImageFormat.PRIVATE, 4,
                HardwareBuffer.USAGE_GPU_SAMPLED_IMAGE);
        reader.setOnImageAvailableListener(source -> {
            Image image = source.acquireLatestImage();
            if (image != null) {
                image.close();
            }
        }, new Handler(thread.getLooper()));
        ScrcpySession session = new ScrcpySession(context, HOST, PORT, false, reader.getSurface(),
                new ScrcpySession.Listener() {
                    @Override
                    public void onVideoSize(int width, int height) {
                    }

                    @Override
                    public void onError(String message) {
                    }
                });
        try {
            session.start();
            waitFor(() -> "接続しても権限が付かない", () -> shell("dumpsys package " + helper)
                    .contains(permission + ": granted=true"));
        } finally {
            session.stop();
            thread.quitSafely();
        }

        shell("am start -n " + helper + "/.MainActivity");
        UiObject2 button = device.wait(Until.findObject(By.text("ワイヤレスデバッグを ON にする")), 15_000);
        device.takeScreenshot(new File(shots, "3-settings-app.png"));
        button.click();
        UiObject2 allow = device.wait(Until.findObject(By.res("android:id/button1")), 10_000);
        if (allow != null) {
            allow.click();
        }
        try {
            waitFor(() -> "ワイヤレスデバッグが ON にならない",
                    () -> shell("settings get global adb_wifi_enabled").trim().equals("1"));
            SystemClock.sleep(3000);
            device.takeScreenshot(new File(shots, "4-settings-app-on.png"));
            pairAndMirrorOverWirelessDebugging();
        } catch (Throwable t) {
            device.takeScreenshot(new File(shots, "9-failed.png"));
            throw t;
        } finally {
            shell("settings put global adb_wifi_enabled 0");
        }
    }

    /** 実機と同じ経路：6桁コードでペア設定し、ワイヤレスデバッグ（TLS）で映像を受け取る。 */
    private void pairAndMirrorOverWirelessDebugging() throws Exception {
        String shown = device.wait(Until.findObject(By.textStartsWith("タブレットで自動で見つからないとき")), 20_000)
                .getText();
        Discovery.Endpoint connect = Discovery.Endpoint.parse(shown.substring(shown.indexOf('：') + 1));
        shell("settings put global development_settings_enabled 1");
        // 開発者向けオプションの画面は、設定アプリの画面が一度表示されるまで無効のまま
        //（AOSP の SettingsActivity.onResume で有効になる）
        String started = "";
        for (int i = 0; i < 5; i++) {
            device.pressHome();
            shell("am start -W -a android.settings.DEVICE_INFO_SETTINGS");
            SystemClock.sleep(3000);
            started = shell("am start -W -a android.settings.APPLICATION_DEVELOPMENT_SETTINGS"
                    + " --es :settings:fragment_args_key toggle_adb_wireless");
            if (!started.contains("DevelopmentSettingsDisabledActivity")) {
                break;
            }
        }
        assertTrue("開発者向けオプションが開かない: " + started,
                !started.contains("DevelopmentSettingsDisabledActivity")
                        && device.wait(Until.hasObject(By.pkg("com.android.settings")), 15_000));
        device.takeScreenshot(new File(context.getExternalFilesDir("shots"), "5-developer-options.png"));
        // 一覧が自動で動いている間の押し損ねに備えてやり直す
        for (int i = 0; i < 3 && !device.hasObject(By.textStartsWith("IP address")); i++) {
            scrollAndClick("Wireless debugging");
            device.wait(Until.hasObject(By.textStartsWith("IP address")), 5_000);
        }
        scrollAndClick("Pair device with pairing code");
        String code = device.wait(Until.findObject(By.text(Pattern.compile("\\d{6}"))), 15_000).getText();
        device.takeScreenshot(new File(context.getExternalFilesDir("shots"), "6-pair-dialog.png"));
        Discovery.Endpoint pairing = null;
        for (UiObject2 view : device.findObjects(By.text(Pattern.compile("[\\d.]+:\\d+")))) {
            Discovery.Endpoint found = Discovery.Endpoint.parse(view.getText());
            if (found.port != connect.port) {
                pairing = found;
            }
        }
        assertTrue("ペア設定の接続先が読めない", pairing != null);
        assertTrue("ペア設定に失敗", new AdbManager(context).pair(pairing.host, pairing.port, code));
        device.pressHome();

        HandlerThread thread = new HandlerThread("frames3");
        thread.start();
        ImageReader reader = ImageReader.newInstance(1200, 1920, ImageFormat.PRIVATE, 4,
                HardwareBuffer.USAGE_GPU_SAMPLED_IMAGE);
        reader.setOnImageAvailableListener(source -> {
            Image image = source.acquireLatestImage();
            if (image != null) {
                image.close();
            }
        }, new Handler(thread.getLooper()));
        AtomicReference<String> error = new AtomicReference<>();
        ScrcpySession session = new ScrcpySession(context, connect.host, connect.port, true, reader.getSurface(),
                new ScrcpySession.Listener() {
                    @Override
                    public void onVideoSize(int width, int height) {
                    }

                    @Override
                    public void onError(String message) {
                        error.set(message);
                    }
                });
        try {
            session.start();
            waitFor(() -> "ワイヤレス接続で映像が届かない: " + error.get(), () -> session.decodedFrames() > 0);
        } finally {
            session.stop();
            thread.quitSafely();
        }
    }

    private void scrollAndClick(String label) {
        for (int i = 0; i < 25; i++) {
            UiObject2 found = device.wait(Until.findObject(By.text(label)), i == 0 ? 8_000 : 1_000);
            if (found != null) {
                found.click();
                return;
            }
            int x = device.getDisplayWidth() / 2;
            int height = device.getDisplayHeight();
            device.swipe(x, height * 3 / 4, x, height / 4, 20);
        }
        List<String> texts = new ArrayList<>();
        for (UiObject2 view : device.findObjects(By.clazz("android.widget.TextView"))) {
            texts.add(view.getText());
        }
        fail(label + " が見つからない。表示中: " + device.getCurrentPackageName() + " " + texts);
    }

    private String shell(String command) {
        try {
            return device.executeShellCommand(command);
        } catch (IOException e) {
            throw new UncheckedIOException(e);
        }
    }

    private static void waitFor(Supplier<String> failure, BooleanSupplier condition) {
        long deadline = SystemClock.uptimeMillis() + 60_000;
        while (!condition.getAsBoolean()) {
            if (SystemClock.uptimeMillis() > deadline) {
                fail(failure.get());
            }
            SystemClock.sleep(200);
        }
    }

    /** 端末の設定次第で出る「USB デバッグを許可しますか」を許可する。 */
    private void allowDebuggingDialogIfShown() {
        Thread thread = new Thread(() -> {
            for (int i = 0; i < 40; i++) {
                if (device.findObject(By.textContains("debugging")) != null) {
                    UiObject2 allow = device.findObject(By.res("android:id/button1"));
                    if (allow != null) {
                        allow.click();
                        return;
                    }
                }
                SystemClock.sleep(500);
            }
        });
        thread.setDaemon(true);
        thread.start();
    }
}
