#!/usr/bin/env bash
# Gradle を使わず、SDK の道具だけで APK を作る
set -euo pipefail
cd "$(dirname "$0")"
BT=$(ls -d "$ANDROID_HOME"/build-tools/3[56].* | sort -V | tail -1)
JAR=$(ls "$ANDROID_HOME"/platforms/android-3[56]/android.jar | sort -V | tail -1)
CODE=${VERSION_CODE:-1}; KEY=${KEYSTORE:?}
rm -rf out; mkdir -p out/gen out/classes out/dex out/test out/fonts assets/f
echo "build-tools: $BT / $JAR"

npm pack --silent --pack-destination out/fonts @fontsource/shippori-mincho-b1@6.0.1 @fontsource/biz-udpmincho@6.0.1
for p in shippori-mincho-b1:800:head biz-udpmincho:400:body; do IFS=: read -r n w o <<<"$p"
  mkdir -p "out/fonts/$n"; tar xzf out/fonts/fontsource-"$n"-*.tgz -C "out/fonts/$n"
  cp "out/fonts/$n/package/files/$n-japanese-$w-normal.woff2" "assets/f/$o-ja.woff2"
  cp "out/fonts/$n/package/files/$n-latin-$w-normal.woff2" "assets/f/$o-la.woff2"
  cp "out/fonts/$n/package/LICENSE" "assets/f/$o-LICENSE.txt"
done

javac -encoding UTF-8 -d out/test src/jp/magarin/mincho/Issue.java test/IssueTest.java
java -cp out/test jp.magarin.mincho.IssueTest assets/issue.html

"$BT/aapt2" compile --dir res -o out/res.zip
"$BT/aapt2" link out/res.zip -I "$JAR" --manifest AndroidManifest.xml -A assets --java out/gen -o out/base.apk \
  --min-sdk-version 26 --target-sdk-version 34 --version-code "$CODE" --version-name "1.$CODE"
javac -encoding UTF-8 --release 11 -cp "$JAR" -d out/classes $(find src out/gen -name '*.java')
"$BT/d8" --release --min-api 26 --lib "$JAR" --output out/dex $(find out/classes -name '*.class')
zip -qj out/base.apk out/dex/classes.dex
"$BT/zipalign" -f -P 16 4 out/base.apk out/aligned.apk
[ -f "$KEY" ] || { mkdir -p "$(dirname "$KEY")"; keytool -genkeypair -keystore "$KEY" -storetype PKCS12 -storepass android \
  -alias mincho -keyalg RSA -keysize 2048 -validity 10000 -dname "CN=mincho"; }
"$BT/apksigner" sign --ks "$KEY" --ks-pass pass:android --out out/mincho.apk out/aligned.apk
"$BT/apksigner" verify --print-certs out/mincho.apk | tee out/cert.txt
"$BT/aapt2" dump badging out/mincho.apk | grep -E '^(package|minSdk|targetSdk|launchable)' | tee out/badging.txt
