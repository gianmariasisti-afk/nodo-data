#!/bin/bash
# Store picture of the widget: the debug app in the simulator, demo files, a chosen day. Run on the Mac.
#   app/ios/WidgetShot/shoot.sh <simulator id> <day> <light|dark> <file ids...>   → /tmp/nodo-shot/8-final.png
set -u
D="$(cd "$(dirname "$0")" && pwd)"; S=$1; DAY=$2; LOOK=$3; shift 3
APP=~/Developer/nodo-widget-build/Build/Products/Debug-iphonesimulator/App.app
rm -rf /tmp/nodo-shot; mkdir -p /tmp/nodo-shot
xcrun simctl boot "$S" 2>/dev/null; xcrun simctl bootstatus "$S" -b >/dev/null
xcrun simctl ui "$S" appearance "$LOOK"
xcrun simctl status_bar "$S" override --time 9:41 --batteryState discharging --batteryLevel 100 --cellularBars 4 --wifiBars 3
xcrun simctl uninstall "$S" eu.getnodo.app; xcrun simctl install "$S" "$APP" && echo INSTALLED
G=$(xcrun simctl get_app_container "$S" eu.getnodo.app group.eu.getnodo.app); echo "GROUP $G"
mkdir -p "$G/Library/Preferences"
/usr/bin/python3 - "$G/Library/Preferences/group.eu.getnodo.app.plist" "$DAY" "$@" <<'P'
import plistlib, sys
plistlib.dump({"nodo.pictureDay": sys.argv[2], "nodo.follow": sorted(sys.argv[3:])}, open(sys.argv[1], "wb"))
P
xcodebuild test -project "$D/WidgetShot.xcodeproj" -scheme WidgetShot -destination "id=$S" -derivedDataPath ~/Developer/nodo-shot-build > /tmp/nodo-shot/test.log 2>&1; echo "TEST $?"
ls /tmp/nodo-shot
