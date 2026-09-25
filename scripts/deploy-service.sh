#!/usr/bin/env bash
# Ships one service's code to an already-existing Lambda.
#
#   AWS_PROFILE=... ./scripts/deploy-service.sh identity dev
#
# D-70: Terraform owns infrastructure, CI owns function code. The module creates
# the function with a placeholder zip and `ignore_changes = [filename,
# source_code_hash]`, so the two never fight over it.
#
# Publishes a version and moves the `live` alias, rather than updating $LATEST:
# an alias is what makes a rollback one API call instead of a rebuild.
set -euo pipefail

SERVICE="${1:?usage: deploy-service.sh <service> [env] [entrypoint]}"
ENV_NAME="${2:-dev}"
ENTRYPOINT="${3:-http}"
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"

: "${AWS_PROFILE:?set AWS_PROFILE — see docs/ops/aws-account.md}"
export AWS_REGION="${AWS_REGION:-ap-southeast-1}"

# The HTTP function keeps the bare name it has always had; another entrypoint
# gets a suffix, matching what Terraform names them.
if [ "$ENTRYPOINT" = "http" ]; then
  FN="ott-${SERVICE}-${ENV_NAME}"
else
  FN="ott-${SERVICE}-${ENTRYPOINT}-${ENV_NAME}"
fi
ZIP="dist/lambda/$SERVICE-$ENTRYPOINT/function.zip"

./scripts/bundle-service.sh "$SERVICE" "$ENTRYPOINT"

echo "── uploading to $FN ──"
aws lambda update-function-code \
  --function-name "$FN" \
  --zip-file "fileb://$ZIP" \
  --query 'LastModified' --output text

aws lambda wait function-updated --function-name "$FN"

version=$(aws lambda publish-version --function-name "$FN" --query 'Version' --output text)
aws lambda update-alias --function-name "$FN" --name live --function-version "$version" \
  --query 'AliasArn' --output text

echo "→ $FN:live is now version $version"
