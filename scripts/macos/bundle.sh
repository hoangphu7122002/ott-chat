#!/usr/bin/env bash
# Build and sign clients/macos/build/<Name>.app (L1, L3). Usage: bundle.sh [OttApp|OttAdmin]
# A name given on the command line must have its plist: a missing one is an error. With no
# argument the default app is built, and skipped quietly when it has no plist.
set -euo pipefail
EXPLICIT=0; [ $# -ge 1 ] && EXPLICIT=1
NAME="${1:-OttApp}"
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
MAC="$ROOT/clients/macos"
case "$NAME" in
  OttApp)   PLIST="$MAC/Resources/Info.plist";      ICON="$MAC/Resources/AppIcon.icns" ;;
  OttAdmin) PLIST="$MAC/Resources/AdminInfo.plist"; ICON="$MAC/Resources/AdminIcon.icns" ;;
  *) echo "usage: bundle.sh [OttApp|OttAdmin]" >&2; exit 2 ;;
esac
if [ ! -f "$PLIST" ]; then
  if [ "$EXPLICIT" = 1 ]; then echo "ERROR: $NAME requested but $PLIST is missing" >&2; exit 1; fi
  echo "skip $NAME: $PLIST missing"; exit 0
fi

# Valid identities only (-v): an untrusted self-signed cert is listed without -v but cannot sign.
# Sign by SHA-1 hash, never by name, so a second cert with the same name cannot be picked.
SIGN_HASH="$(security find-identity -v -p codesigning | awk -v n='"ott-chat Dev"' 'index($0,n){print $2; exit}')"
[ -n "$SIGN_HASH" ] \
  || { echo "no valid 'ott-chat Dev' identity: run scripts/macos/make-cert.sh (make mac-cert); it also retries the trust step" >&2; exit 1; }

cd "$MAC"
# The import check makes a wrong-way import (a module the target does not declare) a build error.
CHECK=(--explicit-target-dependency-import-check error)
swift build -c release "${CHECK[@]}" --product "$NAME"
BIN="$(swift build -c release --show-bin-path)"
APP="$MAC/build/$NAME.app"
rm -rf "$APP"
mkdir -p "$APP/Contents/MacOS" "$APP/Contents/Resources"
cp "$BIN/$NAME" "$APP/Contents/MacOS/$NAME"
cp "$PLIST" "$APP/Contents/Info.plist"
# Named by CFBundleIconFile in the plist; regenerate with scripts/macos/make-icons.sh.
cp "$ICON" "$APP/Contents/Resources/"
# SwiftPM resource bundles (<Package>_<Target>.bundle), looked up at runtime through Bundle.module.
for b in "$BIN"/*_*.bundle; do
  [ -e "$b" ] || continue
  cp -R "$b" "$APP/Contents/Resources/"
done

codesign --force --options runtime --timestamp=none -s "$SIGN_HASH" "$APP"
codesign -dv --verbose=2 "$APP"
codesign --verify --strict --verbose=2 "$APP"
echo "built $APP"
