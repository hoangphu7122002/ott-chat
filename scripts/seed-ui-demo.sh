#!/usr/bin/env bash
# seed-ui-demo.sh — the conversation the UI redesign is judged on.
#
# ## Why this exists
#
# The base seeds (`services/identity/db/seed.sql`, `services/chat/db/seed.sql`)
# prove the app *works*: four text messages, inserted in
# one instant, from one run. It cannot show whether the app *looks* like a
# messenger, and the redesign is judged on a screenshot. With that data none of
# these render at all — not broken, never reached:
#
#   · message grouping      needs consecutive messages from one sender
#   · date separators       needs messages on more than one calendar day
#   · the reaction pill     needs a message someone actually reacted to, and
#                           neighbours that nobody did
#   · attachments           needs media, of which there was none locally
#   · the list preview line needs a last message worth previewing
#   · long text / bare URL  needs a paragraph and a URL
#   · name truncation       needs a genuinely long Vietnamese display name
#
# So this writes one. It is a *demo* seed, not a fixture: nothing here is
# asserted on by a test, and it may be re-run whenever the dates go stale.
#
# ## Two databases (D-129)
#
# Chat has its own Postgres. So this is two transactions, one per database:
# identity rows (`auth.users`, `identity.*`) go to DATABASE_URL — the local
# Supabase — and chat rows (`chat.*`, including chat's own copy of the people,
# `chat.users`) go to CHAT_DATABASE_URL. In the running system chat learns the
# people from events; the seed writes `chat.users` directly so names render now.
# The two are not atomic together; both are idempotent, so a failure between
# them is cured by re-running.
#
# ## Safety
#
# **This refuses to run against anything whose host is not 127.0.0.1**
# (either URL). That is
# the first thing it does, before it opens a connection, and it is not a
# formality: this repo has a cloud dev database, its URL travels in the same
# environment variable, and a seed that *can* reach it is a seed that
# eventually will. See `guard_database_url` for what "host" means precisely
# here — a URL has three places to hide one.
#
# It also refuses the local `postgres` database by default (identity URL only;
# the chat database has its own name). On this machine
# that database is shared with whatever else is running against the local
# Supabase stack, and a seed is not the thing that should decide to write
# there. `SEED_ALLOW_DEFAULT_DB=1` overrides it deliberately.
#
# ## Idempotence
#
# Re-running replaces the demo's own rows and nothing else. Every id it writes
# is fixed and carries the `019d…` / `…-00000000000d` marker, so the reset step
# can name exactly what it owns. Rows this script did not create are never
# touched — except `--tidy`, which is opt-in and only ever *soft*-deletes.
#
# `seq` is assigned by Postgres at INSERT (D-48) and is never written here.
# Messages are therefore inserted in strict chronological order, across all
# three conversations at once, so `seq` ascends with time the way the server
# would have produced it.
#
#   ./scripts/seed-ui-demo.sh                # seed, with the three attachments
#   ./scripts/seed-ui-demo.sh --tidy         # seed, and hide e2e leftovers
#   ./scripts/seed-ui-demo.sh --no-media     # text only (no LocalStack needed)
#
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"

# The UI-redesign worktree's own database. NOT `postgres`: that one is shared.
DEFAULT_URL="postgresql://postgres:postgres@127.0.0.1:54322/ott_ui_redesign"
# Chat's own database (D-129), direct connection.
DEFAULT_CHAT_URL="postgresql://chat_owner:local@127.0.0.1:54432/chat"

LOCALSTACK_ENDPOINT="${LOCALSTACK_ENDPOINT:-http://127.0.0.1:4566}"
MEDIA_BUCKET_NAME="${MEDIA_BUCKET:-ott-media}"

# Media is ON since T16. It was off until then, and that was not a preference:
# the dev server gated both media routes on four `MEDIA_*` env vars it does not
# have locally, so `GET …/media/view-url` answered 404 and a seeded attachment
# rendered as a *failed* attachment — worse in a screenshot than no attachment
# at all. `tools/dev-server/main.ts`'s `loadMediaDeps` now falls back to
# LocalStack instead, so the bytes are really there and really served.
#
# Nothing here assumes that: if the bucket is unreachable the upload block below
# skips, `HAVE_*` stay 0, and the media rows are left out of the SQL entirely —
# so `--no-media`, or a laptop with no `make dev-up`, still produces a coherent
# seed rather than four broken attachments.
WANT_MEDIA=1
WANT_TIDY=0
for arg in "$@"; do
  case "$arg" in
    --with-media) WANT_MEDIA=1 ;;
    --no-media) WANT_MEDIA=0 ;;
    --tidy) WANT_TIDY=1 ;;
    -h | --help)
      sed -n '2,50p' "$0"
      exit 0
      ;;
    *)
      echo "unknown argument: $arg" >&2
      exit 2
      ;;
  esac
done

die() {
  echo "seed-ui-demo: $*" >&2
  exit 1
}

