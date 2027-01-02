#!/usr/bin/env bash
# Gradle を使わず、SDK の道具だけで APK を作る
set -euo pipefail
cd "$(dirname "$0")"
BT=$(ls -d "$ANDROID_HOME"/build-tools/3[56].* | sort -V | tail -1)
JAR=$(ls "$ANDROID_HOME"/platforms/android-3[56]/android.jar | sort -V | tail -1)
CODE=${VERSION_CODE:-1}; KEY=${KEYSTORE:?}
rm -rf out; mkdir -p out/test out/fonts assets/f
echo "build-tools: $BT / $JAR"

npm pack --silent --pack-destination out/fonts @fontsource/zen-kaku-gothic-new@6.0.1 @fontsource/biz-udpmincho@6.0.1
for p in zen-kaku-gothic-new:900:head biz-udpmincho:400:body; do IFS=: read -r n w o <<<"$p"
  mkdir -p "out/fonts/$n"; tar xzf out/fonts/fontsource-"$n"-*.tgz -C "out/fonts/$n"
  cp "out/fonts/$n/package/files/$n-japanese-$w-normal.woff2" "assets/f/$o-ja.woff2"
  cp "out/fonts/$n/package/files/$n-latin-$w-normal.woff2" "assets/f/$o-la.woff2"
  cp "out/fonts/$n/package/LICENSE" "assets/f/$o-LICENSE.txt"
done

javac -encoding UTF-8 -d out/test src/jp/magarin/mincho/Issue.java test/IssueTest.java
java -cp out/test jp.magarin.mincho.IssueTest assets/issue.html

[ -f "$KEY" ] || { mkdir -p "$(dirname "$KEY")"; keytool -genkeypair -keystore "$KEY" -storetype PKCS12 -storepass android \
  -alias mincho -keyalg RSA -keysize 2048 -validity 10000 -dname "CN=mincho"; }

# make_apk 出力名 フォルダ: src・res・assets・AndroidManifest.xml から署名済みAPKを作る
make_apk() {
  local w="out/$1" d="$2" a=(); mkdir -p "$w/gen" "$w/classes" "$w/dex"
  [ -d "$d/assets" ] && a=(-A "$d/assets")
  "$BT/aapt2" compile --dir "$d/res" -o "$w/res.zip"
  "$BT/aapt2" link "$w/res.zip" -I "$JAR" --manifest "$d/AndroidManifest.xml" "${a[@]}" --java "$w/gen" -o "$w/base.apk" \
    --min-sdk-version 26 --target-sdk-version 34 --version-code "$CODE" --version-name "1.$CODE"
  javac -encoding UTF-8 --release 11 -cp "$JAR" -d "$w/classes" $(find "$d/src" "$w/gen" -name '*.java')
  "$BT/d8" --release --min-api 26 --lib "$JAR" --output "$w/dex" $(find "$w/classes" -name '*.class')
  zip -qj "$w/base.apk" "$w/dex/classes.dex"
  "$BT/zipalign" -f -P 16 4 "$w/base.apk" "$w/aligned.apk"
  "$BT/apksigner" sign --ks "$KEY" --ks-pass pass:android --out "out/$1.apk" "$w/aligned.apk"
}
make_apk ai-news .
make_apk widget-host test/host   # ウィジェットを並べて試験するためのアプリ。配布しない
"$BT/apksigner" verify --print-certs out/ai-news.apk | tee out/cert.txt
"$BT/aapt2" dump badging out/ai-news.apk | grep -E '^(package|minSdk|targetSdk|application-label:|launchable)' | tee out/badging.txt
