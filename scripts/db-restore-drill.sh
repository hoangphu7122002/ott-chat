#!/usr/bin/env bash
# The restore drill (vision Stage 4, T4; docs/ops/backup-restore.md): restore the newest
# dump of each database into a SCRATCH local database and prove the row counts match what
# the backup recorded. A backup that has never been restored is a hope, not a backup (F10).
#
#   ./scripts/db-restore-drill.sh --dir <dir>                 dumps from `make db-backup-local`
#   AWS_PROFILE=… ./scripts/db-restore-drill.sh --s3 <bucket> newest daily dump in S3 (read-only)
#   ./scripts/db-restore-drill.sh --dir <dir> chat analytics  only these targets
#   KEEP=1 …                                                  keep the scratch databases
#
# What it does, per target (supabase | chat | analytics | notification | ai):
#   1. picks the newest daily manifest, downloads its tables, checks each file's sha256
#   2. CREATE DATABASE ott_drill_<target> on the LOCAL stand-in (docker-compose / supabase start)
#   3. applies the owners' migrations from git — the dump carries data, the schema is code (D-129)
#   4. loads every table with COPY (triggers off, so the outbox does not re-fire), resets sequences
#   5. compares count(*) with the manifest's row count, table by table; exits 1 on any mismatch
#
# It only ever writes to 127.0.0.1 / localhost. It never prints a connection string.
set -euo pipefail
export PGOPTIONS='-c client_min_messages=warning'

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"

SRC_KIND="" SRC=""
TARGETS=()
while [ $# -gt 0 ]; do
  case "$1" in
    --dir) SRC_KIND=dir; SRC="${2:?--dir needs a path}"; shift 2 ;;
    --s3)  SRC_KIND=s3;  SRC="${2:?--s3 needs a bucket}"; shift 2 ;;
    -*)    echo "unknown flag: $1" >&2; exit 2 ;;
    *)     TARGETS+=("$1"); shift ;;
  esac
done
[ -n "$SRC_KIND" ] || { echo "usage: db-restore-drill.sh (--dir <dir> | --s3 <bucket>) [supabase|chat|analytics|notification|ai ...]" >&2; exit 2; }
[ "${#TARGETS[@]}" -gt 0 ] || TARGETS=(supabase chat analytics notification ai)
command -v jq >/dev/null || { echo "jq is required" >&2; exit 1; }

# target -> the local server that stands in for it, and the owners whose migrations build its schema.
#   OTT_DRILL_URL_<TARGET> (e.g. OTT_DRILL_URL_CHAT) points a target at a server of your own, so a
#   drill on a branch leaves the shared stand-ins alone; the drill database is ott_drill_<target>.
#   (What the dump READS is OTT_LOCAL_URL_<TARGET>, tools/backup/src/local-targets.ts.)
admin_url() {
  local override="OTT_DRILL_URL_$(printf '%s' "$1" | tr '[:lower:]' '[:upper:]')"
  if [ -n "${!override:-}" ]; then echo "${!override}"; return; fi
  case "$1" in
    supabase)  echo "postgresql://postgres:postgres@127.0.0.1:54322/postgres" ;;
    chat)      echo "postgresql://chat_owner:local@127.0.0.1:54432/chat" ;;
    analytics) echo "postgresql://analytics_owner:local@127.0.0.1:54433/analytics" ;;
    notification) echo "postgresql://notification_owner:local@127.0.0.1:54434/notification" ;;
    ai)        echo "postgresql://ai_owner:local@127.0.0.1:54435/ai" ;;
    *) echo "unknown target: $1" >&2; return 1 ;;
  esac
}
owners_of() {
  case "$1" in
    supabase)  echo "platform identity" ;;
    chat)      echo "chat" ;;
    analytics) echo "analytics" ;;
    notification) echo "notification" ;;
    ai)        echo "ai" ;;
  esac
}
# Neon's projects keep `public.service_migrations` and processed_events beside the service's
# schema; `platform` creates processed_events only on Supabase, so Neon needs just its own owner
# (notification's migration creates it, D-184).

WORK="$(mktemp -d)"
cleanup() { rm -rf "$WORK"; }
trap cleanup EXIT INT TERM

q() { jq -rn --arg s "$1" '"\"" + ($s | gsub("\""; "\"\"")) + "\""'; }   # quote an identifier

