#!/usr/bin/env bash
# Proves release #6's media path against a DEPLOYED stack (FR-5.2 … FR-5.9, NFR-8).
#
#   AWS_PROFILE=... ./scripts/smoke-media.sh
#
# Every one of release #6's seven defects was found by calling the deployed
# stack by hand while `make ci-full` stayed green. This script is the part of
# that which can run unattended; §"what this cannot prove" at the bottom is the
# part that still needs a human, and it is not a formality.
set -uo pipefail
cd "$(dirname "$0")/.."

BASE="${BASE:-https://d1b74qyjybwwtc.cloudfront.net}"
API="$BASE/api/v1"
PASS=0; FAIL=0
ok()   { printf '  \033[32m✓\033[0m %s\n' "$1"; PASS=$((PASS+1)); }
bad()  { printf '  \033[31m✗\033[0m %s\n' "$1"; FAIL=$((FAIL+1)); }
check(){ [ "$2" = "$3" ] && ok "$1" || bad "$1 — expected $3, got $2"; }

[ -f .env ] || { echo ".env not found — run 'make env-local'" >&2; exit 1; }
set -a; . ./.env; set +a

token() {
  curl -s -X POST "$DEV_SUPABASE_URL/auth/v1/token?grant_type=password" \
    -H "apikey: $DEV_SUPABASE_ANON_KEY" -H 'content-type: application/json' \
    -d "{\"email\":\"$1\",\"password\":\"correct-horse-8\"}" \
    | python3 -c 'import json,sys; print(json.load(sys.stdin).get("access_token",""))'
}
# `uuidgen` is upper-case on macOS and the server echoes what it is given;
# comparing a generated id against a response is a false negative waiting to
# happen, so it is lower-cased once here.
uuid() { uuidgen | tr 'A-Z' 'a-z'; }
enc()  { python3 -c 'import urllib.parse,sys; print(urllib.parse.quote(sys.argv[1], safe=""))' "$1"; }
jget() { python3 -c 'import json,sys; d=json.load(sys.stdin); [d:=d.get(k) if isinstance(d,dict) else None for k in sys.argv[1].split(".")]; print("" if d is None else d)' "$1"; }

echo "── signing in ─────────────────────────────────────────────────"
AN=$(token an@example.com); BINH=$(token binh@example.com)
[ -n "$AN" ] && [ -n "$BINH" ] || { echo "could not sign in" >&2; exit 1; }
CONV=$(curl -s -H "Authorization: Bearer $AN" "$API/conversations" \
  | python3 -c 'import json,sys; d=json.load(sys.stdin); print(d[0]["id"] if d else "")')
echo "  an + binh signed in · conversation $CONV"

echo "── a real object, uploaded the way a browser would ────────────"
python3 -c "import base64;open('/tmp/smoke-media.png','wb').write(base64.b64decode('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=='))"
SIZE=$(wc -c < /tmp/smoke-media.png | tr -d ' ')
PRESIGN=$(curl -s -X POST -H "Authorization: Bearer $AN" -H 'content-type: application/json' \
  -d "{\"contentType\":\"image/png\",\"sizeBytes\":$SIZE}" "$API/conversations/$CONV/media/upload-url")
