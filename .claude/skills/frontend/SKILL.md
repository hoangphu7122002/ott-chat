---
name: frontend
description: Build anything in clients/web — the module layout, which state tool to use, the mock/real service adapter, and the one module that carries client-side business rules. Use before writing any React, hook, store or service in the web client.
---

# Frontend

Decided in [ADR-007](../../../docs/ADR/ADR-007-frontend-architecture.md). This is
how to act on it.

## Layout

```
clients/web/src/
├─ api/             httpClient (axios + token interceptor) · errors · serviceAdapter
├─ configs/         env · feature-flags · tanstack-query
├─ modules/
│   ├─ auth/        contexts hooks pages services
│   ├─ profile/     components hooks pages services types
│   ├─ contacts/    components hooks pages services types
│   └─ chat/        model ⬅ components hooks pages services stores types
├─ routes/
├─ shared/          components hooks layouts utils
├─ stores/
└─ styles/
```

Modelled on `service-poc/web` with three deliberate differences: `@web/…`
aliases rather than `~/`, **no `views/`** (a page lives in
`modules/<feature>/pages/`, so "where does a screen go" has one answer), and
`chat/model/`.

Imports use `@web/…`. eslint rejects `../`.

## The one module that is different

Most screens are thin: request, render, done. `chat` is not, and the requirements
are what make it so — `requirements.md` mandates drawing a message **before the
server acknowledges it**.

So the client owns a list the server does not have, and three rules follow that
**exist nowhere in the backend**:

| Rule | FR |
|---|---|
| A resend carries the same `clientMsgId`; the server returns the **existing** message, and the client must replace its own pending copy or the screen shows it twice | FR-3.8 |
| Order is the server-assigned `seq`, never arrival order — someone else's message can land before yours | FR-3.3 |
| The same message arrives twice: as the HTTP response, and (from release #4) over the socket. One copy survives | — |

Those live in `modules/chat/model/` as **pure functions** — no JSX, no hooks, no
network:

```ts
merge(current, incoming) → ChatMessage[]
```

Three sources feed one function, so there is exactly one answer to "what is the
message list right now". "Shows the message twice" becomes a five-line unit test
instead of a bug reproduced by hand with the network throttled.

**Do not add a `model/` to profile or contacts.** They have no rules to get
wrong, and symmetry for its own sake is how a settings screen ends up carrying
chat's machinery.

## State — one rule

> Data the app **goes and asks for** → TanStack Query.
> Data the server **pushes** → Zustand.

| State | Tool | Examples |
|---|---|---|
| Asked for | TanStack Query | profile, contact list, user search |
| Pushed | Zustand | conversations, messages |
| Session, with a lifecycle | React Context | auth |
| Local | `useState` | form fields, open/closed |

Query's model is request → cache → invalidate, which is a contact list exactly. A
conversation is a **stream**: no query key describes it, and calling
`setQueryData` on every socket frame is Zustand with extra steps.

Auth is Context because there is one session with a lifecycle — `useAuth` holds a
Supabase subscription that must be created once and torn down once. A provider
makes "once" structural; two components calling the hook would open two
subscriptions and hold two copies of one truth.

The store **holds** the result of `merge`; it does not decide it.

## Services: mock and real

```ts
export const chatService = createServiceAdapter(
  { mock: () => mockImpl, real: () => realImpl },
  { featureFlagKey: 'USE_MOCK_CHAT' },
);
```

This exists for scheduling: a frontend ticket builds while the service it calls
is still being written, so web and backend tickets run in the same wave rather
than queueing.

**One rule keeps it honest:** both implementations satisfy the same `T`, and `T`
is built from the owning service's `contract/api` types. A hand-shaped mock is a
second definition of the contract, free to drift — and a frontend that works
against a drifted mock breaks the moment it meets the real service.

> When reviewing web work, ask the question no tool asks: **is any type in
> `modules/*/services/` hand-written rather than derived from `contract/api`?**
> That is the single way this strategy fails, and it fails silently.

A mock never appears in a test that claims to exercise the system. Those run
against `make dev`.

## HTTP

One client, `api/httpClient.ts`. A request interceptor attaches the token — read
through `TokenStorage` (D-97), never `localStorage` directly, so the packaged
build swaps in a secure store without touching a call site. A response
interceptor turns every failure into one `ApiError`.

`baseURL` is the relative `/api/v1` (D-96): same-origin in production because
CloudFront makes it so, same-origin in development because Vite proxies it. **That
is why no CORS configuration exists anywhere in this repo** — and why forgetting
the Vite proxy makes every call 404 with nothing in the logs.

A transport failure maps to `NETWORK`, not `INTERNAL`. "The server said no" and
"the server was never reached" need different words, because only one is worth
retrying.

## Things that have actually broken

| Symptom | Cause |
|---|---|
| Blank white page | `clients/web/.env.local` missing — gitignored, so no clone has it. `make env-local`. `main.tsx` now renders the failure instead of leaving the page white |
| Every API call 404s, Vite logs nothing | no dev proxy for `/api` |
| `Failed to resolve import "@web/config"` | Vite was not reading `tsconfig.base.json` — it needs `vite-tsconfig-paths`; every other tool reads that file |
| `Module "node:crypto" has been externalized for browser compatibility` | a shared package used a Node-only API at module load. Web Crypto is the one RNG both runtimes implement |

The last one is the interesting one: it was found the first time the client ran
against the real stack, because **a mock never exercises a shared package's
runtime assumptions**. A DTO type cannot express "this module imports
`node:crypto`".

## Look: tokens, themes, density

Every colour, radius, shadow, type size and motion duration is a token in
**`clients/theme/tokens.css`**, shared by `clients/web` and `clients/admin` (each
`@import`s it; only app-specific layout tokens stay in its own `styles/index.css`).
Name a component's colour for its job (`bg-bubble-self-bg`), never a Tailwind
palette step, and never write `text-[13px]`: the scale is 11/12/13/15/17/22.

- **Dark** is the same names re-declared twice (`:root[data-theme=dark]` and the
  `prefers-color-scheme` media query). Keep the two blocks identical.
  `clients/theme/tests/theme.test.ts` measures WCAG contrast for every drawn pair
  in both themes: add a pair there when you add a way of drawing text on a surface.
- `accent` is a **fill** (white text on it); use `accent-fg` for blue text or icons.
  `danger` is text, `danger-solid` is a fill.
- Sent-bubble colour is three tokens (`bubble-self-*`): flipping to solid brand blue
  is a one-place change, written in the header of `tokens.css`.
- Preferences (theme, density) are `@uitheme/preference`: pure, storage-safe. The
  inline script in each `index.html` applies them before first paint; a test keeps it
  equal to `clients/theme/theme-init.js`.
- Motion uses `--duration-*` / `animate-*` tokens only; they are zero under
  `prefers-reduced-motion`. e2e geometry must `settleAnimations` before measuring.

## Not yet

`routes/` is empty and says why: one signed-in screen is an `if` in `App.tsx`.
TanStack Router arrives with the conversation list, because that is the first
time a URL has to name something — `/c/:conversationId`.
