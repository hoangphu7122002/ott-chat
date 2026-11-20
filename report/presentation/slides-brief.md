# ott-chat deck v4: slide brief (60 slides, 4 speakers)

Build: `python3 build_pdf.py` (from `report/presentation`) reads `deck/deck.json` order, `deck/slides/*.html`, `deck/deck.css`, writes `slides.pdf`. Style: white, red/purple/orange accents, Noto Sans, bottom takeaway strip. Speaker notes are in `<aside>` (stripped from the PDF); they begin with a plain cue such as "Phu. 50 s." and carry the "if asked" detail.

## Names on slides

Names appear only on slide 01 (group list) and slide 02 (the four parts with who presents). No content slide carries a speaker chip; section titles carry no names.

## Speakers and slides

| Speaker | Slides | Topics |
|---|---|---|
| Neutral (Phu speaks) | 01-02 | title with nav chips, roadmap and the "why" constraints |
| Phu | 03-15 | context + containers, AWS architecture (full slide), three views, style, seven security layers, hardening, trust path, secrets and limits, latency dashboard and changes, where the time goes, availability (AWS HA full slide), failure modes |
| Cac | 16-33 | 75 requirements, then one system-design slide per feature (sign-in and identity, contacts and groups, send and order, real-time delivery, receipts and presence, media and content, calls, delta sync), each paired with the real screens; then the codebase tour, part 1: layers of a service, patterns, request path and add an endpoint, tests |
| Thong | 34-45 | codebase tour, part 2: the monorepo, how services stay independent, dependency rules; then system designs: AI (+ guard), analytics and statistics, moderation and admin review, deletion saga, each paired with the real screens |
| Huy | 46-60 | deployment, ownership, CI/CD, outbox and queues, fallacies, backups, cost, design principles, quality dashboard, tests and QA, demo, scorecard, targets vs measured, roadmap, Q&A |

## Slide order

| # | id |
|---|---|
| 01 | title |
| 02 | roadmap |
| 03 | containers |
| 04 | aws-arch |
| 05 | views |
| 06 | style |
| 07 | layers |
| 08 | hardening |
| 09 | trust |
| 10 | guards |
| 11 | latency-dashboard |
| 12 | latency-gains |
| 13 | latency-path |
| 14 | aws-ha |
| 15 | ha-failure |
| 16 | requirements |
| 17 | design-auth |
| 18 | ui-signin |
| 19 | contacts-groups |
| 20 | ui-contacts-profile |
| 21 | design-send |
| 22 | design-realtime |
| 23 | design-receipts |
| 24 | ui-receipts |
| 25 | design-media |
| 26 | ui-thread |
| 27 | design-calls |
| 28 | ui-calls |
| 29 | design-sync |
| 30 | tour-shape |
| 31 | tour-patterns |
| 32 | tour-request |
| 33 | tour-tests |
| 34 | tour-monorepo |
| 35 | tour-independence |
| 36 | tour-rules |
| 37 | design-ai |
| 38 | ui-ai |
| 39 | ai-guard |
| 40 | design-analytics |
| 41 | stats |
| 42 | ui-stats |
| 43 | design-moderation |
| 44 | ui-moderation |
| 45 | design-saga |
| 46 | deployment |
| 47 | ownership |
| 48 | cicd |
| 49 | outbox-queues |
| 50 | fallacies |
| 51 | backups |
| 52 | cost |
| 53 | modularity |
| 54 | quality |
| 55 | tests-qa |
| 56 | demo |
| 57 | scorecard |
| 58 | summary |
| 59 | roadmap |
| 60 | questions |

## Policy for slide faces (2026-11-20)

Slides show strengths and measured results. Anything not yet at its target is shown as a goal or as a next step (dashed, neutral wording) and the honest detail lives in the speaker notes under "If asked". Nothing false is stated: a claim that cannot be shown positively and truthfully is left out of the slide. Limits are collected on one Roadmap slide (53).

## Measured on 2026-11-20 (by the lead)

AWS bill (Cost Explorer, unblended): Sep $1.17, Oct $1.43, Nov 1-20 $1.03. Edge latency by curl, 20 samples: /v1/health p50 96 ms, p90 140, min 89, max 234; web index p50 105, p90 152, max 1.10 s.

## Screenshots

`images/ui-*.png` are 1600x900 captures of the real web client and admin console running locally (own API on port 3700, web 5700, admin 5701) with a private analytics database and chat database, demo accounts and generated demo data. Crops used on slides: `*-crop.png` (sign-in), `*-pane.png` (thread pane), the `ui-receipt-*` strips. AI screens use canned AI responses (no provider key locally), as tests/e2e/ai-features.spec.ts does. Receipts: delivered and read are driven through the API; live push needs the cloud socket.

No standalone sequence-diagram slides remain: each feature is a system-design slide (owner, components, data, events, decision and trade-off).
