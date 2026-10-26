# Supply chain and malicious-file protection

D-128. Goal: a poisoned dependency, a leaked secret or a planted webshell must not run code on a
developer machine, in CI, in a Lambda bundle or behind CloudFront. Everything here is free.

## What is enforced

| Control | Where | What it stops |
|---|---|---|
| **pnpm 10.34.7**, pinned with its sha512 in `package.json#packageManager` | corepack, `pnpm/action-setup` | A different pnpm on each machine; a tampered pnpm download |
| **Dependency build scripts off by default.** `onlyBuiltDependencies: [esbuild]` | `pnpm-workspace.yaml` | `preinstall`/`postinstall` of every other package (the chalk/debug and Shai-Hulud worm path, 2025) |
| `strictDepBuilds: true` | `pnpm-workspace.yaml` | A new dependency with a build script being silently skipped — install fails until someone decides |
| `minimumReleaseAge: 1440` (1 day) | `pnpm-workspace.yaml` | Resolving a version published in the last 24 h. Hijacked releases are usually pulled within hours |
| `--frozen-lockfile` on every install | `make install`, `scripts/verify-clean.sh`, all workflows | An install quietly resolving something the lockfile does not name |
| `pnpm exec esbuild` (never `npx`) | `scripts/bundle-service.sh`, `scripts/deploy-keepalive.sh` | `npx` downloading and running a package from the registry when the local one is missing |
| `pnpm audit:prod` — fails on **high/critical** in production deps | `make supply-chain`, `make ci-full`, CI job `supply-chain` | Shipping a known-vulnerable runtime dependency |
| **gitleaks**, `pnpm secrets:scan` — every commit on every branch + the working tree | `make supply-chain`, `make ci-full`, CI job `supply-chain` | A credential committed anywhere in history |
| **File guard**, `pnpm guard:files` | `make lint` (so also the pre-push hook), CI, and every build/deploy script | See below |
| **Dependabot** — npm, github-actions, terraform, docker-compose, gradle; weekly; minor+patch grouped; 3–14 day cooldown | `.github/dependabot.yml` | Dependencies going stale until a CVE forces a rushed upgrade |
| **GitHub Actions pinned to commit SHAs** (tag in a trailing comment); Supabase CLI and gitleaks pinned by version, gitleaks by sha256 | `.github/workflows/*.yml` | A moved or hijacked tag (tj-actions/changed-files, 2025) |
| Gradle distribution pinned (`distributionSha256Sum`), wrapper jar pinned in the guard | `clients/mobile/android/gradle/wrapper/` | A swapped Gradle wrapper or distribution |

### The file guard (`scripts/guard-files.sh`)

Offline, `bash` + `grep` + `unzip`, under a second.

- **Repository** (no arguments): no server-side script anywhere (`.php`, `.phtml`, `.phar`, `.jsp`,
  `.asp(x)`, `.cgi`, `.pl`, `.shtml`, `.htaccess`, …); no `<?php` / `<%@` markup in any source
  file; executables (`.sh`, `.jar`, `.exe`, `.so`, `.bat`, …) and the executable bit only under
  `scripts/`, `.githooks/` and the Gradle wrapper; the Gradle wrapper jar matches Gradle's
  published checksum.
- **A static build** (`guard-files.sh clients/web/dist`): only static asset types; nothing
  executable; no `eval(`, `new Function(`, `child_process`; no SVG with `<script>` or an `on…=`
  handler. Runs in `deploy-web.sh`, `deploy-admin.sh` and `mobile/build-web.sh` **before** the
  sync to S3.
- **A Lambda zip** (`guard-files.sh dist/lambda/<fn>/function.zip`): exactly one entry,
  `index.mjs`, with no `eval(`, `new Function(` or `child_process`. Runs inside
  `bundle-service.sh`, so every deploy path (local or CI) passes through it.

Baseline (2026-10-27): both client bundles and all eight Lambda bundles contain none of those
patterns, so the guard has no exceptions. If a legitimate dependency ever needs one, add the
narrowest exception in the script with a comment saying why — never widen a whole rule.

### Uploads

