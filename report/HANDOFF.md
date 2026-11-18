# Handoff: report and slides for the Software Architecture project

Written 2026-11-18 by the development session. A separate Claude session owns the **report** and the **slides** from here. The development session keeps building and deploying the system and will not touch `report/` or the slides.

## Decisions already made (by the user)

- Language: **English** for the report and the slides.
- Report format and workflow: **the same as Triton** (`~/Triton/report`, itself copied from the servant-thesis reports): LaTeX (XeLaTeX, latexmk, biblatex, BK report class), one file per chapter in `chapters/`, `make pdf`, `make overleaf`, `\fig`/`\todofig`/`\todo` macros, `STATUS.md` with one row per chapter, per-chapter fact-check files in `qa/`, one agent (worktree) per chapter, then an audit pass. Read `~/Triton/report/README.md`, `STATUS.md` and `STYLE.md` first and copy their rules (no number without a source, every concept defined before use, figures introduced in the text, ASCII source).
- The team works on it too (the course requires 3-4 members and a task-allocation table): keep chapters independent so people can take one each, and keep `STATUS.md` honest.
- Emphasis: the course is about **software architecture** and the project has many **software-defined flows**. The report is long and detailed. The slides are short and show: the architecture, a demo of the features that exist, and an explanation of the flows.
- Slides: build them with **Claude Design** (the Artifact tool, `action: quickstart`, intent `design` or `slides`; no logo, name or mascot of any company). Do not use Momos branding.

## What exists already in this branch (`docs/report`)

`report/` scaffold copied from Triton and adapted: `main.tex`, `Makefile`, `common/` (class, macros, abbreviations, `references.bib` with the two course books), 13 chapter stubs, `abstract.tex`, `appendix.tex`. Not compiled yet: run `make -C report pdf` (xelatex, latexmk and biber are in `~/bin`) and fix whatever the stubs break. `.gitignore` already excludes `report/build/` and the draft PDF/zip.

## Proposed chapters (change freely)

1 Introduction, brief, team and task-allocation table (requirement 7)
2 Requirements and architecture characteristics (FR/NFR, the "-ilities", drivers)
3 Architecture overview: style, views, decisions (service-based/serverless, four dimensions)
4 Services, domain partitioning, data ownership (database per service, outbox)
5 **Software-defined flows** (the long chapter: sign-up, send message with outbox and fan-out, real-time delivery over WebSocket, delta sync, read receipts, media upload, moderation retract, analytics idempotency, AI translate/summarise, reply)
6 Design principles: SOLID and clean architecture in the code
7 Modularity metrics: cohesion, coupling, connascence (measured numbers; write scripts, keep them in the repo)
8 Distributed concerns: the 8 fallacies, logging, transactions, contracts
9 Delivery: Terraform, GitHub Actions OIDC, weekly releases, rollback, dev-only environment (D-141)
10 Testing and QA (test surfaces, the 2026-11-17 QA report and what it found and fixed)
11 Security and cost (NFR-16 at $0, IAM fences, secrets in SSM)
12 Clients and UX (web, admin, Android; responsive, theme)
13 Evaluation, discussion, limitations, future work (architecture-vision, Cognito plan, ECS only on measured triggers)

## Where the facts are (read these; cite them, do not invent)

- Brief and grading: `docs/requirements.md` section 0; `docs/course/README.md` and **`docs/course/MAPPING.md`** (maps the course vocabulary to ott-chat: what the marks sit on). Course chapters: `docs/course/ch1..ch4-*.md`, slides in `docs/course/slide/*.pdf`. The graded vocabulary is Richards & Ford and Martin: characteristics, decisions, trade-offs, SOLID, cohesion/coupling/connascence with numbers, the 8 fallacies, styles, domain partitioning.
- Architecture: `docs/architecture.md`, `docs/decisions.md` (D-numbers; cite them), `docs/ADR/`, `docs/2026-11-15/` (module, component-and-connector and allocation views, per service), `docs/plan/architecture-vision.md`, `docs/plan/cognito-migration.md`, `docs/reference/` (data model, architecture audit 2026-10, feature gaps), `GLOSSARY.md`, `AGENTS.md`.
- Flows: per-service docs in `docs/2026-11-15/<service>/`, the code in `services/*` and `platform/`, tests in `services/*/tests` and `tests/e2e`.
- QA: `/Users/hoangphu/Downloads/ott-chat-qa-report-2026-11-17.html` (33 pass, 3 partial, 4 fail, 4 unchecked on 2026-11-17; the three code bugs are fixed and deployed).
- Process evidence for requirement 4/5 (requirement, design, code, test, deploy, weekly releases): git history, GitHub Actions runs, `.agent/` (release and QA boards), `docs/roadmap.md`.
- Live system (dev only): web https://chat.phufamily.com, admin https://admin.chat.phufamily.com (demo admin `admin.demo@phufamily.com`, password kept outside git in the development session's scratchpad: ask the user), Android debug APK at `~/Downloads/ott-chat-debug.apk`.

## Slides: shape

Short deck, three parts: (1) architecture: context, the views from `docs/2026-11-15`, the key decisions and trade-offs; (2) demo of the features that exist (account, 1-to-1 and group chat, five content types, reactions, reply, statistics in admin, moderation, AI translate/summarise, responsive web/tablet/Android), with screenshots or a recorded run taken from the live dev stack; (3) the flows, one sequence diagram per flow with a sentence on why it is built that way. Rehearsal notes per slide.

## State of development (so the report does not describe things that are not there)

Being built right now on separate branches, not yet merged: UI theme (Zalo-like, dark mode), chat-thread UX (jump to latest, drafts, attachment chips), lists/skeleton/offline banner, forms and profile, admin tables/moderation, reply to a message, extra chat features (forward, pin, mention: whichever lands), plus a QA run of the unchecked requirements. Check `git log origin/main` and `STATUS` of those branches before writing about any of them; describe only what is on `main`.

## Rules to keep

Git identity `hoangphu7122002`; never put `phu.nguyen@momos.com` in a commit; commit trailer `Co-Authored-By: <model> <noreply@anthropic.com>`; never read or print `.env`; do not touch `/momos-servant/*`; never put secrets in the report, the slides or git. No logo or brand of any company.

## Paste this into the new session

> Work in the worktree `/Users/hoangphu/Downloads/ott-chat-report` (branch `docs/report`). Read `report/HANDOFF.md`, then `~/Triton/report/{README,STATUS,STYLE}.md`. Build the English LaTeX report for the Software Architecture project chapter by chapter (one agent per chapter, fact-check each against the repo, keep `STATUS.md`), emphasising architecture and the software-defined flows; then make the short slide deck with Claude Design (architecture, feature demo, flows). Do not touch code outside `report/` and the slides.
