#!/usr/bin/env bash
# Proves identity answers through the deployed stack: sign in, then GET /me
# must return 200 with the signed-in user's profile.
#
#   AWS_PROFILE=... ./scripts/smoke-identity.sh
#
# api-dev.sh makes the same call but only prints the answer, so a 500 from a
# broken deploy still exits 0. deploy-service.sh needs a check that fails, and
# this is that check.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"

[ -f .env ] || { echo ".env not found — see docs/ops/aws-account.md" >&2; exit 1; }
# shellcheck disable=SC1091
set -a; . ./.env; set +a

: "${AWS_PROFILE:?set AWS_PROFILE — see docs/ops/aws-account.md}"
export AWS_REGION="${AWS_REGION:-ap-southeast-1}"

# The seeded dev user (services/identity/db/seed.sql); override for another.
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

code=$(curl -s -o "$BODY" -w '%{http_code}' -H "Authorization: Bearer $TOKEN" "$BASE/me")
if [ "$code" != "200" ]; then
  echo "GET /me answered $code: $(head -c 300 "$BODY")" >&2
  exit 1
fi

# 200 with the wrong shape is still a broken deploy: the body is a ProfileDto
# (services/identity/contract/api/profile.ts) naming the account that signed in.
python3 - "$BODY" "$EMAIL" <<'PY'
import json, sys
body = json.load(open(sys.argv[1]))
if not isinstance(body, dict) or not body.get("id") or body.get("email") != sys.argv[2]:
    sys.exit(f"GET /me returned an unexpected body: {json.dumps(body)[:300]}")
PY

echo "✅ identity works: GET /me answered 200 for $EMAIL"
