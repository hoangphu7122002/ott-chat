#!/usr/bin/env bash
# Moves one service's DATA from the shared Supabase database to the service's own Neon
# database (D-184: notification and ai; the same shape as cutover-chat.sh and
# cutover-analytics.sh, for services that read no other service's tables and so need no
# seeded copies). Run in order, with the infrastructure and code deploy between `copy` and `resume`:
#
#   ./scripts/copy-service-data.sh pause  <notification|ai> [cloud]   stop every writer
#   ./scripts/copy-service-data.sh copy   <notification|ai> [local|cloud] [--exact]
#   (terraform apply is already done; deploy the service so its alias gets the new DATABASE_URL)
#   ./scripts/copy-service-data.sh resume <notification|ai> [cloud]   writers back, now on Neon
#
# `pause`   notification: disables the SQS consumer's mapping (events wait in the queue).
#           ai: throttles the HTTP function to zero concurrency (requests answer 429).
# `resume`  the reverse.
# `copy`    reads Supabase, writes only the service's own database:
#             1. migrations (services/<svc>/db/migrations), through service-migrate.sh
#             2. every table of the plan below, one transaction each: the rows are COPYed to a
#                temp table, the count is checked against the source's, then inserted with
#                ON CONFLICT DO NOTHING. Re-running is a no-op, and never overwrites a row the
#                new database has written since, so it is safe to run twice or after a resume.
#             3. verification, per table: the rows read equal the source's count (checked inside
#                the transaction), and target >= source. `--exact` (use it while the writers are paused) also
#                demands target = source and an equal md5 over every row.
#
# Supabase is only read, and its schema is left as it was: rolling back is pointing the
# service's DATABASE_URL at it and redeploying. Dropping it is a human decision, N days later
# (docs/ops/neon-service-cutover.md), never this script's.
#
# Test or branch use: SRC_URL and DST_URL override both ends (db-branch.sh databases, scratch
# containers). The script never prints a connection string.
set -euo pipefail
# UTC so a timestamptz renders the same on both ends of the md5 comparison.
export PGOPTIONS='-c client_min_messages=warning -c timezone=UTC'

step="${1:?usage: copy-service-data.sh pause|copy|resume <notification|ai> [local|cloud] [--exact]}"
svc="${2:?usage: copy-service-data.sh pause|copy|resume <notification|ai> [local|cloud] [--exact]}"
shift 2
target=local
[ "$step" = copy ] || target=cloud
EXACT=0
for arg in "$@"; do
  case "$arg" in
    local | cloud) target=$arg ;;
    --exact) EXACT=1 ;;
    *) echo "unknown argument: $arg" >&2; exit 2 ;;
  esac
done
case "$step:$target" in pause:local | resume:local) echo "$step has nothing to do locally" >&2; exit 2 ;; esac

REGION=ap-southeast-1
ENV_NAME="${OTT_ENV:-dev}"
SUPABASE_LOCAL=postgresql://postgres:postgres@127.0.0.1:54322/postgres

# The plan: each table, and the rows of it that belong to this service. Written out, not
# discovered, so a table that appears later is a deliberate addition here.
#   <schema>.<table>|<where clause>
case "$svc" in
  notification)
    schema=notification
    plan=(
      'notification.notifications|true'
      # The consumer's idempotency claims, so an event SQS redelivers after the move is not
      # applied twice. Only this handler's rows: the table is shared by every consumer in Supabase.
      "public.processed_events|handler = 'notification'"
    )
    local_dst=postgresql://notification_owner:local@127.0.0.1:54434/notification
    WRITERS=()
    CONSUMERS=("ott-events-${ENV_NAME}-notification")
    ;;
  ai)
    schema=ai
    plan=(
      'ai.usage_ledger|true'
      'ai.usage_daily|true'
      'ai.consent|true'
      'ai.result_cache|true'
    )
    local_dst=postgresql://ai_owner:local@127.0.0.1:54435/ai
    WRITERS=("ott-ai-${ENV_NAME}")
    CONSUMERS=()
    ;;
  *) echo "service must be notification or ai (chat and analytics have their own cutover-*.sh)" >&2; exit 2 ;;
