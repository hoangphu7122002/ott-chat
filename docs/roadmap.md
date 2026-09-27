# Roadmap — releases, open questions, next steps

## 1. Weekly release schedule

> **Live:** https://d1b74qyjybwwtc.cloudfront.net — releases #1–#8 are deployed
> and tagged. `git tag -l -n1` is the evidence the brief asks for.

| Week | Release | Content |
|---|---|---|
| 2–3 | **#1** ✅ `v1.0.0` — [record](plan/release-1-and-2-record.md) | ✅ git repo · ✅ `make ci` gate · ✅ Supabase dev + prod · Terraform bootstrap · CloudFront + S3 + API Gateway HTTP API + one hello Lambda (since deleted) → **a live public URL** |
| 4 | **#2** ✅ `v2.0.0` — [record](plan/release-1-and-2-record.md) | Supabase Auth wired · `identity` service: profile, search, contacts · OpenAPI + codegen pipeline |
| 5 | **#3** ✅ `v3.0.0` | `chat-http`: conversations, groups, membership, history — **planned: [`plan/release-3-chat-http.md`](plan/release-3-chat-http.md)** |
| 6 | **#4** ✅ `v4.0.0` | `chat-ws` + DynamoDB `connections` → 1-to-1 `text` chat in realtime — **planned: [`plan/release-4-realtime.md`](plan/release-4-realtime.md)** |
| 7 | **#5** ✅ `v5.0.0` | SNS + 4 SQS + DLQs · `notification` · `analytics` intake · `moderation` · `realtime` (fan-out's new home, T7 — restores what T1 took off the send path) — **planned: [`plan/release-5-events.md`](plan/release-5-events.md)** |
| 8 | **#6** ✅ `v6.0.0` | `media`: image/video/document · presigned POST straight to S3 · CloudFront signed viewing (D-50, D-117) · client-side `<canvas>` poster — **planned: [`plan/release-6-media.md`](plan/release-6-media.md)** · eleven defects, all of them between layers: **[F-16](ops/servant-findings.md)** |
| 9 | **#7** ✅ `v7.0.0` | `emotion`: reactions · delivery/read state · presence — **planned + report: [`plan/release-7-signals.md`](plan/release-7-signals.md)** · typing shipped the day after the tag — it was **cut on a misreading** of chat-ws's IAM ([F-18](ops/servant-findings.md)) · zero migrations, one Terraform line · found **132 tests no gate had ever run** (#24) |
| 10 | **#8** ✅ `v8.0.0` | `analytics` gets an HTTP entrypoint beside its SQS one (not a second `analytics-query` service — [`plan/release-8-statistics.md`](plan/release-8-statistics.md) §1) → **activity statistics** — **planned: [`plan/release-8-statistics.md`](plan/release-8-statistics.md)** · proven on the deployed stack by `scripts/smoke-statistics.sh` · two defects found by the first real query, neither caused by this release: **[F-18, F-19](ops/servant-findings.md)** |
| 11 | **#9** ← next | Freeze · test · write the report · submit |

Tauri/Capacitor packaging is **not** on the critical path — build it after week 8 if time allows. The web app is the weekly-release evidence.

### Suggested split

| Role | Owns |
|---|---|
| Lead / Infra | Terraform, CI/CD, `docs/` and ADRs, PR review |
| BE-1 | identity + media |
| BE-2 | chat (http + ws) — the hot path |
| BE-3 / FE | notification, analytics, moderation + the React app |

---

---

## 1b. Scope not taken

What a Zalo-class messenger has that this does not, weighed by whether closing the
gap changes the architecture: [`reference/feature-gaps.md`](reference/feature-gaps.md).

The one that matters most is §7 — **end-to-end encryption is a fork in the road,
not a feature.** Server-side moderation (FR-7) and content analytics (FR-6.3) are
both graded requirements and both need the server to read message bodies, so this
project chooses against E2EE. Building those components *is* that choice, whether
or not anyone writes it down. This writes it down.

## 1c. Compute, later

How the microservice structure survives a move off Lambda, what each option costs,
and why the answer today is "do not move":
[`plan/compute-migration.md`](plan/compute-migration.md).

The short version: the service boundaries do not depend on compute — rule 6 and
`tools/dev-server` are what keep that true rather than hoped for — so the move is
an entrypoint change everywhere except the WebSocket, where a container holds the
socket in its own memory and needs cross-instance routing that API Gateway does
for free today.

## 2. Open questions — ask the lecturer

| # | Question | Why it matters | Answer |
|---|---|---|---|
| 1 | Which **patterns** does the course teach? | §6 must use the course's own vocabulary | ✅ **Answered from the slides** (`docs/course/slide/`, analysed 2026-09-21): Richards & Ford + Robert Martin. SOLID, cohesion/coupling/connascence with metrics, the 8 fallacies, architecture styles. See [`course/`](./course/) |
| 2 | Does **`emotion`** mean reactions, or emoji as content? | We do both (FR-5.1 + FR-5.5), so the risk is low | *(none yet)* |
| 3 | How deep does **"activity statistics"** go? | decides whether FR-6 is light or substantial | *(none yet)* |
| 4 | Is technology outside the suggested list acceptable? | PostgreSQL and Supabase sit outside it; the runtime (`nodejs`) does not. [`course/MAPPING.md`](./course/MAPPING.md) §12 has the prepared answers | *(none yet)* |
| 5 | Has the group been registered (week 2)? | the only unrecoverable deadline | *(none yet)* |
| 6 | **Which architecture characteristics should this project prioritise?** | Ch1 calls them the success criteria; confirming makes MAPPING §1 authoritative | *(none yet)* |

Java was confirmed **not** mandatory — that question is closed.

---

---

## 3. Next steps

> **Both Servant prerequisites are met** ([`ops/servant.md`](./ops/servant.md)): the repository
> is at `hoangphu7122002/ott-chat`, and `make ci` is the deterministic gate.
>
> **And one constraint** ([`ops/aws-account.md`](./ops/aws-account.md)): ott-chat shares AWS
> account `810412312423` with older projects, so **prefix every resource `ott-`** and give
> Terraform its own state bucket. The account is also past its 12-month free tier, which makes
> the running cost ~$0.10–1.00/month rather than exactly $0.


1. Ask the lecturer questions 3, 5, 6 and 7 above — **6 is now the highest-value one**
3. Create the Supabase project (region Singapore) and the AWS account
4. Release #1: Terraform bootstrap + CloudFront + API Gateway HTTP API + one Lambda
5. Stand up the OpenAPI pipeline **before the second service exists** — otherwise services drift and nobody goes back to fix them

---

---

## 4. Construction backlog — **closed**

All six construction topics were settled on 2026-09-21 and written up as [ADRs](./ADR/).
Kept here as the record of the order in which they were resolved.

| # | Topic | Depends on | Note |
|---|---|---|---|
| ~~**B-1**~~ | **Codebase architecture** | — | ✅ **Settled 2026-09-21 — see §16** |
| ~~**B-2**~~ | **Runtime language** | B-1 | ✅ **Settled 2026-09-21 — TypeScript (D-68). See §17** |
| ~~**B-3**~~ | **CI/CD and IaC** | B-1 | ✅ **Settled 2026-09-21 — see §18** |
| ~~**B-4**~~ | **Local development** | B-1, B-3 | ✅ **Settled 2026-09-21 — see §19** |
| ~~**B-5**~~ | **Testing** | B-1, B-4 | ✅ **Settled 2026-09-21 — see §20** |
| ~~**B-6**~~ | **App packaging** | mostly independent | ✅ **Settled 2026-09-21 — Tauri desktop only, see §22** |

---