KEY=$(echo "$PRESIGN" | jget key)
case "$KEY" in uploads/*) ok "the key is under uploads/<callerId>/ (D-53)";; *) bad "unexpected key: $KEY";; esac
# The presign's policy is the only enforcement S3 itself applies. A missing
# content-length-range turns a 10 MB grant into an unbounded one.
echo "$PRESIGN" | python3 -c '
import base64,json,sys
p = json.loads(base64.b64decode(json.load(sys.stdin)["fields"]["Policy"]))
conds = p["conditions"]
has_range = any(isinstance(c, list) and c[0] == "content-length-range" for c in conds)
has_type  = any(isinstance(c, dict) and "Content-Type" in c for c in conds)
print("RANGE" if has_range else "NO-RANGE", "TYPE" if has_type else "NO-TYPE", p["expiration"])' > /tmp/smoke-policy
read -r R T EXP < /tmp/smoke-policy
check "the presign pins a content-length-range" "$R" "RANGE"
check "the presign pins a Content-Type"        "$T" "TYPE"
echo "  presign expires $EXP (NFR-8: 5 minutes)"

UP=$(echo "$PRESIGN" | python3 -c '
import json,sys,subprocess
d=json.load(sys.stdin); a=["curl","-s","-o","/dev/null","-w","%{http_code}","-X","POST",d["url"]]
for k,v in d["fields"].items(): a += ["-F", f"{k}={v}"]
a += ["-F","file=@/tmp/smoke-media.png"]
print(subprocess.run(a,capture_output=True,text=True).stdout)')
check "the browser uploads straight to S3 (never through Lambda)" "$UP" "204"

echo "── the server trusts S3, not the request (FR-5.9, D-53) ───────"
# Claiming a size the object does not have is the attack this check exists for:
# the presign's range is checked against the bytes, but the stored row is built
# from whatever HeadObject reports, never from the claim.
STORED=$(curl -s -X POST -H "Authorization: Bearer $AN" -H 'content-type: application/json' \
  -d "{\"kind\":\"image\",\"body\":\"\",\"clientMsgId\":\"$(uuid)\",\"media\":{\"key\":\"$KEY\",\"contentType\":\"image/png\",\"sizeBytes\":9000000,\"filename\":\"smoke.png\"}}" \
  "$API/conversations/$CONV/messages" | jget media.sizeBytes)
check "a lied-about size is replaced by the real one" "$STORED" "$SIZE"

FOREIGN=$(curl -s -o /dev/null -w '%{http_code}' -X POST -H "Authorization: Bearer $AN" -H 'content-type: application/json' \
  -d "{\"kind\":\"image\",\"body\":\"\",\"clientMsgId\":\"$(uuid)\",\"media\":{\"key\":\"uploads/99999999-9999-4999-8999-999999999999/x\",\"contentType\":\"image/png\",\"sizeBytes\":1}}" \
  "$API/conversations/$CONV/messages")
check "another user's key is refused when sending" "$FOREIGN" "403"

STRAY=$(curl -s -o /dev/null -w '%{http_code}' -X POST -H "Authorization: Bearer $AN" -H 'content-type: application/json' \
  -d "{\"kind\":\"text\",\"body\":\"hi\",\"clientMsgId\":\"$(uuid)\",\"media\":{\"key\":\"$KEY\",\"contentType\":\"image/png\",\"sizeBytes\":1}}" \
  "$API/conversations/$CONV/messages")
check "a text message carrying an attachment is refused" "$STRAY" "400"

echo "── it survives the round trip to the wire ─────────────────────"
# Release #6 shipped with this broken three separate ways — out through the
# DTO, in through the request schema, and again in realtime's own copy.
WIRE=$(curl -s -H "Authorization: Bearer $AN" "$API/conversations/$CONV/messages?limit=1" \
  | python3 -c 'import json,sys; m=json.load(sys.stdin)["items"][0]; print((m.get("media") or {}).get("key",""))')
check "history carries the media block back" "$WIRE" "$KEY"

echo "── viewing is signed, and scoped (D-50, R6 T6) ────────────────"
VIEW=$(curl -s -H "Authorization: Bearer $AN" "$API/conversations/$CONV/media/view-url?key=$(enc "$KEY")")
URL=$(echo "$VIEW" | jget url)
case "$URL" in *Key-Pair-Id=*Signature=*) ok "a CloudFront-signed URL comes back";; *) bad "not a signed URL: ${VIEW:0:120}";; esac
check "the signed URL serves the object" "$(curl -s -o /tmp/smoke-got.png -w '%{http_code}' "$URL")" "200"
cmp -s /tmp/smoke-media.png /tmp/smoke-got.png && ok "byte-for-byte identical to what was uploaded" || bad "the bytes differ"
check "the same URL without its signature is refused" "$(curl -s -o /dev/null -w '%{http_code}' "${URL%%\?*}")" "403"
check "the bucket is not readable directly"           "$(curl -s -o /dev/null -w '%{http_code}' "https://ott-media-dev-810412312423.s3.ap-southeast-1.amazonaws.com/$KEY")" "403"

# A wrong key and an unknown key must be answered identically, or the route
# tells an attacker which keys exist.
A=$(curl -s -H "Authorization: Bearer $BINH" "$API/conversations/$CONV/media/view-url?key=$(enc "$KEY")")
B=$(curl -s -H "Authorization: Bearer $BINH" "$API/conversations/$CONV/media/view-url?key=$(enc 'uploads/nobody/never')")
case "$A" in *url*) ok "a member of the conversation may view it";; *) bad "a member was refused: ${A:0:100}";; esac
check "an unknown key is refused" "$(echo "$B" | jget error.code)" "FORBIDDEN"

echo
echo "── what this cannot prove — a human, in a browser ─────────────"
cat <<'HUMAN'
  These are not optional, and no green above substitutes for them:

  1. A REAL 20-MINUTE VIDEO, SEEKED TO MINUTE 18, KEEPS PLAYING.
     NFR-8's acceptance criterion and the entire reason D-50 signs through
     CloudFront instead of returning an S3 presigned GET. The failure being
     tested for is a signature dying mid-session so the browser's next range
     request carries a dead one. A short clip finishes before that can happen
     and proves nothing at all.
  2. The video poster frame is drawn client-side with <canvas> before upload
     (FR-5.8, D-52) — there is no server-side media processing to fall back on.
  3. A document downloads under its ORIGINAL filename (FR-5.4).
  4. Two browsers: the recipient sees the image WITHOUT reloading.
HUMAN
echo
printf '  %d passed, %d failed\n' "$PASS" "$FAIL"
[ "$FAIL" -eq 0 ] || exit 1
