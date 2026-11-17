# Diagram types for SA course report

Sources: C4 consensus (L1/L2 cover most; L3 only when valuable; L4 rarely, use IDE/ER/UML) - https://spin.atomicobject.com/c4-diagrams-systems-architecture/ , https://s.visual-paradigm.com/guide/the-complete-guide-to-the-c4-model-for-software-architecture/ , https://archman.dev/docs/documentation-and-modeling/views-and-viewpoints/c4-model-context-container-component-code (c4model.com not returned directly).
Views and Beyond: 3 viewtypes Module / C&C / Allocation (deployment, install, work-assignment) - https://www.pearson.com/en-us/subject-catalog/p/Clements-Documenting-Software-Architectures-Views-and-Beyond-2nd-Edition/P200000000186/
Course projects commonly require component + deployment views, sequence diagrams for key use cases, state diagram, change analysis; ADR less consistent - https://cs.uwaterloo.ca/~rtholmes/teaching/2011fall/cs446/slides/Deliverable4.pdf , https://courses.cs.washington.edu/courses/cse403/15sp/hw/project-design.html , https://www.cs.cornell.edu/courses/cs5150/2022sp/projects/report-2.html , https://aserg.codeberg.page/shu-dev-process/en/modelling/design/architecture-overview
Richards/Ford: structure + characteristics + decisions + principles; least-worst; ATAM/CBAM - https://nealford.com/downloads/SAFund-2day.pdf
Event storming for event-driven design - https://aws.amazon.com/blogs/compute/operating-lambda-understanding-event-driven-architecture-part-1

Local: brief req 6 = "present solutions taught in course" (R&F + R.Martin). MAPPING.md wants: class (logical), deployment, ERD per schema (dashed, no FKs), sequence UC-01, AsyncAPI for WS+events, coupling/cohesion numbers, 8-fallacies table, Clean Arch audit table.
Existing in docs/2026-11-15: 01-module-views.md, 02-component-and-connector-views.md, 03-allocation-views.md, README.md, dirs per service (ai analytics chat identity moderation notification realtime).

## Per type: purpose | grading proof | format
- C4 L1 Context | scope, actors, externals (Supabase, FCM) | req 1-3 framing | PNG/SVG from Mermaid/Structurizr
- C4 L2 Container | 9 deploy units, DBs, queues | Ch1 structure, style=service-based | same
- C4 L3 Component | one service layered handler>usecase>repo | SOLID/DIP (Ch2) | 1 per key service only
- C4 L4 | skip; use class diagram of domain only
- UML sequence | UC-01 send, WS reconnect, outbox | Ch4 fallacies, latency, idempotency | Mermaid/PlantUML
- UML component | = module view; deps inward | coupling/DIP | 
- UML deployment | AWS/Supabase/CF nodes, Terraform, Actions | req 5 weekly cloud release | 
- UML class | domain model | SRP/LSP | logical only
- UML state | message status (sent/delivered/read), WS connection | correctness | small
- Activity | optional
- User story map / user flow | actors A1-A5, UX flow | req 1-3, Ch12 | wireframe-ish flow
- Event flow / storming | MessageSent -> SNS -> SQS consumers, DLQ | async, OCP, BASE | swimlane/flow
- ER per schema | data ownership, dashed logical refs | data integrity trade-off | 1/schema
- Characteristics vs trade-off | radar/table targets vs measured | First Law, least-worst | chart/table
- Dependency graph | coupling/stability metrics, Ce/Ca/I | Ch3 numbers | generated (dependency-cruiser/madge)
- Views and Beyond | module/C&C/allocation structure of docs | already built | use as skeleton
- ADR | decision table D-xx | Ch1 decisions, variance | table, not diagram
