#!/usr/bin/env bash
# Secret scan with gitleaks (docs/design/supply-chain.md). Findings are printed
# REDACTED — file, line, commit and rule only, never the value.
#
#   scripts/secrets-scan.sh            every commit on every branch + the working tree (~2 s)
#   scripts/secrets-scan.sh --staged   only what is staged (pre-commit speed)
#
# Install (free, OSS):  brew install gitleaks   ·   other OS: github.com/gitleaks/gitleaks/releases
set -euo pipefail
cd "$(dirname "$0")/.."

command -v gitleaks >/dev/null || {
  echo "secrets-scan: gitleaks not installed — brew install gitleaks" >&2
  exit 1
}

args=(--config .gitleaks.toml --redact --no-banner --exit-code 1)

if [ "${1:-}" = "--staged" ]; then
  gitleaks git . --staged --pre-commit "${args[@]}"
else
  gitleaks git . --log-opts="--all" "${args[@]}"
  # Tracked and untracked-but-not-ignored files: what the next commit could contain.
  # (`gitleaks dir` would also read .env and other ignored local files.)
  tmp=$(mktemp -d)
  trap 'rm -rf "$tmp"' EXIT
  git ls-files --cached --others --exclude-standard -z \
    | tar --null -T - -cf - 2>/dev/null | tar -xf - -C "$tmp"
  gitleaks dir "$tmp" "${args[@]}"
fi
echo "secrets-scan: ✓"
