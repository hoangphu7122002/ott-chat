#!/usr/bin/env bash
# Chapter 6: how much of the code changed when the second AI provider (Google) was added?  bash report/scripts/ch06_ocp_evidence.sh
# Reads git history only. Output: report/data/ch06-ocp-google.txt. The commit is found as the one that first added
# services/ai/internal/adapters/outbound/google/text-adapter.ts.
set -euo pipefail
cd "$(dirname "$0")/../.."
c=$(git log --format=%h --diff-filter=A -- services/ai/internal/adapters/outbound/google/text-adapter.ts | tail -1)
out=report/data/ch06-ocp-google.txt
{
  echo "commit $c: $(git show -s --format='%ad %s' --date=short "$c")"
  echo "files changed under services/ai by layer (A added, M modified):"
  git show --name-status --format= "$c" -- services/ai | awk '{
    layer="other"
    if ($2 ~ /internal\/adapters\/outbound\/google/) layer="adapter (google), new"
    else if ($2 ~ /internal\/adapters/) layer="adapters (other)"
    else if ($2 ~ /internal\/application/) layer="application (use cases)"
    else if ($2 ~ /internal\/domain/) layer="domain"
    else if ($2 ~ /internal\/entrypoints/) layer="entrypoints"
    else if ($2 ~ /contract/) layer="contract"
    else if ($2 ~ /tests/) layer="tests"
    n[layer" ["$1"]"]++ } END { for (k in n) printf "  %-40s %d\n", k, n[k] }' | sort
  echo "lines changed in services/ai/internal/application (insertions, deletions):"
  git show --numstat --format= "$c" -- services/ai/internal/application | awk '{i+=$1; d+=$2} END {printf "  +%d -%d\n", i, d}'
} | tee "$out"

# Adding a consumer of the event bus: did the producer (chat) change? For each consumer-creation commit, which service folders were touched?
{
  echo
  echo "commits that created a consumer service, and the service folders they touched (services/<name> or other top-level folder):"
  for pair in "notification services/notification/internal/entrypoints/sqs/lambda.ts" "moderation services/moderation/internal/entrypoints/sqs/lambda.ts" \
              "analytics services/analytics/internal/entrypoints/sqs/lambda.ts" "realtime services/realtime/internal/entrypoints/sqs/lambda.ts"; do
    svc=${pair%% *}; file=${pair#* }
    c=$(git log --format=%h --diff-filter=A -- "$file" | tail -1)
    echo "$svc: commit $c $(git show -s --format='%ad' --date=short "$c")"
    git show --name-only --format= "$c" | awk -F/ '{ if ($1=="services") print "  services/"$2; else print "  "$1 }' | sort | uniq -c
  done
} | tee -a "$out"
