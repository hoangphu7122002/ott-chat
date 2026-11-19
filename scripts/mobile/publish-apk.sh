#!/usr/bin/env bash
# Builds the RELEASE-signed Android APK and publishes it to the web bucket, where
# CloudFront serves it at https://<site>/download/ (the /download PAGE is the SPA route;
# the files under /download/ are plain objects).
#
#   download/ott-chat-<version>.apk   versioned name, cached for a year (immutable)
#   download/version.json             {version, versionCode, builtAt, sizeBytes, sha256,
#                                      certSha256, file} — no-cache, invalidated each publish
#
# Why a versioned name: overwriting one URL leaves CloudFront and phones holding a stale
# file whose hash no longer matches the page. A new name can be cached forever.
#
# The APK bundles the web build (no server.url): web changes reach an installed app only
# by running this again. docs/ops/android-apk-download.md has the whole story.
#
# Needs: AWS_PROFILE (docs/ops/aws-account.md), JDK 21, the Android SDK, and the release
# key made by scripts/mobile/create-keystore.sh. Never prints the key password or the
# Supabase values (build-web.sh reads those from SSM).
set -euo pipefail

ENV_NAME="${1:-dev}"
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
cd "$ROOT"

[ -n "${AWS_PROFILE:-}${AWS_ACCESS_KEY_ID:-}" ] || { echo "set AWS_PROFILE — see docs/ops/aws-account.md" >&2; exit 1; }
export AWS_REGION="${AWS_REGION:-ap-southeast-1}"

# ── toolchain ────────────────────────────────────────────────────────────────
if [ -z "${JAVA_HOME:-}" ]; then
  JAVA_HOME="$(/usr/libexec/java_home -v 21 2>/dev/null || true)"
  [ -n "$JAVA_HOME" ] || JAVA_HOME="/opt/homebrew/opt/openjdk@21/libexec/openjdk.jdk/Contents/Home"
fi
export JAVA_HOME
export ANDROID_HOME="${ANDROID_HOME:-$HOME/Library/Android/sdk}"
APKSIGNER="$(ls -d "$ANDROID_HOME"/build-tools/*/apksigner 2>/dev/null | sort -V | tail -1 || true)"
[ -x "$JAVA_HOME/bin/java" ] || { echo "no JDK 21 at JAVA_HOME=$JAVA_HOME (clients/mobile/README.md)" >&2; exit 1; }
[ -n "$APKSIGNER" ] || { echo "apksigner not found under $ANDROID_HOME/build-tools" >&2; exit 1; }

# ── release key (outside the repo) ───────────────────────────────────────────
export OTT_KEYSTORE_FILE="${OTT_KEYSTORE_FILE:-$HOME/.android-keystores/ott-chat-release.jks}"
export OTT_KEYSTORE_PASSWORD_FILE="${OTT_KEYSTORE_PASSWORD_FILE:-${OTT_KEYSTORE_FILE%.jks}.pass}"
if [ ! -f "$OTT_KEYSTORE_FILE" ] || [ ! -f "$OTT_KEYSTORE_PASSWORD_FILE" ]; then
  echo "release key missing: run scripts/mobile/create-keystore.sh once, then back it up" >&2
  exit 1
fi

# ── where it goes ────────────────────────────────────────────────────────────
tf() { terraform -chdir="terraform/live/$ENV_NAME" output -raw "$1"; }
bucket="${OTT_WEB_BUCKET:-$(tf web_bucket_name)}"
distribution="${OTT_WEB_DISTRIBUTION:-$(tf web_distribution_id)}"
origin="${OTT_PUBLIC_ORIGIN:-https://chat.phufamily.com}"

# ── version: versionCode must rise on every publish or phones refuse the update ──
prev_code=0
if prev_json="$(aws s3 cp "s3://$bucket/download/version.json" - 2>/dev/null)"; then
  prev_code="$(printf '%s' "$prev_json" | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{try{const n=Number(JSON.parse(s).versionCode);console.log(Number.isInteger(n)&&n>0?n:0)}catch{console.log(0)}})')"
fi
code=$((prev_code + 1))
export OTT_VERSION_CODE="$code"
export OTT_VERSION_NAME="1.0.$code"
export OTT_APP_VERSION="$OTT_VERSION_NAME"
export OTT_APP_BUILT_AT="$(date -u +%Y-%m-%dT%H:%M:%SZ)"
echo "── publishing version $OTT_VERSION_NAME (versionCode $code, was $prev_code) ──"

# ── build ────────────────────────────────────────────────────────────────────
APK_OUT="clients/mobile/android/app/build/outputs/apk/release"
rm -rf "$APK_OUT"
make mobile-build
make mobile-android-release
built="$APK_OUT/app-release.apk"
[ -f "$built" ] || { echo "expected $built — the release build did not sign (is the key configured?)" >&2; exit 1; }

# ── prove it is signed with OUR key, and read the certificate digest ─────────
cert_sha="$("$APKSIGNER" verify --print-certs "$built" | sed -n 's/^Signer #1 certificate SHA-256 digest: //p' | head -1)"
case "$cert_sha" in
  [0-9a-f][0-9a-f]*) [ "${#cert_sha}" -eq 64 ] || { echo "unexpected cert digest length" >&2; exit 1; } ;;
  *) echo "apksigner verify failed or the APK is unsigned" >&2; exit 1 ;;
esac
sha="$(shasum -a 256 "$built" | cut -d' ' -f1)"
size="$(wc -c < "$built" | tr -d ' ')"
file="ott-chat-$OTT_VERSION_NAME.apk"

stage="$(mktemp -d)"
trap 'rm -rf "$stage"' EXIT
cp "$built" "$stage/$file"
FILE="$file" SHA="$sha" CERT="$cert_sha" SIZE="$size" node -e '
  const e = process.env;
  process.stdout.write(JSON.stringify({
    version: e.OTT_VERSION_NAME, versionCode: Number(e.OTT_VERSION_CODE), builtAt: e.OTT_APP_BUILT_AT,
    sizeBytes: Number(e.SIZE), sha256: e.SHA, certSha256: e.CERT, file: e.FILE,
  }, null, 2) + "\n");
' > "$stage/version.json"

# ── upload: the APK first, so version.json never points at a file that is not there ──
echo "── uploading to s3://$bucket/download/ ──"
aws s3 cp "$stage/$file" "s3://$bucket/download/$file" \
  --content-type application/vnd.android.package-archive \
  --content-disposition "attachment; filename=\"$file\"" \
  --cache-control "public,max-age=31536000,immutable" --only-show-errors
aws s3 cp "$stage/version.json" "s3://$bucket/download/version.json" \
  --content-type "application/json" \
  --cache-control "no-cache,must-revalidate" --only-show-errors

echo "── invalidating /download/version.json ──"
aws cloudfront create-invalidation --distribution-id "$distribution" \
  --paths "/download/version.json" --query 'Invalidation.Id' --output text

echo
echo "version  $OTT_VERSION_NAME (code $code)  size $size bytes"
echo "sha256   $sha"
echo "cert     $cert_sha"
echo "→ $origin/download/$file"
echo "→ $origin/download   (the page; needs the web bundle that contains it)"
