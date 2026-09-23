---
name: servant
description: Drive development through Servant — write a ticket spec, split a wave so branches merge cleanly, run it, review the PRs, and record what the workflow got wrong. Use when planning or running agent-driven work on this repo.
---

# Servant

Servant is the local agent orchestrator this project is built with: a ticket
moved into a column opens a Task, which works in its own clone and opens a pull
request. Reference: [`docs/ops/servant.md`](../../../docs/ops/servant.md).

Sixteen Tasks have run here. What follows is what was learned doing it, including
the parts that went wrong — recorded in
[`docs/ops/servant-findings.md`](../../../docs/ops/servant-findings.md), which is
written to be fed back into Servant itself.

## The commands

```bash
export PATH="$HOME/Desktop/stuff/servant/.venv/bin:$PATH"

servant issue create --project ott-chat --title "T1 — …" --body-file spec.md
servant issue move <id> Backlog --project ott-chat     # ← this starts a Task
servant ps      --project ott-chat
servant logs    <task-id> --project ott-chat
servant start   --resume <task-id> --project ott-chat
servant issue view <id> --project ott-chat             # includes the agent's comments
```

## Writing a ticket

A ticket is scope-first. Everything else follows from it.

```markdown
## File scope — create or modify nothing outside this
- services/chat/internal/domain/**
- services/chat/tests/unit/**

## What to build
…the FR ids, the rules, the contracts…

## Done when
- `make ci` green   ← see "which gate" below
- `make lint-arch-verify` prints "all testable rules enforce"
- nothing outside the file scope is touched
```

Also state, every time:

- **What it may not touch**, explicitly — "you may not edit `ports.ts`; three
  other branches are building against it right now"
- **Which skills to read** — `add-endpoint`, `frontend`, whichever applies
- **Which gate to run.** `make ci-full` resets the shared database from zero. In
  a parallel wave only the ticket that owns a schema change may do that; the
  others run `make ci`, which uses the database without resetting it

## Splitting a wave

```
T0  the seam                    ← alone, MERGED before anything else opens
     ├── domain + use cases
     ├── store
     ├── http
     ├── web: screens for service A     ← mock, so it does not wait
     └── web: screens for service B     ← mock
              ▼
         wire it together, turn the mocks off, prove the boundary
```

**The seam ticket runs alone, and "merged" means merged, not started.** It
defines `contract/api` and `application/ports.ts`; everything else builds on
them, and web tickets build on a mock typed from them. A wrong signature there is
found five tickets later.

Split by **layer**, not by feature. Layers have naturally disjoint folders;
features cut across them and collide.

### Three rules that are not optional

1. T0 alone, merged, first.
2. **Do not push to `main` while a wave is in flight.** A PR went CONFLICTING
   once because a fix went straight to main mid-task. The task was blameless.
3. `make install` in every clone, including a Task's — `core.hooksPath` is git
   configuration and does not survive a clone.

## Reviewing a Task's PR

In this order:

1. **Did it stay inside its file scope?** `gh pr view <n> --json files` before
   reading a line of the diff.
2. **Is there an `as` cast near a boundary someone else owns?** That is the
   silencer that has cost the most here.
3. **Does `make lint-arch-verify` still pass?** A PR touching aliases, tsconfig,
   eslint ignores or vitest globs can switch the rules off without failing
   anything.
4. **Was the behaviour meant to change?** A refactor whose test *expectations*
   changed is not a refactor.

Run the `arch-reviewer` agent on it — it looks for exactly what `make ci` cannot
see.

## What the workflow gets wrong

The full record is in `docs/ops/servant-findings.md`. The ones that change how
you should write tickets:

| | |
|---|---|
| **An agent guesses at a seam rather than stopping.** There is no *blocked* outcome it can reach and be right, so guessing is the only behaviour available | Land the seam first. Freeze signatures in the ticket |
| **It is faithful to a wrong spec.** A spec said "verify the JWT with JWKS"; the provider signed HS256. The agent built exactly what was asked | Review the spec as carefully as the code, especially claims about external systems |
| **A clone has no `.env`** — `workdir.prepare()` clones, writes a manifest, injects skills, and nothing else | `make env-local` exists to remove the need. Say so in the ticket |
| **File scopes are disjoint; local resources are not.** Five Tasks share one Supabase | Only the schema ticket runs `make ci-full` |
| **Running out of turns leaves the clone mid-refactor** — good commits plus a half-applied rename | Size tickets evenly. One at twice the size of the others hit the limit |
| **A committed `ask` permission deadlocks a Task** — there is nobody to ask | `.claude/settings.json` allows `git push` and `gh pr create` for this reason |
| **`done` means the Session ended, not that the Workflow completed** | Check a PR exists; do not trust the status |

Two of the three failures in the last wave were recovered by
`servant start --resume`. The resume machinery is the mature part; the failure
handling is not.

## Recording a new finding

Add to `docs/ops/servant-findings.md`, and name a **mechanism, not an incident**:

> "the agent was careless" is not a finding.
> "nothing in the workflow lets a Task say it is blocked and be right" is.

Say explicitly when something is **our** fault rather than Servant's — a badly
written ticket, a permission we committed. A file that quietly absorbs those
makes the tool look worse than it is, and a change made on that basis is made on
bad data.

Record "no finding" too. A record of only failures is not evidence.

## What went right, so it is not lost

Sixteen Tasks, five parallel branches in one wave, **zero merge conflicts**. The
file-scope rule held every time. Agents have also, unprompted: noticed a spec
asked for something that already existed and said so instead of duplicating it;
labelled a commit `[blocked on T1]` and then merged that branch and reconciled
against it; diagnosed a permission deadlock, tried an override, cleaned up the
file it created, and stopped without faking success.
