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

### F-7 — A clone cannot run the project, and nothing says so

**Evidence:** `workdir.prepare()` does three things — `git clone`, write the run manifest above
the clone, inject Servant's skills. Nothing else reaches the working directory.

So a Task's clone has no `.env` and no `clients/web/.env.local`. Both are gitignored, correctly:
they are per-machine. But that means **every clone is missing them**, and the failure is not
self-describing — the API throws on five variables at once, and the web app renders a blank page
with the reason only in a browser console the Task cannot open.

T0 survived by luck. `platform/src/postgres/client.ts` falls back to a default local URL, so its
integration tests passed. Had the ticket been T4, T5 or T6 — the web and end-to-end ones — it
would have failed at the last step for a reason that looks like broken code.

**The Project already has an `.env`** at `~/.servant/<project>/.env`. It is 0 bytes, and reading
the source, it exists for `REPO_PAT_*` only; nothing copies it into a clone or exports it into the
Task's shell. So the mechanism is half-built rather than absent, which is worse — it looks like it
is handled.

**What would fix it in Servant, in order of cost:**

1. **Export the Project's `.env` into the Task's environment.** The file exists and is `0600`; the
   step missing is one `env` merge at launch. This alone covers most repos.
2. **A declared bootstrap command**, run after clone and before the first build Step, failing the
   Task if it fails — the same hole as F-3, and one fix closes both.
3. **Check at launch that the repo's declared gate can run**, rather than discovering it cannot at
   the end.

**Fixed here** by removing the need: `make env-local` writes both files from `supabase status`,
never overwriting an existing one. Every value is a question asked of the running stack rather
than a secret written down. `make dev` now depends on it, so a fresh clone is one command from
working.

### F-8 — File scopes are disjoint; local resources are not

**Evidence:** T0's clone reached Docker and ran `supabase db reset` against the same local
database the human's checkout uses. That is what made its integration tests meaningful — and it is
a shared singleton.

Five Tasks are about to run in parallel. `make ci-full` resets the database from zero. Five
concurrent resets of one database is not a file conflict, which is the only kind of conflict the
file-scope rule prevents.

**Mechanism:** Servant isolates *the repository* per Task — a clone each, a branch each. It does
not isolate anything the repository *talks to*. For a project whose gate needs a database, a
message broker or a fixed port, parallelism is limited by a resource nothing is tracking.

**What would fix it in Servant:**

1. **A declared exclusive resource per ticket**, so Tasks claiming the same one are serialised
   rather than raced. Cheap, and it makes the constraint visible instead of folkloric.
2. Longer term: a per-Task compose project name, so each gets its own stack. Correct, and
   expensive on a laptop — five Supabase stacks is not a thing a laptop does.

**Worked around here** by ticket: only T2 and T5 run `make ci-full`; the other three run `make ci`,
which uses the database without resetting it. The workaround is worth noting precisely because it
had to be written into every ticket by hand — that is the cost of the missing feature.

### F-9 — A Task that runs out of turns leaves the clone in the worst possible state

**Evidence:** T6 ended `failed: error_max_turns` after 290 tool calls. It left behind three good
commits — services, stores, screens — and **eight modified files, uncommitted**, halfway through a
rename refactor. Not clean, and not done.

That is worse than either end. A clean branch three commits in is resumable by anyone. A
half-applied rename is a state where `grep` disagrees with the compiler and a resumed Session's
first job is to work out what the previous one intended.

**Mechanism:** the turn budget is a hard stop, applied wherever the Session happens to be. Nothing
treats "the working tree is dirty" as a reason to spend one of the last turns differently.

**What would fix it in Servant, in order of cost:**

1. **Commit or stash on the way out.** One turn, reserved, spent on `git add -A && git commit -m
   "wip: out of turns"`. A resumed Session then starts from a state git can describe.
2. **Warn on approach.** At 80% of the budget, a Step that says "finish what is open and commit".
   The Session can then choose what to abandon, which it cannot do when the stop is unannounced.
3. **Report progress in the failure.** `failed: error_max_turns` does not say three commits
   exist — that had to be found by opening the clone. The count and the dirty-tree flag belong in
   the status.

