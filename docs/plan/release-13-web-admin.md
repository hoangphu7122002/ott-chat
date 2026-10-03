# Plan — Release #13: web-admin, minimal (D-125)

**Why.** The system-wide statistics belong to an admin (UC-11, A4), not to every user. The user web keeps only "Mine". The structure follows banhloc-be-anh's `clients/admin`.

## 0. Seam (T0, on `main`)

| Piece | Where |
|---|---|
| `identity.admins` migration | `supabase/migrations/20261003010000_identity_admins.sql` |
| `authenticateAdmin` + `IsAdmin` | `platform/src/http/authenticate-admin.ts` |
| `AdminMeDto` | `services/identity/contract/api/admin.ts` |
| `AdminUserActivityDto`, `…PageDto` | `services/analytics/contract/api/statistics.ts` |
| route stubs: identity `GET /admin/me`, analytics `GET /admin/by-user` | `handlers/admin.ts` in each service |

## 1. Tickets

| # | Ticket | Owns |
|---|---|---|
| **S1** | **Identity admin.** An `AdminDirectory` port with a Postgres adapter (`identity.admins where deleted_at is null`), wired into identity's deps in the Lambda entrypoint and the dev-server. `GET /admin/me` → `AdminMeDto` (display name from the profile) through `authenticateAdmin`. A platform unit test for `authenticateAdmin` (401 / 403 / ok / an isAdmin error). The Terraform route `ANY /api/v1/admin/{proxy+}` → identity (`terraform/live/dev/services.tf`, identity only). The local seed makes `an@example.com` an admin (`supabase/seed.sql`). | `services/identity`, `platform/tests`, `services.tf` (identity block), `seed.sql` |
| **S2** | **Analytics admin.** An `IsAdmin` adapter over `identity.admins` as an external table. Gate the six system routes with `authenticateAdmin`, so a non-admin gets 403. `GET /admin/by-user`: the reader joins `daily_user_activity` with the external `identity.profiles` (add `display_name` and `email` to its external declaration); busiest first, keyset cursor, `limit` 1–100. Unit tests and an integration test (ordering, paging, range, isolation of non-admins). | `services/analytics` |
| **W2** | **User web: Mine only.** Remove the System tab and the system page from `clients/web`. `/statistics` renders Mine, and `/statistics/me` redirects there so old links still work. Remove the six system methods from `AnalyticsService` (interface, real, mock) and their hooks, and drop i18n keys only where nothing uses them. Update the unit tests. | `clients/web/src/modules/analytics`, `routes/` |
| **A1** | **`clients/admin` app.** Package `@ott/admin`, Vite on `VITE_PORT` (default 5174) with a `/api` proxy to `VITE_API_TARGET`. Supabase sign-in only. A guard calls `GET /admin/me`: a 403 shows "This account is not an admin" plus Sign out. Layout and nav: **Dashboard** (the six system figures, with charts copied from `clients/web/src/modules/analytics/components`, which is acceptable duplication for now) and **Users** (the by-user table with a range picker and paging). en + vi. Mock/real services as in the web. A tsconfig alias `@admin/*`, lint:arch coverage, a Makefile target `dev-admin`, and unit tests. | `clients/admin/**`, `tsconfig.base.json` (alias), lint config entries for admin, Makefile `dev-admin` |
| **I1** | **Infra + deploy.** A `module "admin_frontend"` (source `../../modules/frontend`) named `ott-admin-dev`, with bucket `ott-chat-admin-dev-<acct>`, the same `api_domain_name` and origin secret, and no media. Outputs for its domain, bucket and distribution id. `scripts/deploy-admin.sh`, mirroring `deploy-web.sh` and building `clients/admin`. Makefile `deploy-admin`. Run `terraform validate` and `fmt`, and **never** `apply`: main applies. | `terraform/live/dev/edge.tf` (new module block), `outputs.tf`, `scripts/deploy-admin.sh`, Makefile `deploy-admin` |

## 2. Done means (checked by evaluators)

1. An admin signs in to the admin app and sees the six system figures and the by-user table, with correct numbers and working paging and range.
2. A signed-in non-admin sees "not an admin" in the admin app. Their token gets 403 on all six system routes and on `/analytics/admin/by-user`, and 401 without a token.
3. The user web has no System tab, `/statistics` shows Mine, and `/statistics/me` still works.
4. Someone in `bbl_admin.admins` only is not an ott admin.
5. `make ci` is green. The QA baseline holds, with the stats-* specs moved to the admin's view.
