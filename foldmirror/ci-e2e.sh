#!/usr/bin/env bash
# エミュレータ上で、配布するものと同じ APK を入れて E2E を実行する。
set -uxo pipefail
cd "$(dirname "$0")"
mkdir -p out
adb tcpip 5555
sleep 5
adb wait-for-device
adb install -r app/build/outputs/apk/debug/app-debug.apk
adb install -r helper/build/outputs/apk/debug/helper-debug.apk
adb install -r app/build/outputs/apk/androidTest/debug/app-debug-androidTest.apk
adb shell am instrument -w io.github.magarin.foldmirror.test/androidx.test.runner.AndroidJUnitRunner | tee out/e2e.txt
adb pull /sdcard/Android/data/io.github.magarin.foldmirror/files/shots out/ || true
adb logcat -d | grep -E "FoldMirror|scrcpy|AndroidRuntime|TestRunner|adbd" | tail -400 > out/logcat.txt || true
grep -q "^OK (" out/e2e.txt
