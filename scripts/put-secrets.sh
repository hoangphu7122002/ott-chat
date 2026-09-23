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

missing=0
echo "── writing /ott-chat/$ENV_NAME/* ──"
put database-url        "${prefix}_DATABASE_URL"
put supabase-anon-key   "${prefix}_SUPABASE_ANON_KEY"
put supabase-url        "${prefix}_SUPABASE_URL"
put supabase-jwt-secret "${prefix}_SUPABASE_JWT_SECRET"

if [ "$missing" -gt 0 ]; then
  echo
  echo "$missing parameter(s) not written. Add them to .env and re-run." >&2
  exit 1
fi
