#!/usr/bin/env bash
# Bundles one service's Lambda entrypoint into a single file, ready to zip.
#
#   ./scripts/bundle-service.sh identity
#
# AGENTS rule 8: esbuild, target node22, arm64, and **never ship node_modules**.
# A bundle is one file the runtime reads once; a node_modules tree is thousands
# of stat() calls on every cold start.
set -euo pipefail

SERVICE="${1:?usage: bundle-service.sh <service> [entrypoint]}"
# A service may deploy more than one function — chat serves HTTP and a
# WebSocket, each its own Lambda with its own alias so they roll back apart.
ENTRYPOINT="${2:-http}"
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"

ENTRY="services/$SERVICE/internal/entrypoints/$ENTRYPOINT/lambda.ts"
OUT="dist/lambda/$SERVICE-$ENTRYPOINT"

[ -f "$ENTRY" ] || { echo "no entrypoint at $ENTRY" >&2; exit 1; }

rm -rf "$OUT"
mkdir -p "$OUT"

# `--packages=bundle` is the whole point: workspace packages (@ott/kernel,
# @ott/platform) and third-party ones alike end up inside index.mjs. The one
# exception is @aws-sdk/*, which the Node 22 runtime already provides — bundling
# it would add megabytes to ship a copy of what is already there.
#
# Not minified, on purpose: `--minify` was measured on dev (-55% index.mjs, -35% zip) and
# did not lower initDuration beyond noise; see docs/ops/baseline.md before trying again.
pnpm exec esbuild "$ENTRY" \
  --bundle \
  --platform=node \
  --target=node22 \
  --format=esm \
  --outfile="$OUT/index.mjs" \
  --external:@aws-sdk/* \
  --tsconfig=tsconfig.base.json \
  --log-level=warning \
  --banner:js="import{createRequire as __cr}from'module';const require=__cr(import.meta.url);"

( cd "$OUT" && zip -q -r function.zip index.mjs )

# Refuse to hand on a zip that holds more than the bundle, or a bundle that
# gained dynamic code execution (docs/design/supply-chain.md).
"$ROOT/scripts/guard-files.sh" "$OUT/function.zip" >/dev/null

size=$(du -h "$OUT/function.zip" | cut -f1)
echo "→ $OUT/function.zip ($size)"
