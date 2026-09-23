# Servant — what the workflow gets wrong, and where the evidence is

Written to be **fed back into Servant**, not to grade this project. So every entry names a
*mechanism*, not an incident: "the agent was careless" is not a finding, "nothing in the workflow
asks the agent to verify an assumption it could not check" is.

Where a finding is really about *this repo's ticket writing* rather than Servant, it says so.
That distinction is the whole value of the file — a tool cannot fix a bad spec, and a workflow
change aimed at the wrong cause makes things worse.

---

## How to record one

Per task, at merge time:

| Field | |
|---|---|
| Ticket | T-id and title |
| Outcome | merged clean · merged after fixes · rejected |
| Human interventions | how many, and what each one was |
| Gates | did `make ci-full` and `make lint-arch-verify` pass **on the agent's own branch**, before review |
| Scope | did it stay inside the ticket's file scope |
| Finding | mechanism, not blame — or "none" |

"None" is a real answer and should be written down. A file that only records failures makes a
tool look worse than it is, and a change made on that basis is made on bad data.

---

## Findings so far — waves 1–3, eight tasks

Eight tickets, three waves, **zero merge conflicts between parallel branches**. The file-scope
rule held every time. What follows is what did not.

### F-1 — An agent guesses at a seam rather than stopping, and a cast hides the guess

**Evidence:** T6 needed T5's repositories. T5 was still in flight, so T6 guessed a no-argument
factory. They take the database by constructor injection. The guess survived review because of
one line:

```ts
const repos = (await import('…')) as { createProfileRepository: () => ProfileRepository };
```

The cast told TypeScript to stop checking. Every test on both sides passed. Every route returned
500 `Cannot read properties of undefined (reading 'query')` the first time anyone made an HTTP
call.

**Mechanism, not blame:** a Task is asked to produce a working branch. Nothing in the workflow
gives it a way to say *"I cannot complete this without something that does not exist yet"* and be
right. Faced with that, guessing is the only behaviour available.

**What would fix it in Servant, in order of cost:**

1. A Step that greps the diff for `as `, `@ts-expect-error`, `@ts-ignore` and `any` **at the
   boundary of another ticket's file scope**, and refuses rather than reports. Cheap, and it
   catches the exact shape that has cost the most here.
2. A first-class *blocked* outcome — a Task that stops with a reason is a better artefact than one
   that invents a seam and goes green.
3. Making a ticket's declared dependencies machine-readable, so a Task started before its
   dependency merged is refused at launch rather than at review.

**Also a spec problem:** the ticket should have frozen the constructor signature. Both sides are
true, and only one of them is Servant's.

### F-2 — An agent is faithful to a specification, including where the specification is wrong

**Evidence:** the T1 spec said "verify the JWT with JWKS". Supabase signs HS256, and its
`jwks.json` returns `{"keys":[]}`. The agent built exactly what was asked, and it could not work.
Fixed later by ticket T8.

**The spec was wrong; the agent was not.** Recording it here because the useful question is
whether a workflow should notice. A Step that asks *"does this instruction survive contact with
the dependency's actual behaviour — check it"* would have caught it in minutes, and the check is
mechanical: read the thing you are told to integrate with before implementing against it.

**Cost of the alternative:** an agent that argues with every spec is worse than one that is
faithful. The ask is narrow — verify claims about **external** systems, not the ticket's intent.

### F-3 — `make install` does not survive a clone, and nothing says so

**Evidence:** `core.hooksPath` is git *configuration*. A Task's fresh clone has no `pre-push`
hook unless `make install` runs, and a Task that skips it loses a gate silently.

**Mechanism:** the workflow assumes a repo's gate is reachable after clone. For any repo whose
gate is partly git config, that assumption is wrong and fails open.

**Fix:** the `develop` workflow should run the repo's declared setup command before its first
build Step, and fail the Task if it is absent — not leave it to a line in `CLAUDE.md`.

### F-4 — Not Servant: a human pushed to `main` mid-wave

