# ott-chat deck v2: slide brief (39 slides, 4 speakers)

Build: `python3 build_pdf.py` (from `report/presentation`) reads `deck/deck.json` order, `deck/slides/*.html`, `deck/deck.css`, writes `slides.pdf`. Style: after the group's seminar deck (`ref-style/`): white, red/purple/orange accents, Noto Sans, bottom takeaway strip, speaker chip top-right. Speaker notes are in `<aside>` (stripped from the PDF). Style reference spec and the split are in `slides-brief-v2.md` (the speaker split there is superseded by the one below).

## Speakers and slides

| Speaker | Slides | Topics |
|---|---|---|
| Neutral (Phu speaks) | 01-02 | title with nav chips, roadmap + "why" constraints |
| Phu | 03-12 | context + containers, three views, style + trade-offs + ranking, security x3, latency x2, availability x2 |
| Cac | 13-21 | 75 requirements chart, flows 1-4 (sign-in, send, realtime, receipts/typing/presence), contacts and groups, content + media (reply, forward, pin, edit, mention), 1-1 calls, delta sync + notifications |
| Thong | 22-28 | AI flow + seam, AI guard + 503 finding, analytics idempotency, stats round 2 + admin dashboard, two-tier moderation, retraction + admin review (D-152), account deletion saga (native + sequence) |
| Huy | 29-39 | deployment + Terraform, data ownership, CI/CD + OIDC + rollback, outbox + bus + DLQ, eight fallacies, backups + cost, design principles measured, tests + QA runs, demo (web + admin, screenshot placeholders), scorecard + limits + future work, Q&A |

## Old 18-slide deck mapped to the new one

01 title -> 01; 02 why -> 02 (chips + strip); 03 context -> 03; 04 characteristics -> 05 (ranking row); 05 containers + deployment -> 03 + 29; 06 four views -> 04; 07 partition + outbox -> 30 + 32; 08 principles -> 35; 09-10 demos -> 37 (placeholders kept); 11 auth -> 14; 12 send -> 16; 13 realtime -> 17; 14 receipts -> 18; 15 media -> 19; 16 moderation + AI -> 22, 26, 27; 17 distributed + pipeline -> 33 + 31; 18 evaluation -> 09 (latency), 36, 38.

## 2026-11-18 updates covered

reply/forward/pin/edit/@mention (19), live read receipts + presence + 3 s typing (18), 1-1 calls (20), account deletion saga (28), rate limiting (08, 16), backups (11, 34), moderation review D-152 (27), stats round 2 + admin dashboard (25), AI 503 handling (23).

## Honesty rules (kept)

NFR-1 not met (570-600 ms, not isolated); QA fixes since 18 Nov not re-measured; Terraform for deletion, backup, calls and edge limits defined in code, apply not verified; HA deferred (only backups exist). No secrets or passwords on slides.

## Open items

Screenshots for slide 37; confirm the live admin review (D-152) works on the deployed stack before demoing.