`servant start --resume` exists and worked, so recovery is cheap. The gap is the state it resumes
*into*, not the ability to resume.

**Also our fault:** T6 was the largest ticket in the wave — a pure `model/` with tests, two Zustand
stores, a service with two implementations, routing, and three screens. The other four were each
about half that. A workflow cannot split a ticket that was written too big, but it could **say so
before starting**: turns used per file in scope is a number Servant has and we do not.

### F-10 — A transient network error ends the Task, and the clone is dirty again

**Evidence:** T5 ran for 92 minutes, made three good commits — including the rule-4 probe, the most
valuable line in the wave — and then died:

```
API Error: Can't reach the API server — check your internet or DNS (ENOTFOUND)
task 4260636c failed: API Error: … (ENOTFOUND)
```

Turn count at death: 169 of 290. It was not out of budget. The network blinked.

**Two separate problems, and the second is the expensive one:**

1. **No retry.** A DNS failure reaching the model API is the most transient class of error there
   is, and it is treated identically to a Task that cannot do its job. One backoff-and-retry would
   have cost seconds against 92 minutes of work.
2. **The same dirty clone as F-9.** `tsconfig.json` modified, `playwright.config.ts` and `tests/`
   untracked. Whatever kills a Session — turns, network, a crash — leaves the working tree
   wherever it happened to be. F-9's fix (commit on the way out) does not help here, because there
   is no "way out": the Session is simply gone.

**What would fix it in Servant:**

1. **Retry API-transport errors** with backoff, and only fail the Task when they persist. This is
   a different category from "the agent could not complete the work" and should not share a
   terminal state with it.
2. **Distinguish the terminal states by cause** — `failed:infrastructure` against
   `failed:agent`. The first is worth retrying automatically; the second is worth reading. Today
   both print `failed`, which is the F-6 problem again from a third direction: *one word for
   outcomes that need different responses.*
3. **Checkpoint commits during the run**, not only at the end. A Step boundary is a natural place,
   and it makes every failure mode — F-9's and this one — resumable from a state git can name.

`servant start --resume` recovered it, again. Two of the three failures in this wave were
recoverable by the same command, which says the resume machinery is the mature part and the
failure handling is not.

### F-11 — An append-only shared document is a shared resource, and file scope does not protect it

**Evidence:** wave 5, ticket T4 appended three decisions to `docs/decisions.md`
numbering them **D-110, D-111, D-112**. `D-110` was already taken — by a decision
pushed to `main` while the wave was running. Both land at line 568 of the same
file. `gh pr view 19` says `CONFLICTING`; the other four PRs in the wave are
clean.

**Two causes, and both are ours before they are Servant's:**

1. **Nothing allocates `D-nn`.** Every ticket that records a decision picks the
   next free number by reading the file *as it was when the Task cloned*. Two
   Tasks reading the same file at the same time pick the same number, and neither
   can know. It is the classic lost-update, in Markdown.
2. **A human pushed to `main` mid-wave — again.** That is F-4, repeated by the
   person who wrote F-4 down. The rule survived being written and did not survive
   the next opportunity to break it.

**Mechanism:** the file-scope rule prevents two Tasks *editing the same file*. It
says nothing about two Tasks *appending to the same file*, which is a different
operation with the same outcome. `docs/decisions.md`, `GLOSSARY.md`,
`docs/roadmap.md` and this findings file are all append-mostly, all shared, and
all carry an identifier someone has to allocate.

This is F-8 in another costume: **file scopes are disjoint, shared resources are
not.** There the resource was a database; here it is a numbering sequence.

**What would fix it in Servant:**

1. **Declare append-only files in the ticket**, and serialise Tasks that claim the
   same one — the same mechanism F-8 asked for, applied to a path instead of a
   service.
2. **A "reserve an id" step** a Task can call, which is really just (1) with a
   nicer name.

**What fixes it here, and is cheaper:** stop putting a sequential number in the
heading. A decision keyed by its slug (`websocket-over-polling`) instead of
`D-110` cannot collide, and nothing about the document needs the number to be
dense or ordered. That is a change worth making before there are forty of them —
noted, not yet done.

