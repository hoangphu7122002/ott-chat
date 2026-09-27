# Shared task board — UI redesign

There is no Agent Teams primitive in the session that created this, so the board
is a directory and claiming is a `mv`. That is not a workaround for its own sake:
`mv` between directories on one filesystem is atomic, so two agents racing for
the same task cannot both win — the loser's `mv` fails because the source is
already gone. Anything built on "read the file, decide, write the file" would let
both win.

## The protocol, in full

```bash
BOARD=/Users/hoangphu/Downloads/ott-chat-ui/.uiteam

ls $BOARD/tasks/todo/                       # what is unclaimed
mv $BOARD/tasks/todo/T3.md $BOARD/tasks/doing/T3.md   # claim — fails if someone beat you
# ... do the work ...
mv $BOARD/tasks/doing/T3.md $BOARD/tasks/done/T3.md   # release
```

**If the claiming `mv` fails, that task is someone else's. Take another one. Never
re-create a file in `todo/` to take it back.**

Append what you learned to the bottom of your own task file before moving it to
`done/` — the next agent to touch those files reads it. Notes that are not about
one task go in `notes/<your-name>.md`.

If you are blocked, `mv` your task to `blocked/` and append **why**, then tell the
lead. A blocked task in `blocked/` is a request for a decision, not a failure.

## Who talks to whom

Every agent here reports to one lead session, and agents do **not** message each
other — the lead routes. So the board is the only thing you share. Keep it
accurate: it is the difference between five agents and five strangers editing the
same repo.

## Ground rules that are not negotiable

1. **Stay inside your task's file scope.** This repo has a written history of what
   happens otherwise — `docs/ops/servant-findings.md`, findings F-11, F-12 and
   F-16. Two agents editing one file is the single most expensive mistake
   available here.
2. **T0 lands before anything else opens.** It defines the design tokens every
   other task builds on. Until `tasks/done/T0.md` exists, do not start.
3. **Never run `make ci-full`, `make db-reset`, or `supabase` anything.** Another
   session is working on this machine against the same Postgres. `make ci` and
   `pnpm lint` are yours; the database is not.
4. The stack for this worktree is **http://localhost:5174** (web) and
   **:3001** (API, database `ott_ui_redesign`). Vite is IPv6-only, so
   `127.0.0.1:5174` refuses the connection and `localhost:5174` works. Never
   touch :5173 or :3000 — they belong to the other session.
