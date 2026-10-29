#!/usr/bin/env bash
# Moves analytics onto its own database (D-129). Three steps, run in order,
# with the code deploy between `copy` and `resume`:
#
#   ./scripts/cutover-analytics.sh pause  [cloud]   stop the consumer; events wait in SQS
#   ./scripts/cutover-analytics.sh copy   [local|cloud]
#   (terraform apply + make deploy-service SERVICE=analytics, sqs too)
#   ./scripts/cutover-analytics.sh resume [cloud]   the consumer drains SQS into Neon
#
# `copy` reads the Supabase database and writes only analytics' own database:
#   1. migrations (services/analytics/db/migrations)
#   2. the rollups and analytics' processed_events claims, replaced wholesale —
#      nothing writes them while the consumer is paused, so this is exact
#   3. the copies of users and conversations, seeded from identity.* and
#      chat.conversations as of one instant. Every row is stamped with that
#      instant, so an event that happened after it still applies (it is newer)
#      and one that happened before it is ignored (the seed already holds it).
#
# Supabase is only read. Rolling back is pointing analytics' DATABASE_URL back
# at Supabase, whose `analytics` schema is left as it was.
set -euo pipefail
export PGOPTIONS='-c client_min_messages=warning'

step="${1:?usage: cutover-analytics.sh pause|copy|resume [local|cloud]}"
target="${2:-cloud}"
FN=ott-events-dev-analytics

ssm() {
  aws ssm get-parameter --region ap-southeast-1 --with-decryption --name "$1" \
    --query Parameter.Value --output text
}

mapping_uuid() {
  # The queue triggers the `live` alias, not the bare function.
  aws lambda list-event-source-mappings --region ap-southeast-1 --function-name "$FN:live" \
    --query 'EventSourceMappings[0].UUID' --output text
}

set_mapping() { # <true|false>
  : "${AWS_PROFILE:?set AWS_PROFILE}"
  local uuid flag
  uuid=$(mapping_uuid)
  [ "$1" = true ] && flag=--enabled || flag=--no-enabled
  aws lambda update-event-source-mapping --region ap-southeast-1 --uuid "$uuid" "$flag" \
    --query State --output text
  local want state
  [ "$1" = true ] && want=Enabled || want=Disabled
  for _ in $(seq 1 60); do
    state=$(aws lambda get-event-source-mapping --region ap-southeast-1 --uuid "$uuid" --query State --output text)
    [ "$state" = "$want" ] && { echo "✓ $FN consumer: $state"; return; }
    sleep 2
  done
  echo "✗ $FN consumer still $state" >&2
  exit 1
}

copy() {
  local from to
  if [ "$target" = local ]; then
    from=postgresql://postgres:postgres@127.0.0.1:54322/postgres
    to=postgresql://analytics_owner:local@127.0.0.1:54433/analytics
  else
    : "${AWS_PROFILE:?set AWS_PROFILE}"
    from=$(ssm /ott-chat/dev/database-url)
    to=$(ssm /ott-chat/dev/neon/analytics-database-url-direct)
  fi

  ./scripts/service-migrate.sh analytics "$target"

  # <target table> <source query> — COPY out of Supabase, straight into Neon.
  pipe() {
    psql "$from" -v ON_ERROR_STOP=1 -c "copy ($2) to stdout" \
      | psql "$to" -v ON_ERROR_STOP=1 -c "copy $1 from stdin"
  }

  psql "$to" -q -v ON_ERROR_STOP=1 -c "
    truncate analytics.daily_user_activity, analytics.daily_conversation_activity,
             analytics.daily_reactions, analytics.daily_active_users,
             analytics.users, analytics.conversations;
    delete from public.processed_events where handler = 'analytics';"

  for t in daily_user_activity daily_conversation_activity daily_reactions daily_active_users; do
    pipe "analytics.$t" "select * from analytics.$t"
  done
  pipe public.processed_events "select * from public.processed_events where handler = 'analytics'"

  # One instant for the whole seed: both copies run in one transaction on the
  # source side would need a single COPY, so the instant is read first and
  # passed in. Rows changed after it arrive as events and win.
  local at
  at=$(psql "$from" -Atc "select clock_timestamp()")
  pipe "analytics.users (id, email, display_name, created_at, deleted_at, is_admin, profile_at, admin_at)" "
    select coalesce(p.id, a.user_id), p.email, p.display_name, p.created_at, p.deleted_at,
           coalesce(a.user_id is not null and a.deleted_at is null, false),
           case when p.id is null then null else '$at'::timestamptz end,
           case when a.user_id is null then null else '$at'::timestamptz end
      from identity.profiles p
      full join identity.admins a on a.user_id = p.id"
  pipe "analytics.conversations (id, kind, name, created_at, deleted_at, source_at)" "
    select id, kind, name, created_at, deleted_at, '$at'::timestamptz from chat.conversations"

  echo "── copied ($target), seed instant $at"
  for t in daily_user_activity daily_conversation_activity daily_reactions daily_active_users users conversations; do
    printf '  analytics.%-28s source %6s → own %6s\n' "$t" \
      "$( [ "$t" = users ] && psql "$from" -Atc "select count(*) from identity.profiles p full join identity.admins a on a.user_id = p.id" \
          || { [ "$t" = conversations ] && psql "$from" -Atc "select count(*) from chat.conversations"; } \
          || psql "$from" -Atc "select count(*) from analytics.$t")" \
      "$(psql "$to" -Atc "select count(*) from analytics.$t")"
  done
}

case "$step" in
  pause) set_mapping false ;;
  resume) set_mapping true ;;
  copy) copy ;;
  *) echo "step must be pause, copy or resume" >&2; exit 1 ;;
esac
