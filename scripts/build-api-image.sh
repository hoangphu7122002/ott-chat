#!/usr/bin/env bash
# Builds the api-server image (linux/arm64) and pushes it to the ECR repository that
# terraform/modules/ecs-api creates. Stage 6 experiment, D-164.
#
#   AWS_PROFILE=... ./scripts/build-api-image.sh
#
# Pushes two tags: `latest` (what the task definition names) and the short git sha. The
# lifecycle rule keeps the newest 10 images. Nothing here starts a task: with
# ecs_desired_count = 0 an image costs ECR storage only (cents).
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"

: "${AWS_PROFILE:?set AWS_PROFILE - see docs/ops/aws-account.md}"
export AWS_REGION="${AWS_REGION:-ap-southeast-1}"

REPO_URL="$(terraform -chdir=terraform/live/dev output -raw ecs_api_ecr_repository_url)"
REGISTRY="${REPO_URL%%/*}"
SHA="$(git rev-parse --short HEAD)"

aws ecr get-login-password --region "$AWS_REGION" |
  docker login --username AWS --password-stdin "$REGISTRY" >/dev/null

docker buildx build --platform linux/arm64 \
  -f tools/api-server/Dockerfile \
  -t "$REPO_URL:latest" -t "$REPO_URL:$SHA" \
  --provenance=false --push .

echo "-> pushed $REPO_URL:latest and :$SHA"
