# Refresh brief (2026-11-18, main = 7512db1)
Facts: qa/refresh-facts.md (verified). Read it first, then your chapters, STYLE.md, STYLE-human-voice.md.
Rules:
- User asked: keep report GENERAL, KEEP the good parts (analysis, trade-offs, figures, evidence), anything not done yet -> FUTURE WORK (ch13 owns the list; elsewhere one short pointer \ref).
- Update stale claims: 8 services (media added), 16 functions, 11 event types, 7 queues, features now merged (reply, forward, pin, edit, @mention, read receipts live, presence, typing 3s, theme, responsive, email-first sign-in, account deletion saga D-147, rate limiting D-148, stats round 2 D-150, backups D-151, moderation review D-152, 1-1 calls D-153). Replace "not on main" wording. Terraform written-but-unapplied items: say "defined in code; apply status not verified".
- Keep historical measurements (QA 17 and 18 Nov, 570-600 ms) as dated snapshots; add one sentence that later commits fixed the failing items but were not re-measured. NFR-1 still unmet. AI provider 503 not re-tested.
- Prefer general wording over fragile exact counts (say "about 16 functions", cite the date); do not invent numbers; keep \todo markers that remain true; remove ones now answered.
- Do not touch other chapters. Do not run the full PDF build (lead does). You may compile-check only if cheap: none.
- If a figure script (report/scripts/chNN_figs.py) shows stale numbers/labels, edit it and regenerate that figure PNG+SVG following the existing kit; no "N ·" prefix in titles. Keep figure files names.
- Update report/qa/NN-factcheck.md rows touched. Hand back: 5-line summary of what changed + any open question.
