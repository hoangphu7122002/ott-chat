# Android APK download

Users get the Android app from the site (`/download`), not by hand. Sideloaded, no store.

```bash
export AWS_PROFILE=workflow-agent-810   # docs/ops/aws-account.md
make mobile-publish-apk                 # build + sign + upload + invalidate
```

## What it does (`scripts/mobile/publish-apk.sh`)

1. Reads the last `versionCode` from `download/version.json`, adds 1 (a phone refuses an update whose
   `versionCode` is not higher). Version name is `1.0.<versionCode>`.
2. `make mobile-build` (web build from SSM config, stamped with version + built date) and
   `make mobile-android-release` (`assembleRelease`, signed with the release key).
3. `apksigner verify` proves the signature and yields the certificate SHA-256.
4. Uploads to the web bucket (`terraform output web_bucket_name`), **APK first, JSON second**:
   - `download/ott-chat-<version>.apk` — `application/vnd.android.package-archive`,
     `Content-Disposition: attachment`, `max-age=31536000, immutable`. A new name per publish, so
     the cache can be forever and a page never shows a hash that belongs to another file.
   - `download/version.json` — `{version, versionCode, builtAt, sizeBytes, sha256, certSha256, file}`,
     `no-cache`; `/download/version.json` is invalidated.
5. Old APKs are kept (cheap; a user can roll back). Delete by hand if the bucket ever matters.

`scripts/deploy-web.sh` syncs with `--delete`, so it excludes `download/*`: a web deploy never
removes the APK. `/download` (no trailing file) is the SPA route; `/download/<file>` is an object.

## The web side

- `/download` is public, outside the signed-in router (`App.tsx`). Android: **Tải APK** button + 4 steps;
  desktop: QR code (local SVG, no external service) to the page; iPhone: Safari "Add to Home Screen" steps (PWA from #219);
  Zalo/Facebook in-app browser: "open in Chrome". It shows version, size, date, the APK SHA-256 and
  the signing-certificate SHA-256 with copy buttons, and a Play Protect note (never "turn it off").
- Links: sign-in landing (and a dismissible banner on Android mobile web), and Profile > Appearance.
  All hidden inside the Capacitor app, and hidden when `version.json` is missing or malformed.
- The installed app shows "Phiên bản ứng dụng: version, build date" in Profile (native only).

## Signing key — the one thing that cannot be redone

`scripts/mobile/create-keystore.sh` (run once) makes, outside the repo:

```
~/.android-keystores/ott-chat-release.jks    RSA 4096, alias ott-chat, mode 600
~/.android-keystores/ott-chat-release.pass   password, mode 600, never printed
```

**Back both up privately.** Every release must use this exact key; lose it and every user must
uninstall and reinstall. Never commit it (`*.jks` / `*.keystore` are git-ignored). Gradle reads only the
file *paths* (`OTT_KEYSTORE_FILE`, `OTT_KEYSTORE_PASSWORD_FILE`), and the password from the file.
Override locations with those variables. Do not switch to a debug-signed APK for users: a debug build
cannot be updated to a release one. `minifyEnabled` is still off (R8 untested with Capacitor).

## Caveat: the APK is a snapshot of the web app

The app bundles the web build (`webDir`, no `server.url`). **A web deploy does not reach installed
apps.** Web changes arrive only after `make mobile-publish-apk` and each user installing the new APK,
which the app now offers itself (next section). The API is shared, so backend changes are live at once;
a breaking API change strands old APKs. The about line in Profile tells which build a phone holds.

## In-app update (D-186)

The installed app checks `version.json` at launch and on return to the foreground, at most every 6 h
(native only; the web and PWA run nothing). A higher `versionCode` than `getInfo().build` shows a banner
*Update 1.0.x available* with **Update** / **Later** (Later is remembered per `versionCode` in
`localStorage`). Settings > App has **Check for updates** and the installed version.

**Update** = `ApkUpdatePlugin` (`clients/mobile/android/app/src/main/java/vn/phufamily/ottchat/`):
download `/download/ott-chat-<version>.apk` (https, `chat.phufamily.com` only, no redirects) into
`cacheDir/apk-update/`, verify the SHA-256 from `version.json` (mismatch: file deleted, error with Retry),
then open Android's installer through the FileProvider. Two things the person still does, by Android's
design: allow *Install unknown apps* for ott chat once (the app opens that screen and explains), and tap
**Install** every time.

What this means for publishing:

- **Never change the signing key** and **never lower `versionCode`** (`publish-apk.sh` already guarantees
  the second): Android refuses to replace an app signed differently, and the app only offers a higher code.
- **`version.json` is the trigger and `sha256` the integrity check**, so upload the APK first and the JSON
  second (the script does). A JSON that points at a missing file makes the update fail with a network error.
- The first APK with the updater is the last one installed by hand: phones on 1.0.6 or older need one
  manual install of the next version. Test an upgrade by installing 1.0.N, then publishing 1.0.N+1.

## Follow-ups (not built)

- Forced update below a minimum version; resuming an interrupted download.
- Android developer verification (Google, phased from Sep 2026 in some countries, global 2027+):
  register the developer account and the release key before sideloaded APKs are blocked.
- Run `make mobile-publish-apk` from CI; test an upgrade v1 → v2 on real devices.
