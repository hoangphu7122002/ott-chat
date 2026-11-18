# ott-chat — slide brief for Claude Design

> Claude Design cannot read my laptop. **Attach the PNGs in `images/`** (drag into chat), then paste the Brief and the slides.

## Brief

- **Deck:** "ott-chat — a serverless, event-driven chat system". 18 slides, 16:9, English. Course MH_CO5185 Software Architecture, HCMUT.
- **Audience:** lecturer + classmates, ~15 minutes, I talk over every slide, live demo on slides 9–10.
- **Goal:** show the architecture decisions and trade-offs, demo what exists today, and walk through the main software-defined flows.
- **Look:** academic, calm, light background, one accent colour, clean sans-serif (IBM Plex Sans), serif titles. No stock photos. Diagrams on white cards, never cropped (`contain`).
- **Rules:** one idea per slide, max ~6 short lines, prefer diagrams and tables. Speaker notes under every slide = rehearsal notes (what to say, ~40 s each, what to click).

## Images (`images/`)

| File | Slide |
|---|---|
| `fig-ch01-context.png` | 3 |
| `fig-ch02-ranking.png` | 4 |
| `fig-ch03-container.png` | 5 |
| `fig-ch03-four-dimensions.png` | 6 |
| `fig-ch04-partition.png` | 7 |
| `fig-ch04-outbox.png` | 7 (small) / 8 |
| `fig-ch06-layers.png` | 8 |
| `fig-ch07-instability.png` | 8 (small) |
| `fig-ch05-signup-signin.png` | 11 |
| `fig-ch05-send-message.png` | 12 |
| `fig-ch05-realtime.png` | 13 |
| `fig-ch05-read-receipts.png` | 14 |
| `fig-ch05-media-upload.png` | 15 |
| `fig-ch05-moderation-retract.png` | 16 |
| `fig-ch05-ai-translate-summarise.png` | 16 (small) |
| `fig-ch08-fallacy-map.png` | 17 |
| `fig-ch09-deployment.png` | 5/17 |
| `fig-ch09-pipeline.png` | 17 |
| `fig-ch02-latency.png` | 18 |
| `fig-ch13-scorecard.png` | 18 |

---

## Slides

### 1 · Title
ott-chat · Serverless event-driven chat · Software Architecture (MH_CO5185) · team names/IDs: TODO · supervisor Phat T. Tran-Truong
*Notes:* 15 s. "Chat app on AWS Lambda. I show decisions, a demo, and the flows."

### 2 · What we built and why architecture
Statement: **"Zero-dollar budget, weekly releases, 7 services: the architecture is the answer to those constraints."** Three chips: serverless · event-driven · dev-only environment.
*Notes:* Constraints first. Budget forces Lambda scale-to-zero; weekly releases force small services and CI/CD.

### 3 · System context (C4 L1)
Image `fig-ch01-context`. Short: web, admin, Android → ott-chat → AWS.
*Notes:* Who uses it, what is outside the boundary.

### 4 · Architecture characteristics, ranked
Image `fig-ch02-ranking`. Caption: top characteristics drive every decision.
*Notes:* Name top 3 and the one we sacrificed (latency/cold start for $0).

### 5 · Containers (C4 L2) + deployment
Image `fig-ch03-container` (and `fig-ch09-deployment` as inset).
*Notes:* 7 services, Postgres per service, WebSocket gateway, outbox between services.

### 6 · Four views of one system
Image `fig-ch03-four-dimensions`.
*Notes:* Module, C&C, allocation, data. Each answers a different question.

### 7 · Domain partitioning + data ownership
Images `fig-ch04-partition`, small `fig-ch04-outbox`. 
*Notes:* Partitioned by domain, not by technical layer. Each service owns its tables; cross-service only by events (outbox). Trade-off: eventual consistency.

### 8 · Design principles and coupling, measured
Images `fig-ch06-layers`, small `fig-ch07-instability`. Table: 0 forbidden imports, instability rises domain→entrypoints in all 7 services.
*Notes:* Clean architecture rings enforced by dependency-cruiser. Honest finding: chat↔identity import each other's contract (a cycle).

### 9 · Demo 1 — web chat (live)
No image; screenshot placeholder. Steps: sign in → open conversation → send message → see it arrive in 2nd window → typing indicator.
*Notes:* https://chat.phufamily.com. Two browser windows side by side. Backup: screenshots. Only show features on main.

### 10 · Demo 2 — admin console (live)
Steps: admin sign-in → statistics → moderation list (read-only API).
*Notes:* https://admin.chat.phufamily.com. Credentials: ask Phu, never on slide. Say: approve/reject is client-side only today.

### 11 · Flow 1 — sign-up / sign-in
Image `fig-ch05-signup-signin`.
*Notes:* Sequence diagram. Identity service issues token; events go via outbox.

### 12 · Flow 2 — send a message
Image `fig-ch05-send-message`.
*Notes:* HTTP POST, ack after INSERT (D-07), then fan-out. Unique client_msg_id → duplicate-free.

### 13 · Flow 3 — real-time delivery
Image `fig-ch05-realtime`.
*Notes:* Gateway holds sockets; `MessageSent` published inline, best-effort (D-130) — a known dual write.

### 14 · Flow 4 — read receipts and typing
Image `fig-ch05-read-receipts`.
*Notes:* Be honest: server does not yet emit ReadFrame on main; typing works (~0.4 s).

### 15 · Flow 5 — media upload
Image `fig-ch05-media-upload`.
*Notes:* Presigned S3 URL, client uploads direct, Lambda not in the data path.

### 16 · Flow 6 — moderation and AI
Images `fig-ch05-moderation-retract`, small `fig-ch05-ai-translate-summarise`.
*Notes:* Event-driven side flows. AI provider returned 503 in QA; say so.

### 17 · Distributed concerns and delivery
Images `fig-ch08-fallacy-map`, `fig-ch09-pipeline`.
*Notes:* 8 fallacies mapped to what we did. GitHub Actions with OIDC, 19 successful deploys, rollback checks skipped in CI (finding).

### 18 · Evaluation and limits
Images `fig-ch13-scorecard`, `fig-ch02-latency`. Facts: QA 18 Nov: delivery, order, duplicate-free pass; NFR-1 (200 ms) **not met** (570–600 ms end to end); read receipts and presence fail.
*Notes:* Close with trade-offs accepted. Questions.