esac

ssm() {
  aws ssm get-parameter --region "$REGION" --with-decryption --name "$1" \
    --query Parameter.Value --output text
}

set_consumer() { # <function> <true|false>
  local uuid flag want state
  uuid=$(aws lambda list-event-source-mappings --region "$REGION" --function-name "$1:live" \
    --query 'EventSourceMappings[0].UUID' --output text)
  [ "$uuid" != None ] || { echo "  · $1: no queue mapping yet"; return; }
  [ "$2" = true ] && { flag=--enabled; want=Enabled; } || { flag=--no-enabled; want=Disabled; }
  aws lambda update-event-source-mapping --region "$REGION" --uuid "$uuid" "$flag" >/dev/null
  for _ in $(seq 1 60); do
    state=$(aws lambda get-event-source-mapping --region "$REGION" --uuid "$uuid" --query State --output text)
    [ "$state" = "$want" ] && { echo "  ✓ $1 consumer: $state"; return; }
    sleep 2
  done
  echo "  ✗ $1 consumer still $state" >&2
  exit 1
}

pause() {
  : "${AWS_PROFILE:?set AWS_PROFILE}"
  echo "── pausing $svc's writers"
  for fn in "${WRITERS[@]+"${WRITERS[@]}"}"; do
    aws lambda put-function-concurrency --region "$REGION" --function-name "$fn" \
      --reserved-concurrent-executions 0 >/dev/null
    echo "  ✓ $fn throttled"
  done
  for fn in "${CONSUMERS[@]+"${CONSUMERS[@]}"}"; do set_consumer "$fn" false; done
  # In-flight invocations finish within their timeout; let them.
  sleep 10
}

resume() {
  : "${AWS_PROFILE:?set AWS_PROFILE}"
  echo "── resuming $svc"
  for fn in "${WRITERS[@]+"${WRITERS[@]}"}"; do
    aws lambda delete-function-concurrency --region "$REGION" --function-name "$fn"
    echo "  ✓ $fn unthrottled"
  done
  for fn in "${CONSUMERS[@]+"${CONSUMERS[@]}"}"; do set_consumer "$fn" true; done
}

