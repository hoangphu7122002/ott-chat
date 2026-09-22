---
description: Run the gates, in the order that catches the most with the least waiting
allowed-tools: Bash(make:*), Bash(git diff:*), Bash(git status:*)
---

Run, in this order, stopping at the first failure:

1. `make lint-arch-verify`
2. `make ci-full`

Order matters. `lint-arch-verify` takes seconds and answers a question `ci` cannot: **do the
architecture rules still reject violations at all.** A rule that matches nothing passes exactly
like a rule that holds, and that has happened twice here.

If `lint-arch-verify` fails, do not run `ci-full` — fix the resolution problem first. A rule that
is not enforcing makes every other green result meaningless.

Report what failed and the actual output. Do not summarise a failure as a success, and do not
report a step as done if it did not run.
