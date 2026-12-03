#!/usr/bin/env bash
# Smoke test on an emulator (used by .github/workflows/android.yml): install, open, wait for the web app,
# screenshots of the launch and the first screen, light and dark, the Back button, and a crash check in logcat.
set -u
APK="$1"; OUT="$2"; PKG=eu.getnodo.app
mkdir -p "$OUT"
adb install -r "$APK"
adb logcat -c
shot() { adb exec-out screencap -p > "$OUT/$1.png"; }
adb shell am start -W -n $PKG/.MainActivity
sleep 1; shot 01-launch
sleep 14; shot 02-first-screen
adb shell input keyevent KEYCODE_BACK; sleep 2; shot 03-after-back
adb shell am start -W -n $PKG/.MainActivity; sleep 4
adb shell "cmd uimode night yes"; sleep 5; shot 04-dark
adb shell "cmd uimode night no"; sleep 2
# The sign-in return link must open nodo (no session is made: the code is fake).
adb shell am start -W -a android.intent.action.VIEW -d "eu.getnodo.app://auth?code=smoke" ; sleep 3; shot 05-auth-link
adb shell dumpsys window | grep -E "mCurrentFocus" > "$OUT/focus.txt" || true
adb logcat -d > "$OUT/logcat.txt"
grep -E "Capacitor/Console|chromium.*Console" "$OUT/logcat.txt" > "$OUT/console.txt" || true
if grep -qE "FATAL EXCEPTION|ANR in $PKG" "$OUT/logcat.txt"; then
  echo "::error::nodo crashed or froze on the emulator"; grep -A20 -E "FATAL EXCEPTION|ANR in" "$OUT/logcat.txt" | head -60; exit 1
fi
echo "No crash. Screenshots in $OUT"
