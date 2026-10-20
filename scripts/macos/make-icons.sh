#!/usr/bin/env bash
# Regenerate clients/macos/Resources/{AppIcon,AdminIcon}.icns from make-icons.swift.
set -euo pipefail
D="$(cd "$(dirname "$0")" && pwd)"
RES="$D/../../clients/macos/Resources"
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT
swift "$D/make-icons.swift" "$TMP"
for name in AppIcon AdminIcon; do
  iconutil -c icns "$TMP/$name.iconset" -o "$RES/$name.icns"
  echo "wrote $RES/$name.icns"
done
