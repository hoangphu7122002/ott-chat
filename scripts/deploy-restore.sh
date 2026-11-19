#!/usr/bin/env bash
# Ships the DR restore Lambda's code and moves its `live` alias (D-162).
#
#   AWS_PROFILE=... ./scripts/deploy-restore.sh dev            ship the code
#   AWS_PROFILE=... ./scripts/deploy-restore.sh dev --run      also restore into the Sydney databases now
#   ./scripts/deploy-restore.sh dev --build-only               only build dist/lambda/restore (no AWS)
#
# Terraform owns the function, role and schedule (terraform/live/dev/restore.tf); this owns the code
# (D-70, same split as deploy-backup.sh). The zip carries the migrations of every owner next to the
# bundle: the restore brings the standby's schema to what git says, then loads the dump (D-129).
# --run wakes both Sydney Neon projects once: use it for the first deploy, not as a habit (D-145).
set -euo pipefail

RUN=0
BUILD_ONLY=0
POSITIONAL=()
for arg in "$@"; do
  case "$arg" in
    --run) RUN=1 ;;
    --build-only) BUILD_ONLY=1 ;;
    -*) echo "unknown flag: $arg" >&2; exit 2 ;;
    *)  POSITIONAL+=("$arg") ;;
  esac
done
set -- "${POSITIONAL[@]+"${POSITIONAL[@]}"}"

ENV_NAME="${1:-dev}"
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"

FN="ott-dr-restore-${ENV_NAME}"
OUT="dist/lambda/restore"

rm -rf "$OUT"
mkdir -p "$OUT/migrations"

pnpm exec esbuild tools/backup/src/restore-handler.ts \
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

# Owner -> migrations folder: the same table as service-migrate.sh.
for pair in platform:platform/db/migrations identity:services/identity/db/migrations \
            notification:services/notification/db/migrations ai:services/ai/db/migrations \
            chat:services/chat/db/migrations analytics:services/analytics/db/migrations; do
  owner="${pair%%:*}"; dir="${pair#*:}"
  mkdir -p "$OUT/migrations/$owner"
  cp "$dir"/*.sql "$OUT/migrations/$owner/"
done

( cd "$OUT" && zip -q -r function.zip index.mjs migrations )
./scripts/guard-files.sh "$OUT/function.zip" >/dev/null
echo "→ $OUT/function.zip ($(du -h "$OUT/function.zip" | cut -f1))"
[ "$BUILD_ONLY" = 1 ] && exit 0

# AWS_PROFILE locally; the OIDC role's env credentials in CI.
[ -n "${AWS_PROFILE:-}${AWS_ACCESS_KEY_ID:-}" ] || { echo "set AWS_PROFILE — see docs/ops/aws-account.md" >&2; exit 1; }
export AWS_REGION="${AWS_REGION:-ap-southeast-1}"

echo "── uploading to $FN ──"
aws lambda update-function-code --function-name "$FN" --zip-file "fileb://$OUT/function.zip" \
  --query 'LastModified' --output text
aws lambda wait function-updated --function-name "$FN"

version=$(aws lambda publish-version --function-name "$FN" --query 'Version' --output text)
aws lambda update-alias --function-name "$FN" --name live --function-version "$version" \
  --query 'AliasArn' --output text
echo "→ $FN:live is now version $version"

if [ "$RUN" = 1 ]; then
  echo "── restoring into the Sydney databases now ──"
  out=$(mktemp)
  aws lambda invoke --function-name "$FN:live" --cli-read-timeout 900 \
    --query "{status:StatusCode,error:FunctionError}" --output json "$out"
  rm -f "$out"
  echo "→ per-target result: aws logs tail /aws/lambda/$FN --since 15m | grep RestoreResult"
fi