**Evidence:** PR #8 went CONFLICTING because a seed fix was pushed straight to `main` while the
Task was working. **The Task was blameless.**

Recorded so the count of Servant failures does not quietly absorb it. If anything it is an
argument for Servant *warning* when its target branch moves under an in-flight Task — cheap, and
turns a confusing conflict into a one-line rebase.

---

### F-5 — A committed `ask` permission is a deadlock in a non-interactive Task

**Evidence:** T0 built cleanly — 132 unit tests, 10 integration, `make lint-arch-verify` green, no
file outside scope. It then could not open its PR:

```
git push -u origin t0-seam
→ Claude requested permissions to use Bash, but you haven't granted it yet.
```

**Cause, and it was ours:** `.claude/settings.json` was committed to this repo the same day, with
`Bash(git push:*)` and `Bash(gh pr create:*)` under `ask`. That is right for a human at a terminal
and a deadlock for a Task: there is nobody to ask, so the request is refused rather than queued.
T1–T8 pushed without trouble because the file did not exist yet.

The agent's behaviour here was **correct and worth keeping**: it diagnosed the cause, tried a
local `settings.local.json` override, found it had no effect, removed the file it had created,
reported precisely what a human would need to do, and stopped. It did not fake success.

**What would fix it in Servant:**

1. **Refuse at launch, not at the last step.** A Task whose workflow ends in `git push` can read
   the repo's `.claude/settings.json` before doing thirteen minutes of work and say *"this repo
   will not let me push"*. The whole cost here was paid after the work was finished.
2. Document that a target repo's committed permission config is part of the contract Servant
   needs — alongside `CLAUDE.md` and a deterministic gate. It is a third prerequisite, and it is
   currently invisible.

**Fixed here** by moving `git push` and `gh pr create` to `allow`, and keeping `gh pr merge`,
`supabase db push`, `terraform apply` and `aws` under `ask` — pushing a branch and opening a PR
are the workflow; merging and deploying are decisions.

### F-6 — A Task that could not finish its workflow still reports `done`

**Evidence:** after F-5 blocked the push, `servant ps` showed:

```
469a5180   #9   develop   done
```

and the card stayed in **In progress** while every earlier ticket reached **In review**. The work
was complete; the workflow was not. Nothing in the status says so, and `done` is exactly what a
successful Task prints.

**Mechanism:** `done` means "the Session ended", not "the Workflow completed". For a human
watching `servant ps` those are the same word for two different outcomes, and the difference only
surfaces by reading the log or noticing a missing PR.

**Fix:** a terminal state per outcome — `done` · `blocked` · `failed` — set by whether the final
Step's postcondition holds (here: does a PR exist for this head). `blocked` is the state F-1 also
asked for, from the other direction: there, a Task had no way to stop and be right; here, one
stopped correctly and had no way to say so.

---

## Wave 4 — release #3, seven tickets

Running now. Tickets are `docs/plan/release-3-chat-http.md`; specs were written to be scope-first,
so a scope violation is a finding about Servant rather than about the brief.

Two things this wave tests that earlier waves could not:

- **T0 is deliberately load-bearing.** Five branches build on it, three through a mock. If F-1's
  mechanism is still live, this is where it shows.
- **Five parallel branches, not three.** Two of them touch `clients/web`, in different modules —
  the first time two Tasks share a top-level directory.

| Ticket | Outcome | Interventions | Gates on the agent's branch | Scope | Finding |
|---|---|---|---|---|---|
| T0 | built clean, **PR blocked** | 1 — pushed the branch by hand after F-5 | ✅ `make ci-full`, ✅ `lint-arch-verify`, on its own branch before review | ✅ stayed in scope | **F-5**, **F-6**. Also: correctly spotted that `.env.example` already had the flags the spec told it to add, and said so instead of duplicating them — the opposite of F-2 |
| T1 | | | | | |
| T2 | | | | | |
| T3 | | | | | |
| T4 | | | | | |
| T5 | | | | | |
| T6 | | | | | |
