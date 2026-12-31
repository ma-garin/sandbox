package io.github.magarin.foldmirror;

import android.content.Context;
import android.os.Build;

import org.bouncycastle.asn1.x500.X500Name;
import org.bouncycastle.cert.jcajce.JcaX509v3CertificateBuilder;
import org.bouncycastle.operator.ContentSigner;
import org.bouncycastle.operator.jcajce.JcaContentSignerBuilder;

import java.io.ByteArrayInputStream;
import java.io.File;
import java.math.BigInteger;
import java.nio.file.Files;
import java.security.KeyFactory;
import java.security.KeyPair;
import java.security.KeyPairGenerator;
import java.security.PrivateKey;
import java.security.cert.Certificate;
import java.security.cert.CertificateFactory;
import java.security.spec.PKCS8EncodedKeySpec;
import java.util.Date;
import java.util.concurrent.TimeUnit;

import io.github.muntashirakon.adb.AbsAdbConnectionManager;

/** ADB 接続 1 本分。鍵はアプリ内に保存し、ペア設定を引き継ぐ。 */
final class AdbManager extends AbsAdbConnectionManager {
    private final PrivateKey privateKey;
    private final Certificate certificate;

    AdbManager(Context context) throws Exception {
        setApi(Build.VERSION.SDK_INT);
        setTimeout(15, TimeUnit.SECONDS);
        File dir = context.getFilesDir();
        File keyFile = new File(dir, "adbkey.pk8");
        File certFile = new File(dir, "adbkey.x509");
        createIdentityIfMissing(keyFile, certFile);
        privateKey = KeyFactory.getInstance("RSA")
                .generatePrivate(new PKCS8EncodedKeySpec(Files.readAllBytes(keyFile.toPath())));
        certificate = CertificateFactory.getInstance("X.509")
                .generateCertificate(new ByteArrayInputStream(Files.readAllBytes(certFile.toPath())));
    }

    private static synchronized void createIdentityIfMissing(File keyFile, File certFile) throws Exception {
        if (keyFile.exists() && certFile.exists()) {
            return;
        }
        KeyPairGenerator generator = KeyPairGenerator.getInstance("RSA");
        generator.initialize(2048);
        KeyPair pair = generator.generateKeyPair();
        long now = System.currentTimeMillis();
        long day = 86_400_000L;
        X500Name name = new X500Name("CN=FoldMirror");
        JcaX509v3CertificateBuilder builder = new JcaX509v3CertificateBuilder(name, BigInteger.valueOf(now),
                new Date(now - day), new Date(now + 3650 * day), name, pair.getPublic());
        ContentSigner signer = new JcaContentSignerBuilder("SHA256withRSA").build(pair.getPrivate());
        Files.write(keyFile.toPath(), pair.getPrivate().getEncoded());
        Files.write(certFile.toPath(), builder.build(signer).getEncoded());
    }

    @Override
    protected PrivateKey getPrivateKey() {
        return privateKey;
    }

    @Override
    protected Certificate getCertificate() {
        return certificate;
    }

    @Override
    protected String getDeviceName() {
        return "FoldMirror";
    }
}