# ─── the guard ──────────────────────────────────────────────────────────────
# A connection URL can name a host in three places, and a check that reads only
# the obvious one is not a guard:
#
#   1. the authority            postgresql://user:pw@HOST:5432/db
#   2. the userinfo, as a decoy postgresql://x@evil.example.com@127.0.0.1/db
#      — the host is what follows the LAST '@', so parsing to the first one
#      reads "x" and lets "evil.example.com" through as the host libpq uses.
#   3. a query parameter        postgresql://127.0.0.1/db?host=evil.example.com
#      — libpq honours `host=` and `hostaddr=` in the query string, and they
#      win over the authority. Anything carrying either is refused outright
#      rather than parsed, because "which one wins" is a libpq version
#      question and this is not the place to be clever about it.
#
# And the environment can name one too: PGHOST, PGHOSTADDR and a PGSERVICE
# entry all redirect a connection that the URL made look local. They are
# cleared below, for the same reason.
#
# The check is equality against the literal 127.0.0.1 — not a prefix, not a
# regex, not `localhost` (which resolves through the machine's own resolver
# and is therefore not a fact this script can check).
guard_database_url() {
  local label="$1" url="$2" guard_default="$3" rest authority hostport host query path dbname

  [ -n "$url" ] || die "$label is empty"

  case "$url" in
    postgres://* | postgresql://*) ;;
    *) die "refusing: $label is not a postgres:// or postgresql:// URL" ;;
  esac

  rest="${url#*://}"

  # The query string first — if it carries a host override, nothing else matters.
  case "$rest" in
    *\?*) query="${rest#*\?}" ;;
    *) query="" ;;
  esac
  case "$query" in
    *host=* | *hostaddr=*)
      die "refusing: $label carries a host= / hostaddr= query parameter, which overrides the host in the URL"
      ;;
  esac

  authority="${rest%%/*}"  # stop at the path …
  authority="${authority%%\?*}"  # … or at the query, when there is no path
  hostport="${authority##*@}"  # everything after the LAST '@' — see (2) above

  case "$hostport" in
    \[*\]*)  # [::1]:5432
      host="${hostport%%\]*}"
      host="${host#\[}"
      ;;
    *) host="${hostport%%:*}" ;;
  esac

  if [ "$host" != "127.0.0.1" ]; then
    die "refusing: $label host is '${host:-<empty>}', not 127.0.0.1.
     This script only ever writes to the local Postgres. If you meant the local
     stack, say 127.0.0.1 literally — 'localhost' and a hostname are not facts
     this script can check."
  fi

  path="${rest#"$authority"}"
  path="${path%%\?*}"
  dbname="${path#/}"
  [ -n "$dbname" ] || die "refusing: $label names no database"

  if [ "$guard_default" = 1 ] && [ "$dbname" = "postgres" ] && [ "${SEED_ALLOW_DEFAULT_DB:-0}" != "1" ]; then
    die "refusing: '$dbname' is the local stack's shared database, not this
     worktree's. Point $label at ott_ui_redesign, or set
     SEED_ALLOW_DEFAULT_DB=1 if you really mean the shared one."
  fi

  GUARDED_DB_NAME="$dbname"
}

# libpq reads these too, and any of them can move a connection the URL made
# look local. Cleared before the URL is used, not after.
unset PGHOST PGHOSTADDR PGPORT PGDATABASE PGSERVICE PGSERVICEFILE PGUSER PGPASSWORD || true

DB_URL="${DATABASE_URL:-$DEFAULT_URL}"
guard_database_url DATABASE_URL "$DB_URL" 1
DB_NAME="$GUARDED_DB_NAME"
CHAT_URL="${CHAT_DATABASE_URL:-$DEFAULT_CHAT_URL}"
guard_database_url CHAT_DATABASE_URL "$CHAT_URL" 0
CHAT_DB_NAME="$GUARDED_DB_NAME"

command -v psql >/dev/null 2>&1 || die "psql is not on PATH"
psql "$DB_URL" -tAc 'select 1' >/dev/null 2>&1 ||
  die "cannot reach identity database $DB_NAME (DATABASE_URL) — 'make dev-up' first, and check the database exists"
psql "$CHAT_URL" -tAc 'select 1' >/dev/null 2>&1 ||
  die "cannot reach chat database $CHAT_DB_NAME (CHAT_DATABASE_URL) — 'make dev-up' first, and check the database exists"

echo "· identity   $DB_NAME on 127.0.0.1"
echo "· chat       $CHAT_DB_NAME on 127.0.0.1"

# ─── which timezone the separators are read in ──────────────────────────────
# "Today" and "Yesterday" are drawn by the browser in the machine's local
# timezone, so the seed has to place messages in that same timezone or a
# separator lands a day off. Read from the machine; Asia/Ho_Chi_Minh is the
# fallback because that is what this project is for.
SEED_TZ="${SEED_TZ:-$(readlink /etc/localtime 2>/dev/null | sed 's#.*/zoneinfo/##')}"
SEED_TZ="${SEED_TZ:-Asia/Ho_Chi_Minh}"
psql "$CHAT_URL" -tAc "select now() at time zone '$SEED_TZ'" >/dev/null 2>&1 ||
  SEED_TZ="Asia/Ho_Chi_Minh"
echo "· timezone   $SEED_TZ"

# ─── media, if the local stack can serve it ─────────────────────────────────
# Three attachments, uploaded into LocalStack under the sender's own
# `uploads/<userId>/` prefix — the same prefix `mediaKeyPrefix` builds and
# `MediaUrlSigner.verify` enforces, so a seeded attachment is indistinguishable
# from an uploaded one as far as the read path is concerned.
#
# Skipped, with the media messages left out of the SQL entirely, whenever the
# bucket is not reachable: a message row whose bytes do not exist renders as a
# broken attachment, which is worse than no attachment at all.
AN=00000000-0000-4000-8000-00000000000a
LINH=00000000-0000-4000-8000-00000000000d

KEY_IMAGE="uploads/$AN/ui-demo-so-do-kien-truc.png"
KEY_VIDEO="uploads/$AN/ui-demo-demo-realtime.mp4"
KEY_POSTER="uploads/$AN/ui-demo-demo-realtime-poster.png"
KEY_DOC_AN="uploads/$AN/ui-demo-de-cuong-do-an.pdf"
KEY_DOC_LINH="uploads/$LINH/ui-demo-bao-cao-tuan-11.pdf"

HAVE_IMAGE=0
HAVE_VIDEO=0
HAVE_DOC=0

aws_s3() {
  AWS_ACCESS_KEY_ID=test AWS_SECRET_ACCESS_KEY=test AWS_SESSION_TOKEN= \
    aws --endpoint-url "$LOCALSTACK_ENDPOINT" --region "${AWS_REGION:-ap-southeast-1}" "$@"
}

make_png() {  # make_png <path> <width> <height> <r0,g0,b0> <r1,g1,b1>
  python3 - "$@" <<'PY'
import struct, sys, zlib
path, w, h = sys.argv[1], int(sys.argv[2]), int(sys.argv[3])
c0 = [int(v) for v in sys.argv[4].split(',')]
c1 = [int(v) for v in sys.argv[5].split(',')]
rows = bytearray()
for y in range(h):
    rows.append(0)  # filter: none
    t = y / max(h - 1, 1)
    base = [round(c0[i] + (c1[i] - c0[i]) * t) for i in range(3)]
    for x in range(w):
        s = x / max(w - 1, 1)
        # a soft diagonal so the thumbnail is obviously a picture, not a swatch
        rows += bytes(max(0, min(255, round(base[i] * (0.75 + 0.25 * s)))) for i in range(3))
def chunk(tag, data):
    return struct.pack('>I', len(data)) + tag + data + struct.pack('>I', zlib.crc32(tag + data) & 0xffffffff)
png = (b'\x89PNG\r\n\x1a\n'
       + chunk(b'IHDR', struct.pack('>IIBBBBB', w, h, 8, 2, 0, 0, 0))
       + chunk(b'IDAT', zlib.compress(bytes(rows), 9))
       + chunk(b'IEND', b''))
open(path, 'wb').write(png)
PY
}

