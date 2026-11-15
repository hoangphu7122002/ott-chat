#!/usr/bin/env bash
# Puts an environment's Supabase secrets into SSM Parameter Store.
#
#   AWS_PROFILE=... ./scripts/put-secrets.sh dev
#
# Run by a human, out of band, never by Terraform — these values are not
# Terraform's to generate, and putting them in a `.tfvars` would put them in git
# (AGENTS rule 4). Terraform reads them back with `data "aws_ssm_parameter"`.
#
# Reads `.env` rather than taking arguments, so nothing lands in shell history.
set -euo pipefail

ENV_NAME="${1:-dev}"
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"

: "${AWS_PROFILE:?set AWS_PROFILE — see docs/ops/aws-account.md}"
export AWS_REGION="${AWS_REGION:-ap-southeast-1}"

[ -f .env ] || { echo ".env not found" >&2; exit 1; }
# shellcheck disable=SC1091
set -a; . ./.env; set +a

prefix=$(printf '%s' "$ENV_NAME" | tr '[:lower:]' '[:upper:]')

put() { # <ssm-suffix> <env-var-name>
  local name="/ott-chat/$ENV_NAME/$1" var="$2" value="${!2:-}"
  if [ -z "$value" ]; then
    echo "  ✗ $var is empty in .env — $name not written" >&2
    missing=$((missing + 1))
    return
  fi
  aws ssm put-parameter --name "$name" --type SecureString --value "$value" --overwrite >/dev/null
  echo "  ✓ $name"
}

put_optional() { # <ssm-suffix> <env-var-name>
  local name="/ott-chat/$ENV_NAME/$1" var="$2" value="${!2:-}"
  if [ -z "$value" ]; then
    echo "  ℹ $var is empty in .env — $name skipped"
    return
  fi
  aws ssm put-parameter --name "$name" --type SecureString --value "$value" --overwrite >/dev/null
  echo "  ✓ $name"
}

missing=0
echo "── writing /ott-chat/$ENV_NAME/* ──"
put database-url        "${prefix}_DATABASE_URL"
put supabase-anon-key   "${prefix}_SUPABASE_ANON_KEY"
put supabase-url        "${prefix}_SUPABASE_URL"
put supabase-jwt-secret "${prefix}_SUPABASE_JWT_SECRET"

# Release #6 — media (D-53, D-50). The CloudFront private key is the first
# *asymmetric* secret this system carries: it is base64 in `.env` (never a raw
# PEM — see the comment beside where `entrypoints/http/lambda.ts` decodes it
# for why), so it is written to SSM exactly as it already is, no re-encoding
# here to get subtly out of step with what the Lambda expects to decode.
put media-cf-private-key "${prefix}_MEDIA_CF_PRIVATE_KEY_B64"

# E02 — AI provider (D-142, #62). Provider API keys for moderation, embeddings, and text generation.
put_optional ai-provider-openai-api-key "${prefix}_OPENAI_API_KEY"
put_optional ai-provider-google-api-key "${prefix}_GEMINI_API_KEY"

if [ "$missing" -gt 0 ]; then
  echo
  echo "$missing parameter(s) not written. Add them to .env and re-run." >&2
  exit 1
fi
