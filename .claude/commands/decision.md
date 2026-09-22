---
description: Record a decision where it belongs, in the form that file already uses
allowed-tools: Read, Edit, Write, Bash(git log:*), Bash(ls:*)
argument-hint: "[what was decided]"
---

A decision that exists only in code, or only in a conversation, is one the next person will
re-litigate. Two places, and they are not interchangeable:

| The decision is about | Goes in | Shape |
| --- | --- | --- |
| How the system behaves — a runtime, storage or boundary choice | `docs/decisions.md` | a `D-nn` row with the **reason**, not just the choice |
| How the codebase is constructed — layout, CI/CD, local dev, testing, packaging | `docs/ADR/` | one of the six records; extend the right one rather than adding a seventh |

Before writing:

1. Read the target file and match its existing voice and format. Do not impose a template on a
   file that already has one.
2. **Search for what this supersedes.** Most decisions here replace an earlier one. A reversed
   decision is struck through and points forward (`~~D-16~~ … REVERSED, see D-58`); the
   superseding row should say what the old reasoning assumed that turned out to be false.
3. Check whether it contradicts a hard rule in `AGENTS.md`. If it does, that rule is now stale
   and updating it is part of this change — a rule nobody can follow teaches people to ignore
   the list.

Write the reason at the length the reason deserves. "We chose X" is not a decision record.
