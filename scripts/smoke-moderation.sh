#!/usr/bin/env bash
# Proves **both tiers** of moderation work against the deployed stack (D-116):
#
#   tier 1  a banned term chat knows about is refused at send time — the
#           message is never stored, so no recipient can ever see it
#   tier 2  a term only the consumer knows about is retracted after the fact,
#           by nobody, automatically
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

send() {
  curl -s -w '\n%{http_code}' -X POST "$BASE/conversations/$CONVERSATION/messages" \
    -H "Authorization: Bearer $TOKEN" -H 'Content-Type: application/json' \
    -d "{\"kind\":\"text\",\"body\":\"$1\",\"clientMsgId\":\"$(uuidgen | tr 'A-Z' 'a-z')\"}"
}

# Each body carries a timestamp, so a pass can never be last run's message
# still sitting in the page.
STAMP=$(date +%s)

echo "── tier 1: refused at send, never stored ──────────────────────"
# "idiot" is in services/moderation/contract/policy.ts — the list chat runs
# inline, before writing.
TIER1=$(send "you are an idiot $STAMP")
TIER1_CODE=$(echo "$TIER1" | tail -n1)
[ "$TIER1_CODE" = "403" ] || {
  echo "expected 403, got $TIER1_CODE — tier 1 did not refuse it" >&2
  echo "$TIER1" | head -n1 >&2
  exit 1
}
echo "$TIER1" | head -n1 | python3 -c 'import json,sys; print("refused:", json.load(sys.stdin)["error"]["message"])'

echo
echo "── tier 2: sent, then retracted by nobody ─────────────────────"
# "fraud" is in services/moderation/internal/domain/banned-terms.ts and NOT in
# the tier-1 list, so it gets past the inline check and has to be caught by the
# consumer. If someone copies it into tier 1, this send starts returning 403
# and this script tells you which half stopped being a net.
BODY="this is a fraud $STAMP"
SENT=$(send "$BODY")
SENT_CODE=$(echo "$SENT" | tail -n1)
[ "$SENT_CODE" = "201" ] || {
  echo "expected 201, got $SENT_CODE — a tier-2 term was refused inline, so tier 2 is untested" >&2
  exit 1
}
MESSAGE_ID=$(echo "$SENT" | head -n1 | python3 -c 'import json,sys; print(json.load(sys.stdin).get("id",""))')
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
      echo "✅ both tiers work: one term refused at send, one retracted after the fact"
      exit 0
      ;;
  esac
  [ "$(date +%s)" -lt "$DEADLINE" ] || { echo "still not retracted after 60s: $STATE" >&2; exit 1; }
  sleep 3
done
