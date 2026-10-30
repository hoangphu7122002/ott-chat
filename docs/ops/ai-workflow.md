# Working efficiently with AI on this project — proposal

Requested in the SDH group on 24/10/2026: look into workflows, skills, tools and configuration that make
AI-assisted coding on this project more effective. Idea stage only; nothing here is adopted. Tracked as
issue #171.

## What the repo already gives every agent

- `CLAUDE.md` → [`AGENTS.md`](../../AGENTS.md): the hard rules, the layout, and a read-before table.
- Thirteen task skills in `.claude/skills/` (endpoint, service, database, frontend, infrastructure,
  deploying, testing and more).
- Two reviewer agents: `arch-reviewer` (what `make ci` cannot see) and `glossary-keeper`.
- `make ci` as the deterministic gate, a pre-push hook, and Servant ([`servant.md`](servant.md)) for
  ticket → clone → pull request.
- Agent relay: a planning agent hands code tasks to a cheaper coding agent through tmux panes.

## Proposals, by value for effort

1. **Keep `AGENTS.md` true.** An agent trusts that file over the code, so drift costs more there than
   anywhere. Two lines are already wrong ([audit](../reference/architecture-audit-2026-10.md), findings 6
   and 7). Review it at each weekly release, or check its verifiable claims mechanically.
2. **One delegation brief.** What worked: a file naming the repo path, the source of the request, the
   deliverables, the hard-rule constraints, the branch, and what to report back. Commit it as a skill so
   every teammate's agent writes the same brief.
3. **Split roles by cost.** The planner and reviewer use the strongest model; bulk code goes to the cheaper
   agent, always on a branch and never pushing. The planner reviews the diff and re-runs `make ci` itself.
   In the auth rework (#170) the review caught a displaced doc comment and a deny-list error filter that
   the coding agent's own green gate did not.
4. **Address agents by name, never by "first idle".** `relay find agy` returned an agent in another tmux
   window and another directory, and a task started there. Pass an explicit agent name, or check that its
   working directory is the repository before sending.
5. **A template for idea-stage tasks:** question, options with cost, a recommendation, and the decision
   needed. Issue #62 already has this shape.
6. **Guardrails as configuration, not prose.** `settings.json` allow / ask / deny is the enforcement; keep
   it consistent with what `AGENTS.md` promises.
7. **Run mechanical checks under `bash`.** A `zsh` glob failure made a "zero violations" grep pass
   vacuously (audit, finding 4).

## One-week trial, as the group suggested

1. Day 1 — fix the `AGENTS.md` and `settings.json` drift (proposals 1 and 6).
2. Day 2 — commit the delegation skill and the agent-targeting check (proposals 2 and 4).
3. Days 3–5 — run two real tickets from the board (for example R01 #85) with the planner / coding-agent
   split; record time, review findings and defects per ticket in [`servant-findings.md`](servant-findings.md).
4. Review — keep what shortened review or reduced defects, drop the rest.

## Open questions for the lead

- Which model or provider does the team standardise on for planning and for bulk coding (ties into #62)?
- May the coding agent push branches, or only commit locally?
