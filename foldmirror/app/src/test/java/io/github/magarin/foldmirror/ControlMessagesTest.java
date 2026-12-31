package io.github.magarin.foldmirror;

import static org.junit.Assert.assertArrayEquals;
import static org.junit.Assert.assertEquals;

import org.junit.Test;

import java.nio.ByteBuffer;

/** 期待値は scrcpy v5.2 の app/tests/test_control_msg_serialize.c に合わせる。 */
public class ControlMessagesTest {
    @Test
    public void key() {
        assertArrayEquals(new byte[]{0, 1, 0, 0, 0, 0x42, 0, 0, 0, 0, 0, 0, 0, 0x41},
                ControlMessages.key(ControlMessages.ACTION_UP, 66, 0x41));
    }

    @Test
    public void touch() {
        byte[] expected = {2, 0,
                0x12, 0x34, 0x56, 0x78, (byte) 0x87, 0x65, 0x43, 0x21,
                0, 0, 0, 0x64, 0, 0, 0, (byte) 0xc8,
                0x04, 0x38, 0x07, (byte) 0x80,
                (byte) 0xff, (byte) 0xff,
                0, 0, 0, 0, 0, 0, 0, 0};
        assertArrayEquals(expected, ControlMessages.touch(ControlMessages.ACTION_DOWN,
                0x1234567887654321L, 100, 200, 1080, 1920));
    }

    @Test
    public void clipboard() {
        byte[] expected = {9, 1, 2, 3, 4, 5, 6, 7, 8, 1, 0, 0, 0, 0x0d,
                'h', 'e', 'l', 'l', 'o', ',', ' ', 'w', 'o', 'r', 'l', 'd', '!'};
        assertArrayEquals(expected, ControlMessages.setClipboard(0x0102030405060708L, "hello, world!", true));
    }

    @Test
    public void japaneseTextUsesUtf8ByteLength() {
        byte[] message = ControlMessages.setClipboard(0, "こんにちは", true);
        assertEquals(15, ByteBuffer.wrap(message, 10, 4).getInt());
        assertEquals(29, message.length);
    }

    @Test
    public void displayPower() {
        assertArrayEquals(new byte[]{10, 1}, ControlMessages.displayPower(true));
        assertArrayEquals(new byte[]{10, 0}, ControlMessages.displayPower(false));
    }
}