make_pdf() {  # make_pdf <path> <title line>
  python3 - "$@" <<'PY'
import sys
path, title = sys.argv[1], sys.argv[2]
# A one-page PDF written by hand: no dependency, and every browser's built-in
# viewer opens it. WinAnsi, so the Vietnamese title is transliterated by the
# caller rather than mangled here.
stream = ("BT /F1 18 Tf 72 720 Td (%s) Tj ET\n"
          "BT /F1 11 Tf 72 690 Td (ott-chat - local UI demo seed) Tj ET" % title).encode('latin-1', 'replace')
objs = [
    b"<< /Type /Catalog /Pages 2 0 R >>",
    b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] "
    b"/Resources << /Font << /F1 5 0 R >> >> /Contents 4 0 R >>",
    b"<< /Length %d >>\nstream\n" % len(stream) + stream + b"\nendstream",
    b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>",
]
out = bytearray(b"%PDF-1.4\n")
offsets = []
for i, body in enumerate(objs, start=1):
    offsets.append(len(out))
    out += b"%d 0 obj\n" % i + body + b"\nendobj\n"
start = len(out)
out += b"xref\n0 %d\n0000000000 65535 f \n" % (len(objs) + 1)
for off in offsets:
    out += b"%010d 00000 n \n" % off
out += b"trailer\n<< /Size %d /Root 1 0 R >>\nstartxref\n%d\n%%%%EOF\n" % (len(objs) + 1, start)
open(path, 'wb').write(bytes(out))
PY
}

if [ "$WANT_MEDIA" = 1 ]; then
  if ! command -v aws >/dev/null 2>&1; then
    echo "· media      skipped (no aws CLI on PATH)"
  elif ! aws_s3 s3api head-bucket --bucket "$MEDIA_BUCKET_NAME" >/dev/null 2>&1; then
    echo "· media      skipped (bucket $MEDIA_BUCKET_NAME not reachable at $LOCALSTACK_ENDPOINT — 'make dev-up')"
  else
    tmp="$(mktemp -d)"
    trap 'rm -rf "$tmp"' EXIT

    make_png "$tmp/image.png" 1200 800 '37,99,235' '14,165,233'
    aws_s3 s3 cp "$tmp/image.png" "s3://$MEDIA_BUCKET_NAME/$KEY_IMAGE" \
      --content-type image/png >/dev/null && HAVE_IMAGE=1

    make_pdf "$tmp/an.pdf" 'De cuong do an - Kien truc Phan mem'
    make_pdf "$tmp/linh.pdf" 'Bao cao tuan 11 - Nguyen Thi Hoang Phuong Thao Linh'
    aws_s3 s3 cp "$tmp/an.pdf" "s3://$MEDIA_BUCKET_NAME/$KEY_DOC_AN" \
      --content-type application/pdf >/dev/null &&
      aws_s3 s3 cp "$tmp/linh.pdf" "s3://$MEDIA_BUCKET_NAME/$KEY_DOC_LINH" \
        --content-type application/pdf >/dev/null && HAVE_DOC=1

    # H.264/mp4 is the only video this system stores (MEDIA_LIMITS, D-51) and
    # nothing in the standard library can synthesise one, so video is the one
    # attachment that needs a tool this script cannot assume. Without ffmpeg the
    # video message is simply left out — the image and the document still prove
    # the two other renderers.
    if command -v ffmpeg >/dev/null 2>&1; then
      ffmpeg -loglevel error -y -f lavfi -i 'testsrc=size=640x360:rate=25:duration=6' \
        -c:v libx264 -pix_fmt yuv420p -movflags +faststart "$tmp/video.mp4" >/dev/null 2>&1 || true
      if [ -s "$tmp/video.mp4" ]; then
        # The poster is generated client-side from the first frame before upload
        # (FR-5.8, D-52) and stored as its own key. Same here, so the seeded
        # video exercises the same two-key shape a real send produces.
        ffmpeg -loglevel error -y -i "$tmp/video.mp4" -frames:v 1 "$tmp/poster.png" >/dev/null 2>&1 || true
        aws_s3 s3 cp "$tmp/video.mp4" "s3://$MEDIA_BUCKET_NAME/$KEY_VIDEO" \
          --content-type video/mp4 >/dev/null &&
          aws_s3 s3 cp "$tmp/poster.png" "s3://$MEDIA_BUCKET_NAME/$KEY_POSTER" \
            --content-type image/png >/dev/null && HAVE_VIDEO=1
      fi
    fi

    # The browser POSTs a real upload straight at this bucket from
    # http://localhost:5174, which is a different origin. Without this the
    # upload fails in the browser and succeeds from curl, which is the most
    # expensive kind of local-only difference. Also in
    # `scripts/localstack-init/01-resources.sh`, so a fresh `make dev-up` has it.
    aws_s3 s3api put-bucket-cors --bucket "$MEDIA_BUCKET_NAME" --cors-configuration '{
      "CORSRules": [{
        "AllowedOrigins": ["*"],
        "AllowedMethods": ["GET", "HEAD", "PUT", "POST"],
        "AllowedHeaders": ["*"],
        "ExposeHeaders": ["ETag", "Location"],
        "MaxAgeSeconds": 3000
      }]
    }' >/dev/null 2>&1 || true

    echo "· media      image=$HAVE_IMAGE video=$HAVE_VIDEO document=$HAVE_DOC (bucket $MEDIA_BUCKET_NAME)"
  fi
else
  echo "· media      off (--no-media) — no image, video or document rows"
fi

sizeof() { aws_s3 s3api head-object --bucket "$MEDIA_BUCKET_NAME" --key "$1" --query ContentLength --output text 2>/dev/null || echo 0; }

