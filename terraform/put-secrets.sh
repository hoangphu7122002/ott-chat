#!/usr/bin/env bash
# Populate the SSM parameters read by modules/stack and the web deploy workflow.
# Input is terraform/.env.dev or terraform/.env.prod (both gitignored).
# No Terraform plan or apply is performed by this script.
set -euo pipefail
umask 077

usage() {
  echo "usage: AWS_PROFILE=<profile> terraform/put-secrets.sh <dev|prod> [--overwrite]" >&2
  exit 2
}

[[ $# -ge 1 && $# -le 2 ]] || usage
ENV_NAME=$1
[[ "$ENV_NAME" == dev || "$ENV_NAME" == prod ]] || usage
if [[ $# -eq 2 && "$2" != --overwrite ]]; then
  usage
fi

: "${AWS_PROFILE:?Set AWS_PROFILE to the ott-chat AWS account profile.}"
SELECTED_PROFILE=$AWS_PROFILE
SCRIPT_DIR=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)
ENV_FILE=${OTT_SSM_ENV_FILE:-"$SCRIPT_DIR/.env.$ENV_NAME"}
[[ -r "$ENV_FILE" ]] || { echo "Cannot read $ENV_FILE" >&2; exit 1; }

# The input file is a local, user-owned shell file. Do not export its secrets
# to every child process; only the selected AWS profile and region are needed.
# shellcheck disable=SC1090
source "$ENV_FILE"
export AWS_PROFILE=$SELECTED_PROFILE
export AWS_REGION=ap-southeast-1

required=(
  DATABASE_URL SUPABASE_URL SUPABASE_JWT_SECRET SUPABASE_ANON_KEY
  ORIGIN_VERIFY_HEADER SERVICE_TOKEN
  MEDIA_SIGNING_PUBLIC_KEY_FILE MEDIA_SIGNING_PRIVATE_KEY_FILE
)
missing=0
for variable in "${required[@]}"; do
  if [[ -z "${!variable:-}" ]]; then
    echo "Missing $variable in $ENV_FILE" >&2
    missing=1
  fi
done
[[ $missing -eq 0 ]] || exit 1

[[ "$ORIGIN_VERIFY_HEADER" != "$SERVICE_TOKEN" ]] || {
  echo "ORIGIN_VERIFY_HEADER and SERVICE_TOKEN must differ" >&2
  exit 1
}

# Relative key paths in the input file are resolved under terraform/.
resolve_key_file() {
  local path=$1
  if [[ "$path" == /* ]]; then
    printf '%s' "$path"
  else
    printf '%s/%s' "$SCRIPT_DIR" "$path"
  fi
}

PUBLIC_KEY_FILE=$(resolve_key_file "$MEDIA_SIGNING_PUBLIC_KEY_FILE")
PRIVATE_KEY_FILE=$(resolve_key_file "$MEDIA_SIGNING_PRIVATE_KEY_FILE")
for key_file in "$PUBLIC_KEY_FILE" "$PRIVATE_KEY_FILE"; do
  [[ -s "$key_file" && -r "$key_file" ]] || {
    echo "Cannot read a nonempty media key file: $key_file" >&2
    exit 1
  }
done

command -v openssl >/dev/null || { echo "openssl is required" >&2; exit 1; }
openssl pkey -pubin -in "$PUBLIC_KEY_FILE" -noout >/dev/null 2>&1 || {
  echo "Media public key is not a readable PEM public key" >&2
  exit 1
}
openssl pkey -in "$PRIVATE_KEY_FILE" -noout >/dev/null 2>&1 || {
  echo "Media private key is not a readable PEM private key" >&2
  exit 1
}
cmp -s \
  <(openssl pkey -pubin -in "$PUBLIC_KEY_FILE" -outform DER 2>/dev/null) \
  <(openssl pkey -in "$PRIVATE_KEY_FILE" -pubout -outform DER 2>/dev/null) || {
  echo "Media public and private keys do not match" >&2
  exit 1
}

account_id=$(aws sts get-caller-identity --region "$AWS_REGION" --query Account --output text)
[[ "$account_id" == 810412312423 ]] || {
  echo "Refusing to write SSM in AWS account $account_id (expected 810412312423)" >&2
  exit 1
}

overwrite_args=()
if [[ $# -eq 2 ]]; then
  overwrite_args=(--overwrite)
else
  # Reject an existing name before any write, so a rerun cannot stop halfway
  # through this list merely because the first few parameters already exist.
  suffixes=(
    database-url supabase-url supabase-jwt-secret supabase-anon-key
    origin-verify-header service-token
    media-signing-public-key media-signing-private-key
  )
  existing=0
  for suffix in "${suffixes[@]}"; do
    if aws ssm get-parameter \
      --region "$AWS_REGION" \
      --name "/ott-chat/$ENV_NAME/$suffix" \
      --query Parameter.Name --output text >/dev/null 2>&1; then
      echo "Already exists: /ott-chat/$ENV_NAME/$suffix (use --overwrite intentionally)" >&2
      existing=1
    fi
  done
  [[ $existing -eq 0 ]] || exit 1
fi

put() { # <parameter suffix> <String|SecureString> <value>
  local name="/ott-chat/$ENV_NAME/$1" type=$2 value=$3
  aws ssm put-parameter \
    --region "$AWS_REGION" \
    --name "$name" \
    --type "$type" \
    --value "$value" \
    "${overwrite_args[@]}" \
    >/dev/null
  printf 'Wrote %s (%s)\n' "$name" "$type"
}

put database-url SecureString "$DATABASE_URL"
put supabase-url String "$SUPABASE_URL"
put supabase-jwt-secret SecureString "$SUPABASE_JWT_SECRET"
put supabase-anon-key String "$SUPABASE_ANON_KEY"
put origin-verify-header SecureString "$ORIGIN_VERIFY_HEADER"
put service-token SecureString "$SERVICE_TOKEN"
put media-signing-public-key String "$(< "$PUBLIC_KEY_FILE")"
put media-signing-private-key SecureString "$(< "$PRIVATE_KEY_FILE")"
