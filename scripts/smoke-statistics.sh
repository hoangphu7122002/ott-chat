#!/usr/bin/env bash
# Proves the six `/analytics/*` figures against the **deployed** stack — not
# that they answer 200, that the numbers actually move (ticket #63).
#
#   AWS_PROFILE=... ./scripts/smoke-statistics.sh
#
# This exists because of two failures release #8 already had, both invisible
# to every unit test and all six architecture rules:
#
#   1. `AnalyticsDeps.statistics` was never wired in prod. Every route
#      answered 501 — valid JSON, 200-shaped in spirit, wrong in fact. A
#      script that asserts "some JSON came back" would have passed against
#      that build. This one asserts the *count*, so 501's shape (no `points`
#      field at all) fails the read before it ever reaches the arithmetic.
#   2. `removeReaction` used to publish `ReactionAdded` with an empty code,
#      so a removal was counted as a reaction given. Nothing failed loudly;
#      `chat.reactions` and `analytics.daily_reactions` just disagreed.
#
# So every check below reads a number, changes the world by exactly one, and
# reads again — and the reaction check additionally proves that *removing*
# one does NOT move the count backwards (a removal isn't "ignored" by going
# negative, it's ignored by not touching the ledger at all — the parser
# returns `'ignored'` for `ReactionRemoved`, on purpose).
#
# It also proves the two claims the ticket calls out as easy to get wrong:
#   - FR-6.7 replay safety, **on T2's new table** (`daily_conversation_activity`)
#     as well as the old ones — the same event published twice moves nothing
#     the second time.
#   - the gap decision (`daily-series.ts#fillGaps`): a range with no activity
#     comes back with explicit zero-count points, never fewer points than
#     the range asked for.
#
# `from`/`to` are passed explicitly on every read — the default 30-day window
# would otherwise slide under a run that crosses UTC midnight.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"

[ -f .env ] || { echo ".env not found — see docs/ops/aws-account.md" >&2; exit 1; }
# shellcheck disable=SC1091
set -a; . ./.env; set +a

: "${AWS_PROFILE:?set AWS_PROFILE — see docs/ops/aws-account.md}"
export AWS_REGION="${AWS_REGION:-ap-southeast-1}"

# Every figure here is admin-only since D-125, so the account must be an admin
# of the deployed stack. The seed's `an` is one locally but not on dev;
# override with SMOKE_EMAIL / SMOKE_PASSWORD.
EMAIL="${SMOKE_EMAIL:-an@example.com}"
PASSWORD="${SMOKE_PASSWORD:-correct-horse-8}"
STAMP=$(date +%s)
TODAY=$(python3 -c 'import datetime; print(datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%d"))')

echo "── addresses ──────────────────────────────────────────────────"
BASE="https://$(terraform -chdir=terraform/live/dev output -raw cloudfront_domain_name)/api/v1"
EVENTS_TOPIC_ARN="$(terraform -chdir=terraform/live/dev output -raw events_topic_arn)"
echo "http:  $BASE"
echo "topic: $EVENTS_TOPIC_ARN"
echo "today (UTC): $TODAY"

TOKEN=$(curl -s -X POST "$DEV_SUPABASE_URL/auth/v1/token?grant_type=password" \
  -H "apikey: $DEV_SUPABASE_ANON_KEY" -H 'Content-Type: application/json' \
  -d "{\"email\":\"$EMAIL\",\"password\":\"$PASSWORD\"}" \
  | python3 -c 'import json,sys; print(json.load(sys.stdin).get("access_token",""))')
[ -n "$TOKEN" ] || { echo "could not sign in — has the dev database been seeded?" >&2; exit 1; }

