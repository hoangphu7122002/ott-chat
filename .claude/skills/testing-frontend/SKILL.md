---
name: testing-frontend
description: Test clients/web — the pure model functions that carry client-side rules, what is worth a component test, mock versus real, and the manual check no automated test reaches. Use when writing or fixing any test under clients/web.
---

# Testing the frontend

```bash
pnpm --filter @ott/web test      # vitest, jsdom where needed
make test-e2e                    # Playwright, against `make dev`
```

## Most of this app needs very little testing

Profile and contacts are thin views: request, render, done (ADR-007 §1). A test
that renders a component to assert it displays the string it was handed proves
the framework works, which was not in doubt.

Test the **service adapter** boundary instead — that the mock and the real
implementation satisfy the same interface — and let TypeScript do the rest. That
is the entire reason both are typed from `contract/api`.

## `chat/model/` is where the tests go

This is the one module with rules that **exist nowhere in the backend**, because
the requirements mandate drawing a message before the server acknowledges it.
Three of them, and each deserves a test that fails when the rule is removed:

```ts
// FR-3.8 — a resend replaces its own pending copy rather than appearing twice
const pending = [{ status: 'sending', clientMsgId: 'abc', ... }];
const acked   = { status: 'sent', clientMsgId: 'abc', seq: 42, ... };
expect(merge(pending, [acked])).toHaveLength(1);

// FR-3.3 — order is the server's seq, not arrival order
expect(merge([seq(41)], [seq(40)]).map(m => m.seq)).toEqual([40, 41]);

// the same message over two transports survives once
expect(merge([acked], [acked])).toHaveLength(1);
```

These are **pure functions**. No render, no jsdom, no network, no fake timers.
That is the whole point of `model/` existing: "shows the message twice" is a
five-line test instead of a bug reproduced by hand with the network throttled.

## What is worth a component test

Only behaviour a user can reach that a pure function cannot express:

- the composer generates a `clientMsgId` **before** sending, not after
- a failed send stays visible and offers a retry rather than vanishing
- a route guard renders sign-in rather than a blank page when signed out

Three or four tests, not thirty. Anything expressible as `merge(a, b) === c`
belongs in `model/`.

## Mock or real

```bash
# clients/web/.env.local
VITE_USE_MOCK_IDENTITY=true
VITE_USE_MOCK_CHAT=true
```

Use mocks to build a screen before its service exists. **Never in a test that
claims to exercise the system** — a test through a mock proves the mock.

And know what a mock cannot catch. The first time the client ran against the real
stack it crashed before rendering:

```
Module "node:crypto" has been externalized for browser compatibility
```

A shared package used a Node-only API at module load. **No DTO type can express
"this module imports `node:crypto`"**, so the compile-time guard that keeps mocks
honest was never going to see it. Turning the mocks off is its own test.

## The manual check that no automated test reaches

DevTools → Network → **Offline** → send a message → back online.

The message must appear immediately as `sending`, then become `sent`, and **must
not appear twice**. That is `merge()` doing its job against a real dropped ack,
which is the exact condition FR-3.8 exists for.

Worth doing by hand after any change to `model/`, the composer, or the store.

## End to end

`tests/e2e/`, Playwright, against `make dev` with mocks off. One suite, covering
the path a user takes: sign in → create a group → add a member → send → the
member reads it.

Not a place for edge cases. Everything you can push down to `model/`, push down —
an e2e suite that tries to be exhaustive becomes the suite nobody waits for.