User files never reach a server that could execute them: presigned POST straight to S3 with a
server-chosen key (`uploads/<userId>/<uuid>`, `avatars/…/<uuid>.<ext>`), an exact `Content-Type`
condition from a short allow-list (PNG/JPEG/WebP/GIF, MP4, PDF; avatars PNG/JPEG/WebP), a
`content-length-range`, 5-minute expiry, and a re-check of what S3 actually stored before any
row references it. S3 and CloudFront serve bytes; nothing interprets them. `verify` also refuses
any key whose name after the caller's prefix is not one plain segment, so `..`, `/` or an
encoded byte never reaches S3 or a signed URL.

## Running it

```bash
make lint            # includes the repository file guard (pre-push runs this)
make supply-chain    # guard + prod audit + gitleaks over all history
make ci-full         # everything, including supply-chain
pnpm secrets:scan --staged   # only staged changes, before a commit
```

gitleaks is a free binary: `brew install gitleaks`. Findings print **redacted** (file, line,
commit, rule). If one is real: rotate it in SSM first, then remove it from git — the old value is
in history forever, so rotation is the fix, not the rewrite. Known-public values (the Supabase
CLI's local demo anon key, test placeholders) are allowlisted one value at a time in
`.gitleaks.toml`; never allowlist a path or a rule.

## Adding a dependency that has a build script

`pnpm add <pkg>` fails under `strictDepBuilds` with "Ignored build scripts: <pkg>". Then:

1. Read the script: `pnpm view <pkg> scripts`, and the file it runs in
   `node_modules/.pnpm/<pkg>@<v>/node_modules/<pkg>/`. Ask: does the package work without it?
   Many only download an optional prebuilt binary or print a banner.
2. Works without it → add it to `ignoredBuiltDependencies` in `pnpm-workspace.yaml` with a
   one-line reason. The script never runs.
3. Truly needs it (a native binary, like `esbuild`) → add it to `onlyBuiltDependencies` with a
   one-line reason. Its script will run on every machine and in CI from now on — that is the
   trust you are granting.
4. Commit `package.json`, `pnpm-lock.yaml` and `pnpm-workspace.yaml` together.

## Bypassing the release-age gate (urgent patch)

`minimumReleaseAge` hides any version younger than 24 h. To take a security fix released today:

```yaml
# pnpm-workspace.yaml — temporary, remove once the version is a day old
minimumReleaseAgeExclude:
  - follow-redirects@1.16.2   # GHSA-xxxx, released <date>; remove after <date+1>
```

Exclude **the exact version**, not the package name — a name would also admit the next hijacked
release. Then `pnpm install`, commit, and remove the line in a follow-up. For a transitive fix,
add a floor under `overrides` (as `follow-redirects: '>=1.16.1'` is today) instead of bumping
the parent.

## Accepted advisories

`pnpm audit` ignores only what is listed under `auditConfig.ignoreGhsas` in
`pnpm-workspace.yaml`, each with a reason and a review date. Today:

- **GHSA-mrhx-c7xc-m3w5** (zod < 4.6.6, memory exhaustion on oversized constrained collections).
  No 3.x fix; zod 4 is a migration across every service. Bounded by API Gateway's payload limit.
  Review by 2026-12-31.

Dev-only advisories (vitest 2 / tinypool / vite / happy-dom / body-parser via express in the
dev server) do not ship to Lambda or the browser and do not fail the gate. Dependabot will
propose the bumps.

## Not done here, and why

| | |
|---|---|
| GitHub secret scanning / push protection | Paid ("Secret Protection") on a private repo. gitleaks covers it. |
| Dependabot alerts + security updates | A repository setting, not a file — currently **off**. Turn on in Settings → Code security (free). |
| CI enforcement | GitHub Actions is billing-blocked (AGENTS.md); the CI job is written and dormant. The local gates (`make lint` via pre-push, `make ci-full`) are what runs today. Whether Dependabot's own jobs run while Actions is blocked is unverified. |
| `X-Content-Type-Options: nosniff` / `Content-Security-Policy: sandbox` on `/uploads/*` and `/avatars/*` | Media is served from the app's own origin; a response-headers policy on those CloudFront behaviours would stop any browser sniffing an upload into active content. Terraform change — needs a reviewed plan/apply. |
