# Servant — running it locally

Servant is the local agent-orchestration tool that **drives development of this project**:
a ticket moved into a column opens a Task, which works the ticket in its own clone and
opens a pull request.

How to stand up a new Project and work a ticket through it. Written against
`master` at **21 Sep 2026**; the guided version is `/servant:install-local` in the repo.

> ## Before Servant can drive ott-chat
>
> Servant imposes no conventions, but it needs two things from a target repo, and a third
> from the environment:
>
> | | Status |
> |---|---|
> | **`CLAUDE.md`** — the working agreement | ✅ present; it points at [`AGENTS.md`](../../AGENTS.md), which carries the rules |
> | **A deterministic gate** | ✅ `make ci` |
> | **A git repository with a GitHub remote** | ✅ `hoangphu7122002/ott-chat`, private |
>
> ```bash
> servant project create ott-chat \
>     --repos hoangphu7122002/ott-chat \
>     --gh-account hoangphu7122002
> servant project check ott-chat
> ```

---

## What is already set up on this machine

| | |
|---|---|
| Clone | `~/Desktop/stuff/servant` (editable install in `.venv`) |
| Board | `servant ui` → **http://127.0.0.1:8765** — one fixed address |
| Data root | `~/.servant/` — one directory per Project |
| `gh` | logged in as `hoangphu7122002`, credentials in the OS keyring |
| Existing Project | `servant` → `Bachestrator/servant` |
| Helper | `source dev.sh` puts `.venv/bin` on `PATH` |

---

## Concepts, in one table

| Term | What it is |
|---|---|
| **Project** | a board of Issues + the Target Repos it acts on + the `gh` account that reaches them. **Local only** — the cloud has no such thing. |
| **Issue** | a ticket. Numbered **per Project** — `#1` of one Project is not `#1` of another. |
| **Workflow** | a yaml under `workflows/`: an ordered list of Steps. |
| **Step** | **one turn** sent into the Session. |
| **Session** | **one** Claude conversation, for the **whole** Workflow. |
| **Task** | one attempt at one Issue. Opens the Session, sends every Step, exits. |
| **Trigger** | moving a card into a subscribed column. That move **is** the event. |

---

## Set up a new Project

```bash
cd ~/Desktop/stuff/servant
source dev.sh

servant project create NAME \
    --repos owner/repo[,owner/repo] \
    --gh-account GH_ACCOUNT

servant project check NAME        # one real API call per repo
```

- **`--gh-account` is required.** Servant will not fall back to whichever account
  `gh` has active: that is global mutable state, and `gh auth switch` would silently
  change what a running Task pushes as.
- If the repo belongs to a different GitHub account, add it first:
  ```bash
  gh auth login
  gh auth status          # copy the exact account name
  ```

It creates:

```
~/.servant/NAME/
  project.json   {"repos": [...], "gh_account": "..."}
  .env           0600 — the Project's environment. NO GitHub token here.
  issues/        tickets, numbered from 1
  tasks/         one row per attempt
  work/          one clone per Issue
```

- **No token file.** The token is fetched from `gh auth token --user GH_ACCOUNT` at
  launch and handed to that one pane. It is never written to disk.
- A `GH_TOKEN` or `REPO_PAT*` inside `.env` is refused — a second, silent auth path is
  exactly what this design removes.

---

## Daily commands

```bash
servant ui                                     # the board, 127.0.0.1:8765

servant issue create --project NAME --title "..." --body-file spec.md
servant issue list   --project NAME
servant issue view   ID --project NAME
servant issue move   ID Backlog --project NAME   # ← this starts a Task
servant issue comment ID --project NAME --body "..."

servant ps    --project NAME
servant logs  TASK --project NAME
servant attach TASK --project NAME             # prints the tmux command
servant start --issue ID --workflow develop --project NAME
servant start --resume TASK --project NAME
```

- Inside a Task's own clone, **`--project` is unnecessary** — it is read from the path.
- Outside one it is required, and its absence is an error that lists what exists.

---

## What the target repo needs

Servant imposes no conventions. Without these two things, `/develop` invents its own:

- **`CLAUDE.md`** — the working agreement: conventions, what not to touch, how to run
  the tests.
- **A deterministic gate** — `make lint` / `make test`, or the equivalent.

## Workflows that ship

| Workflow | Trigger | What it does |
|---|---|---|
| `develop` | column `Backlog` | build the ticket, then open the PR |
| `fe-develop` | by name (label-routed) | `develop` plus a measuring verifier for frontend work |
| `research` | by name | investigate, do not change code |

- A Workflow declaring `labels:` never fires on a local card — local Issues carry no
  labels. Start those **by name**.

---

## Gotchas already paid for

| Symptom | Cause | Fix |
|---|---|---|
| Board shows the old UI after a `git pull` | `dist/` is a build artifact and is not in git | `make ui` |
| `git exited 128` on clone | usually **not** the token — a stale tmux server's working directory | fixed; the pane is told where to stand |
| Task says `done` but built nothing | the Step ended after planning | fixed in the `develop` skill; keep tickets small |
| Task `dead` with no reason | something ran `tmux kill-server`, which kills its own pane too | never run it; kill named sessions only |
| A ticket that keeps failing the same way | the ticket is too large for one Step | split it |

---

## Where things live

```
~/Desktop/stuff/servant/          the clone — code, workflows/, skills/
  .venv/                          the install
  dev.sh                          sources .env, puts .venv/bin on PATH  (gitignored)

~/.servant/<project>/             one Project
  work/<issue>/                   the clone a Task works in
    .servant/context.json         which tracker, which issue, which repos
```
