> Archived guide. Start with the [consolidated overview](../README.md). Claims below reflect the original review and may describe older code.

# Development and verification guide

For diagrams of both environments and user journeys, start with the [visual guide](visual-guide.md).

## 1. Prerequisites

Use Node.js 22, pnpm as pinned in [package.json](../../../package.json), Docker, Supabase CLI, GNU Make, and Bash. The Makefile explicitly uses `/bin/bash`; on Windows use an environment that supplies those tools, such as WSL with Docker integration.

Read [AGENTS.md](../../../AGENTS.md) and the [getting-started skill](../../../.claude/skills/getting-started/SKILL.md) before development.

## 2. Local setup

Run these in the repository root using Bash:

```bash
nvm use
make install
make dev-up
make env-local
make dev
```

`make install` installs dependencies and configures the local pre-push hook. `make env-local` writes ignored environment files from the local stack. `make dev` also invokes stack/environment setup.

Default addresses: web `http://localhost:5173`, API `http://127.0.0.1:3000`, Supabase Studio `http://127.0.0.1:54323`, LocalStack `http://127.0.0.1:4566`.

The current local server mounts identity and chat only. Analytics HTTP, WebSocket handling, event publication/consumer runners, and chat's reaction/read-state repositories are not wired there. LocalStack creates supporting resources but does not itself execute those use cases. See the [local coverage table](visual-guide.md#3-development-on-your-computer) before treating `make dev` as a complete cloud equivalent.

## 3. Checks and their limits

| Command | What it checks |
| --- | --- |
| `make lint` | TypeScript, ESLint, formatting, architecture imports |
| `make lint-arch-verify` | Architecture rules reject intentional violations |
| `make test-unit` | Kernel, platform, backend unit tests, and frontend `.test.ts` files |
| `make test-integration` | Adapters against local PostgreSQL/LocalStack |
| `make ci` | Lint plus unit and integration tests; requires running dependencies |
| `make ci-full` | Start dependencies, reset local database, lint, unit and integration tests |
| `make test-e2e` | Playwright browser flow; run the app separately first |

**`make ci-full` resets the local database.** Use it with disposable local data. Despite its “every test” help text, it does not invoke Playwright or `lint-arch-verify`; run those separately when required.

Use the root unit-test command for frontend tests. The checked-in web package has no `test` script, although the testing skill suggests one. The root [Vitest configuration](../../../vitest.unit.config.ts) includes both frontend test directories and colocated `.test.ts` files.

## 4. Suggested code-reading order

1. [Chat routes](../../../services/chat/internal/adapters/inbound/http/routes.ts): the externally available operations.
2. [Send-message use case](../../../services/chat/internal/application/send-message.ts): business flow and dependencies.
3. [Application ports](../../../services/chat/internal/application/ports.ts): contracts between business logic and I/O.
4. [Message repository](../../../services/chat/internal/adapters/outbound/store/message-repository.ts): storage and retry behavior.
5. [HTTP composition](../../../services/chat/internal/entrypoints/http/lambda.ts): production dependency wiring.
6. [Realtime consumer](../../../services/realtime/internal/entrypoints/sqs/main.ts): batch failure handling.
7. [Client chat module](../../../clients/web/src/modules/chat): services, hooks, state merging, and UI.
8. [Send-message tests](../../../services/chat/tests/unit/application/send-message.test.ts): intended use-case behavior.

## 5. Changing the project

1. Map feature work to an FR in [requirements](../../requirements.md), and check business terms in the glossary.
2. Define shared API changes in the owning service's `contract/`.
3. Keep business decisions in domain/application code and external I/O in adapters.
4. Add database changes as new forward-only SQL migrations.
5. Run the checks appropriate to the change; before merging, follow the repository's full local gate requirement.
6. Record new construction decisions in an ADR and system decisions in the decision log.

## 6. Validation performed for this review

Source, test configuration, migrations, and infrastructure definitions were inspected. Node, pnpm, Make, and Docker were not found on the active PowerShell PATH; `node_modules` was absent. No unit, integration, browser, formatting, or deployment checks were run. No cloud resources were accessed or changed.

The Markdown files were checked separately for local link targets and whitespace errors. Source findings are listed with verification scenarios in [review-findings.md](review-findings.md).
