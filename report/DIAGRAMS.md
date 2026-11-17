# Diagram plan (varied types, one house style)

House style: `scripts/servant_kit/kit.py` look (typed boxes, legend, take-away line, grayscale-readable). But each TYPE uses its standard notation, so figures are not all the same box-and-arrow picture. Research: `qa/diagram-research.md`.

| # | Diagram | Notation | Chapter |
|---|---|---|---|
| 1 | C4 level 1 Context (actors, external systems) | C4 | 1 or 3 |
| 2 | C4 level 2 Container (3 clients, 7 services, DB per service, SNS/SQS, WS, S3/CloudFront) | C4 | 3 |
| 3 | C4 level 3 Component for chat only | C4 | 4 |
| 4 | Deployment diagram (Lambda, API GW, DB, CDN, Terraform, Actions) | UML deployment | 9 |
| 5 | CI/CD pipeline, weekly release, rollback | pipeline | 9 |
| 6 | Sequence: send message (ack, outbox, seq, idempotency) | UML sequence, lifelines | 5 |
| 7 | One sequence per other flow (sign-up, realtime, delta sync, receipts, media, moderation, analytics, AI, reply) | UML sequence | 5 |
| 8 | Event flow: MessageSent -> SNS -> SQS consumers, DLQ, redrive | event flow / event storming | 5 or 8 |
| 9 | State: message status; WebSocket connection lifecycle | UML state | 5 |
| 10 | ER diagram per service schema (dashed logical refs, no FKs) | ERD | 4 |
| 11 | Logical class diagram of the domain | UML class | 4 |
| 12 | Layer/dependency diagram handler -> usecase -> repository (DIP) | module/layers | 6 |
| 13 | Generated coupling chart (Ca, Ce, instability) + dependency graph | chart/graph from script | 7 |
| 14 | Characteristics: target vs measured; trade-off table-figure | chart | 2, 13 |
| 15 | User story map by actor, requirement -> service trace | story map | 2 |
| 16 | User flows and screen map: web, admin, Android | user flow | 12 |
| 17 | WebSocket reconnect and seq resync (fallacies 1, 5) | UML sequence | 8 |
| 18 | Security layers, auth path | layered | 11 |
| 19 | Cost chart ($0, free-tier headroom) | chart | 11 |
| 20 | Allocation view: team to module | allocation | 1 |
| 21 | Test pyramid / test surfaces | pyramid | 10 |

Tables (not diagrams): ADR index, 8 fallacies, Clean Architecture audit. Skip C4 level 4.
