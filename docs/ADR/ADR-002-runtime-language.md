# ADR-002 — Runtime language: TypeScript, not a compiled runtime

**Status:** Accepted · 2026-09-21 · **Topic:** B-2 · **Decision ids:** D-68, D-69
**Supersedes:** D-12 (Go), accepted and reversed the same day
**Decision log:** [`../decisions.md`](../decisions.md)

## Context
Go had been chosen for two reasons: cold start (~15 ms against ~150 ms for Node on the same
handler) and its concurrency model. The second reason was never audited.

Auditing where concurrency actually occurs across all nine functions:

| Function | Concurrency | Scale |
|---|---|---|
| `chat-ws` send | fan-out to N connections | 50-member group ≈ 100 calls × ~3 ms → 300 ms sequential, ~15 ms parallel. **On the hot path** |
| 3 SQS consumers | a batch of up to 10 | ~100 ms → ~15 ms |
| `analytics-query` | 3 aggregate queries | small |
| the other five | none | — |

**Every one is I/O-bound.** There is no CPU-bound work anywhere: thumbnails are generated
client-side and transcoding is out of scope. Lightweight threads win on parallel CPU work and
on making blocking APIs readable; an event loop handles I/O concurrency equally well.

Separately, the decision to hand-write client types (ADR-001) removed the code generation that
had been assumed to bridge frontend and backend — which made a second language cost more, not
less.

## Decision
**TypeScript on Node.js 22**, arm64, bundled with esbuild. Cold start is handled by free means
only: small bundle, arm64, 1024 MB memory, and a scheduled warmer for `chat-ws`.

## Consequences
**Positive.** One language across the repository. API types are defined once in the owning
service's `contract/api/` and **imported** by the frontend, so the compiler prevents drift.
`shared/kernel` becomes genuinely isomorphic — the error shape, `Result` and IDs are the same
code on both sides. One linter, one test runner, one toolchain. And `nodejs` is on the brief's
own suggested list, removing one deviation to justify.

**Negative.** ~135 ms more cold start on the message-send path. NFR-1 is a **p50** target and
is met warm (~55–80 ms), so this is a p99 problem and a first-click-of-the-demo problem, not a
requirement failure. The architecture characteristics rating for *performance* was lowered from
★★★★☆ to ★★★☆☆ to reflect it. A bundler returns to the toolchain.

## Alternatives considered
| | Why rejected |
|---|---|
| Go | The concurrency argument does not apply to an all-I/O workload; the type contract with the frontend is paid on every change, cold start only on a cold start |
| Go for `chat-ws` only, TypeScript elsewhere | Incoherent: the hot path is exactly where frontend type sharing matters most, because the WebSocket message shapes change most often |
| Java / Spring Boot | 3–10 s cold start, directly in the send path |

## Course mapping
Ch1 **Second Law — WHY over HOW** · Ch3 §3.2 *"programmers know the benefits of everything and
the trade-offs of nothing"* · Ch1 First Law: a decision accepted and reversed within a day,
recorded with both sides, is the honest form of this.
