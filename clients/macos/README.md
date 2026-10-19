# clients/macos

Native macOS apps for ott-chat (release #15, `docs/plan/release-15-macos-app.md`). SwiftPM only, no Xcode.

## Build and run

```sh
make mac-cert    # once: creates the "ott-chat Dev" signing identity in the login keychain
make mac-build   # swift build -c release, assemble and sign build/OttApp.app
make mac-run     # build, sign, open
make mac-test    # swift test
```

`OttAdmin` is built with `scripts/macos/bundle.sh OttAdmin`; it is skipped until `Resources/AdminInfo.plist` exists.
`scripts/macos/check-signature-stable.sh` proves the signature survives rebuilds.

If `make mac-cert` asks for approval (trust dialog), approve it once, or set Keychain Access > "ott-chat Dev" > Trust > Code Signing = Always Trust, then rerun.

## Why a self-signed certificate

Ad-hoc signing (`-s -`) ties the app identity to the binary hash, so every rebuild looks like a new app. macOS then forgets
privacy (TCC) grants and denies access to our Keychain items, so the refresh token is lost on every build. Signing every build
with the same certificate keeps the designated requirement constant, and grants survive rebuilds.
