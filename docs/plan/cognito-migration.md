# Replacing Supabase with Amazon Cognito

Written for: the team, before anyone starts it.
**Status:** plan · **Date:** 2026-10-29 · **Feeds:**
[`architecture-vision.md`](./architecture-vision.md) Stage 1

The goal is to take the last single-instance, no-SLA component out of the
system. After D-129, Supabase holds only two things: **Auth** and the
**identity** schema. Both move. Supabase is then turned off.

---

## 1. Why

| | Supabase Free (today) | Cognito Essentials + Neon (target) |
|---|---|---|
| Within a region | one Postgres instance, no SLA | Cognito is a regional, multi-AZ service with a **99.9 % SLA**; identity's Neon storage is replicated across AZs |
| Across regions | none; replicas and PITR are paid (≈ $100/month), and Auth cannot use a replica | **Cognito multi-Region replication** (06/2026): credentials, configuration and federation sync to a standby pool in Sydney; Essentials add-on |
| Paused when idle | yes, after 7 days (keepalive Lambda) | no |
| JWT | ES256 + JWKS on the hosted project, HS256 locally | RS256 + JWKS everywhere |
| Cost at this scale | $0 | **≈ $0**: 10,000 MAU free on Essentials; replication $0.0045/MAU (≈ $0.05/month for 10 users, $4.50 for 1,000) |

The Stage 1 identity DR in the vision (hourly dump of `auth.users`, restore
into a standby Supabase project, re-sign-in after failover) becomes a managed
feature. **Signed-in users keep their passwords.**

### What it costs us

1. **Lock-in.** Cognito never exports password hashes. Leaving Cognito later
   means either everyone resets their password, or a migration trigger on the
   next provider. Supabase's hashes are portable bcrypt.
2. **No official local emulator** (§5).
3. **Email:** Cognito's built-in sender has a low daily cap. Production needs
   SES (a verified domain, then out of the sandbox).

We accept all three. The SLA, the replication and the end of the pause are
worth more here than portability.

---

## 2. What changes, mapped from the code

| Today (Supabase) | Where | Becomes |
|---|---|---|
| `supabase.auth.signInWithPassword` / `signUp` | `clients/web/src/modules/auth/*`, `clients/admin/src/modules/auth/*` | Cognito `InitiateAuth` / `SignUp` / `ConfirmSignUp` / `ForgotPassword` through `@aws-sdk/client-cognito-identity-provider` (no Amplify) |
| `POST /auth/v1/token?grant_type=…` | `clients/macos/…/SupabaseAuthAdapter.swift` | a `CognitoAuthAdapter` behind the same `AuthPort`: plain JSON calls to `cognito-idp.<region>.amazonaws.com` (`X-Amz-Target: AWSCognitoIdentityProviderService.InitiateAuth`), no SDK |
| Android | the web bundle | follows the web change; tokens in the Keystore (vision S7) |
| `verifyAccessToken`: Supabase issuer, HS256 secret or ES256 JWKS | `platform/src/jwt.ts`, `config.ts` | **a list of trusted issuers**, each with its JWKS URL; the user id comes from the **`uid` claim** (§3) |
| `handle_new_user` trigger on `auth.users` creates the profile | `supabase/migrations/…_identity_profiles.sql` | **just-in-time profile**: identity upserts the profile on the first authenticated call (`GET /me`) from the token's `uid` and `email`. No Cognito trigger needed, so it works the same locally and in the cloud |
| Lock = `auth.users.banned_until` (D-126) | `identity/…/admin-account-repository.ts` | `identity.account_locks (user_id, until)`; on lock, `AdminUserGlobalSignOut` + `AdminDisableUser`; a **pre-authentication trigger** refuses a locked user; access tokens shortened to 15 min, so an issued token outlives a lock by at most that |
| Admin list reads `auth.users.created_at` / last sign-in | same file | `identity.profiles.created_at` (already there); `last_sign_in_at` written by a post-authentication trigger, or dropped |
| identity schema in Supabase Postgres | `supabase/migrations/` | **Neon project `ott-identity-<env>`**, exactly as chat and analytics moved (D-129): `services/identity/db/migrations`, `cutover-identity.sh` |
| D-37 "the client talks to Supabase only to sign in" | ADR / decisions | "the client talks to **Cognito** only to sign in" |
| `keepalive` Lambda, `SUPABASE_*` env, `supabase start` | terraform, Makefile | removed |

---

## 3. The one design decision: user ids

Every table in every service keys users by the **Supabase UUID**:
`identity.profiles.id`, `chat.messages.sender_id`, `analytics.users.id`, and
so on. Cognito generates its own `sub` and does not let it be chosen.

**Decision: keep our ids, and carry them in a `uid` claim.**
- Each Cognito user gets `custom:uid` (immutable, read-only to the app
  client):
  - the Supabase UUID for a migrated user;
  - a fresh UUIDv7 for a new sign-up, set by a **pre-sign-up trigger**.
- A **pre-token-generation trigger** copies `custom:uid` into the **access
  token** as `uid`. Customising access tokens is an Essentials feature.
- `verifyAccessToken` returns `uid` as the user id. Nothing downstream changes.

The rejected alternative, re-keying every row to Cognito's `sub`, is a
multi-database data migration for no benefit.

---

## 4. Keeping passwords: lazy migration

Cognito cannot import password hashes. A CSV import forces every user to reset
their password.

The **migrate-user Lambda trigger** avoids that:
1. When a user who is not yet in the pool signs in, Cognito calls the trigger
   with the email and password.
2. The trigger (`services/identity/internal/entrypoints/cognito-migrate`)
   checks the password with **bcrypt against `auth.users.encrypted_password`**
   in Supabase. Reading the hash avoids Supabase's auth rate limits.
