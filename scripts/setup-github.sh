#!/usr/bin/env bash
# Sets the repository variables the workflows read. Idempotent — run it as often
# as you like.
#
# Variables, not secrets: an AWS region, an account id and a role ARN are not
# sensitive, and putting them in `secrets` only makes the logs unreadable.
# Everything that *is* sensitive stays in SSM and is read at deploy time
# (AGENTS.md rule 4) — this pipeline has no GitHub secrets at all.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"

account_id=$(sed -n 's/.*account_id *= *"\([0-9]*\)".*/\1/p' terraform/config/aws/locals.tf | head -1)
region=$(sed -n 's/.*region *= *"\([a-z0-9-]*\)".*/\1/p' terraform/config/aws/locals.tf | head -1)

[ -n "$account_id" ] && [ -n "$region" ] || {
  echo "could not read account/region from terraform/config/aws/locals.tf" >&2
  exit 1
}

set_var() {
  gh variable set "$1" --body "$2" >/dev/null
  echo "  ✓ $1 = $2"
}

echo "── repository variables ──"
set_var AWS_REGION "$region"
set_var AWS_ROLE_ARN "arn:aws:iam::${account_id}:role/ott-github-ci"
set_var DEV_ENVIRONMENT dev
set_var PROD_ENVIRONMENT prod
