#!/bin/bash
# nodo for the App Store, app and widget together. Run on the Mac, from any folder:
#   app/scripts/ios-release.sh check             what is missing before a build
#   app/scripts/ios-release.sh upload 20261229.1 archive and upload to App Store Connect (TestFlight); submits nothing for review
# The build number goes to both targets. Data comes from origin/main. Logs: ~/Developer/nodo-builds.
set -euo pipefail
export PATH=/opt/homebrew/bin:/usr/local/bin:$PATH
APP="$(cd "$(dirname "$0")/.." && pwd)"; L=~/Developer/nodo-builds
check() {
  local bad=0
  say() { echo "$1  $2"; [ "$1" = ok ] || bad=1; }
  xcodebuild -checkFirstLaunchStatus >/dev/null 2>&1 && say ok "Xcode components" || say TODO "Open Xcode and install its components"
  [ -f "$L/ExportOptions-upload.plist" ] && say ok "Upload settings" || say TODO "$L/ExportOptions-upload.plist is missing"
  git -C "$APP" fetch -q origin && say ok "GitHub" || say TODO "GitHub cannot be reached"
  [ -z "$(git -C "$APP" status --porcelain --untracked-files=no)" ] && say ok "No local edits" || say TODO "The folder has local edits"
  [ "$(git -C "$APP" rev-parse HEAD)" = "$(git -C "$APP" rev-parse '@{u}')" ] && say ok "Same as GitHub" || say TODO "Run git pull first"
  echo "note Xcode's Apple Account only shows when signing: Xcode > Settings > Accounts"
  return $bad
}
case "${1:-}" in
  check) check ;;
  upload)
    B="${2:-}"; [[ "$B" =~ ^20[0-9]{6}\.[0-9]+$ ]] || { echo "Give a build number such as 20261229.1"; exit 2; }
    [ ! -e "$L/nodo-$B.xcarchive" ] || { echo "Build $B exists already. Use the next number."; exit 2; }
    check
    cd "$APP"; npm ci --no-audit --no-fund; node scripts/build-www.mjs --data-ref=origin/main; npx cap sync ios
    cd ios/App
    xcodebuild -project App.xcodeproj -scheme App -configuration Release -destination generic/platform=iOS -archivePath "$L/nodo-$B.xcarchive" -allowProvisioningUpdates CURRENT_PROJECT_VERSION="$B" archive > "$L/archive-$B.log" 2>&1 || { grep -E 'error:' "$L/archive-$B.log" | sort -u | head; exit 1; }
    A="$L/nodo-$B.xcarchive/Products/Applications/App.app"
    for p in "$A" "$A/PlugIns/NodoWidget.appex"; do
      [ "$(plutil -extract CFBundleVersion raw "$p/Info.plist")" = "$B" ] || { echo "Wrong build number in $p"; exit 1; }
      codesign -d --entitlements - --xml "$p" 2>/dev/null | grep -q group.eu.getnodo.app || { echo "The shared group is missing in $p"; exit 1; }
    done
    cd "$L"
    xcodebuild -exportArchive -archivePath "nodo-$B.xcarchive" -exportOptionsPlist ExportOptions-upload.plist -exportPath "export-$B" -allowProvisioningUpdates > "upload-$B.log" 2>&1 || { grep -E 'error' "upload-$B.log" | sort -u | head; exit 1; }
    echo "UPLOAD-DONE $B" | tee -a "upload-$B.log" ;;
  *) sed -n '2,5p' "$0"; exit 2 ;;
esac
