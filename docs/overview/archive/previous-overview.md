> Archived guide. Start with the [consolidated overview](../README.md). Claims below reflect the original review and may describe older code.

# Project overview

Reviewed on 2026-09-27 against commit `77be9af`. This guide describes the checked-out source. Deployment status and test results have not been independently verified.

## 1. Read in this order

| File | What you will learn |
| --- | --- |
| [This overview](previous-overview.md) | Purpose, scope, implementation status, and repository map |
| [Visual guide](visual-guide.md) | Diagrams of the stack, local/cloud environments, user journeys, messaging, media, data, and releases |
| [Architecture walkthrough](architecture.md) | Service responsibilities, data ownership, and request flows |
| [Development guide](development.md) | Setup, checks, and where to start reading code |
| [Review findings](review-findings.md) | Prioritized issues, evidence, and suggested verification |

## 2. What the project does

OTT Chat is a Zalo-inspired messaging application for HCMUT Software Architecture coursework. Users have profiles and contacts, open direct or group conversations, send messages and attachments, react to messages, and view activity statistics.

The stack is TypeScript, Node.js 22, React 19, Vite, Tailwind, Supabase Auth and PostgreSQL, AWS Lambda, API Gateway, DynamoDB, SNS/SQS, S3, and CloudFront. Terraform describes cloud infrastructure; pnpm manages the workspace.

## 3. What is present

“Present” means implementation exists in this checkout; it does not mean a feature passed runtime verification during this review.

| Area | Source status |
| --- | --- |
| Identity | Profile reads/updates, user search, and directed contacts |
| Conversations | Direct/group creation, membership management, ownership transfer, and history |
| Messaging | HTTP send, database-assigned sequence, retry key, and WebSocket delivery |
| Media | Upload/view URL handlers, S3 verification, and client attachment handling |
| Reactions and read state | API handlers, application logic, and client hooks/components |
| Presence | Connection heartbeats and presence reads |
| Moderation | Synchronous content policy and asynchronous retraction consumer |
| Notifications | Event consumer and persisted notification records; no standalone inbox UI found |
| Analytics | Event rollups, six HTTP read endpoints, and statistics page |
| Typing | Protocol references exist; roadmap explicitly records the feature as cut |
| Desktop packaging | Planned; no Tauri application scaffold found in the tracked file inventory |

The [roadmap](../../roadmap.md) records releases 1–8 as deployed and release 9 as the freeze/report phase. Treat that as repository documentation, not a deployment check performed here.

## 4. Repository map

| Directory | Responsibility |
| --- | --- |
| [services](../../../services) | Six service implementations and their tests |
| [clients/web](../../../clients/web) | React application, feature modules, state, API adapters |
| [kernel](../../../kernel) | Shared results, errors, clock, and ID utilities |
| [platform](../../../platform) | HTTP, authentication, PostgreSQL, configuration, logging |
| [supabase/migrations](../../../supabase/migrations) | Ordered SQL migrations; source of schema changes |
| [tools/dev-server](../../../tools/dev-server) | Local transport/composition for running the application |
| [terraform](../../../terraform) | Infrastructure modules and development environment |
| [scripts](../../../scripts) | Setup, bundling, deployment, and smoke checks |
| [tests/e2e](../../../tests/e2e) | Playwright browser flow |
| [docs](../..) | Requirements, decisions, course mapping, plans, and operations |

## 5. Main assessment

1. The project has substantial application code, shared contracts, explicit service boundaries, and tests at several levels.
2. The highest-priority issues found are session cache isolation, retry effects on analytics, and incomplete retraction propagation.
3. Existing introductory documents lag behind the implementation. Use this guide alongside source files when preparing the final report.

For authoritative vocabulary and requirements, read [GLOSSARY.md](../../../GLOSSARY.md), [requirements](../../requirements.md), and [AGENTS.md](../../../AGENTS.md). For coursework framing, use [course mapping](../../course/MAPPING.md), while checking its implementation claims against current code.
