#!/usr/bin/env bash
# Create the Sydney bucket that holds the state of terraform/live/dev-dr (D-162).
# Run once, by hand, by an admin: a root cannot be backed by the bucket it creates, and the
# state must not live in Singapore (a Singapore outage would take it too).
# Idempotent: every call is a "put". Nothing here is destructive.
#
#   AWS_PROFILE=workflow-agent-810 scripts/dr-bootstrap-state.sh
set -euo pipefail

ACCOUNT="${ACCOUNT:-810412312423}"
REGION="${DR_REGION:-ap-southeast-2}"
B="ott-tfstate-dr-${ACCOUNT}"
export AWS_REGION="$REGION"

if ! aws s3api head-bucket --bucket "$B" 2>/dev/null; then
  aws s3api create-bucket --bucket "$B" --region "$REGION" \
    --create-bucket-configuration "LocationConstraint=$REGION" >/dev/null
fi

aws s3api put-public-access-block --bucket "$B" --public-access-block-configuration \
  BlockPublicAcls=true,IgnorePublicAcls=true,BlockPublicPolicy=true,RestrictPublicBuckets=true
aws s3api put-bucket-ownership-controls --bucket "$B" \
  --ownership-controls '{"Rules":[{"ObjectOwnership":"BucketOwnerEnforced"}]}'
aws s3api put-bucket-versioning --bucket "$B" --versioning-configuration Status=Enabled
aws s3api put-bucket-encryption --bucket "$B" --server-side-encryption-configuration \
  '{"Rules":[{"ApplyServerSideEncryptionByDefault":{"SSEAlgorithm":"AES256"}}]}'
aws s3api put-bucket-policy --bucket "$B" --policy "{\"Version\":\"2012-10-17\",\"Statement\":[{\"Sid\":\"DenyInsecureTransport\",\"Effect\":\"Deny\",\"Principal\":\"*\",\"Action\":\"s3:*\",\"Resource\":[\"arn:aws:s3:::$B\",\"arn:aws:s3:::$B/*\"],\"Condition\":{\"Bool\":{\"aws:SecureTransport\":\"false\"}}}]}"
aws s3api put-bucket-tagging --bucket "$B" \
  --tagging '{"TagSet":[{"Key":"Project","Value":"ott-chat"},{"Key":"ManagedBy","Value":"scripts/dr-bootstrap-state.sh"}]}'

echo "state bucket ready: s3://$B ($REGION)"
