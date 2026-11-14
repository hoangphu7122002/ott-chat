# Architecture audit — October 2026

Requested in the SDH group on 24/10/2026: audit the whole codebase for patterns, architecture and
anti-patterns, and find anything that does not meet the lecturer's requirements, so the lead can
plan enhancements. Tracked as issue #172.

Scope of this pass: the hard rules in [`AGENTS.md`](../../AGENTS.md) (checked mechanically) and the
course metrics the report is graded on (coupling and stability, see
[`course/MAPPING.md`](../course/MAPPING.md)), then connascence and the fallacies of distributed
computing where the code shows evidence, and a mechanical requirement trace (finding 11). Not yet done:
a behavioural check that each traced requirement meets its acceptance column, and the second auditor's
review.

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

9. **Rule 12 and D-49 conflict with D-129.** Membership is clean: `chat` reads only
   `chat.conversation_members`, which it owns. But two other authorisation decisions read copies that
   identity feeds through an SQS consumer: `IsAdmin` reads `chat.users.is_admin`, and `blockedBetween` reads
   `chat.blocks`. D-129 states the cost itself: "a block takes effect in chat that long after it is made —
   accepted", about a minute. So the system accepts eventually consistent authorisation data in two places
   while rule 12 and D-49 say it never does, and `AGENTS.md` was not amended. A revoked admin keeps admin
   routes for up to that minute. Either state the exception and its bound in rule 12, or have revocation
   bypass the copy.
10. **Test coverage in `chat`, by direct naming.** Of 31 use cases, six are named by no test:
    `commit-group-change`, `head-seq`, `publish-message-sent`, `record-directory-event`,
    `refuse-across-block` and `require-group-owner`. Most are exercised through their callers (the
    directory consumer has unit and integration tests). One is not confirmed: no unit test sends a message
    across a block, so the block refusal in `send-message` is not shown by a unit test; integration cover
    was not established. `read-presence` and `record-heartbeat` have no failure-path assertion.

11. **Requirement trace.** Of the 52 requirement ids in `docs/requirements.md`, 49 appear in code or
    tests, or in commit messages. Three appear nowhere: **FR-1.4** change password
    (Should), **FR-1.7** password reset by email (Should) and FR-8.3 email for offline recipients
    (Could). A search by behaviour, not id, found no `resetPasswordForEmail`, no password update call and
    no forgot-password page in `clients/` or `services/`. The table marks FR-1.4 and FR-1.7 "Supabase", and
    FR-1.7 as "it now comes for free", but Supabase supplies the mechanism, not the screens, so a user
    cannot reset a forgotten password today. Four more ids (FR-5.1, FR-5.3, FR-5.7, FR-6.2) are in code
    but never cited in a commit message, which weakens the traceability the report relies on.

## 4. Connascence

Classified by the course's scale, from the strongest (hardest to change) to the weakest.

| Instance | Kind | Strength and reach |
| --- | --- | --- |
| The email rule in identity, web and admin | algorithm | three copies must change together; comments cross-reference them, nothing enforces it. Reach: 3 packages |
| `chat.users` and `chat.blocks` against identity's profiles and blocks | value / timing | the copy must equal the source, up to about a minute late (D-129). Reach: 2 services |
| Event payloads between services | type | held in each service's `contract/`, imported by the consumer, so a shape change fails to compile; this is the weak, good form |
| Migrations "written twice" until a service is cut over (D-129) | algorithm | `make neon-schema-diff` proves the two agree; enforced, not hoped for |
| `kernel` types used by every service | type | the weakest form, at the widest reach; acceptable because `kernel` is pure and stable (I = 0%) |

1. The strongest remaining coupling is the email rule: connascence of algorithm, unenforced.
2. The widest is the data copies, which trade connascence of value across a boundary for the removal of
   cross-schema reads, the decision D-129 records.
3. Folding the email rule into the shared client package (R01, #85) removes the second.

## 5. Distributed-computing fallacies, where the code shows evidence

| Fallacy | Evidence |
| --- | --- |
| The network is reliable | transactional outbox with at-least-once delivery and newest-wins snapshots (D-130); consumers return `batchItemFailures` |
| Latency is zero | copies are about a minute behind and the decision says so (D-129, finding 9) |
| Bandwidth is infinite | events carry the message and the member list; D-129 notes the 256 KB SNS limit as the bound |
| Transport cost is zero | Neon free tier gives 100 compute-hours a month per project; exhausting it suspends that database (D-129) |

The other four (the network is secure, topology does not change, there is one administrator, the network is
homogeneous) were not examined in this pass.

## 6. Not yet audited

- The four fallacies listed above.
- Integration cover of the block refusal (finding 10).
- Whether each traced requirement meets its acceptance column; the trace shows only that it is mentioned.
- Review by the second auditor.
