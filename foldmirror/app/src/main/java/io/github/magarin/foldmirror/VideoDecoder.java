package io.github.magarin.foldmirror;

import android.media.MediaCodec;
import android.media.MediaFormat;
import android.util.Log;
import android.view.Surface;

import java.io.IOException;
import java.nio.ByteBuffer;
import java.util.concurrent.atomic.AtomicInteger;

/** H.264 を Surface へ描画する。画面サイズが変わるたびに作り直す。 */
final class VideoDecoder {
    private final MediaCodec codec;
    private final Thread output;
    private volatile boolean running = true;

    VideoDecoder(Surface surface, int width, int height, AtomicInteger frames) throws IOException {
        codec = MediaCodec.createDecoderByType(MediaFormat.MIMETYPE_VIDEO_AVC);
        MediaFormat format = MediaFormat.createVideoFormat(MediaFormat.MIMETYPE_VIDEO_AVC, width, height);
        format.setInteger(MediaFormat.KEY_LOW_LATENCY, 1);
        format.setInteger(MediaFormat.KEY_MAX_INPUT_SIZE, Math.max(width * height, 1 << 20));
        codec.configure(format, surface, null, 0);
        codec.start();
        output = new Thread(() -> {
            MediaCodec.BufferInfo info = new MediaCodec.BufferInfo();
            try {
                while (running) {
                    int index = codec.dequeueOutputBuffer(info, 10_000);
                    if (index >= 0) {
                        codec.releaseOutputBuffer(index, true);
                        frames.incrementAndGet();
                    }
                }
            } catch (IllegalStateException e) {
                Log.w(ScrcpySession.TAG, "decoder output stopped", e);
            }
        }, "scrcpy-render");
        output.start();
    }

    void feed(byte[] data, int size, long ptsUs, boolean config) throws IOException {
        while (running) {
            int index = codec.dequeueInputBuffer(10_000);
            if (index >= 0) {
                ByteBuffer buffer = codec.getInputBuffer(index);
                buffer.clear();
                buffer.put(data, 0, size);
                codec.queueInputBuffer(index, 0, size, ptsUs, config ? MediaCodec.BUFFER_FLAG_CODEC_CONFIG : 0);
                return;
            }
            if (!output.isAlive()) {
                throw new IOException("映像の描画が停止しました");
            }
        }
    }

    void release() {
        running = false;
        try {
            output.join(500);
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
        }
        try {
            codec.stop();
        } catch (IllegalStateException e) {
            Log.w(ScrcpySession.TAG, "decoder stop", e);
        }
        codec.release();
    }
}
