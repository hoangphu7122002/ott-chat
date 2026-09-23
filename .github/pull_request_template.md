## What and why

<!-- What changed, and the reason. Cite the FR id from docs/requirements.md if this is a feature. -->

## Behaviour

- [ ] No behaviour change — this is a refactor, and no test expectation moved
- [ ] Behaviour changed, described above

<!-- A refactor whose test expectations had to change was not a refactor. If a schema got
     stricter or a default moved, say so here and give the reason — that is a feature. -->

## Gates

- [ ] `make ci-full`
- [ ] `make lint-arch-verify` — still prints "all testable rules enforce"

<!-- lint-arch-verify is not redundant with ci. It answers a different question: do the
     architecture rules still REJECT violations. They have silently stopped twice.
     Run it whenever this PR touches path aliases, tsconfig, .dependency-cruiser.cjs,
     eslint ignores, vitest globs, or deletes a file that scripts/ refers to. -->

## Checked

- [ ] Stayed inside the ticket's file scope
- [ ] No `as` cast across a boundary someone else owns
- [ ] New domain terms are in `GLOSSARY.md`, used the way it defines them
- [ ] Any decision this bakes in is recorded — `docs/decisions.md` or `docs/ADR/`
- [ ] Docs this made false are updated, `AGENTS.md` included

<!-- The full checklists live in .claude/skills/. This is the short form. -->
