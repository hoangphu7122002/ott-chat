#!/usr/bin/env bash
# Proves the AI gateway and chat AI routes answer through the deployed stack:
# sign in, GET /api/v1/ai/status, POST /api/v1/ai/consent (with noticeVersion),
# and POST /api/v1/ai/translate + POST /api/v1/ai/summarize shape validation (400).
#
#   AWS_PROFILE=... ./scripts/smoke-ai.sh
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"

[ -f .env ] || { echo ".env not found — see docs/ops/aws-account.md" >&2; exit 1; }
# shellcheck disable=SC1091
set -a; . ./.env; set +a

: "${AWS_PROFILE:?set AWS_PROFILE — see docs/ops/aws-account.md}"
export AWS_REGION="${AWS_REGION:-ap-southeast-1}"

EMAIL="${SMOKE_EMAIL:-an@example.com}"
PASSWORD="${SMOKE_PASSWORD:-correct-horse-8}"

BASE="https://$(terraform -chdir=terraform/live/dev output -raw cloudfront_domain_name)/api/v1"

TOKEN=$(curl -s -X POST "$DEV_SUPABASE_URL/auth/v1/token?grant_type=password" \
  -H "apikey: $DEV_SUPABASE_ANON_KEY" -H "Content-Type: application/json" \
  -d "{\"email\":\"$EMAIL\",\"password\":\"$PASSWORD\"}" \
  | python3 -c 'import json,sys; print(json.load(sys.stdin).get("access_token",""))')
[ -n "$TOKEN" ] || { echo "could not sign in — has the dev database been seeded?" >&2; exit 1; }

BODY=$(mktemp)
trap 'rm -f "$BODY"' EXIT

code=$(curl -s -o "$BODY" -w '%{http_code}' -H "Authorization: Bearer $TOKEN" "$BASE/ai/status")
if [ "$code" != "200" ]; then
  echo "GET /ai/status answered $code: $(head -c 300 "$BODY")" >&2
  exit 1
fi

NOTICE_VERSION=$(python3 - "$BODY" <<'PY'
import json, sys
try:
    with open(sys.argv[1]) as f:
        body = json.load(f)
except Exception as exc:
    raw = open(sys.argv[1], errors="replace").read(300)
    sys.exit(f"GET /ai/status returned invalid JSON ({exc}): {raw}")
if (
    not isinstance(body, dict)
    or "summarize" not in body
    or "translate" not in body
    or not isinstance(body.get("noticeVersion"), str)
    or not body["noticeVersion"]
):
    sys.exit(f"GET /ai/status returned an unexpected body: {json.dumps(body)[:300]}")
print(body["noticeVersion"])
PY
)

CONSENT_PAYLOAD=$(python3 -c 'import json,sys; print(json.dumps({"feature":"translate","provider":"openai","noticeVersion":sys.argv[1],"consented":True}))' "$NOTICE_VERSION")

code=$(curl -s -o "$BODY" -w '%{http_code}' -X POST \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d "$CONSENT_PAYLOAD" \
  "$BASE/ai/consent")
if [ "$code" != "200" ]; then
  echo "POST /ai/consent answered $code: $(head -c 300 "$BODY")" >&2
  exit 1
fi

for route in ai/translate ai/summarize; do
  code=$(curl -s -o "$BODY" -w '%{http_code}' -X POST \
    -H "Authorization: Bearer $TOKEN" \
    -H "Content-Type: application/json" \
    -d '{}' \
    "$BASE/$route")
  if [ "$code" != "400" ]; then
    echo "POST /$route with invalid empty body answered $code, expected 400: $(head -c 300 "$BODY")" >&2
    exit 1
  fi
  python3 - "$BODY" "$route" <<'PY'
import json, sys
try:
    with open(sys.argv[1]) as f:
        body = json.load(f)
except Exception as exc:
    raw = open(sys.argv[1], errors="replace").read(300)
    sys.exit(f"POST /{sys.argv[2]} returned non-JSON 400 body ({exc}): {raw}")
err = body.get("error") if isinstance(body, dict) else None
if not isinstance(err, dict) or err.get("code") != "INVALID":
    sys.exit(f"POST /{sys.argv[2]} returned unexpected 400 body: {json.dumps(body)[:300]}")
PY
done

echo "✅ ai gateway & chat AI routes work: GET /ai/status, POST /ai/consent (200), and POST /ai/translate & /ai/summarize shape validation (400) for $EMAIL"
