#!/usr/bin/env bash
# Every Lambda entrypoint this repository builds must be deployed by CI.
#
# A function missing from deploy-dev.yml's matrix keeps whatever code it last
# received — Terraform's placeholder, or one deploy by hand — and nothing says
# so: no error, no alarm, no DLQ (ticket #34 F-15; chat:sqs, 2026-11).
#
# Source of truth is the tree: services/<service>/internal/entrypoints/<ep>/lambda.ts
# is exactly what scripts/bundle-service.sh builds. For each one, the matrix
# must hold the pair (service, entrypoint), and the `changes` filter must have
# a key for the service, or the leg never sees `changed == 'true'`.
#
#   scripts/check-deploy-matrix.sh
set -uo pipefail
cd "$(dirname "$0")/.."

WORKFLOW=.github/workflows/deploy-dev.yml
fail=0

# "service:entrypoint" for every matrix leg: a `- service: X` line followed by
# its `entrypoint: Y` line.
legs=$(awk '
  /^[[:space:]]*-[[:space:]]+service:[[:space:]]*/ { sub(/.*service:[[:space:]]*/, ""); svc = $0; next }
  /^[[:space:]]+entrypoint:[[:space:]]*/ && svc != "" { sub(/.*entrypoint:[[:space:]]*/, ""); print svc ":" $0; svc = "" }
' "$WORKFLOW")

for entry in services/*/internal/entrypoints/*/lambda.ts; do
  svc=$(echo "$entry" | cut -d/ -f2)
  ep=$(echo "$entry" | cut -d/ -f5)

  if ! grep -qx "$svc:$ep" <<<"$legs"; then
    echo "check-deploy-matrix: ✗ $entry has no matrix leg in $WORKFLOW (service: $svc, entrypoint: $ep)" >&2
    fail=1
  fi
  if ! grep -qE "^[[:space:]]+$svc:[[:space:]]*$" "$WORKFLOW"; then
    echo "check-deploy-matrix: ✗ $WORKFLOW has no '$svc:' path filter under the changes job" >&2
    fail=1
  fi
done

# The other direction: a leg with no entrypoint would fail at bundle time, in CI, after merge.
while IFS= read -r leg; do
  [ -z "$leg" ] && continue
  [ -f "services/${leg%%:*}/internal/entrypoints/${leg##*:}/lambda.ts" ] || {
    echo "check-deploy-matrix: ✗ matrix leg $leg has no services/${leg%%:*}/internal/entrypoints/${leg##*:}/lambda.ts" >&2
    fail=1
  }
done <<<"$legs"

[ "$fail" = 0 ] && echo "check-deploy-matrix: ✓ $(wc -l <<<"$legs" | tr -d ' ') functions, every entrypoint has a deploy leg"
exit "$fail"
