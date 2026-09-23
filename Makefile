# ott-chat — the single entry point. `make` lists what is here.
#
# Servant needs a deterministic gate (docs/ops/servant.md): `make lint` and `make test`.
# CI runs exactly `make ci`, so a green pull request means the same thing everywhere.

SHELL := /bin/bash
.DEFAULT_GOAL := help

# ─── help ───────────────────────────────────────────────────────────────────
.PHONY: help
help: ## show this
	@grep -hE '^[a-zA-Z0-9_-]+:.*?## ' $(MAKEFILE_LIST) \
	  | awk 'BEGIN{FS=":.*?## "}{printf "  \033[36m%-18s\033[0m %s\n", $$1, $$2}'

# ─── setup ──────────────────────────────────────────────────────────────────
.PHONY: install
install: ## install dependencies and wire up the git hooks
	@corepack enable pnpm
	pnpm install
	@git config core.hooksPath .githooks
	@echo "→ git hooks enabled (.githooks/pre-push runs lint + unit tests)"

# ─── local stack ────────────────────────────────────────────────────────────
.PHONY: dev-up
dev-up: ## start Supabase + LocalStack (dependencies only; the app runs on the host)
	supabase start
	docker compose up -d --wait
	@echo "→ Supabase Studio  http://127.0.0.1:54323"
	@echo "→ LocalStack       http://127.0.0.1:4566"

.PHONY: dev-down
dev-down: ## stop the local stack
	docker compose down
	supabase stop

.PHONY: dev
env-local: ## write .env and clients/web/.env.local from the running stack (never overwrites)
	./scripts/write-local-env.sh

dev: dev-up env-local ## start the local stack, then the app
	# --include-workspace-root, or the API never starts: `pnpm -r` skips the root
	# package, and the dev-server's script lives there.
	pnpm -r --parallel --include-workspace-root dev

# ─── database ───────────────────────────────────────────────────────────────
.PHONY: db-reset
db-reset: ## rebuild the local database from zero — the check CI runs on every PR (D-64)
	supabase db reset

.PHONY: db-new
db-new: ## scaffold a migration: make db-new NAME=chat_create_messages
	@test -n "$(NAME)" || { echo "NAME= is required, e.g. make db-new NAME=chat_create_messages"; exit 1; }
	supabase migration new $(NAME)

.PHONY: db-pull
db-pull: ## regenerate every service's Drizzle schema from the local database (run after every migration)
	./scripts/db-pull.sh

db-branch: ## a private database for one branch or Task: make db-branch NAME=t2-chat-store
	./scripts/db-branch.sh $(NAME)

db-branch-drop: ## remove one: make db-branch-drop NAME=t2-chat-store
	./scripts/db-branch-drop.sh $(NAME)

.PHONY: db-push-dev
db-push-dev: ## apply migrations to the cloud dev project
	supabase db push --linked

# ─── gate ───────────────────────────────────────────────────────────────────
.PHONY: lint
lint: ## types + eslint + formatting + the five architecture rules
	pnpm typecheck
	pnpm lint
	pnpm format:check
	pnpm lint:arch

.PHONY: lint-arch-verify
lint-arch-verify: ## prove the five architecture rules still fire (run after ANY module-resolution change)
	@scripts/verify-arch-rules.sh

.PHONY: format
format: ## rewrite files to the formatting rules
	pnpm format

.PHONY: test-unit
test-unit: ## use cases and kernel — no Docker, no AWS, no network
	pnpm test:unit

.PHONY: test-integration
test-integration: ## adapters against real Postgres and LocalStack (needs make dev-up)
	pnpm test:integration

.PHONY: test-e2e
test-e2e: ## Playwright against the local stack
	pnpm test:e2e

.PHONY: test
test: test-unit test-integration ## the tests a pull request must pass

.PHONY: ci
ci: lint test ## the gate a pull request must pass (needs the stack up)

# GitHub Actions is unavailable (billing), so this is the pipeline. It does what
# .github/workflows/ci.yml would have done, including rebuilding the database from
# zero — the only check that catches a migration ordering mistake (D-64).
.PHONY: ci-full
ci-full: ## the whole pipeline locally: stack up, database from zero, every test
	@echo "── 1/5  dependencies ──────────────────────────────────────────"
	@$(MAKE) --no-print-directory dev-up
	@echo "── 2/5  database from zero ────────────────────────────────────"
	supabase db reset
	@echo "── 3/5  lint · types · formatting · architecture rules ────────"
	@$(MAKE) --no-print-directory lint
	@echo "── 4/5  unit ─────────────────────────────────────────────────"
	@$(MAKE) --no-print-directory test-unit
	@echo "── 5/5  integration ──────────────────────────────────────────"
	@$(MAKE) --no-print-directory test-integration
	@echo ""
	@echo "✅ ci-full passed — this is what the pipeline would have run"

.PHONY: hooks
hooks: ## enable the git hooks in this clone (also done by make install)
	@git config core.hooksPath .githooks
	@echo "→ core.hooksPath = .githooks"

# ─── housekeeping ───────────────────────────────────────────────────────────
.PHONY: clean
api-dev: ## sign in to the dev stack and call it — prints the URL and a token (AWS_PROFILE required)
	./scripts/api-dev.sh $(PATH)

deploy-service: ## ship one service's code: make deploy-service SERVICE=identity
	./scripts/deploy-service.sh $(SERVICE) dev

deploy-web: ## build the web app and put it behind CloudFront (AWS_PROFILE required)
	./scripts/deploy-web.sh dev

clean: ## remove build output
	rm -rf **/dist **/*.tsbuildinfo