overall=0
for target in "${TARGETS[@]}"; do
  admin=$(admin_url "$target")
  host=$(printf '%s' "$admin" | sed -E 's#^[a-z]+://[^@]*@([^:/]+).*#\1#')
  case "$host" in 127.0.0.1|localhost) ;; *) echo "refusing: scratch host is not local" >&2; exit 1 ;; esac
  psql "$admin" -Atc 'select 1' >/dev/null 2>&1 || { echo "local $target database is not reachable — make dev-up" >&2; exit 1; }

  echo "══ $target"
  dl="$WORK/$target"; mkdir -p "$dl"

  # ── 1. newest daily dump ────────────────────────────────────────────────
  if [ "$SRC_KIND" = dir ]; then
    latest=$(find "$SRC/daily/$target" -mindepth 1 -maxdepth 1 -type d 2>/dev/null | sort | tail -1 || true)
    [ -n "$latest" ] || { echo "✗ no daily dump of $target under $SRC" >&2; overall=1; continue; }
    [ -f "$latest/manifest.json" ] || { echo "✗ $latest has no manifest.json — not a complete backup" >&2; overall=1; continue; }
    cp -R "$latest"/. "$dl"/
    stamp=$(basename "$latest")
  else
    mkey=$(aws s3api list-objects-v2 --bucket "$SRC" --prefix "daily/$target/" \
             --query "Contents[?ends_with(Key, 'manifest.json')].Key" --output text | tr '\t' '\n' | sort | tail -1)
    [ -n "$mkey" ] && [ "$mkey" != None ] || { echo "✗ no daily dump of $target in the bucket" >&2; overall=1; continue; }
    aws s3 cp --only-show-errors --recursive "s3://$SRC/$(dirname "$mkey")/" "$dl/"
    stamp=$(basename "$(dirname "$mkey")")
  fi
  manifest="$dl/manifest.json"
  echo "· dump $stamp: $(jq -r '"\(.tables|length) tables, \(.totalRows) rows, \(.totalBytes) bytes gz, dumped in \(.durationMs) ms, server \(.serverVersion)"' "$manifest")"

  # ── 2. scratch database ─────────────────────────────────────────────────
  db="ott_drill_$target"
  url="${admin%/*}/$db"
  psql "$admin" -q -c "drop database if exists $db with (force)" -c "create database $db"
  started=$(date +%s)

  # ── 3. schema from git ──────────────────────────────────────────────────
  for owner in $(owners_of "$target"); do
    OTT_DB_URL="$url" ./scripts/service-migrate.sh "$owner" >/dev/null
  done
  echo "· schema: migrations applied ($(owners_of "$target"))"

  # Tables the migrations do not own (Supabase's auth.users / auth.identities) get a stand-in
  # with every column as text, so their dump is still read end to end and counted.
  while IFS=$'\t' read -r schema table cols; do
    present=$(psql "$url" -Atc "select to_regclass('$(q "$schema").$(q "$table")') is not null")
    if [ "$present" = f ]; then
      psql "$url" -q -v ON_ERROR_STOP=1 -c "create schema if not exists $(q "$schema")" \
        -c "create table $(q "$schema").$(q "$table") ($(jq -rn --arg c "$cols" '$c | split(",") | map("\"" + . + "\" text") | join(", ")'))"
      echo "· $schema.$table: not owned by a migration — stand-in table, all columns text"
    fi
  done < <(jq -r '.tables[] | [.schema, .table, (.columns | join(","))] | @tsv' "$manifest")

  # ── 4. load ─────────────────────────────────────────────────────────────
  fail=0
  while IFS=$'\t' read -r schema table cols file sha; do
    f="$dl/$file"
    [ -f "$f" ] || { echo "✗ $file missing" >&2; fail=1; continue; }
    [ "$(shasum -a 256 "$f" | cut -d' ' -f1)" = "$sha" ] || { echo "✗ $file: sha256 differs from the manifest" >&2; fail=1; continue; }
    qcols=$(jq -rn --arg c "$cols" '$c | split(",") | map("\"" + (gsub("\""; "\"\"")) + "\"") | join(", ")')
    {
      printf 'set session_replication_role = replica;\ntruncate %s.%s;\n' "$(q "$schema")" "$(q "$table")"
      printf '\\copy %s.%s (%s) from stdin\n' "$(q "$schema")" "$(q "$table")" "$qcols"
      gunzip -c "$f"
      printf '\\.\n'
    } | psql "$url" -q -v ON_ERROR_STOP=1 >/dev/null
  done < <(jq -r '.tables[] | [.schema, .table, (.columns | join(",")), (.key | split("/") | last), .sha256] | @tsv' "$manifest")

  while IFS=$'\t' read -r schema name last; do
    psql "$url" -q -Atc "select setval('$(q "$schema").$(q "$name")', $last, true)" >/dev/null
  done < <(jq -r '.sequences[] | select(.lastValue != null) | [.schema, .name, .lastValue] | @tsv' "$manifest")
  secs=$(( $(date +%s) - started ))

  # ── 5. verify ───────────────────────────────────────────────────────────
  printf '%-40s %10s %10s\n' table expected restored
  while IFS=$'\t' read -r schema table rows; do
    got=$(psql "$url" -Atc "select count(*) from $(q "$schema").$(q "$table")")
    if [ "$got" = "$rows" ]; then mark=ok; else mark="MISMATCH"; fail=1; fi
    printf '%-40s %10s %10s  %s\n' "$schema.$table" "$rows" "$got" "$mark"
  done < <(jq -r '.tables[] | [.schema, .table, .rows] | @tsv' "$manifest")

  if [ "$fail" = 0 ]; then
    echo "✓ $target: restored and verified in ${secs}s"
  else
    echo "✗ $target: drill FAILED" >&2
    overall=1
  fi
  [ "${KEEP:-0}" = 1 ] || psql "$admin" -q -c "drop database if exists $db with (force)"
done

exit "$overall"
