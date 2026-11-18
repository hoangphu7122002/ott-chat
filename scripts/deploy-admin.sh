#!/usr/bin/env bash
# Builds the admin app (clients/admin, @ott/admin, D-125) for an environment and puts it behind CloudFront.
#
# Reads the Supabase values straight out of `.env` rather than taking them as
# arguments: the anon key is public by design — it ships inside the bundle — but
# it is still not something to paste into a shell history or a CI log.
#
# `VITE_API_BASE_URL` is deliberately NOT set. The app calls the relative
# `/api/v1` (D-96), which CloudFront serves from the same origin as the page —
# that is why no CORS configuration exists anywhere in this repo.
#
# `VITE_GOOGLE_SIGN_IN=true` shows "Continue with Google" (FR-1.2), as for the web.
# It is only correct once Google is enabled on the hosted project AND this app's
# origin (https://admin.chat.phufamily.com) is in Supabase's redirect URL allow-list;
# otherwise Google returns to the web app's Site URL (docs/ops/auth-providers.md).
set -euo pipefail

ENV_NAME="${1:-dev}"
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"

# AWS_PROFILE locally; the OIDC role's env credentials in CI.
[ -n "${AWS_PROFILE:-}${AWS_ACCESS_KEY_ID:-}" ] || { echo "set AWS_PROFILE — see docs/ops/aws-account.md" >&2; exit 1; }
export AWS_REGION="${AWS_REGION:-ap-southeast-1}"

if [ ! -f .env ]; then
  echo ".env not found — it holds DEV_SUPABASE_URL / DEV_SUPABASE_ANON_KEY" >&2
  exit 1
fi

# shellcheck disable=SC1091
set -a; . ./.env; set +a

prefix=$(printf '%s' "$ENV_NAME" | tr '[:lower:]' '[:upper:]')
url_var="${prefix}_SUPABASE_URL"
key_var="${prefix}_SUPABASE_ANON_KEY"
supabase_url="${!url_var:-}"
supabase_key="${!key_var:-}"

if [ -z "$supabase_url" ] || [ -z "$supabase_key" ]; then
  echo "missing $url_var or $key_var in .env" >&2
  exit 1
fi

echo "── reading terraform outputs ──"
tf() { terraform -chdir="terraform/live/$ENV_NAME" output -raw "$1"; }
bucket=$(tf admin_bucket_name)
distribution=$(tf admin_distribution_id)
domain=$(tf admin_cloudfront_domain_name)

echo "── building ──"
VITE_SUPABASE_URL="$supabase_url" \
VITE_SUPABASE_ANON_KEY="$supabase_key" \
VITE_GOOGLE_SIGN_IN=true \
VITE_USE_MOCK_IDENTITY=false \
VITE_USE_MOCK_CHAT=false \
VITE_USE_MOCK_ANALYTICS=false \
  pnpm --filter @ott/admin build

# Static assets only, no eval/new Function — before anything reaches the bucket.
./scripts/guard-files.sh clients/admin/dist

echo "── syncing to s3://$bucket ──"
# Hashed assets are immutable and cached for a year; index.html never is, or a
# deploy would be invisible until someone's cache expired.
aws s3 sync clients/admin/dist "s3://$bucket" \
  --delete --exclude "index.html" \
  --cache-control "public,max-age=31536000,immutable"
aws s3 cp clients/admin/dist/index.html "s3://$bucket/index.html" \
  --cache-control "no-cache,must-revalidate"

echo "── invalidating ──"
aws cloudfront create-invalidation --distribution-id "$distribution" --paths "/*" \
  --query 'Invalidation.Id' --output text

echo
echo "→ https://$domain"
