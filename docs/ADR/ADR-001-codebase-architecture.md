# ADR-001 — Codebase architecture: Screaming + Clean + Layered

**Status:** Accepted · 2026-09-21 · **Topic:** B-1 · **Decision ids:** D-58…D-67
**Decision log:** [`../decisions.md`](../decisions.md)

## Context
Six services and nine deployment units, built by 3–4 people in nine weeks in one repository.
Three styles were on the table — Screaming Architecture, Layered Architecture and Clean
Architecture — and the initial framing treated them as alternatives.

Two production codebases were read as evidence: `service-poc` (~50 domain modules, Kotlin,
one deployable) and `GMCO` (Lambda + Supabase, Python — the closest match to our stack).

## Decision
**All three, at three different levels**, because they sit on two different axes:

| Level | Style |
|---|---|
| Top-level folders | **Screaming** — `services/chat`, `services/identity`; never `controllers/` |
| Inside a service | **Clean** — every dependency points inward |
| Inside a service | **Layered, closed** — `inbound → application → outbound`, no skipping |

```
services/chat/
├─ contract/          PUBLIC — event schemas, api types, service.json
├─ entrypoints/       one folder per deployed function
├─ internal/          PRIVATE
│   ├─ domain/          entities; imports only the standard library
│   ├─ application/     use cases + the PORT interfaces
│   └─ adapters/        inbound/ (http, ws) · outbound/ (postgres, dynamodb, events)
└─ tests/             unit/ · integration/
shared/
├─ kernel/            pure, no I/O — application may import
└─ platform/          touches the outside world — adapters only
```

Supporting decisions:
- **Ports are declared in `application/`, never beside their implementations** (D-62). This is
  what makes the dependency arrow point inward and is the whole of Dependency Inversion.
- **`shared/` admits only what has no business meaning** (D-63). Test: *if a businessperson
  could have an opinion about it, it does not belong.* Split by ring (D-67) so `application`
  cannot reach a logger, a JWKS client or environment variables.
- **Event schemas live in the publisher's `contract/events/`** (D-61) — whoever publishes an
  event owns its shape, and the dependency is one-way: `analytics → chat/contract`.
- **One build unit; boundaries enforced by a private region plus lint rules in CI** (D-66).
- **No spec-first OpenAPI**; client types are hand-written and Swagger UI is generated from
  code for documentation and manual testing (D-58, D-60).
- **Migrations in one timestamped folder; tables in per-service schemas, not `public`**
  (D-64, D-65) — Supabase exposes `public` through PostgREST, so a private schema enforces the
  no-direct-client-access rule structurally rather than through RLS.

## The five rules CI enforces
1. `domain` imports nothing but the standard library
2. `application` never imports `adapters`
3. `adapters` never import each other
4. No service touches another service's `internal/`
5. `application` never imports `shared/platform`

## Consequences
**Positive.** The metrics fall where Ch3 says they should: `shared/kernel` and `domain` at
`I ≈ 0` (stable), `adapters` at `I ≈ 1` (unstable — *correct*, because nothing depends on a
detail). Tests live outside `internal/`, so the five rules need **no exemption for test files**.
Local development becomes a different composition root rather than a parallel implementation.

**Negative.** A violation is caught by CI two minutes after pushing rather than instantly by a
compiler. Mapping DTOs to domain types at the boundary is boilerplate nobody enjoys — it is the
price of the dependency rule.

## Alternatives considered
| | Why rejected |
|---|---|
| Boundaries enforced by the build system (`service-poc`'s `module-api/-core/-impl`, ~150 modules) | It exists there because everything deploys as one process, so compile time is the only boundary available. We already have six services and nine functions as physical boundaries. Its cost — updating six places per contract change — lands in weeks 5–8 |
| Layered at the top level (`controllers/`, `services/`, `models/`) | Ch4 slide 24: technically partitioned, domains spread across layers, hostile to domain-driven design |
| Spec-first OpenAPI with generated clients | `service-poc` hand-writes its frontend types and uses OpenAPI only for documentation. The generation machinery pays for itself once a packaged app that cannot be force-updated exists — deferred until then |
| Manifest-driven Terraform (`for_each` over `service.json`) | None of the three reference projects does it; see ADR-003 |

## Course mapping
Ch2 **DIP** (ports in `application`) · Ch2 **SRP → Axis of Change → architectural boundaries** ·
Ch2 **ISP** (narrow ports per consumer) · Ch2 **OCP** (a new event consumer requires no change
to the publisher) · Ch3 cohesion, `Ca`/`Ce`, instability, distance from the main sequence ·
Ch4 §4.3 closed layers and layers of isolation · Ch1 "independent of frameworks / UI / database"
· Ch1 **architecture decision vs variance** — adding a lint exception is visible in the pull request.
