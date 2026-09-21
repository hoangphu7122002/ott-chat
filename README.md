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
| [`docs/decisions.md`](docs/decisions.md) | why — D-01 … D-99 |
| [`docs/ADR/`](docs/ADR/) | six construction records: layout · runtime · CI/CD · local dev · testing · packaging |
| [`docs/course/`](docs/course/) | course material, and the map from concepts to this system |
| [`docs/roadmap.md`](docs/roadmap.md) | nine weekly releases, open questions |
| [`docs/ops/`](docs/ops/) | AWS account, and how development is driven through Servant |

## Status

Architecture settled; **no application code yet**. Release #1 is the first deployment.
