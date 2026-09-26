#!/bin/bash
# Creates locally what Terraform creates in the cloud. Two sources of truth, which
# can drift — the post-deploy smoke test (D-80) is what catches it.
set -euo pipefail
R="--region ap-southeast-1 --endpoint-url http://localhost:4566"

# shellcheck disable=SC2086
awslocal sns create-topic $R --name ott-domain-events

for q in notification analytics moderation realtime; do
  # shellcheck disable=SC2086
  awslocal sqs create-queue $R --queue-name "ott-$q-dlq"
  # shellcheck disable=SC2086
  awslocal sqs create-queue $R --queue-name "ott-$q"
done

# shellcheck disable=SC2086
awslocal dynamodb create-table $R \
  --table-name ott-connections \
  --attribute-definitions AttributeName=connectionId,AttributeType=S AttributeName=userId,AttributeType=S \
  --key-schema AttributeName=connectionId,KeyType=HASH \
  --global-secondary-indexes \
    'IndexName=userId-index,KeySchema=[{AttributeName=userId,KeyType=HASH}],Projection={ProjectionType=ALL}' \
  --billing-mode PAY_PER_REQUEST

# shellcheck disable=SC2086
awslocal s3api create-bucket $R --bucket ott-media --create-bucket-configuration LocationConstraint=ap-southeast-1

echo "localstack: ott-* resources ready"
