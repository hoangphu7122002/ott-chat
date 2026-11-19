# ott-chat deck v3: slide brief (54 slides, 4 speakers)

Build: `python3 build_pdf.py` (from `report/presentation`) reads `deck/deck.json` order, `deck/slides/*.html`, `deck/deck.css`, writes `slides.pdf`. Style: white, red/purple/orange accents, Noto Sans, bottom takeaway strip. Speaker notes are in `<aside>` (stripped from the PDF); they begin with a plain cue such as "Phu. 50 s." and carry the "if asked" detail.

## Names on slides

Names appear only on slide 01 (group list) and slide 02 (the four parts with who presents). No content slide carries a speaker chip; section titles carry no names.

## Speakers and slides

| Speaker | Slides | Topics |
|---|---|---|
| Neutral (Phu speaks) | 01-02 | title with nav chips, roadmap and the "why" constraints |
| Phu | 03-15 | context + containers, AWS architecture (full slide), three views, style, seven security layers, hardening since 18 Nov, trust path, secrets and limits, latency dashboard, latency changes, where the time goes, availability (AWS HA full slide), failure modes |
| Cac | 16-29 | 75 requirements, sign-in flow + screens, contacts and groups + screens, send, realtime, receipts + Sent/Delivered/Seen screens, content and media + thread screens, calls + call screens, delta sync |
| Thong | 30-39 | AI flow + screens, AI guard, analytics, statistics + admin dashboard screens, moderation, retraction and review + admin screens, deletion saga |
| Huy | 40-54 | deployment, ownership, CI/CD, outbox and queues, fallacies, backups + standby restore, cost, design principles, quality dashboard, tests and QA, demo, scorecard (met), targets vs measured, roadmap, Q&A |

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
| 17 | flow-auth |
| 18 | ui-signin |
| 19 | contacts-groups |
| 20 | ui-contacts-profile |
| 21 | flow-send |
| 22 | flow-realtime |
| 23 | flow-receipts |
| 24 | ui-receipts |
| 25 | content-media |
| 26 | ui-thread |
| 27 | calls |
| 28 | ui-calls |
| 29 | delta-sync |
| 30 | ai-flow |
| 31 | ui-ai |
| 32 | ai-guard |
| 33 | analytics |
| 34 | stats |
| 35 | ui-stats |
| 36 | moderation |
| 37 | retract-review |
| 38 | ui-moderation |
| 39 | saga |
| 40 | deployment |
| 41 | ownership |
| 42 | cicd |
| 43 | outbox-queues |
| 44 | fallacies |
| 45 | backups |
| 46 | cost |
| 47 | modularity |
| 48 | quality |
| 49 | tests-qa |
| 50 | demo |
| 51 | scorecard |
| 52 | summary |
| 53 | roadmap |
| 54 | questions |

## Policy for slide faces (2026-11-20)

Slides show strengths and measured results. Anything not yet at its target is shown as a goal or as a next step (dashed, neutral wording) and the honest detail lives in the speaker notes under "If asked". Nothing false is stated: a claim that cannot be shown positively and truthfully is left out of the slide. Limits are collected on one Roadmap slide (53).

## Measured on 2026-11-20 (by the lead)

AWS bill (Cost Explorer, unblended): Sep $1.17, Oct $1.43, Nov 1-20 $1.03. Edge latency by curl, 20 samples: /v1/health p50 96 ms, p90 140, min 89, max 234; web index p50 105, p90 152, max 1.10 s.

## Screenshots

`images/ui-*.png` are 1600x900 captures of the real web client and admin console running locally (own API on port 3700, web 5700, admin 5701) with a private analytics database and chat database, demo accounts and generated demo data. Crops used on slides: `*-crop.png` (sign-in), `*-pane.png` (thread pane), the `ui-receipt-*` strips. AI screens use canned AI responses (no provider key locally), as tests/e2e/ai-features.spec.ts does. Receipts: delivered and read are driven through the API; live push needs the cloud socket.