SIZE_IMAGE=0
SIZE_VIDEO=0
SIZE_DOC_AN=0
SIZE_DOC_LINH=0
[ "$HAVE_IMAGE" = 1 ] && SIZE_IMAGE="$(sizeof "$KEY_IMAGE")"
[ "$HAVE_VIDEO" = 1 ] && SIZE_VIDEO="$(sizeof "$KEY_VIDEO")"
[ "$HAVE_DOC" = 1 ] && SIZE_DOC_AN="$(sizeof "$KEY_DOC_AN")"
[ "$HAVE_DOC" = 1 ] && SIZE_DOC_LINH="$(sizeof "$KEY_DOC_LINH")"

# ─── the seed, identity part ────────────────────────────────────────────────
# One transaction in the identity database (`--single-transaction`). The SQL is
# a quoted heredoc — no shell interpolation into SQL at all.
#
# `scripts/` is `.sh` only (AGENTS layout), which is why this is inline rather
# than a `.sql` beside it.
psql "$DB_URL" --quiet --no-psqlrc -v ON_ERROR_STOP=1 --single-transaction -f - <<'SQL'
-- ─── who is in the demo ─────────────────────────────────────────────────────
-- An, Bình and Chi come from `services/identity/db/seed.sql`. Linh is added here, through
-- `auth.users` and therefore through the `on_auth_user_created` trigger — the
-- same path a real signup takes — so the profile cannot exist without the
-- account. Her name is long on purpose: "Nguyễn Thị Hoàng Phương Thảo Linh"
-- is what a 320px conversation list has to truncate rather than wrap.
insert into auth.users (
  id, instance_id, aud, role, email, encrypted_password,
  raw_user_meta_data, raw_app_meta_data, email_confirmed_at,
  confirmation_token, recovery_token, email_change_token_new, email_change,
  email_change_token_current, phone_change, phone_change_token, reauthentication_token,
  created_at, updated_at
)
values (
  '00000000-0000-4000-8000-00000000000d', '00000000-0000-0000-0000-000000000000',
  'authenticated', 'authenticated', 'linh@example.com', crypt('correct-horse-8', gen_salt('bf')),
  jsonb_build_object('display_name', 'Nguyễn Thị Hoàng Phương Thảo Linh'),
  '{"provider":"email","providers":["email"]}'::jsonb, now(),
  '', '', '', '', '', '', '', '',
  now(), now()
)
on conflict (id) do nothing;

-- The trigger only fires on INSERT, so a re-run (which conflicts above) needs
-- the profile reconciled explicitly. Also what makes this work on a database
-- whose `auth.users` is `db-branch.sh`'s generated stub rather than GoTrue's.
insert into identity.profiles (id, email, display_name)
values ('00000000-0000-4000-8000-00000000000d', 'linh@example.com', 'Nguyễn Thị Hoàng Phương Thảo Linh')
on conflict (id) do update set display_name = excluded.display_name, deleted_at = null;

insert into identity.contacts (owner_id, contact_id) values
  ('00000000-0000-4000-8000-00000000000a', '00000000-0000-4000-8000-00000000000d'),
  ('00000000-0000-4000-8000-00000000000d', '00000000-0000-4000-8000-00000000000a')
on conflict do nothing;
SQL

# ─── the seed, chat part ───────────────────────────────────────────────────────────────
# One transaction (`--single-transaction`): the reset and the insert are the
# same operation, and a half-reset database is worse than a stale one. The SQL
# is a quoted heredoc — no shell interpolation into SQL at all; everything
# variable travels as a psql `-v` binding and is read back as `:'name'`.
#
# `scripts/` is `.sh` only (AGENTS layout), which is why this is inline rather
# than a `.sql` beside it.
psql "$CHAT_URL" --quiet --no-psqlrc -v ON_ERROR_STOP=1 --single-transaction \
  -v tz="$SEED_TZ" \
  -v have_image="$HAVE_IMAGE" -v have_video="$HAVE_VIDEO" -v have_doc="$HAVE_DOC" \
  -v want_tidy="$WANT_TIDY" \
  -v key_image="$KEY_IMAGE" -v key_video="$KEY_VIDEO" -v key_poster="$KEY_POSTER" \
  -v key_doc_an="$KEY_DOC_AN" -v key_doc_linh="$KEY_DOC_LINH" \
  -v size_image="$SIZE_IMAGE" -v size_video="$SIZE_VIDEO" \
  -v size_doc_an="$SIZE_DOC_AN" -v size_doc_linh="$SIZE_DOC_LINH" \
  -f - <<'SQL'
\set QUIET on
-- `date_trunc('day', now())` is what decides which calendar day a message
-- falls on, and the browser draws "Hôm nay"/"Hôm qua" in the machine's local
-- timezone. Both have to agree or a separator lands a day out.
set time zone :'tz';

-- ─── chat's copy of the people ──────────────────────────────────────────────
-- Everyone this demo creates or references. An, Bình and Chi are the base
-- seed's (services/chat/db/seed.sql writes the same rows); Linh is added by the
-- identity part above. `do nothing`: a row the relay or the base seed already
-- wrote is newer or equal, and a re-run must not touch it.
insert into chat.users (id, display_name, is_admin, profile_at, admin_at) values
  ('00000000-0000-4000-8000-00000000000a', 'An Nguyễn', true,  now(), now()),
  ('00000000-0000-4000-8000-00000000000b', 'Bình Trần', false, now(), null),
  ('00000000-0000-4000-8000-00000000000c', 'Chi Lê',    false, now(), null),
  ('00000000-0000-4000-8000-00000000000d', 'Nguyễn Thị Hoàng Phương Thảo Linh', false, now(), null)
on conflict (id) do nothing;

-- ─── reset: this script's own rows, and only those ──────────────────────────
-- A hard DELETE, which the rest of the system never does (NFR-10). It is
-- confined to three conversation ids this file invented and re-creates two
-- statements later, so nothing that was ever referenced elsewhere disappears.
-- Soft-deleting instead would leave `direct_key` occupying its UNIQUE slot and
-- a stale `last_message_seq` on a conversation the next run re-inserts.
delete from chat.reactions where message_id in (
  select id from chat.messages where conversation_id in (
    '019d0000-0000-7000-8000-0000000000c1',
    '019d0000-0000-7000-8000-0000000000c2',
    '019d0000-0000-7000-8000-0000000000c3'));
delete from chat.messages where conversation_id in (
  '019d0000-0000-7000-8000-0000000000c1',
  '019d0000-0000-7000-8000-0000000000c2',
  '019d0000-0000-7000-8000-0000000000c3');
