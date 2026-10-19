#!/usr/bin/env bash
# Create the self-signed "ott-chat Dev" code-signing identity in the login keychain (L3). Idempotent.
set -euo pipefail
NAME="ott-chat Dev"
KC="$HOME/Library/Keychains/login.keychain-db"

# Valid identities only (-v): an untrusted self-signed cert is listed without -v but cannot sign.
find_hash() { security find-identity -v -p codesigning "$KC" 2>/dev/null | awk -v n="\"$NAME\"" 'index($0,n){print $2; exit}'; }
# Present in the keychain, valid or not (to notice an import whose trust step never finished).
find_any_hash() { security find-identity -p codesigning "$KC" 2>/dev/null | awk -v n="\"$NAME\"" 'index($0,n){print $2; exit}'; }

# run a command with a time limit so a hidden GUI prompt cannot hang us
limited() {
  local t=$1; shift
  "$@" & local p=$!
  ( sleep "$t"; kill "$p" 2>/dev/null ) & local w=$!
  local rc=0; wait "$p" 2>/dev/null || rc=$?
  kill "$w" 2>/dev/null || true
  wait "$w" 2>/dev/null || true
  return $rc
}

H=$(find_hash || true)
if [ -n "$H" ]; then echo "$H"; exit 0; fi

T=$(mktemp -d); trap 'rm -rf "$T"' EXIT

if [ -n "$(find_any_hash || true)" ]; then
  # Imported earlier but never trusted (the dialog was dismissed): keep the key, retry the trust step.
  echo "identity '$NAME' exists but is not valid; retrying the trust step" >&2
  security find-certificate -c "$NAME" -p "$KC" > "$T/c.pem"
else
  cat > "$T/o.cnf" <<CNF
[req]
distinguished_name=dn
x509_extensions=ext
prompt=no
[dn]
CN=$NAME
[ext]
basicConstraints=critical,CA:false
keyUsage=critical,digitalSignature
extendedKeyUsage=critical,codeSigning
CNF
  openssl req -x509 -newkey rsa:2048 -nodes -days 3650 -keyout "$T/k.pem" -out "$T/c.pem" -config "$T/o.cnf" 2>/dev/null
  PW=$(openssl rand -hex 12)
  # macOS `security import` needs legacy PKCS12 algorithms when openssl is 3.x
  openssl pkcs12 -export -inkey "$T/k.pem" -in "$T/c.pem" -out "$T/id.p12" -name "$NAME" -passout "pass:$PW" -legacy 2>/dev/null \
    || openssl pkcs12 -export -inkey "$T/k.pem" -in "$T/c.pem" -out "$T/id.p12" -name "$NAME" -passout "pass:$PW"

  if ! limited 30 security import "$T/id.p12" -k "$KC" -P "$PW" -T /usr/bin/codesign >/dev/null; then
    echo "ERROR: keychain import failed or is waiting for a prompt. Unlock the login keychain, then rerun:" >&2
    echo "  security unlock-keychain $KC   # then: scripts/macos/make-cert.sh" >&2
    exit 1
  fi
fi

# self-signed certs are CSSMERR_TP_NOT_TRUSTED until trusted for code signing (may show an auth dialog)
if ! security find-identity -v -p codesigning "$KC" | grep -qF "\"$NAME\""; then
  if ! limited 60 security add-trusted-cert -p codeSign -k "$KC" "$T/c.pem" 2>/dev/null; then
    echo "ERROR: trusting the cert needs your approval (password/Touch ID dialog)." >&2
    echo "Open Keychain Access > '$NAME' > Trust > Code Signing = Always Trust, then rerun this script." >&2
    exit 1
  fi
fi
H=$(find_hash || true)
[ -n "$H" ] || { echo "ERROR: identity '$NAME' not found after import" >&2; exit 1; }
echo "$H"
