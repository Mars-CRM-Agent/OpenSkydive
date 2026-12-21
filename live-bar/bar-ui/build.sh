#!/usr/bin/env bash
set -euo pipefail
DIR="$(cd "$(dirname "$0")" && pwd)"
APP="$DIR/SkydiveBar.app"
rm -rf "$APP"
mkdir -p "$APP/Contents/MacOS" "$APP/Contents/Resources"
cp "$DIR/Info.plist" "$APP/Contents/Info.plist"
swiftc -O -swift-version 5 \
  -framework AppKit -framework Carbon -framework Foundation \
  "$DIR"/*.swift \
  -o "$APP/Contents/MacOS/SkydiveBar"
codesign --force --sign - "$APP"
codesign --verify --strict "$APP"
echo "BUILT: $APP"
