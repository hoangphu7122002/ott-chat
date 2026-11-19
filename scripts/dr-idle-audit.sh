#!/usr/bin/env bash
# Idle-cost guard for the Sydney pilot light (D-162, docs/ops/disaster-recovery.md).
# Plans terraform/live/dev-dr with dr_active=false and fails if the result would contain anything
# that costs money or runs while nothing is wrong: alarms, enabled event source mappings, rules
# and schedules, customer KMS keys, a VPC / NAT / load balancer, Route 53 health checks, ECR.
#
#   AWS_PROFILE=workflow-agent-810 scripts/dr-idle-audit.sh
#
# Reads the planned END STATE (planned_values), so resources already applied are audited too,
# not only the ones the plan adds. Writes nothing; needs `terraform init` done in live/dev-dr.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
DIR="$ROOT/terraform/live/dev-dr"
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT

command -v jq >/dev/null || { echo "dr-idle-audit: jq is required" >&2; exit 2; }

terraform -chdir="$DIR" plan -input=false -no-color -var dr_active=false -out="$TMP/plan" >/dev/null
terraform -chdir="$DIR" show -json "$TMP/plan" >"$TMP/plan.json"

# Any resource of these types is a failure, enabled or not: a pilot light has none of them.
FORBIDDEN='aws_cloudwatch_metric_alarm aws_cloudwatch_composite_alarm aws_cloudwatch_event_rule
aws_scheduler_schedule aws_kms_key aws_vpc aws_nat_gateway aws_lb aws_alb
aws_vpc_endpoint aws_route53_health_check aws_ecr_repository aws_apigatewayv2_api
aws_cloudfront_distribution aws_dynamodb_table aws_sqs_queue aws_lambda_function'

resources="$TMP/resources.json"
jq '[.planned_values.root_module | .. | objects | select(has("type") and has("mode") and .mode == "managed")]' \
  "$TMP/plan.json" >"$resources"

fail=0
for t in $FORBIDDEN; do
  hits="$(jq -r --arg t "$t" '.[] | select(.type == $t) | .address' "$resources")"
  if [ -n "$hits" ]; then
    echo "FAIL  $t:"
    echo "$hits" | sed 's/^/        /'
    fail=1
  fi
done

# An event source mapping is a poller: forbidden when enabled (the default when `enabled` is unset).
hits="$(jq -r '.[] | select(.type == "aws_lambda_event_source_mapping" and (.values.enabled // true) == true) | .address' "$resources")"
if [ -n "$hits" ]; then
  echo "FAIL  enabled aws_lambda_event_source_mapping:"
  echo "$hits" | sed 's/^/        /'
  fail=1
fi

total="$(jq 'length' "$resources")"
if [ "$fail" -ne 0 ]; then
  echo "dr-idle-audit: FAILED: the Sydney plan holds something that costs money while idle" >&2
  exit 1
fi
echo "dr-idle-audit: OK ($total managed resources, none on the idle-cost deny list)"
