#!/bin/sh
# Xcode Cloud runs this right after it clones the repo, before it resolves Swift packages.
# The iOS project needs two things that are not in git: app/node_modules (the Capacitor plugins that
# CapApp-SPM/Package.swift points to) and the web app copied into the project (app/www, App/App/public).
# This does what `npm install && npm run sync` does on the Mac.
set -e

# Node comes from nodejs.org, checked against its published SHA-256, with retries. Homebrew is only the fallback:
# it no longer has prebuilt packages for Intel Macs and gives no retry when a download fails.
NODE_DIST="${NODE_DIST:-https://nodejs.org/dist/latest-v22.x}"
install_node() {
  case "$(uname -m)" in arm64) arch=arm64 ;; *) arch=x64 ;; esac
  dir="$(mktemp -d)"
  curl -fsSL --retry 5 --retry-all-errors --retry-delay 5 "$NODE_DIST/SHASUMS256.txt" -o "$dir/sums" || return 1
  file="$(awk -v a="darwin-$arch.tar.gz" 'index($2, a) { print $2; exit }' "$dir/sums")"
  [ -n "$file" ] || return 1
  curl -fsSL --retry 5 --retry-all-errors --retry-delay 5 "$NODE_DIST/$file" -o "$dir/$file" || return 1
  (cd "$dir" && grep " $file\$" sums | shasum -a 256 -c -) || return 1
  tar -xzf "$dir/$file" -C "$dir" || return 1
  PATH="$dir/${file%.tar.gz}/bin:$PATH"; export PATH
}
echo "post-clone: machine $(uname -m)"
if ! command -v node >/dev/null 2>&1; then
  echo "post-clone: installing Node"
  install_node || {
    echo "post-clone: nodejs.org failed, trying Homebrew"
    HOMEBREW_NO_AUTO_UPDATE=1 HOMEBREW_NO_INSTALL_CLEANUP=1 brew install node
  }
fi
node --version
npm --version

cd "$CI_PRIMARY_REPOSITORY_PATH/app"
echo "post-clone: npm ci"
n=1
until npm ci --no-audit --no-fund; do
  [ "$n" -lt 3 ] || { echo "post-clone: npm ci failed 3 times"; exit 1; }
  n=$((n + 1)); sleep 10
done
echo "post-clone: web app and Capacitor sync"
node scripts/build-www.mjs
npx cap sync ios

# Xcode Cloud refuses to resolve Swift packages by itself: it wants Package.resolved in the project. One is in git
# (capacitor-swift-pm pinned to the version in app/package.json). Resolving here as well rewrites it in the format
# this Xcode expects, so the build does not depend on the committed file being current. Not fatal if it fails.
cd "$CI_PRIMARY_REPOSITORY_PATH/app/ios/App"
xcodebuild -resolvePackageDependencies -project App.xcodeproj || echo "Package resolution in ci_post_clone failed; the build uses the committed Package.resolved"