delete from chat.conversation_members where conversation_id in (
  '019d0000-0000-7000-8000-0000000000c1',
  '019d0000-0000-7000-8000-0000000000c2',
  '019d0000-0000-7000-8000-0000000000c3');
delete from chat.conversations where id in (
  '019d0000-0000-7000-8000-0000000000c1',
  '019d0000-0000-7000-8000-0000000000c2',
  '019d0000-0000-7000-8000-0000000000c3');

-- `direct_key` is UNIQUE and the constraint is not partial, so a soft-deleted
-- row still holds its slot. If some earlier run (or an e2e test) opened a
-- direct conversation between the same two people, release the key rather than
-- fail the insert — the row itself stays, soft-deleted, with its history.
update chat.conversations
   set direct_key = null, deleted_at = coalesce(deleted_at, now())
 where direct_key in (
   '00000000-0000-4000-8000-00000000000a:00000000-0000-4000-8000-00000000000c',
   '00000000-0000-4000-8000-00000000000a:00000000-0000-4000-8000-00000000000d');

-- ─── the three conversations ────────────────────────────────────────────────
insert into chat.conversations (id, kind, name, owner_id, direct_key, created_at) values
  ('019d0000-0000-7000-8000-0000000000c1', 'direct', null, null,
   '00000000-0000-4000-8000-00000000000a:00000000-0000-4000-8000-00000000000c',
   date_trunc('day', now()) - interval '9 days'),
  ('019d0000-0000-7000-8000-0000000000c2', 'group', 'Đồ án Kiến trúc Phần mềm',
   '00000000-0000-4000-8000-00000000000a', null,
   date_trunc('day', now()) - interval '6 days'),
  ('019d0000-0000-7000-8000-0000000000c3', 'direct', null, null,
   '00000000-0000-4000-8000-00000000000a:00000000-0000-4000-8000-00000000000d',
   date_trunc('day', now()) - interval '2 days');

-- Members go in BEFORE any message, because `members_set_joined_at_seq` reads
-- the conversation's `last_message_seq` and FR-2.3 then hides everything older
-- from them. A member inserted after the history is a member who sees an empty
-- thread — the single easiest way to seed a conversation nobody can read.
insert into chat.conversation_members (conversation_id, user_id, role) values
  ('019d0000-0000-7000-8000-0000000000c1', '00000000-0000-4000-8000-00000000000a', 'member'),
  ('019d0000-0000-7000-8000-0000000000c1', '00000000-0000-4000-8000-00000000000c', 'member'),
  ('019d0000-0000-7000-8000-0000000000c2', '00000000-0000-4000-8000-00000000000a', 'owner'),
  ('019d0000-0000-7000-8000-0000000000c2', '00000000-0000-4000-8000-00000000000b', 'member'),
  ('019d0000-0000-7000-8000-0000000000c2', '00000000-0000-4000-8000-00000000000c', 'member'),
  ('019d0000-0000-7000-8000-0000000000c2', '00000000-0000-4000-8000-00000000000d', 'member'),
  ('019d0000-0000-7000-8000-0000000000c3', '00000000-0000-4000-8000-00000000000a', 'member'),
  ('019d0000-0000-7000-8000-0000000000c3', '00000000-0000-4000-8000-00000000000d', 'member');

-- Belt and braces: the trigger above should already have left these at 0 for a
-- brand-new conversation, and this makes it true regardless.
update chat.conversation_members set joined_at_seq = 0
 where conversation_id in (
   '019d0000-0000-7000-8000-0000000000c1',
   '019d0000-0000-7000-8000-0000000000c2',
   '019d0000-0000-7000-8000-0000000000c3');

-- ─── when things were said ──────────────────────────────────────────────────
-- Two helpers rather than literal timestamps: the seed has to stay readable
-- next week, when "2026-09-22 10:02" is no longer four days ago.
create or replace function pg_temp.past(days int, hh int, mm int) returns timestamptz
  language sql stable as $$
    select date_trunc('day', now())
         - make_interval(days => days)
         + make_interval(hours => hh, mins => mm)
  $$;

-- Today, counted backwards from now so nothing is ever in the future, floored
-- at this morning's midnight so nothing slips into yesterday when the script
-- is run just after 00:00. Both terms rise with k, so the max of them does
-- too — the order is monotonic whichever one wins.
create or replace function pg_temp.today(k int) returns timestamptz
  language sql stable as $$
    select greatest(now() - make_interval(mins => 120 - 11 * k),
                    date_trunc('day', now()) + make_interval(mins => k))
  $$;

-- ─── the messages ───────────────────────────────────────────────────────────
-- Inserted in one statement ordered by `ord`, across all three conversations
-- at once, so `seq` — which Postgres assigns, never this script (D-48) —
-- ascends with `created_at` exactly as the server would have produced it. The
-- assertion at the bottom is what proves that, rather than assuming it.
--
-- Shape, and why each piece is here:
--   ord 1-4    a group opening, three days of silence after it
--   ord 5-7    a run of three from Chi          → message grouping
--   ord 10-12  a run of three from Bình         → grouping, with a sender name
--   ord 14,16  video and image                  → two attachment renderers
--   ord 21     ~500 characters of Vietnamese    → wrapping, line-height
--   ord 22     a bare URL                       → URL wrapping
--   ord 24,27  documents                        → the file-row renderer
--   ord 20-29  today, ord 15-19 yesterday, the rest older → date separators
insert into chat.messages
  (id, conversation_id, sender_id, kind, body, client_msg_id, created_at, media_key, media_meta)
