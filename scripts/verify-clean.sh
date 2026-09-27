#!/usr/bin/env bash
# Runs the gate somewhere nothing else can reach: a detached git worktree at
# `origin/main`, with its own Postgres database.
#
#   make verify-clean
#
# ### Why this exists
#
# `make ci-full` is only trustworthy when this working tree belongs to one
# process. Run it while a second Claude Code session or a Servant task is
# working here and it reports failures that are not defects. Measured, on
# 27 Sep 2026, in one sitting:
#
#   5 unit failures        files were being edited while the tests read them
#   113 integration fails  this run's `supabase db reset` wiped the schema
#                          another run was mid-query against
#   prettier ENOENT        on `__probe.ts` — the other session's
#                          `lint-arch-verify` creates and deletes it, and
#                          prettier globbed the directory in between
#
# None of the three was real, and each cost time to disprove. `make db-branch`
# already solves half of it (a private database); this solves the other half
# (a private tree), and does both.
#
# It verifies **`origin/main`**, deliberately — not the working tree. The
# question this answers is "is what everyone else will pull sound", which is
# not the same question as "does my desk compile".
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"

NAME="${1:-verify-clean}"
WORKTREE="${TMPDIR:-/tmp}/ott-$NAME"
DB="ott_$(echo "$NAME" | tr '-' '_')"

cleanup() {
  git worktree remove --force "$WORKTREE" 2>/dev/null || true
}
trap cleanup EXIT

echo "── a tree nothing else is holding ─────────────────────────────"
git fetch origin --quiet
rm -rf "$WORKTREE"
git worktree add --quiet --detach "$WORKTREE" origin/main
echo "$WORKTREE  →  $(git -C "$WORKTREE" log --oneline -1)"

echo
echo "── its own database ───────────────────────────────────────────"
# `db-branch.sh` is idempotent and prints how to use what it made; the URL is
# derived the same way here rather than parsed out of its output.
./scripts/db-branch.sh "$NAME" >/dev/null
DATABASE_URL="postgresql://postgres:postgres@127.0.0.1:54322/$DB"
echo "$DATABASE_URL"

echo
echo "── dependencies ───────────────────────────────────────────────"
# A real install, not a symlinked `node_modules`: pnpm puts each workspace's
# dependencies under `services/*/node_modules`, so one symlink at the root
# leaves every service unable to resolve `zod` or `drizzle-orm`. Fast, because
# the store is shared.
(cd "$WORKTREE" && pnpm install --frozen-lockfile >/dev/null)

echo
echo "── the gate ───────────────────────────────────────────────────"
(cd "$WORKTREE" && DATABASE_URL="$DATABASE_URL" make ci)

echo
echo "── and the rules actually reject violations ───────────────────"
(cd "$WORKTREE" && make lint-arch-verify)

echo
echo "✅ origin/main is sound, verified where nothing else could interfere"
