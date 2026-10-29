---
name: add-service
description: Create a new service: the folder shape, the seven path aliases, the dev-server mount, the Lambda entrypoint, and the rule-4 probe. Use when a boundary genuinely needs its own service.
---

Only `identity` exists today. `chat`, `media` and `analytics` are coming. This is the list of
places a new service has to be registered, in an order where each step is verifiable.

Budget roughly an hour. Most of it is configuration, and **the configuration is the part that
fails silently** — a missing path alias does not break the build, it switches off architecture
rules (see [`pitfalls.md`](../troubleshooting/SKILL.md)).

---

## 1. Decide the boundary before the folder

A service is a boundary, not a folder. Before creating it, answer:

- **Which schema does it own?** One service writes one PostgreSQL schema, and only its own. It
  may *read* across (AGENTS rule 6).
- **What does it publish?** Whatever goes in `contract/` is public forever. Everything else is
  `internal/` and no other service may import it (CI rule 4).
- **Why is it not part of an existing service?** "It is a different noun" is not a reason.
  A different *rate of change* or a different *owner* is.

Record the answer as a `D-nn` row in [`docs/decisions.md`](../../../docs/decisions.md). A service that
appears with no recorded reason is the start of a distributed monolith.

---

## 2. The folder

```
services/<name>/
├─ package.json          name: @ott/<name>, "type": "module"
├─ tsconfig.json         extends ../../tsconfig.base.json
├─ contract/             PUBLIC — event schemas, api types
├─ internal/
│   ├─ domain/
│   ├─ application/      ports.ts + one file per use case
│   ├─ adapters/
│   │   ├─ inbound/http/  routes.ts handlers.ts types.ts translate/
│   │   └─ outbound/store/
│   └─ entrypoints/http/main.ts
└─ tests/unit/ tests/integration/
```

Copy `services/identity` and delete the contents. The shape is the contract between everyone on
the team — a service that organises itself differently costs a reviewer ten minutes every time.

---

## 3. Register the path aliases — the step that silently breaks things

`tsconfig.base.json`, service-scoped, **most specific first**:

```json
"@chat/domain/*":      ["services/chat/internal/domain/*"],
"@chat/application/*": ["services/chat/internal/application/*"],
"@chat/adapters/*":    ["services/chat/internal/adapters/*"],
"@chat/entrypoints/*": ["services/chat/internal/entrypoints/*"],
"@chat/contract/*":    ["services/chat/contract/*"],
"@chat/tests/*":       ["services/chat/tests/*"],
"@chat/*":             ["services/chat/*"]
```

**All imports use an alias. Never `../..`** — eslint's `no-restricted-imports` rejects any path
starting `../`. A relative import inside one folder (`./ports.js`) is fine.

Why aliases and not relative paths: `dependency-cruiser` resolves imports through these paths. An
import it cannot resolve is not an error — it is an **edge that does not exist in the graph**, so
every rule about that edge passes vacuously. This has happened here twice.

Verify immediately:

```bash
make lint-arch-verify   # must still print "all testable rules enforce"
```

---

## 4. Mount it

### Dev server — `tools/dev-server/main.ts`

```ts
const chatDeps = await loadChatDeps();
if (chatDeps !== undefined) mounts.push(serviceMount(chatApp, chatDeps));
```

One line, because the HTTP kit does the routing. Do **not** add Express routes.

### Lambda entrypoint — `services/chat/internal/entrypoints/http/main.ts`

Copy identity's. The only service-specific parts are the import of `chatApp` and the type of
`deps`; everything else is `handleRequest`.

Repositories and the pool are created at **module top level**, not inside the handler (AGENTS
rule 8) — a Lambda that opens a pool per invocation exhausts the database under load.

---

## 5. Test wiring

`vitest.unit.config.ts` already globs `services/*/tests/unit/**`, and the integration config
globs `services/*/tests/integration/**`. Nothing to add — but **check** a test actually runs
(`make test-unit` should show a higher count) rather than assuming it.

---

## 6. Migrations

The new schema is a migration like any other — see [`adding-a-migration.md`](../change-database/SKILL.md).
A new service gets its own `services/<svc>/db/migrations/` folder, and — if it is not sharing the
Supabase database — its own database (D-129). Add it to `DB_OWNERS` in the Makefile and to the
case in `scripts/service-migrate.sh`.

---

## 7. Prove the boundary exists

Rule 4 — "no service reaches into another service's `internal/`" — has never been verifiable,
because there has only ever been one service. When the second one lands, **add its probe** to
`scripts/verify-arch-rules.sh` and delete the `⏭ needs a second service` line:

```bash
probe "services/chat/internal/application/__probe.ts" \
      "export { createProfileRepository } from '@identity/adapters/outbound/store/profile-repository.js';" 4
```

Then `make lint-arch-verify` must print `✅ rule 4 fires`. Until it does, the service boundary is
a naming convention, not a rule.

---

## Checklist

- [ ] `D-nn` row explaining why this is its own service
- [ ] Folder shape identical to `services/identity`
- [ ] Seven path aliases in `tsconfig.base.json`, service-scoped
- [ ] `make lint-arch-verify` still prints "all testable rules enforce"
- [ ] Mounted in the dev server in one line
- [ ] Lambda entrypoint uses `handleRequest`; pool at module top level
- [ ] Unit + integration test counts actually went up
- [ ] Rule 4 probe added and firing
