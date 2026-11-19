#!/usr/bin/env bash
# Regenerates the PWA / iOS home-screen icons in clients/web/public from the favicon.
# One-off, offline, macOS only (uses `sips`; no npm dependency). The PNGs are committed,
# so CI and `pnpm build` never run this.
#
#   icon-192.png, icon-512.png   purpose "any"      rounded, as favicon.svg
#   icon-maskable-512.png        purpose "maskable" full-bleed; the bubble already sits
#                                inside the 80% safe zone, so no re-scaling
#   apple-touch-icon.png (180)   full-bleed: iOS applies its own corner mask and paints
#                                transparency black
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
PUB="$ROOT/clients/web/public"
SRC="$ROOT/clients/web/pwa-src"
command -v sips >/dev/null || { echo "sips not found (macOS only)" >&2; exit 1; }

render() { sips -s format png -z "$3" "$3" "$1" --out "$2" >/dev/null; }

render "$PUB/favicon.svg" "$PUB/icon-192.png" 192
render "$PUB/favicon.svg" "$PUB/icon-512.png" 512
render "$SRC/icon-fullbleed.svg" "$PUB/icon-maskable-512.png" 512
render "$SRC/icon-fullbleed.svg" "$PUB/apple-touch-icon.png" 180
echo "wrote icons to $PUB"
