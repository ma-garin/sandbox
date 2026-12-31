package io.github.magarin.foldmirror;

import android.content.Context;
import android.media.AudioAttributes;
import android.media.AudioFormat;
import android.media.AudioTrack;
import android.util.Log;
import android.view.Surface;

import java.io.BufferedInputStream;
import java.io.ByteArrayOutputStream;
import java.io.DataInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.ConnectException;
import java.net.SocketTimeoutException;
import java.nio.ByteBuffer;
import java.nio.ByteOrder;
import java.nio.charset.StandardCharsets;
import java.security.SecureRandom;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.concurrent.LinkedBlockingQueue;
import java.util.concurrent.atomic.AtomicInteger;

import io.github.muntashirakon.adb.AdbAuthenticationFailedException;
import io.github.muntashirakon.adb.AdbPairingRequiredException;
import io.github.muntashirakon.adb.AdbStream;

/** 1 回分のミラーリング：ADB 接続 → サーバー転送と起動 → 映像・音声・操作の 3 本。 */
final class ScrcpySession {
    static final String TAG = "FoldMirror";
    private static final String SERVER_VERSION = "5.2";
    private static final String SERVER_ASSET = "scrcpy-server";
    private static final String SERVER_PATH = "/data/local/tmp/foldmirror-server.jar";
    private static final String HELPER_PACKAGE = "io.github.magarin.foldmirror.helper";
    private static final long FLAG_CONFIG = 1L << 62;
    private static final long PTS_MASK = (1L << 61) - 1;

    interface Listener {
        void onVideoSize(int width, int height);

        void onError(String message);
    }

    private final Context context;
    private final String host;
    private final int port;
    private final boolean audio;
    private final Surface surface;
    private final Listener listener;
    private final LinkedBlockingQueue<byte[]> controlQueue = new LinkedBlockingQueue<>();
    private final StringBuffer serverLog = new StringBuffer();
    private final AtomicInteger frames = new AtomicInteger();

    private volatile boolean stopped;
    private volatile boolean serverExited;
    private volatile AdbManager adb;

    ScrcpySession(Context context, String host, int port, boolean audio, Surface surface, Listener listener) {
        this.context = context;
        this.host = host;
        this.port = port;
        this.audio = audio;
        this.surface = surface;
        this.listener = listener;
    }

    void start() {
        new Thread(this::run, "scrcpy-video").start();
    }

    void send(byte[] message) {
        if (!stopped) {
            controlQueue.offer(message);
        }
    }

    int decodedFrames() {
        return frames.get();
    }

    void stop() {
        if (stopped) {
            return;
        }
        stopped = true;
        new Thread(this::closeConnection, "scrcpy-stop").start();
    }

    private void closeConnection() {
        controlQueue.offer(new byte[0]);
        AdbManager current = adb;
        if (current != null) {
            try {
                current.disconnect();
            } catch (IOException e) {
                Log.w(TAG, "disconnect", e);
            }
        }
    }

    private void run() {
        try {
            adb = new AdbManager(context);
            if (!adb.connect(host, port)) {
                throw new ConnectException("connect returned false");
            }
            if (stopped) {
                return;
            }
            pushServer();
            int scid = new SecureRandom().nextInt(Integer.MAX_VALUE);
            String socket = String.format(Locale.US, "localabstract:scrcpy_%08x", scid);
            startServer(scid);
            AdbStream video = openFirstSocket(socket);
            AdbStream sound = audio ? adb.openStream(socket) : null;
            AdbStream control = adb.openStream(socket);
            DataInputStream in = input(video);
            in.readFully(new byte[64]); // 端末名
            startWorker("scrcpy-control", () -> writeControl(control));
            startWorker("scrcpy-device-msg", () -> drain(control));
            if (sound != null) {
                startWorker("scrcpy-audio", () -> playAudio(sound));
            }
            startWorker("helper-grant", this::grantHelper);
            readVideo(in);
        } catch (Exception e) {
            if (!stopped) {
                Log.e(TAG, "session failed", e);
                listener.onError(describe(e));
            }
        } finally {
            stopped = true;
            closeConnection();
        }
    }

