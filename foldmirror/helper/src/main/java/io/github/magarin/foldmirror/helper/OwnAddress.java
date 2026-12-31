package io.github.magarin.foldmirror.helper;

import android.content.Context;
import android.net.nsd.NsdManager;
import android.net.nsd.NsdServiceInfo;
import android.os.Handler;
import android.os.Looper;
import android.util.Log;

import java.net.InetAddress;
import java.net.NetworkInterface;
import java.net.SocketException;
import java.util.ArrayDeque;
import java.util.Collections;

/** この端末のワイヤレスデバッグの「IPアドレス:ポート」を mDNS で調べる（手動接続用）。 */
final class OwnAddress {
    private static final String TAG = "FoldMirrorSettings";
    private final NsdManager nsd;
    private final Handler main = new Handler(Looper.getMainLooper());
    private final ArrayDeque<NsdServiceInfo> queue = new ArrayDeque<>();
    private NsdManager.DiscoveryListener listener;
    private boolean resolving;
    private String value;

    OwnAddress(Context context) {
        nsd = context.getSystemService(NsdManager.class);
    }

    String value() {
        return value;
    }

    void start() {
        stop();
        listener = new NsdManager.DiscoveryListener() {
            @Override
            public void onServiceFound(NsdServiceInfo info) {
                main.post(() -> {
                    queue.add(info);
                    next();
                });
            }

            @Override
            public void onServiceLost(NsdServiceInfo info) {
            }

            @Override
            public void onDiscoveryStarted(String type) {
            }

            @Override
            public void onDiscoveryStopped(String type) {
            }

            @Override
            public void onStartDiscoveryFailed(String type, int error) {
                Log.w(TAG, "discovery failed " + error);
            }

            @Override
            public void onStopDiscoveryFailed(String type, int error) {
                Log.w(TAG, "discovery stop failed " + error);
            }
        };
        nsd.discoverServices("_adb-tls-connect._tcp", NsdManager.PROTOCOL_DNS_SD, listener);
    }

    void stop() {
        if (listener != null) {
            try {
                nsd.stopServiceDiscovery(listener);
            } catch (IllegalArgumentException e) {
                Log.d(TAG, "discovery already stopped");
            }
            listener = null;
        }
        queue.clear();
        resolving = false;
        value = null;
    }

    @SuppressWarnings("deprecation")
    private void next() {
        NsdServiceInfo info = resolving ? null : queue.poll();
        if (info == null) {
            return;
        }
        resolving = true;
        nsd.resolveService(info, new NsdManager.ResolveListener() {
            @Override
            public void onResolveFailed(NsdServiceInfo failed, int error) {
                main.post(() -> {
                    resolving = false;
                    next();
                });
            }

            @Override
            public void onServiceResolved(NsdServiceInfo resolved) {
                main.post(() -> {
                    InetAddress host = resolved.getHost();
                    if (host != null && isOwn(host)) {
                        value = host.getHostAddress() + ":" + resolved.getPort();
                    }
                    resolving = false;
                    next();
                });
            }
        });
    }

    private static boolean isOwn(InetAddress address) {
        try {
            for (NetworkInterface network : Collections.list(NetworkInterface.getNetworkInterfaces())) {
                if (Collections.list(network.getInetAddresses()).contains(address)) {
                    return true;
                }
            }
        } catch (SocketException e) {
            Log.w(TAG, "network interfaces", e);
        }
        return false;
    }
}
