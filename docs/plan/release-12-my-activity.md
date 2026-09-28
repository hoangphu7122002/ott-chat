# Plan — Release #12: my activity (D-124)

**Why.** `/statistics` shows system-wide figures only (D-118). Users want their own.

## 0. Seam (T0, on `main`)

| Piece | Where |
|---|---|
| `MyActivityDto` | `services/analytics/contract/api/statistics.ts` |
| route `GET /analytics/me` → 501 stub | `services/analytics/internal/adapters/inbound/http/{routes.ts, handlers/me.ts}` |
| `AnalyticsService.getMyActivity(days)`: interface, real, mock | `clients/web/src/modules/analytics/services/` |
| i18n prefix `stats.me.*` reserved for W1 | `shared/i18n/en.ts`, `vi.ts` |

The API Gateway already routes `ANY /api/v1/analytics/{proxy+}`, so there is no Terraform change and no migration.

## 1. Tickets

| # | Ticket | Owns |
|---|---|---|
| **S1** | **Server.** `StatisticsReader.myActivity(userId, range)` plus its Postgres adapter (only `where user_id = $caller`), an application use case, and the `handlers/me.ts` handler (`withCaller` → `caller.userId`; parse the range like the other routes). Unit tests for the handler (401 without a token, range validation, any `userId` in the query is ignored) and an integration test against real Postgres: two users' rows, and each sees only their own; the kinds order and `reaction` equals `reactions_given`; `activeDays` counts days with messages or reactions. | `services/analytics` (ports, application, store adapter, `handlers/me.ts`, tests) |
| **W1** | **Client.** A tab switch on the statistics page: "System" `/statistics` (unchanged) · "Mine" `/statistics/me`, both deep-linkable, Back works. "Mine" shows tiles (messages sent, reactions given, active days), a messages-per-day line chart (gaps filled), and the distribution by kind. Reuse `StatTile`, `LineChart`, `BarChart`, `RangePicker`. Loading, empty ("No activity in this period") and error states. Cached through the persisted TanStack query like the other statistics (T4, D-119), and cleared on sign-out. en + vi. | `clients/web/src/modules/analytics/{pages,hooks,components}`, the route in `routes/`, `stats.me.*` keys |

## 2. Done means (checked by evaluators)

1. A user who sends N messages (including k images) and gives r reactions today sees exactly those numbers on `/statistics/me`, after the analytics consumer runs. A second user's activity never shows up in the first user's figures.
2. `GET /analytics/me?userId=<other>` still answers with the caller's own figures. There is no way to read another user's figures.
3. `/statistics` still shows the system-wide figures, and every existing stats spec passes.
4. Tabs deep-link, reload and Back work. English and Vietnamese. Empty, loading and error states are shown truthfully.
5. After signing out and signing in as another user, the second user never sees the first user's "Mine" figures (D-119).
6. `make ci` is green and `make test-e2e-qa` holds its baseline.
