#!/usr/bin/env bash
# Removes a branch database. Cheap to recreate, so dropping is safe — but it does
# take the data with it, which is the point.
set -euo pipefail
export PGOPTIONS="-c client_min_messages=warning"

NAME="${1:?usage: db-branch-drop.sh <name>}"
db="ott_$(printf '%s' "$NAME" | tr '[:upper:]-' '[:lower:]_' | tr -cd 'a-z0-9_')"
admin="postgresql://postgres:postgres@127.0.0.1:54322/postgres"

[ "$db" != "ott_" ] || { echo "refusing to drop with an empty name" >&2; exit 1; }

psql "$admin" -q -c "drop database if exists \"$db\" with (force)"
echo "· dropped $db"

# The branch's databases on the per-service stand-ins (D-129, D-184), where they are running.
for pair in chat:54432 analytics:54433 notification:54434 ai:54435; do
  svc="${pair%%:*}"; port="${pair#*:}"
  neon_admin="postgresql://${svc}_owner:local@127.0.0.1:$port/$svc"
  if psql "$neon_admin" -tAc "select 1" >/dev/null 2>&1; then
    psql "$neon_admin" -q -c "drop database if exists \"$db\" with (force)"
    echo "· dropped $db on neon-$svc"
  fi
done
