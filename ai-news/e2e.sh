#!/usr/bin/env bash
# 閉じた画面・開いた画面・圏外・ダーク表示を、実際のAPKで確かめる
set -uo pipefail
O=ai-news/out; mkdir -p $O/shots; R=$O/e2e.txt; : > $R; bad=0
page(){ for _ in 1 2 3 4 5 6; do adb shell uiautomator dump /sdcard/u.xml >/dev/null 2>&1; p=$(adb shell cat /sdcard/u.xml | grep -oE '[0-9]+(–[0-9]+)? / [0-9]+' | head -1); [ -n "$p" ] && { echo "$p"; return; }; sleep 2; done; echo none; }
shot(){ adb exec-out screencap -p > $O/shots/$1.png; }
t(){ if [[ "$2" =~ $3 ]]; then echo "OK  $1: $2" | tee -a $R; else echo "NG  $1: $2 (期待 $3)" | tee -a $R; bad=1; fi; }
adb shell settings put global hide_error_dialogs 1
adb shell svc wifi disable; adb shell svc data disable
adb shell wm density 420; adb shell wm size 1080x2520; sleep 3
for i in "$(adb shell wm size | tr '\n' ' ')"; do echo "$i" | tee -a $R; done
adb install -r $O/ai-news.apk | tail -1 | tee -a $R
adb logcat -c; adb shell am start -W -n jp.magarin.mincho/.MainActivity | grep -E 'Status|TotalTime' | tee -a $R; sleep 6
t "閉じた画面・圏外で起動" "$(page)" '^1 / [0-9]+$'; shot 1-cover
adb shell input swipe 950 1300 120 1300 180; sleep 2
shot 2-swiped
# 1回のスワイプで必ず1ページ動くかを、往復で数える（画面の読み取りを始めたあと）
miss=0; n=0; log=""; prev=$(page); prev=${prev%% *}
for k in 1 1 1 1 -1 -1 -1 -1 -1 1 1 1 1; do
  want=$((prev+k)); [ "$want" -lt 1 ] && continue; n=$((n+1))
  if [ "$k" -gt 0 ]; then adb shell input swipe 950 1300 120 1300 180; else adb shell input swipe 120 1300 950 1300 180; fi
  sleep 1.5; now=$(page); now=${now%% *}; [ "$now" = "$want" ] || miss=$((miss+1)); log="$log $now"; prev=$now
done
t "反復スワイプ${n}回で外れた回数" "$miss ($log )" '^0 '
# 起動直後にめくる。画面の読み取りは操作のあとに1回だけ行い、試験側の負荷を除く
got=""; for _ in 1 2 3 4 5; do adb shell am force-stop jp.magarin.mincho; sleep 1; adb shell am start -W -n jp.magarin.mincho/.MainActivity >/dev/null; sleep 3
  for _ in 1 2 3; do adb shell input swipe 950 1300 120 1300 180; sleep 1.2; done; r=$(page); got="$got ${r%% *}"; done
t "起動直後のスワイプ3回を5度" "$got" '^ 4 4 4 4 4$'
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
# ウィジェット: 試験用の画面に5つの大きさで並べ、見出しのタップまで確かめる
W=jp.magarin.widgethost
adb install -r $O/widget-host.apk | tail -1; adb shell appwidget grantbind --package $W --user 0
texts(){ adb shell uiautomator dump /sdcard/w.xml >/dev/null 2>&1; adb shell cat /sdcard/w.xml; }
adb shell cmd uimode night no; adb shell wm size 1080x2520; sleep 3
adb shell am force-stop jp.magarin.mincho; adb shell am start -W -n $W/.Host >/dev/null; sleep 5; shot w1-cover
x=$(texts); t "ウィジェット5つが見出しを表示" "$(grep -o 'text="中東、ふたたび戦火"' <<<"$x" | wc -l)" '^5$'
t "大きさで本数が変わる" "$(grep -o 'text="早大、19年ぶり往路優勝"' <<<"$x" | wc -l)" '^1$'
t "最小サイズの日付" "$(grep -o 'text="1/3"' <<<"$x" | wc -l)" '^1$'
t "要対応の印" "$(grep -o 'text="要対応"' <<<"$x" | wc -l)" '^3$'
b=$(grep -oE 'text="米5州、AI攻撃で緊急事態"[^>]*bounds="[^"]+"' <<<"$x" | tail -1 | grep -oE '[0-9]+' | tail -4 | tr '\n' ' '); read -r x1 y1 x2 y2 <<<"$b"
adb shell input tap $(((x1+x2)/2)) $(((y1+y2)/2)); sleep 7
t "見出しのタップで記事が開く" "$(for _ in 1 2 3 4 5; do r=$(texts | grep -o '米バージニア州' | head -1); [ -n "$r" ] && { echo "$r"; break; }; sleep 2; done)" '米バージニア州'; shot w2-opened
t "開いた記事のページ" "$(page)" '^[5-7] / '
adb shell input keyevent HOME; sleep 2; adb shell am start -W -n $W/.Host >/dev/null; sleep 3
b=$(texts | grep -oE 'text="早大、19年ぶり往路優勝"[^>]*bounds="[^"]+"' | tail -1 | grep -oE '[0-9]+' | tail -4 | tr '\n' ' '); read -r x1 y1 x2 y2 <<<"$b"
adb shell input tap $(((x1+x2)/2)) $(((y1+y2)/2)); sleep 5
t "起動中でも別の記事に移る" "$(page)" '^[89] / '
adb shell am force-stop $W; adb shell cmd uimode night yes; adb shell wm size 2256x2504; sleep 3
adb shell am start -W -n $W/.Host >/dev/null; sleep 5; shot w3-main-dark
adb logcat -d > $O/logcat.txt; t "異常終了なし" "$(grep -cE 'FATAL EXCEPTION.*|Process: jp.magarin.mincho' $O/logcat.txt)" '^0$'
echo "WebView $(adb shell dumpsys webviewupdate | grep -m1 'Current WebView')" >> $R
echo $bad > $O/bad
