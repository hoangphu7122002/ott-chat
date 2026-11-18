#!/usr/bin/env bash
# Chapter 4: does any service name another service's schema in a SQL fragment or a Drizzle declaration?
#   bash report/scripts/ch04_cross_schema.sh      (run under bash, not zsh: see docs/reference/architecture-audit-2026-10.md finding 4)
# MEASURED: grep over services/<svc>/internal (tests excluded). Limit: a regular expression finds `from|join|into|update <schema>.<table>`
# and pgSchema('<schema>'); SQL built by string concatenation would escape it.
set -uo pipefail
cd "$(dirname "$0")/../.."
out=report/data/ch04-cross-schema.txt
: > "$out"
total=0
for s in ai analytics chat identity moderation notification realtime; do
  for o in ai analytics chat identity notification; do
    [ "$s" = "$o" ] && continue
    n=$(grep -rEn "(from|join|into|update)[[:space:]]+$o\.[a-z_]+|pgSchema\('$o'\)" "services/$s/internal" --include='*.ts' | grep -vE '^[^:]*:[0-9]+:[[:space:]]*(//|\*)' | wc -l | tr -d ' ')
    if [ "$n" -gt 0 ]; then echo "$s mentions schema $o in $n lines" >> "$out"; total=$((total + n)); fi
  done
done
own=$(grep -rln "pgSchema('" services/*/internal --include='*.ts' | wc -l | tr -d ' ')
echo "cross-schema mentions in code: $total; files declaring a pgSchema (each its own): $own; code commit $(git log -1 --format=%h -- services kernel platform clients tools)" | tee -a "$out"

# Hard deletes in production code (services/*/internal and platform/src; tests excluded; comment lines skipped).
{
  echo "hard deletes in production code:"
  grep -rniE 'delete[[:space:]]+from|\.delete\(' services/*/internal platform/src --include='*.ts' | grep -vE ':[0-9]+:[[:space:]]*(//|\*)' | cut -c1-150
} | tee -a "$out"