select v.id::uuid, v.conv::uuid, v.sender::uuid, v.kind, v.body, v.cmid::uuid, v.ts,
       v.media_key, v.media_meta
  from (values
  (1, '019d0001-0000-7000-8000-000000000001', '019d0000-0000-7000-8000-0000000000c2', '00000000-0000-4000-8000-00000000000a', 'text',
      'Chào cả nhà 👋 Mình lập nhóm cho đồ án Kiến trúc Phần mềm nhé.',
      '019d0002-0000-7000-8000-000000000001', pg_temp.past(6, 9, 5), null, null::jsonb),
  (2, '019d0001-0000-7000-8000-000000000002', '019d0000-0000-7000-8000-0000000000c2', '00000000-0000-4000-8000-00000000000a', 'text',
      'Hạn nộp báo cáo là tuần 11, nên mình muốn chốt kiến trúc trong tuần này.',
      '019d0002-0000-7000-8000-000000000002', pg_temp.past(6, 9, 6), null, null),
  (3, '019d0001-0000-7000-8000-000000000003', '019d0000-0000-7000-8000-0000000000c2', '00000000-0000-4000-8000-00000000000b', 'text',
      'Dạ em ok anh.',
      '019d0002-0000-7000-8000-000000000003', pg_temp.past(6, 9, 22), null, null),
  (4, '019d0001-0000-7000-8000-000000000004', '019d0000-0000-7000-8000-0000000000c2', '00000000-0000-4000-8000-00000000000d', 'text',
      'Em chào anh chị ạ. Em nhận phần tài liệu với bản vẽ nhé ạ.',
      '019d0002-0000-7000-8000-000000000004', pg_temp.past(6, 9, 40), null, null),

  (5, '019d0001-0000-7000-8000-000000000005', '019d0000-0000-7000-8000-0000000000c1', '00000000-0000-4000-8000-00000000000c', 'text',
      'Alo An ơi, tuần này nhóm mình họp hôm nào được?',
      '019d0002-0000-7000-8000-000000000005', pg_temp.past(4, 10, 2), null, null),
  (6, '019d0001-0000-7000-8000-000000000006', '019d0000-0000-7000-8000-0000000000c1', '00000000-0000-4000-8000-00000000000c', 'text',
      'Mình rảnh thứ Tư với thứ Sáu 🙂',
      '019d0002-0000-7000-8000-000000000006', pg_temp.past(4, 10, 3), null, null),
  (7, '019d0001-0000-7000-8000-000000000007', '019d0000-0000-7000-8000-0000000000c1', '00000000-0000-4000-8000-00000000000c', 'text',
      'Mà chiều thứ Sáu thì kẹt xe kinh khủng luôn.',
      '019d0002-0000-7000-8000-000000000007', pg_temp.past(4, 10, 4), null, null),
  (8, '019d0001-0000-7000-8000-000000000008', '019d0000-0000-7000-8000-0000000000c1', '00000000-0000-4000-8000-00000000000a', 'text',
      'Thứ Tư đi, 2 giờ chiều ở thư viện A4 nhé.',
      '019d0002-0000-7000-8000-000000000008', pg_temp.past(4, 10, 31), null, null),
  (9, '019d0001-0000-7000-8000-000000000009', '019d0000-0000-7000-8000-0000000000c1', '00000000-0000-4000-8000-00000000000c', 'text',
      'Ok luôn 👍',
      '019d0002-0000-7000-8000-000000000009', pg_temp.past(4, 10, 33), null, null),

  (10, '019d0001-0000-7000-8000-00000000000a', '019d0000-0000-7000-8000-0000000000c2', '00000000-0000-4000-8000-00000000000b', 'text',
      'Em vừa đẩy phần chat service lên nhánh feature/chat-store rồi ạ.',
      '019d0002-0000-7000-8000-00000000000a', pg_temp.past(2, 14, 12), null, null),
  (11, '019d0001-0000-7000-8000-00000000000b', '019d0000-0000-7000-8000-0000000000c2', '00000000-0000-4000-8000-00000000000b', 'text',
      'Có cả migration cho bảng reactions nữa nha anh.',
      '019d0002-0000-7000-8000-00000000000b', pg_temp.past(2, 14, 13), null, null),
  (12, '019d0001-0000-7000-8000-00000000000c', '019d0000-0000-7000-8000-0000000000c2', '00000000-0000-4000-8000-00000000000b', 'text',
      'Mọi người review giúp em với ạ 🙏',
      '019d0002-0000-7000-8000-00000000000c', pg_temp.past(2, 14, 14), null, null),
  (13, '019d0001-0000-7000-8000-00000000000d', '019d0000-0000-7000-8000-0000000000c2', '00000000-0000-4000-8000-00000000000c', 'text',
      'Để mình xem trong tối nay.',
      '019d0002-0000-7000-8000-00000000000d', pg_temp.past(2, 15, 1), null, null),
  (14, '019d0001-0000-7000-8000-00000000000e', '019d0000-0000-7000-8000-0000000000c2', '00000000-0000-4000-8000-00000000000a', 'video',
      '',
      '019d0002-0000-7000-8000-00000000000e', pg_temp.past(2, 15, 20),
      case when :have_video = 1 then :'key_video' end,
      case when :have_video = 1 then jsonb_build_object(
        'contentType', 'video/mp4', 'sizeBytes', :size_video,
        'filename', 'demo-realtime.mp4', 'durationMs', 6000,
        'posterKey', :'key_poster') end),

  (15, '019d0001-0000-7000-8000-00000000000f', '019d0000-0000-7000-8000-0000000000c1', '00000000-0000-4000-8000-00000000000a', 'text',
      'Chi ơi, mình vẽ lại sơ đồ kiến trúc rồi nè.',
      '019d0002-0000-7000-8000-00000000000f', pg_temp.past(1, 20, 4), null, null),
  (16, '019d0001-0000-7000-8000-000000000010', '019d0000-0000-7000-8000-0000000000c1', '00000000-0000-4000-8000-00000000000a', 'image',
      '',
      '019d0002-0000-7000-8000-000000000010', pg_temp.past(1, 20, 5),
      case when :have_image = 1 then :'key_image' end,
      case when :have_image = 1 then jsonb_build_object(
        'contentType', 'image/png', 'sizeBytes', :size_image,
        'filename', 'so-do-kien-truc.png') end),
  (17, '019d0001-0000-7000-8000-000000000011', '019d0000-0000-7000-8000-0000000000c1', '00000000-0000-4000-8000-00000000000c', 'text',
      'Đẹp quá! Để mình xem kỹ rồi phản hồi nhé ❤️',
      '019d0002-0000-7000-8000-000000000011', pg_temp.past(1, 20, 31), null, null),
  (18, '019d0001-0000-7000-8000-000000000012', '019d0000-0000-7000-8000-0000000000c3', '00000000-0000-4000-8000-00000000000d', 'text',
      'Dạ em gửi anh bản nháp phần mở đầu ạ, anh xem giúp em nhé.',
      '019d0002-0000-7000-8000-000000000012', pg_temp.past(1, 21, 10), null, null),
  (19, '019d0001-0000-7000-8000-000000000013', '019d0000-0000-7000-8000-0000000000c3', '00000000-0000-4000-8000-00000000000a', 'text',
      'Ok em, để anh đọc rồi góp ý nhé.',
      '019d0002-0000-7000-8000-000000000013', pg_temp.past(1, 21, 44), null, null),

  (20, '019d0001-0000-7000-8000-000000000014', '019d0000-0000-7000-8000-0000000000c1', '00000000-0000-4000-8000-00000000000c', 'text',
      'Sáng nay mình đọc lại rồi, có mấy chỗ muốn hỏi thêm:',
      '019d0002-0000-7000-8000-000000000014', pg_temp.today(1), null, null),
  (21, '019d0001-0000-7000-8000-000000000015', '019d0000-0000-7000-8000-0000000000c1', '00000000-0000-4000-8000-00000000000c', 'text',
      'Mình đọc kỹ phần kiến trúc rồi, tổng thể là ổn, nhưng có ba chỗ mình nghĩ nên bàn lại trước khi viết báo cáo. Thứ nhất là ranh giới giữa service chat và service identity: hiện tại chat đang giữ bảng thành viên riêng, nên mỗi lần đổi tên hiển thị là phải đồng bộ hai nơi. Thứ hai là thứ tự tin nhắn, nếu client tự sắp theo thời gian gửi thì hai máy lệch giờ sẽ ra hai thứ tự khác nhau. Thứ ba là phần xoá tài khoản, mình chưa thấy chỗ nào mô tả thứ tự xoá mềm giữa các bảng. Mai họp mình trình bày kỹ hơn nhé.',
      '019d0002-0000-7000-8000-000000000015', pg_temp.today(2), null, null),
  (22, '019d0001-0000-7000-8000-000000000016', '019d0000-0000-7000-8000-0000000000c1', '00000000-0000-4000-8000-00000000000c', 'text',
      'Tham khảo thêm bài này nha https://martinfowler.com/articles/microservices.html',
      '019d0002-0000-7000-8000-000000000016', pg_temp.today(3), null, null),
  (23, '019d0001-0000-7000-8000-000000000017', '019d0000-0000-7000-8000-0000000000c1', '00000000-0000-4000-8000-00000000000a', 'text',
      'Để mình đọc kỹ rồi trả lời từng ý nhé 😄',
      '019d0002-0000-7000-8000-000000000017', pg_temp.today(4), null, null),
  (24, '019d0001-0000-7000-8000-000000000018', '019d0000-0000-7000-8000-0000000000c1', '00000000-0000-4000-8000-00000000000a', 'document',
      '',
      '019d0002-0000-7000-8000-000000000018', pg_temp.today(5),
      case when :have_doc = 1 then :'key_doc_an' end,
      case when :have_doc = 1 then jsonb_build_object(
        'contentType', 'application/pdf', 'sizeBytes', :size_doc_an,
        'filename', 'Đề cương đồ án - Kiến trúc Phần mềm.pdf') end),
  (25, '019d0001-0000-7000-8000-000000000019', '019d0000-0000-7000-8000-0000000000c1', '00000000-0000-4000-8000-00000000000c', 'text',
      'Cảm ơn An nhiều 🙏',
      '019d0002-0000-7000-8000-000000000019', pg_temp.today(6), null, null),

  (26, '019d0001-0000-7000-8000-00000000001a', '019d0000-0000-7000-8000-0000000000c2', '00000000-0000-4000-8000-00000000000d', 'text',
      'Anh chị ơi, em gửi báo cáo tuần này ạ.',
      '019d0002-0000-7000-8000-00000000001a', pg_temp.today(7), null, null),
  (27, '019d0001-0000-7000-8000-00000000001b', '019d0000-0000-7000-8000-0000000000c2', '00000000-0000-4000-8000-00000000000d', 'document',
      '',
      '019d0002-0000-7000-8000-00000000001b', pg_temp.today(8),
      case when :have_doc = 1 then :'key_doc_linh' end,
      case when :have_doc = 1 then jsonb_build_object(
        'contentType', 'application/pdf', 'sizeBytes', :size_doc_linh,
        'filename', 'Báo cáo tuần 11 - Nguyễn Thị Hoàng Phương Thảo Linh.pdf') end),
  (28, '019d0001-0000-7000-8000-00000000001c', '019d0000-0000-7000-8000-0000000000c2', '00000000-0000-4000-8000-00000000000a', 'text',
      'Cảm ơn Linh 🎉',
      '019d0002-0000-7000-8000-00000000001c', pg_temp.today(9), null, null),
  (29, '019d0001-0000-7000-8000-00000000001d', '019d0000-0000-7000-8000-0000000000c2', '00000000-0000-4000-8000-00000000000c', 'text',
      'Mai 9 giờ họp nhé cả nhà ☕️ 📚 ✅',
      '019d0002-0000-7000-8000-00000000001d', pg_temp.today(10), null, null)
) as v(ord, id, conv, sender, kind, body, cmid, ts, media_key, media_meta)
 where v.kind = 'text'
    or (v.kind = 'image' and :have_image = 1)
    or (v.kind = 'video' and :have_video = 1)
    or (v.kind = 'document' and :have_doc = 1)
 order by v.ord;