copy() {
  local from to
  if [ -n "${SRC_URL:-}" ] && [ -n "${DST_URL:-}" ]; then
    from=$SRC_URL
    to=$DST_URL
  elif [ "$target" = local ]; then
    from=${SRC_URL:-$SUPABASE_LOCAL}
    to=${DST_URL:-$local_dst}
  else
    : "${AWS_PROFILE:?set AWS_PROFILE}"
    # Supabase's pooler in session mode (5432); Neon direct, never the pooler (DDL, COPY).
    from=${SRC_URL:-$(ssm "/ott-chat/${ENV_NAME}/database-url" | sed -E 's#:6543/#:5432/#')}
    to=${DST_URL:-$(ssm "/ott-chat/${ENV_NAME}/neon/${svc}-database-url-direct")}
  fi

  # Source and target must be different databases, or `copy` would read what it writes.
  [ "$from" != "$to" ] || { echo "source and target are the same database" >&2; exit 1; }

  # 1. the schema, from the service's own migrations
  OTT_DB_URL="$to" ./scripts/service-migrate.sh "$svc" >/dev/null
  echo "· $svc: schema migrated in the new database"

  # Guards. This script copies rows and nothing else: a trigger would fire for each of them
  # and a sequence would restart from 1, and neither schema has one (D-129, D-130).
  local triggers sequences
  triggers=$(psql "$to" -Atc "select count(*) from pg_trigger t
      join pg_class c on c.oid = t.tgrelid join pg_namespace n on n.oid = c.relnamespace
     where not t.tgisinternal and n.nspname in ('$schema', 'public')")
  sequences=$(psql "$to" -Atc "select count(*) from pg_sequences where schemaname = '$schema'")
  [ "$triggers" = 0 ] && [ "$sequences" = 0 ] || {
    echo "✗ $schema has $triggers trigger(s) and $sequences sequence(s): this script does not handle them — see cutover-chat.sh" >&2
    exit 1
  }

  local work
  work=$(mktemp -d)
  trap 'rm -rf "$work"' RETURN

  local fail=0 entry table filter cols tschema tname qtable src_n before after new_n verdict
  printf '\n  %-34s %8s %8s %8s  %s\n' table source copied target check
  for entry in "${plan[@]}"; do
    table=${entry%%|*}
    filter=${entry#*|}
    tschema=${table%%.*}
    tname=${table#*.}
    qtable="\"$tschema\".\"$tname\""

    # The target's own column list, so a column order that differs cannot shift values.
    cols=$(psql "$to" -Atc "select string_agg(quote_ident(column_name), ', ' order by ordinal_position)
                              from information_schema.columns
                             where table_schema = '$tschema' and table_name = '$tname'")
    [ -n "$cols" ] || { echo "✗ $table does not exist in the new database" >&2; exit 1; }
    psql "$from" -Atc "select $cols from $qtable where $filter limit 0" >/dev/null 2>&1 || {
      echo "✗ $table is missing, or lacks a column, in the source database" >&2
      exit 1
    }

    src_n=$(psql "$from" -Atc "select count(*) from $qtable where $filter")
    before=$(psql "$to" -Atc "select count(*) from $qtable")

    # To a file first: a failure of the read must stop here, not leave a truncated stream for
    # the writer to commit.
    psql "$from" -v ON_ERROR_STOP=1 -q -c "copy (select $cols from $qtable where $filter) to stdout" >"$work/$tname.copy"

    {
      printf 'begin;\n'
      printf 'create temp table _src (like %s) on commit drop;\n' "$qtable"
      printf 'copy _src (%s) from stdin;\n' "$cols"
      cat "$work/$tname.copy"
      printf '\\.\n'
      cat <<SQL
do \$\$ begin
  if (select count(*) from _src) <> $src_n then
    raise exception '$table: read % rows, the source has $src_n', (select count(*) from _src);
  end if;
end \$\$;
SQL
      printf 'insert into %s (%s) select %s from _src on conflict do nothing;\n' "$qtable" "$cols" "$cols"
      printf 'commit;\n'
    } | psql "$to" -v ON_ERROR_STOP=1 -q >/dev/null

    after=$(psql "$to" -Atc "select count(*) from $qtable")
    new_n=$((after - before))

    verdict=ok
    [ "$after" -ge "$src_n" ] || verdict="TARGET HAS FEWER ROWS THAN THE SOURCE"
    if [ "$EXACT" = 1 ] && [ "$verdict" = ok ]; then
      [ "$after" -eq "$src_n" ] || verdict="TARGET HAS EXTRA ROWS (--exact)"
      if [ "$verdict" = ok ]; then
        local sum_src sum_dst
        sum_src=$(psql "$from" -Atc "select md5(coalesce(string_agg(t::text, E'\n' order by t::text collate \"C\"), '')) from (select $cols from $qtable where $filter) t")
        sum_dst=$(psql "$to" -Atc "select md5(coalesce(string_agg(t::text, E'\n' order by t::text collate \"C\"), '')) from (select $cols from $qtable) t")
        [ "$sum_src" = "$sum_dst" ] && verdict="ok, md5 equal" || verdict="MD5 DIFFERS"
      fi
    fi
    [ "${verdict%%,*}" = ok ] || fail=1
    printf '  %-34s %8s %8s %8s  %s\n' "$table" "$src_n" "$new_n" "$after" "$verdict"
  done

  if [ "$fail" = 0 ]; then
    echo "✓ $svc: copied and verified ($target$([ "$EXACT" = 1 ] && echo ', exact'))"
  else
    echo "✗ $svc: verification FAILED — do not resume; Supabase is untouched" >&2
    exit 1
  fi
}

case "$step" in
  pause) pause ;;
  resume) resume ;;
  copy) copy ;;
  *) echo "step must be pause, copy or resume" >&2; exit 1 ;;
esac
