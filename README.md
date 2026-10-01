# ott-chat

An OTT messaging system modelled on Zalo — coursework for **Software Architecture**
(HK1 2026–2027, class MH_CO5185_LOP_1, HCMUT).

**Agents and contributors start at [`AGENTS.md`](AGENTS.md).**

## What this is

A real-time messenger: accounts and contacts, one-to-one and group chat, five content types
(`text`, `image`, `video`, `document`, reactions), and activity statistics.

Six services on nine Lambda functions, an event bus of three events, one shared PostgreSQL
database with per-service schemas, and a React client shipped both as a web app and as a
packaged desktop app.

## Documentation

| | |
|---|---|
| [`AGENTS.md`](AGENTS.md) | entry point — hard rules, stack, layout, how work is driven |
| [`docs/requirements.md`](docs/requirements.md) | the brief, FR/NFR, traceability matrix |
| [`docs/architecture.md`](docs/architecture.md) | the system as built |
| [`terraform/draw.drawio`](terraform/draw.drawio) | editable AWS cloud architecture diagram |
| [`docs/decisions.md`](docs/decisions.md) | why — D-01 … D-99 |
| [`docs/ADR/`](docs/ADR/) | six construction records: layout · runtime · CI/CD · local dev · testing · packaging |
| [`docs/course/`](docs/course/) | course material, and the map from concepts to this system |
| [`docs/roadmap.md`](docs/roadmap.md) | nine weekly releases, open questions |
| [`docs/ops/`](docs/ops/) | AWS account, and how development is driven through Servant |

## Cloud architecture

![OTT Chat AWS cloud architecture](terraform/draw.png)

[Edit the Draw.io source](terraform/draw.drawio).

## Getting started

Requires **Node 22** (`.nvmrc`), Docker, and the Supabase CLI.

```bash
make              # list every target
make install      # corepack enable pnpm && pnpm install
make dev-up       # Supabase + LocalStack — dependencies only, the app runs on the host
make ci           # the gate a pull request must pass
```

`make ci` runs types, eslint, formatting, **the five architecture rules**
([ADR-001](docs/ADR/ADR-001-codebase-architecture.md)) and the tests. CI runs the same command,
so green locally means green in the pipeline.

## Status

Architecture settled and the toolchain is in place; **no application code yet**.
Release #1 is the first deployment.
