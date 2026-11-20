#!/usr/bin/env bash
# Is the Sydney pilot light fresh? (D-162, docs/ops/disaster-recovery.md)  make dr-check
#
# Prints, per database: the age of the newest dump manifest in the Sydney replica bucket, whether
# that dump replicated (ReplicationStatus of the same manifest in Singapore), and the last daily
# restore into the standby. Exit 1 when a manifest is older than 26 h (the backup freshness window)
# or missing. Read-only; prints no connection string.
#
#   AWS_PROFILE=workflow-agent-810 scripts/dr-check.sh
set -uo pipefail

ACCOUNT="${ACCOUNT:-810412312423}"
SRC_REGION="${AWS_REGION:-ap-southeast-1}"
DR_REGION="${DR_REGION:-ap-southeast-2}"
SRC="ott-backups-dev-${ACCOUNT}"
DST="${SRC}-dr"
MAX_HOURS="${MAX_HOURS:-26}"
FN="ott-dr-restore-dev"

command -v jq >/dev/null || { echo "dr-check: jq is required" >&2; exit 2; }
[ -n "${AWS_PROFILE:-}${AWS_ACCESS_KEY_ID:-}" ] || { echo "dr-check: set AWS_PROFILE (docs/ops/aws-account.md)" >&2; exit 2; }

now=$(date -u +%s)
epoch_of() { # 20261118T190044Z -> epoch seconds (UTC)
  local s=$1
  date -u -j -f '%Y%m%dT%H%M%SZ' "$s" +%s 2>/dev/null || date -u -d "${s:0:8} ${s:9:2}:${s:11:2}:${s:13:2}" +%s
}

fail=0
printf '%-13s %-17s %8s  %-12s %s\n' target newest-dump age-h replication "(source manifest)"
for t in supabase chat analytics notification ai; do
  mkey=$(aws s3api list-objects-v2 --region "$DR_REGION" --bucket "$DST" --prefix "daily/$t/" \
          --query "Contents[?ends_with(Key, 'manifest.json')].Key" --output text 2>/dev/null | tr '\t' '\n' | sort | tail -1)
  if [ -z "$mkey" ] || [ "$mkey" = None ]; then
    printf '%-13s %-17s %8s  %s\n' "$t" "NONE" "-" "no manifest in the Sydney replica"
    fail=1
    continue
  fi
  stamp=$(basename "$(dirname "$mkey")")
  age=$(( (now - $(epoch_of "$stamp")) / 3600 ))
  repl=$(aws s3api head-object --region "$SRC_REGION" --bucket "$SRC" --key "$mkey" \
           --query ReplicationStatus --output text 2>/dev/null || echo "?")
  flag=""
  if [ "$age" -gt "$MAX_HOURS" ]; then flag="  STALE (> ${MAX_HOURS} h)"; fail=1; fi
  # None = the object predates the rule and was copied once with `aws s3 sync`: present, never replicated.
  case "$repl" in COMPLETED|None) ;; *) flag="$flag  (replication: $repl)" ;; esac
  printf '%-13s %-17s %8s  %-12s%s\n' "$t" "$stamp" "$age" "$repl" "$flag"
done

echo
echo "last restore into the Sydney databases (log group /aws/lambda/$FN, last ${MAX_HOURS} h):"
since=$(( (now - MAX_HOURS * 3600) * 1000 ))
lines=$(aws logs filter-log-events --region "$SRC_REGION" --log-group-name "/aws/lambda/$FN" \
          --filter-pattern '"RestoreResult"' --start-time "$since" --query 'events[].message' --output text 2>/dev/null)
if [ -z "$lines" ] || [ "$lines" = None ]; then
  echo "  none: the restore has not run (or logged) in ${MAX_HOURS} h"
  fail=1
else
  printf '%s\n' "$lines" | tr '\t' '\n' | grep '^{' | tail -5 | \
    jq -r '"  \(.target): ok=\(.ok) dump=\(.stamp // "-") tables=\(.tablesLoaded) failed=\(.tablesFailed | length) rows=\(.rows) \(.ms) ms"'
fi

exit "$fail"
