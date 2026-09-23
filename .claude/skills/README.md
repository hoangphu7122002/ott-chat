# .claude/skills

One skill per recurring task. Each answers "I need to do X — what do I touch, in
what order, and how do I know it worked."

These replaced `docs/sop/`. A skill is the same content in the place an agent
actually reaches for it, which is the point: a document nobody loads is a
document nobody follows.

| I need to… | Skill |
|---|---|
| Get the repo running, or understand the layout | `getting-started` |
| Add an endpoint to an existing service | `add-endpoint` |
| Create a new service | `add-service` |
| Change the database | `change-database` |
| Write anything in `clients/web` | `frontend` |
| Change AWS infrastructure | `infrastructure` |
| Ship to dev or prod | `deploying` |
| Decide where a test belongs | `testing` |
| Test a service | `testing-backend` |
| Test the web client | `testing-frontend` |
| Work alongside other people or agents | `parallel-work` |
| Understand why something broke strangely | `troubleshooting` |
| Plan or run agent-driven work | `servant` |

**These are not the rules.** The rules are in [`AGENTS.md`](../../AGENTS.md) — the
hard rules and the maintenance rules. A skill tells you *how* to follow them
without rediscovering the order the hard way.

Also here: `/check`, `/glossary` and `/decision` in `../commands/`, and the
`arch-reviewer` and `glossary-keeper` agents in `../agents/`.

⚠️ Servant injects its own skills into `.claude/skills/` in a Task's clone —
`develop`, `tdd`, `verify`, `open-pr` and others. None of the names here collide
with those, deliberately.
