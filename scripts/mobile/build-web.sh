#!/usr/bin/env bash
# Builds clients/web for the Capacitor shell: absolute API + WS URLs (the app has
# no origin of its own), Supabase values read from SSM — never from .env.
#
# Needs AWS_PROFILE (docs/ops/aws-account.md). The anon key is public by design
# but is never printed. Set OTT_MOBILE_MOCK=1 to build with placeholder values
# and no AWS call — enough for `cap sync`, useless at runtime.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
cd "$ROOT"

API_BASE_URL="${OTT_API_BASE_URL:-https://chat.phufamily.com/api/v1}"
# The WebSocket API is not behind CloudFront: read its real address from terraform.
WS_URL="${OTT_WS_URL:-$(terraform -chdir=terraform/live/dev output -raw chat_ws_url)}"

if [ "${OTT_MOBILE_MOCK:-}" = "1" ]; then
  echo "── mock build: placeholder Supabase values, no AWS call ──"
  supabase_url="https://placeholder.invalid"
  supabase_key="placeholder"
else
  : "${AWS_PROFILE:?set AWS_PROFILE — see docs/ops/aws-account.md}"
  export AWS_REGION="${AWS_REGION:-ap-southeast-1}"
  ssm() {
    aws ssm get-parameter --name "$1" --with-decryption --query Parameter.Value --output text
  }
  echo "── reading Supabase config from SSM ──"
  supabase_url=$(ssm /ott-chat/dev/supabase-url)
  supabase_key=$(ssm /ott-chat/dev/supabase-anon-key)
  if [ -z "$supabase_url" ] || [ -z "$supabase_key" ]; then
    echo "empty SSM value for supabase-url or supabase-anon-key" >&2
    exit 1
  fi
fi

# Stamped into the bundle so the installed app can say which copy of the web code it holds
# (it never updates by itself). publish-apk.sh sets both; a plain `make mobile-build` gets "dev".
APP_VERSION="${OTT_APP_VERSION:-dev}"
APP_BUILT_AT="${OTT_APP_BUILT_AT:-$(date -u +%Y-%m-%dT%H:%M:%SZ)}"

echo "── building clients/web (api=$API_BASE_URL ws=$WS_URL) ──"
VITE_API_BASE_URL="$API_BASE_URL" \
VITE_WS_URL="$WS_URL" \
VITE_APP_VERSION="$APP_VERSION" \
VITE_APP_BUILT_AT="$APP_BUILT_AT" \
VITE_SUPABASE_URL="$supabase_url" \
VITE_SUPABASE_ANON_KEY="$supabase_key" \
VITE_USE_MOCK_IDENTITY=false \
VITE_USE_MOCK_CHAT=false \
VITE_USE_MOCK_ANALYTICS=false \
  pnpm --filter @ott/web build
./scripts/guard-files.sh clients/web/dist
echo "── done: clients/web/dist ──"
