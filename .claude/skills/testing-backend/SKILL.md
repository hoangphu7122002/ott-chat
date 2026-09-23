---
name: testing-backend
description: Test a service — domain rules and use cases with fakes, adapters against real Postgres, and what each layer alone can prove. Use when writing or fixing any test under services/*/tests, kernel/tests or platform/tests.
---

# Testing the backend

Two layers, and the line between them is **whether it touches I/O**.

```bash
make test-unit          # no Docker, no network. Fast enough to run on save.
make test-integration   # real Postgres. Needs `make dev-up`.
```

## Unit — the rules

`services/*/tests/unit/` · `kernel/tests/` · `platform/tests/`

Test the **domain** and the **use case**, against the fakes in
`services/*/tests/unit/fakes.ts`. These prove the feature works; everything else
is plumbing around them.

```ts
const result = await addContact({ contacts: fake, clock: fixedClock }, input);
expect(result.ok).toBe(false);
if (!result.ok) expect(result.error.code).toBe('INVALID');
```

### What belongs here

| Belongs | Does not |
|---|---|
| "a display name is at most 50 characters" | "the request body must be JSON with a `displayName` field" — that is shape, and lives in `translate/request.ts` |
| "only an owner may rename a group" | "renaming returns 204" — that is the handler's |
| "adding yourself is invalid" | "the row is soft-deleted" — that is the repository's |

### Rules that must each have a test

Every authorisation refusal, not just the happy path: a member trying to rename,
an owner leaving without transferring, a removed member reading history.

> **A rule with no test that fails when the rule is deleted is not tested.**

Delete the rule, watch a test go red, put it back. If nothing went red, the test
was asserting something else.

### Time and randomness

From the injected `Clock`, never `new Date()`. A test that reads the real clock
starts failing at midnight, and nobody is there to see why.

## Integration — the adapters

`services/*/tests/integration/`, against the real local database. `make dev-up`
first.

### Why this layer now carries more weight than it used to

D-104 removed every foreign key. D-105 removed every CHECK constraint. Only
primary keys and uniques remain. So the database **accepts**:

- a `conversation_id` that names no conversation
- a `sender_id` for a user that does not exist
- `kind = 'grup'`

None of that is caught at write time any more. It surfaces at read time as a join
returning nothing, far from the write that caused it. **These tests are the only
place that is caught.** Write them as if they are.

### Always test the contract the port's docstring claims

A docstring saying "idempotent" with no test is a comment:

```ts
const first = await messages.send(conv, sender, 'text', 'hi', clientMsgId, now);
const again = await messages.send(conv, sender, 'text', 'hi', clientMsgId, now);

expect(again.value.seq).toBe(first.value.seq);   // FR-3.8 — one row, same seq
```

Same for: "reads backwards from a cursor, never below `joinedAtSeq`", "a
soft-deleted row is invisible to every read", "adding twice revives rather than
duplicates".

### Four things the repository must get right, so test each

- takes the database as an **argument**, not a module singleton
- returns `Result`, never throws — driver errors map at this boundary
- **filters `deleted_at`** in every read
- no "postgres" in any file name or exported name

## What neither layer proves

That the endpoint works. A route can pass every unit test and return 500 on its
first real call — that has happened here, on every route at once, because a seam
was guessed and an `as` cast hid it.

See the **testing** skill for the levels above these two.
