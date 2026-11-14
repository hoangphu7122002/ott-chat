#!/usr/bin/env bash
# Ships one service's code to an already-existing Lambda, proves it works, and
# puts the previous version back on its own when it does not (vision Stage 0.5
# F1 — "verified deploys").
#
#   AWS_PROFILE=... ./scripts/deploy-service.sh identity dev
#   AWS_PROFILE=... ./scripts/deploy-service.sh chat dev ws --no-wait
#
#   --no-smoke   skip the smoke test (CI, which has no .env, runs its own)
#   --no-wait    skip the Errors-alarm watch after the smoke
#   WATCH_MINUTES=10   how long the watch lasts
#
# D-70: Terraform owns infrastructure, CI owns function code. The module creates
# the function with a placeholder zip and `ignore_changes = [filename,
# source_code_hash]`, so the two never fight over it.
#
# Publishes a version and moves the `live` alias, rather than updating $LATEST:
# an alias is what makes a rollback one API call instead of a rebuild. The
# steps, and what each failure leaves behind:
#
#   1. bundle, upload, publish a version   fails → alias untouched, nobody affected
#   2. remember the alias's version, move it to the new one
#   3. smoke test against the deployed stack           fails → alias moved back
#   4. watch the "<function>-errors" alarm for 10 min  ALARM → alias moved back
#
# Step 3 runs after the move, not before: a smoke goes through CloudFront and
# API Gateway, which only ever call `live`, so the new version cannot be reached
# by a real request until the alias points at it. The cost is that a broken
# version serves for the minute or two the smoke takes.
set -euo pipefail

SMOKE=1
WAIT=1
POSITIONAL=()
for arg in "$@"; do
  case "$arg" in
    --no-smoke) SMOKE=0 ;;
    --no-wait)  WAIT=0 ;;
    -*) echo "unknown flag: $arg" >&2; exit 2 ;;
    *)  POSITIONAL+=("$arg") ;;
  esac
done
set -- "${POSITIONAL[@]+"${POSITIONAL[@]}"}"

SERVICE="${1:?usage: deploy-service.sh <service> [env] [entrypoint] [--no-smoke] [--no-wait]}"
ENV_NAME="${2:-dev}"
ENTRYPOINT="${3:-http}"
WATCH_MINUTES="${WATCH_MINUTES:-10}"
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"

# AWS_PROFILE locally; the OIDC role's env credentials in CI.
[ -n "${AWS_PROFILE:-}${AWS_ACCESS_KEY_ID:-}" ] || { echo "set AWS_PROFILE — see docs/ops/aws-account.md" >&2; exit 1; }
export AWS_REGION="${AWS_REGION:-ap-southeast-1}"

# The HTTP function keeps the bare name it has always had; another entrypoint
# gets a suffix, matching what Terraform names them.
# Terraform names these three things three ways, and the script has to agree
# with it rather than guess: an HTTP service keeps the bare name it has always
# had, a second entrypoint on an existing service gets a suffix, and an event
# consumer belongs to the bus rather than to a service of its own.
case "$SERVICE:$ENTRYPOINT" in
  *:http) FN="ott-${SERVICE}-${ENV_NAME}" ;;
  *:sqs)  FN="ott-events-${ENV_NAME}-${SERVICE}" ;;
  *)      FN="ott-${SERVICE}-${ENTRYPOINT}-${ENV_NAME}" ;;
esac
ZIP="dist/lambda/$SERVICE-$ENTRYPOINT/function.zip"
ALARM="${FN}-errors"

# Which smoke proves which function. Each one exercises the function through
# the path a user's request takes, not just "it answers":
#   smoke-realtime   HTTP send → chat → SNS → SQS → realtime → an open socket
#   smoke-statistics an event moves a figure analytics serves
#   smoke-moderation a banned term is refused (chat) and retracted (consumer)
#   smoke-identity   sign in, GET /me returns the signed-in profile
# None of them covers notification or the outbox relays: those have no
# user-visible output a script can read, so the alarm watch is their check.
case "$SERVICE:$ENTRYPOINT" in
  identity:http)                       SMOKES=(smoke-identity) ;;
  chat:http | chat:ws | realtime:sqs)  SMOKES=(smoke-realtime) ;;
  analytics:http | analytics:sqs)      SMOKES=(smoke-statistics) ;;
  moderation:sqs)                      SMOKES=(smoke-moderation) ;;
  ai:http)                             SMOKES=(smoke-ai) ;;
  *)                                   SMOKES=() ;;
