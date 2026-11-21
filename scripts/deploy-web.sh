#!/usr/bin/env bash
# Builds the web app for an environment and puts it behind CloudFront.
#
# Reads the Supabase values straight out of `.env` rather than taking them as
# arguments: the anon key is public by design — it ships inside the bundle — but
# it is still not something to paste into a shell history or a CI log.
#
# `VITE_API_BASE_URL` is deliberately NOT set. The app calls the relative
# `/api/v1` (D-96), which CloudFront serves from the same origin as the page —
# that is why no CORS configuration exists anywhere in this repo.
#
# `VITE_WS_URL` IS set, to the WebSocket API's own address (`terraform output chat_ws_url`).
# Unlike `/api/v1`, `/ws` has no CloudFront behavior: left unset the client dials
# `wss://<cloudfront>/ws`, which CloudFront answers with index.html (HTTP 200), the
# handshake fails and nothing arrives live (QA 2026-11-17 BUG-1, FR-3.1).
#
# `VITE_VAPID_PUBLIC_KEY` (FR-8.6, D-191) is the Web Push public key, read from SSM
# `/ott-chat/<env>/vapid-public` (written by hand after `scripts/gen-vapid.sh`, docs/ops/web-push.md).
# Public by design: it ships inside the bundle so `pushManager.subscribe` can name the server.
# Not there yet is a working state: the variable is empty and Settings does not offer Web Push.
# Rotating the pair needs a rebuild AND makes every existing subscription useless.
#
# `VITE_GOOGLE_SIGN_IN=true` shows "Continue with Google" (FR-1.2). It is only
# correct once Google is enabled under Authentication > Providers on the hosted
# project — otherwise the button leads to a raw JSON error (docs/ops/auth-providers.md).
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
bucket=$(tf web_bucket_name)
distribution=$(tf web_distribution_id)
domain=$(tf cloudfront_domain_name)
ws_url=$(tf chat_ws_url)
# Optional: a missing parameter, or a role that cannot read it, leaves the key empty rather than failing the deploy.
vapid_public=$(aws ssm get-parameter --name "/ott-chat/$ENV_NAME/vapid-public" \
  --query Parameter.Value --output text 2>/dev/null || true)
[ -n "$vapid_public" ] || echo "  (no /ott-chat/$ENV_NAME/vapid-public in SSM: building without Web Push)"

echo "── building ──"
VITE_SUPABASE_URL="$supabase_url" \
VITE_SUPABASE_ANON_KEY="$supabase_key" \
VITE_WS_URL="$ws_url" \
VITE_VAPID_PUBLIC_KEY="$vapid_public" \
VITE_GOOGLE_SIGN_IN=true \
VITE_USE_MOCK_IDENTITY=false \
VITE_USE_MOCK_CHAT=false \
VITE_USE_MOCK_ANALYTICS=false \
  pnpm --filter @ott/web build

# Static assets only, no eval/new Function — before anything reaches the bucket.
./scripts/guard-files.sh clients/web/dist

echo "── syncing to s3://$bucket ──"
# Hashed assets are immutable and cached for a year; index.html never is, or a
# deploy would be invisible until someone's cache expired.
#
# `download/*` is excluded: the Android APK and its version.json live in this bucket
# but are published by scripts/mobile/publish-apk.sh, not built here. Without the
# exclude, --delete would remove them on the next web deploy (an excluded key is
# neither uploaded nor deleted by sync).
# The un-hashed files in public/ (manifest, icons) are handled below: their names never
# change, so a year-long immutable cache would pin an old icon on every phone.
aws s3 sync clients/web/dist "s3://$bucket" \
  --delete --exclude "index.html" --exclude "download/*" --exclude "manifest.webmanifest" --exclude "sw.js" \
  --exclude "favicon.svg" --exclude "icon-*.png" --exclude "apple-touch-icon.png" \
  --cache-control "public,max-age=31536000,immutable"
aws s3 cp clients/web/dist/index.html "s3://$bucket/index.html" \
  --cache-control "no-cache,must-revalidate"
# PWA manifest (iPhone "Add to Home Screen"): the content type is set explicitly rather
# than left to the CLI's extension guess, so it is application/manifest+json everywhere.
aws s3 cp clients/web/dist/manifest.webmanifest "s3://$bucket/manifest.webmanifest" \
  --content-type "application/manifest+json" --cache-control "no-cache,must-revalidate"
# The service worker (notification clicks, Web Push): never cached, so a fix to it is picked up on the
# next open. Its URL cannot be hashed (the browser registers a fixed path), and a year-long immutable
# copy would pin an old worker on every phone.
aws s3 cp clients/web/dist/sw.js "s3://$bucket/sw.js" \
  --content-type "application/javascript" --cache-control "no-cache,must-revalidate"
for f in favicon.svg apple-touch-icon.png icon-192.png icon-512.png icon-maskable-512.png; do
  aws s3 cp "clients/web/dist/$f" "s3://$bucket/$f" --cache-control "public,max-age=86400"
done

echo "── invalidating ──"
aws cloudfront create-invalidation --distribution-id "$distribution" --paths "/*" \
  --query 'Invalidation.Id' --output text

echo
echo "→ https://$domain"