# The JWT's own `sub` claim is the caller's user id — decoded locally rather
# than added as a new endpoint just for this script.
USER_ID=$(python3 -c '
import base64, json, sys
payload = sys.argv[1].split(".")[1]
payload += "=" * (-len(payload) % 4)
print(json.loads(base64.urlsafe_b64decode(payload))["sub"])
' "$TOKEN")
echo "signed in as $EMAIL ($USER_ID)"

# A **group**, not merely the first conversation. `top-groups` excludes a
# direct conversation on purpose (`top-groups-reader.ts`: "most active groups"
# has no honest meaning for one, and a direct conversation has no name), so
# sending into a direct conversation makes the figure correctly refuse to move
# and the check fail for a reason that has nothing to do with the system.
#
# This script's first run did exactly that: the writer had recorded the row,
# `top-groups` had filtered it correctly, and the output read "still wrong
# after 60s".
CONVERSATION=$(curl -s -H "Authorization: Bearer $TOKEN" "$BASE/conversations" \
  | python3 -c '
import json, sys
items = json.load(sys.stdin)
groups = [c for c in items if c.get("kind") == "group"]
print(groups[0]["id"] if groups else "")')
[ -n "$CONVERSATION" ] || {
  echo "no group conversation to send into — top-groups only counts groups; seed the database" >&2
  exit 1
}
echo "conversation: $CONVERSATION (group)"

analytics_get() { # <path-with-query>
  curl -s -H "Authorization: Bearer $TOKEN" "$BASE/analytics/$1"
}

messages_per_day_today() {
  analytics_get "messages-per-day?from=$TODAY&to=$TODAY" \
    | python3 -c 'import json,sys; print(json.load(sys.stdin)["points"][0]["count"])'
}

top_groups_count_for() { # <conversationId>
  analytics_get "top-groups?from=$TODAY&to=$TODAY&limit=50" \
    | CONV="$1" python3 -c '
import json, os, sys
groups = json.load(sys.stdin)["groups"]
match = next((g for g in groups if g["conversationId"] == os.environ["CONV"]), None)
print(match["messageCount"] if match else 0)
'
}

reaction_count_for() { # <code>
  analytics_get "reactions?from=$TODAY&to=$TODAY" \
    | CODE="$1" python3 -c '
import json, os, sys
reactions = json.load(sys.stdin)["reactions"]
match = next((r for r in reactions if r["code"] == os.environ["CODE"]), None)
print(match["count"] if match else 0)
'
}

bykind_count_for() { # <kind>
  analytics_get "by-kind?from=$TODAY&to=$TODAY" \
    | KIND="$1" python3 -c '
import json, os, sys
kinds = json.load(sys.stdin)["kinds"]
match = next((k for k in kinds if k["kind"] == os.environ["KIND"]), None)
print(match["count"] if match else 0)
'
}

# Polls until `get` (a shell function name) prints exactly `want`, or fails
# after 60s — SNS -> SQS -> a possibly cold Lambda has been taking ~3-4s.
wait_for_value() { # <label> <want> <get-fn> [args...]
  local label="$1" want="$2" fn="$3"; shift 3
  local deadline=$(( $(date +%s) + 60 ))
  local got
  while :; do
    got=$("$fn" "$@")
    if [ "$got" = "$want" ]; then
      echo "  $label = $got ✅"
      return 0
    fi
    [ "$(date +%s)" -lt "$deadline" ] || {
      echo "  $label = $got, expected $want — still wrong after 60s" >&2
      exit 1
    }
    sleep 3
  done
}

echo
echo "── 1. messages-per-day and top-groups: send one message, watch two figures move ──"
BASELINE_MSGS=$(messages_per_day_today)
BASELINE_GROUP=$(top_groups_count_for "$CONVERSATION")
echo "before: messages-per-day[$TODAY]=$BASELINE_MSGS  top-groups[$CONVERSATION]=$BASELINE_GROUP"

BODY="smoke-statistics $STAMP"
SEND=$(curl -s -w '\n%{http_code}' -X POST "$BASE/conversations/$CONVERSATION/messages" \
  -H "Authorization: Bearer $TOKEN" -H 'Content-Type: application/json' \
  -d "{\"kind\":\"text\",\"body\":\"$BODY\",\"clientMsgId\":\"$(uuidgen | tr 'A-Z' 'a-z')\"}")
SEND_CODE=$(echo "$SEND" | tail -n1)
[ "$SEND_CODE" = "201" ] || { echo "expected 201, got $SEND_CODE" >&2; echo "$SEND" | head -n1 >&2; exit 1; }
MESSAGE_ID=$(echo "$SEND" | head -n1 | python3 -c 'import json,sys; print(json.load(sys.stdin)["id"])')
echo "sent $MESSAGE_ID"

wait_for_value "messages-per-day[$TODAY]" "$((BASELINE_MSGS + 1))" messages_per_day_today
wait_for_value "top-groups[$CONVERSATION]" "$((BASELINE_GROUP + 1))" top_groups_count_for "$CONVERSATION"

echo
echo "── 2. reactions: PUT moves it, DELETE does not move it back ────"
BASELINE_REACT=$(reaction_count_for heart)
BASELINE_BYKIND=$(bykind_count_for reaction)
echo "before: reactions[heart]=$BASELINE_REACT  by-kind[reaction]=$BASELINE_BYKIND"

# Body is `SetReactionRequest` (services/chat/contract/api/message.ts): `code`, not `reaction`.
PUT_CODE=$(curl -s -o /dev/null -w '%{http_code}' -X PUT \
  "$BASE/conversations/$CONVERSATION/messages/$MESSAGE_ID/reactions" \
  -H "Authorization: Bearer $TOKEN" -H 'Content-Type: application/json' \
  -d '{"code":"heart"}')
[ "$PUT_CODE" = "204" ] || { echo "PUT reaction expected 204, got $PUT_CODE" >&2; exit 1; }

wait_for_value "reactions[heart]" "$((BASELINE_REACT + 1))" reaction_count_for heart
wait_for_value "by-kind[reaction]" "$((BASELINE_BYKIND + 1))" bykind_count_for reaction

DELETE_CODE=$(curl -s -o /dev/null -w '%{http_code}' -X DELETE \
  "$BASE/conversations/$CONVERSATION/messages/$MESSAGE_ID/reactions" \
  -H "Authorization: Bearer $TOKEN")
[ "$DELETE_CODE" = "204" ] || { echo "DELETE reaction expected 204, got $DELETE_CODE" >&2; exit 1; }

# There is no target value to poll toward here — the claim is "nothing
# happens". Wait the same consumer latency, then assert unchanged, not
# merely check once immediately.
sleep 5
AFTER_DELETE_REACT=$(reaction_count_for heart)
AFTER_DELETE_BYKIND=$(bykind_count_for reaction)
[ "$AFTER_DELETE_REACT" = "$((BASELINE_REACT + 1))" ] || {
  echo "reactions[heart] moved after DELETE: $AFTER_DELETE_REACT (expected unchanged at $((BASELINE_REACT + 1)))" >&2
  exit 1
}
[ "$AFTER_DELETE_BYKIND" = "$((BASELINE_BYKIND + 1))" ] || {
  echo "by-kind[reaction] moved after DELETE: $AFTER_DELETE_BYKIND (expected unchanged at $((BASELINE_BYKIND + 1)))" >&2
  exit 1
}
echo "  reactions[heart] = $AFTER_DELETE_REACT (unchanged) ✅"
echo "  by-kind[reaction] = $AFTER_DELETE_BYKIND (unchanged) ✅"

echo
echo "── 3. FR-6.7 replay safety, on the new table too ────────────────"
BASELINE2_MSGS=$(messages_per_day_today)
BASELINE2_GROUP=$(top_groups_count_for "$CONVERSATION")
echo "before: messages-per-day[$TODAY]=$BASELINE2_MSGS  top-groups[$CONVERSATION]=$BASELINE2_GROUP"

EVENT_ID=$(uuidgen | tr 'A-Z' 'a-z')
SYNTHETIC_MESSAGE_ID=$(uuidgen | tr 'A-Z' 'a-z')
OCCURRED_AT=$(python3 -c 'import datetime; print(datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%S.%f")[:-3]+"Z")')
EVENT_JSON=$(python3 -c '
import json, sys
event = {
    "eventId": sys.argv[1],
    "occurredAt": sys.argv[2],
    "type": "MessageSent",
    "messageId": sys.argv[3],
    "conversationId": sys.argv[4],
    "senderId": sys.argv[5],
    "kind": "text",
    "preview": sys.argv[6],
}
print(json.dumps(event))
' "$EVENT_ID" "$OCCURRED_AT" "$SYNTHETIC_MESSAGE_ID" "$CONVERSATION" "$USER_ID" "replay probe $STAMP")

publish() {
  aws sns publish --region "$AWS_REGION" --topic-arn "$EVENTS_TOPIC_ARN" \
    --message "$EVENT_JSON" \
    --message-attributes '{"type":{"DataType":"String","StringValue":"MessageSent"}}' \
    >/dev/null
}

echo "publishing eventId=$EVENT_ID (first delivery) ─"
publish
wait_for_value "messages-per-day[$TODAY]" "$((BASELINE2_MSGS + 1))" messages_per_day_today
wait_for_value "top-groups[$CONVERSATION]" "$((BASELINE2_GROUP + 1))" top_groups_count_for "$CONVERSATION"

echo "publishing the SAME eventId again (the replay) ─"
publish
# Same reasoning as the DELETE check above: prove absence of movement by
# waiting the same latency and reading again, not by racing the first check.
sleep 8
REPLAYED_MSGS=$(messages_per_day_today)
REPLAYED_GROUP=$(top_groups_count_for "$CONVERSATION")
[ "$REPLAYED_MSGS" = "$((BASELINE2_MSGS + 1))" ] || {
  echo "messages-per-day moved on replay: $REPLAYED_MSGS (expected $((BASELINE2_MSGS + 1)))" >&2
  exit 1
}
[ "$REPLAYED_GROUP" = "$((BASELINE2_GROUP + 1))" ] || {
  echo "top-groups moved on replay: $REPLAYED_GROUP (expected $((BASELINE2_GROUP + 1))) — the new table's replay guarantee is broken" >&2
  exit 1
}
echo "  messages-per-day[$TODAY] = $REPLAYED_MSGS (unchanged) ✅"
echo "  top-groups[$CONVERSATION] = $REPLAYED_GROUP (unchanged) ✅"

echo
echo "── 4. the gap decision: a day with no activity is a zero, not a hole ──"
GAP=$(analytics_get "messages-per-day?from=2020-01-01&to=2020-01-02")
echo "$GAP" | python3 -m json.tool
echo "$GAP" | python3 -c '
import json, sys
points = json.load(sys.stdin)["points"]
assert len(points) == 2, f"expected 2 points for a 2-day range, got {len(points)}"
assert [p["day"] for p in points] == ["2020-01-01", "2020-01-02"], points
assert all(p["count"] == 0 for p in points), points
'
echo "  2 points, both count=0, neither missing ✅"

echo
echo "✅ statistics work: figures move by exactly one, a removal does not move them back,"
echo "   a replayed event (old table and new table both) moves nothing, and a gap is a zero"
