#!/usr/bin/env bash
# Creates the Android RELEASE signing key, once, OUTSIDE the repository.
#
#   ~/.android-keystores/ott-chat-release.jks    the key (PKCS12, RSA 4096, ~27 years)
#   ~/.android-keystores/ott-chat-release.pass   its password, one line, mode 600
#
# Every APK ever published must be signed with THIS key: a phone refuses to update an
# app signed with a different one ("App not installed"), so losing it means every user
# uninstalls and reinstalls. Back both files up somewhere private. Never commit them
# (the repo ignores *.jks / *.keystore, and scripts/secrets-scan.sh would object).
#
# The password is generated here, written straight to the file, and never printed.
# Refuses to overwrite an existing key.
set -euo pipefail

DIR="${OTT_KEYSTORE_DIR:-$HOME/.android-keystores}"
KEYSTORE="${OTT_KEYSTORE_FILE:-$DIR/ott-chat-release.jks}"
PASSFILE="${OTT_KEYSTORE_PASSWORD_FILE:-${KEYSTORE%.jks}.pass}"

if [ -e "$KEYSTORE" ] || [ -e "$PASSFILE" ]; then
  echo "refusing to overwrite: $KEYSTORE or $PASSFILE already exists" >&2
  exit 1
fi

if [ -z "${JAVA_HOME:-}" ]; then
  JAVA_HOME="$(/usr/libexec/java_home -v 21 2>/dev/null || true)"
  [ -n "$JAVA_HOME" ] || JAVA_HOME="/opt/homebrew/opt/openjdk@21/libexec/openjdk.jdk/Contents/Home"
  export JAVA_HOME
fi
KEYTOOL="$JAVA_HOME/bin/keytool"
[ -x "$KEYTOOL" ] || { echo "keytool not found under JAVA_HOME=$JAVA_HOME" >&2; exit 1; }

umask 077
mkdir -p "$(dirname "$KEYSTORE")"
chmod 700 "$(dirname "$KEYSTORE")"
openssl rand -base64 24 | tr -d '\n' > "$PASSFILE"
chmod 600 "$PASSFILE"

"$KEYTOOL" -genkeypair \
  -keystore "$KEYSTORE" -storetype PKCS12 \
  -storepass:file "$PASSFILE" -keypass:file "$PASSFILE" \
  -alias ott-chat -keyalg RSA -keysize 4096 -validity 9999 \
  -dname "CN=ott-chat, O=phufamily, C=VN" >/dev/null
chmod 600 "$KEYSTORE"

echo "created $KEYSTORE (mode 600)"
echo "password in $PASSFILE (mode 600, not printed)"
echo "BACK BOTH UP. The same key must sign every release, forever."
