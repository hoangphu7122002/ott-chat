#!/usr/bin/env bash
# Everything needed to poke the deployed API, so nobody has to remember a URL.
#
#   ./scripts/api-dev.sh              → the URL, a fresh token, and GET /me
#   ./scripts/api-dev.sh /contacts    → the same, against another path
#
# Goes through CloudFront, which is the system's address (D-98) and which adds
# the origin-verify header for you (D-99). Nothing here needs that secret —
# that is the point of it being CloudFront's job and not the caller's.
set -euo pipefail

PATH_SUFFIX="${1:-/me}"
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"

[ -f .env ] || { echo ".env not found" >&2; exit 1; }
# shellcheck disable=SC1091
set -a; . ./.env; set +a

: "${AWS_PROFILE:?set AWS_PROFILE — see docs/ops/aws-account.md}"
export AWS_REGION="${AWS_REGION:-ap-southeast-1}"

base="https://$(terraform -chdir=terraform/live/dev output -raw cloudfront_domain_name)/api/v1"

token=$(curl -s -X POST "$DEV_SUPABASE_URL/auth/v1/token?grant_type=password" \
  -H "apikey: $DEV_SUPABASE_ANON_KEY" -H "Content-Type: application/json" \
  -d '{"email":"an@example.com","password":"correct-horse-8"}' \
  | python3 -c 'import json,sys; print(json.load(sys.stdin).get("access_token",""))')

if [ -z "$token" ]; then
  echo "could not sign in — has the dev database been seeded?" >&2
  exit 1
fi

echo "base:  $base"
echo "token: ${token:0:24}…  (expires in an hour)"
echo
echo "GET $PATH_SUFFIX"
curl -s -H "Authorization: Bearer $token" "$base$PATH_SUFFIX" | python3 -m json.tool 2>/dev/null \
  || curl -s -H "Authorization: Bearer $token" "$base$PATH_SUFFIX"
echo
echo "# paste into Swagger's Authorize box, or:"
echo "#   curl -H \"Authorization: Bearer \$TOKEN\" $base/me"
