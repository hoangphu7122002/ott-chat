#!/usr/bin/env bash
# Moves chat onto its own database (D-129). Run in order, with the
# infrastructure and code deploy between `copy` and `resume`:
#
#   ./scripts/cutover-chat.sh pause  [cloud]   stop every writer of chat's tables
#   ./scripts/cutover-chat.sh copy   [local|cloud]
#   (terraform apply + deploy chat http/ws/outbox/sqs, realtime sqs, notification sqs)
#   ./scripts/cutover-chat.sh resume [cloud]
#
# `pause` throttles chat's HTTP, WebSocket and outbox functions to zero
# concurrency (requests answer 429 for the minute this takes), stops the chat
# and moderation consumers (moderation retracts through chat's API), and waits
# for realtime and notification to drain what the old chat published — those
# events are thin, and only the old code, still reading Supabase, can deliver
# them.
#
# `copy` reads the Supabase database and writes only chat's own:
#   1. migrations (services/chat/db/migrations)
#   2. chat's four tables, replaced wholesale, with their user triggers off —
#      the copy is history, not new activity: no conversation summary is
#      recomputed and no ConversationChanged is emitted for it
#   3. the unpublished part of chat.outbox, so nothing waiting is lost
#   4. the `seq` sequence, set to where Supabase's is, so the next message
#      orders after every copied one (AGENTS rule 11)
#   5. the copies of users and blocks, seeded from identity.* as of one instant
#
# Supabase is only read. Rolling back is pointing chat's DATABASE_URL back at
# Supabase and redeploying the previous code.
set -euo pipefail
export PGOPTIONS='-c client_min_messages=warning'

step="${1:?usage: cutover-chat.sh pause|copy|resume [local|cloud]}"
target="${2:-cloud}"
REGION=ap-southeast-1
WRITERS=(ott-chat-dev ott-chat-ws-dev ott-chat-outbox-dev)
CONSUMERS=(ott-events-dev-chat ott-events-dev-moderation)
DRAINED=(ott-events-dev-realtime ott-events-dev-notification)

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

wait_drained() { # <queue name>
  local url n
  url=$(aws sqs get-queue-url --region "$REGION" --queue-name "$1" --query QueueUrl --output text)
  for _ in $(seq 1 90); do
    n=$(aws sqs get-queue-attributes --region "$REGION" --queue-url "$url" \
      --attribute-names ApproximateNumberOfMessages ApproximateNumberOfMessagesNotVisible \
      --query 'sum([to_number(Attributes.ApproximateNumberOfMessages), to_number(Attributes.ApproximateNumberOfMessagesNotVisible)])' \
      --output text)
    [ "$n" = 0 ] && { echo "  ✓ $1 drained"; return; }
    sleep 2
  done
  echo "  ✗ $1 still holds $n messages" >&2
  exit 1
}

pause() {
  : "${AWS_PROFILE:?set AWS_PROFILE}"
  echo "── pausing chat's writers"
  for fn in "${WRITERS[@]}"; do
    aws lambda put-function-concurrency --region "$REGION" --function-name "$fn" \
      --reserved-concurrent-executions 0 >/dev/null
    echo "  ✓ $fn throttled"
  done
  for fn in "${CONSUMERS[@]}"; do set_consumer "$fn" false; done
  # In-flight invocations finish within their timeout; give them a moment
  # before the queues are judged.
  sleep 10
  for q in "${DRAINED[@]}"; do wait_drained "$q"; done
}

resume() {
  : "${AWS_PROFILE:?set AWS_PROFILE}"
  echo "── resuming"
  for fn in "${WRITERS[@]}"; do
    aws lambda delete-function-concurrency --region "$REGION" --function-name "$fn"
    echo "  ✓ $fn unthrottled"
  done
  for fn in "${CONSUMERS[@]}"; do set_consumer "$fn" true; done
}