-- ─── reactions on a few messages, and nothing on the rest ───────────────────
-- Five of twenty-nine. The point of the redesigned reaction row is that a
-- message nobody reacted to shows nothing at all, and that is only visible
-- when most messages are that message.
insert into chat.reactions (message_id, user_id, reaction)
select m.id, r.user_id::uuid, r.reaction
  from (values
    ('019d0001-0000-7000-8000-000000000009', '00000000-0000-4000-8000-00000000000a', 'like'),
    ('019d0001-0000-7000-8000-00000000000d', '00000000-0000-4000-8000-00000000000a', 'like'),
    ('019d0001-0000-7000-8000-00000000000d', '00000000-0000-4000-8000-00000000000d', 'like'),
    ('019d0001-0000-7000-8000-000000000011', '00000000-0000-4000-8000-00000000000a', 'heart'),
    ('019d0001-0000-7000-8000-000000000019', '00000000-0000-4000-8000-00000000000a', 'heart'),
    ('019d0001-0000-7000-8000-00000000001d', '00000000-0000-4000-8000-00000000000b', 'heart'),
    ('019d0001-0000-7000-8000-00000000001d', '00000000-0000-4000-8000-00000000000d', 'like'),
    ('019d0001-0000-7000-8000-00000000001d', '00000000-0000-4000-8000-00000000000a', 'haha')
  ) as r(message_id, user_id, reaction)
  join chat.messages m on m.id = r.message_id::uuid
