package io.github.magarin.foldmirror;

import android.content.Context;
import android.net.nsd.NsdManager;
import android.net.nsd.NsdServiceInfo;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.util.Log;

import java.net.Inet4Address;
import java.net.InetAddress;
import java.net.NetworkInterface;
import java.net.SocketException;
import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/** ワイヤレスデバッグの接続先とペア設定画面を mDNS で探す。状態はメインスレッドだけで扱う。 */
final class Discovery {
    static final class Endpoint {
        final String host;
        final int port;

        Endpoint(String host, int port) {
            this.host = host;
            this.port = port;
        }

        /** "192.168.1.10:37123" を読む。形式が違えば null。 */
        static Endpoint parse(String text) {
            int colon = text.lastIndexOf(':');
            if (colon <= 0) {
                return null;
            }
            try {
                String host = text.substring(0, colon).trim().replace("[", "").replace("]", "");
                int port = Integer.parseInt(text.substring(colon + 1).trim());
                return host.isEmpty() || port <= 0 || port > 65535 ? null : new Endpoint(host, port);
            } catch (NumberFormatException e) {
                return null;
            }
        }

        @Override
        public String toString() {
            return host + ":" + port;
        }
    }

    private final NsdManager nsd;
    private final Handler main = new Handler(Looper.getMainLooper());
    private final Runnable onChanged;
    private final Map<String, Endpoint> connect = new LinkedHashMap<>();
    private final Map<String, Endpoint> pairing = new LinkedHashMap<>();
    private final ArrayDeque<Runnable> resolveQueue = new ArrayDeque<>();
    private final List<NsdManager.DiscoveryListener> listeners = new ArrayList<>();
    private boolean resolving;

    Discovery(Context context, Runnable onChanged) {
        this.nsd = context.getSystemService(NsdManager.class);
        this.onChanged = onChanged;
    }

    List<Endpoint> connectable() {
        return new ArrayList<>(connect.values());
    }

    List<Endpoint> pairable() {
        return new ArrayList<>(pairing.values());
    }

    void start() {
        stop();
        connect.clear();
        pairing.clear();
        discover("_adb-tls-connect._tcp", connect);
        discover("_adb-tls-pairing._tcp", pairing);
        onChanged.run();
    }

    void stop() {
        for (NsdManager.DiscoveryListener listener : listeners) {
            try {
                nsd.stopServiceDiscovery(listener);
            } catch (IllegalArgumentException e) {
                Log.d(ScrcpySession.TAG, "discovery already stopped");
            }
        }
        listeners.clear();
        resolveQueue.clear();
        resolving = false;
    }

    private void discover(String type, Map<String, Endpoint> target) {
        NsdManager.DiscoveryListener listener = new NsdManager.DiscoveryListener() {
            @Override
            public void onServiceFound(NsdServiceInfo info) {
                main.post(() -> {
                    resolveQueue.add(() -> resolve(info, target));
                    next();
                });
            }

            @Override
            public void onServiceLost(NsdServiceInfo info) {
                main.post(() -> {
                    if (target.remove(info.getServiceName()) != null) {
                        onChanged.run();
                    }
                });
            }

            @Override
            public void onStartDiscoveryFailed(String serviceType, int errorCode) {
                Log.w(ScrcpySession.TAG, "discovery failed " + serviceType + " " + errorCode);
            }

            @Override
            public void onStopDiscoveryFailed(String serviceType, int errorCode) {
                Log.w(ScrcpySession.TAG, "discovery stop failed " + serviceType + " " + errorCode);
            }

            @Override
            public void onDiscoveryStarted(String serviceType) {
            }

            @Override
            public void onDiscoveryStopped(String serviceType) {
            }
        };
        listeners.add(listener);
        nsd.discoverServices(type, NsdManager.PROTOCOL_DNS_SD, listener);
    }

    private void next() {
        Runnable task = resolving ? null : resolveQueue.poll();
        if (task != null) {
            resolving = true;
            task.run();
        }
    }

    private void done() {
        resolving = false;
        next();
    }

    @SuppressWarnings("deprecation")
    private void resolve(NsdServiceInfo info, Map<String, Endpoint> target) {
        nsd.resolveService(info, new NsdManager.ResolveListener() {
            @Override
            public void onResolveFailed(NsdServiceInfo failed, int errorCode) {
                main.post(Discovery.this::done);
            }

            @Override
            public void onServiceResolved(NsdServiceInfo resolved) {
                main.post(() -> {
                    InetAddress address = preferIpv4(resolved);
                    if (address != null && !isOwnAddress(address)) {
                        target.put(resolved.getServiceName(),
                                new Endpoint(address.getHostAddress(), resolved.getPort()));
                        onChanged.run();
                    }
                    done();
                });
            }
        });
    }

    @SuppressWarnings("deprecation")
    private static InetAddress preferIpv4(NsdServiceInfo info) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
            for (InetAddress address : info.getHostAddresses()) {
                if (address instanceof Inet4Address) {
                    return address;
                }
            }
        }
        return info.getHost();
    }

    /** タブレット自身のワイヤレスデバッグは一覧に出さない。 */
    private static boolean isOwnAddress(InetAddress address) {
        try {
            for (NetworkInterface network : Collections.list(NetworkInterface.getNetworkInterfaces())) {
                if (Collections.list(network.getInetAddresses()).contains(address)) {
                    return true;
                }
            }
        } catch (SocketException e) {
            Log.w(ScrcpySession.TAG, "network interfaces", e);
        }
        return false;
    }
}
