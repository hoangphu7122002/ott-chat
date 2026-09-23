# ADR-007 — Frontend architecture

**Status:** accepted · 2026-09-22
**Context:** `clients/web` was 402 lines in three flat folders with no API client. Release #3 adds
the first screens that call the API, and release #4 adds realtime. Deciding after those are written
means rewriting them.

---

## 1. What this frontend is

Not a thin view over the API. **Mostly** a thin view, with one exception that the requirements
already mandate — `requirements.md` §UC, step 2:

> The client generates `client_msg_id`, **displays the message immediately as ⏳ sending**, and
> sends it over the WebSocket

Once the client draws a message the server has not acknowledged, it owns a list the server does
not have, and three rules follow that **exist nowhere in the backend**:

| | Rule the client alone enforces |
|---|---|
| FR-3.8 | A resend carries the same `client_msg_id`. The server returns the *existing* message; the client must recognise its own pending copy and replace it, or the screen shows the message twice |
| FR-3.3 | Order is the server-assigned `seq`, not arrival order. A message from someone else can arrive before the one you just sent |
| — | The same message arrives twice — once as the HTTP response, once over the WebSocket. One copy must survive |

The server assigns `seq` and refuses duplicates. Reconciling optimistic state with what came back
is the client's problem, and it is business logic, not presentation.

**Decision: thin view everywhere, with a domain layer in `chat` only.** Profile and contacts have
no rules to get wrong — request, render, done. Making them carry the machinery chat needs would be
symmetry for its own sake.

## 2. Directory layout

Modelled on `service-poc/web` (a codebase the team already knows), with three deliberate
differences.

```
clients/web/src/
├─ api/                 httpClient · errors · serviceAdapter
├─ configs/             env · feature-flags · tanstack-query
├─ modules/
│   ├─ auth/            contexts hooks pages services types
│   ├─ profile/         components hooks pages services types
│   ├─ contacts/        components hooks pages services types
│   └─ chat/            model ⬅ components hooks pages services stores types
├─ routes/
├─ shared/              components hooks layouts utils
├─ stores/
└─ styles/
```

| Difference from service-poc | Why |
|---|---|
| **`@web/…` aliases, not `~/`** | This repo already forbids `../` and standardises on `@` (eslint `no-restricted-imports`). Consistency *inside* ott-chat beats consistency with another repo — a reader should not meet two alias conventions in one afternoon |
| **No `views/`** | service-poc has both `modules/` and `views/`, so "where does a screen live" has two answers and each person picks one. A page lives in `modules/<feature>/pages/` |
| **`chat/model/`** | service-poc has no equivalent because nothing in it has client-side rules. Without this folder, §1's three rules land in `utils/` or inside a component, where testing them means rendering UI |

`model/` holds pure functions — no JSX, no hooks, no network:

```ts
merge(list, incoming) → list'
```

Three sources feed it (a history page, a socket frame, an optimistic send) and one function decides
the result, so **there is exactly one answer to "what is the message list right now"**. "Shows the
message twice" becomes a five-line unit test instead of a bug reproduced by hand with the network
throttled.

## 3. HTTP: axios

One client in `api/httpClient.ts`. A request interceptor attaches the token — read through
`TokenStorage` (D-97), never `localStorage` directly, so the packaged build swaps in a secure store
without touching a call site. A response interceptor turns every failure into one `ApiError`, so
nothing downstream knows which HTTP library this is.

`baseURL` is the relative `/api/v1` (D-96): same-origin in production because CloudFront makes it
so, same-origin in development because Vite proxies it. That is why no CORS configuration exists
for the web app.

A transport failure maps to `NETWORK`, not `INTERNAL`. "The server said no" and "the server was
never reached" need different words because only one is worth retrying — the fallacy *the network
is reliable*, made visible in a type.

> **Considered:** `fetch` plus a ~40-line wrapper, one dependency fewer, since the backend already
> returns a uniform envelope and `supabase-js` handles token refresh. **Chosen: axios**, for
> consistency with `service-poc` — the team reads both.

## 4. Mock and real implementations behind a flag

`createServiceAdapter({ mock, real }, { featureFlagKey })`, as in service-poc.

The reason is scheduling, and it is concrete: without it, the web ticket for a feature must queue
behind the backend ticket for it. With it, both run in the same Servant wave. On this plan it moves
two tickets earlier.

**One rule keeps it honest:** both implementations satisfy the same `T`, and `T` is built from the
owning service's `contract/api` types. A hand-shaped mock is a second definition of the contract,
free to drift — and a frontend that works against a drifted mock breaks the moment it meets the
real service, which is exactly how the T5↔T6 seam failed once already. Typed against the contract,
a server-side change fails the mock at compile time.

**A mock never appears in a test that claims to exercise the system.** Those run against `make dev`.

## 5. State: three tools, one rule each

| State | Tool | Examples |
|---|---|---|
| **Asked for** | TanStack Query | profile, contact list, user search |
| **Pushed at us** | Zustand | conversations, messages |
| **Session-scoped, with a lifecycle** | React Context | auth |
| Local | `useState` | form fields, open/closed |

> **The rule:** data the app **goes and asks for** is Query. Data the **server pushes** is Zustand.

Query's model is request → cache → invalidate, which fits a contact list exactly. A conversation is
a stream: no query key describes "the conversation as it evolves", and calling `setQueryData` on
every socket frame is Zustand with extra steps. Using both is not inconsistency — it is matching
the tool to the shape of the data.

Auth is Context because there is one session with a lifecycle: `useAuth` holds a Supabase
subscription that must be created once and torn down once. A provider makes "once" structural; two
components calling the hook would otherwise open two subscriptions and hold two copies of one truth.

> **Considered:** dropping Context and putting auth in Zustand, on the grounds that three state
> tools is a lot for one app. **Chosen: keep Context**, for consistency with service-poc and
> because the subscription lifecycle is what a provider is for.

## 6. Routing: not yet

`routes/` exists and is empty. One signed-in screen means a route table with one route, and
`App.tsx` decides with an `if`.

TanStack Router arrives with the conversation list, because that is when a URL has to name something
— `/c/:conversationId` is how a conversation is linked, reopened and restored after a reload. It
costs the same then and answers a question that exists.

## 7. Consequences

- **Positive:** the rules that can actually be wrong are pure functions with unit tests, not
  behaviour discovered by throttling the network by hand
- **Positive:** web and backend tickets run in the same wave
- **Positive:** one place decides what a message list contains, so the two known bug shapes —
  duplicate on resend, duplicate from two transports — have one place to be fixed
- **Negative:** three state tools. Someone will put something in the wrong one; the rule in §5 is
  the tie-breaker, and a wrong call is a move, not a rewrite
- **Negative:** the mock is a second definition of every contract. Typing it against `contract/api`
  is what stops it drifting, and that is a discipline, not a gate
- **Negative:** axios is a dependency that `fetch` would not have needed
