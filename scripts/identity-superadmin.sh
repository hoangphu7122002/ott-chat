#!/usr/bin/env bash
# D-161: makes a superadmin. The ONLY way one is made: no endpoint and no UI can.
# Idempotent; an email with no live account prints "no account" and changes nothing.
#
#   ./scripts/identity-superadmin.sh                              default email, local Supabase
#   ./scripts/identity-superadmin.sh an@example.com               another account, local Supabase
#   OTT_DB_URL=postgresql://… ./scripts/identity-superadmin.sh x  any database, deliberately
#
# There is no "cloud" switch on purpose: an operator who means to promote
# someone in a deployed environment names that database's URL by hand.
#
# Break-glass (the superadmin lost access, or must be replaced):
#   1. Lost password: the normal password reset; nothing here.
#   2. Replace one: run this for the new account, then, in psql, as an operator:
#        begin;
#        set local ott.superadmin_override = 'on';
#        update identity.account_roles set revoked_at = now()
#          where user_id = '<old id>' and role = 'superadmin' and revoked_at is null;
#        commit;
#      The database refuses this if it would leave no ACTIVE superadmin
#      (a live grant, a live profile, a sign-in that exists and is not locked).
#   3. Every superadmin is locked or gone: run this for any live account.
# Every such step is an operator's, from psql; record it in the incident notes.
set -euo pipefail
export PGOPTIONS='-c client_min_messages=warning'

email="${1:-phunguyen7122002@hcmut.edu.vn}"
url="${OTT_DB_URL:-postgresql://postgres:postgres@127.0.0.1:54322/postgres}"

# Through stdin, not -c: psql interpolates :'email' (quoted safely) only there.
result=$(psql "$url" -v ON_ERROR_STOP=1 -At -v email="$email" 2>&1 \
  <<<"select identity.bootstrap_superadmin(:'email');") || {
  echo "identity-superadmin: failed: $result" >&2
  exit 1
}
echo "identity-superadmin: $email → $result"
