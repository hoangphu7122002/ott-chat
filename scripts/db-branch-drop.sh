#!/usr/bin/env bash
# Removes a branch database. Cheap to recreate, so dropping is safe — but it does
# take the data with it, which is the point.
set -euo pipefail

NAME="${1:?usage: db-branch-drop.sh <name>}"
db="ott_$(printf '%s' "$NAME" | tr '[:upper:]-' '[:lower:]_' | tr -cd 'a-z0-9_')"
admin="postgresql://postgres:postgres@127.0.0.1:54322/postgres"

[ "$db" != "ott_" ] || { echo "refusing to drop with an empty name" >&2; exit 1; }

psql "$admin" -q -c "drop database if exists \"$db\" with (force)"
echo "· dropped $db"
