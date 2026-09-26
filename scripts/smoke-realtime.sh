#!/usr/bin/env bash
# Proves realtime works against the **deployed** stack, end to end:
# a message sent over HTTP by one user arrives on another user's open
# WebSocket.
#
#   AWS_PROFILE=... ./scripts/smoke-realtime.sh
#
# This exists because of F-15. Release #5 T1 moved fan-out off the send path
# (FR-4.4) and no ticket gave it a new home, so realtime was silently dead for
# a whole release — every unit and integration test stayed green throughout,
# because each half worked and nothing tested the seam between them. T7 gave
# fan-out its home in `services/realtime`; this script is what tells you the
# path is actually joined up, and it is the only check that can.
#
# It talks to the real CloudFront distribution, the real API Gateway WebSocket
# and the real SNS→SQS→Lambda chain. There is no local equivalent: the bug it
# catches lives in deployment, not in code.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"

[ -f .env ] || { echo ".env not found — see docs/ops/aws-account.md" >&2; exit 1; }
# shellcheck disable=SC1091
set -a; . ./.env; set +a

: "${AWS_PROFILE:?set AWS_PROFILE — see docs/ops/aws-account.md}"
export AWS_REGION="${AWS_REGION:-ap-southeast-1}"

PASSWORD='correct-horse-8'
SENDER='an@example.com'
RECEIVER='binh@example.com'

signin() {
  curl -s -X POST "$DEV_SUPABASE_URL/auth/v1/token?grant_type=password" \
    -H "apikey: $DEV_SUPABASE_ANON_KEY" -H 'Content-Type: application/json' \
    -d "{\"email\":\"$1\",\"password\":\"$PASSWORD\"}" \
    | python3 -c 'import json,sys; print(json.load(sys.stdin).get("access_token",""))'
}

echo "── addresses ──────────────────────────────────────────────────"
BASE="https://$(terraform -chdir=terraform/live/dev output -raw cloudfront_domain_name)/api/v1"
WS="$(terraform -chdir=terraform/live/dev output -raw chat_ws_url)"
echo "http: $BASE"
echo "ws:   $WS"

echo
echo "── two tokens ─────────────────────────────────────────────────"
SENDER_TOKEN=$(signin "$SENDER")
RECEIVER_TOKEN=$(signin "$RECEIVER")
[ -n "$SENDER_TOKEN" ] && [ -n "$RECEIVER_TOKEN" ] \
  || { echo "could not sign in — has the dev database been seeded?" >&2; exit 1; }
echo "$SENDER and $RECEIVER are signed in"

echo
echo "── a conversation they share ──────────────────────────────────"
# Intersect the two users' own conversation lists rather than assuming the
# seed's shape. Creating a fresh conversation on every run would leave rubbish
# behind in a database other people are looking at; picking `[0]` from one
# side would pick one the other user is not in, and then the frame never
# arrives for a reason that has nothing to do with realtime.
conversations() {
  curl -s -H "Authorization: Bearer $1" "$BASE/conversations"
}
CONVERSATION=$(python3 -c '
import json, sys
mine, theirs = (json.loads(a) for a in sys.argv[1:3])
shared = [c["id"] for c in mine] and [c for c in mine if c["id"] in {d["id"] for d in theirs}]
# A direct conversation for preference: fewest members, so the fan-out this
# proves is the simplest one that can still fail.
shared.sort(key=lambda c: c["kind"] != "direct")
print(shared[0]["id"] if shared else "")
' "$(conversations "$SENDER_TOKEN")" "$(conversations "$RECEIVER_TOKEN")")
[ -n "$CONVERSATION" ] || { echo "$SENDER and $RECEIVER share no conversation — seed the database" >&2; exit 1; }
echo "conversation: $CONVERSATION"

echo
echo "── open the receiver's socket, then send ──────────────────────"
BASE="$BASE" WS="$WS" RECEIVER_TOKEN="$RECEIVER_TOKEN" SENDER_TOKEN="$SENDER_TOKEN" \
CONVERSATION="$CONVERSATION" node --input-type=module -e '
const { BASE, WS, RECEIVER_TOKEN, SENDER_TOKEN, CONVERSATION } = process.env;

// The body is what we assert on: a fixed string would pass against a frame
// left over from a previous run, which is exactly the kind of false green
// this script exists to prevent.
const body = `smoke ${new Date().toISOString()} ${Math.random().toString(36).slice(2, 8)}`;

const socket = new WebSocket(`${WS}?token=${RECEIVER_TOKEN}`);

const arrived = new Promise((resolve, reject) => {
  const timer = setTimeout(
    () => reject(new Error("no frame within 15s — fan-out did not reach the socket")),
    15_000,
  );
  socket.addEventListener("message", (event) => {
    const frame = JSON.parse(event.data);
    if (frame.type === "message" && frame.message?.body === body) {
      clearTimeout(timer);
      resolve(frame);
    }
  });
  socket.addEventListener("error", () => reject(new Error("the socket errored")));
  socket.addEventListener("close", (e) =>
    reject(new Error(`the socket closed before any frame arrived (code ${e.code})`)));
});

await new Promise((resolve, reject) => {
  socket.addEventListener("open", resolve, { once: true });
  socket.addEventListener("error", reject, { once: true });
});
console.log("socket open");

const sentAt = Date.now();
const response = await fetch(`${BASE}/conversations/${CONVERSATION}/messages`, {
  method: "POST",
  headers: { Authorization: `Bearer ${SENDER_TOKEN}`, "Content-Type": "application/json" },
  body: JSON.stringify({ body, kind: "text", clientMsgId: crypto.randomUUID() }),
});
if (!response.ok) {
  console.error(`POST /messages answered ${response.status}: ${await response.text()}`);
  process.exit(1);
}
console.log(`POST /messages -> ${response.status} in ${Date.now() - sentAt}ms`);

const frame = await arrived;
console.log(`frame arrived ${Date.now() - sentAt}ms after the send`);
console.log(`  ${JSON.stringify(frame.message.body)}`);
socket.close();
'

echo
echo "✅ realtime works: a message sent over HTTP reached an open socket"
