---
name: parallel-work
description: Work on this repo alongside other people or Servant agents without conflicts — file scope, landing the seam first, and never casting across someone else boundary. Use before splitting work or opening a PR.
---

Three to four people, one repo, trunk-based. Work is driven through Servant
([`docs/ops/servant.md`](../../../docs/ops/servant.md)): a ticket opens a Task, which works in its own clone
and opens a pull request.

Eight tasks have run across three waves so far, in three parallel branches at a time, and merged
with **zero conflicts**. That is not luck — it is the four rules below, and every one of them was
written after it was broken.

---

## 1. A ticket owns a file scope, and only writes inside it

The ticket says which paths it may create or modify. Two tasks whose scopes do not overlap cannot
conflict, whatever they do inside them.

This is stronger than "split by feature". Splitting by *layer* works too, and often parallelises
better:

- Task A: `internal/domain/**` + `internal/application/**` + their unit tests
- Task B: `internal/adapters/outbound/**` + integration tests
- Task C: `internal/adapters/inbound/**` + `entrypoints/**`

They meet at `application/ports.ts`. Which brings us to the rule that matters most:

---

## 2. The seam is written first, by one person, and merged before the tasks start

A and B above both depend on `ContactRepository`. If both branches are in flight and each *guesses*
its shape, they will agree on the name and disagree on everything else.

**Land the port interface on `main` before opening either task.** It is ten lines. Both tasks then
build against something the compiler can check.

### What happens when you skip this

Task 6 guessed that Task 5's repositories had a no-argument constructor. They take the database by
constructor injection. The guess survived review because of one line:

```ts
const repos = (await import('…')) as { createProfileRepository: () => ProfileRepository };
```

The `as` told TypeScript to stop checking. Every test on both sides passed. Every route returned
500 `Cannot read properties of undefined (reading 'query')` the first time anyone made an HTTP
call.

**So: never `as`-cast across a seam between two people's work.** The cast is not a type
annotation, it is a silencer. Use a static import and let it fail to compile.

---

## 3. Do not push to `main` while a task is in flight

PR #8 went CONFLICTING because a seed fix was pushed straight to `main` while the task was
working. The task was blameless.

If `main` must move — a broken build, a hotfix — say so in the ticket and let the task rebase. A
rebase costs two minutes; a conflicting PR nobody expected costs an hour of reading diffs.

---

## 4. Take your own database

File scopes keep two branches from touching the same file. They do nothing about
the **one local Postgres** every branch shares — and `make ci-full` resets it
from zero, under whoever else is using it.

```bash
make db-branch NAME=<your-branch>     # prints DATABASE_URL and one <SERVICE>_DATABASE_URL per Neon stand-in
env DATABASE_URL=… CHAT_DATABASE_URL=… … make test-integration     # the line it prints
make db-branch-drop NAME=<your-branch>
```

See the **change-database** skill. A branch database is for integration tests; it
has no GoTrue, so anything that signs in still uses the shared stack.

Without it, the rule is a convention written into every ticket by hand: only the
ticket that owns a schema change runs `make ci-full`, everyone else runs
`make ci`. That works, and having to write it into every ticket is what a missing
feature costs.

## 5. `make ci` is the gate, `make ci-full` is the merge gate

GitHub Actions is dormant on this account (billing), so **nothing downstream catches a red
branch**. The gates are local:

| When                    | Run                                            |
| ----------------------- | ---------------------------------------------- |
| Before pushing          | the `pre-push` hook — lint + unit (automatic, after `make install`) |
| Before merging          | `make ci-full` **and** `make lint-arch-verify`  |

`make install` in **every** clone, including a Task's. `core.hooksPath` is git configuration and
does not survive a clone.

---

## Reviewing a parallel PR

Four questions, in this order:

1. **Did it stay inside its file scope?** `git diff --stat main...` — a file outside the scope is
   the finding, before you read a line of it.
2. **Is there an `as` anywhere near a boundary?** See rule 2.
3. **Does `make lint-arch-verify` still print "all testable rules enforce"?** A PR that adds an
   alias, a folder or a config option can switch the rules off without failing anything.
4. **Was the behaviour meant to change?** A refactor PR whose test *expectations* changed is not a
   refactor. If a schema got stricter or a default moved, that is a feature, and it needs its own
   reason.

---

## What Servant got wrong, and what it got right

Right: eight tasks, three waves, zero conflicts between parallel branches. The file-scope rule
held every time.

Wrong, and worth knowing:

- It is **faithful to the spec, including where the spec is wrong.** The T1 spec said "verify the
  JWT with JWKS". Supabase signs HS256 and its `jwks.json` returns `{"keys":[]}`. The agent built
  exactly what was asked and it could not work. *The spec was wrong; the agent was not.* Review
  the spec as carefully as the code.
- It will **guess at a seam it cannot see** rather than stop. Hence rule 2.

---

## Checklist before opening a PR

- [ ] Stayed inside the ticket's file scope
- [ ] No `as` cast across anyone else's boundary
- [ ] FR id in the commit message and the PR
- [ ] `make ci-full` green
- [ ] `make lint-arch-verify` prints "all testable rules enforce"
- [ ] Any behaviour change is deliberate and stated in the PR body
