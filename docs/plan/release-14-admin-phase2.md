# Plan — Release #14: web-admin phase 2 (D-126)

## 0. Seam (T0, on `main`)

| Piece | Where |
|---|---|
| `identity.admin_audit` migration | `supabase/migrations/20261003020000_identity_admin_audit.sql` |
| `AdminUserDto`, `AdminUserPageDto`, `AdminLockRequest` | `services/identity/contract/api/admin.ts` |
| `ModerationEntryDto`, `ModerationPageDto` | `services/chat/contract/api/admin.ts` |
| route stubs: identity `GET /admin/users`, `POST /admin/users/:userId/lock` and `/unlock`; chat `GET /admin/moderation` | `handlers/admin-users.ts` (identity), `handlers/admin-moderation.ts` (chat) |

## 1. Tickets

| # | Ticket | Owns |
|---|---|---|
| **S3** | **Identity accounts.** `GET /admin/users`: auth.users joined with identity.profiles and identity.admins, newest first, keyset cursor, optional `q` over email or display name (accent-insensitive, the same unaccent approach as D-123 if available, else `ilike`), `lockedUntil` from `banned_until` (null when it is in the past). `POST /admin/users/:userId/lock` and `/unlock`: refuse yourself or an admin (409), 404 for an unknown user, set or clear `auth.users.banned_until`, and insert into `identity.admin_audit` in one transaction. Everything goes through `authenticateAdmin`. Unit and integration tests, including that a locked user's password grant fails against local GoTrue if that is reachable from the integration suite (otherwise assert the column). | `services/identity` |
| **S4** | **Chat moderation log.** An `IsAdmin` adapter over external `identity.admins` (explicit column names). `GET /admin/moderation`: moderation retractions only, newest first, keyset cursor, joined to the sender's profile and the conversation's name. Wire `isAdmin` into ChatDeps (Lambda entrypoint and dev-server). Terraform: chat's `route_keys` gains `"ANY /api/v1/admin/moderation"`. Unit and integration tests, including that a sender's own retraction is excluded and that a non-admin gets 403. | `services/chat`, `services.tf` (chat block) |
| **A2** | **Admin UI.** Two new nav entries, keeping Dashboard and Users as they are. **Accounts**: search box, a table (name, email, created, status: active/locked/deleted/admin), Lock (with an optional reason and a confirm) and Unlock, disabled for admins and yourself, "Load more". **Moderation**: a log table (time, sender, conversation, reason, original text), "Load more". en + vi, loading, empty and error states, real and mock services, unit tests. | `clients/admin/**` |

## 2. Done means

1. An admin finds a user by part of the email or name (accents ignored), locks them with a reason, and that user can no longer sign in. Unlock restores sign-in. Each action shows up in `identity.admin_audit`.
2. Locking yourself or another admin is refused (409), and the UI never offers it.
3. The moderation log lists exactly the moderation retractions (never a sender's own), newest first, with the original text, and pages correctly.
4. A non-admin gets 403 on all four routes, and 401 without a token.
5. `make ci` is green and the QA baseline holds.