    private void pushServer() throws Exception {
        byte[] jar;
        try (InputStream asset = context.getAssets().open(SERVER_ASSET)) {
            ByteArrayOutputStream bytes = new ByteArrayOutputStream();
            byte[] buffer = new byte[16384];
            for (int n; (n = asset.read(buffer)) > 0; ) {
                bytes.write(buffer, 0, n);
            }
            jar = bytes.toByteArray();
        }
        AdbStream sync = adb.openStream("sync:");
        try {
            byte[] target = (SERVER_PATH + ",33188").getBytes(StandardCharsets.UTF_8);
            write(sync, syncPacket("SEND", target.length, target, 0, target.length));
            for (int offset = 0; offset < jar.length; offset += 32 * 1024) {
                int length = Math.min(32 * 1024, jar.length - offset);
                write(sync, syncPacket("DATA", length, jar, offset, length));
            }
            write(sync, syncPacket("DONE", (int) (System.currentTimeMillis() / 1000), jar, 0, 0));
            byte[] status = new byte[8];
            input(sync).readFully(status);
            if (!"OKAY".equals(new String(status, 0, 4, StandardCharsets.US_ASCII))) {
                throw new IOException("Fold8 側へのファイル転送に失敗しました");
            }
        } finally {
            close(sync);
        }
    }

    private static byte[] syncPacket(String id, int value, byte[] data, int offset, int length) {
        return ByteBuffer.allocate(8 + length).order(ByteOrder.LITTLE_ENDIAN)
                .put(id.getBytes(StandardCharsets.US_ASCII)).putInt(value).put(data, offset, length).array();
    }

    private void startServer(int scid) throws Exception {
        String command = "shell:CLASSPATH=" + SERVER_PATH + " app_process / com.genymobile.scrcpy.Server "
                + SERVER_VERSION + String.format(Locale.US, " scid=%08x", scid)
                + " log_level=info tunnel_forward=true control=true video_codec=h264"
                + " max_size=1600 video_bit_rate=8000000 max_fps=60"
                + " audio=" + audio + " audio_codec=raw"
                + " stay_awake=true clipboard_autosync=false 2>&1";
        AdbStream shell = adb.openStream(command);
        startWorker("scrcpy-log", () -> readLog(shell));
    }

    /** Fold8 の「FoldMirror 設定」にワンタップ切替の権限を付ける。未インストールなら何も起きない。 */
    private void grantHelper() {
        AdbStream shell;
        try {
            shell = adb.openStream("shell:pm grant " + HELPER_PACKAGE
                    + " android.permission.WRITE_SECURE_SETTINGS 2>&1");
        } catch (Exception e) {
            Log.d(TAG, "helper grant skipped: " + e.getMessage());
            return;
        }
        byte[] buffer = new byte[1024];
        try {
            for (int n; (n = shell.read(buffer, 0, buffer.length)) >= 0; ) {
                Log.i(TAG, "helper grant: " + new String(buffer, 0, n, StandardCharsets.UTF_8).trim());
            }
        } catch (IOException e) {
            Log.d(TAG, "helper grant finished"); // コマンドが終わるとストリームが閉じる
        }
    }

    private AdbStream openFirstSocket(String socket) throws Exception {
        for (int attempt = 0; attempt < 100 && !stopped && !serverExited; attempt++) {
            AdbStream stream = null;
            try {
                stream = adb.openStream(socket);
                if (stream.read(new byte[1], 0, 1) == 1) {
                    return stream;
                }
            } catch (IOException e) {
                Log.d(TAG, "waiting for server: " + e.getMessage());
            }
            if (stream != null) {
                close(stream);
            }
            Thread.sleep(100);
        }
        throw new IOException("Fold8 側のサーバーが起動しませんでした\n" + logTail());
    }

    private void readVideo(DataInputStream in) throws IOException {
        int codecId = in.readInt();
        if (codecId == 0 || codecId == 1) {
            throw new IOException("Fold8 側で映像を取得できませんでした\n" + logTail());
        }
        VideoDecoder decoder = null;
        byte[] data = new byte[1 << 20];
        try {
            while (!stopped) {
                long head = in.readLong();
                if (head < 0) { // 画面サイズの通知（回転・開閉のたびに届く）
                    int width = (int) head;
                    int height = in.readInt();
                    if (decoder != null) {
                        decoder.release();
                        decoder = null;
                    }
                    decoder = new VideoDecoder(surface, width, height, frames);
                    listener.onVideoSize(width, height);
                    continue;
                }
                int size = in.readInt();
                if (size <= 0 || size > 1 << 24) {
                    throw new IOException("映像データが壊れています");
                }
                if (size > data.length) {
                    data = new byte[size];
                }
                in.readFully(data, 0, size);
                if (decoder != null) {
                    decoder.feed(data, size, head & PTS_MASK, (head & FLAG_CONFIG) != 0);
                }
            }
        } finally {
            if (decoder != null) {
                decoder.release();
            }
        }
    }

