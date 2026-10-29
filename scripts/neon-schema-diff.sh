#!/usr/bin/env bash
# The guard for the double-write period: a service's schema must be identical
# in the Supabase database (supabase/migrations — what runs today) and in its
# own database (services/<svc>/db/migrations — where it is going).
#
# Both sides are local and both are dumped by the same pg_dump flags, so a
# difference is a migration written on one side only. Run it after
# `supabase db reset` and `make neon-reset`, which is what `make ci-full` does.
set -euo pipefail

supabase_db=$(docker ps --format '{{.Names}}' | grep -x 'supabase_db_ott-chat' || true)
[ -n "$supabase_db" ] || { echo "the ott-chat Supabase stack is not running — make dev-up" >&2; exit 1; }

# What each service's own database holds, as pg_dump selectors.
selectors() {
  case "$1" in
    chat) echo "--schema=chat" ;;
    analytics) echo "--schema=analytics -t public.processed_events" ;;
  esac
}

normalise() { grep -vE '^(--|SET |SELECT pg_catalog.set_config|\\restrict |\\unrestrict )' | grep -v '^$'; }

fail=0
# Only services still in their double-write period. Both that had one —
# analytics and chat — are cut over (D-129) and their schemas live in
# services/<svc>/db/migrations alone, so the list is empty. Kept for the next
# service that moves: name it here for as long as it is written twice.
DOUBLE_WRITTEN=()
[ "${#DOUBLE_WRITTEN[@]}" -gt 0 ] || { echo "✓ no service is in its double-write period"; exit 0; }
for svc in "${DOUBLE_WRITTEN[@]}"; do
  # shellcheck disable=SC2046 # selectors is a list of flags on purpose
  docker exec "$supabase_db" pg_dump -U postgres -d postgres --schema-only --no-owner --no-privileges \
    $(selectors "$svc") | normalise >"/tmp/ott-schema-supabase-$svc.sql"
  # shellcheck disable=SC2046
  docker compose exec -T "neon-$svc" pg_dump -U "${svc}_owner" -d "$svc" --schema-only --no-owner --no-privileges \
    $(selectors "$svc") | normalise >"/tmp/ott-schema-neon-$svc.sql"

  if diff -u "/tmp/ott-schema-supabase-$svc.sql" "/tmp/ott-schema-neon-$svc.sql" >"/tmp/ott-schema-$svc.diff"; then
    echo "✓ $svc: identical in Supabase and in its own database"
  else
    echo "✗ $svc: the schemas differ — a migration was written on one side only"
    sed -n '1,40p' "/tmp/ott-schema-$svc.diff"
    fail=1
  fi
done
exit "$fail"
