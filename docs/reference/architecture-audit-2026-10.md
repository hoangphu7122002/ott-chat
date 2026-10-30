# Architecture audit — October 2026

Requested in the SDH group on 24/10/2026: audit the whole codebase for patterns, architecture and
anti-patterns, and find anything that does not meet the lecturer's requirements, so the lead can
plan enhancements. Tracked as issue #172.

Scope of this pass: the hard rules in [`AGENTS.md`](../../AGENTS.md) (checked mechanically) and the
course metrics the report is graded on (coupling and stability, see
[`course/MAPPING.md`](../course/MAPPING.md)). Not yet done: connascence classification and a
requirement-by-requirement gap check.

## 1. Rules that hold

Checked with grep under `bash` (see finding 4 for why not `zsh`).

| Rule | Result |
| --- | --- |
| 5 — client talks to Supabase for Auth only | no `.from` / `.rpc` / `.storage` / `.channel` call in `clients/` |
| 6 — no foreign keys | none in any migration (one hit is a comment saying so) |
| 7 — `TEXT`, no `CHECK` | no `VARCHAR`, no `CHECK` |
| 8 — initialise outside the handler | no pool or client built inside an entrypoint handler |
| 9 — idempotent SQS consumers with `batchItemFailures` | every `sqs/lambda.ts` delegates to `main.ts`, which holds both, in all five consuming services |
| 11 — order is `seq` from the database | `chat.messages.seq` is a Postgres sequence assigned at INSERT |
| 17 — dependencies point inward | no `../` import; `application` and `domain` import neither `platform` nor `adapters`; `make lint-arch-verify` and `make ci` pass |

## 2. Stability and coupling (Stable Dependencies Principle)

Instability `I = Ce / (Ca + Ce)`, from `depcruise --output-type metrics`. A layer should depend only on
layers at least as stable as itself.

| Layer | analytics | chat | identity | moderation | notification | realtime |
| --- | --- | --- | --- | --- | --- | --- |
| domain | 0% | 11% | 14% | 0% | 20% | 0% |
| application | 56% | 69% | 63% | 50% | 58% | 71% |
| adapters | 92% | 89% | 92% | 78% | 87% | 86% |
| entrypoints | 100% | 100% | 100% | 100% | 100% | 100% |

Shared code: `kernel` I = 0% with 183 afferent edges and no efferent ones; `platform` I = 18%
(`platform/src/postgres` 7%, `platform/src/http` 19%).

1. In every service, instability rises from domain to application to adapters to entrypoints.
2. That is the order the Stable Dependencies Principle asks for, and the order Clean Architecture
   draws as concentric rings.
3. The rule-17 gate and the numbers agree, so the layering is real and not only declared.
4. `kernel` is the most depended-on module (Ca = 183) and the most stable (I = 0%), which is the
   right place for it; see finding 5 about how thinly it is tested.

Size and fan-out concentrate in `chat`: `chat/internal` has 99 modules; `chat/internal/adapters` has
Ce = 198 and `chat/internal/application` Ce = 108, against 21 and 25 for `analytics`. It is the hot
path, so that is expected, but it is the first place to look for a Single Responsibility split.

## 3. Findings

1. **Rule 7, `deleted_at`.** In `services/analytics/db/migrations/20261029000000_analytics_baseline.sql`,
   `analytics.daily_active_users`, `daily_conversation_activity`, `daily_reactions` and
   `daily_user_activity` have no `deleted_at`, though rule 7 says every table has one. Either record
   why pre-aggregated snapshots are exempt (D-47) or add the column.
2. **Rule 15, table in `public`.** The same migration creates `public.processed_events`. The rule says
   tables never go in `public` (PostgREST exposes it, D-64 and D-65) and that the shared ledger lives in
   `platform/db/migrations`. It also lacks `deleted_at`. Confirm ownership and exposure, then move it or
   record the exception.
3. **Baseline migrations are raw `pg_dump` output** (`Owner: -`), not written in the repo's
   `<timestamp>_<owner>_<what>.sql` style. Likely part of the database-split experiment; confirm before
   treating them as final.
4. **A grep check can pass for the wrong reason.** Run under `zsh`, the rule greps matched nothing
   because the shell rejected the unmatched `--include=` globs, which reads as "zero violations". Any
   automation of these checks must run under `bash` (`scripts/` is already `.sh`).
5. **`kernel/` has one test file** although every service imports it (Ca = 183).
6. **`AGENTS.md` rule 14 is stale.** It says `contract/` is still empty; `chat/contract` has 18 files,
   `identity/contract` 9, `analytics` and `moderation` 1 each. `notification` and `realtime` have none.
7. **`AGENTS.md` and `.claude/settings.json` disagree.** The text says the harness asks before
   `git push` and `gh pr create`; `settings.json` lists both under `allow`. Move them to `ask`.
8. **The email rule exists in three places** (identity domain, web client, admin client) since the auth
   rework (#170). Each copy points at the others. To be folded into R01 (#85).

## 4. Not yet audited

- Connascence classification between modules (course requirement).
- Rule 12, membership reads in the chat adapters (only the use-case side was sampled).
- Failure-path coverage in `chat`.
- The 8 fallacies of distributed computing against the current deployment.
- Review by the second auditor.