3. On success it returns the user's `email`, `email_verified=true` and
   `custom:uid`. Cognito creates the user with **the same password**.
4. The forgot-password flow goes through the same trigger, so a user who
   forgot their password is migrated too.

Constraints:
- The trigger only sees the password under the **`USER_PASSWORD_AUTH`** flow
  (over TLS). SRP is turned on only after the migration window closes.
- The trigger keeps firing for users who are not in the pool yet. Track
  migrated users, and **close the window** after N weeks. Anyone left gets
  `AdminCreateUser` plus a reset email. On dev, with ≈ 10 users, the window is
  one afternoon.

---

## 5. Local development

Cognito has no official emulator; LocalStack's is in the paid tier. Two
options:

| | A. A real dev user pool (`ott-chat-local`) ✅ | B. `cognito-local` in docker-compose |
|---|---|---|
| Fidelity | exact | partial (community emulator; trigger support incomplete) |
| Offline | no | yes |
| Cost | free (10,000 MAU) | free |
| Works because | the JIT profile (§2) needs no trigger to reach the laptop's database | — |

**Choose A.** The pre-sign-up and pre-token triggers are tiny and live in
AWS. The local identity database gets its profile through the JIT path,
exactly as in the cloud. Unit and integration tests already fake
`verifyAccessToken`, so they stay offline.

---

## 6. Phases

Each phase deploys on its own and can be rolled back.

| # | Phase | Rollback | Done when |
|---|---|---|---|
| **C1** | Terraform: Cognito user pool (Essentials, email sign-in, `custom:uid`, 15-min access tokens), public app client (`USER_PASSWORD_AUTH` + refresh), pre-sign-up and pre-token triggers, a dev pool for local. `platform/jwt.ts` accepts **both** issuers | remove the issuer | a Cognito token and a Supabase token both pass `verifyAccessToken`, each with the right `uid` |
| **C2** | identity code: JIT profile; `account_locks` + pre-authentication trigger; remove every read of `auth.*` | revert the code | `grep -r "auth\." services/identity` finds nothing; lock and unlock work with a Cognito token |
| **C3** | identity DB → Neon `ott-identity` (`service-migrate`, `cutover-identity.sh`, the same pause → copy → switch → resume as chat). The outbox relay moves with it | point `DATABASE_URL` back | identity writes land in Neon; the three smokes pass |
| **C4** | migrate-user trigger; **clients switch** to Cognito (web, admin, macOS, Android) | flip the client config back to Supabase (both issuers are still trusted) | the dev accounts sign in with their old passwords and appear in the pool |
| **C5** | close the migration window: bulk-create stragglers; turn on SRP; turn off `USER_PASSWORD_AUTH` | — | the pool's user count equals `identity.profiles` (live) |
| **C6** | **multi-Region replication** to Sydney (Essentials add-on); client auth config served from `/config.json` behind CloudFront, so a failover changes one file | turn the add-on off | a failover drill signs an existing user in against Sydney |
| **C7** | decommission Supabase: final dump to the Object-Locked backup bucket; remove the issuer, the `SUPABASE_*` env and `keepalive`; local dev drops `supabase start` (identity runs on the neon-local stand-in); update D-36/D-37/D-126, the ADRs and the skills | restore from the final dump | nothing in the repo or the account references Supabase; `make ci-full` is green |

C1–C3 are invisible to users. **C4 is the only user-facing switch**, and it is
reversible because both issuers stay trusted until C7.

---

## 7. Effect on the vision

- **Stage 1** gets simpler: the identity row in §4.2 of the vision becomes
  "Cognito replication (managed) + Neon dump", not "dump and restore a standby
  Supabase". The hourly dump of `auth.users` and the issuer-list workaround
  are no longer needed.
- **Stage 2's S2** (asymmetric JWT) is done by construction: Cognito signs
  with RS256 and publishes its JWKS.
- **Open question 1** of the vision (a free Supabase slot) disappears.

---

## 8. Risks and open questions

1. **Failover mechanics of the replica pool:** does the standby keep the same
   issuer and pool id, or must clients and services switch? Read the developer
   guide before C6. The `/config.json` and issuer-list design copes with
   either.
2. **Token customization tier:** pricing places access-token customization in
   Essentials. Confirm that the pre-token-generation trigger's
   `claimsToAddOrOverride` on access tokens works there.
3. **Email deliverability:** the default Cognito sender is for development.
   Production needs SES with a verified domain.
4. **Quotas:** Cognito API rate limits per category (sign-in, sign-up,
   admin). Generous at this scale; check `AdminListUsers` if the admin console
   paginates through Cognito.
5. **Lock latency:** an issued access token stays valid until it expires (at
   most 15 min). Accept it, or have services check `account_locks` on
   sensitive routes.

## Sources

- Pricing (tiers, 10,000 MAU free, Essentials $0.015/MAU, replication add-on
  $0.0045/MAU): https://aws.amazon.com/cognito/pricing/
- Multi-Region replication, 06/2026:
  https://aws.amazon.com/about-aws/whats-new/2026/06/amazon-cognito-multi-region/
- 99.9 % SLA:
  https://aws.amazon.com/about-aws/whats-new/2019/01/amazon-cognito-announces-99-9-service-level-agreement/
- Migrate-user trigger:
  https://docs.aws.amazon.com/cognito/latest/developerguide/user-pool-lambda-migrate-user.html
- Importing users (forces password reset):
  https://docs.aws.eu/cognito/latest/developerguide/cognito-user-pools-import-users.html
- Email limits and SES: https://docs.aws.amazon.com/cognito/latest/developerguide/user-pool-email.md
- Lessons from a production migration:
  https://engineering.tomtom.com/forgerock-migration-to-cognito/