**Immediate repair:** T4's three decisions renumber to D-111…D-113. Trivial, and
the cost was not the renumbering — it was that a clean five-branch wave produced
one conflicting PR for a reason unrelated to any of the code in it.

### F-12 — F-11 again, predicted this time, and shipped anyway

**Evidence, written before the merge rather than after:** release #5's T2, T3 and
T4 each create a new service, and each therefore adds seven path aliases to
`tsconfig.base.json`. All three tickets name that file in their scope. All three
are running right now.

They will conflict. Not on the aliases they add — those are different keys — but
on the same region of the same file, which is what git actually merges.

**This is F-11 with the serial numbers filed off**, written up two waves ago by
the same person who then wrote three tickets that share an append-only file. The
finding existed, was accurate, and did not change the next thing that was done.

That is the honest observation, and it is about process rather than about
Servant: **a finding is not a control.** Writing "an append-only shared file is a
shared resource" changes nothing on its own; it has to become something that
refuses — a check in the ticket template, or a rule that a file named in more
than one open ticket is an error.

**What would have avoided it, cheapest first:**

1. **A pre-flight check when opening a wave:** collect every ticket's file scope,
   fail if any path appears twice. Twenty lines of shell, and it would have
   caught both F-11 and this.
2. Give one ticket the config and have the others declare a dependency on it —
   which is really just the seam rule applied to configuration.
3. Per-service `tsconfig` files that the base merely references, so there is no
   shared list to append to.

**Left to happen on purpose.** It is a three-way conflict in a JSON file and the
resolution is obvious, so the cost is small and the evidence is worth more: this
is the second time, it was foreseen, and it still happened. A finding that only
describes is a finding that repeats.

### F-13 — F-2 reversed: an agent checked a premise instead of building on it

**Evidence.** Release #5's T4 spec opened with *"Retraction already exists as a
capability (FR-5.6)"*. It does not. Only the columns exist —
`retracted_at`, `retracted_by`, `retracted_reason` — and FR-5.6 was never
scheduled in releases #1 to #4. The spec author saw the columns and inferred the
capability.

The Task searched, found no use case, no port method and no route, and then did
four things, none of which it was told to do:

- built against the contract it **needed** (`RetractionClient`) rather than one
  that does not exist
- said plainly in the PR that the endpoint 404s today
- filed a follow-up ticket for chat to build it — including a question the spec
  never raised: **service-to-service auth does not exist in this repo**
- and mapped the 404 to an `AppError` reported through `batchItemFailures`,
  **never swallowed as a false success**

It also caught the same shape a second time: FR-7.1 scans the event's `preview`,
not the full body, because the event contract does not carry one — which T0's own
docstring had flagged as unsettled and nothing had resolved.

**This is F-2 inverted.** That finding reads: *an agent is faithful to a
specification, including where the specification is wrong* — the JWKS/HS256 case,
where the agent built exactly what was asked and it could not work. Here the
agent verified the premise before building on it, and reported rather than
inventing a way around.

**What changed between the two, as far as can be told:** the repo now has
`.claude/skills/` — eleven of them, including `servant` (which says a ticket that
cannot finish its own job is a ticket that makes an agent guess) and
`troubleshooting` (which is a catalogue of assumptions that turned out false
here). The specs also now name which skills to read. Neither is proof, but the
behaviour is different and the environment is the thing that changed.

### F-14 — the reviewer agent found a real defect, in the spec's own advice

**Evidence.** T3's spec said: *insert into `processed_events` first, then act.*
The Task implemented that, and `arch-reviewer` — a subagent committed to this repo
the same day — refused it:

> `ReactionAdded` claimed `processed_events` once but wrote to two tables as
> separate statements. A failure between the two writes left the claim taken and
> the second write permanently skipped on retry — a silent, irrecoverable
> undercount, the mirror image of the double-counting FR-6.7 exists to prevent.

