---
description: Check a change against the ubiquitous language before the names are set in stone
allowed-tools: Bash(git diff:*), Bash(git log:*), Read, Edit
argument-hint: "[term to define, or nothing to audit the current diff]"
---

`GLOSSARY.md` is the ubiquitous language: **when the code contradicts a definition there, the
code is wrong.** It is cheap to rename a thing before it is in a migration, a DTO and a frontend
type, and expensive after.

**With an argument** — the user named a term:

Read `GLOSSARY.md` first, including its "What earns a place" and "Entry shape" sections, and
follow them rather than inventing a format. Then either point at the existing entry, or draft a
new one and ask the user to confirm the wording before writing it. The definitions are the user's
to make; you are drafting, not deciding.

**With no argument** — audit what is being built:

1. `git diff main...` (or the working tree if there is no branch).
2. Pull out the domain nouns the change introduces or renames — type names, table names, route
   segments, DTO fields. Ignore anything with no business meaning: `Result`, `Deps`, `Row`,
   `handler`, `client`.
3. For each, one of three findings:
   - **already defined, used consistently** — say nothing
   - **already defined, used differently** — the highest-value finding. Quote the entry and the
     code, and say which one you believe is wrong.
   - **not defined** — say whether it meets the file's own admission rule ("using the wrong word
     would cause a wrong decision"). Many will not, and saying so is a real answer.

Report only the findings. A clean audit is one line.
