#!/usr/bin/env bash
# Ships the keepalive Lambda's code and moves its `live` alias.
#
#   AWS_PROFILE=... ./scripts/deploy-keepalive.sh dev
#
# Terraform owns the function, role, schedule and alarm (terraform/modules/keepalive);
# this owns the code (D-70, same split as deploy-service.sh).
set -euo pipefail

ENV_NAME="${1:-dev}"
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"

# AWS_PROFILE locally; the OIDC role's env credentials in CI.
[ -n "${AWS_PROFILE:-}${AWS_ACCESS_KEY_ID:-}" ] || { echo "set AWS_PROFILE — see docs/ops/aws-account.md" >&2; exit 1; }
export AWS_REGION="${AWS_REGION:-ap-southeast-1}"

FN="ott-keepalive-${ENV_NAME}"
OUT="dist/lambda/keepalive"

rm -rf "$OUT"
mkdir -p "$OUT"

# Same esbuild shape as bundle-service.sh: one file, @aws-sdk/* left to the runtime.
pnpm exec esbuild tools/keepalive/src/handler.ts \
  --bundle \
  --platform=node \
  --target=node22 \
  --format=esm \
  --outfile="$OUT/index.mjs" \
  --external:@aws-sdk/* \
  --minify \
  --legal-comments=none \
  --tsconfig=tsconfig.base.json \
  --log-level=warning \
  --banner:js="import{createRequire as __cr}from'module';const require=__cr(import.meta.url);"

( cd "$OUT" && zip -q -r function.zip index.mjs )
./scripts/guard-files.sh "$OUT/function.zip" >/dev/null
echo "→ $OUT/function.zip ($(du -h "$OUT/function.zip" | cut -f1))"

echo "── uploading to $FN ──"
aws lambda update-function-code --function-name "$FN" --zip-file "fileb://$OUT/function.zip" \
  --query 'LastModified' --output text
aws lambda wait function-updated --function-name "$FN"

version=$(aws lambda publish-version --function-name "$FN" --query 'Version' --output text)
aws lambda update-alias --function-name "$FN" --name live --function-version "$version" \
  --query 'AliasArn' --output text
echo "→ $FN:live is now version $version"
