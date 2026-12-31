package io.github.magarin.foldmirror;

import java.nio.ByteBuffer;
import java.nio.charset.StandardCharsets;

/** scrcpy v5.2 の操作メッセージ。server の ControlMessageReader と対になる。 */
final class ControlMessages {
    static final int ACTION_DOWN = 0;
    static final int ACTION_UP = 1;
    static final int ACTION_MOVE = 2;

    private static final byte TYPE_KEYCODE = 0;
    private static final byte TYPE_TOUCH = 2;
    private static final byte TYPE_BACK_OR_SCREEN_ON = 4;
    private static final byte TYPE_EXPAND_NOTIFICATIONS = 5;
    private static final byte TYPE_SET_CLIPBOARD = 9;
    private static final byte TYPE_SET_DISPLAY_POWER = 10;

    private ControlMessages() {
    }

    static byte[] key(int action, int keycode, int metaState) {
        return ByteBuffer.allocate(14).put(TYPE_KEYCODE).put((byte) action)
                .putInt(keycode).putInt(0).putInt(metaState).array();
    }

    static byte[] touch(int action, long pointerId, int x, int y, int width, int height) {
        int pressure = action == ACTION_UP ? 0 : 0xffff;
        return ByteBuffer.allocate(32).put(TYPE_TOUCH).put((byte) action)
                .putLong(pointerId).putInt(x).putInt(y)
                .putShort((short) width).putShort((short) height)
                .putShort((short) pressure).putInt(0).putInt(0).array();
    }

    static byte[] backOrScreenOn(int action) {
        return new byte[]{TYPE_BACK_OR_SCREEN_ON, (byte) action};
    }

    static byte[] expandNotifications() {
        return new byte[]{TYPE_EXPAND_NOTIFICATIONS};
    }

    static byte[] displayPower(boolean on) {
        return new byte[]{TYPE_SET_DISPLAY_POWER, (byte) (on ? 1 : 0)};
    }

    /** 日本語はキーイベントで打てないため、クリップボード経由で貼り付ける。 */
    static byte[] setClipboard(long sequence, String text, boolean paste) {
        byte[] utf8 = text.getBytes(StandardCharsets.UTF_8);
        return ByteBuffer.allocate(14 + utf8.length).put(TYPE_SET_CLIPBOARD).putLong(sequence)
                .put((byte) (paste ? 1 : 0)).putInt(utf8.length).put(utf8).array();
    }
}
