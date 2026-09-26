#!/usr/bin/env bash
# Proves moderation works against the **deployed** stack, end to end: a message
# containing a banned term is retracted by nobody, automatically.
#
#   AWS_PROFILE=... ./scripts/smoke-moderation.sh
#
# This exists because of ticket #32, where three separate faults each made
# moderation a no-op and every gate stayed green through all of them:
#
#   1. Terraform never passed CHAT_API_BASE_URL, so the function threw at
#      module load — 31 invocations, 0 successes, and the only evidence was a
#      DLQ nobody read.
#   2. chat had no retraction endpoint to call.
#   3. the consumer marked events processed *before* acting, so a failed
#      retraction was silently swallowed by its own redelivery.
#
# None of those is visible from inside a unit test, and the first is not
# visible from inside the repository at all. This script is.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"

[ -f .env ] || { echo ".env not found — see docs/ops/aws-account.md" >&2; exit 1; }
# shellcheck disable=SC1091
set -a; . ./.env; set +a

: "${AWS_PROFILE:?set AWS_PROFILE — see docs/ops/aws-account.md}"
export AWS_REGION="${AWS_REGION:-ap-southeast-1}"

BASE="https://$(terraform -chdir=terraform/live/dev output -raw cloudfront_domain_name)/api/v1"

TOKEN=$(curl -s -X POST "$DEV_SUPABASE_URL/auth/v1/token?grant_type=password" \
  -H "apikey: $DEV_SUPABASE_ANON_KEY" -H 'Content-Type: application/json' \
  -d '{"email":"an@example.com","password":"correct-horse-8"}' \
  | python3 -c 'import json,sys; print(json.load(sys.stdin).get("access_token",""))')
[ -n "$TOKEN" ] || { echo "could not sign in — has the dev database been seeded?" >&2; exit 1; }

CONVERSATION=$(curl -s -H "Authorization: Bearer $TOKEN" "$BASE/conversations" \
  | python3 -c 'import json,sys; items=json.load(sys.stdin); print(items[0]["id"] if items else "")')
[ -n "$CONVERSATION" ] || { echo "no conversation to send into — seed the database" >&2; exit 1; }

# "idiot" is in services/moderation/internal/domain/banned-terms.ts. The suffix
# makes each run's message distinct, so a pass cannot be a leftover from the
# last one.
BODY="you are an idiot $(date +%s)"

echo "── send something that should not survive ─────────────────────"
SENT=$(curl -s -X POST "$BASE/conversations/$CONVERSATION/messages" \
  -H "Authorization: Bearer $TOKEN" -H 'Content-Type: application/json' \
  -d "{\"kind\":\"text\",\"body\":\"$BODY\",\"clientMsgId\":\"$(uuidgen | tr 'A-Z' 'a-z')\"}")
MESSAGE_ID=$(echo "$SENT" | python3 -c 'import json,sys; print(json.load(sys.stdin).get("id",""))')
[ -n "$MESSAGE_ID" ] || { echo "send failed: $SENT" >&2; exit 1; }
echo "sent $MESSAGE_ID — \"$BODY\""

echo
echo "── wait for moderation to take it down ────────────────────────"
# Generous: SNS -> SQS -> a possibly cold Lambda -> an HTTP call back through
# CloudFront. It has been taking ~3s; 60 is the point at which something is
# actually wrong rather than merely slow.
DEADLINE=$(( $(date +%s) + 60 ))
while :; do
  STATE=$(curl -s -H "Authorization: Bearer $TOKEN" \
    "$BASE/conversations/$CONVERSATION/messages?limit=5" \
    | MESSAGE_ID="$MESSAGE_ID" python3 -c '
import json, os, sys
target = os.environ["MESSAGE_ID"]
for m in json.load(sys.stdin)["items"]:
    if m["id"] == target:
        print(json.dumps({k: m.get(k) for k in ("body", "retractedAt", "retractedReason")}))
        break
')
  case "$STATE" in
    *'"retractedAt": "'*)
      echo "$STATE" | python3 -m json.tool
      # The body must be *empty*, not merely flagged: it is dropped in
      # `toMessageDto`, so no client can render withdrawn text by forgetting
      # to check a field.
      echo "$STATE" | python3 -c '
import json, sys
state = json.load(sys.stdin)
body = state["body"]
assert body == "", "retracted but the body still came back: " + repr(body)
assert state["retractedReason"], "retracted with no reason — FR-7.2 says the sender is told why"
'
      echo
      echo "✅ moderation works: a banned term was retracted with no human involved"
      exit 0
      ;;
  esac
  [ "$(date +%s)" -lt "$DEADLINE" ] || { echo "still not retracted after 60s: $STATE" >&2; exit 1; }
  sleep 3
done
