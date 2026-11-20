#!/usr/bin/env bash
# Prints a fresh VAPID key pair (RFC 8292, P-256) for Web Push (FR-8.6, D-191). WRITES NOTHING:
# not to disk, not to SSM, not to .env. Pure node:crypto, so no dependency and no network.
#
#   ./scripts/gen-vapid.sh            # human readable, with the next step
#   ./scripts/gen-vapid.sh --raw      # two lines, public then private, nothing else
#
# The private key goes to the terminal only. Store it yourself, straight from the clipboard or a
# variable, so it never lands in a file or in shell history (docs/ops/web-push.md):
#
#   read -rs PRIV            # paste the private key, Enter (nothing is echoed)
#   aws ssm put-parameter --name /ott-chat/dev/vapid-private --type SecureString --value "$PRIV"
#   aws ssm put-parameter --name /ott-chat/dev/vapid-public  --type String       --value '<public key>'
#   unset PRIV
#
# Rotating an existing pair silences every subscribed browser (a subscription is tied to the public
# key it was made with); the people affected switch the notification on again in Settings.
set -euo pipefail

MODE="${1:-}"
case "$MODE" in ""|--raw) ;; *) echo "usage: gen-vapid.sh [--raw]" >&2; exit 2 ;; esac

keys="$(node --input-type=module -e '
  import { generateKeyPairSync } from "node:crypto";
  const { privateKey, publicKey } = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
  const priv = privateKey.export({ format: "jwk" });
  const pub = publicKey.export({ format: "jwk" });
  // The 65-byte uncompressed point (0x04 || X || Y) and the 32-byte scalar, base64url: the format
  // `applicationServerKey` takes and the one the notification service parses.
  const point = Buffer.concat([Buffer.from([4]), Buffer.from(pub.x, "base64url"), Buffer.from(pub.y, "base64url")]);
  console.log(point.toString("base64url"));
  console.log(priv.d);
')"
public="$(printf '%s\n' "$keys" | sed -n 1p)"
private="$(printf '%s\n' "$keys" | sed -n 2p)"

if [ "$MODE" = "--raw" ]; then
  printf '%s\n%s\n' "$public" "$private"
  exit 0
fi

cat <<TEXT
VAPID public key  (not secret; the web build embeds it as VITE_VAPID_PUBLIC_KEY):
$public

VAPID private key (SECRET: SSM SecureString only, never a file, never git):
$private

Next, see docs/ops/web-push.md:
  1. aws ssm put-parameter  /ott-chat/<env>/vapid-public   (String)
  2. aws ssm put-parameter  /ott-chat/<env>/vapid-private  (SecureString)
  3. make deploy-web          (the build reads the public key from SSM)
TEXT
echo "This script wrote nothing. Clear your terminal scrollback when done." >&2
