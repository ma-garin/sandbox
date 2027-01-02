#!/usr/bin/env bash
# 閉じた画面・開いた画面・圏外・ダーク表示を、実際のAPKで確かめる
set -uo pipefail
O=mincho/out; mkdir -p $O/shots; R=$O/e2e.txt; : > $R; bad=0
page(){ for _ in 1 2 3 4 5 6; do adb shell uiautomator dump /sdcard/u.xml >/dev/null 2>&1; p=$(adb shell cat /sdcard/u.xml | grep -oE '[0-9]+(–[0-9]+)? / [0-9]+' | head -1); [ -n "$p" ] && { echo "$p"; return; }; sleep 2; done; echo none; }
shot(){ adb exec-out screencap -p > $O/shots/$1.png; }
t(){ if [[ "$2" =~ $3 ]]; then echo "OK  $1: $2" | tee -a $R; else echo "NG  $1: $2 (期待 $3)" | tee -a $R; bad=1; fi; }
adb shell settings put global hide_error_dialogs 1
adb shell svc wifi disable; adb shell svc data disable
adb shell wm density 420; adb shell wm size 1080x2520; sleep 3
for i in "$(adb shell wm size | tr '\n' ' ')"; do echo "$i" | tee -a $R; done
adb install -r $O/mincho.apk | tail -1 | tee -a $R
adb logcat -c; adb shell am start -W -n jp.magarin.mincho/.MainActivity | grep -E 'Status|TotalTime' | tee -a $R; sleep 6
t "閉じた画面・圏外で起動" "$(page)" '^1 / [0-9]+$'; shot 1-cover
for _ in 1 2 3; do adb shell input swipe 950 1300 120 1300 180; sleep 2; done
t "スワイプ3回" "$(page)" '^4 / '; shot 2-swiped
pid=$(adb shell pidof jp.magarin.mincho)
adb shell wm size 2256x2504; sleep 4; adb exec-out screencap -p | head -c 24 | tail -c 8 | xxd -p | tee -a $R
t "開くと見開きで同じ記事" "$(page)" '^3–4 / '; shot 3-main
adb shell input tap 2150 1200; sleep 2; t "右端タップで次の見開き" "$(page)" '^5–6 / '; shot 4-next
adb shell input tap 100 1200; sleep 2; t "左端タップで戻る" "$(page)" '^3–4 / '
adb shell wm size 1080x2520; sleep 4; t "閉じても読んでいた場所" "$(page)" '^[34] / '
t "開閉でアプリが作り直されない" "$([ "$pid" = "$(adb shell pidof jp.magarin.mincho)" ] && echo same || echo changed)" same
for i in 05 06 07 08 09 10 11 12; do adb shell input swipe 950 1300 120 1300 180; sleep 2; shot p$i; done
adb shell input keyevent BACK; sleep 2; t "戻るで1面" "$(page)" '^1 / '
adb shell input keyevent BACK; sleep 2; t "1面で戻ると終了" "$(adb shell dumpsys activity activities | grep -E 'ResumedActivity' | grep -c mincho)" '^0$'
adb shell cmd uimode night yes; adb shell wm size 2256x2504; sleep 3
adb shell am start -W -n jp.magarin.mincho/.MainActivity >/dev/null; sleep 5; t "ダーク表示で起動" "$(page)" '^1–2 / '; shot 5-dark
adb logcat -d > $O/logcat.txt; t "異常終了なし" "$(grep -cE 'FATAL EXCEPTION.*|Process: jp.magarin.mincho' $O/logcat.txt)" '^0$'
echo "WebView $(adb shell dumpsys webviewupdate | grep -m1 'Current WebView')" >> $R
echo $bad > $O/bad
