# Architecture Decision Records

Six records, one per construction topic. Each states the context, the decision, what it costs,
what was rejected, and which course concept it belongs to.

These are the **architecture decisions** dimension of Ch1 §1.2 — hard rules that constrain
construction, as distinct from design principles, which are guidelines. Adding an exception to
one is a **variance** and must be visible in a pull request.

| ADR | Topic | Decision in one line | Ids |
|---|---|---|---|
| [001](./ADR-001-codebase-architecture.md) | Codebase architecture | Screaming at the top, Clean inside, closed Layers within — all three, at three levels | D-58…D-67 |
| [002](./ADR-002-runtime-language.md) | Runtime language | TypeScript, not a compiled runtime — the concurrency argument failed an audit | D-68, D-69 |
| [003](./ADR-003-cicd-and-iac.md) | CI/CD and IaC | Terraform owns infrastructure only; trunk-based, tag-driven prod, affected-only deploy | D-70…D-82, D-93 |
| [004](./ADR-004-local-development.md) | Local development | Dependencies in Docker, application on the host; real Supabase, scoped LocalStack | D-83…D-88 |
| [005](./ADR-005-testing.md) | Testing | One Playwright suite, two targets; the smoke test *is* the e2e suite | D-89…D-92 |
| [006](./ADR-006-app-packaging.md) | App packaging | Tauri desktop only, built locally first | D-94…D-97 |
| [007](./ADR-007-frontend-architecture.md) | Frontend architecture | Thin view everywhere except `chat`, which gets a pure `model/`; Query for what we ask for, Zustand for what is pushed | D-106…D-109 |

The system-level decisions that precede these — architectural style, compute, data, events,
security — are recorded as **D-01 … D-57** and **D-98** in
[`../decisions.md`](../decisions.md).

## Two records worth reading for their reversals

- **ADR-002** documents a decision accepted and reversed within a single day. Go was chosen
  partly for its concurrency model; auditing all nine functions showed every concurrent
  operation is I/O-bound, where an event loop and lightweight threads perform identically.
- **ADR-001** rejects spec-first OpenAPI after reading a production codebase that hand-writes
  its client types and uses OpenAPI only to generate documentation.

Ch1's First Law says everything in architecture is a trade-off, and that an architect who
believes they have found one without a trade-off has merely not identified it yet. A reversal
recorded with both sides is what that looks like in practice.
