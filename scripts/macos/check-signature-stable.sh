#!/usr/bin/env bash
# L3 proof: the designated requirement must be identical across two rebuilds.
set -euo pipefail
D="$(cd "$(dirname "$0")" && pwd)"
MAC="$D/../../clients/macos"
APP="$MAC/build/OttApp.app"
"$D/bundle.sh" OttApp >/dev/null
R1=$(codesign -d -r- "$APP" 2>&1 | grep '^designated')
rm -f "$MAC/.build/release/OttApp"   # force a real relink
"$D/bundle.sh" OttApp >/dev/null
R2=$(codesign -d -r- "$APP" 2>&1 | grep '^designated')
echo "build1: $R1"
echo "build2: $R2"
if [ "$R1" = "$R2" ] && ! grep -q 'cdhash' <<<"$R1"; then
  echo "PASS: designated requirement stable (certificate-anchored)"
else
  echo "FAIL: designated requirement changed or is cdhash-based (ad-hoc?)" >&2
  exit 1
fi