The advice was wrong, and wrong in a way that reads as correct: "claim before
acting" is the right ordering **only if the claim and the act are one
transaction**. Separated, it converts a retryable failure into permanent data
loss.

The Task collapsed two ports into one `AnalyticsWriter` whose single method wraps
the claim and every increment in one `db.transaction`, and added an integration
test for the two-table case specifically — *"since that's the shape the bug needed
to exist"*.

**Worth recording for two reasons.** It is the first time the reviewer agent
found a defect rather than confirming an absence. And what it found was not in
the agent's code — it was in the instruction the agent was given, which is the
class of error no amount of care by the implementer would catch.

### F-15 — moving work out of a place, without creating the place it moves to

**Evidence, verified rather than assumed.** After release #5 shipped and was
tagged, a socket client connected to the deployed stack and a message was sent
over HTTP:

```
socket open
POST /api/v1/conversations/…/messages  → 201
NO FRAME after 8s
```

Realtime — the whole of release #4 — was gone.

**What happened.** Release #4 had `sendMessage` call `announceMessage` inline. It
worked, and it broke FR-4.4 (sender latency independent of group size, a
**Must**). Release #5's T1 correctly moved fan-out off the send path and onto the
bus. Its spec said:

> *fan-out becomes a consumer's job (`announce-message.ts` is left as-is for it,
> out of this ticket's file scope)*

**No ticket was that consumer.** T2 was notification, T3 analytics, T4
moderation. The work was moved out of somewhere and the somewhere it moved to was
described, not created.

**This is the second instance of one mechanism.** Release #4 shipped with
`ConnectionPoster` as a port nothing implemented and an HTTP entrypoint that
never received it — same shape, caught by hand during deployment. This time it
survived a tag.

### Why every gate passed

| Gate | Why it was silent |
|---|---|
| `make ci` | `announceMessage` still compiles, and its tests still pass. **It is simply never called** |
| the six architecture rules | none of them says a function must have a caller — nor should they |
| `arch-reviewer` | it reviews one PR at a time, and **no PR was wrong** |
| T1's own tests | they assert publishing cannot fail the write. True, and unrelated |

The defect was not inside any ticket. It was in the space between them, which is
the one place a per-ticket review cannot look.

### What would catch it

1. **A release-level acceptance check**, separate from any ticket: the FR ids a
   release claims must each have something exercising them **after the wave
   merges**. Release #5 claimed FR-8.1, FR-6.x, FR-7.x and — implicitly — that
   FR-3.1 still worked. Nobody re-checked the last one.
2. **The T6 "prove it" ticket should run before the tag, not after.** It exists
   in both plans and both times the tag went first because the feature "looked
   done".
3. Cheapest of all: **a smoke test that sends a message and asserts a socket
   frame**, run after every deploy. The test already existed as a throwaway
   script used to verify release #4 — it was never promoted into the repo.

**Fixed by T7**, which adds the fourth consumer. Worth noting what that ticket
also tests: release #5's plan claimed *"adding a fourth consumer is a queue and a
subscription — chat does not change"*. T7 is the first real chance to find out
whether that was true.

### Closed — 26 Sep 2026