esac

# Checked before anything is uploaded. A smoke that cannot start is not a
# failed smoke, and treating it as one would roll back a good deploy.
if [ "$SMOKE" = 1 ] && [ "${#SMOKES[@]}" -gt 0 ]; then
  [ -f .env ] && [ -n "${AWS_PROFILE:-}" ] || {
    echo "the smoke for $SERVICE:$ENTRYPOINT needs .env and AWS_PROFILE — fix that, or pass --no-smoke" >&2
    exit 1
  }
fi

./scripts/bundle-service.sh "$SERVICE" "$ENTRYPOINT"

echo "── uploading to $FN ──"
aws lambda update-function-code \
  --function-name "$FN" \
  --zip-file "fileb://$ZIP" \
  --query 'LastModified' --output text

aws lambda wait function-updated --function-name "$FN"

version=$(aws lambda publish-version --function-name "$FN" --query 'Version' --output text)
previous=$(aws lambda get-alias --function-name "$FN" --name live --query 'FunctionVersion' --output text)

# publish-version hands back the existing version when neither code nor
# configuration changed. The alias already points at it; there is nothing to
# verify and nothing to roll back to.
if [ "$version" = "$previous" ]; then
  echo "→ $FN:live is already version $version — nothing changed"
  exit 0
fi

# Read before the move: an alarm already firing cannot tell us anything about
# the new version, so the watch is skipped rather than rolling back a deploy
# that may be the fix.
alarm_state=$(aws cloudwatch describe-alarms --alarm-names "$ALARM" \
  --query 'MetricAlarms[0].StateValue' --output text 2>/dev/null || echo "None")

aws lambda update-alias --function-name "$FN" --name live --function-version "$version" \
  --query 'AliasArn' --output text
echo "→ $FN:live is now version $version (was $previous)"
echo "  to undo by hand: aws lambda update-alias --function-name $FN --name live --function-version $previous"

rollback() {
  echo "✗ $1" >&2
  aws lambda update-alias --function-name "$FN" --name live --function-version "$previous" \
    --query 'AliasArn' --output text >/dev/null
  echo "↩ rolled back: $FN:live is version $previous again. Version $version is kept for inspection." >&2
  exit 1
}

# ── step 3: smoke ──
if [ "$SMOKE" = 0 ]; then
  echo "── smoke skipped (--no-smoke) ──"
elif [ "${#SMOKES[@]}" -eq 0 ]; then
  echo "── no smoke covers $SERVICE:$ENTRYPOINT; the alarm watch is the only check ──"
else
  for smoke in "${SMOKES[@]}"; do
    echo "── $smoke ──"
    ./scripts/"$smoke".sh || rollback "$smoke failed against version $version"
  done
fi

# ── step 4: watch the Errors alarm ──
if [ "$WAIT" = 0 ]; then
  echo "── alarm watch skipped (--no-wait) ──"
elif [ "$alarm_state" = "None" ]; then
  echo "── no alarm named $ALARM — run terraform apply to create it; watch skipped ──"
elif [ "$alarm_state" = "ALARM" ]; then
  echo "── $ALARM was already in ALARM before this deploy; it cannot judge the new version, watch skipped ──"
else
  echo "── watching $ALARM for $WATCH_MINUTES min (Ctrl-C keeps version $version) ──"
  deadline=$(( $(date +%s) + WATCH_MINUTES * 60 ))
  while [ "$(date +%s)" -lt "$deadline" ]; do
    # A failed read is retried on the next tick rather than ending the script,
    # which would leave the new version live with nobody watching it.
    state=$(aws cloudwatch describe-alarms --alarm-names "$ALARM" \
      --query 'MetricAlarms[0].StateValue' --output text 2>/dev/null || echo "UNKNOWN")
    if [ "$state" = "ALARM" ]; then
      rollback "$ALARM fired during the watch"
    fi
    sleep 30
  done
  echo "  no errors in $WATCH_MINUTES min"
fi

echo "✅ $FN:live is version $version"
