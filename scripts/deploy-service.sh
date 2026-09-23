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

SERVICE="${1:?usage: deploy-service.sh <service> [env]}"
ENV_NAME="${2:-dev}"
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"

: "${AWS_PROFILE:?set AWS_PROFILE — see docs/ops/aws-account.md}"
export AWS_REGION="${AWS_REGION:-ap-southeast-1}"

FN="ott-${SERVICE}-${ENV_NAME}"
ZIP="dist/lambda/$SERVICE/function.zip"

./scripts/bundle-service.sh "$SERVICE"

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