copy() {
  local from to
  if [ "$target" = local ]; then
    from=postgresql://postgres:postgres@127.0.0.1:54322/postgres
    to=postgresql://chat_owner:local@127.0.0.1:54432/chat
  else
    : "${AWS_PROFILE:?set AWS_PROFILE}"
    from=$(ssm /ott-chat/dev/database-url)
    to=$(ssm /ott-chat/dev/neon/chat-database-url-direct)
  fi

  ./scripts/service-migrate.sh chat "$target"

  # <target table and columns> <source query>
  pipe() {
    psql "$from" -v ON_ERROR_STOP=1 -c "copy ($2) to stdout" \
      | psql "$to" -v ON_ERROR_STOP=1 -c "copy $1 from stdin"
  }
  # The target's own column list, so a column order that differs between the
  # two databases cannot shift values into the wrong column.
  columns() {
    psql "$to" -Atc "select string_agg(quote_ident(column_name), ', ' order by ordinal_position)
                       from information_schema.columns
                      where table_schema = 'chat' and table_name = '$1'"
  }

  psql "$to" -q -v ON_ERROR_STOP=1 -c "
    truncate chat.conversations, chat.conversation_members, chat.messages, chat.reactions,
             chat.outbox, chat.users, chat.blocks;"

  for t in conversations conversation_members messages reactions; do
    local cols
    cols=$(columns "$t")
    psql "$to" -q -v ON_ERROR_STOP=1 -c "alter table chat.$t disable trigger user"
    pipe "chat.$t ($cols)" "select $cols from chat.$t"
    psql "$to" -q -v ON_ERROR_STOP=1 -c "alter table chat.$t enable trigger user"
  done
  pipe "chat.outbox" "select * from chat.outbox where published_at is null"

  # `seq` and `changed_seq` draw from one sequence; continue from Supabase's.
  local last
  last=$(psql "$from" -Atc "select coalesce(last_value, 1) from pg_sequences
                             where schemaname = 'chat' and sequencename = 'messages_seq_seq'")
  psql "$to" -q -v ON_ERROR_STOP=1 \
    -c "select setval(pg_get_serial_sequence('chat.messages', 'seq'), $last)"

  # One instant for the seed. Rows changed after it arrive as events and win;
  # the chat consumer is paused, so none lands between the truncate and here.
  local at
  at=$(psql "$from" -Atc "select clock_timestamp()")
  pipe "chat.users (id, display_name, avatar_url, is_admin, profile_at, admin_at)" "
    select coalesce(p.id, a.user_id), p.display_name, p.avatar_url,
           coalesce(a.user_id is not null and a.deleted_at is null, false),
           case when p.id is null then null else '$at'::timestamptz end,
           case when a.user_id is null then null else '$at'::timestamptz end
      from identity.profiles p
      full join identity.admins a on a.user_id = p.id"
  pipe "chat.blocks (blocker_id, blocked_id, deleted_at, source_at)" "
    select blocker_id, blocked_id, deleted_at, '$at'::timestamptz from identity.blocks"

  echo "── copied ($target), seed instant $at, seq continues after $last"
  count() { psql "$1" -Atc "select count(*) from $2"; }
  for t in conversations conversation_members messages reactions; do
    printf '  chat.%-22s source %6s → own %6s\n' "$t" "$(count "$from" "chat.$t")" "$(count "$to" "chat.$t")"
  done
  printf '  chat.%-22s source %6s → own %6s\n' "outbox (unpublished)" \
    "$(count "$from" "chat.outbox where published_at is null")" "$(count "$to" chat.outbox)"
  printf '  chat.%-22s source %6s → own %6s\n' users \
    "$(count "$from" "identity.profiles p full join identity.admins a on a.user_id = p.id")" "$(count "$to" chat.users)"
  printf '  chat.%-22s source %6s → own %6s\n' blocks "$(count "$from" identity.blocks)" "$(count "$to" chat.blocks)"
}

case "$step" in
  pause) pause ;;
  resume) resume ;;
  copy) copy ;;
  *) echo "step must be pause, copy or resume" >&2; exit 1 ;;
esac