**T7 shipped** (PR #29) and the claim held: `services/chat` was changed only to
*remove* the fan-out it no longer does. The consumer itself was ten lines of
Terraform — one entry in `modules/event-bus`'s `consumers` map, expanding to
fourteen resources — plus a full service tree, because the map entry buys the
infrastructure and never the logic.

**Remediation 3 is done**, and it is the one that mattered.
[`scripts/smoke-realtime.sh`](../../scripts/smoke-realtime.sh) sends a message
over HTTP and asserts the frame carrying *that body* reaches another user's open
socket. Against dev, after deploying:

```
POST /messages -> 201 in 1775ms
frame arrived 3993ms after the send
```

Read those two numbers rather than skimming them. Before release #5 the frame
arrived *before* the 201, because the sender waited for fan-out. Now it lands
~2.2s after. That is FR-4.4 delivered and paid for: send latency stopped
depending on group size, and delivery became eventual. **A gate asserting the
frame arrives before the response would now fail on a correct system** — which
is why this script asserts arrival, not order.

Remediations 1 and 2 — a release-level acceptance check, and running the "prove
it" ticket before the tag — are **not** done. They are process, not code, and
this finding stays open against them. The mechanism has now produced three
instances (release #4's unimplemented `ConnectionPoster`, release #5's homeless
fan-out, and — found while writing this — CI deploying two of six functions,
ticket #34). A smoke test catches the third instance of a mechanism; it does not
stop the fourth.

---

### F-16 — a value correct at both ends, and no way to travel between them

Release #6 shipped **eleven** defects of one shape. Every one of them was a field
that existed, correctly, on both sides of a boundary, with nothing carrying it
across. `make ci-full` was green for all eleven — 108 integration tests, six
architecture rules firing — before, during and after.

| # | where the value stopped | how it presented |
|---|---|---|
| #51 | the viewing route checked membership of *some* conversation | any member could sign any key |
| #52 | `toMessageDto` never mapped `Message.attachment` | **no attachment could render anywhere** |
| #53 | `postMessages`: the zod schema, the input, and the ports — three at once | a media message could not be sent |
| #54 | `services/realtime` rebuilt `MessageDto` itself | the socket push carried no media |
| #55 | the route took the key as a path **segment**; every key has slashes | `unknown route` for every real key |
| `f93c70c` | three of four Lambda env var names disagreed with the code reading them | a missing var means "no media here" — **silence** |
| `f93c70c` | the CloudFront behaviour was `/media/*`; keys are `uploads/…` | signed URL fell through to the web bucket, `AccessDenied` |
| `87cab6e` | the media check applied membership but not FR-2.3's cut-off | a late joiner downloaded what their history correctly hid |
| `4d55954` | **the media bucket had no CORS rule** | the browser blocked the upload before sending it |
| `4d55954` | the poster key lives in `media_meta`, the check read `media_key` | every `<video>` rendered with no still |
| #56 | `add-member` writes `head+1`; `historyBefore` filters strictly greater | a new member never sees the first message after joining |

### Why every gate passed, again

| Gate | Why it was silent |
|---|---|
| `make ci-full` | each layer's tests stop at that layer's boundary. The defect is **between** two layers, and no test owns the space between them |
| the six architecture rules | they constrain which direction imports point. None says a field must survive a mapping |
| `arch-reviewer` | it verified every check the ticket listed. **None of them was the missing one** — a review of a spec cannot find what the spec forgot |
| the web client's tests | they run against `chatService.mock.ts`, whose fixtures were hand-written from the contract and therefore always carry `media` |
| `scripts/smoke-media.sh` | fifteen assertions, all green, against a feature no browser could use. **`curl` is not subject to CORS** |

### The three that only one specific thing could find

- **The env var names and the CloudFront path** were found by *applying the
  Terraform and then calling the result*. A plan is not evidence; neither is an
  apply. Only the call is.
- **The CORS rule and the poster key** were found by *a real browser*. Both were
  invisible to every command-line test in the repo, and the CORS one was
  invisible while fifteen assertions said otherwise.
- **The FR-2.3 cut-off** was found by *asking a second user*. Every test used one
  account.

### What would catch it

1. **One test that carries a value the whole way.** Not per layer — end to end,
   through the real wire: send with an attachment, read it back, exchange its key
   for a URL, fetch the bytes, compare. That single path would have caught #52,
   #53, #54, #55 and both `f93c70c` defects. It is now
   [`scripts/smoke-media.sh`](../../scripts/smoke-media.sh).
2. **A browser in the loop before the tag.** Headless Chromium found two defects
   in ten minutes that the whole suite had missed. Nothing else can see CORS, an
   `<img>` that never loads, or a `download` attribute that a cross-origin URL
   would have made inert.
3. **Two accounts in every access-control test.** Membership, FR-2.3 and the
   removed-member case are all invisible with one.

### Our fault, not Servant's

Three ticket scopes were written in one sitting and **none of them contained
`services/chat/internal/adapters/translate/message-dto.ts`** — the one file where
a domain message becomes a wire message. T1 owned domain/application/store; T2
owned `adapters/inbound/http/translate/**`, a *different directory*, because
rule 3 had already forced `message-dto.ts` out of it; T3 consumed
`MessageDto.media` and reasonably assumed the server filled it.

**A file that moves for a good architectural reason leaves the scope that named
it, and nothing re-derives who owns it afterwards.** F-15 was work moved out of a
place without creating the place it moved to. This is the same mechanism one
level down: the place existed, and no ticket's scope pointed at it.

Two of the eleven were also introduced *by a fix for another one* — the poster
key arrived with the FR-2.3 cut-off, which narrowed a check without asking what
else travelled through it. Narrowing an authorisation check is exactly when to
ask that.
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
| T1 | PR #11 open | 0 so far | | | |
| T2 | PR #14 open | 0 so far | | | |
| T3 | PR #13 open | 0 so far | | | |
| T4 | PR #12 open | 0 so far | | | |
| T5 | **failed, network** at 92 min / 169 turns; resumed | 1 — resumed by hand | 3 commits landed, including the rule-4 probe | ✅ in scope | **F-10** |
| T6 | **failed `error_max_turns`**, resumed | 1 — resumed by hand | | | **F-9** |

**F-5 is fixed.** All four completed Tasks pushed their branch and opened a PR without help, which
T0 could not do. The permission change was the whole difference.

---

### F-17 — the board is write-only from the agent's side, and the file scope is prose

Release #7 ran seven Tasks. Nothing below is about an agent being careless;
each is a mechanism that produces the same outcome every time it is met.

#### The board cannot learn that a pull request merged

`docs/claude_workflow_agent.md` sets the lifecycle as `Backlog` (the one
trigger) → `In progress` → `In review` → `Done`, and `skills/develop/SKILL.md`
ends a Task by moving the card to **In review** "for a human". Nothing in
Servant watches GitHub. So **nothing can ever move a card to `Done`** — the
column exists in `board.py`'s `COLUMNS` and no code and no skill writes it.

The visible effect, measured mid-release: 31 cards sat in `In review`, of which
**28 had merged PRs** — some for four releases. `#33` (release #5) had been
merged for days. A separate failure mode produces the mirror image: a Task that
dies before its `open-pr` step leaves its card in `In progress` forever —
`#39` read `In progress` while `servant ps` read `failed`.

**The board is an input, not a status.** It is accurate only between the moment
a Task starts and the moment a human touches GitHub, and drifts permanently
after that. Anyone reading it to answer "what is done" gets a wrong answer that
looks authoritative.

*Ours or Servant's:* Servant's, and cheap to fix — the write-back that exists
for `In review` simply has no counterpart. Until it does, `gh pr list --state
merged` and `servant ps` are the only true answers, and the board needs a
manual sweep at the end of every release. 28 cards were swept by hand this time.

#### A file scope is a paragraph, and nothing reads it

Every release #7 ticket carried an explicit file scope and the sentence *"if
you believe you need to change one of these, stop and comment"*. Two Tasks
edited files outside their scope anyway:

| Task | what it opened | load-bearing? |
|---|---|---|
| #35 | `application/ports.ts` — frozen, and assigned exclusively to #39 | yes — it genuinely needed `findById` |
| #39 | six files owned by #37, plus `http/types.ts` | no — it could have used what #37 exported |

Neither was stopped by anything, because **nothing reads a file scope**. It is
not a gate, not a lint rule, not a pre-commit hook; it is a paragraph in a
ticket. The only place the boundary is enforced is the merge, which a Task
never reaches — #39 died at `error_max_turns` having already conflicted with
#37 in six files nobody would discover until someone tried to land it.

*Ours:* the ticket asked for something it gave the agent no way to verify. A
scope that mattered would be checked — `git diff --name-only` against a list,
in the `open-pr` step, refusing to open a PR that escaped it. That check is
four lines and would have caught both.

#### Two PRs were closed by a script, and nothing noticed

`#32` and `#34` were closed **unmerged** at `08:00:32` and `08:00:33` — the
same second, neither with a comment. Both contained finished, reviewed work;
both had to be re-landed as new PRs days later, one of them after resolving a
signature collision that only appeared because of the delay.

*Ours.* But worth recording as a mechanism: with the board unable to reflect
merge state (above), a closed-unmerged PR is invisible from every surface the
workflow offers. The ticket still read `In review`. Nothing anywhere said the
work had stopped.

#### What went right

Three of the seven Tasks stopped and said so rather than guessing, which is the
behaviour every finding from F-11 onward has been asking for:

- **#35** did not wire reactions into the history read, because that needed
  `handlers.ts` and `handlers.ts` was not in its scope. It said so on the
  ticket. The gap was real and became #49 — a feature that worked over the
  socket and vanished on reload, found because the Task refused to guess.
- **#37** found that its own new tests ran under no gate (#24), said so in the
  PR, and did **not** fix it out of scope.
- **#50** rebased a stale branch and resolved two conflicts without inventing
  anything, having been told which resolutions were "keep both" and which was
  not.

The pattern in all three: the ticket named the boundary *and* named what to do
on reaching it. Where a ticket only named the boundary, the agent crossed it.

---

### F-18 — an optional dependency nobody was assigned to supply

*(release #8, found when the first deploy answered 501 on all six endpoints)*

`AnalyticsDeps.statistics` is optional. T0 made it so on purpose: the six
routes answered 501 until their tickets landed, and an entrypoint opening a
database pool for a port nothing used would be the thing AGENTS rule 8 exists
to prevent.

T1, T2 and T3 each built a working adapter for part of `StatisticsReader`. T5
owned `entrypoints/http/lambda.ts` and wrote, in its docstring:

> `statistics` stays undefined … until T1/T2/T3 wire a real `StatisticsReader`
> adapter

Nobody wired it. T5 described the work as belonging to three other tickets;
those three did not own the file. The deploy served 501 on every endpoint with
`make ci-full` green and all six architecture rules firing.

**This is F-15's mechanism, fourth instance** — after release #4's
unimplemented `ConnectionPoster`, release #5's homeless fan-out, and CI
deploying two of seven functions. What is new here is that the gap was
*written down*, in a docstring, in the file where it mattered. Documenting
which ticket should do a thing is not the same as a ticket doing it, and it
reads exactly like a plan.

### Why the type system did not help, and then did

Two of the three adapters declared themselves as the whole `StatisticsReader`
and stubbed the methods they had not implemented with an explicit error. That
is a defensible local choice — a caller gets a 500 naming the gap rather than a
chart confidently showing zero — and its cost is that **any one of them
satisfies the port**, so wiring one in compiles and leaves five endpoints dead.

Narrowing all three to `Pick<StatisticsReader, …>` and composing them in one
file moves the check to compile time: leave a figure out and the composition
stops compiling. #59 had done this from the start. The other two had not, and
nothing flagged the difference.

**What would catch the next one:** an integration test that builds the real
entrypoint's dependency object and asserts every declared route answers
something other than 501. It is the cheapest possible check and there is
currently no gate between "the unit tests pass" and "a human curls the deployed
API".

---

### F-19 — an event shaped for one subscriber, on a bus with three

*(release #8, found because a statistic disagreed with the table it summarised)*

`removeReaction` published a `ReactionAdded` carrying `reaction: ''`. The
reasoning was written down and it was correct **for the consumer the author was
thinking about**: `realtime` rebroadcasts a message's whole reaction summary
and never reads the code, so the event's only job there is "something changed,
here is who to tell".

The bus had three subscribers.

| | what it did with a removal |
|---|---|
| `realtime` | correct — re-read the summary |
| `analytics` | counted it as a reaction given, and created a `daily_reactions` category keyed on the empty string |
| `notification` | told the message's owner **someone had reacted to their message** |

The second is why it was found: `by-kind` reported 6 reactions where
`chat.reactions` held 3. The third is a user-visible defect that had been live
since release #7 and nobody had reported.

### The mechanism, stated plainly

An event names what happened. The moment it is shaped around what a particular
subscriber needs, the publisher has taken on knowledge of its subscribers —
which is the coupling the bus was adopted to remove, reintroduced inside the
payload where no architecture rule can see it.

**Every test stayed green through both defects**, and they were right to:
each service tests its own behaviour against its own idea of the event, and
each idea was internally consistent. Nothing tests the *agreement*.

### And a larger thing found underneath it

`analytics`'s parser enumerated exactly two arms of `ChatEvent` and returned a
failure for anything else — so the **first event type ever added to the union**
would have been reported as a batch item failure, redelivered four times and
parked in the DLQ, with nothing about analytics wrong. `notification` and
`realtime` both already returned `'ignored'` for an unrecognised type.

Release #5's T0 wrote:

> a third event later is an addition to this union, never a breaking change to
> either arm

True of the *type*. Not true of that parser, and the claim had been sitting in
the contract unchallenged for three releases because no fourth event type had
ever been added.

The test that held the old behaviour in place read *"rejects an unknown event
type — a poisoned record must not crash the batch"*. The intent is right and
the mechanism is wrong: "I do not act on this" and "this is not an event" are
different answers, and only the second belongs in a DLQ. A test name can be
correct about the goal and still pin the bug.

### What would catch the next one

1. **A contract test per event type, per consumer** — for each arm of
   `ChatEvent`, assert each of the four consumers either acts on it or ignores
   it, and never fails. Today that is four services' worth of assumptions
   checked nowhere.
2. **No `''` as a sentinel in an event.** A field that is sometimes meaningful
   and sometimes empty is a second event type wearing the first one's name.


---

### F-18 — two ways to be wrong about infrastructure, and neither fails

Release #7 cut typing (FR-3.5) and gave two reasons in its report. Both were
wrong, and the feature landed a day later with **one environment variable** and
no IAM change at all.

#### Reading one grant and concluding about another

The report said *"`execute-api:ManageConnections` belongs to the realtime role,
not chat-ws"*. chat-ws has had it since release #4 — granted **inside**
`terraform/modules/websocket-api`, next to the function it belongs to. What was
read instead was realtime's separate grant in `live/dev/websocket.tf`, and the
conclusion drawn was about a role that file does not describe.

The same report said chat-ws had no Postgres client. It is handed
`DATABASE_URL` through `local.supabase_environment`, like every other function.

*Ours, and specifically a habit rather than a slip:* the evidence for "this
role cannot do X" is the role's own policy documents, and a `live/` file that
mentions the resource is not one of them. A module grants what its own resource
needs; the root grants what *other* things need from it. Reading only the root
gives a systematically incomplete answer, and it gives it confidently.

**The cost was a feature cut from a release, with the reasoning written into
the plan, the report and the `v7.0.0` tag annotation.** Nothing failed. The
release shipped and was tagged with a section explaining, in detail, why
something that worked could not be built.

#### A Terraform change that applies cleanly and does nothing

Then, having fixed the reading, the fix itself did not take:

```
terraform apply   → Apply complete! 0 added, 1 changed, 0 destroyed
                    $LATEST gets WS_ENDPOINT, a new version is published
alias `live`      → still the previous version, which has no WS_ENDPOINT
the function      → keeps running the old configuration
```

A Lambda **version snapshots the configuration, not only the code**, and
`terraform` does not move the `live` alias — `deploy-service.sh` owns that, by
the same separation that stops the two fighting over who owns the code.

The trap is the verification: `aws lambda get-function-configuration` reads
`$LATEST` and reports the new value. The variable is *there*, and the running
function still cannot see it. The invocations that proved it were 1.3 ms —
short enough to have returned before touching DynamoDB — and the CloudWatch
logs were clean, because nothing had gone wrong.

*Ours:* the deploying skill described the alias move as a property of
`deploy-service.sh` without saying what follows for anything *else* that
changes a function. Now recorded there, with the command that asks the alias
rather than `$LATEST`.

#### What connects them

Both are the shape F-15 and F-16 already named: **a check that passes while
answering a different question than the one asked.** `terraform plan` showed
the variable being added and was right. `get-function-configuration` showed it
present and was right. Neither was asked "does the running function see it",
and neither volunteered that it had not been.
