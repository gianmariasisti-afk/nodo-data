#!/bin/sh
# Checks the widget's rules and draws it from the repo's data. On a Mac: app/ios/App/NodoWidget/checks/run.sh [folder for the PNGs]
set -e
D="$(cd "$(dirname "$0")/.." && pwd)"; OUT="${1:-/tmp/nodo-widget}"; mkdir -p "$OUT"
swiftc -swift-version 5 -target "$(uname -m)-apple-macos14" -o "$OUT/check" "$D/NodoWidgetCore.swift" "$D/NodoWidgetView.swift" "$D/checks/main.swift"
"$OUT/check" "$D/../../../../v1" "$OUT" "$D/Fonts"