on conflict (message_id, user_id) do update set reaction = excluded.reaction;

-- ─── read state ─────────────────────────────────────────────────────────────
-- D-09: two columns on the membership, not a receipts table.
--   · both directs are fully read on both sides — the read tick belongs on the
--     last message of a thread, once, and that only shows when the peer has
--     caught up;
--   · An is four messages behind in the group, so the list has one unread
--     badge. A list where nothing is unread does not look like a chat app.
update chat.conversation_members cm
   set last_read_seq = x.max_seq, last_delivered_seq = x.max_seq
  from (select conversation_id, max(seq) as max_seq
          from chat.messages
         where conversation_id in ('019d0000-0000-7000-8000-0000000000c1',
                                   '019d0000-0000-7000-8000-0000000000c3')
         group by conversation_id) x
 where cm.conversation_id = x.conversation_id;

update chat.conversation_members cm
   set last_read_seq = x.max_seq, last_delivered_seq = x.max_seq
  from (select max(seq) as max_seq from chat.messages
         where conversation_id = '019d0000-0000-7000-8000-0000000000c2') x
 where cm.conversation_id = '019d0000-0000-7000-8000-0000000000c2'
   and cm.user_id <> '00000000-0000-4000-8000-00000000000a';

-- An stops four messages short of the end. Anchored by position, not by a
-- message id: the two media rows are only present with `--with-media`, and an
-- anchor naming one of them would silently match nothing without it, leaving
-- An at seq 0 and the badge showing the whole conversation.
update chat.conversation_members cm
   set last_read_seq = x.seq, last_delivered_seq = x.seq
  from (select seq from chat.messages
         where conversation_id = '019d0000-0000-7000-8000-0000000000c2'
         order by seq desc offset 4 limit 1) x
 where cm.conversation_id = '019d0000-0000-7000-8000-0000000000c2'
   and cm.user_id = '00000000-0000-4000-8000-00000000000a';

-- ─── optional: hide the fixtures other work left behind ─────────────────────
-- Opt-in (`--tidy`), and a SOFT delete only — NFR-10, and because an e2e run
-- that is still in flight must be able to read its own rows back.
--
-- The rule is a whitelist, not a pattern, and deliberately so. Four rounds of
-- e2e and integration runs left ~420 conversations here under a dozen
-- different naming schemes (`e2e group 17905…`, `t9 haha …`, `Group-<uuid>`,
-- `Busy Group`, `first`, `probe`…), and a regex chasing them is a regex that
-- will be wrong again next week. So: everything that is not the base seed
-- (the base seeds) and not this file's three is hidden.
--
-- That is safe only because it is a soft delete in a local demo database that
-- this script's own guard refuses to point anywhere else. An e2e run creates
-- its fixtures fresh, so nothing it needs is taken away mid-flight; and
-- `update chat.conversations set deleted_at = null` brings any of it back.
update chat.conversations
   set deleted_at = now()
 where :want_tidy = 1
   and deleted_at is null
   and id not in ('019d0000-0000-7000-8000-0000000000c1',
                  '019d0000-0000-7000-8000-0000000000c2',
                  '019d0000-0000-7000-8000-0000000000c3',
                  '01900000-0000-7000-8000-000000000001',
                  '01900000-0000-7000-8000-000000000002',
                  '01900000-0000-7000-8000-0000000000ff')
;

update chat.conversation_members cm
   set deleted_at = now()
  from chat.conversations c
 where :want_tidy = 1
   and cm.conversation_id = c.id
   and cm.deleted_at is null
   and c.deleted_at is not null;

-- ─── the one thing that must be true ────────────────────────────────────────
-- The client sorts by `seq` (AGENTS rule 11) and draws date separators from
-- `created_at`. If those two disagree, a "Hôm qua" separator appears in the
-- middle of today and nothing about the screenshot is trustworthy. This is the
-- assertion that the single ordered INSERT above actually produced ascending
-- identity values; it rolls the whole transaction back if it did not.
do $$
declare wrong int;
begin
  select count(*) into wrong from (
    select created_at,
           lag(created_at) over (partition by conversation_id order by seq) as previous
      from chat.messages
     where conversation_id in ('019d0000-0000-7000-8000-0000000000c1',
                               '019d0000-0000-7000-8000-0000000000c2',
                               '019d0000-0000-7000-8000-0000000000c3')
  ) t
  where previous is not null and created_at < previous;

  if wrong > 0 then
    raise exception 'seq does not ascend with created_at in % message(s) — the seed is not safe to look at', wrong;
  end if;
end $$;

\pset format unaligned
\pset tuples_only on
\set QUIET off
select '· conversations ' || count(*) from chat.conversations
 where id in ('019d0000-0000-7000-8000-0000000000c1',
              '019d0000-0000-7000-8000-0000000000c2',
              '019d0000-0000-7000-8000-0000000000c3');
select '· messages      ' || count(*) || ' over ' ||
       count(distinct date_trunc('day', created_at)) || ' day(s)'
  from chat.messages
 where conversation_id in ('019d0000-0000-7000-8000-0000000000c1',
                           '019d0000-0000-7000-8000-0000000000c2',
                           '019d0000-0000-7000-8000-0000000000c3');
select '· attachments   ' || count(*) from chat.messages
 where media_key is not null
   and conversation_id in ('019d0000-0000-7000-8000-0000000000c1',
                           '019d0000-0000-7000-8000-0000000000c2',
                           '019d0000-0000-7000-8000-0000000000c3');
select '· reactions     ' || count(*) || ' on ' || count(distinct message_id) || ' message(s)'
  from chat.reactions r
 where exists (select 1 from chat.messages m
                where m.id = r.message_id
                  and m.conversation_id in ('019d0000-0000-7000-8000-0000000000c1',
                                            '019d0000-0000-7000-8000-0000000000c2',
                                            '019d0000-0000-7000-8000-0000000000c3'));
SQL

echo
echo "seeded. Sign in as an@example.com / correct-horse-8 at http://localhost:5174"