    private void playAudio(AdbStream stream) {
        AudioTrack track = null;
        try {
            DataInputStream in = input(stream);
            int codecId = in.readInt();
            if (codecId == 0 || codecId == 1) {
                Log.w(TAG, "audio disabled by device");
                return;
            }
            int minimum = AudioTrack.getMinBufferSize(48000, AudioFormat.CHANNEL_OUT_STEREO,
                    AudioFormat.ENCODING_PCM_16BIT);
            track = new AudioTrack.Builder()
                    .setAudioAttributes(new AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_MEDIA).build())
                    .setAudioFormat(new AudioFormat.Builder().setSampleRate(48000)
                            .setChannelMask(AudioFormat.CHANNEL_OUT_STEREO)
                            .setEncoding(AudioFormat.ENCODING_PCM_16BIT).build())
                    .setBufferSizeInBytes(Math.max(minimum, 48000 * 4 / 5))
                    .setPerformanceMode(AudioTrack.PERFORMANCE_MODE_LOW_LATENCY)
                    .build();
            track.play();
            byte[] data = new byte[1 << 16];
            while (!stopped) {
                in.readLong();
                int size = in.readInt();
                if (size < 0 || size > 1 << 22) {
                    break;
                }
                if (size > data.length) {
                    data = new byte[size];
                }
                in.readFully(data, 0, size);
                // 詰まったら捨てて、遅延が積み上がらないようにする
                track.write(data, 0, size, AudioTrack.WRITE_NON_BLOCKING);
            }
        } catch (IOException | RuntimeException e) {
            if (!stopped) {
                Log.w(TAG, "audio stopped", e);
            }
        } finally {
            if (track != null) {
                track.release();
            }
        }
    }

    private void writeControl(AdbStream control) {
        ByteArrayOutputStream batch = new ByteArrayOutputStream();
        List<byte[]> pending = new ArrayList<>();
        try {
            while (!stopped) {
                pending.add(controlQueue.take());
                controlQueue.drainTo(pending);
                batch.reset();
                for (byte[] message : pending) {
                    batch.write(message);
                }
                pending.clear();
                if (batch.size() > 0 && !stopped) {
                    write(control, batch.toByteArray());
                }
            }
        } catch (IOException | InterruptedException e) {
            if (!stopped) {
                Log.w(TAG, "control stopped", e);
            }
        }
    }

    private void drain(AdbStream stream) {
        byte[] buffer = new byte[4096];
        try {
            while (!stopped && stream.read(buffer, 0, buffer.length) >= 0) {
                // 端末からの通知は使わないので読み捨てる
            }
        } catch (IOException e) {
            Log.d(TAG, "device message stream closed: " + e.getMessage());
        }
    }

    private void readLog(AdbStream shell) {
        byte[] buffer = new byte[4096];
        try {
            int length;
            while ((length = shell.read(buffer, 0, buffer.length)) >= 0) {
                String text = new String(buffer, 0, length, StandardCharsets.UTF_8);
                Log.i(TAG, "server: " + text.trim());
                serverLog.append(text);
                if (serverLog.length() > 4000) {
                    serverLog.delete(0, serverLog.length() - 4000);
                }
            }
        } catch (IOException e) {
            Log.d(TAG, "server log closed: " + e.getMessage());
        } finally {
            serverExited = true;
        }
    }

    private String logTail() {
        String log = serverLog.toString().trim();
        return log.length() > 600 ? log.substring(log.length() - 600) : log;
    }

    private static DataInputStream input(AdbStream stream) {
        // AdbInputStream.read() は符号付きで返すため、必ず BufferedInputStream を挟む
        return new DataInputStream(new BufferedInputStream(stream.openInputStream(), 1 << 16));
    }

    private static void write(AdbStream stream, byte[] bytes) throws IOException {
        stream.write(bytes, 0, bytes.length);
        stream.flush();
    }

    private static void close(AdbStream stream) {
        try {
            stream.close();
        } catch (IOException e) {
            Log.d(TAG, "close: " + e.getMessage());
        }
    }

    private static void startWorker(String name, Runnable task) {
        Thread thread = new Thread(task, name);
        thread.setDaemon(true);
        thread.start();
    }

    private static String describe(Exception e) {
        if (e instanceof AdbPairingRequiredException) {
            return "先に「ペア設定」をしてください。";
        }
        if (e instanceof AdbAuthenticationFailedException) {
            return "認証できませんでした。ペア設定をやり直してください。";
        }
        if (e instanceof ConnectException || e instanceof SocketTimeoutException) {
            return "つながりません。Fold8 のワイヤレスデバッグが ON か、2台が同じ Wi-Fi かを確認してください。";
        }
        String message = e.getMessage();
        return message == null ? e.getClass().getSimpleName() : message;
    }
}
