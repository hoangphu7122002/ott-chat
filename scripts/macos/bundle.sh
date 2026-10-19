#!/usr/bin/env bash
# Build and sign clients/macos/build/<Name>.app (L1, L3). Usage: bundle.sh [OttApp|OttAdmin]
set -euo pipefail
NAME="${1:-OttApp}"
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
MAC="$ROOT/clients/macos"
case "$NAME" in
  OttApp)   PLIST="$MAC/Resources/Info.plist" ;;
  OttAdmin) PLIST="$MAC/Resources/AdminInfo.plist" ;;
  *) echo "usage: bundle.sh [OttApp|OttAdmin]" >&2; exit 2 ;;
esac
if [ ! -f "$PLIST" ]; then echo "skip $NAME: $PLIST missing"; exit 0; fi

security find-identity -p codesigning | grep -qF '"ott-chat Dev"' \
  || { echo "no 'ott-chat Dev' identity: run scripts/macos/make-cert.sh (make mac-cert)" >&2; exit 1; }

cd "$MAC"
swift build -c release --product "$NAME"
BIN="$(swift build -c release --show-bin-path)"
APP="$MAC/build/$NAME.app"
rm -rf "$APP"
mkdir -p "$APP/Contents/MacOS" "$APP/Contents/Resources"
cp "$BIN/$NAME" "$APP/Contents/MacOS/$NAME"
cp "$PLIST" "$APP/Contents/Info.plist"

codesign --force --options runtime --timestamp=none -s "ott-chat Dev" "$APP"
codesign -dv --verbose=2 "$APP"
codesign --verify --strict --verbose=2 "$APP"
echo "built $APP"
